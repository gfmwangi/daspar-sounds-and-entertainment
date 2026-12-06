import assert from "node:assert/strict";
import { test } from "node:test";
import { retryPendingCloudinaryDeletions } from "../server/services/cloudinaryCleanup.js";
import { cloudinaryRetryDelayMs } from "../server/services/cloudinaryCleanup.js";
import { createCleanupLifecycle } from "../server/services/cleanupLifecycle.js";

function cleanupFixture(ids, referencedIds = [], reservedIds = []) {
  const queue = new Map(ids.map((providerPublicId) => [providerPublicId, { providerPublicId, attempts: 0, cleanupReason: "deletion", retryAfter: null }]));
  const references = new Set(referencedIds);
  const reservations = new Set(reservedIds);
  const db = {
    async getPendingCloudinaryImageDeletions() { return [...queue.values()]; },
    async getCloudinaryCleanupCandidates(_limit, { bypassBackoff = false } = {}) {
      return [...queue.values()].filter((item) => bypassBackoff || item.retryAfter === null || item.retryAfter <= Date.now());
    },
    async countCloudinaryCleanupCandidates() { return queue.size; },
    async countPendingCloudinaryImageDeletions() { return queue.size; },
    async countActiveCloudinaryImageUploadReservations() { return reservations.size; },
    async withCloudinaryPublicIdLock(publicId, callback) {
      if (references.has(publicId)) {
        queue.delete(publicId);
        return { referenced: true };
      }
      if (reservations.has(publicId)) return { reserved: true };
      return callback({
        async query(sql, params = []) {
          const item = queue.get(publicId);
          if (sql.startsWith("SELECT cleanup_reason")) return item
            ? { rowCount: 1, rows: [{ cleanupReason: item.cleanupReason, attempts: item.attempts }] }
            : { rowCount: 0, rows: [] };
          if (sql.startsWith("DELETE")) queue.delete(publicId);
          if (sql.includes("SET attempts=attempts+1")) {
            item.attempts += 1;
            item.retryAfter = Date.now() + Number(params[1]);
            item.cleanupStartedAt = null;
          }
          if (sql.startsWith("UPDATE pending_cloudinary_image_deletions SET cleanup_started_at")) item.cleanupStartedAt = Date.now();
          return { rowCount: 1, rows: [] };
        },
      });
    },
  };
  return { db, queue };
}

test("cleanup treats provider not-found as complete and does not repeat deletion", async () => {
  const { db, queue } = cleanupFixture(["daspar-test/already-gone"]);
  let attempts = 0;
  const client = { uploader: { destroy: async () => { attempts += 1; return { result: "not found" }; } } };
  const first = await retryPendingCloudinaryDeletions(db, client);
  const second = await retryPendingCloudinaryDeletions(db, client);
  assert.equal(first.pendingCount, 0);
  assert.equal(first.completedCount, 1);
  assert.equal(second.attempted, 0);
  assert.equal(attempts, 1);
  assert.equal(queue.size, 0);
});

test("uncertain uploads retain not-found cleanup and retry after backoff until a late asset is deleted", async () => {
  const { db, queue } = cleanupFixture(["daspar-test/uncertain-late"]);
  const item = queue.get("daspar-test/uncertain-late");
  item.cleanupReason = "uncertain_upload";
  let providerAssetExists = false;
  let destroyCalls = 0;
  const client = { uploader: { destroy: async () => {
    destroyCalls += 1;
    if (!providerAssetExists) return { result: "not found" };
    providerAssetExists = false;
    return { result: "ok" };
  } } };

  const first = await retryPendingCloudinaryDeletions(db, client);
  assert.equal(first.deferredCount, 1);
  assert.equal(first.completedCount, 0);
  assert.equal(queue.get(item.providerPublicId).attempts, 1);
  assert.ok(queue.get(item.providerPublicId).retryAfter > Date.now());
  const notDue = await retryPendingCloudinaryDeletions(db, client);
  assert.equal(notDue.attempted, 0);
  assert.equal(destroyCalls, 1, "cleanup cycles do not call the provider again before retry_after");

  providerAssetExists = true;
  queue.get(item.providerPublicId).retryAfter = Date.now() - 1;
  const later = await retryPendingCloudinaryDeletions(db, client);
  assert.equal(later.completedCount, 1);
  assert.equal(providerAssetExists, false);
  assert.equal(queue.size, 0);
});

test("legacy uncertain upload records remain queued when the provider reports not found", async () => {
  const { db, queue } = cleanupFixture(["daspar-test/legacy-uncertain"]);
  const legacy = queue.get("daspar-test/legacy-uncertain");
  legacy.cleanupReason = "uncertain_upload";
  legacy.attempts = 3;
  let calls = 0;
  const result = await retryPendingCloudinaryDeletions(db, { uploader: { destroy: async () => { calls += 1; return { result: "not found" }; } } });
  assert.equal(result.deferredCount, 1);
  assert.equal(result.completedCount, 0);
  assert.equal(result.pendingCount, 1);
  assert.equal(queue.get(legacy.providerPublicId).attempts, 4);
  assert.equal(calls, 1);
});

