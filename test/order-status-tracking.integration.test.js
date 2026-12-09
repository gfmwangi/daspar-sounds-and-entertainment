import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";
import { Database } from "../server/db/database.js";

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

test("order tracking migration and status transitions persist atomically in isolated PostgreSQL", {
  skip: isolatedDatabaseSkipReason(),
}, async () => {
  const database = new Database();
  const orderId = crypto.randomUUID();
  const adminId = crypto.randomUUID();
  const adminEmail = `order-tracking-${crypto.randomUUID()}@example.test`;
  const orderNumber = `DASPAR-TEST-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const lifecycleOrders = [
    { id: crypto.randomUUID(), number: `DASPAR-TEST-${crypto.randomUUID().slice(0, 8).toUpperCase()}`, status: "preparing" },
    { id: crypto.randomUUID(), number: `DASPAR-TEST-${crypto.randomUUID().slice(0, 8).toUpperCase()}`, status: "ready" },
    { id: crypto.randomUUID(), number: `DASPAR-TEST-${crypto.randomUUID().slice(0, 8).toUpperCase()}`, status: "delivered" },
    { id: crypto.randomUUID(), number: `DASPAR-TEST-${crypto.randomUUID().slice(0, 8).toUpperCase()}`, status: "cancelled" },
  ];

  try {
    const identity = await database.pool.query(`SELECT current_database() AS database_name,
      inet_server_addr()::text AS server_host, inet_server_port() AS server_port`);
    const row = identity.rows[0];
    assert.deepEqual({
      database_name: row.database_name,
      server_host: row.server_host?.replace(/\/\d+$/, ""),
      server_port: row.server_port,
    }, {
      database_name: "daspar_test_isolated",
      server_host: "127.0.0.1",
      server_port: 5432,
    }, "The connected PostgreSQL identity must be the isolated test target.");

    await database.init();
    const migration = await database.pool.query(
      "SELECT version FROM schema_migrations WHERE version='011'",
    );
    assert.equal(migration.rowCount, 1, "The normal migration runner must record migration 011.");

    await database.pool.query(
      `INSERT INTO admins(id,email,salt,password_hash)
       VALUES($1,$2,'synthetic-salt','synthetic-hash')`,
      [adminId, adminEmail],
    );
    await database.pool.query(
      `INSERT INTO orders(
        id,order_number,customer_name,customer_phone,status,currency,
        subtotal_amount,additional_cost_amount,total_amount
      ) VALUES($1,$2,'Synthetic Customer','+254700000000','draft','KES',100,0,100)`,
      [orderId, orderNumber],
    );
    await database.pool.query(
      `INSERT INTO order_status_history(
        id,order_id,from_status,to_status,changed_by_admin_id,reason
      ) VALUES($1,$2,NULL,'draft',$3,'Order created')`,
      [crypto.randomUUID(), orderId, adminId],
    );

    await assert.rejects(
      () => database.updateOrderStatus(orderId, "confirmed", "Synthetic transition", crypto.randomUUID()),
      (error) => error.code === "23503",
    );
    let order = await database.pool.query("SELECT status FROM orders WHERE id=$1", [orderId]);
    let history = await database.getOrderHistory(orderId);
    assert.equal(order.rows[0].status, "draft", "A failed history insert must roll back the status update.");
    assert.equal(history.length, 1, "A failed transition must not append history.");

    const concurrent = await Promise.all([
      database.updateOrderStatus(orderId, "confirmed", "Confirmed by administrator.", adminId),
      database.updateOrderStatus(orderId, "cancelled", "Cancelled by administrator.", adminId),
    ]);
    assert.ok(concurrent.some((result) => !result.invalidTransition), "At least one request must apply.");
    assert.ok(concurrent.every((result) => result.invalidTransition || result.status), "Each concurrent result must be applied or rejected against the locked current status.");

    order = await database.pool.query("SELECT status FROM orders WHERE id=$1", [orderId]);
    history = await database.getOrderHistory(orderId);
    let statusInHistory = null;
    for (const entry of history) {
      assert.equal(entry.fromStatus, statusInHistory, "History must be a chronological status chain.");
      statusInHistory = entry.toStatus;
    }
    assert.equal(statusInHistory, order.rows[0].status);
    assert.equal(history.length, 1 + concurrent.filter((result) => !result.invalidTransition).length);

    for (const lifecycleOrder of lifecycleOrders) {
      await database.pool.query(
        `INSERT INTO orders(
          id,order_number,customer_name,customer_phone,status,currency,
          subtotal_amount,additional_cost_amount,total_amount
        ) VALUES($1,$2,'Synthetic Customer','+254700000000',$3,'KES',100,0,100)`,
        [lifecycleOrder.id, lifecycleOrder.number, lifecycleOrder.status],
      );
      await database.pool.query(
        `INSERT INTO order_status_history(
          id,order_id,from_status,to_status,changed_by_admin_id,reason
        ) VALUES($1,$2,NULL,$3,$4,'Order created')`,
        [crypto.randomUUID(), lifecycleOrder.id, lifecycleOrder.status, adminId],
      );
    }

    for (const lifecycleOrder of lifecycleOrders.slice(0, 2)) {
      const cancellation = await database.updateOrderStatus(
        lifecycleOrder.id,
        "cancelled",
        "Synthetic cancellation reason.",
        adminId,
      );
      assert.equal(cancellation.status, "cancelled");
      const lifecycleHistory = await database.getOrderHistory(lifecycleOrder.id);
      assert.equal(lifecycleHistory.at(-1).fromStatus, lifecycleOrder.status);
    }
    for (const terminalOrder of lifecycleOrders.slice(2)) {
      const reopening = await database.updateOrderStatus(terminalOrder.id, "confirmed", "Attempted reopen.", adminId);
      assert.equal(reopening.invalidTransition, true);
      assert.equal((await database.getOrderHistory(terminalOrder.id)).length, 1);
    }

    const rawToken = crypto.randomBytes(32).toString("base64url");
    const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
    const expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
    assert.equal(await database.setOrderTrackingToken(orderId, tokenHash, expiresAt), true);
    const tracked = await database.getOrderTrackingByTokenHash(tokenHash);
    assert.equal(tracked.orderNumber, orderNumber);
    assert.deepEqual(Object.keys(tracked).sort(), [
      "createdAt", "items", "orderNumber", "status", "statusHistory", "updatedAt",
    ]);
    assert.equal(JSON.stringify(tracked).includes("Synthetic Customer"), false);
    assert.equal(JSON.stringify(tracked).includes("+254700000000"), false);
    assert.equal(JSON.stringify(tracked).includes("Cancelled by administrator."), false);

    const expiredHash = crypto.createHash("sha256").update(crypto.randomBytes(32)).digest("hex");
    await database.setOrderTrackingToken(orderId, expiredHash, new Date(Date.now() - 1000).toISOString());
    assert.equal(await database.getOrderTrackingByTokenHash(expiredHash), null);
    assert.equal(await database.getOrderTrackingByTokenHash(tokenHash), null, "Rotating a token invalidates its previous hash.");
  } finally {
    await database.pool.query("DELETE FROM orders WHERE id=ANY($1::uuid[])", [[orderId, ...lifecycleOrders.map((order) => order.id)]]).catch(() => {});
    await database.pool.query("DELETE FROM admins WHERE id=$1", [adminId]).catch(() => {});
    await database.close();
  }
});
