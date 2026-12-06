import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeStartupDiagnostic } from "../server/security/startupDiagnostics.js";

test("startup diagnostic redacts PostgreSQL URLs and secret assignments", () => {
  const error = Object.assign(
    new Error("database connect failed: postgresql://sample-user:sample-pass@db.internal/example?sslmode=require SESSION_SECRET=sample-session password=sample-password"),
    { code: "28P01" },
  );

  const diagnostic = sanitizeStartupDiagnostic(error);

  assert.match(diagnostic, /^Error \(28P01\):/);
  assert.match(diagnostic, /\[redacted PostgreSQL connection URL\]/);
  assert.match(diagnostic, /SESSION_SECRET=\[redacted\]/);
  assert.doesNotMatch(diagnostic, /sample-user|sample-pass|sample-session|sample-password/);
});

test("startup diagnostic strips line breaks and bounds message length", () => {
  const diagnostic = sanitizeStartupDiagnostic({ name: "Config\nError", message: `safe detail\n${"x".repeat(1000)}` });

  assert.doesNotMatch(diagnostic, /[\r\n\t]/);
  assert.equal(diagnostic.length, 400 + "ConfigError: ".length);
});
