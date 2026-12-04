import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";

const contactSource = await readFile(new URL("../client/src/contact.js", import.meta.url), "utf8");

function createHarness({ values, fetchImpl }) {
  const inputs = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, {
    value,
    type: name === "email" ? "email" : "text",
    attributes: {},
    listeners: {},
    addEventListener(type, listener) { this.listeners[type] = listener; },
    setAttribute(name, attributeValue) { this.attributes[name] = attributeValue; },
    focus() { this.focused = true; },
  }]));
  const errors = Object.fromEntries(["name", "email", "subject", "message"].map((name) => [name, { textContent: "" }]));
  const status = { textContent: "", style: {} };
  const submitButton = { disabled: false };
  const form = {
    elements: inputs,
    listeners: {},
    addEventListener(type, listener) { this.listeners[type] = listener; },
    querySelector() { return submitButton; },
    reset() { this.resetCalled = true; },
  };
  const selectors = {
    "#contact-form": form,
    "#form-status": status,
    "#name-error": errors.name,
    "#email-error": errors.email,
    "#subject-error": errors.subject,
    "#message-error": errors.message,
  };
  class FormDataStub {
    constructor(source) { this.source = source; }
    get(name) { return this.source.elements[name].value; }
  }
  vm.runInNewContext(contactSource, {
    document: { querySelector: (selector) => selectors[selector] || null },
    FormData: FormDataStub,
    fetch: fetchImpl,
  });
  return { form, errors, inputs, status, submitButton, submit: form.listeners.submit };
}

function jsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => "application/json; charset=utf-8" },
    json: async () => payload,
  };
}

const validValues = {
  name: "Synthetic Visitor",
  email: "visitor@example.test",
  subject: "Synthetic browser test",
  message: "Synthetic test inquiry only.",
};

test("contact form blocks duplicate submits and only shows success after API confirmation", async () => {
  let requestCount = 0;
  let finishFetch;
  const pendingResponse = new Promise((resolve) => { finishFetch = resolve; });
  const harness = createHarness({ values: validValues, fetchImpl: async () => {
    requestCount += 1;
    return pendingResponse;
  } });
  const event = { preventDefault() {} };

  const firstSubmit = harness.submit(event);
  await harness.submit(event);
  assert.equal(requestCount, 1);
  assert.equal(harness.submitButton.disabled, true);
  assert.match(harness.status.textContent, /Submitting/i);

  finishFetch(jsonResponse(201, { success: true, message: "Accepted by the email service." }));
  await firstSubmit;
  assert.equal(harness.status.textContent, "Accepted by the email service.");
  assert.equal(harness.form.resetCalled, true);
  assert.equal(harness.submitButton.disabled, false);
});

test("contact form keeps client validation and shows rate-limit and send failures", async () => {
  let requestCount = 0;
  const invalid = createHarness({
    values: { ...validValues, email: "not-an-email" },
    fetchImpl: async () => { requestCount += 1; throw new Error("should not send invalid fields"); },
  });
  await invalid.submit({ preventDefault() {} });
  assert.equal(requestCount, 0);
  assert.equal(invalid.status.textContent, "Please correct the highlighted fields.");
  assert.equal(invalid.inputs.email.attributes["aria-invalid"], "true");

  const limited = createHarness({
    values: validValues,
    fetchImpl: async () => jsonResponse(429, { error: "Too many requests", message: "Too many contact submissions.", retryAfter: 120 }),
  });
  await limited.submit({ preventDefault() {} });
  assert.match(limited.status.textContent, /about 2 minute/);
  assert.equal(limited.form.resetCalled, undefined);

  const failed = createHarness({
    values: validValues,
    fetchImpl: async () => jsonResponse(503, { error: "Sorry, we couldn't send your inquiry." }),
  });
  await failed.submit({ preventDefault() {} });
  assert.match(failed.status.textContent, /couldn't send your inquiry/i);
  assert.equal(failed.form.resetCalled, undefined);
});
