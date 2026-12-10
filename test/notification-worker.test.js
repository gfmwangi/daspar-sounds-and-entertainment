import assert from "node:assert/strict";
import { test } from "node:test";
import { createNotificationWorker } from "../server/services/notificationWorker.js";

test("notification worker sends claimed events and marks successful delivery", async () => {
  const calls = [];
  const worker = createNotificationWorker({
    repository: {
      claimNotifications: async (limit) => {
        calls.push(["claim", limit]);
        return [{ id: "notification-1", eventType: "order_status_changed" }];
      },
      getNotificationForDelivery: async (id) => ({
        id,
        eventType: "order_status_changed",
        recipient: "customer@example.test",
        data: { orderNumber: "DASPAR-TEST-1", status: "preparing" },
      }),
      markNotificationSent: async (...args) => calls.push(["sent", ...args]),
      markNotificationFailed: async (...args) => calls.push(["failed", ...args]),
    },
    deliver: async (message) => {
      calls.push(["deliver", message]);
      return { accepted: true, providerMessageId: "provider-1" };
    },
    batchSize: 4,
  });

  const result = await worker.processOnce();
  assert.deepEqual(result, { claimed: 1, sent: 1, failed: 0 });
  assert.deepEqual(calls[0], ["claim", 4]);
  assert.ok(calls.some(([type, id, providerId]) => type === "sent" && id === "notification-1" && providerId === "provider-1"));
  const delivered = calls.find(([type]) => type === "deliver")[1];
  assert.match(delivered.html, /DASPAR-TEST-1/);
  assert.match(delivered.text, /preparing/);
});

test("notification worker records sanitized failures without leaking provider diagnostics", async () => {
  const failureCalls = [];
  const worker = createNotificationWorker({
    repository: {
      claimNotifications: async () => [{ id: "notification-2" }],
      getNotificationForDelivery: async () => ({
        id: "notification-2",
        eventType: "enquiry_received_customer",
        recipient: "customer@example.test",
        data: { name: "Customer", subject: "Question" },
      }),
      markNotificationSent: async () => assert.fail("failed email must not be marked sent"),
      markNotificationFailed: async (...args) => failureCalls.push(args),
    },
    deliver: async () => ({ accepted: false, errorCode: "rate_limit" }),
  });

  assert.deepEqual(await worker.processOnce(), { claimed: 1, sent: 0, failed: 1 });
  assert.deepEqual(failureCalls, [["notification-2", "rate_limit"]]);
});

test("notification worker records template and repository errors with a generic code", async () => {
  const failures = [];
  const worker = createNotificationWorker({
    repository: {
      claimNotifications: async () => [{ id: "notification-3" }],
      getNotificationForDelivery: async () => ({ id: "notification-3", eventType: "unsupported", recipient: "x", data: {} }),
      markNotificationSent: async () => assert.fail("invalid template must not be marked sent"),
      markNotificationFailed: async (...args) => failures.push(args),
    },
    deliver: async () => assert.fail("invalid template must not be sent"),
  });

  assert.deepEqual(await worker.processOnce(), { claimed: 1, sent: 0, failed: 1 });
  assert.deepEqual(failures, [["notification-3", "notification_processing_error"]]);
});
