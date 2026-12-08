CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY,
  order_number VARCHAR(40) NOT NULL UNIQUE,
  customer_name VARCHAR(120) NOT NULL,
  customer_email VARCHAR(254),
  customer_phone VARCHAR(30) NOT NULL,
  source_inquiry_id UUID UNIQUE REFERENCES contact_inquiries(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','confirmed','preparing','ready','out_for_delivery','delivered','cancelled')),
  currency VARCHAR(3) NOT NULL DEFAULT 'KES'
    CHECK (currency ~ '^[A-Z]{3}$'),
  subtotal_amount NUMERIC(12,2) NOT NULL CHECK (subtotal_amount >= 0),
  additional_cost_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (additional_cost_amount >= 0),
  total_amount NUMERIC(12,2) NOT NULL CHECK (total_amount >= 0),
  delivery_location VARCHAR(255),
  delivery_address VARCHAR(500),
  delivery_notes TEXT NOT NULL DEFAULT '',
  CONSTRAINT orders_total_amount_check
    CHECK (total_amount = subtotal_amount + additional_cost_amount),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS orders_status_created_idx
  ON orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_created_idx
  ON orders(created_at DESC);
CREATE INDEX IF NOT EXISTS orders_customer_name_idx
  ON orders(customer_name);
CREATE INDEX IF NOT EXISTS orders_customer_email_idx
  ON orders(customer_email);

CREATE TABLE IF NOT EXISTS order_items (
  id UUID PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id_snapshot TEXT,
  product_name_snapshot VARCHAR(120) NOT NULL,
  category_name_snapshot VARCHAR(120) NOT NULL DEFAULT '',
  description_snapshot TEXT NOT NULL DEFAULT '',
  specifications_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(specifications_snapshot) = 'array'),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0),
  line_total NUMERIC(12,2) NOT NULL CHECK (line_total >= 0),
  CONSTRAINT order_items_line_total_check
    CHECK (line_total = quantity * unit_price),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS order_items_order_idx
  ON order_items(order_id, created_at);

CREATE TABLE IF NOT EXISTS order_status_history (
  id UUID PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL
    CHECK (to_status IN ('draft','confirmed','preparing','ready','out_for_delivery','delivered','cancelled')),
  changed_by_admin_id UUID NOT NULL REFERENCES admins(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL DEFAULT '',
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT order_status_history_from_status_check
    CHECK (from_status IS NULL OR from_status IN ('draft','confirmed','preparing','ready','out_for_delivery','delivered','cancelled'))
);

CREATE INDEX IF NOT EXISTS order_status_history_order_changed_idx
  ON order_status_history(order_id, changed_at ASC);

CREATE TABLE IF NOT EXISTS order_notes (
  id UUID PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  admin_id UUID NOT NULL REFERENCES admins(id) ON DELETE RESTRICT,
  note TEXT NOT NULL CHECK (length(note) BETWEEN 1 AND 10000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS order_notes_order_created_idx
  ON order_notes(order_id, created_at ASC);

CREATE OR REPLACE FUNCTION prevent_order_status_history_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Order status history is append-only';
END;
$$;

DROP TRIGGER IF EXISTS prevent_order_status_history_update ON order_status_history;
CREATE TRIGGER prevent_order_status_history_update
BEFORE UPDATE OR DELETE ON order_status_history
FOR EACH ROW EXECUTE FUNCTION prevent_order_status_history_mutation();

CREATE OR REPLACE FUNCTION prevent_order_note_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Order notes are append-only';
END;
$$;

DROP TRIGGER IF EXISTS prevent_order_notes_update ON order_notes;
CREATE TRIGGER prevent_order_notes_update
BEFORE UPDATE OR DELETE ON order_notes
FOR EACH ROW EXECUTE FUNCTION prevent_order_note_mutation();
