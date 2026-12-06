import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { after, before, test } from "node:test";
import { config } from "../server/config.js";
import { Database, db } from "../server/db/database.js";
import { retryPendingCloudinaryDeletions } from "../server/services/cloudinaryCleanup.js";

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

async function createFixture(label) {
  const categories = await db.getCategories();
  const product = await db.createProduct({
    name: `${label} ${crypto.randomUUID()}`,
    categoryId: categories[0].id,
    description: "Synthetic Cloudinary upload race fixture",
    specifications: [],
    images: [],
    availability: "pending",
  });
  const providerPublicId = `daspar-test/${crypto.randomUUID()}`;
  const reservationToken = crypto.randomUUID();
  assert.equal(await db.reserveCloudinaryImageUploads(product.id, [{ providerPublicId, reservationToken }]), true);
  return { product, providerPublicId, reservationToken };
}

async function compensate(dbRecord, provider) {
  const { providerPublicId, reservationToken } = dbRecord;
  await db.failCloudinaryImageUploadReservations([{ providerPublicId, reservationToken }], { uncertainUpload: true });
  await db.queueCloudinaryImageDeletions([providerPublicId], { uncertainUpload: true });
  return retryPendingCloudinaryDeletions(db, provider, { prioritize: [providerPublicId], bypassBackoff: true });
}