test("failed provider deletion stays queued and a later retry clears it", async () => {
  const { db, queue } = cleanupFixture(["daspar-test/retry"]);
  let fail = true;
  const client = { uploader: { destroy: async () => {
    if (fail) throw new Error("synthetic outage");
    return { result: "ok" };
  } } };
  const failed = await retryPendingCloudinaryDeletions(db, client);
  assert.equal(failed.failedCount, 1);
  assert.equal(queue.get("daspar-test/retry").attempts, 1);
  assert.equal(failed.pendingCount, 1);
  fail = false;
  queue.get("daspar-test/retry").retryAfter = Date.now() - 1;
  const retried = await retryPendingCloudinaryDeletions(db, client);
  assert.equal(retried.failedCount, 0);
  assert.equal(retried.pendingCount, 0);
});

test("cleanup does not delete a public ID still referenced by a product", async () => {
  const id = "daspar-test/shared";
  const { db, queue } = cleanupFixture([id], [id]);
  let destroyCalls = 0;
  const result = await retryPendingCloudinaryDeletions(db, { uploader: { destroy: async () => { destroyCalls += 1; return { result: "ok" }; } } });
  assert.equal(destroyCalls, 0);
  assert.equal(result.pendingCount, 0);
  assert.equal(queue.size, 0);
});

test("cleanup preserves queued state when the provider does not confirm deletion", async () => {
  const { db, queue } = cleanupFixture(["daspar-test/unconfirmed"]);
  const result = await retryPendingCloudinaryDeletions(db, { uploader: { destroy: async () => ({ result: "pending" }) } });
  assert.equal(result.failedCount, 1);
  assert.equal(result.pendingCount, 1);
  assert.equal(queue.get("daspar-test/unconfirmed").attempts, 1);
});

test("cleanup does not delete an image with an active upload reservation", async () => {
  const id = "daspar-test/active-reservation";
  const { db } = cleanupFixture([], [], [id]);
  let destroyCalls = 0;
  const result = await retryPendingCloudinaryDeletions(db, { uploader: { destroy: async () => { destroyCalls += 1; return { result: "ok" }; } } }, { prioritize: [id] });
  assert.equal(destroyCalls, 0);
  assert.equal(result.skippedReserved, 1);
  assert.equal(result.attempted, 0);
});

test("cleanup refuses to reach the provider when PostgreSQL cannot verify candidates or locks", async () => {
  let destroyCalls = 0;
  const client = { uploader: { destroy: async () => { destroyCalls += 1; return { result: "ok" }; } } };
  await assert.rejects(retryPendingCloudinaryDeletions({ getCloudinaryCleanupCandidates: async () => { throw new Error("database offline"); } }, client));
  const db = {
    async getCloudinaryCleanupCandidates() { return [{ providerPublicId: "daspar-test/db-lock-failure" }]; },
    async countCloudinaryCleanupCandidates() { return 1; },
    async withCloudinaryPublicIdLock() { throw new Error("database offline"); },
    async countPendingCloudinaryImageDeletions() { return 1; },
    async countActiveCloudinaryImageUploadReservations() { return 0; },
  };
  const result = await retryPendingCloudinaryDeletions(db, client);
  assert.equal(result.failedCount, 1);
  assert.equal(destroyCalls, 0);
});

test("cleanup reports no attempt when no items are eligible", async () => {
  const result = await retryPendingCloudinaryDeletions({
    async getCloudinaryCleanupCandidates() { return []; },
    async countCloudinaryCleanupCandidates() { return 0; },
    async countPendingCloudinaryImageDeletions() { return 1; },
    async countActiveCloudinaryImageUploadReservations() { return 0; },
  }, { uploader: { destroy: async () => { throw new Error("must not be called"); } } });
  assert.equal(result.pendingCount, 1);
  assert.equal(result.eligibleCount, 0);
  assert.equal(result.attempted, 0);
});

test("cleanup retry backoff grows exponentially and is capped at six hours", () => {
  assert.equal(cloudinaryRetryDelayMs(0), 5 * 60 * 1000);
  assert.equal(cloudinaryRetryDelayMs(2), 20 * 60 * 1000);
  assert.equal(cloudinaryRetryDelayMs(20), 6 * 60 * 60 * 1000);
  assert.equal(cloudinaryRetryDelayMs(-4), 5 * 60 * 1000);
});

test("cleanup lifecycle coalesces runs and waits for active cleanup on shutdown", async () => {
  let finish;
  let calls = 0;
  const lifecycle = createCleanupLifecycle(() => { calls += 1; return new Promise((resolve) => { finish = resolve; }); });
  const first = lifecycle.run();
  const second = lifecycle.run();
  assert.equal(first, second);
  assert.equal(calls, 0, "task starts on the next microtask");
  await Promise.resolve();
  assert.equal(calls, 1);
  const stopped = lifecycle.stopAndWait(1000);
  finish();
  assert.equal(await stopped, true);
  await first;
  assert.deepEqual(await lifecycle.run(), { skipped: true });
});

test("cleanup lifecycle timeout is bounded and does not reject the active task", async () => {
  const lifecycle = createCleanupLifecycle(() => new Promise(() => {}));
  lifecycle.run().catch(() => {});
  await Promise.resolve();
  assert.equal(await lifecycle.stopAndWait(5), false);
});
