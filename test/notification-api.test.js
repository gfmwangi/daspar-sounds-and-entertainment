import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../server/app.js";
import { db } from "../server/db/database.js";

const notificationId = "00000000-0000-4000-8000-000000000022";

async function withNotificationApi(run, authenticated = true) {
  const originals = {
    getSession: db.getSession,
    consumeRateLimit: db.consumeRateLimit,
    getNotifications: db.getNotifications,
    getNotificationById: db.getNotificationById,
    getNotificationStats: db.getNotificationStats,
    retryNotification: db.retryNotification,
    logAudit: db.logAudit,
  };
  const calls = { list: [], retries: [], audits: [] };
  db.getSession = async () => authenticated
    ? { adminId: "00000000-0000-4000-8000-000000000001", adminEmail: "owner@example.test", role: "admin" }
    : null;
  db.consumeRateLimit = async () => ({ allowed: true, remaining: 9, retryAfter: 0 });
  db.getNotifications = async (filters) => {
    calls.list.push(filters);
    return {
      notifications: [{
        id: notificationId,
        eventType: "order_status_changed",
        status: "failed",
        recipient: "customer@example.test",
        attemptCount: 5,
        maxAttempts: 5,
        lastErrorCode: "provider_error",
        createdAt: "2026-12-09T08:00:00.000Z",
      }],
      total: 1,
    };
  };
  db.getNotificationById = async (id) => id === notificationId
    ? { id, eventType: "order_status_changed", status: "failed", recipient: "customer@example.test", payload: { reason: "private" }, attemptCount: 5, maxAttempts: 5 }
    : null;
  db.getNotificationStats = async () => ({ pending: 2, processing: 1, sent: 7, failed: 3, total: 13 });
  db.retryNotification = async (id) => {
    calls.retries.push(id);
    if (id !== notificationId) return { notFound: true };
    return { retryQueued: true, manualRetryCount: 1 };
  };
  db.logAudit = async (event) => calls.audits.push(event);

  const listener = createApp().listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    listener.once("listening", resolve);
    listener.once("error", reject);
  });
  const baseUrl = `http://127.0.0.1:${listener.address().port}`;
  const api = (path, options = {}) => fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      Origin: "http://localhost:3000",
      ...(authenticated ? { Cookie: "daspar_session=synthetic-session-token" } : {}),
      ...(options.headers || {}),
    },
  });
  try {
    await run({ api, calls });
  } finally {
    await new Promise((resolve) => listener.close(resolve));
    Object.assign(db, originals);
  }
}

test("notification admin endpoints authenticate, filter, paginate, and mask recipient addresses", async () => {
  await withNotificationApi(async ({ api, calls }) => {
    const list = await api("/api/admin/notifications?page=2&pageSize=10&status=failed&type=order_status_changed&recipient=customer");
    assert.equal(list.status, 200);
    assert.equal(list.headers.get("x-total-count"), "1");
    assert.equal(list.headers.get("x-page"), "2");
    assert.deepEqual(calls.list[0], {
      page: 2,
      limit: 10,
      status: "failed",
      type: "order_status_changed",
      recipient: "customer",
      createdFrom: undefined,
      createdTo: undefined,
    });
    const body = await list.json();
    assert.equal(body[0].recipient, "c***@example.test");
    assert.equal("payload" in body[0], false);

    const invalid = await api("/api/admin/notifications?page=0");
    assert.equal(invalid.status, 400);
    const invalidType = await api("/api/admin/notifications?type=not_a_notification");
    assert.equal(invalidType.status, 400);
    const invalidDate = await api("/api/admin/notifications?createdFrom=tomorrow");
    assert.equal(invalidDate.status, 400);

    const detail = await api(`/api/admin/notifications/${notificationId}`);
    assert.equal(detail.status, 200);
    const detailBody = await detail.json();
    assert.equal(detailBody.recipient, "c***@example.test");
    assert.equal("payload" in detailBody, false);
    const missing = await api("/api/admin/notifications/00000000-0000-4000-8000-000000000099");
    assert.equal(missing.status, 404);

    const stats = await api("/api/admin/notifications/stats");
    assert.deepEqual(await stats.json(), { pending: 2, processing: 1, sent: 7, failed: 3, total: 13 });
  });
});

test("notification retry is protected and audited", async () => {
  await withNotificationApi(async ({ api, calls }) => {
    const response = await api(`/api/admin/notifications/${notificationId}/retry`, { method: "POST" });
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { success: true, queued: true });
    assert.deepEqual(calls.retries, [notificationId]);
    assert.equal(calls.audits[0].action, "RETRY_NOTIFICATION");
    assert.doesNotMatch(calls.audits[0].details, /customer@example\.test/);
  });
});

test("notification admin APIs reject unauthenticated requests", async () => {
  await withNotificationApi(async ({ api }) => {
    const list = await api("/api/admin/notifications");
    const detail = await api(`/api/admin/notifications/${notificationId}`);
    const stats = await api("/api/admin/notifications/stats");
    const retry = await api(`/api/admin/notifications/${notificationId}/retry`, { method: "POST" });
    assert.deepEqual([list.status, detail.status, stats.status, retry.status], [401, 401, 401, 401]);
  }, false);
});
