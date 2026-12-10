import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrationPath = path.join(root, "server", "db", "migrations", "007_uncertain_cloudinary_cleanup_default.sql");
const databasePath = path.join(root, "server", "db", "database.js");
const migrationDirectory = path.join(root, "server", "db", "migrations");
const expectedVersions = ["001", "002", "003", "004", "005", "006", "007", "008", "009", "010", "011", "012", "013"];
let pool;

function assertIsolatedDatabaseUrl() {
  const value = process.env.DATABASE_URL;
  assert.ok(value, "DATABASE_URL must be supplied to the focused test process.");

  let url;
  try {
    url = new URL(value);
  } catch {
    assert.fail("DATABASE_URL must be a valid PostgreSQL URL.");
  }

  assert.ok(["postgres:", "postgresql:"].includes(url.protocol), "DATABASE_URL must use PostgreSQL.");
  assert.equal(url.hostname, "127.0.0.1", "Only the isolated local host is permitted.");
  assert.equal(url.port || "5432", "5432", "Only the isolated PostgreSQL port is permitted.");
  assert.equal(url.pathname, "/daspar_test_isolated", "Only daspar_test_isolated is permitted.");
}

async function assertNoExistingDeletionRows(client) {
  const result = await client.query(`SELECT COUNT(*)::int AS count
    FROM pending_cloudinary_image_deletions WHERE cleanup_reason='deletion'`);
  assert.equal(result.rows[0].count, 0, "Test will not reclassify unrelated pre-existing deletion rows.");
}

function assertHistory(row, expected) {
  assert.equal(row.queued_at.toISOString(), expected.queuedAt);
  assert.equal(row.attempts, expected.attempts);
  assert.equal(row.last_attempt_at.toISOString(), expected.lastAttemptAt);
  assert.equal(row.retry_after.toISOString(), expected.retryAfter);
}

before(async () => {
  assertIsolatedDatabaseUrl();
  pool = new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000, max: 3 });
  try {
    const identity = await pool.query(`SELECT current_database() AS database_name,
      inet_server_addr()::text AS server_host, inet_server_port() AS server_port`);
    const identityRow = identity.rows[0];
    const serverHost = identityRow.server_host?.replace(/\/\d+$/, "");
    assert.deepEqual({
      ...identityRow,
      server_host: serverHost,
    }, {
      database_name: "daspar_test_isolated",
      server_host: "127.0.0.1",
      server_port: 5432,
    }, "Connected PostgreSQL identity must match the verified isolated target.");

    const migrations = (await fs.readdir(migrationDirectory))
      .filter((file) => /^\d+_[a-z0-9_-]+\.sql$/i.test(file))
      .sort((a, b) => a.localeCompare(b))
      .map((file) => file.slice(0, file.indexOf("_")));
    assert.deepEqual(migrations, expectedVersions, "Local migration files must be registered in order 001–013.");

    const applied = await pool.query("SELECT version FROM schema_migrations ORDER BY version");
    assert.deepEqual(applied.rows.map((row) => row.version), expectedVersions, "Migrations 001–013 must already be applied.");
  } catch (error) {
    await pool.end();
    pool = undefined;
    throw error;
  }
});

after(async () => {
  if (pool) await pool.end();
});

test("migration 007 backfills only legacy deletion rows and preserves retry history", async () => {
  const migration = await fs.readFile(migrationPath, "utf8");
  const client = await pool.connect();
  const ids = Array.from({ length: 4 }, () => `daspar-test/migration007-${crypto.randomUUID()}`);
  const expectedDeletion = {
    queuedAt: "2025-01-02T03:04:05.000Z",
    attempts: 7,
    lastAttemptAt: "2025-01-03T04:05:06.000Z",
    retryAfter: "2025-01-04T05:06:07.000Z",
  };
  const expectedUncertain = {
    queuedAt: "2025-02-02T03:04:05.000Z",
    attempts: 3,
    lastAttemptAt: "2025-02-03T04:05:06.000Z",
    retryAfter: "2025-02-04T05:06:07.000Z",
  };
  let transactionOpen = false;

  try {
    await client.query("BEGIN");
    transactionOpen = true;
    await client.query("LOCK TABLE pending_cloudinary_image_deletions IN ACCESS EXCLUSIVE MODE");
    await assertNoExistingDeletionRows(client);
    await client.query(`INSERT INTO pending_cloudinary_image_deletions
      (provider_public_id, queued_at, attempts, last_attempt_at, retry_after, cleanup_reason, uncertain_since)
      VALUES
        ($1, '2025-01-02T03:04:05Z', 7, '2025-01-03T04:05:06Z', '2025-01-04T05:06:07Z', 'deletion', NULL),
        ($2, '2025-01-02T03:04:05Z', 7, '2025-01-03T04:05:06Z', '2025-01-04T05:06:07Z', 'deletion', '2024-12-31T23:59:59Z'),
        ($3, '2025-02-02T03:04:05Z', 3, '2025-02-03T04:05:06Z', '2025-02-04T05:06:07Z', 'uncertain_upload', NULL),
        ($4, '2025-02-02T03:04:05Z', 3, '2025-02-03T04:05:06Z', '2025-02-04T05:06:07Z', 'uncertain_upload', '2025-02-01T02:03:04Z')`,
    ids);

    await client.query(migration);
    const result = await client.query(`SELECT provider_public_id, cleanup_reason, uncertain_since,
      queued_at, attempts, last_attempt_at, retry_after
      FROM pending_cloudinary_image_deletions WHERE provider_public_id=ANY($1::text[])`,
    [ids]);
    assert.equal(result.rowCount, ids.length);
    const rows = new Map(result.rows.map((row) => [row.provider_public_id, row]));

    const deletionWithoutTimestamp = rows.get(ids[0]);
    assert.equal(deletionWithoutTimestamp.cleanup_reason, "uncertain_upload");
    assert.equal(deletionWithoutTimestamp.uncertain_since.toISOString(), expectedDeletion.queuedAt);
    assertHistory(deletionWithoutTimestamp, expectedDeletion);

    const deletionWithTimestamp = rows.get(ids[1]);
    assert.equal(deletionWithTimestamp.cleanup_reason, "uncertain_upload");
    assert.equal(deletionWithTimestamp.uncertain_since.toISOString(), "2024-12-31T23:59:59.000Z");
    assertHistory(deletionWithTimestamp, expectedDeletion);

    const uncertainWithoutTimestamp = rows.get(ids[2]);
    assert.equal(uncertainWithoutTimestamp.cleanup_reason, "uncertain_upload");
    assert.equal(uncertainWithoutTimestamp.uncertain_since, null);
    assertHistory(uncertainWithoutTimestamp, expectedUncertain);

    const uncertainWithTimestamp = rows.get(ids[3]);
    assert.equal(uncertainWithTimestamp.cleanup_reason, "uncertain_upload");
    assert.equal(uncertainWithTimestamp.uncertain_since.toISOString(), "2025-02-01T02:03:04.000Z");
    assertHistory(uncertainWithTimestamp, expectedUncertain);

    await client.query("ROLLBACK");
    transactionOpen = false;
    const absent = await client.query("SELECT 1 FROM pending_cloudinary_image_deletions WHERE provider_public_id=ANY($1::text[])", [ids]);
    assert.equal(absent.rowCount, 0, "All backfill fixtures must be rolled back.");
  } finally {
    if (transactionOpen) await client.query("ROLLBACK").catch(() => {});
    client.release();
  }
});

