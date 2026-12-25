use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use std::path::{Component, Path, PathBuf};
use uuid::Uuid;

use crate::application::workspace::ensure_workspace;
use crate::domain::attachment_digest;
use crate::domain::types::{
    BackupCreateInput, BackupRecord, BackupRestoreInput, BackupRestoreReport, BackupValidateInput,
    BackupValidationReport,
};
use crate::error::AppError;
use crate::infrastructure::credentials::CredentialStore;
use crate::infrastructure::crypto::{
    decrypt_with_passphrase, decrypt_with_raw_key, encrypt_with_passphrase, encrypt_with_raw_key,
    generate_random_key, sha256_file,
};
use crate::state::AppState;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupAttachmentEntry {
    relative_path: String,
    sha256: String,
    size_bytes: u64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupManifest {
    version: u32,
    backup_id: String,
    workspace_id: Option<String>,
    created_at: String,
    database_sha256: String,
    attachments: Vec<BackupAttachmentEntry>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EncryptedAttachmentPayload {
    relative_path: String,
    content_base64: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EncryptedBackupBundle {
    manifest: BackupManifest,
    database_base64: String,
    attachments: Vec<EncryptedAttachmentPayload>,
}

fn validate_safe_relative_path(rel: &str) -> Result<PathBuf, AppError> {
    let path = Path::new(rel);
    if path.is_absolute() {
        return Err(AppError::InvalidInput(
            "unsafe absolute path in backup archive".to_owned(),
        ));
    }
    let mut clean = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Normal(part) => clean.push(part),
            _ => {
                return Err(AppError::InvalidInput(
                    "unsafe path component in backup archive".to_owned(),
                ))
            }
        }
    }
    if clean.as_os_str().is_empty() {
        return Err(AppError::InvalidInput(
            "empty path in backup archive".to_owned(),
        ));
    }
    Ok(clean)
}

fn collect_attachments(
    root: &Path,
    current: &Path,
    entries: &mut Vec<(String, PathBuf, String, u64)>,
) -> Result<(), AppError> {
    if !current.exists() {
        return Ok(());
    }
    for item in std::fs::read_dir(current).map_err(|err| AppError::Path(err.to_string()))? {
        let item = item.map_err(|err| AppError::Path(err.to_string()))?;
        let path = item.path();
        let file_name = item.file_name();
        if file_name.to_string_lossy().starts_with('.') {
            continue;
        }
        if path.is_dir() {
            collect_attachments(root, &path, entries)?;
        } else if path.is_file() {
            let rel = path
                .strip_prefix(root)
                .map_err(|err| AppError::Path(err.to_string()))?
                .to_string_lossy()
                .replace('\\', "/");
            let bytes = std::fs::read(&path).map_err(|err| AppError::Path(err.to_string()))?;
            let digest = attachment_digest(&bytes);
            entries.push((rel, path, digest, bytes.len() as u64));
        }
    }
    Ok(())
}

fn copy_verified_attachments(
    entries: &[(String, PathBuf, String, u64)],
    destination_root: &Path,
) -> Result<(), AppError> {
    std::fs::create_dir_all(destination_root).map_err(|err| AppError::Path(err.to_string()))?;
    for (rel, src_path, expected_sha, _) in entries {
        let safe_rel = validate_safe_relative_path(rel)?;
        let dst = destination_root.join(safe_rel);
        if let Some(parent) = dst.parent() {
            std::fs::create_dir_all(parent).map_err(|err| AppError::Path(err.to_string()))?;
        }
        let bytes = std::fs::read(src_path).map_err(|err| AppError::Path(err.to_string()))?;
        if attachment_digest(&bytes) != *expected_sha {
            return Err(AppError::InvalidInput(format!(
                "attachment checksum mismatch during backup copy: {rel}"
            )));
        }
        let tmp = dst.with_file_name(format!(".tmp-{}", Uuid::new_v4()));
        std::fs::write(&tmp, &bytes).map_err(|err| AppError::Path(err.to_string()))?;
        if let Err(err) = std::fs::rename(&tmp, &dst) {
            let _ = std::fs::remove_file(&tmp);
            return Err(AppError::Path(err.to_string()));
        }
    }
    Ok(())
}

async fn verify_sqlite_bytes(db_bytes: &[u8]) -> Result<String, AppError> {
    let temp_dir = std::env::temp_dir().join(format!("teambin-verify-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&temp_dir).map_err(|err| AppError::Path(err.to_string()))?;
    let temp_db = temp_dir.join("verify.sqlite3");
    std::fs::write(&temp_db, db_bytes).map_err(|err| AppError::Path(err.to_string()))?;

    let check_result = async {
        let pool = crate::state::open_sqlite_migration_pool(&temp_db).await?;
        let integrity = sqlx::query_scalar::<_, String>("PRAGMA integrity_check")
            .fetch_one(&pool)
            .await?;
        if integrity != "ok" {
            pool.close().await;
            return Err(AppError::InvalidInput(format!(
                "SQLite integrity_check failed: {integrity}"
            )));
        }
        let _: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM _sqlx_migrations")
            .fetch_one(&pool)
            .await?;
        // Migrate this copy first: a restore must not replace the live data
        // with a database that this build cannot open.
        let migrated = crate::state::run_migrations(&pool).await;
        pool.close().await;
        migrated?;
        Ok(integrity)
    }
    .await;

    let _ = std::fs::remove_dir_all(&temp_dir);
    check_result
}

pub async fn backup_create_with_paths(
    pool: &SqlitePool,
    credentials: &dyn CredentialStore,
    data_dir: &Path,
    attachments_dir: &Path,
    backups_dir: &Path,
    input: BackupCreateInput,
) -> Result<BackupRecord, AppError> {
    if let Some(workspace_id) = input.workspace_id.as_deref() {
        ensure_workspace(pool, workspace_id).await?;
    }
    let protection_mode = input
        .protection_mode
        .as_deref()
        .unwrap_or("plain")
        .trim()
        .to_owned();
    if !matches!(
        protection_mode.as_str(),
        "plain" | "passphrase" | "os_keychain"
    ) {
        return Err(AppError::InvalidInput(format!(
            "unsupported backup protection mode: {protection_mode}"
        )));
    }
    if protection_mode == "passphrase"
        && input
            .passphrase
            .as_deref()
            .is_none_or(|p| p.trim().is_empty())
    {
        return Err(AppError::InvalidInput(
            "passphrase is required for passphrase-encrypted backups".to_owned(),
        ));
    }

    let id = Uuid::new_v4().to_string();
    let created_at = Utc::now().to_rfc3339();
    std::fs::create_dir_all(backups_dir).map_err(|err| AppError::Path(err.to_string()))?;

    let staging_dir = backups_dir.join(format!(".staging-{id}"));
    std::fs::create_dir_all(&staging_dir).map_err(|err| AppError::Path(err.to_string()))?;
    let staging_db = staging_dir.join("teambin.sqlite3");

    let stage_result = async {
        sqlx::query("VACUUM INTO ?")
            .bind(staging_db.to_string_lossy().to_string())
            .execute(pool)
            .await?;

        let mut attachment_entries = Vec::new();
        collect_attachments(attachments_dir, attachments_dir, &mut attachment_entries)?;
        attachment_entries.sort_by(|a, b| a.0.cmp(&b.0));

        let database_sha256 = sha256_file(&staging_db)?;
        let manifest = BackupManifest {
            version: 1,
            backup_id: id.clone(),
            workspace_id: input.workspace_id.clone(),
            created_at: created_at.clone(),
            database_sha256: database_sha256.clone(),
            attachments: attachment_entries
                .iter()
                .map(|(rel, _, sha, size)| BackupAttachmentEntry {
                    relative_path: rel.clone(),
                    sha256: sha.clone(),
                    size_bytes: *size,
                })
                .collect(),
        };
        let manifest_bytes = serde_json::to_vec_pretty(&manifest)
            .map_err(|err| AppError::InvalidInput(err.to_string()))?;
        let manifest_sha256 = attachment_digest(&manifest_bytes);
        let attachment_count = attachment_entries.len() as i64;

        let (relative_path, encrypted_flag) = if protection_mode == "plain" {
            let final_dir = backups_dir.join(&id);
            std::fs::create_dir_all(&final_dir).map_err(|err| AppError::Path(err.to_string()))?;
            std::fs::rename(&staging_db, final_dir.join("teambin.sqlite3"))
                .map_err(|err| AppError::Path(err.to_string()))?;
            copy_verified_attachments(&attachment_entries, &final_dir.join("attachments"))?;
            std::fs::write(final_dir.join("manifest.json"), &manifest_bytes)
                .map_err(|err| AppError::Path(err.to_string()))?;
            let rel = final_dir
                .strip_prefix(data_dir)
                .unwrap_or(&final_dir)
                .to_string_lossy()
                .to_string();
            (rel, 0i64)
        } else {
            let db_bytes =
                std::fs::read(&staging_db).map_err(|err| AppError::Path(err.to_string()))?;
            let mut attachment_payloads = Vec::with_capacity(attachment_entries.len());
            for (rel, path, _, _) in &attachment_entries {
                let bytes = std::fs::read(path).map_err(|err| AppError::Path(err.to_string()))?;
                attachment_payloads.push(EncryptedAttachmentPayload {
                    relative_path: rel.clone(),
                    content_base64: BASE64.encode(&bytes),
                });
            }
            let bundle = EncryptedBackupBundle {
                manifest,
                database_base64: BASE64.encode(&db_bytes),
                attachments: attachment_payloads,
            };
            let bundle_bytes = serde_json::to_vec(&bundle)
                .map_err(|err| AppError::InvalidInput(err.to_string()))?;

            let encrypted_blob = if protection_mode == "passphrase" {
                let passphrase = input.passphrase.as_deref().unwrap_or_default();
                encrypt_with_passphrase(&bundle_bytes, passphrase)?
            } else {
                let key = generate_random_key()?;
                let key_b64 = BASE64.encode(key);
                credentials.set_secret(&format!("backup-key:{id}"), &key_b64)?;
                encrypt_with_raw_key(&bundle_bytes, &key)?
            };

            let archive_path = backups_dir.join(format!("{id}.tpbackup"));
            let tmp_archive = backups_dir.join(format!(".tmp-{id}.tpbackup"));
            std::fs::write(&tmp_archive, &encrypted_blob)
                .map_err(|err| AppError::Path(err.to_string()))?;
            if let Err(err) = std::fs::rename(&tmp_archive, &archive_path) {
                let _ = std::fs::remove_file(&tmp_archive);
                return Err(AppError::Path(err.to_string()));
            }
            let rel = archive_path
                .strip_prefix(data_dir)
                .unwrap_or(&archive_path)
                .to_string_lossy()
                .to_string();
            (rel, 1i64)
        };

        Ok::<_, AppError>((
            relative_path,
            database_sha256,
            attachment_count,
            encrypted_flag,
            manifest_sha256,
        ))
    }
    .await;

    let _ = std::fs::remove_dir_all(&staging_dir);
    let (relative_path, database_sha256, attachment_count, encrypted_flag, manifest_sha256) =
        stage_result?;

    let record = BackupRecord {
        id,
        workspace_id: input.workspace_id,
        backup_path: relative_path,
        database_sha256,
        attachment_count,
        protection_mode,
        encrypted: encrypted_flag,
        manifest_sha256: Some(manifest_sha256),
        created_at,
    };
    record_backup(pool, &record).await?;
    Ok(record)
}

/// Adds a backup to the list. A backup that is listed already stays as it is,
/// and a workspace that this database does not have is left out.
async fn record_backup(pool: &SqlitePool, record: &BackupRecord) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO backup_records
         (id, workspace_id, backup_path, database_sha256, attachment_count,
          protection_mode, encrypted, manifest_sha256, created_at)
         VALUES (?, (SELECT id FROM workspaces WHERE id = ?), ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO NOTHING",
    )
    .bind(&record.id)
    .bind(&record.workspace_id)
    .bind(&record.backup_path)
    .bind(&record.database_sha256)
    .bind(record.attachment_count)
    .bind(&record.protection_mode)
    .bind(record.encrypted)
    .bind(&record.manifest_sha256)
    .bind(&record.created_at)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn backup_create(
    state: &AppState,
    input: BackupCreateInput,
) -> Result<BackupRecord, AppError> {
    let pool = state.pool().await;
    backup_create_with_paths(
        &pool,
        state.credential_store.as_ref(),
        &state.data_dir,
        &state.attachments_dir,
        &state.backups_dir,
        input,
    )
    .await
}

pub async fn backup_list(pool: &SqlitePool) -> Result<Vec<BackupRecord>, AppError> {
    Ok(sqlx::query_as::<_, BackupRecord>(
        "SELECT id, workspace_id, backup_path, database_sha256, attachment_count,
                protection_mode, encrypted, manifest_sha256, created_at
         FROM backup_records ORDER BY created_at DESC LIMIT 100",
    )
    .fetch_all(pool)
    .await?)
}

struct VerifiedBackupPayload {
    record: BackupRecord,
    db_bytes: Vec<u8>,
    attachments: Vec<(PathBuf, Vec<u8>)>,
    integrity_check: String,
}

async fn load_and_verify_backup(
    pool: &SqlitePool,
    credentials: &dyn CredentialStore,
    data_dir: &Path,
    backup_id: &str,
    passphrase: Option<&str>,
) -> Result<VerifiedBackupPayload, AppError> {
    let record = sqlx::query_as::<_, BackupRecord>(
        "SELECT id, workspace_id, backup_path, database_sha256, attachment_count,
                protection_mode, encrypted, manifest_sha256, created_at
         FROM backup_records WHERE id = ?",
    )
    .bind(backup_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("backup", backup_id))?;

    let backup_location = data_dir.join(&record.backup_path);
    if !backup_location.exists() {
        return Err(AppError::not_found("backup", &record.id));
    }

    let (db_bytes, attachments, manifest_opt): (
        Vec<u8>,
        Vec<(PathBuf, Vec<u8>, Option<String>)>,
        Option<BackupManifest>,
    ) = if record.encrypted == 1 {
        let blob =
            std::fs::read(&backup_location).map_err(|err| AppError::Path(err.to_string()))?;
        let bundle_bytes = match record.protection_mode.as_str() {
            "passphrase" => {
                let pass = passphrase.ok_or_else(|| {
                    AppError::InvalidInput(
                        "passphrase is required to decrypt this backup".to_owned(),
                    )
                })?;
                decrypt_with_passphrase(&blob, pass)?
            }
            "os_keychain" => {
                let key_b64 = credentials.get_secret(&format!("backup-key:{}", record.id))?;
                let key_vec = BASE64
                    .decode(key_b64.trim())
                    .map_err(|_| AppError::Credential)?;
                let key: [u8; 32] = key_vec.try_into().map_err(|_| AppError::Credential)?;
                decrypt_with_raw_key(&blob, &key)?
            }
            other => {
                return Err(AppError::InvalidInput(format!(
                    "unsupported backup protection mode: {other}"
                )))
            }
        };
        let bundle: EncryptedBackupBundle = serde_json::from_slice(&bundle_bytes)
            .map_err(|err| AppError::InvalidInput(format!("corrupted backup bundle: {err}")))?;
        let db_bytes = BASE64
            .decode(&bundle.database_base64)
            .map_err(|_| AppError::invalid("errors.invalid.backupCorrupted"))?;
        let mut att_list = Vec::with_capacity(bundle.attachments.len());
        for att in bundle.attachments {
            let safe_rel = validate_safe_relative_path(&att.relative_path)?;
            let bytes = BASE64
                .decode(&att.content_base64)
                .map_err(|_| AppError::invalid("errors.invalid.backupCorrupted"))?;
            let expected = bundle
                .manifest
                .attachments
                .iter()
                .find(|entry| entry.relative_path == att.relative_path)
                .map(|entry| entry.sha256.clone());
            att_list.push((safe_rel, bytes, expected));
        }
        (db_bytes, att_list, Some(bundle.manifest))
    } else {
        let db_path = backup_location.join("teambin.sqlite3");
        let db_bytes = std::fs::read(&db_path).map_err(|err| AppError::Path(err.to_string()))?;
        let manifest_path = backup_location.join("manifest.json");
        let manifest_opt = if manifest_path.is_file() {
            let m_bytes =
                std::fs::read(&manifest_path).map_err(|err| AppError::Path(err.to_string()))?;
            if let Some(expected_manifest_sha) = record.manifest_sha256.as_deref() {
                if attachment_digest(&m_bytes) != expected_manifest_sha {
                    return Err(AppError::InvalidInput(
                        "backup manifest checksum mismatch".to_owned(),
                    ));
                }
            }
            Some(
                serde_json::from_slice::<BackupManifest>(&m_bytes).map_err(|err| {
                    AppError::InvalidInput(format!("invalid backup manifest: {err}"))
                })?,
            )
        } else {
            None
        };

        let att_root = backup_location.join("attachments");
        let mut raw_entries = Vec::new();
        collect_attachments(&att_root, &att_root, &mut raw_entries)?;
        let mut att_list = Vec::with_capacity(raw_entries.len());
        for (rel, path, _, _) in raw_entries {
            let safe_rel = validate_safe_relative_path(&rel)?;
            let bytes = std::fs::read(&path).map_err(|err| AppError::Path(err.to_string()))?;
            let expected = manifest_opt.as_ref().and_then(|manifest| {
                manifest
                    .attachments
                    .iter()
                    .find(|entry| entry.relative_path == rel)
                    .map(|entry| entry.sha256.clone())
            });
            att_list.push((safe_rel, bytes, expected));
        }
        (db_bytes, att_list, manifest_opt)
    };

    if attachment_digest(&db_bytes) != record.database_sha256 {
        return Err(AppError::InvalidInput(
            "backup database checksum mismatch".to_owned(),
        ));
    }
    if let Some(manifest) = &manifest_opt {
        if manifest.database_sha256 != record.database_sha256 {
            return Err(AppError::InvalidInput(
                "backup manifest database checksum mismatch".to_owned(),
            ));
        }
        if manifest.attachments.len() != attachments.len() {
            return Err(AppError::InvalidInput(
                "backup attachment count does not match manifest".to_owned(),
            ));
        }
    }
    if attachments.len() as i64 != record.attachment_count {
        return Err(AppError::InvalidInput(
            "backup attachment count mismatch".to_owned(),
        ));
    }

    let mut verified_attachments = Vec::with_capacity(attachments.len());
    for (rel_path, bytes, expected_sha) in attachments {
        let actual_sha = attachment_digest(&bytes);
        if let Some(expected) = expected_sha {
            if actual_sha != expected {
                return Err(AppError::InvalidInput(format!(
                    "backup attachment checksum mismatch: {}",
                    rel_path.display()
                )));
            }
        }
        if let Some(file_name) = rel_path.file_name().and_then(|v| v.to_str()) {
            if file_name != actual_sha {
                return Err(AppError::InvalidInput(format!(
                    "content-addressed attachment hash mismatch for {}",
                    rel_path.display()
                )));
            }
        }
        verified_attachments.push((rel_path, bytes));
    }

    let integrity_check = verify_sqlite_bytes(&db_bytes).await?;

    Ok(VerifiedBackupPayload {
        record,
        db_bytes,
        attachments: verified_attachments,
        integrity_check,
    })
}

pub async fn backup_validate_with_paths(
    pool: &SqlitePool,
    credentials: &dyn CredentialStore,
    data_dir: &Path,
    input: BackupValidateInput,
) -> Result<BackupValidationReport, AppError> {
    let payload = load_and_verify_backup(
        pool,
        credentials,
        data_dir,
        &input.backup_id,
        input.passphrase.as_deref(),
    )
    .await?;
    Ok(BackupValidationReport {
        verified_attachments: payload.attachments.len() as i64,
        integrity_check: payload.integrity_check,
        record: payload.record,
        valid: true,
    })
}

pub async fn backup_validate(
    state: &AppState,
    input: BackupValidateInput,
) -> Result<BackupValidationReport, AppError> {
    let pool = state.pool().await;
    backup_validate_with_paths(
        &pool,
        state.credential_store.as_ref(),
        &state.data_dir,
        input,
    )
    .await
}

pub async fn backup_restore(
    state: &AppState,
    input: BackupRestoreInput,
) -> Result<BackupRestoreReport, AppError> {
    let pool = state.pool().await;
    // 1. Validate the entire backup before modifying any live file.
    let payload = load_and_verify_backup(
        &pool,
        state.credential_store.as_ref(),
        &state.data_dir,
        &input.backup_id,
        input.passphrase.as_deref(),
    )
    .await?;

    // 2. Create a pre-restore safety snapshot of current live state.
    let pre_restore = backup_create_with_paths(
        &pool,
        state.credential_store.as_ref(),
        &state.data_dir,
        &state.attachments_dir,
        &state.backups_dir,
        BackupCreateInput {
            workspace_id: None,
            protection_mode: Some("plain".to_owned()),
            passphrase: None,
        },
    )
    .await?;
    let known_backups = backup_list(&pool).await?;
    drop(pool);

    // 3. Atomically swap database and verified attachments while holding exclusive pool write lock.
    let db_bytes = payload.db_bytes;
    let attachments = payload.attachments;
    let restored_attachments = attachments.len() as i64;
    let schema_version = state
        .swap_pool_for_restore(|| async {
            let temp_db = state
                .data_dir
                .join(format!(".restore-db-{}.sqlite3", Uuid::new_v4()));
            std::fs::write(&temp_db, &db_bytes).map_err(|err| AppError::Path(err.to_string()))?;

            let temp_att_dir = state
                .data_dir
                .join(format!(".restore-att-{}", Uuid::new_v4()));
            std::fs::create_dir_all(&temp_att_dir)
                .map_err(|err| AppError::Path(err.to_string()))?;
            for (rel_path, bytes) in &attachments {
                let dst = temp_att_dir.join(rel_path);
                if let Some(parent) = dst.parent() {
                    std::fs::create_dir_all(parent)
                        .map_err(|err| AppError::Path(err.to_string()))?;
                }
                std::fs::write(&dst, bytes).map_err(|err| AppError::Path(err.to_string()))?;
            }

            // Remove stale WAL/SHM sidecars before swapping the SQLite file.
            let wal = PathBuf::from(format!("{}-wal", state.database_path.display()));
            let shm = PathBuf::from(format!("{}-shm", state.database_path.display()));
            let _ = std::fs::remove_file(&wal);
            let _ = std::fs::remove_file(&shm);

            if let Err(err) = std::fs::rename(&temp_db, &state.database_path) {
                let _ = std::fs::remove_file(&temp_db);
                let _ = std::fs::remove_dir_all(&temp_att_dir);
                return Err(AppError::Path(err.to_string()));
            }
            if state.attachments_dir.exists() {
                std::fs::remove_dir_all(&state.attachments_dir)
                    .map_err(|err| AppError::Path(err.to_string()))?;
            }
            std::fs::rename(&temp_att_dir, &state.attachments_dir)
                .map_err(|err| AppError::Path(err.to_string()))?;
            Ok(())
        })
        .await?;

    // 4. The list of backups is part of the database that was just replaced.
    // Without this, the snapshot from step 2 could not be found again.
    let pool = state.pool().await;
    for record in &known_backups {
        record_backup(&pool, record).await?;
    }

    Ok(BackupRestoreReport {
        restored_backup_id: payload.record.id,
        pre_restore_backup_id: pre_restore.id,
        restored_attachments,
        schema_version,
    })
}
