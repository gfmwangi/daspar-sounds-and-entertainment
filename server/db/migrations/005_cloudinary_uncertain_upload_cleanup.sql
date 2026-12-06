ALTER TABLE pending_cloudinary_image_deletions
  ADD COLUMN IF NOT EXISTS cleanup_reason TEXT NOT NULL DEFAULT 'deletion',
  ADD COLUMN IF NOT EXISTS uncertain_since TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'pending_cloudinary_image_deletions_cleanup_reason_check'
      AND conrelid = 'pending_cloudinary_image_deletions'::regclass
  ) THEN
    ALTER TABLE pending_cloudinary_image_deletions
      ADD CONSTRAINT pending_cloudinary_image_deletions_cleanup_reason_check
      CHECK (cleanup_reason IN ('deletion', 'uncertain_upload'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS pending_cloudinary_uncertain_age_idx
  ON pending_cloudinary_image_deletions(uncertain_since)
  WHERE cleanup_reason = 'uncertain_upload';
