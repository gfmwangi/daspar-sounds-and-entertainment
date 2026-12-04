import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  backupKeyId,
  postgresClientEnvironment,
  resolvePostgresTarget,
  runPostgresUtility,
} from "../server/scripts/backup-helpers.js";
import { withDecryptedBackup } from "../server/scripts/backup-archive.js";
import { restoreBackup } from "../server/scripts/restore-operation.js";
import { verifyBackup } from "../server/scripts/verify-backup-operation.js";

const headerPrefix = Buffer.from("DASPARBK1", "ascii");

function makeEncryptedBackup(payload, key) {
  const iv = crypto.randomBytes(12);
  const header = Buffer.concat([headerPrefix, Buffer.from(backupKeyId(key), "ascii"), iv]);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(header);
  const ciphertext = Buffer.concat([cipher.update(payload), cipher.final()]);
  return Buffer.concat([header, ciphertext, cipher.getAuthTag()]);
}

async function fixtureDirectory() {
  return fs.mkdtemp(path.join(os.tmpdir(), "daspar-backup-test-"));
}

async function backupFixture(directory, bytes = makeEncryptedBackup(Buffer.from("PGDMP synthetic archive"), crypto.randomBytes(32)), name = "fixture.pgdump.enc") {
  const filename = path.join(directory, name);
  await fs.writeFile(filename, bytes, { flag: "wx" });
  return filename;
}

async function createEncryptedFixture(directory, payload) {
  const key = crypto.randomBytes(32);
  const filename = await backupFixture(directory, makeEncryptedBackup(payload, key));
  return { filename, key };
}

async function assertTempDirectoryEmpty(directory) {
  assert.deepEqual(await fs.readdir(directory), []);
}

function restoreTestOptions(options = {}) {
  return {
    inputPath: "synthetic.pgdump.enc",
    databaseUrl: "postgresql://test-user:test-password@127.0.0.1/daspar_test_isolated",
    inheritedEnvironment: {},
    decryptBackup: async (_filename, callback) => callback("synthetic-plaintext.pgdump"),
    utilityRunner: async () => {},
    ...options,
  };
}

test("restore rejects absent or incorrect target confirmation before decryption or pg_restore", async () => {
  let decryptCalls = 0;
  let utilityCalls = 0;
  const options = restoreTestOptions({
    decryptBackup: async (_filename, callback) => { decryptCalls += 1; return callback("plain.pgdump"); },
    utilityRunner: async () => { utilityCalls += 1; },
  });

  await assert.rejects(restoreBackup({ ...options, confirmation: undefined }), /Restore refused/);
  await assert.rejects(restoreBackup({ ...options, confirmation: "RESTORE_DASPAR_DATABASE" }), /Restore refused/);
  await assert.rejects(restoreBackup({ ...options, confirmation: "RESTORE_DASPAR_DATABASE:127.0.0.1/other_db" }), /Restore refused/);
  await assert.rejects(restoreBackup({ ...options, confirmation: "RESTORE_DASPAR_DATABASE:other-host/daspar_test_isolated" }), /Restore refused/);
  await assert.rejects(restoreBackup({
    ...options,
    databaseUrl: "postgresql://test-user:test-password@127.0.0.1:5544/daspar_test_isolated",
    confirmation: "RESTORE_DASPAR_DATABASE:127.0.0.1/daspar_test_isolated",
  }), /Restore refused/);
  assert.equal(decryptCalls, 0);
  assert.equal(utilityCalls, 0);
});

test("restore accepts a valid local confirmation and uses the same resolved database destination", async () => {
  let actual;
  await restoreBackup(restoreTestOptions({
    confirmation: "RESTORE_DASPAR_DATABASE:127.0.0.1/daspar_test_isolated",
    utilityRunner: async (binary, args, environment) => { actual = { binary, args, environment }; },
  }));
  assert.equal(actual.binary, "pg_restore");
  assert.equal(actual.args[0], "--clean");
  assert.equal(actual.args[1], "--if-exists");
  assert.equal(actual.args[actual.args.indexOf("--dbname") + 1], "daspar_test_isolated");
  assert.equal(actual.environment.PGHOST, "127.0.0.1");
  assert.equal(actual.environment.PGDATABASE, "daspar_test_isolated");
});

