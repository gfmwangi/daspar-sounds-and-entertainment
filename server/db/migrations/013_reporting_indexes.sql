CREATE INDEX IF NOT EXISTS products_created_at_idx
  ON products(created_at DESC);

CREATE INDEX IF NOT EXISTS order_status_history_changed_idx
  ON order_status_history(changed_at DESC, id);

CREATE INDEX IF NOT EXISTS enquiry_status_history_changed_idx
  ON enquiry_status_history(changed_at DESC, id);

CREATE INDEX IF NOT EXISTS notification_outbox_failed_updated_idx
  ON notification_outbox(updated_at DESC, id)
  WHERE status='failed';
