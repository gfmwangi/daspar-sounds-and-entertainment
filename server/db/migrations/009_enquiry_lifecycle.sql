ALTER TABLE contact_inquiries
  ADD COLUMN IF NOT EXISTS status TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;

UPDATE contact_inquiries
SET status='new'
WHERE status IS NULL;

UPDATE contact_inquiries
SET updated_at=COALESCE(updated_at, created_at)
WHERE updated_at IS NULL;

ALTER TABLE contact_inquiries
  ALTER COLUMN status SET DEFAULT 'new',
  ALTER COLUMN status SET NOT NULL,
  ALTER COLUMN updated_at SET DEFAULT NOW(),
  ALTER COLUMN updated_at SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname='contact_inquiries_status_check'
      AND conrelid='contact_inquiries'::regclass
  ) THEN
    ALTER TABLE contact_inquiries
      ADD CONSTRAINT contact_inquiries_status_check
      CHECK (status IN ('new', 'in_progress', 'resolved', 'closed'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS contact_inquiries_status_created_idx
  ON contact_inquiries(status, created_at DESC);

CREATE INDEX IF NOT EXISTS contact_inquiries_updated_idx
  ON contact_inquiries(updated_at DESC);

CREATE TABLE IF NOT EXISTS enquiry_status_history (
  id UUID PRIMARY KEY,
  enquiry_id UUID NOT NULL REFERENCES contact_inquiries(id) ON DELETE CASCADE,
  previous_status TEXT,
  new_status TEXT NOT NULL,
  changed_by_admin_id UUID NOT NULL REFERENCES admins(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL DEFAULT '',
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT enquiry_status_history_previous_status_check
    CHECK (previous_status IS NULL OR previous_status IN ('new', 'in_progress', 'resolved', 'closed')),
  CONSTRAINT enquiry_status_history_new_status_check
    CHECK (new_status IN ('new', 'in_progress', 'resolved', 'closed'))
);

CREATE INDEX IF NOT EXISTS enquiry_status_history_enquiry_changed_idx
  ON enquiry_status_history(enquiry_id, changed_at ASC);

CREATE TABLE IF NOT EXISTS enquiry_notes (
  id UUID PRIMARY KEY,
  enquiry_id UUID NOT NULL REFERENCES contact_inquiries(id) ON DELETE CASCADE,
  admin_id UUID NOT NULL REFERENCES admins(id) ON DELETE RESTRICT,
  note TEXT NOT NULL CHECK (length(note) BETWEEN 1 AND 10000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS enquiry_notes_enquiry_created_idx
  ON enquiry_notes(enquiry_id, created_at ASC);

CREATE OR REPLACE FUNCTION prevent_enquiry_status_history_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Enquiry status history is append-only';
END;
$$;

DROP TRIGGER IF EXISTS prevent_enquiry_status_history_update ON enquiry_status_history;
CREATE TRIGGER prevent_enquiry_status_history_update
BEFORE UPDATE OR DELETE ON enquiry_status_history
FOR EACH ROW EXECUTE FUNCTION prevent_enquiry_status_history_mutation();

CREATE OR REPLACE FUNCTION prevent_enquiry_note_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Enquiry notes are append-only';
END;
$$;

DROP TRIGGER IF EXISTS prevent_enquiry_notes_update ON enquiry_notes;
CREATE TRIGGER prevent_enquiry_notes_update
BEFORE UPDATE OR DELETE ON enquiry_notes
FOR EACH ROW EXECUTE FUNCTION prevent_enquiry_note_mutation();
