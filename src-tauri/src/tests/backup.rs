use super::support::TempDirGuard;
use crate::application::{analytics, backup, quality, workspace};
use crate::domain::types::*;
use crate::domain::{attachment_digest, safe_attachment_name};
use crate::infrastructure::credentials::MemoryCredentialStore;
use crate::state::{AppState, MIGRATOR};

#[test]
fn evidence_paths_use_hashes_and_strip_directories() {
    assert_eq!(
        safe_attachment_name("/tmp/report.txt".to_owned()).unwrap(),
        "report.txt"
    );
    assert_eq!(
        safe_attachment_name("C:\\temp\\report.txt".to_owned()).unwrap(),
        "report.txt"
    );
    assert_eq!(
        attachment_digest(b"hello"),
        "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
    );
    assert!(safe_attachment_name("../".to_owned()).is_err());
}

#[tokio::test]
async fn evidence_and_encrypted_backups_validate_checksums_and_detect_tampering() {
    let dir = TempDirGuard::new("teambin-backup-test");
    let data_dir = dir.0.join("data");
    let attachments_dir = data_dir.join("attachments");
    let backups_dir = data_dir.join("backups");
    std::fs::create_dir_all(&attachments_dir).unwrap();
    std::fs::create_dir_all(&backups_dir).unwrap();

    let db_path = data_dir.join("teambin.sqlite3");
    let pool = crate::state::open_sqlite_pool(&db_path).await.unwrap();
    MIGRATOR.run(&pool).await.unwrap();
    let creds = MemoryCredentialStore::default();

    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "SecOps".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();
    let obs = quality::observation_create(
        &pool,
        CreateObservationInput {
            workspace_id: ws.id.clone(),
            task_instance_id: None,
            author_person_id: None,
            subject_person_id: None,
            entry_kind: None,
            importance: None,
            title: "Audit log reviewed".to_owned(),
            detail: "All signatures verified".to_owned(),
            category: Some("security".to_owned()),
        },
    )
    .await
    .unwrap();
    let ev = quality::evidence_create(
        &pool,
        &attachments_dir,
        CreateEvidenceInput {
            workspace_id: ws.id.clone(),
            task_instance_id: None,
            observation_id: Some(obs.id.clone()),
            original_name: "audit.txt".to_owned(),
            mime_type: "text/plain".to_owned(),
            content: b"audit ok".to_vec(),
        },
    )
    .await
    .unwrap();

    let content = quality::evidence_read(
        &pool,
        &attachments_dir,
        WorkspaceResourceInput {
            workspace_id: ws.id.clone(),
            id: ev.id.clone(),
        },
    )
    .await
    .unwrap();
    assert!(content.verified);
    assert_eq!(content.text_preview.as_deref(), Some("audit ok"));

    let verify_report = quality::evidence_verify(
        &pool,
        &attachments_dir,
        WorkspaceIdInput {
            workspace_id: ws.id.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(verify_report.valid_count, 1);
    assert_eq!(verify_report.corrupted_count, 0);

    // Passphrase-encrypted backup
    let pass_backup = backup::backup_create_with_paths(
        &pool,
        &creds,
        &data_dir,
        &attachments_dir,
        &backups_dir,
        BackupCreateInput {
            workspace_id: Some(ws.id.clone()),
            protection_mode: Some("passphrase".to_owned()),
            passphrase: Some("my-strong-passphrase".to_owned()),
        },
    )
    .await
    .unwrap();
    assert_eq!(pass_backup.encrypted, 1);
    assert_eq!(pass_backup.attachment_count, 1);

    let validation = backup::backup_validate_with_paths(
        &pool,
        &creds,
        &data_dir,
        BackupValidateInput {
            backup_id: pass_backup.id.clone(),
            passphrase: Some("my-strong-passphrase".to_owned()),
        },
    )
    .await
    .unwrap();
    assert!(validation.valid);
    assert_eq!(validation.verified_attachments, 1);

    // Wrong passphrase must fail validation
    assert!(backup::backup_validate_with_paths(
        &pool,
        &creds,
        &data_dir,
        BackupValidateInput {
            backup_id: pass_backup.id.clone(),
            passphrase: Some("wrong-passphrase".to_owned()),
        },
    )
    .await
    .is_err());

    // OS-keychain protected backup
    let key_backup = backup::backup_create_with_paths(
        &pool,
        &creds,
        &data_dir,
        &attachments_dir,
        &backups_dir,
        BackupCreateInput {
            workspace_id: None,
            protection_mode: Some("os_keychain".to_owned()),
            passphrase: None,
        },
    )
    .await
    .unwrap();
    let key_validation = backup::backup_validate_with_paths(
        &pool,
        &creds,
        &data_dir,
        BackupValidateInput {
            backup_id: key_backup.id.clone(),
            passphrase: None,
        },
    )
    .await
    .unwrap();
    assert!(key_validation.valid);

    // Analytics KPI & report snapshot
    let kpi = analytics::kpi_definition_create(
        &pool,
        CreateKpiDefinitionInput {
            workspace_id: ws.id.clone(),
            key: "obs_count".to_owned(),
            name: "Observations".to_owned(),
            description: "Observation count".to_owned(),
            metric_type: "observation_count".to_owned(),
        },
    )
    .await
    .unwrap();
    let snap = analytics::kpi_snapshot_generate(
        &pool,
        KpiPeriodInput {
            workspace_id: ws.id.clone(),
            kpi_definition_id: kpi.id.clone(),
            period_start: "2020-01-01T00:00:00Z".to_owned(),
            period_end: "2030-01-01T00:00:00Z".to_owned(),
        },
    )
    .await
    .unwrap();
    assert!(snap.value_json.contains('1'));
    pool.close().await;
}

/// Validates a backup of a database changed by `sql`. Validation runs before a
/// restore replaces the live data.
async fn validate_backup_after(sql: &'static str) -> Result<(), crate::error::AppError> {
    let dir = TempDirGuard::new("teambin-unusable-backup-test");
    let data_dir = dir.0.join("data");
    let attachments_dir = data_dir.join("attachments");
    std::fs::create_dir_all(&attachments_dir).unwrap();
    std::fs::create_dir_all(data_dir.join("backups")).unwrap();
    let pool = crate::state::open_sqlite_pool(&data_dir.join("teambin.sqlite3"))
        .await
        .unwrap();
    MIGRATOR.run(&pool).await.unwrap();
    sqlx::raw_sql(sql).execute(&pool).await.unwrap();
    let creds = MemoryCredentialStore::default();
    let record = backup::backup_create_with_paths(
        &pool,
        &creds,
        &data_dir,
        &attachments_dir,
        &data_dir.join("backups"),
        BackupCreateInput {
            workspace_id: None,
            protection_mode: Some("plain".to_owned()),
            passphrase: None,
        },
    )
    .await
    .unwrap();
    backup::backup_validate_with_paths(
        &pool,
        &creds,
        &data_dir,
        BackupValidateInput {
            backup_id: record.id,
            passphrase: None,
        },
    )
    .await
    .map(|_| ())
}

#[tokio::test]
async fn a_backup_this_build_cannot_open_is_refused_before_a_restore() {
    validate_backup_after("SELECT 1;").await.unwrap();

    let newer = validate_backup_after(
        "INSERT INTO _sqlx_migrations (version, description, success, checksum, execution_time)
         VALUES (1000, 'from a newer app', 1, x'00', 0);",
    )
    .await
    .unwrap_err();
    assert!(newer.to_string().contains("newer version"), "{newer}");

    let too_old = validate_backup_after(
        "DELETE FROM _sqlx_migrations WHERE version > 31;
         UPDATE _sqlx_migrations SET version = 30;",
    )
    .await
    .unwrap_err();
    assert!(
        too_old.to_string().contains("before the first beta"),
        "{too_old}"
    );
}

async fn add_workspace(state: &AppState, name: &str) {
    workspace::workspace_create(
        &state.pool().await,
        CreateWorkspaceInput {
            name: name.to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();
}

async fn workspace_names(state: &AppState) -> Vec<String> {
    sqlx::query_scalar("SELECT name FROM workspaces ORDER BY name")
        .fetch_all(&state.pool().await)
        .await
        .unwrap()
}

fn restore_input(backup_id: &str, passphrase: Option<&str>) -> BackupRestoreInput {
    BackupRestoreInput {
        backup_id: backup_id.to_owned(),
        passphrase: passphrase.map(str::to_owned),
    }
}

#[tokio::test]
async fn a_restore_can_be_undone_with_its_safety_snapshot() {
    let dir = TempDirGuard::new("teambin-restore-undo-test");
    let state = AppState::for_tests(&dir.0).await;
    add_workspace(&state, "Before").await;
    let first = backup::backup_create(
        &state,
        BackupCreateInput {
            workspace_id: None,
            protection_mode: None,
            passphrase: None,
        },
    )
    .await
    .unwrap();
    add_workspace(&state, "Later").await;

    let report = backup::backup_restore(&state, restore_input(&first.id, None))
        .await
        .unwrap();
    assert_eq!(workspace_names(&state).await, ["Before"]);
    let listed: Vec<String> = backup::backup_list(&state.pool().await)
        .await
        .unwrap()
        .into_iter()
        .map(|record| record.id)
        .collect();
    assert!(listed.contains(&first.id), "the restored backup stays");
    assert!(listed.contains(&report.pre_restore_backup_id));

    backup::backup_restore(&state, restore_input(&report.pre_restore_backup_id, None))
        .await
        .unwrap();
    assert_eq!(workspace_names(&state).await, ["Before", "Later"]);
    state.pool().await.close().await;
}
