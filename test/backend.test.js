import assert from "node:assert/strict";
import { after, test } from "node:test";
import { config } from "../server/config.js";
import { db, Database } from "../server/db/database.js";
import { verifyPassword } from "../server/services/authService.js";
import { createApp } from "../server/app.js";
import { postgresClientEnvironment } from "../server/scripts/backup-helpers.js";

let databaseSafetyGuardPassed = false;
let databaseInitialized = false;

async function runDatabaseCleanupIfSafe(safetyGuardPassed, initializationCompleted, cleanup) {
  if (!safetyGuardPassed || !initializationCompleted) return false;
  await cleanup();
  return true;
}

function assertDisposableDatabase() {
  const databaseUrl = new URL(config.databaseUrl);
  const databaseName = databaseUrl.pathname.replace(/^\//, "");
  const localHost = ["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname);
  const testName = /(^|[_-])test([_-]|$)/i.test(databaseName);
  if (config.nodeEnv !== "test" || !localHost || !testName) {
    throw new Error("Backend integration tests require NODE_ENV=test and a loopback PostgreSQL database whose name contains a separate test segment.");
  }
  databaseSafetyGuardPassed = true;
}

function requestHeaders(origin, cookie) {
  const headers = { Origin: origin };
  if (cookie) headers.Cookie = cookie;
  return headers;
}

test("backup utilities preserve supported PostgreSQL TLS options without inheriting app secrets", () => {
  const environment = postgresClientEnvironment(
    "postgresql://test-user:synthetic-password@db.example.test:5433/daspar_test?sslmode=verify-full&sslrootcert=%2Ftmp%2Fprovider-ca.pem&channel_binding=require&target_session_attrs=primary&application_name=provider-test",
  );
  assert.equal(environment.PGSSLMODE, "verify-full");
  assert.equal(environment.PGSSLROOTCERT, "/tmp/provider-ca.pem");
  assert.equal(environment.PGCHANNELBINDING, "require");
  assert.equal(environment.PGTARGETSESSIONATTRS, "primary");
  assert.equal(environment.PGAPPNAME, "provider-test");
  assert.equal(environment.PGPASSWORD, "synthetic-password");
  assert.equal("DATABASE_URL" in environment, false);
  assert.equal("BACKUP_ENCRYPTION_KEY" in environment, false);
  assert.equal("SESSION_SECRET" in environment, false);
  assert.throws(
    () => postgresClientEnvironment("postgresql://test-user:synthetic-password@db.example.test/daspar_test?sslpassword=synthetic-key-passphrase"),
    /unsupported PostgreSQL connection option 'sslpassword'/,
  );
  assert.throws(
    () => postgresClientEnvironment("postgresql://test-user:synthetic-password@db.example.test/daspar_test?sslmode=verify-full&sslmode=prefer"),
    /repeats the PostgreSQL connection option 'sslmode'/,
  );
});

let listener;
let restoreCloudinaryStubs = () => {};
after(async () => {
  if (listener?.listening) await new Promise((resolve) => listener.close(resolve));
  restoreCloudinaryStubs();
  try {
    await runDatabaseCleanupIfSafe(databaseSafetyGuardPassed, databaseInitialized, async () => {
      if (config.nodeEnv !== "test" || !db.pool) return;
      await db.pool.query("DELETE FROM contact_inquiries WHERE email LIKE '%.test'").catch(() => {});
      await db.pool.query("DELETE FROM rate_limit_events").catch(() => {});
      await db.pool.query("DELETE FROM pending_cloudinary_image_deletions WHERE provider_public_id LIKE 'daspar-test/%'").catch(() => {});
    });
  } finally {
    await db.close().catch(() => {});
  }
});

test("database cleanup is skipped when the safety guard fails", async () => {
  let cleanupCalls = 0;
  const cleaned = await runDatabaseCleanupIfSafe(false, true, async () => { cleanupCalls += 1; });
  assert.equal(cleaned, false);
  assert.equal(cleanupCalls, 0);
});

test("database cleanup is skipped when database initialization fails", async () => {
  let cleanupCalls = 0;
  const cleaned = await runDatabaseCleanupIfSafe(true, false, async () => { cleanupCalls += 1; });
  assert.equal(cleaned, false);
  assert.equal(cleanupCalls, 0);
});

test("database cleanup runs after the safety guard and initialization succeed", async () => {
  let cleanupCalls = 0;
  const cleaned = await runDatabaseCleanupIfSafe(true, true, async () => { cleanupCalls += 1; });
  assert.equal(cleaned, true);
  assert.equal(cleanupCalls, 1);
});

test("PostgreSQL-backed DASPAR API protects administrator data and reports contact delivery truthfully", async () => {
  assertDisposableDatabase();
  await db.init();
  databaseInitialized = true;

  const testEmail = process.env.TEST_ADMIN_EMAIL || "";
  const testPassword = process.env.TEST_ADMIN_PASSWORD || "";
  assert.match(testEmail, /^[^\s@]+@[^\s@]+\.[^\s@]+$/);
  assert.ok(testPassword.length >= 32, "a synthetic test password must be configured privately");
  const existingCount = await db.pool.query("SELECT COUNT(*)::int AS count FROM admins");
  const firstSetupNeeded = existingCount.rows[0].count === 0;
  if (!firstSetupNeeded) {
    assert.equal(existingCount.rows[0].count, 1, "the local disposable DB must contain no other admin accounts");
    const existing = await db.getAdminByEmail(testEmail);
    assert.ok(existing, "the only existing test database administrator must be the synthetic fixture");
    assert.ok(verifyPassword(testPassword, existing.salt, existing.passwordHash), "test credentials must match the synthetic fixture");
  }

  const [products, categories, stats] = await Promise.all([db.getProducts(), db.getCategories(), db.getStats()]);
  assert.equal(products.length, 30);
  assert.equal(categories.length, 10);
  assert.deepEqual(stats, { totalProducts: 30, inStock: 30, totalPhotos: 38 });
  assert.ok((await db.getProducts({ q: "Pro" })).length > 0);
  assert.equal((await db.getProducts({ q: "%" })).length, 0, "search wildcards must not become query syntax");

  listener = createApp().listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    listener.once("listening", resolve);
    listener.once("error", reject);
  });
  const baseUrl = `http://127.0.0.1:${listener.address().port}`;
  const origin = "http://localhost:3000";
  const api = (route, options = {}) => fetch(`${baseUrl}${route}`, {
    ...options,
    headers: { ...requestHeaders(origin, options.cookie), ...(options.headers || {}) },
  });

  const setupStatusResponse = await api("/api/admin/setup/status");
  assert.equal(setupStatusResponse.status, 200);
  const setupStatus = await setupStatusResponse.json();
  assert.equal(setupStatus.setupComplete, !firstSetupNeeded);
  assert.equal("adminSetupToken" in setupStatus, false);
  assert.equal("setupAuthorizationToken" in setupStatus, false);
  let recoveryKey = null;
  if (firstSetupNeeded) {
    assert.match(config.adminSetupToken, /^[A-Za-z0-9_-]{43}$/, "configure a synthetic 32-byte base64url setup token in the disposable test environment");
    const setupExpiry = Date.parse(config.adminSetupTokenExpiresAt);
    assert.ok(Number.isFinite(setupExpiry) && setupExpiry > Date.now() && setupExpiry - Date.now() <= 14 * 24 * 60 * 60 * 1000, "configure a setup-token expiry within 14 days in the disposable test environment");
    const setupRequest = (setupAuthorizationToken) => api("/api/admin/setup", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ setupAuthorizationToken, email: testEmail, password: testPassword, confirmPassword: testPassword }),
    });
    const missingToken = await setupRequest("");
    assert.equal(missingToken.status, 403);
    const missingTokenBody = await missingToken.json();
    assert.equal(missingTokenBody.error, "The setup authorization is invalid or expired.");
    assert.equal(JSON.stringify(missingTokenBody).includes(config.adminSetupToken), false);
    await db.pool.query("DELETE FROM rate_limit_events");

    const incorrectTokenBytes = Buffer.alloc(32, 0x2a);
    if (incorrectTokenBytes.toString("base64url") === config.adminSetupToken) incorrectTokenBytes[0] ^= 0x01;
    const incorrectToken = incorrectTokenBytes.toString("base64url");
    const invalidToken = await setupRequest(incorrectToken);
    assert.equal(invalidToken.status, 403);
    const invalidTokenBody = await invalidToken.json();
    assert.equal(JSON.stringify(invalidTokenBody).includes(config.adminSetupToken), false);
    await db.pool.query("DELETE FROM rate_limit_events");

    const setup = await api("/api/admin/setup", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ setupAuthorizationToken: config.adminSetupToken, email: testEmail, password: testPassword, confirmPassword: testPassword }),
    });
    assert.equal(setup.status, 201);
    const setupPayload = await setup.json();
    assert.equal("token" in setupPayload, false, "initial setup must not create a login session");
    assert.equal("recoveryKey" in setupPayload, false, "setup response must not disclose the recovery key before sign-in");
    const createdAdmin = await db.getAdminByEmail(testEmail);
    recoveryKey = await db.getRecoveryKeyForAdmin(createdAdmin.id);
    assert.match(recoveryKey, /^DASPAR-(?:[0-9A-F]{4}-){9}[0-9A-F]{4}$/);
    assert.equal(setupPayload.setupComplete, true);
    const repeatedSetup = await api("/api/admin/setup", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: `second-${crypto.randomUUID()}@example.test`, password: testPassword, confirmPassword: testPassword }),
    });
    assert.equal(repeatedSetup.status, 409, "first-owner setup must be permanently locked after one successful completion");
    assert.equal((await repeatedSetup.json()).setupComplete, true);
    assert.equal((await api("/api/admin/setup/status").then((response) => response.json())).setupComplete, true);
  }

  const lockedSetup = await api("/api/admin/setup", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: testEmail, password: testPassword, confirmPassword: testPassword }),
  });
  assert.equal(lockedSetup.status, 409, "completed setup must reject requests even when no authorization token is supplied");

  const health = await api("/api/health");
  assert.equal(health.status, 200);

  const publicProducts = await api("/api/public/products");
  assert.equal(publicProducts.status, 200);
  assert.equal((await publicProducts.json()).length, 30);
  const publicCategories = await api("/api/public/categories");
  assert.equal((await publicCategories.json()).length, 10);

  const blockedOrigin = await fetch(`${baseUrl}/api/public/products`, { headers: { Origin: "https://untrusted.example" } });
  assert.equal(blockedOrigin.status, 403);

  const bearerOnly = await api("/api/admin/stats", { headers: { Authorization: "Bearer deliberately-invalid" } });
  assert.equal(bearerOnly.status, 401, "bearer tokens must not bypass the HttpOnly session cookie");
  const anonymousInquiries = await api("/api/admin/inquiries");
  assert.equal(anonymousInquiries.status, 401, "customer inquiry records must not be public");
  const openRegistration = await api("/api/admin/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: testEmail, password: testPassword }),
  });
  assert.equal(openRegistration.status, 404, "administrator registration must not be publicly available");

  const login = await api("/api/admin/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: testEmail, password: testPassword }),
  });
  assert.equal(login.status, 200);
  const loginPayload = await login.json();
  assert.equal(loginPayload.authenticated, true);
  assert.equal("token" in loginPayload, false, "raw session tokens must not be returned in JSON");
  const setCookie = login.headers.get("set-cookie") || "";
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  const cookie = setCookie.split(";")[0];
  assert.match(cookie, /^daspar_session=/);

  const adminStats = await api("/api/admin/stats", { headers: requestHeaders(origin, cookie) });
  assert.equal(adminStats.status, 200);
  assert.deepEqual(await adminStats.json(), { totalProducts: 30, inStock: 30, totalPhotos: 38 });

  const accountResponse = await api("/api/admin/account", { headers: requestHeaders(origin, cookie) });
  assert.equal(accountResponse.status, 200);
  const accountPayload = await accountResponse.json();
  assert.equal(accountPayload.email, testEmail.toLowerCase());
  assert.equal("passwordHash" in accountPayload, false);
  assert.equal("salt" in accountPayload, false);
  assert.equal(accountPayload.recoveryKey, null, "the ordinary account response must never disclose the recovery key");
  const rotateKeyResponse = await api("/api/admin/account/recovery-key/rotate", {
    method: "POST", cookie, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ currentPassword: testPassword }),
  });
  assert.equal(rotateKeyResponse.status, 200);
  const rotatedKeyPayload = await rotateKeyResponse.json();
  assert.match(rotatedKeyPayload.recoveryKey, /^DASPAR-(?:[0-9A-F]{4}-){9}[0-9A-F]{4}$/);
  recoveryKey = rotatedKeyPayload.recoveryKey;
  assert.equal(await db.getRecoveryKeyForAdmin((await db.getAdminByEmail(testEmail)).id), recoveryKey);
  const rejectedRecoveryKeyView = await api("/api/admin/account/recovery-key/view", {
    method: "POST", cookie, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ currentPassword: "deliberately-wrong-synthetic-password" }),
  });
  assert.equal(rejectedRecoveryKeyView.status, 401, "viewing a stored recovery key must require the current password");
  const verifiedRecoveryKeyView = await api("/api/admin/account/recovery-key/view", {
    method: "POST", cookie, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ currentPassword: testPassword }),
  });
  assert.equal(verifiedRecoveryKeyView.status, 200);
  assert.equal((await verifiedRecoveryKeyView.json()).recoveryKey, recoveryKey, "the verified owner may view the current key");
  const blockedEmailChange = await api("/api/admin/account/email", {
    method: "PATCH", cookie, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "new-owner@example.test", currentPassword: "deliberately-wrong-synthetic-password" }),
  });
  assert.equal(blockedEmailChange.status, 401, "email changes must require the current password");
  const blockedPasswordChange = await api("/api/admin/account/password", {
    method: "POST", cookie, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ currentPassword: "deliberately-wrong-synthetic-password", password: "synthetic-new-password-123", confirmPassword: "synthetic-new-password-123" }),
  });
  assert.equal(blockedPasswordChange.status, 401, `password changes must require the current password; response was ${JSON.stringify(await blockedPasswordChange.json())}`);

  const originalLogAudit = db.logAudit.bind(db);
  db.logAudit = async () => { throw new Error("synthetic audit sink failure"); };
  let auditFailureProductId;
  try {
    const auditFailureResponse = await api("/api/admin/products", {
      method: "POST", cookie, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Disposable Audit Failure Product", categoryId: categories[0].id, description: "Synthetic fixture only", specifications: [], availability: "pending" }),
    });
    assert.equal(auditFailureResponse.status, 201, "an audit-log outage must not make a committed product appear unsaved");
    auditFailureProductId = (await auditFailureResponse.json()).id;
  } finally {
    db.logAudit = originalLogAudit;
  }
  assert.ok(auditFailureProductId);
  await api(`/api/admin/products/${encodeURIComponent(auditFailureProductId)}`, { method: "DELETE", cookie });

  const createResponse = await api("/api/admin/products", {
    method: "POST",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Disposable API Test Product", categoryId: categories[0].id, description: "Synthetic fixture only", specifications: [], availability: "pending" }),
  });
  assert.equal(createResponse.status, 201);
  const created = await createResponse.json();
  const intentProduct = await db.createProduct({ name: "Disposable Upload Intent Product", categoryId: categories[0].id, description: "Synthetic fixture only", specifications: [], images: [], availability: "pending" });
  const reservedPublicId = `daspar/products/${crypto.randomUUID()}`;
  assert.equal(await db.queueCloudinaryImageDeletions([reservedPublicId]), 1);
  assert.ok((await db.getPendingCloudinaryImageDeletions()).some((item) => item.providerPublicId === reservedPublicId));
  const attachedIntentProduct = await db.addProductImages(intentProduct.id, [{ assetUrl: "https://images.example.test/disposable-only.webp", providerPublicId: reservedPublicId }]);
  assert.ok(attachedIntentProduct.images.includes("https://images.example.test/disposable-only.webp"));
  assert.equal((await db.getPendingCloudinaryImageDeletions()).some((item) => item.providerPublicId === reservedPublicId), false, "successful database attachment atomically completes its reserved cleanup intent");
  await db.deleteProduct(intentProduct.id);
  const updateResponse = await api(`/api/admin/products/${encodeURIComponent(created.id)}`, {
    method: "PATCH",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ availability: "out_of_stock" }),
  });
  assert.equal((await updateResponse.json()).availability, "out_of_stock");

  const invalidInquiryBody = { name: "Synthetic Visitor", email: "invalid", subject: "Disposable test", message: "Synthetic invalid submission." };
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const invalidInquiry = await api("/api/contact-inquiries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(invalidInquiryBody),
    });
    assert.equal(invalidInquiry.status, 400, "invalid inquiries must be rejected before consuming the contact limit");
  }

  const { Resend } = await import("resend");
  const emailsPrototype = Object.getPrototypeOf(new Resend("re_test_placeholder").emails);
  const originalEmailSend = emailsPrototype.send;
  const capturedEmailPayloads = [];
  emailsPrototype.send = async function sendSyntheticEmail(payload) {
    capturedEmailPayloads.push(payload);
    return { data: { id: `synthetic-provider-acceptance-${capturedEmailPayloads.length}` }, error: null };
  };
  try {
    const sendInquiry = async (subject) => api("/api/contact-inquiries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Synthetic Visitor", email: "visitor@example.test", subject, message: "Synthetic test inquiry only; do not respond." }),
    });
    const emailConfigured = Boolean(config.resendApiKey && config.emailFrom && config.contactRecipientEmail);
    const inquiryResponse = await sendInquiry("Disposable test");
    assert.equal(inquiryResponse.status, emailConfigured ? 201 : 503);
    const inquiryPayload = await inquiryResponse.json();
    if (emailConfigured) {
      assert.equal(inquiryPayload.success, true);
      assert.match(inquiryPayload.message, /accepted.*for sending/i);
      assert.equal(capturedEmailPayloads[0].to[0], "dasparent@outlook.com");
      assert.equal(capturedEmailPayloads[0].replyTo, "visitor@example.test");
      assert.match(capturedEmailPayloads[0].text, /Synthetic test inquiry only/);
    } else {
      assert.match(inquiryPayload.error, /couldn't send your inquiry/i);
      assert.equal(capturedEmailPayloads.length, 0);
    }

    const maxContactHits = Math.max(config.contactMaxAttempts, 20);
    for (let attempt = 2; attempt <= maxContactHits; attempt += 1) {
      const response = await sendInquiry(`Synthetic rate test ${attempt}`);
      assert.equal(response.status, emailConfigured ? 201 : 503);
    }
    const limited = await sendInquiry("Synthetic rate limit exceeded");
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get("retry-after")) > 0);
    const limitedPayload = await limited.json();
    assert.match(limitedPayload.message, /Too many contact submissions/i);
    assert.ok(limitedPayload.retryAfter <= config.contactWindowSeconds);

    const privateInquiries = await api("/api/admin/inquiries", { headers: requestHeaders(origin, cookie) });
    assert.ok((await privateInquiries.json()).some((item) => item.email === "visitor@example.test" && item.subject === "Disposable test"));
  } finally {
    emailsPrototype.send = originalEmailSend;
  }

  const recovery = await api("/api/admin/password-reset/request", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: testEmail }),
  });
  assert.equal(recovery.status, 503, "missing mail credentials must not produce a false sent claim");
  assert.match((await recovery.json()).error, /no reset email was sent/i);

  const uploadUnavailable = await api(`/api/admin/products/${encodeURIComponent(created.id)}/images`, {
    method: "POST",
    cookie,
  });
  if (!config.cloudinaryUrl) {
    assert.equal(uploadUnavailable.status, 503, "missing object-storage configuration must fail explicitly");
  } else {
    assert.equal(uploadUnavailable.status, 400, "an empty upload request must be rejected when storage is configured");
    const { v2: cloudinary } = await import("cloudinary");
    const originalUpload = cloudinary.uploader.upload;
    const originalDestroy = cloudinary.uploader.destroy;
    let uploadAttempts = 0;
    cloudinary.uploader.upload = async () => {
      uploadAttempts += 1;
      throw new Error("A rejected synthetic image must never reach the provider.");
    };
    cloudinary.uploader.destroy = async () => {
      throw new Error("Simulated provider outage keeps cleanup queued for the integration assertion.");
    };
    restoreCloudinaryStubs = () => {
      cloudinary.uploader.upload = originalUpload;
      cloudinary.uploader.destroy = originalDestroy;
    };

    const deceptiveImage = new FormData();
    deceptiveImage.append("photos", new Blob(["plain text, not an image"], { type: "image/png" }), "synthetic-invalid.png");
    const invalidImageResponse = await api(`/api/admin/products/${encodeURIComponent(created.id)}/images`, {
      method: "POST", cookie, body: deceptiveImage,
    });
    assert.equal(invalidImageResponse.status, 400, "content sniffing must reject a text file even when its name and browser MIME type claim PNG");
    assert.match((await invalidImageResponse.json()).error, /not valid JPEG, PNG, WebP, or AVIF/i);
    assert.equal(uploadAttempts, 0, "invalid content must be rejected before the provider receives an upload");
  }

  const unauthorizedImageRemoval = await api(`/api/admin/products/${encodeURIComponent(created.id)}/images`, {
    method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetUrl: "https://images.example.test/not-authorized.webp" }),
  });
  assert.equal(unauthorizedImageRemoval.status, 401, "image removal requires an authenticated administrator");

  const imageWorkflowProduct = await db.createProduct({ name: "Disposable Image Workflow Product", categoryId: categories[0].id, description: "Synthetic fixture only", specifications: [], images: [], availability: "pending" });
  const reservationProduct = await db.createProduct({ name: "Disposable Reservation Workflow Product", categoryId: categories[0].id, description: "Synthetic fixture only", specifications: [], images: [], availability: "pending" });
  const reservationPublicId = `daspar-test/${crypto.randomUUID()}`;
  const reservationToken = crypto.randomUUID();
  const reservation = { providerPublicId: reservationPublicId, reservationToken };
  assert.equal(await db.reserveCloudinaryImageUploads(reservationProduct.id, [reservation]), true);
  let reservedCleanupCalled = false;
  const activeReservationResult = await db.withCloudinaryPublicIdLock(reservationPublicId, async () => { reservedCleanupCalled = true; });
  assert.equal(activeReservationResult.reserved, true);
  assert.equal(reservedCleanupCalled, false, "an active reservation is not eligible for deletion");
  assert.equal((await db.getCloudinaryCleanupCandidates()).some((item) => item.providerPublicId === reservationPublicId), false);
  await assert.rejects(db.addProductImages(reservationProduct.id, [{ assetUrl: "https://images.example.test/stale.webp", providerPublicId: reservationPublicId }], { reservationToken: crypto.randomUUID() }), /reservation expired or is no longer owned/);

  const reservationLockConnection = await db.pool.connect();
  try {
    await reservationLockConnection.query("SELECT pg_advisory_lock(hashtext($1))", [`daspar:cloudinary:${reservationPublicId}`]);
    let attachedWhileLocked = false;
    const waitingAttachment = db.addProductImages(reservationProduct.id, [{ assetUrl: "https://images.example.test/reserved.webp", providerPublicId: reservationPublicId }], { reservationToken })
      .then((result) => { attachedWhileLocked = true; return result; });
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(attachedWhileLocked, false, "attachment waits for the PostgreSQL public-ID advisory lock");
    await reservationLockConnection.query("SELECT pg_advisory_unlock(hashtext($1))", [`daspar:cloudinary:${reservationPublicId}`]);
    const attachedReservationProduct = await waitingAttachment;
    assert.ok(attachedReservationProduct.images.includes("https://images.example.test/reserved.webp"));
  } finally {
    reservationLockConnection.release();
  }
  const referencedLockResult = await db.withCloudinaryPublicIdLock(reservationPublicId, async () => { throw new Error("referenced images must not be deleted"); });
  assert.equal(referencedLockResult.referenced, true);

  const referencedExpiredId = reservationPublicId;
  const referencedExpiredToken = crypto.randomUUID();
  await db.pool.query(`INSERT INTO cloudinary_image_upload_reservations(provider_public_id,reservation_token,product_id,expires_at)
    VALUES($1,$2,$3,NOW()-INTERVAL '1 second')`, [referencedExpiredId, referencedExpiredToken, reservationProduct.id]);
  await db.queueCloudinaryImageDeletions([referencedExpiredId]);
  let referencedExpiredCleanupCalled = false;
  const referencedExpiredResult = await db.withCloudinaryPublicIdLock(referencedExpiredId, async () => { referencedExpiredCleanupCalled = true; });
  assert.equal(referencedExpiredResult.referenced, true);
  assert.equal(referencedExpiredCleanupCalled, false, "referenced images must never reach provider deletion");
  assert.equal((await db.pool.query("SELECT 1 FROM cloudinary_image_upload_reservations WHERE provider_public_id=$1", [referencedExpiredId])).rowCount, 0,
    "an expired reservation is removed when a product reference protects the image");
  assert.equal((await db.pool.query("SELECT 1 FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [referencedExpiredId])).rowCount, 0,
    "a referenced image is removed from the deletion queue");

  const referencedActiveToken = crypto.randomUUID();
  await db.pool.query(`INSERT INTO cloudinary_image_upload_reservations(provider_public_id,reservation_token,product_id,expires_at)
    VALUES($1,$2,$3,NOW()+INTERVAL '15 minutes')`, [reservationPublicId, referencedActiveToken, reservationProduct.id]);
  await db.queueCloudinaryImageDeletions([reservationPublicId]);
  const referencedActiveResult = await db.withCloudinaryPublicIdLock(reservationPublicId, async () => { throw new Error("referenced image cleanup must not reach provider"); });
  assert.equal(referencedActiveResult.referenced, true);
  assert.equal((await db.pool.query("SELECT 1 FROM cloudinary_image_upload_reservations WHERE provider_public_id=$1 AND reservation_token=$2 AND expires_at>NOW()", [reservationPublicId, referencedActiveToken])).rowCount, 1,
    "a valid active reservation remains untouched when a product reference protects the image");
  await db.pool.query("DELETE FROM cloudinary_image_upload_reservations WHERE provider_public_id=$1 AND reservation_token=$2", [reservationPublicId, referencedActiveToken]);

  const expiredPublicId = `daspar-test/${crypto.randomUUID()}`;
  const expiredToken = crypto.randomUUID();
  await db.reserveCloudinaryImageUploads(reservationProduct.id, [{ providerPublicId: expiredPublicId, reservationToken: expiredToken }]);
  await db.pool.query("UPDATE cloudinary_image_upload_reservations SET expires_at=NOW()-INTERVAL '1 second' WHERE provider_public_id=$1", [expiredPublicId]);
  let expiredCleanupClaimed = false;
  await db.withCloudinaryPublicIdLock(expiredPublicId, async () => { expiredCleanupClaimed = true; });
  assert.equal(expiredCleanupClaimed, true, "an expired reservation can be recovered under the public-ID lock");
  assert.ok((await db.getPendingCloudinaryImageDeletions()).some((item) => item.providerPublicId === expiredPublicId));
  await assert.rejects(db.addProductImages(reservationProduct.id, [{ assetUrl: "https://images.example.test/expired.webp", providerPublicId: expiredPublicId }], { reservationToken: expiredToken }), /reservation expired or is no longer owned/);
  await db.completeCloudinaryImageDeletion(expiredPublicId);
  await db.removeProductImage(reservationProduct.id, "https://images.example.test/reserved.webp");
  await db.completeCloudinaryImageDeletion(reservationPublicId);
  await db.deleteProduct(reservationProduct.id);

  const abandonedProduct = await db.createProduct({ name: "Disposable Abandoned Upload Reservation", categoryId: categories[0].id, description: "Synthetic fixture only", specifications: [], images: [], availability: "pending" });
  const abandonedId = `daspar-test/${crypto.randomUUID()}`;
  const abandonedToken = crypto.randomUUID();
  await db.reserveCloudinaryImageUploads(abandonedProduct.id, [{ providerPublicId: abandonedId, reservationToken: abandonedToken }]);
  await db.deleteProductAndQueueImageCleanup(abandonedProduct.id);
  assert.equal((await db.pool.query("SELECT 1 FROM cloudinary_image_upload_reservations WHERE provider_public_id=$1", [abandonedId])).rowCount, 1, "product deletion preserves an in-flight reservation for crash recovery");
  await db.pool.query("UPDATE cloudinary_image_upload_reservations SET expires_at=NOW()-INTERVAL '1 second' WHERE provider_public_id=$1", [abandonedId]);
  await db.withCloudinaryPublicIdLock(abandonedId, async () => {});
  assert.ok((await db.getPendingCloudinaryImageDeletions()).some((item) => item.providerPublicId === abandonedId));
  await db.completeCloudinaryImageDeletion(abandonedId);

  let releaseWorker;
  let workerStarted;
  const workerSignal = new Promise((resolve) => { workerStarted = resolve; });
  const workerGate = new Promise((resolve) => { releaseWorker = resolve; });
  const firstWorker = db.withCloudinaryCleanupLock(async () => { workerStarted(); await workerGate; return { completed: true }; });
  await workerSignal;
  const secondWorker = await db.withCloudinaryCleanupLock(async () => { throw new Error("a second cleanup worker must not enter"); });
  assert.equal(secondWorker.skipped, true, "PostgreSQL coordinates simultaneous cleanup workers");
  releaseWorker();
  assert.deepEqual(await firstWorker, { completed: true });

  const raceProduct = await db.createProduct({ name: "Disposable Replacement Delete Race", categoryId: categories[0].id, description: "Synthetic fixture only", specifications: [], images: [], availability: "pending" });
  const raceOldId = `daspar-test/${crypto.randomUUID()}`;
  const raceNewId = `daspar-test/${crypto.randomUUID()}`;
  await db.addProductImages(raceProduct.id, [{ assetUrl: "https://images.example.test/race-old.webp", providerPublicId: raceOldId }]);
  const raceResults = await Promise.allSettled([
    db.replaceProductImages(raceProduct.id, [{ assetUrl: "https://images.example.test/race-new.webp", providerPublicId: raceNewId }]),
    db.deleteProductAndQueueImageCleanup(raceProduct.id),
  ]);
  assert.ok(raceResults.every((result) => result.status === "fulfilled"), "replacement and deletion serialize without transaction errors");
  assert.equal(await db.getProductById(raceProduct.id), null, "the concurrent product deletion completes");
  assert.equal(await db.hasCloudinaryImageReference(raceOldId), false);
  assert.equal(await db.hasCloudinaryImageReference(raceNewId), false);
  await db.completeCloudinaryImageDeletion(raceOldId);
  await db.completeCloudinaryImageDeletion(raceNewId);

  const imageWorkflowOldId = `daspar-test/${crypto.randomUUID()}`;
  const imageWorkflowOldUrl = `https://images.example.test/${crypto.randomUUID()}.webp`;
  await db.addProductImages(imageWorkflowProduct.id, [{ assetUrl: imageWorkflowOldUrl, providerPublicId: imageWorkflowOldId }]);
  const replacementIds = [crypto.randomUUID(), crypto.randomUUID()].map((id) => `daspar-test/${id}`);
  const replacementUrls = replacementIds.map((id) => `https://images.example.test/${id}.webp`);
  const replacementRace = await Promise.allSettled([
    db.updateProduct(imageWorkflowProduct.id, { description: "Updated during image replacement" }),
    db.replaceProductImages(imageWorkflowProduct.id, replacementUrls.map((assetUrl, index) => ({ assetUrl, providerPublicId: replacementIds[index] }))),
  ]);
  assert.ok(replacementRace.every((result) => result.status === "fulfilled"), "product details and image replacement serialize without transaction errors");
  let updatedImageWorkflowProduct = await db.getProductById(imageWorkflowProduct.id);
  assert.equal(updatedImageWorkflowProduct.description, "Updated during image replacement");
  assert.deepEqual(updatedImageWorkflowProduct.images, replacementUrls, "a concurrent product-details update must preserve the replacement image list and ordering");
  let orderedImageAssets = await db.getProductImageAssets(imageWorkflowProduct.id);
  assert.deepEqual(orderedImageAssets.map((asset) => asset.providerPublicId), replacementIds, "image metadata follows the current product image order");
  assert.deepEqual(orderedImageAssets.map((asset) => asset.primary), [true, false], "the first replacement remains the primary image");
  await db.completeCloudinaryImageDeletion(imageWorkflowOldId);

  const removalRace = await Promise.allSettled([
    db.updateProduct(imageWorkflowProduct.id, { description: "Updated during image removal" }),
    db.removeProductImage(imageWorkflowProduct.id, replacementUrls[0]),
  ]);
  assert.ok(removalRace.every((result) => result.status === "fulfilled"), "product details and image removal serialize without transaction errors");
  updatedImageWorkflowProduct = await db.getProductById(imageWorkflowProduct.id);
  assert.equal(updatedImageWorkflowProduct.description, "Updated during image removal");
  assert.deepEqual(updatedImageWorkflowProduct.images, [replacementUrls[1]], "a concurrent product-details update must preserve the remaining image");
  orderedImageAssets = await db.getProductImageAssets(imageWorkflowProduct.id);
  assert.deepEqual(orderedImageAssets.map((asset) => asset.providerPublicId), [replacementIds[1]]);
  assert.equal(orderedImageAssets[0].primary, true, "the remaining image becomes primary after removal");
  await db.completeCloudinaryImageDeletion(replacementIds[0]);
  const sharedPublicId = `daspar-test/${crypto.randomUUID()}`;
  const sharedImageUrlA = `https://images.example.test/${crypto.randomUUID()}.webp`;
  const sharedImageUrlB = `https://images.example.test/${crypto.randomUUID()}.webp`;
  const sharedProduct = await db.createProduct({ name: "Disposable Shared Image Product", categoryId: categories[0].id, description: "Synthetic fixture only", specifications: [], images: [], availability: "pending" });
  await db.addProductImages(imageWorkflowProduct.id, [{ assetUrl: sharedImageUrlA, providerPublicId: sharedPublicId }]);
  await db.pool.query("INSERT INTO product_image_assets(id,product_id,asset_url,provider,provider_public_id) VALUES($1,$2,$3,'cloudinary',$4)", [crypto.randomUUID(), sharedProduct.id, sharedImageUrlB, sharedPublicId]);
  await db.pool.query("UPDATE products SET images=$2::jsonb WHERE id=$1", [sharedProduct.id, JSON.stringify([sharedImageUrlB])]);
  assert.equal(await db.hasCloudinaryImageReference(sharedPublicId), true);
  await db.removeProductImage(imageWorkflowProduct.id, sharedImageUrlA);
  assert.equal((await db.getPendingCloudinaryImageDeletions()).some((item) => item.providerPublicId === sharedPublicId), false, "shared IDs must not be queued while another product uses them");
  await db.deleteProductAndQueueImageCleanup(sharedProduct.id);
  assert.ok((await db.getPendingCloudinaryImageDeletions()).some((item) => item.providerPublicId === sharedPublicId), "the last product reference may be queued for cleanup");
  const imageAssets = await db.getProductImageAssets(imageWorkflowProduct.id);
  assert.equal(imageAssets[0].assetUrl, replacementUrls[1]);
  assert.equal(imageAssets[0].primary, true, "the first current image is reported as the primary image");
  await db.removeProductImage(imageWorkflowProduct.id, replacementUrls[1]);
  assert.deepEqual((await db.getProductById(imageWorkflowProduct.id)).images, []);
  await db.deleteProduct(imageWorkflowProduct.id);
  await db.completeCloudinaryImageDeletion(sharedPublicId);
  await db.completeCloudinaryImageDeletion(replacementIds[1]);

  if (config.cloudinaryUrl) {
    const { v2: cloudinary } = await import("cloudinary");
    const uploadedIds = [];
    const destroyedIds = [];
    let failUploadAt = 0;
    let failDestroy = false;
    let uploadCalls = 0;
    let unexpectedPublicId = "";
    cloudinary.uploader.upload = async (_path, options) => {
      uploadCalls += 1;
      if (failUploadAt && uploadCalls === failUploadAt) throw new Error("Synthetic provider upload failure.");
      const publicId = unexpectedPublicId || options.public_id;
      uploadedIds.push(publicId);
      return { public_id: publicId, secure_url: `https://res.cloudinary.test/${publicId}`, format: "png" };
    };
    cloudinary.uploader.destroy = async (publicId) => {
      destroyedIds.push(publicId);
      if (failDestroy) throw new Error("Synthetic provider deletion failure.");
      return { result: "ok" };
    };
    const pngBytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const uploadOne = (route = `/api/admin/products/${encodeURIComponent(created.id)}/images`, query = "", filename = "speaker.png", bytes = pngBytes) => {
      const form = new FormData();
      form.append("photos", new Blob([bytes], { type: "image/png" }), filename);
      return api(`${route}${query}`, { method: "POST", cookie, body: form });
    };
    const successfulUpload = await uploadOne();
    assert.equal(successfulUpload.status, 200, "a valid image uploads and is attached");
    const uploadedProduct = (await successfulUpload.json()).product;
    const firstUploadedId = uploadedIds.at(-1);
    assert.ok(uploadedProduct.images.includes(`https://res.cloudinary.test/${firstUploadedId}`));
    assert.ok((await db.getUploadedImageAssets(created.id)).some((item) => item.providerPublicId === firstUploadedId));

    const protectedAssetProduct = await db.createProduct({ name: "Disposable Unexpected Provider ID Protection", categoryId: categories[0].id, description: "Synthetic fixture only", specifications: [], images: [], availability: "pending" });
    const protectedProviderId = `daspar-test/${crypto.randomUUID()}`;
    await db.addProductImages(protectedAssetProduct.id, [{ assetUrl: `https://images.example.test/${protectedProviderId}.webp`, providerPublicId: protectedProviderId }]);
    unexpectedPublicId = protectedProviderId;
    const unexpectedUpload = await uploadOne();
    unexpectedPublicId = "";
    assert.equal(unexpectedUpload.status, 503, "an unexpected provider-returned ID is rejected");
    assert.equal(destroyedIds.includes(protectedProviderId), false, "compensation must not delete a public ID referenced by another product");
    assert.equal(await db.hasCloudinaryImageReference(protectedProviderId), true);
    await db.deleteProductAndQueueImageCleanup(protectedAssetProduct.id);
    await db.completeCloudinaryImageDeletion(protectedProviderId);

    failUploadAt = uploadCalls + 1;
    const failedUpload = await uploadOne();
    failUploadAt = 0;
    assert.equal(failedUpload.status, 503, "a provider upload failure is reported without changing attached images");
    assert.deepEqual((await db.getProductById(created.id)).images, uploadedProduct.images);

    failDestroy = true;
    await db.pool.query("UPDATE pending_cloudinary_image_deletions SET queued_at=NOW()-INTERVAL '11 minutes' WHERE provider_public_id LIKE 'daspar/products/%'");
    const replaced = await uploadOne(undefined, "?replace=true");
    assert.equal(replaced.status, 200, "replacement succeeds even when old provider cleanup is unavailable");
    assert.equal((await replaced.json()).cleanupPending, true);
    assert.ok((await db.getPendingCloudinaryImageDeletions()).some((item) => item.providerPublicId === firstUploadedId));
    const cleanupStatusResponse = await api("/api/admin/image-cleanup", { headers: requestHeaders(origin, cookie) });
    assert.ok((await cleanupStatusResponse.json()).count > 0, "administrators can see queued cleanup status");
    failDestroy = false;
    await db.pool.query("UPDATE pending_cloudinary_image_deletions SET queued_at=NOW()-INTERVAL '11 minutes' WHERE provider_public_id LIKE 'daspar/products/%'");
    const retryResponse = await api("/api/admin/image-cleanup/retry", { method: "POST", cookie });
    assert.equal(retryResponse.status, 200, "an administrator can retry pending cleanup");
    assert.equal((await retryResponse.json()).pendingCount, 0, "successful retry clears the durable queue entry");
    assert.ok(destroyedIds.includes(firstUploadedId));

    const latestImageUrl = (await db.getProductById(created.id)).images[0];
    const removeResponse = await api(`/api/admin/products/${encodeURIComponent(created.id)}/images`, {
      method: "DELETE", cookie, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetUrl: latestImageUrl }),
    });
    assert.equal(removeResponse.status, 200, "an individual image can be removed");
    assert.deepEqual((await db.getProductById(created.id)).images, []);

    const partialProduct = await db.createProduct({ name: "Disposable Partial Upload Product", categoryId: categories[0].id, description: "Synthetic fixture only", specifications: [], images: [], availability: "pending" });
    const partialForm = new FormData();
    partialForm.append("photos", new Blob([pngBytes], { type: "image/png" }), "first.png");
    partialForm.append("photos", new Blob([pngBytes], { type: "image/png" }), "second.png");
    failUploadAt = uploadCalls + 2;
    const partialFailure = await api(`/api/admin/products/${encodeURIComponent(partialProduct.id)}/images`, { method: "POST", cookie, body: partialForm });
    failUploadAt = 0;
    assert.equal(partialFailure.status, 503, "partial provider upload failures are reported");
    assert.deepEqual((await db.getProductById(partialProduct.id)).images, [], "partial uploads never attach an incomplete gallery");
    await db.deleteProductAndQueueImageCleanup(partialProduct.id);
    await api("/api/admin/image-cleanup/retry", { method: "POST", cookie });

    const originalAddImages = db.addProductImages.bind(db);
    const destroyCountBeforeDbFailure = destroyedIds.length;
    db.addProductImages = async () => { throw new Error("Synthetic database failure after provider upload."); };
    try {
      const databaseFailure = await uploadOne();
      assert.equal(databaseFailure.status, 503, "database failure after upload is reported");
    } finally {
      db.addProductImages = originalAddImages;
    }
    assert.ok(destroyedIds.length > destroyCountBeforeDbFailure, "uploaded provider assets are compensated after database failure");
    assert.equal((await db.getProductById(created.id)).images.length, 0);

    const originalFailReservations = db.failCloudinaryImageUploadReservations.bind(db);
    const originalQueueDeletions = db.queueCloudinaryImageDeletions.bind(db);
    db.addProductImages = async () => { throw new Error("Synthetic database failure after upload."); };
    db.failCloudinaryImageUploadReservations = async () => { throw new Error("Synthetic database outage during compensation."); };
    db.queueCloudinaryImageDeletions = async () => { throw new Error("Synthetic database outage during cleanup persistence."); };
    let databaseOutageUpload;
    let databaseOutageId;
    try {
      databaseOutageUpload = await uploadOne();
      databaseOutageId = uploadedIds.at(-1);
    } finally {
      db.addProductImages = originalAddImages;
      db.failCloudinaryImageUploadReservations = originalFailReservations;
      db.queueCloudinaryImageDeletions = originalQueueDeletions;
    }
    assert.equal(databaseOutageUpload.status, 503);
    assert.equal(destroyedIds.includes(databaseOutageId), false, "provider deletion is not attempted when cleanup safety cannot be persisted or verified");
    await db.pool.query("UPDATE cloudinary_image_upload_reservations SET expires_at=NOW()-INTERVAL '1 second' WHERE provider_public_id=$1", [databaseOutageId]);
    await api("/api/admin/image-cleanup/retry", { method: "POST", cookie });
    assert.equal((await db.pool.query("SELECT 1 FROM cloudinary_image_upload_reservations WHERE provider_public_id=$1", [databaseOutageId])).rowCount, 0, "the durable reservation is recoverable after database service returns");

    const countForm = new FormData();
    for (let index = 0; index < 11; index += 1) countForm.append("photos", new Blob([pngBytes], { type: "image/png" }), `count-${index}.png`);
    const countRejected = await api(`/api/admin/products/${encodeURIComponent(created.id)}/images`, { method: "POST", cookie, body: countForm });
    assert.equal(countRejected.status, 400, "the existing 10-file limit is enforced");
    const largeBytes = new Uint8Array(10 * 1024 * 1024 + 1);
    largeBytes.set(pngBytes);
    const sizeRejected = await uploadOne(undefined, "", "oversized.png", largeBytes);
    assert.equal(sizeRejected.status, 400, "the existing 10 MB per-file limit is enforced");

    await db.pool.query("UPDATE pending_cloudinary_image_deletions SET queued_at=NOW()-INTERVAL '11 minutes' WHERE provider_public_id LIKE 'daspar/products/%'");
    const finishCleanup = await api("/api/admin/image-cleanup/retry", { method: "POST", cookie });
    assert.equal(finishCleanup.status, 200);
    assert.equal((await finishCleanup.json()).pendingCount, 0);

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const emptyAttempt = await api(`/api/admin/products/${encodeURIComponent(created.id)}/images`, { method: "POST", cookie });
      assert.equal(emptyAttempt.status, 400, "validly authenticated upload attempts are counted by the upload limiter");
    }
    const limitedUpload = await api(`/api/admin/products/${encodeURIComponent(created.id)}/images`, { method: "POST", cookie });
    assert.equal(limitedUpload.status, 429, "upload operations have their own rate limit");
  }

  const deleteResponse = await api(`/api/admin/products/${encodeURIComponent(created.id)}`, { method: "DELETE", cookie });
  assert.equal(deleteResponse.status, 200);
  assert.equal((await deleteResponse.json()).imageCleanupPending, false);
  assert.equal(await db.getProductById(created.id), null);

  const productWithImage = await db.createProduct({ name: "Disposable Image Cleanup Product", categoryId: categories[0].id, description: "Synthetic fixture only", specifications: [], images: [], availability: "pending" });
  const providerPublicId = `daspar-test/${crypto.randomUUID()}`;
  await db.addProductImages(productWithImage.id, [{ assetUrl: "https://images.example.test/synthetic-only.webp", providerPublicId }]);
  const imageProductDeletion = await api(`/api/admin/products/${encodeURIComponent(productWithImage.id)}`, { method: "DELETE", cookie });
  assert.equal(imageProductDeletion.status, 200);
  assert.equal((await imageProductDeletion.json()).imageCleanupPending, true, "a newly queued deletion remains visible until its safe retry window");
  assert.equal((await db.getPendingCloudinaryImageDeletions()).some((item) => item.providerPublicId === providerPublicId), true);
  await db.completeCloudinaryImageDeletion(providerPublicId);
  const restartedRepository = new Database();
  try {
    await restartedRepository.init();
    assert.equal(await restartedRepository.getProductById(created.id), null, "deleted records must not be restored when a fresh application repository starts");
    assert.equal((await restartedRepository.getProducts()).length, 30, "a fresh repository must retain the original initialized catalogue without overwriting edits");
  } finally {
    await restartedRepository.close();
  }

  const owner = await db.getAdminByEmail(testEmail);
  const changedEmail = `owner-${crypto.randomUUID()}@example.test`;
  const changedPassword = `Synthetic-new-${crypto.randomUUID()}-pass`;
  try {
    const emailUpdate = await api("/api/admin/account/email", {
      method: "PATCH", cookie, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: changedEmail, currentPassword: testPassword }),
    });
    assert.equal(emailUpdate.status, 200);
    assert.match((await emailUpdate.json()).message, /sign in again/i);
    const oldSessionAfterEmailChange = await api("/api/admin/session", { headers: requestHeaders(origin, cookie) });
    assert.equal((await oldSessionAfterEmailChange.json()).authenticated, false, "changing the email must revoke the old session");

    const newEmailLogin = await api("/api/admin/session", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: changedEmail, password: testPassword }),
    });
    assert.equal(newEmailLogin.status, 200);
    const newCookie = (newEmailLogin.headers.get("set-cookie") || "").split(";")[0];
    assert.match(newCookie, /^daspar_session=/);

    const passwordUpdate = await api("/api/admin/account/password", {
      method: "POST", cookie: newCookie, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword: testPassword, password: changedPassword, confirmPassword: changedPassword }),
    });
    assert.equal(passwordUpdate.status, 200);
    const oldPasswordSession = await api("/api/admin/session", { headers: requestHeaders(origin, newCookie) });
    assert.equal((await oldPasswordSession.json()).authenticated, false, "changing the password must revoke the current session");

    const newPasswordLogin = await api("/api/admin/session", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: changedEmail, password: changedPassword }),
    });
    assert.equal(newPasswordLogin.status, 200, "the updated credentials must permit a fresh login");
  } finally {
    await db.updateAdminEmail(owner.id, testEmail);
    await db.setAdminPassword(owner.id, testPassword);
  }

  const logout = await api("/api/admin/session", { method: "DELETE", cookie });
  assert.equal(logout.status, 200);
  const afterLogout = await api("/api/admin/session", { headers: requestHeaders(origin, cookie) });
  assert.equal((await afterLogout.json()).authenticated, false);

  const emergencyPassword = `Synthetic-emergency-${crypto.randomUUID()}-pass`;
  const emergencyReset = await api("/api/admin/recovery-key/reset", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: testEmail, recoveryKey, password: emergencyPassword, confirmPassword: emergencyPassword }),
  });
  assert.equal(emergencyReset.status, 200);
  const emergencyPayload = await emergencyReset.json();
  assert.notEqual(emergencyPayload.recoveryKey, recoveryKey, "a successful emergency reset must rotate the recovery key");
  const replayPassword = `Another-${crypto.randomUUID()}-pass`;
  const consumedKeyReplay = await api("/api/admin/recovery-key/reset", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: testEmail, recoveryKey, password: replayPassword, confirmPassword: replayPassword }),
  });
  assert.equal(consumedKeyReplay.status, 401, "the old key must not be usable after successful key rotation");
  const emergencyLogin = await api("/api/admin/session", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: testEmail, password: emergencyPassword }),
  });
  assert.equal(emergencyLogin.status, 200, "the emergency reset password must allow a fresh login");
  const replacementKey = await db.getRecoveryKeyForAdmin((await db.getAdminByEmail(testEmail)).id);
  assert.equal(replacementKey, emergencyPayload.recoveryKey, "the replacement key must be persisted for account lifecycle management");
  await db.setAdminPassword((await db.getAdminByEmail(testEmail)).id, testPassword);
});
