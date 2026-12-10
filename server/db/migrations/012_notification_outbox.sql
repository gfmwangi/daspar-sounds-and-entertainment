CREATE TABLE IF NOT EXISTS notification_outbox (
  id UUID PRIMARY KEY,
  dedupe_key TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL
    CHECK (event_type IN (
      'enquiry_received_admin',
      'enquiry_received_customer',
      'enquiry_status_changed',
      'order_created_admin',
      'order_created_customer',
      'order_status_changed'
    )),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'sent', 'failed')),
  recipient_email VARCHAR(254) NOT NULL,
  enquiry_id UUID REFERENCES contact_inquiries(id) ON DELETE CASCADE,
  order_id UUID REFERENCES orders(id) ON DELETE CASCADE,
  event_data JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(event_data) = 'object'),
  attempt_count SMALLINT NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 5),
  max_attempts SMALLINT NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 5),
  manual_retry_count SMALLINT NOT NULL DEFAULT 0 CHECK (manual_retry_count BETWEEN 0 AND 3),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  provider_message_id VARCHAR(200),
  last_error_code VARCHAR(64)
    CHECK (last_error_code IS NULL OR last_error_code ~ '^[a-z0-9_-]{1,64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT notification_outbox_resource_check CHECK (
    (event_type LIKE 'enquiry_%' AND enquiry_id IS NOT NULL AND order_id IS NULL)
    OR
    (event_type LIKE 'order_%' AND order_id IS NOT NULL AND enquiry_id IS NULL)
  ),
  CONSTRAINT notification_outbox_sent_check CHECK (
    (status = 'sent' AND sent_at IS NOT NULL)
    OR (status <> 'sent' AND sent_at IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS notification_outbox_pending_idx
  ON notification_outbox(status, next_attempt_at, created_at)
  WHERE status IN ('pending', 'processing');
CREATE INDEX IF NOT EXISTS notification_outbox_created_idx
  ON notification_outbox(created_at DESC, id);
CREATE INDEX IF NOT EXISTS notification_outbox_type_status_idx
  ON notification_outbox(event_type, status, created_at DESC);
CREATE INDEX IF NOT EXISTS notification_outbox_recipient_idx
  ON notification_outbox(recipient_email, created_at DESC);
