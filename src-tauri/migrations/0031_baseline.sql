-- The complete schema of the first beta. It keeps the number of the last
-- development migration, so databases that reached 31 step by step match it.
-- See docs/decisions/0002-consolidated-baseline-migration.md.

CREATE TABLE workspaces (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#0d9488',
    timezone TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE teams (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#0d9488',
    created_at TEXT NOT NULL,
    UNIQUE (workspace_id, name)
);
CREATE INDEX idx_teams_workspace ON teams(workspace_id);

CREATE TABLE people (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
    display_name TEXT NOT NULL,
    first_name TEXT,
    last_name TEXT,
    role TEXT,
    avatar_url TEXT,
    email TEXT,
    created_at TEXT NOT NULL, phone TEXT, date_of_birth TEXT,
    UNIQUE (workspace_id, email)
);
CREATE INDEX idx_people_workspace ON people(workspace_id);

CREATE TABLE checklist_templates (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    recurrence_type TEXT NOT NULL CHECK (recurrence_type IN ('daily', 'weekly', 'monthly', 'custom', 'one_time')),
    recurrence_rule TEXT,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE task_templates (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    checklist_template_id TEXT REFERENCES checklist_templates(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    description TEXT,
    default_assignee_id TEXT REFERENCES people(id) ON DELETE SET NULL,
    default_assignee_ids TEXT NOT NULL DEFAULT '[]',
    recurrence_type TEXT NOT NULL DEFAULT 'one_time' CHECK (recurrence_type IN ('daily', 'weekly', 'monthly', 'custom', 'one_time')),
    recurrence_rule TEXT,
    importance TEXT NOT NULL DEFAULT 'medium' CHECK (importance IN ('low', 'medium', 'high', 'critical')),
    outcome_visibility TEXT NOT NULL DEFAULT 'observable' CHECK (outcome_visibility IN ('observable', 'non_observable')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE checklist_instances (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    template_id TEXT NOT NULL REFERENCES checklist_templates(id),
    period_start TEXT NOT NULL,
    period_end TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (template_id, period_start)
);

CREATE TABLE task_events (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    task_instance_id TEXT NOT NULL REFERENCES task_instances(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    from_execution_status TEXT,
    to_execution_status TEXT,
    from_verification_status TEXT,
    to_verification_status TEXT,
    from_due_at TEXT,
    to_due_at TEXT,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    occurred_at TEXT NOT NULL
);
CREATE INDEX idx_task_events_task_occurred ON task_events(task_instance_id, occurred_at);
CREATE INDEX idx_task_events_workspace_occurred ON task_events(workspace_id, occurred_at);
CREATE INDEX idx_task_events_workspace_type_occurred ON task_events(workspace_id, event_type, occurred_at);

CREATE TABLE postponement_events (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    task_instance_id TEXT NOT NULL REFERENCES task_instances(id) ON DELETE CASCADE,
    previous_due_at TEXT NOT NULL,
    new_due_at TEXT NOT NULL,
    reason TEXT,
    occurred_at TEXT NOT NULL
);
CREATE INDEX idx_postponement_events_task_occurred ON postponement_events(task_instance_id, occurred_at);
CREATE INDEX idx_postponement_events_workspace_occurred ON postponement_events(workspace_id, occurred_at);

CREATE TABLE observations (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    task_instance_id TEXT REFERENCES task_instances(id) ON DELETE SET NULL,
    author_person_id TEXT REFERENCES people(id) ON DELETE SET NULL,
    subject_person_id TEXT REFERENCES people(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    detail TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'general',
    entry_kind TEXT NOT NULL DEFAULT 'note' CHECK (entry_kind IN ('note', 'problem', 'recognition')),
    importance TEXT NOT NULL DEFAULT 'medium' CHECK (importance IN ('low', 'medium', 'high', 'critical')),
    resolution_notes TEXT,
    resolved_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_observations_workspace_created ON observations(workspace_id, created_at);
CREATE INDEX idx_observations_task_created ON observations(task_instance_id, created_at);
CREATE INDEX idx_observations_subject_created ON observations(workspace_id, subject_person_id, created_at);
CREATE INDEX idx_observations_workspace_kind_resolved ON observations(workspace_id, entry_kind, resolved_at);

CREATE TABLE reviews (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    task_instance_id TEXT NOT NULL REFERENCES task_instances(id) ON DELETE CASCADE,
    reviewer_person_id TEXT REFERENCES people(id) ON DELETE SET NULL,
    outcome TEXT NOT NULL CHECK (outcome IN ('approved', 'needs_follow_up', 'rejected')),
    notes TEXT NOT NULL,
    quality_score INTEGER CHECK (quality_score IS NULL OR (quality_score BETWEEN 1 AND 5)),
    issue_flag INTEGER NOT NULL DEFAULT 0 CHECK (issue_flag IN (0, 1)),
    created_at TEXT NOT NULL,
    resolved_at TEXT, resolution_notes TEXT);
CREATE INDEX idx_reviews_task_created ON reviews(task_instance_id, created_at);
CREATE INDEX idx_reviews_workspace_created ON reviews(workspace_id, created_at);

CREATE TABLE evidence (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    task_instance_id TEXT REFERENCES task_instances(id) ON DELETE SET NULL,
    observation_id TEXT REFERENCES observations(id) ON DELETE SET NULL,
    evidence_kind TEXT NOT NULL DEFAULT 'file' CHECK (evidence_kind IN ('file', 'link', 'text')),
    title TEXT,
    url TEXT,
    text_content TEXT,
    sha256 TEXT,
    relative_path TEXT,
    original_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
    created_at TEXT NOT NULL,
    CHECK (task_instance_id IS NOT NULL OR observation_id IS NOT NULL),
    CHECK (
        (evidence_kind = 'file' AND sha256 IS NOT NULL AND relative_path IS NOT NULL) OR
        (evidence_kind = 'link' AND url IS NOT NULL) OR
        (evidence_kind = 'text' AND text_content IS NOT NULL)
    )
);
CREATE UNIQUE INDEX idx_evidence_workspace_sha256 ON evidence(workspace_id, sha256) WHERE sha256 IS NOT NULL;
CREATE INDEX idx_evidence_workspace_created ON evidence(workspace_id, created_at);
CREATE INDEX idx_evidence_observation ON evidence(observation_id);
CREATE INDEX idx_evidence_task ON evidence(task_instance_id);

CREATE TABLE jira_connections (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    base_url TEXT NOT NULL,
    credential_ref TEXT NOT NULL UNIQUE,
    auth_type TEXT NOT NULL DEFAULT 'pat',
    api_version TEXT NOT NULL DEFAULT '2',
    selected_project_key TEXT,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, default_issue_type TEXT DEFAULT 'Task', default_labels TEXT DEFAULT '', default_target_status TEXT DEFAULT 'ready to develop',
    UNIQUE (workspace_id, name),
    UNIQUE (workspace_id, base_url)
);
CREATE INDEX idx_jira_connections_workspace ON jira_connections(workspace_id);

CREATE TABLE jira_projects (
    id TEXT PRIMARY KEY NOT NULL,
    connection_id TEXT NOT NULL REFERENCES jira_connections(id) ON DELETE CASCADE,
    jira_project_id TEXT NOT NULL,
    project_key TEXT NOT NULL,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (connection_id, jira_project_id),
    UNIQUE (connection_id, project_key)
);
CREATE INDEX idx_jira_projects_connection ON jira_projects(connection_id);

CREATE TABLE jira_users (
    id TEXT PRIMARY KEY NOT NULL,
    connection_id TEXT NOT NULL REFERENCES jira_connections(id) ON DELETE CASCADE,
    jira_account_id TEXT,
    jira_username TEXT,
    display_name TEXT NOT NULL,
    email TEXT,
    person_id TEXT REFERENCES people(id) ON DELETE SET NULL,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, avatar_url TEXT,
    UNIQUE (connection_id, jira_account_id),
    UNIQUE (connection_id, jira_username)
);
CREATE INDEX idx_jira_users_connection ON jira_users(connection_id);
CREATE INDEX idx_jira_users_active ON jira_users(connection_id, active);

CREATE TABLE jira_issues (
    id TEXT PRIMARY KEY NOT NULL,
    connection_id TEXT NOT NULL REFERENCES jira_connections(id) ON DELETE CASCADE,
    jira_issue_id TEXT NOT NULL,
    issue_key TEXT NOT NULL,
    project_key TEXT,
    summary TEXT NOT NULL,
    status TEXT,
    issue_type TEXT,
    assignee_jira_user_id TEXT REFERENCES jira_users(id) ON DELETE SET NULL,
    parent_issue_key TEXT,
    labels_json TEXT NOT NULL DEFAULT '[]',
    jira_updated_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, description TEXT, priority TEXT,
    UNIQUE (connection_id, jira_issue_id),
    UNIQUE (connection_id, issue_key)
);
CREATE INDEX idx_jira_issues_connection_updated ON jira_issues(connection_id, jira_updated_at);

CREATE TABLE jira_issue_links (
    id TEXT PRIMARY KEY NOT NULL,
    connection_id TEXT NOT NULL REFERENCES jira_connections(id) ON DELETE CASCADE,
    jira_issue_id TEXT NOT NULL REFERENCES jira_issues(id) ON DELETE CASCADE,
    link_type TEXT NOT NULL,
    linked_issue_key TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (connection_id, jira_issue_id, link_type, linked_issue_key)
);

CREATE TABLE jira_sync_runs (
    id TEXT PRIMARY KEY NOT NULL,
    connection_id TEXT NOT NULL REFERENCES jira_connections(id) ON DELETE CASCADE,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    status TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed')),
    cursor TEXT,
    imported_count INTEGER NOT NULL DEFAULT 0,
    updated_count INTEGER NOT NULL DEFAULT 0,
    error_summary TEXT
);
CREATE INDEX idx_jira_sync_runs_connection_started ON jira_sync_runs(connection_id, started_at);

CREATE TABLE task_jira_links (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    task_instance_id TEXT NOT NULL REFERENCES task_instances(id) ON DELETE CASCADE,
    jira_issue_id TEXT NOT NULL REFERENCES jira_issues(id) ON DELETE CASCADE,
    note TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (task_instance_id, jira_issue_id)
);
CREATE INDEX idx_task_jira_links_workspace_task ON task_jira_links(workspace_id, task_instance_id);
CREATE INDEX idx_task_jira_links_jira_issue ON task_jira_links(jira_issue_id);

CREATE TABLE kpi_definitions (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    metric_type TEXT NOT NULL CHECK (metric_type IN ('completed_task_count', 'completion_rate', 'verified_task_count', 'observation_count')),
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (workspace_id, key)
);
CREATE INDEX idx_kpi_definitions_workspace ON kpi_definitions(workspace_id);

CREATE TABLE kpi_snapshots (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    kpi_definition_id TEXT NOT NULL REFERENCES kpi_definitions(id) ON DELETE CASCADE,
    period_start TEXT NOT NULL,
    period_end TEXT NOT NULL,
    value_json TEXT NOT NULL,
    calculation_json TEXT NOT NULL,
    input_watermark TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (kpi_definition_id, period_start, period_end)
);
CREATE INDEX idx_kpi_snapshots_workspace_period ON kpi_snapshots(workspace_id, period_start, period_end);

CREATE TABLE report_snapshots (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    period_start TEXT NOT NULL,
    period_end TEXT NOT NULL,
    snapshot_json TEXT NOT NULL,
    input_watermark TEXT NOT NULL,
    finalized_at TEXT NOT NULL, report_kind TEXT NOT NULL DEFAULT 'weekly'
    CHECK (report_kind IN ('weekly', 'personal')), schema_version INTEGER NOT NULL DEFAULT 1, locale TEXT NOT NULL DEFAULT 'en', team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
    UNIQUE (workspace_id, name, period_start, period_end)
);
CREATE INDEX idx_report_snapshots_workspace_finalized ON report_snapshots(workspace_id, finalized_at);
CREATE INDEX idx_report_snapshots_workspace_kind
    ON report_snapshots(workspace_id, report_kind, finalized_at);

CREATE TABLE backup_records (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT,
    backup_path TEXT NOT NULL,
    database_sha256 TEXT NOT NULL,
    attachment_count INTEGER NOT NULL DEFAULT 0,
    protection_mode TEXT NOT NULL DEFAULT 'plain',
    encrypted INTEGER NOT NULL DEFAULT 0 CHECK (encrypted IN (0, 1)),
    manifest_sha256 TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE SET NULL
);
CREATE INDEX idx_backup_records_created ON backup_records(created_at);

CREATE TABLE calendar_events (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    connection_id TEXT NOT NULL REFERENCES calendar_connections(id) ON DELETE CASCADE,
    external_uid TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    location TEXT,
    meeting_url TEXT,
    starts_at TEXT NOT NULL,
    ends_at TEXT NOT NULL,
    all_day INTEGER NOT NULL DEFAULT 0 CHECK (all_day IN (0, 1)),
    organizer TEXT,
    control_status TEXT NOT NULL DEFAULT 'planned'
        CHECK (control_status IN ('planned', 'attending', 'prepared', 'done', 'skipped')),
    linked_task_id TEXT REFERENCES task_instances(id) ON DELETE SET NULL,
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, is_recurring INTEGER NOT NULL DEFAULT 0, attendees TEXT,
    UNIQUE (connection_id, external_uid)
);
CREATE INDEX idx_calendar_events_workspace_starts ON calendar_events(workspace_id, starts_at);
CREATE INDEX idx_calendar_events_connection_starts ON calendar_events(connection_id, starts_at);

CREATE TABLE jira_connection_status_settings (
    connection_id TEXT PRIMARY KEY NOT NULL REFERENCES jira_connections(id) ON DELETE CASCADE,
    board_id TEXT,
    board_name TEXT,
    updated_at TEXT NOT NULL
);

CREATE TABLE task_instances (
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
    execution_status TEXT NOT NULL DEFAULT 'pending' CHECK (execution_status IN ('pending', 'in_progress', 'ready_for_deploy', 'completed', 'cancelled')),
    verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified', 'approved', 'rejected')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    labels_json TEXT NOT NULL DEFAULT '[]');
CREATE INDEX idx_task_instances_workspace_due ON task_instances(workspace_id, due_at);
CREATE INDEX idx_task_instances_workspace_importance_due ON task_instances(workspace_id, importance, due_at);
CREATE INDEX idx_task_instances_workspace_due_order ON task_instances(workspace_id, due_at, sort_order, created_at);
CREATE INDEX idx_task_instances_workspace_deadline ON task_instances(workspace_id, deadline_at);
CREATE INDEX idx_task_instances_workspace_start ON task_instances(workspace_id, start_at);
CREATE INDEX idx_task_instances_workspace_completed ON task_instances(workspace_id, completed_at);
CREATE INDEX idx_task_instances_workspace_status_due ON task_instances(workspace_id, execution_status, due_at);

CREATE TABLE jira_status_mappings (
    id TEXT PRIMARY KEY NOT NULL,
    connection_id TEXT NOT NULL REFERENCES jira_connections(id) ON DELETE CASCADE,
    jira_status_id TEXT NOT NULL,
    jira_status_name TEXT NOT NULL,
    execution_status TEXT NOT NULL CHECK (execution_status IN ('pending', 'in_progress', 'ready_for_deploy', 'completed', 'cancelled')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (connection_id, jira_status_id)
);
CREATE INDEX idx_jira_status_mappings_connection
    ON jira_status_mappings(connection_id, jira_status_name);

CREATE TABLE follow_up_actions (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    task_instance_id TEXT REFERENCES task_instances(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    owner_type TEXT NOT NULL DEFAULT 'self' CHECK (owner_type IN ('self', 'person')),
    assignee_person_id TEXT REFERENCES people(id) ON DELETE SET NULL,
    due_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'in_progress', 'completed', 'cancelled')),
    priority TEXT NOT NULL DEFAULT 'medium'
        CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
    resolution_notes TEXT,
    resulting_task_instance_id TEXT REFERENCES task_instances(id) ON DELETE SET NULL,
    completed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, meeting_note_id TEXT REFERENCES meeting_notes(id) ON DELETE SET NULL,
    CHECK (
        (owner_type = 'self' AND assignee_person_id IS NULL) OR
        owner_type = 'person'
    )
);
CREATE INDEX idx_follow_up_actions_workspace_due
    ON follow_up_actions(workspace_id, due_at, status);
CREATE INDEX idx_follow_up_actions_task_created
    ON follow_up_actions(task_instance_id, created_at);
CREATE INDEX idx_follow_up_actions_assignee_due
    ON follow_up_actions(workspace_id, assignee_person_id, due_at, status);
CREATE INDEX idx_follow_up_actions_resulting_task
    ON follow_up_actions(resulting_task_instance_id);
CREATE INDEX idx_follow_up_actions_meeting_note ON follow_up_actions(meeting_note_id);

CREATE TABLE follow_up_updates (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    follow_up_action_id TEXT NOT NULL REFERENCES follow_up_actions(id) ON DELETE CASCADE,
    author_person_id TEXT REFERENCES people(id) ON DELETE SET NULL,
    notes TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX idx_follow_up_updates_action ON follow_up_updates(follow_up_action_id, created_at);
CREATE INDEX idx_follow_up_updates_workspace ON follow_up_updates(workspace_id, created_at);

CREATE TABLE task_labels (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#2563eb',
    created_at TEXT NOT NULL,
    UNIQUE(workspace_id, name)
);
CREATE INDEX idx_task_labels_workspace ON task_labels(workspace_id, name);

CREATE TABLE sync_device_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    device_id TEXT NOT NULL,
    device_name TEXT NOT NULL,
    platform TEXT NOT NULL,
    relay_url TEXT,
    relay_token TEXT,
    created_at TEXT NOT NULL,
    p2p_secret_key_hex TEXT, p2p_mode TEXT NOT NULL DEFAULT 'direct_with_relay_fallback'
    CHECK (p2p_mode IN ('direct_with_relay_fallback', 'direct_only', 'disabled')));

CREATE TABLE sync_peers (
    peer_device_id TEXT PRIMARY KEY NOT NULL,
    peer_name TEXT NOT NULL,
    platform TEXT NOT NULL,
    shared_secret_hex TEXT NOT NULL,
    last_lan_url TEXT,
    last_pulled_seq INTEGER NOT NULL DEFAULT 0,
    last_pushed_seq INTEGER NOT NULL DEFAULT 0,
    last_synced_at TEXT,
    revoked INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1)),
    created_at TEXT NOT NULL,
    p2p_endpoint_id TEXT, last_p2p_path TEXT);

CREATE TABLE sync_changelog (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT NOT NULL UNIQUE,
    origin_device_id TEXT NOT NULL,
    table_name TEXT NOT NULL,
    row_id TEXT NOT NULL,
    operation TEXT NOT NULL CHECK (operation IN ('upsert', 'delete')),
    hlc_utc TEXT NOT NULL,
    synced_remote INTEGER NOT NULL DEFAULT 0 CHECK (synced_remote IN (0, 1)),
    created_at TEXT NOT NULL
);
CREATE INDEX idx_sync_changelog_unsynced_remote ON sync_changelog(synced_remote, seq);
CREATE INDEX idx_sync_changelog_table_row ON sync_changelog(table_name, row_id);

CREATE TABLE sync_row_versions (
    table_name TEXT NOT NULL,
    row_id TEXT NOT NULL,
    last_hlc_utc TEXT NOT NULL,
    last_device_id TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
    PRIMARY KEY (table_name, row_id)
);

CREATE TABLE sync_internal_flags (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    suppress_triggers INTEGER NOT NULL DEFAULT 0 CHECK (suppress_triggers IN (0, 1))
);

CREATE TABLE sync_attachments_state (
    evidence_id TEXT PRIMARY KEY NOT NULL,
    file_name TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    file_size INTEGER NOT NULL,
    uploaded_remote INTEGER NOT NULL DEFAULT 0 CHECK (uploaded_remote IN (0, 1)),
    synced_at TEXT
);

CREATE TABLE sync_pending_pairings (
    shared_secret_hex TEXT PRIMARY KEY NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE notifications (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    group_key TEXT NOT NULL CHECK (group_key IN ('calendar_meeting', 'jira_status')),
    source_type TEXT NOT NULL CHECK (source_type IN ('calendar_event', 'task_instance', 'custom')),
    source_id TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    payload_json TEXT NOT NULL DEFAULT '{}',
    alert_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'notified', 'cancelled')),
    is_read INTEGER NOT NULL DEFAULT 0 CHECK (is_read IN (0, 1)),
    read_at TEXT,
    notified_at TEXT,
    cancelled_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX idx_notifications_workspace_alert ON notifications(workspace_id, alert_at DESC);
CREATE INDEX idx_notifications_status_alert ON notifications(status, alert_at);
CREATE INDEX idx_notifications_source ON notifications(workspace_id, source_type, source_id);

CREATE TABLE notification_group_preferences (
    id TEXT PRIMARY KEY NOT NULL,
    platform TEXT NOT NULL CHECK (platform IN ('desktop', 'android')),
    group_key TEXT NOT NULL CHECK (group_key IN ('calendar_meeting', 'jira_status')),
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    lead_minutes INTEGER NOT NULL DEFAULT 10,
    delay_seconds INTEGER NOT NULL DEFAULT 0,
    os_notification_mode TEXT NOT NULL DEFAULT 'always'
        CHECK (os_notification_mode IN ('always', 'when_unfocused', 'never')),
    android_importance TEXT NOT NULL DEFAULT 'high'
        CHECK (android_importance IN ('high', 'default', 'low')),
    updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_notification_group_prefs_platform_group
    ON notification_group_preferences(platform, group_key);

CREATE TABLE notification_device_deliveries (
    notification_id TEXT PRIMARY KEY NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
    delivered_at TEXT NOT NULL,
    suppressed INTEGER NOT NULL DEFAULT 0 CHECK (suppressed IN (0, 1)),
    dismissed_at TEXT
);

CREATE TABLE analytics_settings (
    id TEXT PRIMARY KEY NOT NULL CHECK (id = workspace_id),
    workspace_id TEXT NOT NULL UNIQUE REFERENCES workspaces(id) ON DELETE CASCADE,
    working_hours_enabled INTEGER NOT NULL DEFAULT 1 CHECK (working_hours_enabled IN (0, 1)),
    working_start_hour TEXT NOT NULL DEFAULT '09:00',
    working_end_hour TEXT NOT NULL DEFAULT '18:00',
    -- JSON array of weekdays, Sunday = 0.
    working_days TEXT NOT NULL DEFAULT '[6,0,1,2,3]',
    -- JSON PersonalReportThresholds; NULL means the defaults.
    personal_thresholds_json TEXT,
    updated_at TEXT NOT NULL
);

CREATE TABLE calendar_connections (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    provider TEXT NOT NULL CHECK (provider IN ('ics', 'google', 'outlook', 'caldav', 'exchange', 'imap', 'activesync')),
    calendar_url TEXT NOT NULL,
    credential_ref TEXT UNIQUE,
    color TEXT NOT NULL DEFAULT '#0d9488',
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    last_synced_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (workspace_id, name)
);
CREATE INDEX idx_calendar_connections_workspace ON calendar_connections(workspace_id);

CREATE TABLE document_settings (
    workspace_id TEXT PRIMARY KEY NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    -- Absolute path of the library folder files are copied into.
    library_path TEXT,
    updated_at TEXT NOT NULL
);

CREATE TABLE document_categories (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    -- Stable code; built-in categories are translated by slug in the UI.
    slug TEXT NOT NULL,
    -- Custom display name; NULL shows the built-in translation.
    name TEXT,
    -- Folder name inside the library, for example '01-Architecture-and-Decisions'.
    folder_name TEXT NOT NULL,
    -- Comma-separated words the rule categorizer looks for.
    keywords TEXT NOT NULL DEFAULT '',
    -- Comma-separated file extensions that belong here.
    extensions TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    -- The category that receives anything the categorizer cannot place.
    is_fallback INTEGER NOT NULL DEFAULT 0 CHECK (is_fallback IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (workspace_id, slug),
    UNIQUE (workspace_id, folder_name COLLATE NOCASE)
);

CREATE TABLE document_sources (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    -- Absolute path of a folder that is only ever read.
    path TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    last_scanned_at TEXT,
    -- JSON summary of the last scan (counts only).
    last_scan_summary TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL, target_folder_id TEXT REFERENCES document_folders(id) ON DELETE SET NULL,
    UNIQUE (workspace_id, path)
);

CREATE TABLE document_items (
    -- Integer key doubles as the full-text rowid, so it stays stable across VACUUM.
    doc_no INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('file', 'link', 'note', 'decision')),
    title TEXT NOT NULL,
    category_id TEXT REFERENCES document_categories(id) ON DELETE SET NULL,
    category_source TEXT NOT NULL DEFAULT 'rule' CHECK (category_source IN ('rule', 'manual', 'ai')),
    needs_review INTEGER NOT NULL DEFAULT 0 CHECK (needs_review IN (0, 1)),
    -- Folder path below the category folder ('' for the category root).
    subfolder TEXT NOT NULL DEFAULT '',
    -- Path of the managed copy, relative to the library folder.
    library_path TEXT,
    file_name TEXT,
    extension TEXT,
    mime_type TEXT,
    size_bytes INTEGER,
    content_sha256 TEXT,
    extraction_status TEXT NOT NULL DEFAULT 'none'
        CHECK (extraction_status IN ('none', 'extracted', 'empty', 'unsupported', 'failed')),
    url TEXT,
    body TEXT NOT NULL DEFAULT '',
    decision_number INTEGER,
    decision_status TEXT CHECK (decision_status IS NULL OR decision_status IN
        ('proposed', 'accepted', 'rejected', 'superseded', 'deprecated')),
    decision_context TEXT NOT NULL DEFAULT '',
    decision_consequences TEXT NOT NULL DEFAULT '',
    decided_on TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL, folder_id TEXT REFERENCES document_folders(id) ON DELETE SET NULL, ref_no INTEGER, archive_source TEXT, archive_id TEXT, library_modified_at TEXT,
    UNIQUE (workspace_id, decision_number)
);
CREATE INDEX idx_document_items_workspace_updated ON document_items(workspace_id, updated_at);
CREATE INDEX idx_document_items_workspace_sha ON document_items(workspace_id, content_sha256);
CREATE INDEX idx_document_items_category ON document_items(category_id);
CREATE INDEX idx_document_items_folder ON document_items(folder_id);
CREATE UNIQUE INDEX idx_document_items_ref ON document_items(workspace_id, ref_no);
CREATE INDEX idx_document_items_archive ON document_items(workspace_id, archive_source, archive_id)
    WHERE archive_id IS NOT NULL;

CREATE TABLE document_origins (
    source_id TEXT NOT NULL REFERENCES document_sources(id) ON DELETE CASCADE,
    relative_path TEXT NOT NULL,
    item_id TEXT REFERENCES document_items(id) ON DELETE SET NULL,
    size_bytes INTEGER NOT NULL,
    modified_at TEXT NOT NULL,
    PRIMARY KEY (source_id, relative_path)
);
CREATE INDEX idx_document_origins_item ON document_origins(item_id);

CREATE TABLE document_item_tags (
    item_id TEXT NOT NULL REFERENCES document_items(id) ON DELETE CASCADE,
    tag TEXT NOT NULL,
    PRIMARY KEY (item_id, tag)
);
CREATE INDEX idx_document_item_tags_tag ON document_item_tags(tag);

CREATE VIRTUAL TABLE document_fts USING fts5(
    title,
    body,
    content,
    tags,
    tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TABLE document_agent_settings (
    workspace_id TEXT PRIMARY KEY NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    -- Only 'claude-code' (the user's installed Claude Code CLI) for now.
    provider TEXT NOT NULL DEFAULT 'claude-code' CHECK (provider IN ('claude-code')),
    -- Absolute path of the agent binary; NULL means "find it".
    cli_path TEXT,
    -- A model alias ('opus', 'sonnet', 'haiku', 'fable') or a full model name.
    model TEXT NOT NULL DEFAULT 'opus',
    effort TEXT NOT NULL DEFAULT 'low'
        CHECK (effort IN ('low', 'medium', 'high', 'xhigh', 'max')),
    -- Spending cap for one agent call (one batch of documents), in US dollars.
    max_budget_usd REAL NOT NULL DEFAULT 0.5 CHECK (max_budget_usd > 0),
    batch_size INTEGER NOT NULL DEFAULT 30 CHECK (batch_size BETWEEN 1 AND 100),
    -- When the user agreed that titles, paths and excerpts are sent to the agent.
    consented_at TEXT,
    updated_at TEXT NOT NULL,
    people_consented_at TEXT);

CREATE TABLE tls_trusted_certificates (
    id TEXT PRIMARY KEY NOT NULL,
    host TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    reason TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (host, sha256)
);

CREATE TABLE meeting_notes (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'meeting' CHECK (kind IN ('one_on_one', 'meeting')),
    person_id TEXT REFERENCES people(id) ON DELETE SET NULL,
    calendar_event_id TEXT REFERENCES calendar_events(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    held_at TEXT NOT NULL,
    agenda TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_meeting_notes_workspace_held ON meeting_notes(workspace_id, held_at);
CREATE INDEX idx_meeting_notes_person_held ON meeting_notes(person_id, held_at);
CREATE INDEX idx_meeting_notes_event ON meeting_notes(calendar_event_id);

CREATE TABLE one_on_one_cadences (
    id TEXT PRIMARY KEY NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    cadence_days INTEGER NOT NULL CHECK (cadence_days BETWEEN 1 AND 365),
    updated_at TEXT NOT NULL
);

CREATE TABLE person_time_off (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('vacation', 'sick', 'other')),
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK (end_date >= start_date)
);
CREATE INDEX idx_person_time_off_person ON person_time_off(person_id, start_date);
CREATE INDEX idx_person_time_off_workspace ON person_time_off(workspace_id, end_date);

CREATE TABLE workspace_holidays (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX idx_workspace_holidays_date ON workspace_holidays(workspace_id, date);

CREATE TABLE person_work_schedules (
    id TEXT PRIMARY KEY NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    -- JSON array of weekdays, Sunday = 0.
    working_days TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE workspace_preferences (
    id TEXT PRIMARY KEY NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    -- The lead's own team: screens listing people open on it.
    my_team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE one_on_one_analyses (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    meeting_note_id TEXT NOT NULL REFERENCES meeting_notes(id) ON DELETE CASCADE,
    person_id TEXT REFERENCES people(id) ON DELETE SET NULL,
    period_start TEXT NOT NULL,
    period_end TEXT NOT NULL,
    model TEXT NOT NULL,
    cost_usd REAL NOT NULL DEFAULT 0,
    result_json TEXT NOT NULL,
    task_refs_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_one_on_one_analyses_note ON one_on_one_analyses(meeting_note_id, created_at);
CREATE INDEX idx_one_on_one_analyses_person ON one_on_one_analyses(person_id, created_at);

CREATE TABLE competencies (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    builtin_key TEXT,
    name TEXT,
    definition TEXT,
    -- What a score in each band looks like: 1-3, 4-6, 7-8, 9-10.
    band_low TEXT,
    band_mid TEXT,
    band_good TEXT,
    band_top TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    position INTEGER NOT NULL DEFAULT 0,
    archived_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX idx_competencies_workspace ON competencies(workspace_id, position);

CREATE TABLE one_on_one_scores (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    meeting_note_id TEXT NOT NULL REFERENCES meeting_notes(id) ON DELETE CASCADE,
    competency_id TEXT NOT NULL REFERENCES competencies(id) ON DELETE CASCADE,
    self_score INTEGER CHECK (self_score IS NULL OR self_score BETWEEN 1 AND 10),
    lead_score INTEGER CHECK (lead_score IS NULL OR lead_score BETWEEN 1 AND 10),
    note TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
);
CREATE INDEX idx_one_on_one_scores_note ON one_on_one_scores(meeting_note_id);

CREATE TABLE post_mortems (
    id TEXT PRIMARY KEY NOT NULL REFERENCES meeting_notes(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_review', 'final')),
    severity TEXT CHECK (severity IS NULL OR severity IN ('critical', 'high', 'medium', 'low')),
    facilitator_person_id TEXT REFERENCES people(id) ON DELETE SET NULL,
    participant_ids TEXT NOT NULL DEFAULT '[]',
    guests TEXT NOT NULL DEFAULT '',
    affected TEXT NOT NULL DEFAULT '',
    started_at TEXT,
    detected_at TEXT,
    resolved_at TEXT,
    summary TEXT NOT NULL DEFAULT '',
    impact TEXT NOT NULL DEFAULT '',
    issues TEXT NOT NULL DEFAULT '',
    timeline TEXT NOT NULL DEFAULT '[]',
    detection TEXT NOT NULL DEFAULT '',
    response TEXT NOT NULL DEFAULT '',
    root_causes TEXT NOT NULL DEFAULT '',
    contributing_factors TEXT NOT NULL DEFAULT '',
    went_well TEXT NOT NULL DEFAULT '',
    went_wrong TEXT NOT NULL DEFAULT '',
    lucky TEXT NOT NULL DEFAULT '',
    documents TEXT NOT NULL DEFAULT '[]',
    lessons TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
);
CREATE INDEX idx_post_mortems_workspace ON post_mortems(workspace_id);

CREATE TABLE meeting_attachments (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    meeting_note_id TEXT NOT NULL REFERENCES meeting_notes(id) ON DELETE CASCADE,
    caption TEXT NOT NULL DEFAULT '',
    sha256 TEXT NOT NULL,
    relative_path TEXT NOT NULL,
    original_name TEXT NOT NULL,
    mime_type TEXT NOT NULL CHECK (mime_type LIKE 'image/%'),
    size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX idx_meeting_attachments_note ON meeting_attachments(meeting_note_id, position);

CREATE TABLE document_folders (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    -- Deleting a folder moves its children up; application code handles it.
    parent_id TEXT REFERENCES document_folders(id),
    -- Only root folders carry a section.
    section TEXT CHECK (section IN ('subject', 'third_party')),
    -- Display title, exactly as the user (or the source folder) named it.
    title TEXT NOT NULL,
    -- Folder name on disk: the title without forbidden characters, unique among siblings.
    folder_name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK ((parent_id IS NULL) = (section IS NOT NULL))
);
CREATE UNIQUE INDEX idx_document_folders_sibling_name ON document_folders(
    workspace_id, COALESCE(parent_id, ''), COALESCE(section, ''), folder_name COLLATE NOCASE
);
CREATE INDEX idx_document_folders_parent ON document_folders(parent_id);

CREATE TABLE document_links (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    item_id TEXT REFERENCES document_items(id) ON DELETE CASCADE,
    folder_id TEXT REFERENCES document_folders(id) ON DELETE CASCADE,
    target_type TEXT NOT NULL CHECK (target_type IN ('task', 'person', 'team', 'jira_issue', 'meeting')),
    target_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    CHECK ((item_id IS NULL) != (folder_id IS NULL))
);
CREATE UNIQUE INDEX idx_document_links_item ON document_links(item_id, target_type, target_id)
    WHERE item_id IS NOT NULL;
CREATE UNIQUE INDEX idx_document_links_folder ON document_links(folder_id, target_type, target_id)
    WHERE folder_id IS NOT NULL;
CREATE INDEX idx_document_links_target ON document_links(workspace_id, target_type, target_id);

CREATE TABLE document_folder_proposals (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    source_id TEXT NOT NULL REFERENCES document_sources(id) ON DELETE CASCADE,
    -- Source-relative directory (at most two segments) or root-level file.
    group_path TEXT NOT NULL,
    file_count INTEGER NOT NULL,
    -- 'subject', 'third_party', or 'none' (leave unfiled).
    section TEXT NOT NULL CHECK (section IN ('subject', 'third_party', 'none')),
    -- JSON array of 1-3 folder titles, root first.
    path_json TEXT NOT NULL DEFAULT '[]',
    description TEXT NOT NULL DEFAULT '',
    confidence TEXT NOT NULL CHECK (confidence IN ('high', 'low')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'applied', 'dismissed')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX idx_document_folder_proposals_status
    ON document_folder_proposals(workspace_id, status);

CREATE TABLE document_ref_counters (
    workspace_id TEXT PRIMARY KEY NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    last_no INTEGER NOT NULL DEFAULT 0
);

-- Starter rows, inserted before the triggers exist so that they are not synced.
INSERT INTO sync_internal_flags (id, suppress_triggers) VALUES (1, 0);
INSERT INTO notification_group_preferences (
    id, platform, group_key, enabled, lead_minutes, delay_seconds, os_notification_mode, android_importance, updated_at
) VALUES
    ('desktop:calendar_meeting', 'desktop', 'calendar_meeting', 1, 10, 0, 'always', 'high', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    ('desktop:jira_status', 'desktop', 'jira_status', 1, 10, 0, 'always', 'default', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    ('android:calendar_meeting', 'android', 'calendar_meeting', 1, 10, 0, 'when_unfocused', 'high', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    ('android:jira_status', 'android', 'jira_status', 1, 10, 0, 'when_unfocused', 'default', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

-- Triggers

CREATE TRIGGER postponement_events_immutable_update
BEFORE UPDATE ON postponement_events
BEGIN
    SELECT RAISE(ABORT, 'postponement events are immutable');
END;

CREATE TRIGGER kpi_snapshots_immutable_update
BEFORE UPDATE ON kpi_snapshots
BEGIN
    SELECT RAISE(ABORT, 'KPI snapshots are immutable');
END;

CREATE TRIGGER report_snapshots_immutable_update
BEFORE UPDATE ON report_snapshots
BEGIN
    SELECT RAISE(ABORT, 'report snapshots are immutable');
END;

CREATE TRIGGER trg_sync_workspaces_ins AFTER INSERT ON workspaces
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'workspaces', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_workspaces_upd AFTER UPDATE ON workspaces
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'workspaces', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_workspaces_del AFTER DELETE ON workspaces
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'workspaces', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_teams_ins AFTER INSERT ON teams
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'teams', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_teams_upd AFTER UPDATE ON teams
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'teams', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_teams_del AFTER DELETE ON teams
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'teams', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_people_ins AFTER INSERT ON people
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'people', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_people_upd AFTER UPDATE ON people
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'people', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_people_del AFTER DELETE ON people
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'people', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_checklist_templates_ins AFTER INSERT ON checklist_templates
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'checklist_templates', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_checklist_templates_upd AFTER UPDATE ON checklist_templates
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'checklist_templates', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_checklist_templates_del AFTER DELETE ON checklist_templates
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'checklist_templates', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_task_templates_ins AFTER INSERT ON task_templates
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'task_templates', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_task_templates_upd AFTER UPDATE ON task_templates
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'task_templates', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_task_templates_del AFTER DELETE ON task_templates
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'task_templates', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_checklist_instances_ins AFTER INSERT ON checklist_instances
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'checklist_instances', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_checklist_instances_upd AFTER UPDATE ON checklist_instances
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'checklist_instances', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_checklist_instances_del AFTER DELETE ON checklist_instances
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'checklist_instances', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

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

CREATE TRIGGER trg_sync_task_events_ins AFTER INSERT ON task_events
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'task_events', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_task_events_del AFTER DELETE ON task_events
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'task_events', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_postponement_events_ins AFTER INSERT ON postponement_events
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'postponement_events', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_postponement_events_del AFTER DELETE ON postponement_events
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'postponement_events', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_observations_ins AFTER INSERT ON observations
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'observations', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_observations_upd AFTER UPDATE ON observations
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'observations', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_observations_del AFTER DELETE ON observations
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'observations', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_reviews_ins AFTER INSERT ON reviews
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'reviews', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_reviews_upd AFTER UPDATE ON reviews
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'reviews', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_reviews_del AFTER DELETE ON reviews
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'reviews', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_evidence_ins AFTER INSERT ON evidence
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'evidence', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_evidence_upd AFTER UPDATE ON evidence
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'evidence', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_evidence_del AFTER DELETE ON evidence
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'evidence', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_follow_up_actions_ins AFTER INSERT ON follow_up_actions
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'follow_up_actions', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_follow_up_actions_upd AFTER UPDATE ON follow_up_actions
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'follow_up_actions', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_follow_up_actions_del AFTER DELETE ON follow_up_actions
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'follow_up_actions', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_follow_up_updates_ins AFTER INSERT ON follow_up_updates
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'follow_up_updates', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_follow_up_updates_del AFTER DELETE ON follow_up_updates
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'follow_up_updates', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_task_labels_ins AFTER INSERT ON task_labels
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'task_labels', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_task_labels_upd AFTER UPDATE ON task_labels
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'task_labels', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_task_labels_del AFTER DELETE ON task_labels
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'task_labels', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_task_jira_links_ins AFTER INSERT ON task_jira_links
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'task_jira_links', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_task_jira_links_upd AFTER UPDATE ON task_jira_links
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'task_jira_links', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_task_jira_links_del AFTER DELETE ON task_jira_links
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'task_jira_links', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_calendar_events_ins AFTER INSERT ON calendar_events
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'calendar_events', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_calendar_events_upd AFTER UPDATE ON calendar_events
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'calendar_events', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_calendar_events_del AFTER DELETE ON calendar_events
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'calendar_events', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_kpi_definitions_ins AFTER INSERT ON kpi_definitions
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'kpi_definitions', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_kpi_definitions_upd AFTER UPDATE ON kpi_definitions
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'kpi_definitions', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_kpi_definitions_del AFTER DELETE ON kpi_definitions
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'kpi_definitions', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_jira_connections_ins AFTER INSERT ON jira_connections
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'jira_connections', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_jira_connections_upd AFTER UPDATE ON jira_connections
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'jira_connections', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_jira_connections_del AFTER DELETE ON jira_connections
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'jira_connections', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_jira_projects_ins AFTER INSERT ON jira_projects
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'jira_projects', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_jira_projects_upd AFTER UPDATE ON jira_projects
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'jira_projects', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_jira_projects_del AFTER DELETE ON jira_projects
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'jira_projects', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_jira_users_ins AFTER INSERT ON jira_users
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'jira_users', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_jira_users_upd AFTER UPDATE ON jira_users
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'jira_users', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_jira_users_del AFTER DELETE ON jira_users
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'jira_users', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_jira_issues_ins AFTER INSERT ON jira_issues
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'jira_issues', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_jira_issues_upd AFTER UPDATE ON jira_issues
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'jira_issues', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_jira_issues_del AFTER DELETE ON jira_issues
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'jira_issues', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_jira_issue_links_ins AFTER INSERT ON jira_issue_links
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'jira_issue_links', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_jira_issue_links_upd AFTER UPDATE ON jira_issue_links
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'jira_issue_links', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_jira_issue_links_del AFTER DELETE ON jira_issue_links
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'jira_issue_links', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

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

CREATE TRIGGER trg_sync_notifications_ins AFTER INSERT ON notifications
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'notifications', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_notifications_upd AFTER UPDATE ON notifications
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'notifications', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_notifications_del AFTER DELETE ON notifications
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'notifications', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_notification_group_prefs_ins AFTER INSERT ON notification_group_preferences
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'notification_group_preferences', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_notification_group_prefs_upd AFTER UPDATE ON notification_group_preferences
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'notification_group_preferences', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_notification_group_prefs_del AFTER DELETE ON notification_group_preferences
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'notification_group_preferences', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER task_events_immutable_update
BEFORE UPDATE ON task_events
BEGIN
    SELECT RAISE(ABORT, 'task events are immutable');
END;

CREATE TRIGGER trg_sync_analytics_settings_ins AFTER INSERT ON analytics_settings
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'analytics_settings', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_analytics_settings_upd AFTER UPDATE ON analytics_settings
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'analytics_settings', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_analytics_settings_del AFTER DELETE ON analytics_settings
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'analytics_settings', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_calendar_connections_ins AFTER INSERT ON calendar_connections
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'calendar_connections', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_calendar_connections_upd AFTER UPDATE ON calendar_connections
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'calendar_connections', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_calendar_connections_del AFTER DELETE ON calendar_connections
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'calendar_connections', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_document_items_fts_delete AFTER DELETE ON document_items
BEGIN
    DELETE FROM document_fts WHERE rowid = old.doc_no;
END;

CREATE TRIGGER trg_sync_meeting_notes_ins AFTER INSERT ON meeting_notes
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'meeting_notes', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_meeting_notes_upd AFTER UPDATE ON meeting_notes
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'meeting_notes', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_meeting_notes_del AFTER DELETE ON meeting_notes
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'meeting_notes', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_one_on_one_cadences_ins AFTER INSERT ON one_on_one_cadences
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'one_on_one_cadences', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_one_on_one_cadences_upd AFTER UPDATE ON one_on_one_cadences
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'one_on_one_cadences', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_one_on_one_cadences_del AFTER DELETE ON one_on_one_cadences
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'one_on_one_cadences', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_person_time_off_ins AFTER INSERT ON person_time_off
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'person_time_off', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_person_time_off_upd AFTER UPDATE ON person_time_off
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'person_time_off', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_person_time_off_del AFTER DELETE ON person_time_off
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'person_time_off', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_workspace_holidays_ins AFTER INSERT ON workspace_holidays
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'workspace_holidays', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_workspace_holidays_upd AFTER UPDATE ON workspace_holidays
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'workspace_holidays', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_workspace_holidays_del AFTER DELETE ON workspace_holidays
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'workspace_holidays', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_person_work_schedules_ins AFTER INSERT ON person_work_schedules
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'person_work_schedules', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_person_work_schedules_upd AFTER UPDATE ON person_work_schedules
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'person_work_schedules', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_person_work_schedules_del AFTER DELETE ON person_work_schedules
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'person_work_schedules', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_workspace_preferences_ins AFTER INSERT ON workspace_preferences
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'workspace_preferences', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_workspace_preferences_upd AFTER UPDATE ON workspace_preferences
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'workspace_preferences', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_workspace_preferences_del AFTER DELETE ON workspace_preferences
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'workspace_preferences', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_one_on_one_analyses_ins AFTER INSERT ON one_on_one_analyses
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'one_on_one_analyses', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_one_on_one_analyses_upd AFTER UPDATE ON one_on_one_analyses
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'one_on_one_analyses', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_one_on_one_analyses_del AFTER DELETE ON one_on_one_analyses
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'one_on_one_analyses', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_competencies_ins AFTER INSERT ON competencies
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'competencies', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_competencies_upd AFTER UPDATE ON competencies
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'competencies', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_competencies_del AFTER DELETE ON competencies
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'competencies', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_one_on_one_scores_ins AFTER INSERT ON one_on_one_scores
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'one_on_one_scores', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_one_on_one_scores_upd AFTER UPDATE ON one_on_one_scores
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'one_on_one_scores', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_one_on_one_scores_del AFTER DELETE ON one_on_one_scores
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'one_on_one_scores', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_post_mortems_ins AFTER INSERT ON post_mortems
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'post_mortems', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_post_mortems_upd AFTER UPDATE ON post_mortems
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'post_mortems', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_post_mortems_del AFTER DELETE ON post_mortems
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'post_mortems', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_meeting_attachments_ins AFTER INSERT ON meeting_attachments
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'meeting_attachments', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_meeting_attachments_upd AFTER UPDATE ON meeting_attachments
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'meeting_attachments', NEW.id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_sync_meeting_attachments_del AFTER DELETE ON meeting_attachments
WHEN COALESCE((SELECT suppress_triggers FROM sync_internal_flags WHERE id = 1), 0) = 0
BEGIN
    INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
    VALUES (lower(hex(randomblob(16))), COALESCE((SELECT device_id FROM sync_device_state WHERE id = 1), 'local'), 'meeting_attachments', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER trg_document_items_ref AFTER INSERT ON document_items
WHEN NEW.ref_no IS NULL
BEGIN
    INSERT OR IGNORE INTO document_ref_counters (workspace_id, last_no) VALUES (NEW.workspace_id, 0);
    UPDATE document_ref_counters SET last_no = last_no + 1 WHERE workspace_id = NEW.workspace_id;
    UPDATE document_items
    SET ref_no = (SELECT last_no FROM document_ref_counters WHERE workspace_id = NEW.workspace_id)
    WHERE doc_no = NEW.doc_no;
END;
