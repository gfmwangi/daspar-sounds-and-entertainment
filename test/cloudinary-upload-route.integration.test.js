import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, test } from "node:test";

// This test process uses synthetic Cloudinary credentials; uploader methods are stubbed below.
process.env.CLOUDINARY_URL ||= "cloudinary://race-test-key:race-test-secret@race-test-cloud";

const [{ config }, { db }, { createApp }, { runCloudinaryCleanup }, { v2: cloudinary }] = await Promise.all([
  import("../server/config.js"),
  import("../server/db/database.js"),
  import("../server/app.js"),
  import("../server/routes/admin.js"),
  import("cloudinary"),
]);

const origin = "http://localhost:3000";
const pngBytes = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/XioAAAAASUVORK5CYII=", "base64"));
let listener;
let api;
let cookie;
let testProducts = [];
let testPublicIds = [];

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function assertIsolatedDatabase() {
  const databaseUrl = new URL(config.databaseUrl);
  assert.equal(config.nodeEnv, "test");
  assert.ok(["127.0.0.1", "localhost", "::1", "[::1]"].includes(databaseUrl.hostname));
  assert.equal(databaseUrl.port || "5432", "5432");
  assert.equal(databaseUrl.pathname.replace(/^\//, ""), "daspar_test_isolated");
}

async function createProduct(label) {
  const categories = await db.getCategories();
  const product = await db.createProduct({
    name: `${label} ${crypto.randomUUID()}`,
    categoryId: categories[0].id,
    description: "Synthetic route-level Cloudinary race fixture",
    specifications: [],
    images: [],
    availability: "pending",
  });
  testProducts.push(product.id);
  return product;
}

async function upload(productId) {
  const form = new FormData();
  form.append("photos", new Blob([pngBytes], { type: "image/png" }), "late-upload.png");
  return api(`/api/admin/products/${encodeURIComponent(productId)}/images`, { method: "POST", body: form });
}

async function cleanTestRecords() {
  for (const publicId of testPublicIds) {
    await db.pool.query("DELETE FROM cloudinary_image_upload_reservations WHERE provider_public_id=$1", [publicId]);
    await db.pool.query("DELETE FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [publicId]);
  }
  for (const productId of testProducts) {
    await db.deleteProduct(productId).catch(() => {});
  }
  testPublicIds = [];
  testProducts = [];
}

before(async () => {
  assertIsolatedDatabase();
  await db.init();
  const abandonedFixtures = await db.pool.query(`SELECT id FROM products
    WHERE description='Synthetic route-level Cloudinary race fixture'
      AND (name LIKE 'Disposable Route Race A %' OR name LIKE 'Disposable Route Race B %'
        OR name LIKE 'Disposable Route PostgreSQL Outage %' OR name LIKE 'Disposable Route Unexpected ID %'
        OR name LIKE 'Disposable Route Unexpected ID PostgreSQL Failure %')`);
  for (const fixture of abandonedFixtures.rows) await db.deleteProduct(fixture.id);
  const email = process.env.TEST_ADMIN_EMAIL || "";
  const password = process.env.TEST_ADMIN_PASSWORD || "";
  assert.match(email, /^[^\s@]+@[^\s@]+\.[^\s@]+$/);
  assert.ok(password.length >= 32, "a synthetic test administrator password must be configured privately");

  listener = createApp().listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    listener.once("listening", resolve);
    listener.once("error", reject);
  });
  const baseUrl = `http://127.0.0.1:${listener.address().port}`;
  api = (route, options = {}) => fetch(`${baseUrl}${route}`, {
    ...options,
    headers: { Origin: origin, ...(options.headers || {}), ...(cookie ? { Cookie: cookie } : {}) },
  });

  const login = await api("/api/admin/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(login.status, 200, "the isolated test database administrator authenticates");
  cookie = (login.headers.get("set-cookie") || "").split(";")[0];
  assert.match(cookie, /^daspar_session=/);
});

after(async () => {
  await cleanTestRecords();
  if (listener?.listening) await new Promise((resolve) => listener.close(resolve));
  await db.close();
});

test("Express upload route retains uncertain cleanup after not-found and compensates a late result", async () => {
  const product = await createProduct("Disposable Route Race A");
  const assets = new Set();
  const gate = deferred();
  const started = deferred();
  const destroyResults = [];
  const originalUpload = cloudinary.uploader.upload;
  const originalDestroy = cloudinary.uploader.destroy;
  let publicId;
  let request;
  try {
    cloudinary.uploader.upload = async (_path, options) => {
      publicId = options.public_id;
      testPublicIds.push(publicId);
      started.resolve();
      await gate.promise;
      assets.add(publicId);
      return { public_id: publicId, secure_url: `https://res.cloudinary.test/${publicId}`, format: "png" };
    };
    cloudinary.uploader.destroy = async (id) => {
      const result = assets.delete(id) ? "ok" : "not found";
      destroyResults.push({ id, result });
      return { result };
    };

    request = upload(product.id);
    await started.promise;
    await db.pool.query("UPDATE cloudinary_image_upload_reservations SET expires_at=NOW()-INTERVAL '1 second' WHERE provider_public_id=$1", [publicId]);
    const cleanup = await api("/api/admin/image-cleanup/retry", { method: "POST" });
    assert.equal(cleanup.status, 200);
    assert.ok(destroyResults.some((item) => item.id === publicId && item.result === "not found"));
    const status = await api("/api/admin/image-cleanup");
    const statusBody = await status.json();
    assert.equal(statusBody.uncertainUploads, 1);
    assert.ok(statusBody.oldestUncertainUploadAt);

    gate.resolve();
    const response = await request;
    assert.equal(response.status, 503, "the expired reservation rejects stale attachment");
    assert.equal(assets.has(publicId), false, "the actual route compensation immediately deletes the late upload result");
    assert.ok(destroyResults.some((item) => item.id === publicId && item.result === "ok"));
    assert.equal((await db.getUploadedImageAssets(product.id)).length, 0);
    assert.equal((await db.pool.query("SELECT 1 FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [publicId])).rowCount, 0);
  } finally {
    gate.resolve();
    cloudinary.uploader.upload = originalUpload;
    cloudinary.uploader.destroy = originalDestroy;
    if (publicId && !testPublicIds.includes(publicId)) testPublicIds.push(publicId);
  }
});

test("Express upload timeout keeps a durable retry that a later worker clears after the remote upload appears", async () => {
  const product = await createProduct("Disposable Route Race B");
  const assets = new Set();
  const localTimeout = deferred();
  const remoteCompletion = deferred();
  const started = deferred();
  const destroyResults = [];
  const originalUpload = cloudinary.uploader.upload;
  const originalDestroy = cloudinary.uploader.destroy;
  let publicId;
  let request;
  try {
    cloudinary.uploader.upload = async (_path, options) => {
      publicId = options.public_id;
      testPublicIds.push(publicId);
      started.resolve();
      remoteCompletion.promise.then(() => assets.add(publicId));
      return localTimeout.promise;
    };
    cloudinary.uploader.destroy = async (id) => {
      const result = assets.delete(id) ? "ok" : "not found";
      destroyResults.push({ id, result });
      return { result };
    };

    request = upload(product.id);
    await started.promise;
    await db.pool.query("UPDATE cloudinary_image_upload_reservations SET expires_at=NOW()-INTERVAL '1 second' WHERE provider_public_id=$1", [publicId]);
    const firstCleanup = await api("/api/admin/image-cleanup/retry", { method: "POST" });
    assert.equal(firstCleanup.status, 200);
    assert.ok(destroyResults.some((item) => item.id === publicId && item.result === "not found"));

    localTimeout.reject(new Error("Synthetic application-facing upload timeout."));
    const response = await request;
    assert.equal(response.status, 503);
    const pending = await db.pool.query("SELECT cleanup_reason, retry_after FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [publicId]);
    assert.equal(pending.rows[0].cleanup_reason, "uncertain_upload");
    assert.ok(pending.rows[0].retry_after);

    remoteCompletion.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(assets.has(publicId), true, "the remote asset appears after the request has completed");
    const callsBeforeNotDue = destroyResults.length;
    const notDue = await runCloudinaryCleanup();
    assert.equal(notDue.attempted, 0);
    assert.equal(destroyResults.length, callsBeforeNotDue, "manual cleanup respects a future retry_after");

    await db.pool.query("UPDATE pending_cloudinary_image_deletions SET retry_after=NOW()-INTERVAL '1 second' WHERE provider_public_id=$1", [publicId]);
    const laterCleanup = await api("/api/admin/image-cleanup/retry", { method: "POST" });
    assert.equal(laterCleanup.status, 200);
    assert.equal((await laterCleanup.json()).completedCount, 1);
    assert.equal(assets.has(publicId), false, "the scheduled retry deletes the late asset");
    assert.equal((await db.pool.query("SELECT 1 FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [publicId])).rowCount, 0);
  } finally {
    localTimeout.reject(new Error("Test cleanup released the pending upload."));
    remoteCompletion.resolve();
    cloudinary.uploader.upload = originalUpload;
    cloudinary.uploader.destroy = originalDestroy;
    if (publicId && !testPublicIds.includes(publicId)) testPublicIds.push(publicId);
  }
});

test("unexpected Cloudinary public IDs are queued as uncertain cleanup work", async () => {
  const product = await createProduct("Disposable Route Unexpected ID");
  const assets = new Set();
  const originalUpload = cloudinary.uploader.upload;
  const originalDestroy = cloudinary.uploader.destroy;
  const unexpectedId = `daspar-test/unexpected-${crypto.randomUUID()}-${"x".repeat(600)}`;
  const plannedIds = [];
  try {
    cloudinary.uploader.upload = async (_path, options) => {
      plannedIds.push(options.public_id);
      testPublicIds.push(options.public_id, unexpectedId);
      assets.add(unexpectedId);
      return { public_id: unexpectedId, secure_url: `https://res.cloudinary.test/${unexpectedId}`, format: "png" };
    };
    cloudinary.uploader.destroy = async () => { throw new Error("Synthetic provider deletion outage."); };

    const response = await upload(product.id);
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /some temporary provider files may need cleanup/i);
    const pending = await db.pool.query("SELECT cleanup_reason FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [unexpectedId]);
    assert.equal(pending.rows[0].cleanup_reason, "uncertain_upload");
    assert.equal((await db.getUploadedImageAssets(product.id)).length, 0);
    assert.ok(plannedIds.length);
  } finally {
    cloudinary.uploader.upload = originalUpload;
    cloudinary.uploader.destroy = originalDestroy;
    for (const id of [...new Set([...plannedIds, unexpectedId])]) {
      await db.pool.query("DELETE FROM cloudinary_image_upload_reservations WHERE provider_public_id=$1", [id]);
      await db.pool.query("DELETE FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [id]);
    }
  }
});

test("failure to persist an unexpected ID is logged and cannot be reported as successful compensation", async () => {
  const product = await createProduct("Disposable Route Unexpected ID PostgreSQL Failure");
  const originalUpload = cloudinary.uploader.upload;
  const originalDestroy = cloudinary.uploader.destroy;
  const originalQueueDeletions = db.queueCloudinaryImageDeletions;
  const originalConsoleError = console.error;
  const unexpectedId = `daspar-test/unrecorded-${crypto.randomUUID()}`;
  let plannedId;
  let destroyCalls = 0;
  const logged = [];
  try {
    cloudinary.uploader.upload = async (_path, options) => {
      plannedId = options.public_id;
      testPublicIds.push(plannedId, unexpectedId);
      return { public_id: unexpectedId, secure_url: `https://res.cloudinary.test/${unexpectedId}`, format: "png" };
    };
    cloudinary.uploader.destroy = async () => { destroyCalls += 1; return { result: "ok" }; };
    db.queueCloudinaryImageDeletions = async () => { throw new Error("Synthetic PostgreSQL write outage."); };
    console.error = (...args) => logged.push(args.join(" "));

    const response = await upload(product.id);
    const body = await response.json();
    assert.equal(response.status, 503);
    assert.match(body.error, /some temporary provider files may need cleanup/i);
    assert.equal(destroyCalls, 0, "provider deletion is not attempted without durable cleanup state");
    assert.ok(logged.some((message) => /uncertain upload recovery could not be persisted/i.test(message)));
    assert.equal((await db.pool.query("SELECT 1 FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [unexpectedId])).rowCount, 0);
    assert.equal((await db.pool.query("SELECT cleanup_reason FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [plannedId])).rows[0].cleanup_reason, "uncertain_upload");
  } finally {
    db.queueCloudinaryImageDeletions = originalQueueDeletions;
    console.error = originalConsoleError;
    cloudinary.uploader.upload = originalUpload;
    cloudinary.uploader.destroy = originalDestroy;
    if (plannedId) {
      await db.pool.query("DELETE FROM cloudinary_image_upload_reservations WHERE provider_public_id=$1", [plannedId]);
      await db.pool.query("DELETE FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [plannedId]);
    }
    await db.pool.query("DELETE FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [unexpectedId]);
  }
});

test("route compensation preserves the reservation when PostgreSQL cannot persist cleanup state", async () => {
  const product = await createProduct("Disposable Route PostgreSQL Outage");
  const assets = new Set();
  const originalUpload = cloudinary.uploader.upload;
  const originalDestroy = cloudinary.uploader.destroy;
  const originalAddImages = db.addProductImages;
  const originalFailReservations = db.failCloudinaryImageUploadReservations;
  const originalQueueDeletions = db.queueCloudinaryImageDeletions;
  const destroyResults = [];
  let publicId;
  try {
    cloudinary.uploader.upload = async (_path, options) => {
      publicId = options.public_id;
      testPublicIds.push(publicId);
      assets.add(publicId);
      return { public_id: publicId, secure_url: `https://res.cloudinary.test/${publicId}`, format: "png" };
    };
    cloudinary.uploader.destroy = async (id) => {
      const result = assets.delete(id) ? "ok" : "not found";
      destroyResults.push({ id, result });
      return { result };
    };
    db.addProductImages = async () => { throw new Error("Synthetic PostgreSQL outage during attachment."); };
    db.failCloudinaryImageUploadReservations = async () => { throw new Error("Synthetic PostgreSQL outage during compensation."); };
    db.queueCloudinaryImageDeletions = async () => { throw new Error("Synthetic PostgreSQL outage while queuing cleanup."); };

    const response = await upload(product.id);
    assert.equal(response.status, 503);
    assert.equal(destroyResults.length, 0, "the route never calls the provider without durable cleanup state");
    assert.equal((await db.pool.query("SELECT 1 FROM cloudinary_image_upload_reservations WHERE provider_public_id=$1", [publicId])).rowCount, 1,
      "the pre-upload reservation remains the recovery record");
    db.addProductImages = originalAddImages;
    db.failCloudinaryImageUploadReservations = originalFailReservations;
    db.queueCloudinaryImageDeletions = originalQueueDeletions;
    await db.pool.query("UPDATE cloudinary_image_upload_reservations SET expires_at=NOW()-INTERVAL '1 second' WHERE provider_public_id=$1", [publicId]);
    const recovered = await api("/api/admin/image-cleanup/retry", { method: "POST" });
    assert.equal(recovered.status, 200);
    assert.equal((await recovered.json()).completedCount, 1);
    assert.equal(assets.has(publicId), false, "recovered cleanup removes the provider asset once PostgreSQL is available");
    assert.equal((await db.pool.query("SELECT 1 FROM cloudinary_image_upload_reservations WHERE provider_public_id=$1", [publicId])).rowCount, 0);
  } finally {
    db.addProductImages = originalAddImages;
    db.failCloudinaryImageUploadReservations = originalFailReservations;
    db.queueCloudinaryImageDeletions = originalQueueDeletions;
    cloudinary.uploader.upload = originalUpload;
    cloudinary.uploader.destroy = originalDestroy;
  }
});
