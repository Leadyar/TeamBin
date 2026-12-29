-- The last failed sync of a calendar on this computer. Local: another device can
-- reach the same server, so this is not a column of the synced connection.
CREATE TABLE calendar_sync_errors (
    connection_id TEXT PRIMARY KEY NOT NULL REFERENCES calendar_connections(id) ON DELETE CASCADE,
    -- The error as the interface receives it, so it is shown in the current language.
    error_json TEXT NOT NULL,
    failed_at TEXT NOT NULL
);
