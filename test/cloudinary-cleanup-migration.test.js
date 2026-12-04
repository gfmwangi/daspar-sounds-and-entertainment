import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runMigrations } from "../server/db/migrate.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrationPath = path.join(root, "server", "db", "migrations", "007_uncertain_cloudinary_cleanup_default.sql");
const databasePath = path.join(root, "server", "db", "database.js");

test("migration 007 atomically changes the default and backfills legacy deletion rows", async () => {
  const sql = await fs.readFile(migrationPath, "utf8");
  const lockPosition = sql.indexOf("LOCK TABLE pending_cloudinary_image_deletions IN ACCESS EXCLUSIVE MODE");
  const defaultPosition = sql.indexOf("ALTER COLUMN cleanup_reason SET DEFAULT 'uncertain_upload'");
  const updatePosition = sql.indexOf("UPDATE pending_cloudinary_image_deletions");

  assert.ok(lockPosition >= 0);
  assert.ok(defaultPosition > lockPosition);
  assert.ok(updatePosition > defaultPosition);
  assert.match(sql, /SET cleanup_reason = 'uncertain_upload',\s*uncertain_since = COALESCE\(uncertain_since, queued_at\)\s*WHERE cleanup_reason = 'deletion'/);
  assert.doesNotMatch(sql, /SET[^;]*(?:queued_at|attempts|last_attempt_at|retry_after)\s*=/i);
  assert.match(sql, /ALTER COLUMN cleanup_reason SET DEFAULT 'uncertain_upload'/);
});

test("migration runner executes migration 007 under one transaction, blocking inserts through the new default", async () => {
  let inTransaction = false;
  const events = [];
  let migrationText;
  const client = {
    async query(sql, params = []) {
      if (sql === "BEGIN") inTransaction = true;
      if (sql === "COMMIT" || sql === "ROLLBACK") inTransaction = false;
      events.push({ sql, params, inTransaction });
      if (sql === "SELECT 1 FROM schema_migrations WHERE version = $1") {
        return { rowCount: params[0] === "007" ? 0 : 1, rows: [] };
      }
      if (sql.includes("LOCK TABLE pending_cloudinary_image_deletions")) migrationText = sql;
      return { rowCount: 0, rows: [] };
    },
    release() {},
  };
  const versions = await runMigrations({ connect: async () => client });

  assert.ok(versions.includes("007"));
  assert.ok(migrationText);
  assert.ok(events.some((event) => event.sql === "BEGIN" && event.inTransaction));
  assert.ok(events.some((event) => event.sql === migrationText && event.inTransaction));
  assert.ok(events.some((event) => event.sql === "COMMIT" && !event.inTransaction));
  assert.match(migrationText, /^LOCK TABLE pending_cloudinary_image_deletions IN ACCESS EXCLUSIVE MODE;/);
  assert.ok(migrationText.indexOf("ALTER COLUMN cleanup_reason SET DEFAULT 'uncertain_upload'") < migrationText.indexOf("UPDATE pending_cloudinary_image_deletions"));
});

test("ordinary image deletion operations explicitly queue the deletion reason", async () => {
  const source = await fs.readFile(databasePath, "utf8");
  for (const name of ["deleteProductAndQueueImageCleanup", "replaceProductImages", "removeProductImage"]) {
    const start = source.indexOf(`async ${name}(`);
    assert.ok(start >= 0, `${name} exists`);
    const nextMethod = source.indexOf("\n  async ", start + 1);
    const operation = source.slice(start, nextMethod < 0 ? undefined : nextMethod);
    assert.match(operation, /INSERT INTO pending_cloudinary_image_deletions\(provider_public_id, cleanup_reason\)[\s\S]{0,160}'deletion'/, `${name} must not rely on the database default`);
  }
});

test("failed and expired upload cleanup paths explicitly retain uncertain uploads", async () => {
  const source = await fs.readFile(databasePath, "utf8");
  assert.match(source, /async failCloudinaryImageUploadReservations\(reservations, \{ uncertainUpload = true \} = \{\}\)/);
  assert.match(source, /const reason = uncertainUpload \? "uncertain_upload" : "deletion"/);
  assert.match(source, /VALUES\(\$1, 'uncertain_upload', NOW\(\)\) ON CONFLICT\(provider_public_id\) DO UPDATE/);
});
