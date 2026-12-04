CREATE TABLE IF NOT EXISTS cloudinary_image_upload_reservations (
  provider_public_id TEXT PRIMARY KEY,
  reservation_token UUID NOT NULL,
  product_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS cloudinary_image_upload_reservations_expiry_idx
  ON cloudinary_image_upload_reservations(expires_at);

ALTER TABLE pending_cloudinary_image_deletions
  ADD COLUMN IF NOT EXISTS retry_after TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cleanup_started_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS pending_cloudinary_image_deletions_retry_idx
  ON pending_cloudinary_image_deletions(retry_after);
