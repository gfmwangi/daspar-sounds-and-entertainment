import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { test } from "node:test";
import { createApp } from "../server/app.js";
import { db } from "../server/db/database.js";
import { isAllowedOrderTransition } from "../server/domain/orderStatus.js";

const adminId = "00000000-0000-4000-8000-000000000001";
const orderId = "00000000-0000-4000-8000-000000000040";

async function withApi(run, { authenticated = true } = {}) {
  const originals = {
    getSession: db.getSession,
    consumeRateLimit: db.consumeRateLimit,
    updateOrderStatus: db.updateOrderStatus,
    getOrderById: db.getOrderById,
    getOrderHistory: db.getOrderHistory,
    setOrderTrackingToken: db.setOrderTrackingToken,
    getOrderTrackingByTokenHash: db.getOrderTrackingByTokenHash,
    logAudit: db.logAudit,
  };
  const calls = { status: [], tokenHashes: [], audits: [] };
  let issuedHash = null;
  let currentStatus = "confirmed";
  const order = {
    id: orderId,
    orderNumber: "DASPAR-20261208-ABC123",
    status: "confirmed",
    customerEmail: "private@example.test",
    customerPhone: "+254700000000",
    deliveryAddress: "Private address",
    internalNotes: "Private administrator note",
    createdAt: "2026-12-08T11:00:00.000Z",
    updatedAt: "2026-12-08T11:00:00.000Z",
    items: [{ productName: "Synthetic speaker", quantity: 2 }],
  };
  const safeTracking = {
    orderNumber: order.orderNumber,
    status: "preparing",
    createdAt: order.createdAt,
    updatedAt: "2026-12-08T12:00:00.000Z",
    items: [{ productName: "Synthetic speaker", quantity: 2 }],
    statusHistory: [
      { fromStatus: "confirmed", toStatus: "preparing", changedAt: "2026-12-08T12:00:00.000Z" },
    ],
  };
  db.getSession = async () => authenticated
    ? { adminId, adminEmail: "owner@example.test", role: "admin" }
    : null;
  db.consumeRateLimit = async () => ({ allowed: true, remaining: 29, retryAfter: 0 });
  db.updateOrderStatus = async (...args) => {
    calls.status.push(args);
    const [, status, reason] = args;
    if (status === currentStatus) return { notChanged: true, previousStatus: currentStatus, status };
    if (!isAllowedOrderTransition(currentStatus, status)) {
      return { invalidTransition: true, previousStatus: currentStatus, status };
    }
    if (status === "cancelled" && !reason) return { missingReason: true, previousStatus: currentStatus, status };
    const previousStatus = currentStatus;
    currentStatus = status;
    return {
      previousStatus,
      status,
      order: { id: orderId, orderNumber: order.orderNumber, status, updatedAt: order.updatedAt },
    };
  };
  db.getOrderById = async (id) => id === orderId ? { ...order, status: currentStatus } : null;
  db.getOrderHistory = async () => [{
    id: "00000000-0000-4000-8000-000000000070",
    fromStatus: "draft",
    toStatus: "confirmed",
    adminId,
    adminEmail: "owner@example.test",
    reason: "Customer confirmed",
    changedAt: "2026-12-08T11:30:00.000Z",
  }];
  db.setOrderTrackingToken = async (id, hash, expiresAt) => {
    calls.tokenHashes.push({ id, hash, expiresAt });
    issuedHash = hash;
    return id === orderId;
  };
  db.getOrderTrackingByTokenHash = async (hash) => {
    calls.lookupHash = hash;
    return hash === issuedHash ? safeTracking : null;
  };
  db.logAudit = async (entry) => {
    calls.audits.push(entry);
    return entry;
  };

  const listener = createApp().listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    listener.once("listening", resolve);
    listener.once("error", reject);
  });
  const baseUrl = `http://127.0.0.1:${listener.address().port}`;
  const api = (route, options = {}) => fetch(`${baseUrl}${route}`, {
    ...options,
    headers: {
      Origin: "http://localhost:3000",
      ...(authenticated ? { Cookie: "daspar_session=synthetic-session-token" } : {}),
      ...(options.headers || {}),
    },
  });

  try {
    await run({ api, baseUrl, calls, order });
  } finally {
    await new Promise((resolve) => listener.close(resolve));
    Object.assign(db, originals);
  }
}