test("cleanup_reason defaults to uncertain_upload for a new omitted-reason insert", async () => {
  const client = await pool.connect();
  const publicId = `daspar-test/migration007-default-${crypto.randomUUID()}`;
  try {
    const inserted = await client.query(`INSERT INTO pending_cloudinary_image_deletions(provider_public_id)
      VALUES ($1) RETURNING cleanup_reason`, [publicId]);
    assert.equal(inserted.rows[0].cleanup_reason, "uncertain_upload");
  } finally {
    await client.query("DELETE FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [publicId]);
    const absent = await client.query("SELECT 1 FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [publicId]);
    assert.equal(absent.rowCount, 0, "The synthetic default fixture must be removed.");
    client.release();
  }
});

test("a concurrent PostgreSQL insert waits for migration 007 and then uses the new default", async () => {
  const migration = await fs.readFile(migrationPath, "utf8");
  const migrationClient = await pool.connect();
  const insertClient = await pool.connect();
  const publicId = `daspar-test/migration007-concurrent-${crypto.randomUUID()}`;
  let migrationOpen = false;
  let pendingInsert;

  try {
    const { rows: [{ pid }] } = await insertClient.query("SELECT pg_backend_pid() AS pid");
    await migrationClient.query("BEGIN");
    migrationOpen = true;
    await migrationClient.query("LOCK TABLE pending_cloudinary_image_deletions IN ACCESS EXCLUSIVE MODE");
    await assertNoExistingDeletionRows(migrationClient);

    await migrationClient.query("ALTER TABLE pending_cloudinary_image_deletions ALTER COLUMN cleanup_reason SET DEFAULT 'deletion'");
    await migrationClient.query(migration);
    await insertClient.query("SELECT set_config('application_name', $1, false)", [`migration007-${crypto.randomUUID()}`]);

    pendingInsert = insertClient.query(`INSERT INTO pending_cloudinary_image_deletions(provider_public_id)
      VALUES ($1) RETURNING cleanup_reason`, [publicId]).then(
      (result) => ({ result }),
      (error) => ({ error }),
    );

    let observedWaitingLock = false;
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const activity = await migrationClient.query(`SELECT wait_event_type, query
        FROM pg_stat_activity WHERE pid=$1`, [pid]);
      if (activity.rows[0]?.wait_event_type === "Lock"
        && activity.rows[0].query.includes("INSERT INTO pending_cloudinary_image_deletions")) {
        observedWaitingLock = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal(observedWaitingLock, true, "A second PostgreSQL session must be observed waiting on the migration table lock.");

    await migrationClient.query("COMMIT");
    migrationOpen = false;
    const outcome = await pendingInsert;
    if (outcome.error) throw outcome.error;
    assert.equal(outcome.result.rows[0].cleanup_reason, "uncertain_upload");
    const stored = await insertClient.query("SELECT cleanup_reason FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [publicId]);
    assert.equal(stored.rows[0].cleanup_reason, "uncertain_upload");
  } finally {
    if (migrationOpen) await migrationClient.query("ROLLBACK").catch(() => {});
    if (pendingInsert) await pendingInsert;
    await insertClient.query("DELETE FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [publicId]).catch(() => {});
    insertClient.release();
    migrationClient.release();
  }
});

test("ordinary image deletion operations explicitly specify deletion", async () => {
  const source = await fs.readFile(databasePath, "utf8");
  for (const name of ["deleteProductAndQueueImageCleanup", "replaceProductImages", "removeProductImage"]) {
    const start = source.indexOf(`async ${name}(`);
    assert.ok(start >= 0, `${name} must exist`);
    const nextMethod = source.indexOf("\n  async ", start + 1);
    const operation = source.slice(start, nextMethod < 0 ? undefined : nextMethod);
    assert.match(operation, /INSERT INTO pending_cloudinary_image_deletions\(provider_public_id, cleanup_reason\)[\s\S]{0,160}'deletion'/);
  }
});
