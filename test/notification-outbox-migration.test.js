import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { test } from "node:test";
import { runMigrations } from "../server/db/migrate.js";

test("notification outbox migration defines deduplicated resources, retries, states, and indexes", async () => {
  const migration = await fs.readFile(new URL("../server/db/migrations/012_notification_outbox.sql", import.meta.url), "utf8");
  assert.match(migration, /CREATE TABLE IF NOT EXISTS notification_outbox/);
  assert.match(migration, /dedupe_key TEXT NOT NULL UNIQUE/);
  assert.match(migration, /REFERENCES contact_inquiries\(id\) ON DELETE CASCADE/);
  assert.match(migration, /REFERENCES orders\(id\) ON DELETE CASCADE/);
  assert.match(migration, /'pending', 'processing', 'sent', 'failed'/);
  assert.match(migration, /attempt_count SMALLINT NOT NULL DEFAULT 0 CHECK \(attempt_count BETWEEN 0 AND 5\)/);
  assert.match(migration, /manual_retry_count SMALLINT NOT NULL DEFAULT 0 CHECK \(manual_retry_count BETWEEN 0 AND 3\)/);
  assert.match(migration, /notification_outbox_pending_idx/);
  assert.match(migration, /notification_outbox_type_status_idx/);
});

test("migration runner records migration 012 inside its transaction", async () => {
  let inTransaction = false;
  const events = [];
  let appliedMigration = "";
  const client = {
    async query(sql, params = []) {
      if (sql === "BEGIN") inTransaction = true;
      if (sql === "COMMIT" || sql === "ROLLBACK") inTransaction = false;
      events.push({ sql, params, inTransaction });
      if (sql === "SELECT 1 FROM schema_migrations WHERE version = $1") {
        return { rowCount: params[0] === "012" ? 0 : 1, rows: [] };
      }
      if (sql.includes("CREATE TABLE IF NOT EXISTS notification_outbox")) {
        appliedMigration = sql;
        assert.equal(inTransaction, true);
      }
      if (sql === "INSERT INTO schema_migrations(version) VALUES ($1)") {
        assert.equal(params[0], "012");
        assert.equal(inTransaction, true);
      }
      return { rowCount: 0, rows: [] };
    },
    release() {},
  };
  const versions = await runMigrations({ connect: async () => client });

  assert.equal(versions.at(-1), "012");
  assert.ok(appliedMigration);
  assert.ok(events.some((event) => event.sql === "COMMIT" && !event.inTransaction));
});
