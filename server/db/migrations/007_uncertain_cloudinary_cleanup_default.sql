LOCK TABLE pending_cloudinary_image_deletions IN ACCESS EXCLUSIVE MODE;

ALTER TABLE pending_cloudinary_image_deletions
  ALTER COLUMN cleanup_reason SET DEFAULT 'uncertain_upload';

UPDATE pending_cloudinary_image_deletions
SET cleanup_reason = 'uncertain_upload',
    uncertain_since = COALESCE(uncertain_since, queued_at)
WHERE cleanup_reason = 'deletion';