async function cleanFixture(fixture) {
  if (!fixture) return;
  const { product, providerPublicId } = fixture;
  await db.pool.query("DELETE FROM cloudinary_image_upload_reservations WHERE provider_public_id=$1", [providerPublicId]);
  await db.pool.query("DELETE FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [providerPublicId]);
  await db.deleteProduct(product.id);
}

before(async () => {
  assertIsolatedDatabase();
  await db.init();
});

test("migration 007 changes the default and reclassifies ambiguous rows without losing retry history", async () => {
  const migration = await fs.readFile(new URL("../server/db/migrations/007_uncertain_cloudinary_cleanup_default.sql", import.meta.url), "utf8");
  const client = await db.pool.connect();
  const legacyId = `daspar-test/${crypto.randomUUID()}`;
  const alreadyUncertainId = `daspar-test/${crypto.randomUUID()}`;
  const defaultId = `daspar-test/${crypto.randomUUID()}`;
  const explicitDeletionId = `daspar-test/${crypto.randomUUID()}`;
  try {
    await client.query("BEGIN");
    await client.query("ALTER TABLE pending_cloudinary_image_deletions ALTER COLUMN cleanup_reason SET DEFAULT 'deletion'");
    await client.query(`INSERT INTO pending_cloudinary_image_deletions
      (provider_public_id, queued_at, attempts, last_attempt_at, retry_after, cleanup_reason, uncertain_since)
      VALUES ($1, '2025-01-02T03:04:05Z', 7, '2025-01-03T04:05:06Z', '2025-01-04T05:06:07Z', 'deletion', NULL),
             ($2, '2025-02-02T03:04:05Z', 3, '2025-02-03T04:05:06Z', '2025-02-04T05:06:07Z', 'uncertain_upload', '2025-02-01T02:03:04Z')`,
    [legacyId, alreadyUncertainId]);
    await client.query(migration);
    const columnDefault = await client.query(`SELECT column_default FROM information_schema.columns
      WHERE table_schema=current_schema() AND table_name='pending_cloudinary_image_deletions'
        AND column_name='cleanup_reason'`);
    assert.match(columnDefault.rows[0].column_default, /uncertain_upload/);

    await client.query("INSERT INTO pending_cloudinary_image_deletions(provider_public_id) VALUES ($1)", [defaultId]);
    await client.query("INSERT INTO pending_cloudinary_image_deletions(provider_public_id, cleanup_reason) VALUES ($1, 'deletion')", [explicitDeletionId]);
    const rows = await client.query(`SELECT provider_public_id, cleanup_reason, uncertain_since, queued_at, attempts, last_attempt_at, retry_after
      FROM pending_cloudinary_image_deletions WHERE provider_public_id=ANY($1::text[]) ORDER BY provider_public_id`,
    [[legacyId, alreadyUncertainId, defaultId, explicitDeletionId]]);
    assert.equal(rows.rowCount, 4, "migration preserves all existing records and later inserts");
    const byId = new Map(rows.rows.map((row) => [row.provider_public_id, row]));
    const migrated = byId.get(legacyId);
    assert.equal(migrated.cleanup_reason, "uncertain_upload");
    assert.equal(new Date(migrated.uncertain_since).getTime(), new Date(migrated.queued_at).getTime());
    assert.equal(migrated.queued_at.toISOString(), "2025-01-02T03:04:05.000Z");
    assert.equal(migrated.attempts, 7);
    assert.equal(migrated.last_attempt_at.toISOString(), "2025-01-03T04:05:06.000Z");
    assert.equal(migrated.retry_after.toISOString(), "2025-01-04T05:06:07.000Z");

    const alreadyUncertain = byId.get(alreadyUncertainId);
    assert.equal(alreadyUncertain.cleanup_reason, "uncertain_upload");
    assert.equal(alreadyUncertain.uncertain_since.toISOString(), "2025-02-01T02:03:04.000Z");
    assert.equal(alreadyUncertain.queued_at.toISOString(), "2025-02-02T03:04:05.000Z");
    assert.equal(alreadyUncertain.attempts, 3);
    assert.equal(alreadyUncertain.last_attempt_at.toISOString(), "2025-02-03T04:05:06.000Z");
    assert.equal(alreadyUncertain.retry_after.toISOString(), "2025-02-04T05:06:07.000Z");
    assert.equal(byId.get(defaultId).cleanup_reason, "uncertain_upload", "omitted cleanup_reason uses the new safe default");
    assert.equal(byId.get(explicitDeletionId).cleanup_reason, "deletion", "explicit ordinary deletions retain their classification");
    await client.query("ROLLBACK");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
});

test("migration 007 blocks concurrent inserts until the new cleanup default commits", async () => {
  const migration = await fs.readFile(new URL("../server/db/migrations/007_uncertain_cloudinary_cleanup_default.sql", import.meta.url), "utf8");
  const migrationClient = await db.pool.connect();
  const insertClient = await db.pool.connect();
  const publicId = `daspar-test/${crypto.randomUUID()}`;
  let migrationOpen = false;
  try {
    await migrationClient.query("BEGIN");
    migrationOpen = true;
    await migrationClient.query("ALTER TABLE pending_cloudinary_image_deletions ALTER COLUMN cleanup_reason SET DEFAULT 'deletion'");
    await migrationClient.query(migration);

    await insertClient.query("SET lock_timeout='250ms'");
    await assert.rejects(
      insertClient.query("INSERT INTO pending_cloudinary_image_deletions(provider_public_id) VALUES ($1)", [publicId]),
      (error) => error.code === "55P03",
      "the migration's table lock prevents an insert from passing the new default change before commit",
    );

    await migrationClient.query("COMMIT");
    migrationOpen = false;
    await insertClient.query("RESET lock_timeout");
    await insertClient.query("INSERT INTO pending_cloudinary_image_deletions(provider_public_id) VALUES ($1)", [publicId]);
    const inserted = await insertClient.query("SELECT cleanup_reason FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [publicId]);
    assert.equal(inserted.rows[0].cleanup_reason, "uncertain_upload");
  } finally {
    if (migrationOpen) await migrationClient.query("ROLLBACK").catch(() => {});
    await insertClient.query("RESET lock_timeout").catch(() => {});
    await insertClient.query("DELETE FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [publicId]).catch(() => {});
    insertClient.release();
    migrationClient.release();
  }
});

test("ordinary product and image deletion paths explicitly queue deletion records", async () => {
  const category = (await db.getCategories())[0];
  const products = [];
  const publicIds = [];
  const makeProduct = async (label) => {
    const product = await db.createProduct({
      name: `${label} ${crypto.randomUUID()}`,
      categoryId: category.id,
      description: "Synthetic ordinary deletion classification fixture",
      specifications: [],
      images: [],
      availability: "pending",
    });
    products.push(product);
    return product;
  };
  const assertReason = async (publicId) => {
    const row = await db.pool.query("SELECT cleanup_reason FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [publicId]);
    assert.equal(row.rows[0].cleanup_reason, "deletion");
  };

  try {
    const deletedProduct = await makeProduct("Disposable explicit deletion");
    const deletedProductId = `daspar-test/${crypto.randomUUID()}`;
    publicIds.push(deletedProductId);
    await db.addProductImages(deletedProduct.id, [{ assetUrl: `https://images.example.test/${deletedProductId}.webp`, providerPublicId: deletedProductId }]);
    await db.deleteProductAndQueueImageCleanup(deletedProduct.id);
    await assertReason(deletedProductId);

    const replacedProduct = await makeProduct("Disposable explicit replacement");
    const replacedId = `daspar-test/${crypto.randomUUID()}`;
    const replacementId = `daspar-test/${crypto.randomUUID()}`;
    publicIds.push(replacedId, replacementId);
    await db.addProductImages(replacedProduct.id, [{ assetUrl: `https://images.example.test/${replacedId}.webp`, providerPublicId: replacedId }]);
    await db.replaceProductImages(replacedProduct.id, [{ assetUrl: `https://images.example.test/${replacementId}.webp`, providerPublicId: replacementId }]);
    await assertReason(replacedId);

    await db.removeProductImage(replacedProduct.id, `https://images.example.test/${replacementId}.webp`);
    await assertReason(replacementId);
  } finally {
    for (const product of products) await db.deleteProductAndQueueImageCleanup(product.id);
    if (publicIds.length) {
      await db.pool.query("DELETE FROM pending_cloudinary_image_deletions WHERE provider_public_id=ANY($1::text[])", [publicIds]);
    }
  }
});

test("cleanup status reports the future expiry of an active cleanup lease", async () => {
  const id = `daspar-test/${crypto.randomUUID()}`;
  try {
    await db.pool.query(`INSERT INTO pending_cloudinary_image_deletions(provider_public_id, cleanup_started_at)
      VALUES ($1, NOW()+INTERVAL '2 minutes')`, [id]);
    const status = await db.getCloudinaryCleanupStatus();
    const expected = await db.pool.query(`SELECT MIN(ready_at) AS value FROM (
      SELECT GREATEST(COALESCE(retry_after, queued_at),
        COALESCE(cleanup_started_at + INTERVAL '10 minutes', '-infinity'::timestamptz)) AS ready_at
      FROM pending_cloudinary_image_deletions
      UNION ALL SELECT expires_at AS ready_at FROM cloudinary_image_upload_reservations
    ) pending WHERE ready_at>NOW()`);
    assert.ok(status.pending.some((item) => item.providerPublicId === id && item.cleanupInProgress));
    assert.ok(status.nextEligibleAt);
    assert.ok(Math.abs(new Date(status.nextEligibleAt).getTime() - new Date(expected.rows[0].value).getTime()) < 2000);
  } finally {
    await db.pool.query("DELETE FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [id]);
  }
});

test("a migrated uncertain record remains queued after Cloudinary reports not found", async () => {
  const id = `daspar-test/${crypto.randomUUID()}`;
  try {
    await db.pool.query(`INSERT INTO pending_cloudinary_image_deletions(provider_public_id, cleanup_reason, uncertain_since)
      VALUES ($1, 'uncertain_upload', NOW())`, [id]);
    const result = await retryPendingCloudinaryDeletions(db, { uploader: { destroy: async () => ({ result: "not found" }) } }, { prioritize: [id] });
    assert.equal(result.deferredCount, 1);
    const pending = await db.pool.query("SELECT cleanup_reason, retry_after FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [id]);
    assert.equal(pending.rows[0].cleanup_reason, "uncertain_upload");
    assert.ok(pending.rows[0].retry_after);
  } finally {
    await db.pool.query("DELETE FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [id]);
  }
});

after(async () => {
  await db.close();
});

test("Scenario A: reservation expiry cleanup precedes a late upload, which is rejected and compensated", async () => {
  let fixture;
  const providerAssets = new Set();
  const uploadGate = deferred();
  const uploadStarted = deferred();
  const destroyResults = [];
  const provider = { uploader: {
    async upload(publicId) {
      uploadStarted.resolve();
      await uploadGate.promise;
      providerAssets.add(publicId);
      return { public_id: publicId, secure_url: `https://res.cloudinary.test/${publicId}` };
    },
    async destroy(publicId) {
      const result = providerAssets.delete(publicId) ? "ok" : "not found";
      destroyResults.push({ publicId, result });
      return { result };
    },
  } };
  let requestSettled = false;
  let request;
  try {
    fixture = await createFixture("Disposable Race Scenario A");
    const { product, providerPublicId, reservationToken } = fixture;
    request = (async () => {
      try {
        const uploaded = await provider.uploader.upload(providerPublicId);
        return await db.addProductImages(product.id, [{ assetUrl: uploaded.secure_url, providerPublicId: uploaded.public_id }], { reservationToken });
      } catch (error) {
        await compensate(fixture, provider);
        return error;
      } finally {
        requestSettled = true;
      }
    })();
    await uploadStarted.promise;
    assert.equal(requestSettled, false, "the application request remains alive while upload is pending");
    assert.equal((await db.pool.query("SELECT 1 FROM cloudinary_image_upload_reservations WHERE provider_public_id=$1", [providerPublicId])).rowCount, 1);
    await db.pool.query("UPDATE cloudinary_image_upload_reservations SET expires_at=NOW()-INTERVAL '1 second' WHERE provider_public_id=$1", [providerPublicId]);

    const cleanup = await retryPendingCloudinaryDeletions(db, provider, { prioritize: [providerPublicId], bypassBackoff: true });
    assert.equal(cleanup.deferredCount, 1);
    assert.ok(destroyResults.some((item) => item.publicId === providerPublicId && item.result === "not found"),
      "real PostgreSQL cleanup removes the expired reservation after the provider reports not found");
    assert.equal((await db.pool.query("SELECT 1 FROM cloudinary_image_upload_reservations WHERE provider_public_id=$1", [providerPublicId])).rowCount, 0);
    assert.equal((await db.pool.query("SELECT 1 FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [providerPublicId])).rowCount, 1);
    assert.equal((await db.getCloudinaryCleanupStatus()).uncertainUploads, 1);

    uploadGate.resolve();
    const result = await request;
    assert.match(result.message, /reservation expired or is no longer owned/i, "stale attachment is rejected by PostgreSQL");
    assert.equal((await db.getUploadedImageAssets(product.id)).some((asset) => asset.providerPublicId === providerPublicId), false);
    assert.equal(providerAssets.has(providerPublicId), false, "compensation deletes the asset created after cleanup reported not found");
    assert.ok(destroyResults.some((item) => item.publicId === providerPublicId && item.result === "ok"));
    assert.equal((await db.pool.query("SELECT 1 FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [providerPublicId])).rowCount, 0);
  } finally {
    uploadGate.resolve();
    if (request && !requestSettled) await request.catch(() => {});
    await cleanFixture(fixture);
  }
});

test("Scenario B: durable uncertain cleanup removes a late asset after request timeout and restart", async () => {
  let fixture;
  const providerAssets = new Set();
  const localTimeout = deferred();
  const remoteCompletion = deferred();
  const uploadStarted = deferred();
  const destroyResults = [];
  const provider = { uploader: {
    async upload(publicId) {
      uploadStarted.resolve();
      remoteCompletion.promise.then(() => providerAssets.add(publicId));
      return localTimeout.promise;
    },
    async destroy(publicId) {
      const result = providerAssets.delete(publicId) ? "ok" : "not found";
      destroyResults.push({ publicId, result });
      return { result };
    },
  } };
  try {
    fixture = await createFixture("Disposable Race Scenario B");
    const { product, providerPublicId, reservationToken } = fixture;
    const request = (async () => {
      try {
        const uploaded = await provider.uploader.upload(providerPublicId);
        return await db.addProductImages(product.id, [{ assetUrl: uploaded.secure_url, providerPublicId: uploaded.public_id }], { reservationToken });
      } catch (error) {
        await compensate(fixture, provider);
        return error;
      }
    })();
    await uploadStarted.promise;
    await db.pool.query("UPDATE cloudinary_image_upload_reservations SET expires_at=NOW()-INTERVAL '1 second' WHERE provider_public_id=$1", [providerPublicId]);

    const cleanup = await retryPendingCloudinaryDeletions(db, provider, { prioritize: [providerPublicId], bypassBackoff: true });
    assert.equal(cleanup.deferredCount, 1);
    assert.ok(destroyResults.some((item) => item.publicId === providerPublicId && item.result === "not found"),
      "cleanup confirms not found while the mocked remote operation remains pending");

    localTimeout.reject(new Error("Synthetic application-facing upload timeout."));
    const requestResult = await request;
    assert.match(requestResult.message, /application-facing upload timeout/);
    assert.equal((await db.getUploadedImageAssets(product.id)).some((asset) => asset.providerPublicId === providerPublicId), false);
    assert.equal((await db.pool.query("SELECT 1 FROM cloudinary_image_upload_reservations WHERE provider_public_id=$1", [providerPublicId])).rowCount, 0);
    const pending = await db.pool.query(`SELECT cleanup_reason, attempts, retry_after FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1`, [providerPublicId]);
    assert.equal(pending.rows[0].cleanup_reason, "uncertain_upload", "timeout compensation persists durable uncertain state");
    assert.ok(pending.rows[0].retry_after, "a retry is scheduled rather than retrying every cleanup cycle");

    remoteCompletion.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    const orphanedProviderAsset = providerAssets.has(providerPublicId);
    assert.equal(orphanedProviderAsset, true, "the late asset exists temporarily after request completion");

    let destroyCalls = destroyResults.length;
    const beforeRetry = await retryPendingCloudinaryDeletions(db, provider);
    assert.equal(beforeRetry.attempted, 0);
    assert.equal(destroyResults.length, destroyCalls, "a normal cleanup cycle respects retry_after");

    const restartedDb = new Database();
    try {
      await restartedDb.init();
      await restartedDb.pool.query("UPDATE pending_cloudinary_image_deletions SET retry_after=NOW()-INTERVAL '1 second' WHERE provider_public_id=$1", [providerPublicId]);
      const afterRestart = await retryPendingCloudinaryDeletions(restartedDb, provider);
      assert.equal(afterRestart.completedCount, 1, "a fresh repository sees and processes the durable retry");
      assert.equal(providerAssets.has(providerPublicId), false, "the late provider asset is deleted by the restart worker");
      assert.equal((await restartedDb.pool.query("SELECT 1 FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [providerPublicId])).rowCount, 0);
    } finally {
      await restartedDb.close();
    }
  } finally {
    localTimeout.reject(new Error("Test cleanup released the pending upload."));
    remoteCompletion.resolve();
    await cleanFixture(fixture);
  }
});

test("multiple PostgreSQL cleanup workers serialize uncertain public IDs", async () => {
  let fixture;
  let secondDb;
  const destroyStarted = deferred();
  const releaseDestroy = deferred();
  let destroyCalls = 0;
  const provider = { uploader: { destroy: async () => {
    destroyCalls += 1;
    destroyStarted.resolve();
    await releaseDestroy.promise;
    return { result: "not found" };
  } } };
  try {
    fixture = await createFixture("Disposable Multi Worker Race");
    await db.failCloudinaryImageUploadReservations([{
      providerPublicId: fixture.providerPublicId,
      reservationToken: fixture.reservationToken,
    }], { uncertainUpload: true });

    const firstWorker = db.withCloudinaryCleanupLock(() => retryPendingCloudinaryDeletions(db, provider));
    await destroyStarted.promise;
    secondDb = new Database();
    await secondDb.init();
    const secondWorker = await secondDb.withCloudinaryCleanupLock(() => retryPendingCloudinaryDeletions(secondDb, provider));
    assert.equal(secondWorker.skipped, true, "the second process cannot enter the shared cleanup worker lock");
    releaseDestroy.resolve();
    await firstWorker;
    assert.equal(destroyCalls, 1, "one uncertain public ID causes only one concurrent provider request");
  } finally {
    releaseDestroy.resolve();
    await secondDb?.close();
    await cleanFixture(fixture);
  }
});