test("target resolver accepts conventional safe PostgreSQL database names", () => {
  for (const database of ["daspar_test_isolated", "app-db", "app.database", "db2026"]) {
    const environment = postgresClientEnvironment(`postgresql://test-user:test-password@127.0.0.1/${database}`, {
      inheritedEnvironment: {},
    });
    const target = resolvePostgresTarget(environment);
    assert.equal(target.database, database);
    assert.equal(environment.PGDATABASE, database);
  }
});

test("target resolver rejects database names that could be interpreted as connection parameters", () => {
  for (const database of [
    "host=other.example",
    "host=localhost",
    "host=other.example dbname=production",
    "dbname=production",
    "bad/name",
    "bad name",
    "postgresql://other.example/production",
    `${"a".repeat(63)}x`,
  ]) {
    assert.throws(() => resolvePostgresTarget({
      PGHOST: "127.0.0.1",
      PGPORT: "5432",
      PGDATABASE: database,
    }), /unsupported connection-string characters/);
  }
});

test("restore accepts an unambiguous hosted TLS target without exposing its URL", async () => {
  let actual;
  await restoreBackup(restoreTestOptions({
    databaseUrl: "postgresql://hosted-user:hosted-password@db.example.internal/service_db?sslmode=verify-full",
    confirmation: "RESTORE_DASPAR_DATABASE:db.example.internal/service_db",
    utilityRunner: async (binary, args, environment) => { actual = { binary, args, environment }; },
  }));
  assert.equal(actual.environment.PGHOST, "db.example.internal");
  assert.equal(actual.environment.PGDATABASE, "service_db");
  assert.equal(actual.environment.PGSSLMODE, "verify-full");
  assert.equal(actual.args[actual.args.indexOf("--dbname") + 1], actual.environment.PGDATABASE);
});

test("restore resolves supported URL and environment overrides into the actual destination", async () => {
  const environment = postgresClientEnvironment(
    "postgresql://uri-user:uri-password@url-host/url-db?host=override.example&hostaddr=192.0.2.12&port=5544&dbname=override_db",
    { inheritedEnvironment: { PGHOST: "env-host", PGHOSTADDR: "192.0.2.13", PGPORT: "6000", PGDATABASE: "env_db" } },
  );
  const target = resolvePostgresTarget(environment);
  assert.deepEqual(target, {
    host: "192.0.2.12",
    port: "5544",
    database: "override_db",
    confirmation: "RESTORE_DASPAR_DATABASE:192.0.2.12:5544/override_db",
  });
  assert.equal(environment.PGHOST, "override.example");
  assert.equal(environment.PGHOSTADDR, "192.0.2.12");
  assert.equal(environment.PGPORT, "5544");
  assert.equal(environment.PGDATABASE, "override_db");
});

test("restore honors URI components over inherited connection environment and supports hostaddr-only targets", async () => {
  const environment = postgresClientEnvironment("postgresql:///uri_database", {
    inheritedEnvironment: {
      PGHOSTADDR: "192.0.2.21",
      PGPORT: "5544",
      PGDATABASE: "environment_database",
      PGUSER: "environment_user",
    },
  });
  assert.equal(environment.PGHOST, "192.0.2.21");
  assert.equal(environment.PGHOSTADDR, "192.0.2.21");
  assert.equal(environment.PGPORT, "5544");
  assert.equal(environment.PGDATABASE, "uri_database");
  const target = resolvePostgresTarget(environment);
  assert.equal(target.confirmation, "RESTORE_DASPAR_DATABASE:192.0.2.21:5544/uri_database");
});

