ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS tracking_token_hash CHAR(64),
  ADD COLUMN IF NOT EXISTS tracking_token_expires_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname='orders_tracking_token_pair_check'
      AND conrelid='orders'::regclass
  ) THEN
    ALTER TABLE orders
      ADD CONSTRAINT orders_tracking_token_pair_check
      CHECK ((tracking_token_hash IS NULL) = (tracking_token_expires_at IS NULL));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS orders_tracking_token_hash_unique_idx
  ON orders(tracking_token_hash)
  WHERE tracking_token_hash IS NOT NULL;
