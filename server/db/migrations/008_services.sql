CREATE TABLE IF NOT EXISTS services (
  id TEXT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  slug VARCHAR(160) NOT NULL UNIQUE,
  summary VARCHAR(500) NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL CHECK (sort_order > 0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS services_active_sort_order_idx
  ON services(active, sort_order, id);

INSERT INTO services(id, name, slug, summary, description, sort_order, active)
VALUES
  ('pa-systems', 'PA Systems', 'pa-systems', '', '', 1, TRUE),
  ('sound-engineering', 'Sound Engineering', 'sound-engineering', '', '', 2, TRUE),
  ('installation-maintenance', 'Installation and Maintenance', 'installation-maintenance', '', '', 3, TRUE),
  ('cctv-installation', 'CCTV Installation', 'cctv-installation', '', '', 4, TRUE),
  ('speaker-repair', 'Speaker Repair', 'speaker-repair', '', '', 5, TRUE),
  ('electrical-electronics-maintenance', 'Electrical and Electronics Maintenance', 'electrical-electronics-maintenance', '', '', 6, TRUE),
  ('electrical-engineering', 'Electrical Engineering', 'electrical-engineering', '', '', 7, TRUE)
ON CONFLICT(id) DO NOTHING;