test("restore rejects missing, malformed, multi-host, and service-based targets before utility invocation", async () => {
  let utilityCalls = 0;
  let decryptCalls = 0;
  const base = restoreTestOptions({ utilityRunner: async () => { utilityCalls += 1; } });
  const invalidCases = [
    { databaseUrl: "postgresql:///daspar_test_isolated", inheritedEnvironment: {} },
    { databaseUrl: "postgresql://user:pass@host/", inheritedEnvironment: {} },
    { databaseUrl: "postgresql://user:pass@host1,host2/db", inheritedEnvironment: {} },
    { databaseUrl: "postgresql://user:pass@host1/db?hostaddr=192.0.2.1,192.0.2.2", inheritedEnvironment: {} },
    { databaseUrl: "postgresql://user:pass@host/db?service=production", inheritedEnvironment: {} },
    { databaseUrl: "postgresql://user:pass@host/db?port=70000", inheritedEnvironment: {} },
    { databaseUrl: "postgresql://user:pass@host/db?host=bad-host:5432", inheritedEnvironment: {} },
    { databaseUrl: "postgresql://user:pass@127.0.0.1/host%3Dother.example", inheritedEnvironment: {} },
    { databaseUrl: "postgresql://user:pass@127.0.0.1/host%3Dlocalhost", inheritedEnvironment: {} },
    { databaseUrl: "postgresql://user:pass@127.0.0.1/safe_db?dbname=host%3Dlocalhost", inheritedEnvironment: {} },
    { databaseUrl: "postgresql://user:pass@127.0.0.1/safe_db?dbname=host%3Dother.example%20dbname%3Dproduction", inheritedEnvironment: {} },
    { databaseUrl: "postgresql://user:pass@127.0.0.1/bad%2Fname", inheritedEnvironment: {} },
    { databaseUrl: "postgresql://user:pass@127.0.0.1/bad%20name", inheritedEnvironment: {} },
    { databaseUrl: "postgresql://user:pass@127.0.0.1/", inheritedEnvironment: { PGDATABASE: "host=localhost" } },
  ];
  for (const invalid of invalidCases) {
    await assert.rejects(restoreBackup({
      ...base,
      ...invalid,
      decryptBackup: async (_filename, callback) => { decryptCalls += 1; return callback("plain.pgdump"); },
      confirmation: "RESTORE_DASPAR_DATABASE:host/db",
    }));
  }
  assert.equal(utilityCalls, 0);
  assert.equal(decryptCalls, 0);
});

test("restore rejects malicious database names even with matching target-bound confirmation", async () => {
  let utilityCalls = 0;
  let decryptCalls = 0;
  const options = restoreTestOptions({
    utilityRunner: async () => { utilityCalls += 1; },
    decryptBackup: async (_filename, callback) => { decryptCalls += 1; return callback("plain.pgdump"); },
  });
  const maliciousNames = [
    "host=other.example",
    "host=localhost",
    "host=other.example dbname=production",
    "dbname=production",
  ];

  for (const database of maliciousNames) {
    await assert.rejects(restoreBackup({
      ...options,
      databaseUrl: `postgresql://test-user:test-password@127.0.0.1/${encodeURIComponent(database)}`,
      confirmation: `RESTORE_DASPAR_DATABASE:127.0.0.1/${database}`,
    }), /unsupported connection-string characters/);
  }
  await assert.rejects(restoreBackup({
    ...options,
    databaseUrl: "postgresql://test-user:test-password@127.0.0.1/",
    inheritedEnvironment: { PGDATABASE: "host=localhost" },
    confirmation: "RESTORE_DASPAR_DATABASE:127.0.0.1/host=localhost",
  }), /unsupported connection-string characters/);
  assert.equal(decryptCalls, 0);
  assert.equal(utilityCalls, 0);
});

