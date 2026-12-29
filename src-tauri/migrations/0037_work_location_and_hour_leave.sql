-- Where a person works, and leave for part of a day (ADR 0021).

-- Leave for some hours of one day. Not in person_time_off: each row there is a
-- whole day off for the overview and the reports.
CREATE TABLE person_hour_leave (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('vacation', 'sick', 'other')),
    date TEXT NOT NULL,
    -- HH:MM, workspace timezone.
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK (end_time > start_time)
);
CREATE INDEX idx_person_hour_leave_person ON person_hour_leave(person_id, date);
CREATE INDEX idx_person_hour_leave_workspace ON person_hour_leave(workspace_id, date);

-- The usual week. No row: the location is not recorded.
CREATE TABLE person_location_plans (
    id TEXT PRIMARY KEY NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    -- JSON array of weekdays worked remotely, Sunday = 0; the others are on site.
    remote_days TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- Dates that differ from the usual week. Both ends are included.
CREATE TABLE person_work_locations (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    location TEXT NOT NULL CHECK (location IN ('on_site', 'remote')),
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK (end_date >= start_date)
);
CREATE INDEX idx_person_work_locations_person ON person_work_locations(person_id, start_date);
CREATE INDEX idx_person_work_locations_workspace ON person_work_locations(workspace_id, end_date);

CREATE TRIGGER trg_sync_person_hour_leave_ins AFTER INSERT ON person_hour_leave
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'person_hour_leave', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_person_hour_leave_upd AFTER UPDATE ON person_hour_leave
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'person_hour_leave', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_person_hour_leave_del AFTER DELETE ON person_hour_leave
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'person_hour_leave', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_person_location_plans_ins AFTER INSERT ON person_location_plans
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'person_location_plans', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_person_location_plans_upd AFTER UPDATE ON person_location_plans
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'person_location_plans', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_person_location_plans_del AFTER DELETE ON person_location_plans
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'person_location_plans', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_person_work_locations_ins AFTER INSERT ON person_work_locations
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'person_work_locations', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_person_work_locations_upd AFTER UPDATE ON person_work_locations
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'person_work_locations', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_person_work_locations_del AFTER DELETE ON person_work_locations
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'person_work_locations', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;
