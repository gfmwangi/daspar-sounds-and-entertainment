import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";

const adminSource = (await readFile(new URL("../client/src/admin.js", import.meta.url), "utf8"))
  .replaceAll("import.meta.env.BASE_URL", "\"/\"");
const setupPage = await readFile(new URL("../client/admin/setup.html", import.meta.url), "utf8");
const loginPage = await readFile(new URL("../client/admin/login.html", import.meta.url), "utf8");

function jsonResponse(status, payload) {
  return { ok: status >= 200 && status < 300, status, json: async () => payload };
}

function createHarness(fetchImpl) {
  const elements = Object.fromEntries([
    ["setupAuthorizationToken", "private-test-token"],
    ["email", "owner@example.test"],
    ["password", "A synthetic test passphrase"],
    ["confirmPassword", "A synthetic test passphrase"],
  ].map(([name, value]) => [name, { value, disabled: true }]));
  const form = {
    elements,
    hidden: false,
    listeners: {},
    addEventListener(type, listener) { this.listeners[type] = listener; },
    querySelectorAll() { return Object.values(elements).concat([submitButton]); },
    reset() { for (const input of Object.values(elements)) input.value = ""; },
  };
  const submitButton = { disabled: true };
  const note = { textContent: "" };
  const status = { textContent: "", style: {} };
  const selectors = {
    "#admin-setup-form": form,
    "#admin-setup-runtime-note": note,
    "#admin-setup-message": status,
  };
  const location = { hostname: "daspar.example", replacedWith: "", replace(path) { this.replacedWith = path; } };
  vm.runInNewContext(adminSource, {
    document: {
      querySelector: (selector) => selectors[selector] || null,
      querySelectorAll: () => [],
    },
    window: { location },
    fetch: fetchImpl,
    setTimeout(callback) { callback(); return 1; },
    console,
  });
  return { form, elements, location, note, status, submit: form.listeners.submit, submitButton };
}

test("setup and sign-in pages keep the intended separate field sets and setup field order", () => {
  const fieldNames = ["setupAuthorizationToken", "email", "password", "confirmPassword"];
  const positions = fieldNames.map((name) => setupPage.indexOf(`name="${name}"`));
  assert.ok(positions.every((position) => position >= 0));
  assert.deepEqual([...positions].sort((a, b) => a - b), positions);
  assert.match(setupPage, /type="password"[^>]*name="setupAuthorizationToken"|name="setupAuthorizationToken"[^>]*type="password"/);
  assert.match(setupPage, /Create Administrator Account/);
  assert.doesNotMatch(loginPage, /setupAuthorizationToken|name="confirmPassword"|name="setupAuthorizationToken"/);
  assert.match(loginPage, /name="email"/);
  assert.match(loginPage, /name="password"/);
  assert.match(loginPage, />Sign in to Dashboard/);
});

test("setup form submits and clears the authorization token, shows success, and redirects to sign-in", async () => {
  let requestBody;
  const harness = createHarness(async (url, options) => {
    if (url.endsWith("/setup/status")) return jsonResponse(200, { setupComplete: false });
    requestBody = JSON.parse(options.body);
    return jsonResponse(201, { setupComplete: true, message: "Account created." });
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(harness.elements.setupAuthorizationToken.disabled, false);
  await harness.submit({ preventDefault() {} });
  assert.equal(requestBody.setupAuthorizationToken, "private-test-token");
  assert.equal(harness.elements.setupAuthorizationToken.value, "");
  assert.equal(harness.form.hidden, true);
  assert.equal(harness.note.textContent, "Account created. Redirecting to sign-in…");
  assert.equal(harness.location.replacedWith, "/admin/login.html");
});

test("setup token clears after a failed attempt and setup-complete state redirects to sign-in", async () => {
  const failed = createHarness(async (url) => url.endsWith("/setup/status")
    ? jsonResponse(200, { setupComplete: false })
    : jsonResponse(403, { error: "The setup authorization is invalid or expired." }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  await failed.submit({ preventDefault() {} });
  assert.equal(failed.elements.setupAuthorizationToken.value, "");
  assert.equal(failed.elements.setupAuthorizationToken.disabled, false);
  assert.match(failed.status.textContent, /invalid or expired/i);

  const complete = createHarness(async () => jsonResponse(200, { setupComplete: true }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(complete.location.replacedWith, "/admin/login.html");
});

test("setup form requires the token before sending a request", async () => {
  let setupPostCount = 0;
  const harness = createHarness(async (url) => {
    if (url.endsWith("/setup/status")) return jsonResponse(200, { setupComplete: false });
    setupPostCount += 1;
    return jsonResponse(500, {});
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  harness.elements.setupAuthorizationToken.value = "";
  await harness.submit({ preventDefault() {} });
  assert.equal(setupPostCount, 0);
  assert.match(harness.status.textContent, /authorization token/i);
});
