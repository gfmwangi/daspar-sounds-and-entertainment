import assert from "node:assert/strict";
import { test } from "node:test";
import { isSetupAuthorizationValid } from "../server/security/setupAuthorization.js";

const validToken = Buffer.alloc(32, 0x5a).toString("base64url");

test("setup authorization fails closed when token configuration or submitted token is missing", () => {
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  assert.equal(isSetupAuthorizationValid({ submittedToken: validToken, configuredToken: "", expiresAt }), false);
  assert.equal(isSetupAuthorizationValid({ submittedToken: "", configuredToken: validToken, expiresAt }), false);
  assert.equal(isSetupAuthorizationValid({ submittedToken: validToken, configuredToken: validToken, expiresAt: "" }), false);
});

test("setup authorization rejects an incorrect token and accepts the matching unexpired token", () => {
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const incorrectToken = Buffer.alloc(32, 0x2a).toString("base64url");
  assert.equal(isSetupAuthorizationValid({ submittedToken: incorrectToken, configuredToken: validToken, expiresAt }), false);
  assert.equal(isSetupAuthorizationValid({ submittedToken: validToken, configuredToken: validToken, expiresAt }), true);
});

test("setup authorization rejects expired, malformed, and non-canonical tokens", () => {
  const now = Date.now();
  assert.equal(isSetupAuthorizationValid({ submittedToken: validToken, configuredToken: validToken, expiresAt: new Date(now).toISOString(), now }), false);
  assert.equal(isSetupAuthorizationValid({ submittedToken: validToken, configuredToken: validToken, expiresAt: new Date(now + 60_000).toISOString(), now }), true);
  assert.equal(isSetupAuthorizationValid({ submittedToken: validToken, configuredToken: validToken, expiresAt: new Date(now + 14 * 24 * 60 * 60 * 1000).toISOString(), now }), true);
  assert.equal(isSetupAuthorizationValid({ submittedToken: validToken, configuredToken: validToken, expiresAt: new Date(now + 14 * 24 * 60 * 60 * 1000 + 1).toISOString(), now }), false);
  assert.equal(isSetupAuthorizationValid({ submittedToken: `${validToken}=`, configuredToken: validToken, expiresAt: new Date(now + 60_000).toISOString(), now }), false);
});
