use super::support::{temp_pool, TempDirGuard};
use crate::state::MIGRATOR;
use sqlx::sqlite::SqlitePoolOptions;

#[tokio::test]
async fn operations_migration_creates_immutable_history_tables() {
    let pool = temp_pool().await;
    sqlx::query(
        "INSERT INTO workspaces (id, name, timezone, created_at) VALUES ('w', 'Core', 'UTC', '2026-01-01T00:00:00Z')",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO task_templates
         (id, workspace_id, name, recurrence_type, created_at)
         VALUES ('t', 'w', 'Daily review', 'daily', '2026-01-01T00:00:00Z')",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO task_instances
         (id, workspace_id, template_id, original_due_at, due_at, created_at)
         VALUES ('i', 'w', 't', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO task_events (id, workspace_id, task_instance_id, event_type, occurred_at)
         VALUES ('e', 'w', 'i', 'created', '2026-01-01T00:00:00Z')",
    )
    .execute(&pool)
    .await
    .unwrap();
    let immutable_update =
        sqlx::query("UPDATE task_events SET event_type = 'changed' WHERE id = 'e'")
            .execute(&pool)
            .await;
    assert!(immutable_update.is_err());

    // Deleting the task instance cascades cleanly to its events without trigger block
    let temp_dir = TempDirGuard::new("test-task-del");
    let deleted = crate::application::operations::task_delete(
        &pool,
        &temp_dir.0,
        crate::domain::types::WorkspaceResourceInput {
            workspace_id: "w".to_owned(),
            id: "i".to_owned(),
        },
    )
    .await;
    assert!(deleted.is_ok(), "task delete failed: {:?}", deleted);
}

#[tokio::test]
async fn observations_and_evidence_schema_support_task_independent_observations() {
    let pool = temp_pool().await;
    sqlx::query(
        "INSERT INTO workspaces (id, name, timezone, created_at) VALUES ('w', 'Core', 'UTC', '2026-01-01T00:00:00Z')",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO observations (id, workspace_id, title, detail, category, created_at)
         VALUES ('o', 'w', 'Unplanned support', 'Helped unblock an incident', 'support', '2026-01-01T00:00:00Z')",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO evidence
         (id, workspace_id, observation_id, sha256, relative_path, original_name, mime_type, size_bytes, created_at)
         VALUES ('e', 'w', 'o', 'abc', 'w/abc', 'note.txt', 'text/plain', 5, '2026-01-01T00:00:00Z')",
    )
    .execute(&pool)
    .await
    .unwrap();
    let count = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM evidence WHERE observation_id = 'o' AND task_instance_id IS NULL",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(count, 1);
}

#[tokio::test]
async fn test_consolidated_initial_schema_applies_cleanly() {
    let temp_dir = TempDirGuard::new("test-consolidated-schema");
    let db_path = temp_dir.0.join("test_schema.sqlite3");
    let options = sqlx::sqlite::SqliteConnectOptions::new()
        .filename(&db_path)
        .create_if_missing(true)
        .foreign_keys(true);
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .unwrap();

    MIGRATOR.run(&pool).await.unwrap();

    let applied_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM _sqlx_migrations WHERE success = 1")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(applied_count, 5);

    let max_version: i64 = sqlx::query_scalar(
        "SELECT COALESCE(MAX(version), 0) FROM _sqlx_migrations WHERE success = 1",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(max_version, 35);

    let sync_device_schema: String = sqlx::query_scalar(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'sync_device_state'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(sync_device_schema.contains("p2p_secret_key_hex"));
    assert!(sync_device_schema.contains("p2p_mode"));

    let sync_peers_schema: String = sqlx::query_scalar(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'sync_peers'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(sync_peers_schema.contains("p2p_endpoint_id"));
    assert!(sync_peers_schema.contains("last_p2p_path"));

    let people_schema: String = sqlx::query_scalar(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'people'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(people_schema.contains("phone"));
    assert!(people_schema.contains("date_of_birth"));

    let followup_schema: String = sqlx::query_scalar(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'follow_up_actions'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(followup_schema.contains("resulting_task_instance_id"));

    let cal_schema: String = sqlx::query_scalar(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'calendar_connections'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(cal_schema.contains("is_active"));
    assert!(!cal_schema.contains("enabled"));

    let task_schema: String = sqlx::query_scalar(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'task_instances'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(task_schema.contains("ready_for_deploy"));
    assert!(!task_schema.contains("'deployment'"));

    let jira_issues_schema: String = sqlx::query_scalar(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'jira_issues'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(jira_issues_schema.contains("labels_json"));

    let mapping_schema: String = sqlx::query_scalar(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'jira_status_mappings'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(mapping_schema.contains("ready_for_deploy"));
    assert!(!mapping_schema.contains("'deployment'"));

    let expected_tables = vec![
        "workspaces",
        "teams",
        "people",
        "checklist_templates",
        "task_templates",
        "checklist_instances",
        "task_instances",
        "follow_up_actions",
        "follow_up_updates",
        "task_events",
        "postponement_events",
        "observations",
        "reviews",
        "evidence",
        "jira_connections",
        "jira_projects",
        "jira_users",
        "jira_issues",
        "jira_issue_links",
        "jira_sync_runs",
        "task_jira_links",
        "kpi_definitions",
        "kpi_snapshots",
        "report_snapshots",
        "analytics_settings",
        "backup_records",
        "calendar_connections",
        "calendar_events",
        "notifications",
        "notification_group_preferences",
        "notification_device_deliveries",
    ];

    for table in expected_tables {
        let count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?",
        )
        .bind(table)
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(count, 1, "Expected table '{table}' to exist");
    }

    let expected_triggers = vec![
        "task_events_immutable_update",
        "postponement_events_immutable_update",
        "kpi_snapshots_immutable_update",
        "report_snapshots_immutable_update",
    ];

    for trigger in expected_triggers {
        let count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'trigger' AND name = ?",
        )
        .bind(trigger)
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(count, 1, "Expected trigger '{trigger}' to exist");
    }

    pool.close().await;
}

#[tokio::test]
async fn report_indexes_exist() {
    let pool = temp_pool().await;
    for index in [
        "idx_reviews_workspace_created",
        "idx_task_events_workspace_type_occurred",
        "idx_postponement_events_workspace_occurred",
        "idx_observations_workspace_kind_resolved",
        "idx_task_instances_workspace_status_due",
    ] {
        let count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = ?",
        )
        .bind(index)
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(count, 1, "missing index {index}");
    }
}

#[tokio::test]
async fn analytics_settings_hold_one_row_per_workspace_and_follow_its_deletion() {
    let pool = temp_pool().await;
    for sql in [
        "INSERT INTO workspaces (id, name, timezone, created_at) VALUES ('w', 'Core', 'UTC', '2026-01-01T00:00:00+00:00')",
        "INSERT INTO analytics_settings (id, workspace_id, updated_at) VALUES ('w', 'w', '2026-01-01T00:00:00Z')",
    ] {
        sqlx::query(sql).execute(&pool).await.unwrap();
    }
    let (days, enabled): (String, i64) = sqlx::query_as(
        "SELECT working_days, working_hours_enabled FROM analytics_settings WHERE id = 'w'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!((days.as_str(), enabled), ("[6,0,1,2,3]", 1));
    // The row id must be the workspace id, so devices converge on one row.
    assert!(sqlx::query(
        "INSERT INTO analytics_settings (id, workspace_id, updated_at) VALUES ('other', 'w', 'now')"
    )
    .execute(&pool)
    .await
    .is_err());
    sqlx::query("DELETE FROM workspaces WHERE id = 'w'")
        .execute(&pool)
        .await
        .unwrap();
    let left: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM analytics_settings")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(left, 0);
}

#[tokio::test]
async fn upgrading_from_the_baseline_keeps_meetings_and_their_status() {
    let temp_dir = TempDirGuard::new("test-upgrade-from-baseline");
    let pool = crate::state::open_sqlite_migration_pool(&temp_dir.0.join("test.sqlite3"))
        .await
        .unwrap();
    let baseline = sqlx::migrate::Migrator {
        migrations: MIGRATOR
            .iter()
            .filter(|m| m.version <= 31)
            .cloned()
            .collect(),
        ..sqlx::migrate::Migrator::DEFAULT
    };
    baseline.run(&pool).await.unwrap();
    sqlx::raw_sql(
        "INSERT INTO workspaces (id, name, timezone, created_at)
         VALUES ('w', 'Alpha', 'UTC', '2026-12-01T00:00:00Z');
         INSERT INTO calendar_connections (id, workspace_id, name, provider, calendar_url, created_at)
         VALUES ('c', 'w', 'Work', 'ics', 'https://example.com/cal.ics', '2026-12-01T00:00:00Z');
         INSERT INTO calendar_events
             (id, workspace_id, connection_id, external_uid, title, starts_at, ends_at,
              control_status, created_at)
         VALUES ('e', 'w', 'c', 'uid', 'Standup', '2026-12-09T09:00:00Z', '2026-12-09T09:15:00Z',
                 'attending', '2026-12-01T00:00:00Z');",
    )
    .execute(&pool)
    .await
    .unwrap();

    crate::state::run_migrations(&pool).await.unwrap();

    let event: (String, Option<String>, i64) =
        sqlx::query_as("SELECT control_status, cancelled_at, is_imported FROM calendar_events")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(event, ("attending".to_owned(), None, 0));
}

#[tokio::test]
async fn adding_statuses_keeps_tasks_with_everything_that_refers_to_them() {
    let temp_dir = TempDirGuard::new("test-upgrade-qa-status");
    let path = temp_dir.0.join("test.sqlite3");
    let pool = crate::state::open_sqlite_migration_pool(&path)
        .await
        .unwrap();
    let before = sqlx::migrate::Migrator {
        migrations: MIGRATOR
            .iter()
            .filter(|m| m.version <= 33)
            .cloned()
            .collect(),
        ..sqlx::migrate::Migrator::DEFAULT
    };
    before.run(&pool).await.unwrap();
    sqlx::raw_sql(
        "INSERT INTO workspaces (id, name, timezone, created_at)
         VALUES ('w', 'Alpha', 'UTC', '2026-12-01T00:00:00Z');
         INSERT INTO task_templates (id, workspace_id, name, recurrence_type, created_at)
         VALUES ('t', 'w', 'Task', 'one_time', '2026-12-01T00:00:00Z');
         INSERT INTO task_instances
             (id, workspace_id, template_id, original_due_at, due_at, start_at, execution_status,
              labels_json, created_at)
         VALUES ('i', 'w', 't', '2026-12-05', '2026-12-06', '2026-12-02', 'ready_for_deploy',
                 '[\"api\"]', '2026-12-01');
         INSERT INTO task_events (id, workspace_id, task_instance_id, event_type, occurred_at)
         VALUES ('e', 'w', 'i', 'created', '2026-12-01');
         INSERT INTO follow_up_actions
             (id, workspace_id, task_instance_id, title, description, due_at, created_at,
              updated_at)
         VALUES ('f', 'w', 'i', 'Ask', '', '2026-12-05', '2026-12-01', '2026-12-01');
         INSERT INTO jira_connections (id, workspace_id, name, base_url, credential_ref, created_at)
         VALUES ('c', 'w', 'Jira', 'https://jira.example.com', 'ref', '2026-12-01');
         INSERT INTO jira_status_mappings
             (id, connection_id, jira_status_id, jira_status_name, execution_status, created_at,
              updated_at)
         VALUES ('m', 'c', '7', 'Blocked', 'in_progress', '2026-12-01', '2026-12-01');",
    )
    .execute(&pool)
    .await
    .unwrap();
    let objects = "SELECT type, name FROM sqlite_master
         WHERE tbl_name IN ('task_instances', 'jira_status_mappings') ORDER BY type, name";
    let objects_before: Vec<(String, String)> =
        sqlx::query_as(objects).fetch_all(&pool).await.unwrap();

    crate::state::run_migrations(&pool).await.unwrap();
    pool.close().await;

    let pool = crate::state::open_sqlite_pool(&path).await.unwrap();
    let objects_after: Vec<(String, String)> =
        sqlx::query_as(objects).fetch_all(&pool).await.unwrap();
    assert_eq!(objects_after, objects_before);
    let task: (String, String, String, String, String) = sqlx::query_as(
        "SELECT original_due_at, due_at, start_at, execution_status, labels_json
         FROM task_instances WHERE id = 'i'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        task,
        (
            "2026-12-05".to_owned(),
            "2026-12-06".to_owned(),
            "2026-12-02".to_owned(),
            "ready_for_deploy".to_owned(),
            "[\"api\"]".to_owned()
        )
    );
    let linked: (i64, i64) = sqlx::query_as(
        "SELECT (SELECT COUNT(*) FROM task_events WHERE task_instance_id = 'i'),
                (SELECT COUNT(*) FROM follow_up_actions WHERE task_instance_id = 'i')",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(linked, (1, 1));
    let broken = sqlx::query("PRAGMA foreign_key_check")
        .fetch_all(&pool)
        .await
        .unwrap();
    assert!(broken.is_empty());

    // The user's mapping stays as it was, and can now be set to the new status.
    let mapped: String =
        sqlx::query_scalar("SELECT execution_status FROM jira_status_mappings WHERE id = 'm'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(mapped, "in_progress");
    sqlx::query("UPDATE jira_status_mappings SET execution_status = 'blocked' WHERE id = 'm'")
        .execute(&pool)
        .await
        .unwrap();

    // The new statuses are accepted, and changes are still announced to sync.
    let queued = "SELECT COUNT(*) FROM sync_changelog WHERE table_name = 'task_instances'";
    let queued_before: i64 = sqlx::query_scalar(queued).fetch_one(&pool).await.unwrap();
    for status in ["ready_for_qa", "blocked"] {
        sqlx::query("UPDATE task_instances SET execution_status = ? WHERE id = 'i'")
            .bind(status)
            .execute(&pool)
            .await
            .unwrap();
    }
    let queued_after: i64 = sqlx::query_scalar(queued).fetch_one(&pool).await.unwrap();
    assert_eq!(queued_after, queued_before + 2);
    assert!(
        sqlx::query("UPDATE task_instances SET execution_status = 'testing' WHERE id = 'i'")
            .execute(&pool)
            .await
            .is_err()
    );
}

/// Beta users have these migrations applied. An edit would never reach their
/// databases, which would then differ from a fresh one without any error: add
/// a new migration instead. After a release that adds migrations, move
/// `RELEASED` to the last one and update the digest.
#[test]
fn released_migrations_never_change() {
    use sha2::{Digest, Sha256};
    const RELEASED: i64 = 31;
    let mut digest = Sha256::new();
    for migration in MIGRATOR.iter().filter(|m| m.version <= RELEASED) {
        digest.update(migration.version.to_le_bytes());
        digest.update(migration.checksum.as_ref());
    }
    assert_eq!(
        crate::infrastructure::sync::encode_hex(&digest.finalize()),
        "e7a260192d56b31000ea2324f6ca5b955619fad125946131cd00e30a3cf342ea"
    );
}

#[test]
fn all_files_name_the_same_app_version() {
    let version = |text: &str| {
        serde_json::from_str::<serde_json::Value>(text).unwrap()["version"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let cargo = env!("CARGO_PKG_VERSION");
    assert_eq!(version(include_str!("../../tauri.conf.json")), cargo);
    assert_eq!(version(include_str!("../../../package.json")), cargo);
}
