-- When calendar sync moved a meeting to 'skipped' because the calendar cancelled it.
-- NULL when the user chose the status, so sync never undoes the user's own choice.
ALTER TABLE calendar_events ADD COLUMN cancelled_at TEXT;

-- 1 for a meeting that only came from an imported file. A synced calendar never
-- lists it, so its absence there does not mean that it was cancelled.
ALTER TABLE calendar_events ADD COLUMN is_imported INTEGER NOT NULL DEFAULT 0
    CHECK (is_imported IN (0, 1));