test("order status transitions require cancellation reasons and return status history", async () => {
  await withApi(async ({ api, calls }) => {
    const missingReason = await api(`/api/admin/orders/${orderId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "cancelled" }),
    });
    assert.equal(missingReason.status, 400);
    assert.equal(calls.status.length, 0);

    const cancellation = await api(`/api/admin/orders/${orderId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "cancelled", reason: "Customer cancelled." }),
    });
    assert.equal(cancellation.status, 200);
    assert.equal((await cancellation.json()).order.status, "cancelled");
    assert.equal(calls.status[0][1], "cancelled");
    assert.equal(calls.status[0][2], "Customer cancelled.");
    assert.equal(calls.status[0][3], adminId);
    assert.match(calls.audits[0].details, /Customer cancelled\./);

    const terminalUpdate = await api(`/api/admin/orders/${orderId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "confirmed", reason: "Attempted reopen." }),
    });
    assert.equal(terminalUpdate.status, 400);

    const history = await api(`/api/admin/orders/${orderId}/status-history`);
    assert.equal(history.status, 200);
    const entries = await history.json();
    assert.equal(entries[0].toStatus, "confirmed");
    assert.equal(entries[0].adminEmail, "owner@example.test");
  });
});

test("public tracking issues hashed expiring tokens and returns customer-safe details", async () => {
  await withApi(async ({ api, calls, baseUrl }) => {
    const issue = await api(`/api/admin/orders/${orderId}/tracking-token`, {
      method: "POST",
    });
    assert.equal(issue.status, 201);
    const { trackingToken, expiresAt } = await issue.json();
    assert.match(trackingToken, /^[A-Za-z0-9_-]{43}$/);
    assert.ok(Date.parse(expiresAt) > Date.now());
    const expectedHash = crypto.createHash("sha256").update(trackingToken).digest("hex");
    assert.equal(calls.tokenHashes[0].hash, expectedHash);
    assert.notEqual(calls.tokenHashes[0].hash, trackingToken);
    const trackingAudit = calls.audits.find((entry) => entry.action === "ISSUE_ORDER_TRACKING_TOKEN");
    assert.ok(trackingAudit);
    assert.doesNotMatch(trackingAudit.details, new RegExp(trackingToken));

    const tracking = await fetch(`${baseUrl}/api/public/orders/track/${trackingToken}`);
    assert.equal(tracking.status, 200);
    assert.equal(calls.lookupHash, expectedHash);
    const responseText = await tracking.text();
    assert.doesNotMatch(responseText, /private@example\.test|254700000000|Private address|administrator note/);
    const body = JSON.parse(responseText);
    assert.deepEqual(Object.keys(body).sort(), ["createdAt", "items", "orderNumber", "status", "statusHistory", "updatedAt"].sort());
    assert.equal(body.statusHistory[0].toStatus, "preparing");

    const invalid = await fetch(`${baseUrl}/api/public/orders/track/not-a-valid-token`);
    assert.equal(invalid.status, 404);
    const unknown = await fetch(`${baseUrl}/api/public/orders/track/${crypto.randomBytes(32).toString("base64url")}`);
    assert.equal(unknown.status, 404);
  });

  test("order tracking migration stores only token hashes and expiration metadata", async () => {
    const migration = await fs.readFile(new URL("../server/db/migrations/011_order_tracking.sql", import.meta.url), "utf8");
    assert.match(migration, /tracking_token_hash CHAR\(64\)/);
    assert.match(migration, /tracking_token_expires_at TIMESTAMPTZ/);
    assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS orders_tracking_token_hash_unique_idx/);
    assert.doesNotMatch(migration, /\btracking_token\s+(?:TEXT|VARCHAR)/);
  });
});

test("status history and tracking-token issuance require administrator authentication", async () => {
  await withApi(async ({ api }) => {
    const statusHistory = await api(`/api/admin/orders/${orderId}/status-history`);
    const issueToken = await api(`/api/admin/orders/${orderId}/tracking-token`, { method: "POST" });
    assert.equal(statusHistory.status, 401);
    assert.equal(issueToken.status, 401);
  }, { authenticated: false });
});
