import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { test } from "node:test";
import { runMigrations } from "../server/db/migrate.js";

test("reporting indexes cover product creation, status history, and failed-notification activity", async () => {
  const migration = await fs.readFile(new URL("../server/db/migrations/013_reporting_indexes.sql", import.meta.url), "utf8");
  assert.match(migration, /ON products\(created_at DESC\)/);
  assert.match(migration, /ON order_status_history\(changed_at DESC, id\)/);
  assert.match(migration, /ON enquiry_status_history\(changed_at DESC, id\)/);
  assert.match(migration, /ON notification_outbox\(updated_at DESC, id\)\s+WHERE status='failed'/);
});

test("migration runner applies reporting indexes transactionally as migration 013", async () => {
  let inTransaction = false;
  let applied = false;
  const client = {
    async query(sql, params = []) {
      if (sql === "BEGIN") inTransaction = true;
      if (sql === "COMMIT" || sql === "ROLLBACK") inTransaction = false;
      if (sql === "SELECT 1 FROM schema_migrations WHERE version = $1") {
        return { rowCount: params[0] === "013" ? 0 : 1, rows: [] };
      }
      if (sql.includes("CREATE INDEX IF NOT EXISTS products_created_at_idx")) {
        assert.equal(inTransaction, true);
        applied = true;
      }
      if (sql === "INSERT INTO schema_migrations(version) VALUES ($1)" && params[0] === "013") {
        assert.equal(inTransaction, true);
      }
      return { rowCount: 0, rows: [] };
    },
    release() {},
  };
  const versions = await runMigrations({ connect: async () => client });
  assert.ok(versions.includes("013"));
  assert.equal(applied, true);
});
