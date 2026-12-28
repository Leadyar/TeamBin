-- `blocked` holds a task that cannot go on, from any stage, until someone
-- unblocks it. SQLite cannot change a CHECK, so both tables that hold a task
-- status are rebuilt, as in 0034. Migrations run with foreign keys off, so the
-- rows that refer to these tables stay.

CREATE TABLE task_instances_new (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    template_id TEXT NOT NULL REFERENCES task_templates(id),
    checklist_instance_id TEXT REFERENCES checklist_instances(id) ON DELETE SET NULL,
    assignee_id TEXT REFERENCES people(id) ON DELETE SET NULL,
    assignee_ids TEXT NOT NULL DEFAULT '[]',
    original_due_at TEXT NOT NULL,
    due_at TEXT NOT NULL,
    deadline_at TEXT,
    start_at TEXT,
    completed_at TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    importance TEXT NOT NULL DEFAULT 'medium' CHECK (importance IN ('low', 'medium', 'high', 'critical')),
    outcome_visibility TEXT NOT NULL DEFAULT 'observable' CHECK (outcome_visibility IN ('observable', 'non_observable')),
    execution_status TEXT NOT NULL DEFAULT 'pending' CHECK (execution_status IN ('pending', 'in_progress', 'ready_for_qa', 'ready_for_deploy', 'blocked', 'completed', 'cancelled')),
    verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified', 'approved', 'rejected')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    labels_json TEXT NOT NULL DEFAULT '[]'
);
INSERT INTO task_instances_new (
    id, workspace_id, template_id, checklist_instance_id, assignee_id, assignee_ids,
    original_due_at, due_at, deadline_at, start_at, completed_at, sort_order,
    importance, outcome_visibility, execution_status, verification_status, created_at,
    updated_at, labels_json
)
SELECT
    id, workspace_id, template_id, checklist_instance_id, assignee_id, assignee_ids,
    original_due_at, due_at, deadline_at, start_at, completed_at, sort_order,
    importance, outcome_visibility, execution_status, verification_status, created_at,
    updated_at, labels_json
FROM task_instances;
DROP TABLE task_instances;
ALTER TABLE task_instances_new RENAME TO task_instances;

CREATE INDEX idx_task_instances_workspace_due ON task_instances(workspace_id, due_at);
CREATE INDEX idx_task_instances_workspace_importance_due ON task_instances(workspace_id, importance, due_at);
CREATE INDEX idx_task_instances_workspace_due_order ON task_instances(workspace_id, due_at, sort_order, created_at);
CREATE INDEX idx_task_instances_workspace_deadline ON task_instances(workspace_id, deadline_at);
CREATE INDEX idx_task_instances_workspace_start ON task_instances(workspace_id, start_at);
CREATE INDEX idx_task_instances_workspace_completed ON task_instances(workspace_id, completed_at);
CREATE INDEX idx_task_instances_workspace_status_due ON task_instances(workspace_id, execution_status, due_at);

CREATE TRIGGER trg_sync_task_instances_ins AFTER INSERT ON task_instances
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'task_instances', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;
CREATE TRIGGER trg_sync_task_instances_upd AFTER UPDATE ON task_instances
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'task_instances', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;
CREATE TRIGGER trg_sync_task_instances_del AFTER DELETE ON task_instances
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'task_instances', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TABLE jira_status_mappings_new (
    id TEXT PRIMARY KEY NOT NULL,
    connection_id TEXT NOT NULL REFERENCES jira_connections(id) ON DELETE CASCADE,
    jira_status_id TEXT NOT NULL,
    jira_status_name TEXT NOT NULL,
    execution_status TEXT NOT NULL CHECK (execution_status IN ('pending', 'in_progress', 'ready_for_qa', 'ready_for_deploy', 'blocked', 'completed', 'cancelled')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (connection_id, jira_status_id)
);
INSERT INTO jira_status_mappings_new (
    id, connection_id, jira_status_id, jira_status_name, execution_status, created_at,
    updated_at
)
SELECT
    id, connection_id, jira_status_id, jira_status_name, execution_status, created_at,
    updated_at
FROM jira_status_mappings;
DROP TABLE jira_status_mappings;
ALTER TABLE jira_status_mappings_new RENAME TO jira_status_mappings;

CREATE INDEX idx_jira_status_mappings_connection
    ON jira_status_mappings(connection_id, jira_status_name);

CREATE TRIGGER trg_sync_jira_status_mappings_ins AFTER INSERT ON jira_status_mappings
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'jira_status_mappings', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;
CREATE TRIGGER trg_sync_jira_status_mappings_upd AFTER UPDATE ON jira_status_mappings
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'jira_status_mappings', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;
CREATE TRIGGER trg_sync_jira_status_mappings_del AFTER DELETE ON jira_status_mappings
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'jira_status_mappings', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;
