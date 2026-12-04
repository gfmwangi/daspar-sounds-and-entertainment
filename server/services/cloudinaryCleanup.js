export function cloudinaryRetryDelayMs(attempts) {
  const safeAttempts = Math.max(0, Number.parseInt(attempts, 10) || 0);
  return Math.min(6 * 60 * 60 * 1000, 5 * 60 * 1000 * (2 ** Math.min(safeAttempts, 7)));
}

export async function retryPendingCloudinaryDeletions(db, client, { prioritize = [], limit = 500, bypassBackoff = false } = {}) {
  const candidates = await db.getCloudinaryCleanupCandidates(limit, { bypassBackoff });
  const eligibleCount = await db.countCloudinaryCleanupCandidates({ bypassBackoff });
  const publicIds = [...new Set([...prioritize, ...candidates.map((item) => item.providerPublicId)])];
  let attempted = 0;
  let completedCount = 0;
  let failedCount = 0;
  let deferredCount = 0;
  let skippedReferenced = 0;
  let skippedReserved = 0;
  const results = await Promise.allSettled(publicIds.map(async (publicId) => db.withCloudinaryPublicIdLock(publicId, async (connection) => {
    let attempts = 0;
    try {
      const state = await connection.query(`SELECT cleanup_reason AS "cleanupReason", attempts
        FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1 FOR UPDATE`, [publicId]);
      if (!state.rowCount) return "missing";
      attempts = state.rows[0].attempts;
      await connection.query("UPDATE pending_cloudinary_image_deletions SET cleanup_started_at=NOW() WHERE provider_public_id=$1", [publicId]);
      attempted += 1;
      const result = await client.uploader.destroy(publicId, { resource_type: "image", invalidate: true });
      if (!["ok", "not found"].includes(result?.result)) throw new Error("Provider did not confirm image deletion.");
      if (result.result === "not found" && state.rows[0].cleanupReason === "uncertain_upload") {
        await connection.query(`UPDATE pending_cloudinary_image_deletions
          SET attempts=attempts+1,last_attempt_at=NOW(),cleanup_started_at=NULL,
              retry_after=NOW()+($2::bigint * INTERVAL '1 millisecond')
          WHERE provider_public_id=$1`, [publicId, cloudinaryRetryDelayMs(state.rows[0].attempts)]);
        return "deferred";
      }
      await connection.query("DELETE FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [publicId]);
      return "completed";
    } catch {
      await connection.query(`UPDATE pending_cloudinary_image_deletions
        SET attempts=attempts+1,last_attempt_at=NOW(),cleanup_started_at=NULL,
            retry_after=NOW()+($2::bigint * INTERVAL '1 millisecond')
        WHERE provider_public_id=$1`, [publicId, cloudinaryRetryDelayMs(attempts)]).catch(() => {});
      return "failed";
    }
  })));
  for (const result of results) {
    if (result.status === "rejected") failedCount += 1;
    else if (result.value === "completed") completedCount += 1;
    else if (result.value === "deferred") deferredCount += 1;
    else if (result.value === "failed") failedCount += 1;
    else if (result.value?.referenced) skippedReferenced += 1;
    else if (result.value?.reserved) skippedReserved += 1;
  }
  const [pendingCount, activeReservations] = await Promise.all([
    db.countPendingCloudinaryImageDeletions(),
    db.countActiveCloudinaryImageUploadReservations(),
  ]);
  return { pendingCount, activeReservations, eligibleCount, attempted, completedCount, failedCount, deferredCount, skippedReferenced, skippedReserved };
}
