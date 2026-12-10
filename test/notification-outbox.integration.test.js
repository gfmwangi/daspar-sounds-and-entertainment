import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";
import { Database } from "../server/db/database.js";
import { createNotificationWorker } from "../server/services/notificationWorker.js";

function isolatedDatabaseSkipReason() {
  const value = process.env.DATABASE_URL;
  if (!value) return "DATABASE_URL is not configured.";
  let url;
  try {
    url = new URL(value);
  } catch {
    return "DATABASE_URL is invalid.";
  }
  if (url.hostname !== "127.0.0.1"
    || (url.port || "5432") !== "5432"
    || url.pathname !== "/daspar_test_isolated"
    || !url.password) {
    return "Only the password-authenticated isolated daspar_test_isolated database is permitted.";
  }
  return false;
}

test("notification outbox enqueues business events atomically, claims once, and bounds retries", {
  skip: isolatedDatabaseSkipReason(),
}, async () => {
  const database = new Database();
  const secondWorkerDatabase = new Database();
  const adminId = crypto.randomUUID();
  const adminEmail = `notifications-${crypto.randomUUID()}@example.test`;
  let enquiryId;
  let orderId;

  try {
    const identity = await database.pool.query(`SELECT current_database() AS database_name,
      inet_server_addr()::text AS server_host, inet_server_port() AS server_port`);
    const identityRow = identity.rows[0];
    assert.deepEqual({
      database_name: identityRow.database_name,
      server_host: identityRow.server_host?.replace(/\/\d+$/, ""),
      server_port: identityRow.server_port,
    }, {
      database_name: "daspar_test_isolated",
      server_host: "127.0.0.1",
      server_port: 5432,
    }, "The connected PostgreSQL identity must be the isolated test target.");

    await database.init();
    const migration = await database.pool.query("SELECT version FROM schema_migrations WHERE version='012'");
    assert.equal(migration.rowCount, 1, "The migration runner must record migration 012.");

    await database.pool.query(
      `INSERT INTO admins(id,email,salt,password_hash)
       VALUES($1,$2,'synthetic-salt','synthetic-hash')`,
      [adminId, adminEmail],
    );

    const inquiry = await database.addContactInquiry({
      name: "Synthetic Notification Customer",
      email: `enquiry-${crypto.randomUUID()}@example.test`,
      subject: "Synthetic outbox integration test",
      message: "Synthetic content only; do not contact.",
    });
    enquiryId = inquiry.id;
    let rows = await database.pool.query(
      "SELECT id,event_type,status FROM notification_outbox WHERE enquiry_id=$1 ORDER BY event_type",
      [enquiryId],
    );
    assert.deepEqual(rows.rows.map((row) => row.event_type), ["enquiry_received_admin", "enquiry_received_customer"]);
    assert.ok(rows.rows.every((row) => row.status === "pending"));

    await database.transaction(async (client) => {
      await database.enqueueNotification(client, {
        dedupeKey: `enquiry:${enquiryId}:received:business`,
        eventType: "enquiry_received_admin",
        recipientEmail: "another@example.test",
        enquiryId,
      });
    });
    rows = await database.pool.query("SELECT COUNT(*)::int AS count FROM notification_outbox WHERE enquiry_id=$1", [enquiryId]);
    assert.equal(rows.rows[0].count, 2, "Deduplication prevents a duplicate logical event.");

    const changedEnquiry = await database.updateContactInquiryStatus(enquiryId, "in_progress", "Synthetic status transition", adminId);
    assert.equal(changedEnquiry.status, "in_progress");
    rows = await database.pool.query(
      "SELECT event_type,event_data FROM notification_outbox WHERE enquiry_id=$1 ORDER BY created_at,id",
      [enquiryId],
    );
    assert.equal(rows.rows.length, 3);
    assert.ok(rows.rows.some((row) => row.event_type === "enquiry_status_changed" && row.event_data.status === "in_progress"));

    const product = (await database.getProducts())[0];
    assert.ok(product, "The isolated test database has a seeded product fixture.");
    const created = await database.createOrder({
      customer: {
        name: "Synthetic Order Customer",
        email: `order-${crypto.randomUUID()}@example.test`,
        phone: "+254700000000",
      },
      items: [{ productId: product.id, quantity: 1, unitPrice: "12.00" }],
      additionalCostAmount: "0.00",
      currency: "KES",
    }, adminId);
    orderId = created.order.id;
    rows = await database.pool.query(
      "SELECT event_type,status FROM notification_outbox WHERE order_id=$1 ORDER BY event_type",
      [orderId],
    );
    assert.deepEqual(rows.rows.map((row) => row.event_type), ["order_created_admin", "order_created_customer"]);
    assert.ok(rows.rows.every((row) => row.status === "pending"));

    const orderStatus = await database.updateOrderStatus(orderId, "confirmed", "Synthetic confirmation", adminId);
    assert.equal(orderStatus.status, "confirmed");
    rows = await database.pool.query("SELECT COUNT(*)::int AS count FROM notification_outbox WHERE order_id=$1", [orderId]);
    assert.equal(rows.rows[0].count, 3);

    const [claimedA, claimedB] = await Promise.all([
      database.claimNotifications(2),
      secondWorkerDatabase.claimNotifications(2),
    ]);
    const claimedIds = [...claimedA, ...claimedB].map((row) => row.id);
    assert.equal(claimedIds.length, 4);
    assert.equal(new Set(claimedIds).size, claimedIds.length, "Concurrent workers must never claim the same event.");

    const failedNotification = claimedA[0];
    for (let manualRetryCount = 1; manualRetryCount <= 3; manualRetryCount += 1) {
      await database.pool.query(
        `UPDATE notification_outbox
         SET status='processing',attempt_count=4,locked_at=NOW()
         WHERE id=$1`,
        [failedNotification.id],
      );
      await database.markNotificationFailed(failedNotification.id, "provider_error");
      const retry = await database.retryNotification(failedNotification.id);
      assert.equal(retry.retryQueued, true);
      assert.equal(retry.manualRetryCount, manualRetryCount);
    }
    await database.pool.query(
      `UPDATE notification_outbox
       SET status='processing',attempt_count=5,locked_at=NOW()
       WHERE id=$1`,
      [failedNotification.id],
    );
    await database.markNotificationFailed(failedNotification.id, "provider_error");
    assert.equal((await database.retryNotification(failedNotification.id)).ineligible, true);

    const worker = createNotificationWorker({
      repository: database,
      deliver: async () => ({ accepted: false, errorCode: "provider_error" }),
      batchSize: 1,
    });
    const failedWork = await worker.processOnce();
    assert.equal(failedWork.failed, 1);
    const preservedOrder = await database.pool.query("SELECT status FROM orders WHERE id=$1", [orderId]);
    assert.equal(preservedOrder.rows[0].status, "confirmed", "Email delivery failure cannot undo the order transaction.");
  } finally {
    if (orderId) await database.pool.query("DELETE FROM orders WHERE id=$1", [orderId]).catch(() => {});
    if (enquiryId) await database.pool.query("DELETE FROM contact_inquiries WHERE id=$1", [enquiryId]).catch(() => {});
    await database.pool.query("DELETE FROM admins WHERE id=$1", [adminId]).catch(() => {});
    await Promise.all([database.close(), secondWorkerDatabase.close()]);
  }
});
