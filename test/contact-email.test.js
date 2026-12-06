import assert from "node:assert/strict";
import { test } from "node:test";
import { sendContactInquiryEmail } from "../server/services/contactEmail.js";
import { contactRateLimitPolicy } from "../server/middleware/rateLimiter.js";

const inquiry = {
  name: "Synthetic Contact Test",
  email: "visitor@example.test",
  subject: "Synthetic inquiry test",
  message: "This is a synthetic test inquiry; do not respond.",
};

test("contact email payload targets DASPAR and uses the customer as Reply-To", async () => {
  let request;
  class StubResend {
    constructor(key) {
      assert.equal(key, "re_test_placeholder");
      this.emails = {
        send: async (payload) => {
          request = payload;
          return { data: { id: "synthetic-provider-acceptance" }, error: null };
        },
      };
    }
  }

  const result = await sendContactInquiryEmail(inquiry, {
    apiKey: "re_test_placeholder",
    sender: "DASPAR Test <test@verified.example.test>",
    recipient: "dasparent@outlook.com",
    ResendClient: StubResend,
  });

  assert.deepEqual(result, { accepted: true });
  assert.equal(request.to[0], "dasparent@outlook.com");
  assert.equal(request.replyTo, inquiry.email);
  assert.equal(request.from, "DASPAR Test <test@verified.example.test>");
  assert.equal(request.subject, `Website inquiry: ${inquiry.subject}`);
  assert.match(request.text, /Synthetic Contact Test/);
  assert.match(request.text, /visitor@example\.test/);
  assert.match(request.text, /This is a synthetic test inquiry/);
});

test("contact email does not report acceptance for missing configuration or provider errors", async () => {
  const missing = await sendContactInquiryEmail(inquiry, {
    apiKey: "",
    sender: "",
    recipient: "dasparent@outlook.com",
  });
  assert.deepEqual(missing, {
    accepted: false,
    reason: "configuration",
    missingConfiguration: ["RESEND_API_KEY", "EMAIL_FROM"],
  });

  class RejectingResend {
    constructor() {
      this.emails = { send: async () => ({ data: null, error: { name: "validation_error", statusCode: 422, message: "private diagnostic" } }) };
    }
  }
  const rejected = await sendContactInquiryEmail(inquiry, {
    apiKey: "re_test_placeholder",
    sender: "sender@verified.example.test",
    recipient: "dasparent@outlook.com",
    ResendClient: RejectingResend,
  });
  assert.deepEqual(rejected, {
    accepted: false,
    reason: "provider",
    details: { name: "validation_error", statusCode: 422 },
  });
});

test("development contact limiting is separate and more forgiving while production settings stay unchanged", () => {
  assert.deepEqual(contactRateLimitPolicy({ isProduction: false, nodeEnv: "development", maxAttempts: 5 }), {
    keyPrefix: "contact:development",
    maxHits: 20,
  });
  assert.deepEqual(contactRateLimitPolicy({ isProduction: true, nodeEnv: "production", maxAttempts: 5 }), {
    keyPrefix: "contact",
    maxHits: 5,
  });
});
