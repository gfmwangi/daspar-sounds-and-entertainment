import assert from "node:assert/strict";
import { test } from "node:test";
import { renderNotificationEmail } from "../server/services/notificationTemplates.js";
import { sendEmail } from "../server/services/notificationEmail.js";

test("notification templates render branded text and escaped HTML without private fields", () => {
  const email = renderNotificationEmail("enquiry_received_admin", {
    name: "<Customer>",
    email: "customer@example.test",
    subject: "PA system & setup",
    message: "<script>alert('x')</script>",
    internalNotes: "Never include this",
    trackingToken: "secret-tracking-token",
  });

  assert.equal(email.subject, "Website inquiry: PA system & setup");
  assert.match(email.text, /<Customer>/);
  assert.doesNotMatch(email.html, /<script>/);
  assert.match(email.html, /&lt;script&gt;/);
  assert.doesNotMatch(email.text, /Never include this|secret-tracking-token/);
  assert.match(email.html, /DASPAR Sounds &amp; Entertainment/);
});

test("order customer template never renders private status reasons or tracking credentials", () => {
  const email = renderNotificationEmail("order_status_changed", {
    customerName: "Customer",
    orderNumber: "DASPAR-20261209-ABC123",
    status: "preparing",
    reason: "Internal scheduling note",
    trackingToken: "secret-tracking-token",
  });

  assert.match(email.text, /DASPAR-20261209-ABC123/);
  assert.match(email.text, /preparing/);
  assert.doesNotMatch(email.text, /Internal scheduling note|secret-tracking-token/);
  assert.doesNotMatch(email.html, /Internal scheduling note|secret-tracking-token/);
});

test("customer receipts and business order alerts use only their intended event data", () => {
  const enquiryReceipt = renderNotificationEmail("enquiry_received_customer", {
    name: "Customer",
    subject: "PA system",
    message: "private inquiry body",
    internalNotes: "private note",
  });
  assert.match(enquiryReceipt.text, /received your message/i);
  assert.doesNotMatch(enquiryReceipt.text, /private inquiry body|private note/);

  const statusReceipt = renderNotificationEmail("enquiry_status_changed", {
    name: "Customer",
    subject: "PA system",
    status: "resolved",
    reason: "internal reason",
  });
  assert.match(statusReceipt.text, /resolved/);
  assert.doesNotMatch(statusReceipt.text, /internal reason/);

  const orderAlert = renderNotificationEmail("order_created_admin", {
    orderNumber: "DASPAR-TEST-1",
    customerName: "Customer",
    items: [{ productName: "Speaker", quantity: 2 }],
    internalNotes: "private order note",
    trackingToken: "secret-token",
  });
  assert.match(orderAlert.text, /2 × Speaker/);
  assert.doesNotMatch(orderAlert.text, /private order note|secret-token/);
});

test("email transport sends both multipart alternatives and sanitizes provider errors", async () => {
  const calls = [];
  const result = await sendEmail({
    recipient: "recipient@example.test",
    subject: "Test email",
    text: "Plain text",
    html: "<p>HTML</p>",
  }, {
    apiKey: "synthetic-api-key",
    sender: "DASPAR <noreply@example.test>",
    ResendClient: class {
      constructor(apiKey) {
        assert.equal(apiKey, "synthetic-api-key");
        this.emails = {
          send: async (message) => {
            calls.push(message);
            return { data: { id: "provider-id" }, error: null };
          },
        };
      }
    },
  });

  assert.deepEqual(result, { accepted: true, providerMessageId: "provider-id" });
  assert.deepEqual(calls[0], {
    from: "DASPAR <noreply@example.test>",
    to: ["recipient@example.test"],
    subject: "Test email",
    text: "Plain text",
    html: "<p>HTML</p>",
  });

  const failed = await sendEmail({ recipient: "recipient@example.test", subject: "x", text: "x", html: "x" }, {
    apiKey: "synthetic-api-key",
    sender: "sender@example.test",
    ResendClient: class {
      constructor() {
        this.emails = { send: async () => ({ error: { name: "ProviderError", code: "rate_limit", message: "do not leak this" } }) };
      }
    },
  });
  assert.deepEqual(failed, {
    accepted: false,
    errorCode: "rate_limit",
    details: { name: "ProviderError", code: "rate_limit" },
  });
});