test("backup verifier authenticates an encrypted archive, uses pg_restore --list only, and preserves source bytes", async () => {
  const directory = await fixtureDirectory();
  const temporaryDirectory = path.join(directory, "decrypted");
  await fs.mkdir(temporaryDirectory);
  const payload = Buffer.from("PGDMP synthetic custom archive fixture");
  const { filename, key } = await createEncryptedFixture(directory, payload);
  const original = await fs.readFile(filename);
  let invoked;
  try {
    const result = await verifyBackup({
      inputPath: filename,
      decryptBackup: (input, callback) => withDecryptedBackup(input, callback, { key, temporaryRoot: temporaryDirectory }),
      utilityRunner: async (binary, args, environment) => {
        invoked = { binary, args, environment, plaintext: await fs.readFile(args[1]) };
        assert.deepEqual(invoked.plaintext, payload);
        assert.equal(args[0], "--list");
        assert.equal(args.includes("--clean"), false);
        assert.equal(args.includes("--if-exists"), false);
        assert.equal(args.includes("--dbname"), false);
        assert.equal(Object.keys(environment).some((name) => ["PGHOST", "PGHOSTADDR", "PGDATABASE", "PGPORT"].includes(name)), false);
      },
    });
    assert.deepEqual(result, { verified: true });
    assert.equal(invoked.binary, "pg_restore");
    assert.deepEqual(invoked.args.slice(0, 1), ["--list"]);
    assert.deepEqual(await fs.readFile(filename), original);
    await assertTempDirectoryEmpty(temporaryDirectory);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("backup verifier rejects invalid headers and wrong keys without invoking pg_restore", async () => {
  const directory = await fixtureDirectory();
  const temporaryDirectory = path.join(directory, "decrypted");
  await fs.mkdir(temporaryDirectory);
  const key = crypto.randomBytes(32);
  let calls = 0;
  try {
    const badHeader = await backupFixture(directory, Buffer.alloc(80, 0x41));
    await assert.rejects(withDecryptedBackup(badHeader, async () => { calls += 1; }, { key, temporaryRoot: temporaryDirectory }), /format is not recognized/);
    await assertTempDirectoryEmpty(temporaryDirectory);

    const correctKey = crypto.randomBytes(32);
    const wrongKeyFixture = await backupFixture(directory, makeEncryptedBackup(Buffer.from("PGDMP synthetic archive"), correctKey), "wrong-key.pgdump.enc");
    await assert.rejects(withDecryptedBackup(wrongKeyFixture, async () => { calls += 1; }, { key, temporaryRoot: temporaryDirectory }), /key does not match/);
    assert.equal(calls, 0);
    await assertTempDirectoryEmpty(temporaryDirectory);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("backup verifier rejects authentication failures and cleans plaintext on archive-validation failure", async () => {
  const directory = await fixtureDirectory();
  const temporaryDirectory = path.join(directory, "decrypted");
  await fs.mkdir(temporaryDirectory);
  const payload = Buffer.from("PGDMP synthetic archive fixture");
  const { filename, key } = await createEncryptedFixture(directory, payload);
  const encrypted = await fs.readFile(filename);
  let calls = 0;
  try {
    const corruptedPath = path.join(directory, "corrupted.pgdump.enc");
    const corrupted = Buffer.from(encrypted);
    corrupted[corrupted.length - 17] ^= 0x01;
    await fs.writeFile(corruptedPath, corrupted, { flag: "wx" });
    await assert.rejects(withDecryptedBackup(corruptedPath, async () => { calls += 1; }, { key, temporaryRoot: temporaryDirectory }));
    assert.equal(calls, 0);
    await assertTempDirectoryEmpty(temporaryDirectory);

    await assert.rejects(verifyBackup({
      inputPath: filename,
      decryptBackup: (input, callback) => withDecryptedBackup(input, callback, { key, temporaryRoot: temporaryDirectory }),
      utilityRunner: async (binary, args) => {
        calls += 1;
        assert.equal(binary, "pg_restore");
        assert.deepEqual(args.slice(0, 1), ["--list"]);
        throw new Error("archive list failed");
      },
    }), /archive list failed/);
    assert.equal(calls, 1);
    await assertTempDirectoryEmpty(temporaryDirectory);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("backup verification never invokes restore operations and cleans temporary files on utility failure", async () => {
  const directory = await fixtureDirectory();
  const temporaryDirectory = path.join(directory, "decrypted");
  await fs.mkdir(temporaryDirectory);
  const { filename, key } = await createEncryptedFixture(directory, Buffer.from("PGDMP archive"));
  try {
    await assert.rejects(verifyBackup({
      inputPath: filename,
      decryptBackup: (input, callback) => withDecryptedBackup(input, callback, { key, temporaryRoot: temporaryDirectory }),
      utilityRunner: async (_binary, args) => {
        assert.equal(args.includes("--clean"), false);
        assert.equal(args.includes("--single-transaction"), false);
        assert.equal(args.some((arg) => arg === "--dbname" || arg === "-d"), false);
        throw new Error("synthetic archive validation failure");
      },
    }), /synthetic archive validation failure/);
    await assertTempDirectoryEmpty(temporaryDirectory);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("PostgreSQL utility diagnostics retain safe context and redact credentials and targets", async () => {
  const password = "synthetic-password-value";
  const host = "synthetic-host-value";
  const database = "synthetic-database-value";
  const connectionUrl = `postgresql://synthetic-user:${password}@${host}/${database}`;
  const environment = {
    PATH: process.env.PATH || "",
    PGPASSWORD: password,
    PGUSER: "synthetic-user",
    PGHOST: host,
    PGDATABASE: database,
    PGPORT: "5432",
  };
  const script = `process.stderr.write(${JSON.stringify(`could not connect to ${connectionUrl}; host=${host} database=${database} password=${password}; DETAIL: synthetic diagnostic context`)});process.exit(7)`;
  await assert.rejects(
    runPostgresUtility(process.execPath, ["-e", script], environment),
    (error) => {
      assert.match(error.message, /failed with exit code 7/);
      assert.match(error.message, /synthetic diagnostic context/);
      for (const secret of [password, host, database, "synthetic-user", connectionUrl]) {
        assert.equal(error.message.includes(secret), false);
      }
      return true;
    },
  );
});
