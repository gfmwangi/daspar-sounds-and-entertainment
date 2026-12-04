import crypto from "node:crypto";

const MAX_SETUP_AUTHORIZATION_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

function decodeSetupToken(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value)) return null;
  const decoded = Buffer.from(value, "base64url");
  return decoded.length === 32 && decoded.toString("base64url") === value ? decoded : null;
}

export function isSetupAuthorizationValid({ submittedToken, configuredToken, expiresAt, now = Date.now() }) {
  const expected = decodeSetupToken(configuredToken);
  const submitted = decodeSetupToken(submittedToken);
  const expiry = typeof expiresAt === "string" ? Date.parse(expiresAt) : Number.NaN;
  if (!expected || !submitted || !Number.isFinite(expiry) || expiry <= now || expiry - now > MAX_SETUP_AUTHORIZATION_WINDOW_MS) return false;

  const expectedDigest = crypto.createHash("sha256").update(expected).digest();
  const submittedDigest = crypto.createHash("sha256").update(submitted).digest();
  return crypto.timingSafeEqual(expectedDigest, submittedDigest);
}
