-- Legacy queue rows did not record whether they came from an ordinary deletion
-- or an upload whose provider operation might still complete. Keep them until
-- Cloudinary confirms deletion; some ordinary legacy deletions may consequently
-- be retried indefinitely when their assets never existed.
UPDATE pending_cloudinary_image_deletions
SET cleanup_reason = 'uncertain_upload',
    uncertain_since = COALESCE(uncertain_since, queued_at)
WHERE cleanup_reason = 'deletion';
