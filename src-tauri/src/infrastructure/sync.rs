#![allow(dead_code)]
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use chrono::Utc;
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use sqlx::{Column, Connection, Row, SqlitePool, TypeInfo, ValueRef};
use uuid::Uuid;

use crate::domain::sync::{
    SyncApplyReport, SyncBatch, SyncDeltaRecord, SyncDeviceInfo, SyncOperation, SyncP2pMode,
    SyncPeerConnectionState, SyncPeerView,
};
use crate::error::AppError;
use crate::infrastructure::crypto::{
    decrypt_with_raw_key, encrypt_with_raw_key, generate_random_key,
};

pub const SYNCED_TABLES: &[&str] = &[
    "workspaces",
    "teams",
    "people",
    "checklist_templates",
    "task_templates",
    "checklist_instances",
    "task_instances",
    "task_events",
    "postponement_events",
    "observations",
    "reviews",
    "evidence",
    "follow_up_actions",
    "follow_up_updates",
    "task_labels",
    "jira_connections",
    "jira_projects",
    "jira_users",
    "jira_issues",
    "jira_issue_links",
    "jira_status_mappings",
    "task_jira_links",
    "calendar_connections",
    "calendar_events",
    "meeting_notes",
    "one_on_one_cadences",
    "one_on_one_analyses",
    "competencies",
    "one_on_one_scores",
    "post_mortems",
    "meeting_attachments",
    "person_time_off",
    "workspace_holidays",
    "person_work_schedules",
    "person_hour_leave",
    "person_location_plans",
    "person_work_locations",
    "workspace_preferences",
    "kpi_definitions",
    "analytics_settings",
    "notifications",
    "notification_group_preferences",
];

// ---------------------------------------------------------------------------
// Secret sealing at rest
//
// Sync secrets (the device's iroh private key, per-peer shared secrets, pending
// pairing secrets, and the relay token) are stored in SQLite sealed with
// AES-256-GCM. The sealing key lives in the encrypted credential vault, not in
// the database, so database copies and plain backups only contain ciphertext.
// ---------------------------------------------------------------------------

/// Credential-store key under which the sync sealing key is kept.
pub const SECRET_SEALING_KEY_CREDENTIAL: &str = "sync-secret-sealing-key";
const SEALED_PREFIX: &str = "sealed:v1:";

static SECRET_SEALING_KEY: OnceLock<[u8; 32]> = OnceLock::new();

/// Installs the process-wide sealing key. Called once during app start-up
/// before any sync service runs; later calls are ignored.
pub fn install_secret_sealing_key(key: [u8; 32]) {
    let _ = SECRET_SEALING_KEY.set(key);
}

fn secret_sealing_key() -> Result<&'static [u8; 32], AppError> {
    SECRET_SEALING_KEY.get().ok_or(AppError::Credential)
}

pub fn is_sealed_secret(stored: &str) -> bool {
    stored.starts_with(SEALED_PREFIX)
}

pub fn seal_secret(plaintext: &str) -> Result<String, AppError> {
    let blob = encrypt_with_raw_key(plaintext.as_bytes(), secret_sealing_key()?)?;
    Ok(format!("{SEALED_PREFIX}{}", BASE64.encode(blob)))
}

/// Opens a sealed value. Values written before sealing was introduced are
/// returned unchanged; `seal_legacy_sync_secrets` converts them at start-up.
pub fn open_secret(stored: &str) -> Result<String, AppError> {
    let Some(encoded) = stored.strip_prefix(SEALED_PREFIX) else {
        return Ok(stored.to_owned());
    };
    let blob = BASE64.decode(encoded).map_err(|_| AppError::Credential)?;
    let plaintext = decrypt_with_raw_key(&blob, secret_sealing_key()?)?;
    String::from_utf8(plaintext).map_err(|_| AppError::Credential)
}

/// Seals any sync secrets still stored as plaintext (databases created before
/// sealing, or restored from such a backup). Returns the number of values sealed.
pub async fn seal_legacy_sync_secrets(pool: &SqlitePool) -> Result<u64, AppError> {
    let mut sealed = 0_u64;
    let mut tx = pool.begin().await?;

    let device =
        sqlx::query("SELECT p2p_secret_key_hex, relay_token FROM sync_device_state WHERE id = 1")
            .fetch_optional(&mut *tx)
            .await?;
    if let Some(row) = device {
        for column in ["p2p_secret_key_hex", "relay_token"] {
            let value: Option<String> = row.try_get(column)?;
            if let Some(value) = value.filter(|v| !v.is_empty() && !is_sealed_secret(v)) {
                // `column` comes from the fixed array above, never from input.
                sqlx::query(sqlx::AssertSqlSafe(format!(
                    "UPDATE sync_device_state SET {column} = ? WHERE id = 1"
                )))
                .bind(seal_secret(&value)?)
                .execute(&mut *tx)
                .await?;
                sealed += 1;
            }
        }
    }

    let peers: Vec<(String, String)> =
        sqlx::query_as("SELECT peer_device_id, shared_secret_hex FROM sync_peers")
            .fetch_all(&mut *tx)
            .await?;
    for (peer_device_id, secret) in peers {
        if !is_sealed_secret(&secret) {
            sqlx::query("UPDATE sync_peers SET shared_secret_hex = ? WHERE peer_device_id = ?")
                .bind(seal_secret(&secret)?)
                .bind(&peer_device_id)
                .execute(&mut *tx)
                .await?;
            sealed += 1;
        }
    }

    let pending: Vec<String> =
        sqlx::query_scalar("SELECT shared_secret_hex FROM sync_pending_pairings")
            .fetch_all(&mut *tx)
            .await?;
    for secret in pending {
        if !is_sealed_secret(&secret) {
            sqlx::query(
                "UPDATE sync_pending_pairings SET shared_secret_hex = ? WHERE shared_secret_hex = ?",
            )
            .bind(seal_secret(&secret)?)
            .bind(&secret)
            .execute(&mut *tx)
            .await?;
            sealed += 1;
        }
    }

    tx.commit().await?;
    Ok(sealed)
}

fn is_synced_table(name: &str) -> bool {
    SYNCED_TABLES.contains(&name)
}

fn is_append_only_table(name: &str) -> bool {
    matches!(
        name,
        "task_events" | "postponement_events" | "follow_up_updates"
    )
}

pub fn current_platform() -> &'static str {
    #[cfg(target_os = "android")]
    {
        "android"
    }
    #[cfg(target_os = "ios")]
    {
        "ios"
    }
    #[cfg(target_os = "macos")]
    {
        "macos"
    }
    #[cfg(target_os = "windows")]
    {
        "windows"
    }
    #[cfg(target_os = "linux")]
    {
        "linux"
    }
}

fn p2p_endpoint_id_from_secret_hex(secret_hex: &str) -> Result<String, AppError> {
    let bytes = decode_hex_key(secret_hex)?;
    Ok(iroh::SecretKey::from_bytes(&bytes).public().to_string())
}

/// Stands in for a device whose host name cannot be read.
pub const GENERIC_DEVICE_NAME: &str = "TeamBin Device";
const MAX_DEVICE_NAME_CHARS: usize = 60;

fn clean_device_name(raw: &str) -> Option<String> {
    let name: String = raw
        .chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .trim()
        .chars()
        .take(MAX_DEVICE_NAME_CHARS)
        .collect();
    (!name.is_empty()).then_some(name)
}

fn command_output(program: &str, args: &[&str]) -> Option<String> {
    let output = std::process::Command::new(program)
        .args(args)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    clean_device_name(&String::from_utf8_lossy(&output.stdout))
}

fn detect_host_device_name() -> Option<String> {
    #[cfg(target_os = "android")]
    {
        let model = command_output("getprop", &["ro.product.model"])?;
        let maker = command_output("getprop", &["ro.product.manufacturer"]).unwrap_or_default();
        if maker.is_empty() || model.to_lowercase().starts_with(&maker.to_lowercase()) {
            return Some(model);
        }
        let mut maker_chars = maker.chars();
        let maker = maker_chars
            .next()
            .map(|c| c.to_uppercase().chain(maker_chars).collect::<String>())
            .unwrap_or_default();
        return clean_device_name(&format!("{maker} {model}"));
    }
    #[cfg(target_os = "macos")]
    {
        return command_output("scutil", &["--get", "ComputerName"])
            .or_else(|| command_output("hostname", &["-s"]));
    }
    #[cfg(target_os = "windows")]
    {
        return std::env::var("COMPUTERNAME")
            .ok()
            .and_then(|n| clean_device_name(&n));
    }
    #[cfg(target_os = "linux")]
    {
        return std::fs::read_to_string("/etc/hostname")
            .ok()
            .and_then(|n| clean_device_name(&n))
            .or_else(|| command_output("hostname", &[]));
    }
    #[allow(unreachable_code)]
    None
}

/// A recognisable default name for this device (computer name on desktop,
/// manufacturer and model on Android), falling back to the generic label.
pub fn default_device_name() -> String {
    static NAME: OnceLock<String> = OnceLock::new();
    NAME.get_or_init(|| detect_host_device_name().unwrap_or_else(|| GENERIC_DEVICE_NAME.to_owned()))
        .clone()
}

/// Callers that pass the generic label get the derived host name instead;
/// an explicit name (tests, onboarding) is kept as given.
fn resolve_default_name(requested: &str) -> String {
    if requested == GENERIC_DEVICE_NAME {
        default_device_name()
    } else {
        requested.to_owned()
    }
}

/// Renames this device. Paired devices pick up the new name on the next sync.
pub async fn rename_device(pool: &SqlitePool, name: &str) -> Result<String, AppError> {
    let name =
        clean_device_name(name).ok_or_else(|| AppError::invalid("errors.invalid.deviceName"))?;
    let _ = ensure_device_identity(pool, GENERIC_DEVICE_NAME).await?;
    sqlx::query("UPDATE sync_device_state SET device_name = ? WHERE id = 1")
        .bind(&name)
        .execute(pool)
        .await?;
    Ok(name)
}

/// Gives this database a fresh sync identity. Used when the database was
/// copied from another device (a restored backup), so the two installations
/// no longer claim to be the same device. Pairings belonged to the original
/// device, so they are deactivated (kept, not deleted) and must be redone;
/// user data is untouched.
pub async fn reset_device_identity(pool: &SqlitePool) -> Result<(), AppError> {
    let mut tx = pool.begin().await?;
    sqlx::query(
        "UPDATE sync_device_state
         SET device_id = ?, device_name = ?, platform = ?, p2p_secret_key_hex = NULL
         WHERE id = 1",
    )
    .bind(Uuid::new_v4().to_string())
    .bind(default_device_name())
    .bind(current_platform())
    .execute(&mut *tx)
    .await?;
    sqlx::query("UPDATE sync_peers SET revoked = 1")
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM sync_pending_pairings")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// Detects a database that carries another installation's sync identity and
/// re-keys it. `marker_path` is a small file outside the database recording
/// which device id belongs to this installation. Returns `true` when the
/// identity was reset.
pub async fn reconcile_device_identity(
    pool: &SqlitePool,
    marker_path: &Path,
) -> Result<bool, AppError> {
    let device = ensure_device_identity(pool, GENERIC_DEVICE_NAME).await?;
    let marker = std::fs::read_to_string(marker_path)
        .ok()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty());
    let cloned = match marker.as_deref() {
        Some(owned_id) => owned_id != device.device_id,
        // No marker yet (first run with this check): only a platform
        // mismatch proves the database came from another device.
        None => device.platform != current_platform(),
    };
    let mut reset = false;
    let device_id = if cloned {
        reset_device_identity(pool).await?;
        reset = true;
        ensure_device_identity(pool, GENERIC_DEVICE_NAME)
            .await?
            .device_id
    } else {
        device.device_id
    };
    if marker.as_deref() != Some(device_id.as_str()) {
        std::fs::write(marker_path, &device_id).map_err(|e| AppError::Path(e.to_string()))?;
    }
    Ok(reset)
}

// ---------------------------------------------------------------------------
// Safety snapshots before remote data is applied
// ---------------------------------------------------------------------------

static SAFETY_BACKUP_DIR: OnceLock<PathBuf> = OnceLock::new();
static LAST_SAFETY_SNAPSHOT: Mutex<Option<std::time::Instant>> = Mutex::new(None);
const SAFETY_SNAPSHOT_PREFIX: &str = "pre-sync-";
const SAFETY_SNAPSHOTS_KEPT: usize = 5;
const SAFETY_SNAPSHOT_INTERVAL: std::time::Duration = std::time::Duration::from_secs(24 * 3600);

/// Enables automatic snapshots of the local database before synced data is
/// written into it. Called once at start-up with the app's backups folder.
pub fn install_safety_backup_dir(dir: PathBuf) {
    let _ = SAFETY_BACKUP_DIR.set(dir);
}

/// Takes a full copy of the database before changes from `source_device_id`
/// are applied, when this is the first sync with that device or no snapshot
/// was taken in the last day. Keeps the newest few snapshots.
async fn snapshot_before_remote_apply(pool: &SqlitePool, source_device_id: &str) {
    let Some(dir) = SAFETY_BACKUP_DIR.get() else {
        return;
    };
    let first_sync: bool = sqlx::query_scalar(
        "SELECT last_synced_at IS NULL FROM sync_peers WHERE peer_device_id = ?",
    )
    .bind(source_device_id)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten()
    .unwrap_or(false);
    let recent = LAST_SAFETY_SNAPSHOT
        .lock()
        .ok()
        .and_then(|g| *g)
        .is_some_and(|at| at.elapsed() < SAFETY_SNAPSHOT_INTERVAL);
    if recent && !first_sync {
        return;
    }
    if write_safety_snapshot(pool, dir).await.is_some() {
        if let Ok(mut guard) = LAST_SAFETY_SNAPSHOT.lock() {
            *guard = Some(std::time::Instant::now());
        }
    }
}

/// Copies the whole database into `<dir>/pre-sync-<time>/teambin.sqlite3`
/// and keeps only the newest few such folders. Returns the copy's path.
pub(crate) async fn write_safety_snapshot(pool: &SqlitePool, dir: &Path) -> Option<PathBuf> {
    let stamp = Utc::now().format("%Y%m%dT%H%M%S%.3fZ").to_string();
    let target_dir = dir.join(format!("{SAFETY_SNAPSHOT_PREFIX}{stamp}"));
    std::fs::create_dir_all(&target_dir).ok()?;
    let target = target_dir.join("teambin.sqlite3");
    let ok = sqlx::query("VACUUM INTO ?")
        .bind(target.to_string_lossy().to_string())
        .execute(pool)
        .await
        .is_ok();
    if !ok {
        let _ = std::fs::remove_dir_all(&target_dir);
        return None;
    }
    // Rotate: only folders this function created are ever removed.
    if let Ok(entries) = std::fs::read_dir(dir) {
        let mut snapshots: Vec<PathBuf> = entries
            .flatten()
            .filter(|e| {
                e.file_name()
                    .to_str()
                    .is_some_and(|n| n.starts_with(SAFETY_SNAPSHOT_PREFIX))
            })
            .map(|e| e.path())
            .collect();
        snapshots.sort();
        let excess = snapshots.len().saturating_sub(SAFETY_SNAPSHOTS_KEPT);
        for old in snapshots.into_iter().take(excess) {
            let _ = std::fs::remove_dir_all(old);
        }
    }
    Some(target)
}

pub async fn ensure_device_identity(
    pool: &SqlitePool,
    default_name: &str,
) -> Result<SyncDeviceInfo, AppError> {
    let existing = sqlx::query(
        "SELECT device_id, device_name, platform, relay_url, relay_token,
                p2p_secret_key_hex, p2p_mode
         FROM sync_device_state WHERE id = 1",
    )
    .fetch_optional(pool)
    .await?;

    if let Some(row) = existing {
        let relay_token: Option<String> = row.try_get("relay_token")?;
        let stored_secret: Option<String> = row.try_get("p2p_secret_key_hex")?;
        // A missing, corrupt, or unreadable key (for example a database restored
        // on another device without its vault) gets a fresh P2P identity.
        let mut secret_hex = stored_secret
            .as_deref()
            .and_then(|s| open_secret(s).ok())
            .filter(|s| decode_hex_key(s).is_ok());
        if secret_hex.is_none() {
            let generated = encode_hex(&generate_random_key()?);
            sqlx::query("UPDATE sync_device_state SET p2p_secret_key_hex = ? WHERE id = 1")
                .bind(seal_secret(&generated)?)
                .execute(pool)
                .await?;
            secret_hex = Some(generated);
        }
        let p2p_endpoint_id = secret_hex
            .as_deref()
            .and_then(|s| p2p_endpoint_id_from_secret_hex(s).ok());
        let p2p_mode_raw: String = row.try_get("p2p_mode")?;
        let mut device_name: String = row.try_get("device_name")?;
        // Devices created before names were derived all share the generic
        // label; give them a recognisable one (the user can still rename).
        if device_name == GENERIC_DEVICE_NAME {
            let derived = resolve_default_name(default_name);
            if derived != GENERIC_DEVICE_NAME {
                sqlx::query("UPDATE sync_device_state SET device_name = ? WHERE id = 1")
                    .bind(&derived)
                    .execute(pool)
                    .await?;
                device_name = derived;
            }
        }
        return Ok(SyncDeviceInfo {
            device_id: row.try_get("device_id")?,
            device_name,
            platform: row.try_get("platform")?,
            relay_url: row.try_get("relay_url")?,
            has_relay_token: relay_token.as_deref().is_some_and(|t| !t.is_empty()),
            lan_port: None,
            p2p_endpoint_id,
            p2p_mode: SyncP2pMode::from_db_str(&p2p_mode_raw),
        });
    }

    let default_name = resolve_default_name(default_name);
    let default_name = default_name.as_str();
    let device_id = Uuid::new_v4().to_string();
    let platform = current_platform().to_string();
    let now = Utc::now().to_rfc3339();
    let secret_hex = encode_hex(&generate_random_key()?);
    let p2p_endpoint_id = p2p_endpoint_id_from_secret_hex(&secret_hex)?;
    let p2p_mode = SyncP2pMode::default();
    sqlx::query(
        "INSERT INTO sync_device_state (
            id, device_id, device_name, platform, p2p_secret_key_hex, p2p_mode, created_at
         ) VALUES (1, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&device_id)
    .bind(default_name)
    .bind(&platform)
    .bind(seal_secret(&secret_hex)?)
    .bind(p2p_mode.as_str())
    .bind(&now)
    .execute(pool)
    .await?;

    Ok(SyncDeviceInfo {
        device_id,
        device_name: default_name.to_string(),
        platform,
        relay_url: None,
        has_relay_token: false,
        lan_port: None,
        p2p_endpoint_id: Some(p2p_endpoint_id),
        p2p_mode,
    })
}

pub async fn get_p2p_identity(
    pool: &SqlitePool,
) -> Result<(iroh::SecretKey, SyncP2pMode), AppError> {
    let _ = ensure_device_identity(pool, "TeamBin Device").await?;
    let row =
        sqlx::query("SELECT p2p_secret_key_hex, p2p_mode FROM sync_device_state WHERE id = 1")
            .fetch_one(pool)
            .await?;
    let stored_secret: String = row.try_get("p2p_secret_key_hex")?;
    let mode_raw: String = row.try_get("p2p_mode")?;
    let bytes = decode_hex_key(&open_secret(&stored_secret)?)?;
    Ok((
        iroh::SecretKey::from_bytes(&bytes),
        SyncP2pMode::from_db_str(&mode_raw),
    ))
}

pub async fn save_p2p_mode(pool: &SqlitePool, mode: SyncP2pMode) -> Result<(), AppError> {
    let _ = ensure_device_identity(pool, "TeamBin Device").await?;
    sqlx::query("UPDATE sync_device_state SET p2p_mode = ? WHERE id = 1")
        .bind(mode.as_str())
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn get_relay_credentials(
    pool: &SqlitePool,
) -> Result<(Option<String>, Option<String>), AppError> {
    let row = sqlx::query("SELECT relay_url, relay_token FROM sync_device_state WHERE id = 1")
        .fetch_optional(pool)
        .await?;
    let Some(row) = row else {
        return Ok((None, None));
    };
    let stored_token: Option<String> = row.try_get("relay_token")?;
    // An unreadable token is treated as not configured rather than failing sync.
    let relay_token = stored_token.and_then(|t| open_secret(&t).ok());
    Ok((row.try_get("relay_url")?, relay_token))
}

pub async fn save_relay_config(
    pool: &SqlitePool,
    relay_url: Option<&str>,
    relay_token: Option<&str>,
) -> Result<(), AppError> {
    let cleaned_url = relay_url
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.trim_end_matches('/').to_string());
    let cleaned_token = relay_token
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(seal_secret)
        .transpose()?;

    sqlx::query("UPDATE sync_device_state SET relay_url = ?, relay_token = ? WHERE id = 1")
        .bind(cleaned_url)
        .bind(cleaned_token)
        .execute(pool)
        .await?;
    Ok(())
}

/// Number of queued changes that at least one active peer has not received yet.
pub async fn pending_changes_count(pool: &SqlitePool) -> Result<i64, AppError> {
    let count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM sync_changelog
         WHERE seq > COALESCE((SELECT MIN(last_pushed_seq) FROM sync_peers WHERE revoked = 0), 0)",
    )
    .fetch_one(pool)
    .await?;
    Ok(count)
}

fn sync_hlc_now() -> String {
    Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// Records each row's latest queued local change (up to `up_to_seq`) as its
/// version in `sync_row_versions`, so LWW still sees local edits once their
/// queue entries are cleared, and incoming older remote changes cannot
/// overwrite newer local ones.
async fn fold_changelog_into_row_versions(
    conn: &mut sqlx::SqliteConnection,
    up_to_seq: i64,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO sync_row_versions (table_name, row_id, last_hlc_utc, last_device_id, deleted)
         SELECT c.table_name, c.row_id, c.hlc_utc, c.origin_device_id,
                CASE c.operation WHEN 'delete' THEN 1 ELSE 0 END
         FROM sync_changelog c
         WHERE c.seq <= ?
           AND c.seq = (SELECT MAX(c2.seq) FROM sync_changelog c2
                        WHERE c2.table_name = c.table_name AND c2.row_id = c.row_id
                          AND c2.seq <= ?)
         ON CONFLICT(table_name, row_id) DO UPDATE SET
            last_hlc_utc = excluded.last_hlc_utc,
            last_device_id = excluded.last_device_id,
            deleted = excluded.deleted
         WHERE (excluded.last_hlc_utc, excluded.last_device_id)
             > (sync_row_versions.last_hlc_utc, sync_row_versions.last_device_id)",
    )
    .bind(up_to_seq)
    .bind(up_to_seq)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// Highest queue sequence number already cleared. A peer whose push cursor is
/// below it missed cleared changes and must be sent a full snapshot.
async fn changelog_cleared_through(conn: &mut sqlx::SqliteConnection) -> Result<i64, AppError> {
    let seq: i64 = sqlx::query_scalar(
        "SELECT COALESCE(
            (SELECT MIN(seq) - 1 FROM sync_changelog),
            (SELECT seq FROM sqlite_sequence WHERE name = 'sync_changelog'),
            0)",
    )
    .fetch_one(&mut *conn)
    .await?;
    Ok(seq)
}

/// Clears queued changes that every active peer has received. With no active
/// peer the whole queue is cleared; a device paired later gets a snapshot via
/// [`ensure_peer_push_cursor`]. Returns the number of entries removed.
pub async fn prune_synced_changelog(pool: &SqlitePool) -> Result<u64, AppError> {
    let mut tx = pool.begin().await?;
    let min_cursor: Option<i64> =
        sqlx::query_scalar("SELECT MIN(last_pushed_seq) FROM sync_peers WHERE revoked = 0")
            .fetch_one(&mut *tx)
            .await?;
    let up_to = min_cursor.unwrap_or(i64::MAX);
    if up_to <= 0 {
        return Ok(0);
    }
    fold_changelog_into_row_versions(&mut tx, up_to).await?;
    let removed = sqlx::query("DELETE FROM sync_changelog WHERE seq <= ?")
        .bind(up_to)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    tx.commit().await?;
    Ok(removed)
}

/// Returns the cursor to push from for `peer_device_id`. If the peer is behind
/// the cleared part of the queue (newly paired, or re-paired after a revoke),
/// the queue is refilled with the current state of every synced row plus known
/// deletions, each carrying its last known version so the receiver's LWW stays
/// correct, and the peer's cursor is moved to just before that snapshot.
pub async fn ensure_peer_push_cursor(
    pool: &SqlitePool,
    peer_device_id: &str,
) -> Result<i64, AppError> {
    let device = ensure_device_identity(pool, "TeamBin Device").await?;
    let mut tx = pool.begin().await?;
    let cursor: Option<i64> = sqlx::query_scalar(
        "SELECT last_pushed_seq FROM sync_peers WHERE peer_device_id = ? AND revoked = 0",
    )
    .bind(peer_device_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(cursor) = cursor else {
        return Ok(0);
    };
    let cleared_through = changelog_cleared_through(&mut tx).await?;
    if cursor >= cleared_through {
        return Ok(cursor);
    }

    fold_changelog_into_row_versions(&mut tx, i64::MAX).await?;
    let snapshot_from: i64 = sqlx::query_scalar(
        "SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'sync_changelog'), 0)",
    )
    .fetch_one(&mut *tx)
    .await?;
    let now = sync_hlc_now();
    // Rows with no recorded version predate sync; the epoch version never
    // overrides a real edit on the receiving side.
    let unversioned_hlc = "1970-01-01T00:00:00.000Z";
    for table in SYNCED_TABLES {
        let sql = format!(
            "INSERT INTO sync_changelog
                (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
             SELECT lower(hex(randomblob(16))), COALESCE(v.last_device_id, ?), ?, t.id, 'upsert',
                    COALESCE(v.last_hlc_utc, ?), ?
             FROM {table} t
             LEFT JOIN sync_row_versions v ON v.table_name = ? AND v.row_id = t.id"
        );
        sqlx::query(sqlx::AssertSqlSafe(sql))
            .bind(&device.device_id)
            .bind(*table)
            .bind(unversioned_hlc)
            .bind(&now)
            .bind(*table)
            .execute(&mut *tx)
            .await?;
    }
    sqlx::query(
        "INSERT INTO sync_changelog
            (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
         SELECT lower(hex(randomblob(16))), last_device_id, table_name, row_id, 'delete',
                last_hlc_utc, ?
         FROM sync_row_versions WHERE deleted = 1",
    )
    .bind(&now)
    .execute(&mut *tx)
    .await?;
    sqlx::query("UPDATE sync_peers SET last_pushed_seq = ? WHERE peer_device_id = ?")
        .bind(snapshot_from)
        .bind(peer_device_id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(snapshot_from)
}

/// Records progress on the receiving side of an exchange: the peer's batch up
/// to `pulled_seq` was applied here, and `acked_seq` is how far the peer says
/// it has applied this device's changes.
pub async fn record_peer_exchange(
    pool: &SqlitePool,
    peer_device_id: &str,
    pulled_seq: i64,
    acked_seq: i64,
) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE sync_peers
         SET last_pulled_seq = MAX(last_pulled_seq, ?),
             last_pushed_seq = MAX(last_pushed_seq, ?),
             last_synced_at = ?
         WHERE peer_device_id = ?",
    )
    .bind(pulled_seq)
    .bind(acked_seq)
    .bind(Utc::now().to_rfc3339())
    .bind(peer_device_id)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn list_peers(
    pool: &SqlitePool,
    online_lan_ids: &HashSet<String>,
    online_p2p_paths: &HashMap<String, String>,
    relay_configured: bool,
) -> Result<Vec<SyncPeerView>, AppError> {
    let rows = sqlx::query(
        "SELECT peer_device_id, peer_name, platform, last_lan_url, p2p_endpoint_id, last_p2p_path,
                last_pulled_seq, last_pushed_seq, last_synced_at, revoked
         FROM sync_peers
         WHERE revoked = 0
         ORDER BY created_at ASC",
    )
    .fetch_all(pool)
    .await?;

    let mut peers = Vec::with_capacity(rows.len());
    for row in rows {
        let peer_device_id: String = row.try_get("peer_device_id")?;
        let connection_state = if online_lan_ids.contains(&peer_device_id) {
            SyncPeerConnectionState::OnlineLan
        } else if let Some(path) = online_p2p_paths.get(&peer_device_id) {
            if path == "direct" {
                SyncPeerConnectionState::OnlineP2pDirect
            } else {
                SyncPeerConnectionState::OnlineP2pRelay
            }
        } else if relay_configured {
            SyncPeerConnectionState::OnlineRelay
        } else {
            SyncPeerConnectionState::Offline
        };
        let revoked_int: i64 = row.try_get("revoked")?;
        peers.push(SyncPeerView {
            peer_device_id,
            peer_name: row.try_get("peer_name")?,
            platform: row.try_get("platform")?,
            connection_state,
            last_lan_url: row.try_get("last_lan_url")?,
            p2p_endpoint_id: row.try_get("p2p_endpoint_id")?,
            last_p2p_path: row.try_get("last_p2p_path")?,
            last_pulled_seq: row.try_get("last_pulled_seq")?,
            last_pushed_seq: row.try_get("last_pushed_seq")?,
            last_synced_at: row.try_get("last_synced_at")?,
            revoked: revoked_int != 0,
        });
    }
    Ok(peers)
}

pub async fn upsert_peer(
    pool: &SqlitePool,
    peer_device_id: &str,
    peer_name: &str,
    platform: &str,
    shared_secret_hex: &str,
    lan_url: Option<&str>,
    p2p_endpoint_id: Option<&str>,
) -> Result<(), AppError> {
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO sync_peers (
            peer_device_id, peer_name, platform, shared_secret_hex, last_lan_url,
            p2p_endpoint_id, last_pulled_seq, last_pushed_seq, revoked, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, ?)
         ON CONFLICT(peer_device_id) DO UPDATE SET
            peer_name = excluded.peer_name,
            platform = excluded.platform,
            shared_secret_hex = excluded.shared_secret_hex,
            last_lan_url = COALESCE(excluded.last_lan_url, sync_peers.last_lan_url),
            p2p_endpoint_id = COALESCE(excluded.p2p_endpoint_id, sync_peers.p2p_endpoint_id),
            revoked = 0",
    )
    .bind(peer_device_id)
    .bind(peer_name)
    .bind(platform)
    .bind(seal_secret(shared_secret_hex)?)
    .bind(lan_url)
    .bind(p2p_endpoint_id)
    .bind(now)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn update_peer_p2p_path(
    pool: &SqlitePool,
    peer_device_id: &str,
    p2p_endpoint_id: Option<&str>,
    last_p2p_path: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE sync_peers
         SET p2p_endpoint_id = COALESCE(?, p2p_endpoint_id),
             last_p2p_path = ?
         WHERE peer_device_id = ?",
    )
    .bind(p2p_endpoint_id)
    .bind(last_p2p_path)
    .bind(peer_device_id)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn get_peer_secret(
    pool: &SqlitePool,
    peer_device_id: &str,
) -> Result<Option<[u8; 32]>, AppError> {
    let hex_str: Option<String> = sqlx::query_scalar(
        "SELECT shared_secret_hex FROM sync_peers WHERE peer_device_id = ? AND revoked = 0",
    )
    .bind(peer_device_id)
    .fetch_optional(pool)
    .await?;

    let Some(stored) = hex_str else {
        return Ok(None);
    };
    // A secret that cannot be opened (vault missing after a restore on another
    // device) means the peer is effectively unpaired and must pair again.
    let Ok(hex_str) = open_secret(&stored) else {
        return Ok(None);
    };
    decode_hex_key(&hex_str).map(Some)
}

pub async fn update_peer_sync_progress(
    pool: &SqlitePool,
    peer_device_id: &str,
    pulled_seq: Option<i64>,
    pushed_seq: Option<i64>,
    lan_url: Option<&str>,
) -> Result<(), AppError> {
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "UPDATE sync_peers
         SET last_pulled_seq = COALESCE(?, last_pulled_seq),
             last_pushed_seq = COALESCE(?, last_pushed_seq),
             last_lan_url = COALESCE(?, last_lan_url),
             last_synced_at = ?
         WHERE peer_device_id = ?",
    )
    .bind(pulled_seq)
    .bind(pushed_seq)
    .bind(lan_url)
    .bind(now)
    .bind(peer_device_id)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn revoke_peer(pool: &SqlitePool, peer_device_id: &str) -> Result<(), AppError> {
    sqlx::query("UPDATE sync_peers SET revoked = 1 WHERE peer_device_id = ?")
        .bind(peer_device_id)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn save_pending_pairing_secret(
    pool: &SqlitePool,
    secret_hex: &str,
) -> Result<(), AppError> {
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT OR REPLACE INTO sync_pending_pairings (shared_secret_hex, created_at) VALUES (?, ?)",
    )
    .bind(seal_secret(secret_hex)?)
    .bind(now)
    .execute(pool)
    .await?;
    Ok(())
}

/// How long a pairing code stays valid after it is shown.
pub const PENDING_PAIRING_TTL_MINUTES: i64 = 15;

/// Removes pairing codes older than the validity window.
pub async fn prune_expired_pending_pairings(pool: &SqlitePool) -> Result<u64, AppError> {
    let cutoff = (Utc::now() - chrono::Duration::minutes(PENDING_PAIRING_TTL_MINUTES)).to_rfc3339();
    let result = sqlx::query("DELETE FROM sync_pending_pairings WHERE created_at < ?")
        .bind(cutoff)
        .execute(pool)
        .await?;
    Ok(result.rows_affected())
}

/// Invalidates a pairing code once it has been used, so it cannot pair a
/// second device. Sealed values differ per write, so each row is opened.
pub async fn consume_pending_pairing_secret(
    pool: &SqlitePool,
    secret_hex: &str,
) -> Result<(), AppError> {
    let rows: Vec<String> =
        sqlx::query_scalar("SELECT shared_secret_hex FROM sync_pending_pairings")
            .fetch_all(pool)
            .await?;
    for stored in rows {
        if open_secret(&stored).is_ok_and(|plain| plain == secret_hex) {
            sqlx::query("DELETE FROM sync_pending_pairings WHERE shared_secret_hex = ?")
                .bind(&stored)
                .execute(pool)
                .await?;
        }
    }
    Ok(())
}

/// Whether sync has anyone to talk to: a paired device, or a pairing code that
/// another device can still use.
pub async fn sync_network_needed(pool: &SqlitePool) -> Result<bool, AppError> {
    prune_expired_pending_pairings(pool).await?;
    Ok(sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM sync_peers WHERE revoked = 0)
             OR EXISTS(SELECT 1 FROM sync_pending_pairings)",
    )
    .fetch_one(pool)
    .await?)
}

/// Shared secrets of the active paired devices.
pub async fn list_active_peer_secrets(
    pool: &SqlitePool,
) -> Result<Vec<(String, String)>, AppError> {
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT peer_device_id, shared_secret_hex FROM sync_peers WHERE revoked = 0",
    )
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .filter_map(|(id, stored)| open_secret(&stored).ok().map(|s| (id, s)))
        .collect())
}

/// Keeps a paired device's display name current (it can be renamed there).
pub async fn refresh_peer_name(
    pool: &SqlitePool,
    peer_device_id: &str,
    peer_name: &str,
) -> Result<(), AppError> {
    let Some(name) = clean_device_name(peer_name) else {
        return Ok(());
    };
    sqlx::query("UPDATE sync_peers SET peer_name = ? WHERE peer_device_id = ? AND peer_name <> ?")
        .bind(&name)
        .bind(peer_device_id)
        .bind(&name)
        .execute(pool)
        .await?;
    Ok(())
}

/// Pairing codes still inside their validity window.
pub async fn list_pending_pairing_secrets(pool: &SqlitePool) -> Result<Vec<String>, AppError> {
    prune_expired_pending_pairings(pool).await?;
    let rows: Vec<String> = sqlx::query_scalar(
        "SELECT shared_secret_hex FROM sync_pending_pairings ORDER BY created_at DESC",
    )
    .fetch_all(pool)
    .await?;
    Ok(rows
        .iter()
        .filter_map(|stored| open_secret(stored).ok())
        .collect())
}

pub fn encode_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

pub fn decode_hex_key(hex_str: &str) -> Result<[u8; 32], AppError> {
    let s = hex_str.trim();
    if s.len() != 64 {
        return Err(AppError::Credential);
    }
    let mut key = [0u8; 32];
    for (i, chunk) in s.as_bytes().as_chunks::<2>().0.iter().enumerate() {
        let hi = (chunk[0] as char)
            .to_digit(16)
            .ok_or(AppError::Credential)?;
        let lo = (chunk[1] as char)
            .to_digit(16)
            .ok_or(AppError::Credential)?;
        key[i] = ((hi << 4) | lo) as u8;
    }
    Ok(key)
}

pub fn encrypt_sync_batch(batch: &SyncBatch, key: &[u8; 32]) -> Result<Vec<u8>, AppError> {
    let json = serde_json::to_vec(batch).map_err(|e| AppError::InvalidInput(e.to_string()))?;
    encrypt_with_raw_key(&json, key)
}

pub fn decrypt_sync_batch(encrypted: &[u8], key: &[u8; 32]) -> Result<SyncBatch, AppError> {
    let plain = decrypt_with_raw_key(encrypted, key)?;
    serde_json::from_slice(&plain).map_err(|e| AppError::InvalidInput(e.to_string()))
}

fn sqlite_row_to_json(row: &sqlx::sqlite::SqliteRow) -> Result<Value, AppError> {
    let mut map = Map::new();
    for (idx, col) in row.columns().iter().enumerate() {
        let name = col.name().to_string();
        let raw = row.try_get_raw(idx)?;
        if raw.is_null() {
            map.insert(name, Value::Null);
            continue;
        }
        let type_info = raw.type_info();
        let type_name = type_info.name();
        let val = match type_name {
            "INTEGER" => {
                let v: i64 = row.try_get(idx)?;
                Value::from(v)
            }
            "REAL" => {
                let v: f64 = row.try_get(idx)?;
                Value::from(v)
            }
            _ => {
                let v: String = row.try_get(idx)?;
                Value::from(v)
            }
        };
        map.insert(name, val);
    }
    Ok(Value::Object(map))
}

/// Collects unsynced local mutations since `since_seq`, deduplicating multiple
/// edits to the same `(table_name, row_id)` in the window while keeping the latest
/// operation and HLC timestamp.
pub async fn collect_unsynced_batch(
    pool: &SqlitePool,
    since_seq: i64,
    limit: i64,
) -> Result<SyncBatch, AppError> {
    let device = ensure_device_identity(pool, "TeamBin Device").await?;
    let rows = sqlx::query(
        "SELECT seq, event_id, origin_device_id, table_name, row_id, operation, hlc_utc
         FROM sync_changelog
         WHERE seq > ?
         ORDER BY seq ASC
         LIMIT ?",
    )
    .bind(since_seq)
    .bind(limit)
    .fetch_all(pool)
    .await?;

    let mut max_seq = since_seq;
    // Preserve latest entry per (table_name, row_id)
    let mut latest_by_key: HashMap<(String, String), SyncDeltaRecord> = HashMap::new();
    for row in rows {
        let seq: i64 = row.try_get("seq")?;
        if seq > max_seq {
            max_seq = seq;
        }
        let table_name: String = row.try_get("table_name")?;
        if !is_synced_table(&table_name) {
            continue;
        }
        let row_id: String = row.try_get("row_id")?;
        let op_str: String = row.try_get("operation")?;
        let operation = if op_str == "delete" {
            SyncOperation::Delete
        } else {
            SyncOperation::Upsert
        };

        latest_by_key.insert(
            (table_name.clone(), row_id.clone()),
            SyncDeltaRecord {
                seq,
                event_id: row.try_get("event_id")?,
                origin_device_id: row.try_get("origin_device_id")?,
                table_name,
                row_id,
                operation,
                payload: None,
                hlc_utc: row.try_get("hlc_utc")?,
            },
        );
    }

    let mut records: Vec<SyncDeltaRecord> = latest_by_key.into_values().collect();
    records.sort_by_key(|r| r.seq);

    // Hydrate current row payload for Upsert records
    let mut hydrated = Vec::with_capacity(records.len());
    for mut rec in records {
        // The table name is interpolated, so only allow-listed sync tables reach SQL.
        if rec.operation == SyncOperation::Upsert && is_synced_table(&rec.table_name) {
            let sql = format!("SELECT * FROM {} WHERE id = ?", rec.table_name);
            if let Some(row) = sqlx::query(sqlx::AssertSqlSafe(sql))
                .bind(&rec.row_id)
                .fetch_optional(pool)
                .await?
            {
                rec.payload = Some(sqlite_row_to_json(&row)?);
                hydrated.push(rec);
            } else {
                // Row was deleted after the upsert was logged; emit delete instead
                rec.operation = SyncOperation::Delete;
                rec.payload = None;
                hydrated.push(rec);
            }
        } else {
            hydrated.push(rec);
        }
    }

    Ok(SyncBatch {
        source_device_id: device.device_id,
        source_device_name: device.device_name,
        source_platform: device.platform,
        max_seq,
        created_at: Utc::now().to_rfc3339(),
        schema_version: crate::state::schema_version(),
        records: hydrated,
    })
}

async fn table_columns(
    conn: &mut sqlx::SqliteConnection,
    table_name: &str,
) -> Result<Vec<String>, AppError> {
    let sql = format!("PRAGMA table_info({table_name})");
    let rows = sqlx::query(sqlx::AssertSqlSafe(sql))
        .fetch_all(conn)
        .await?;
    let mut cols = Vec::with_capacity(rows.len());
    for row in rows {
        cols.push(row.try_get::<String, _>("name")?);
    }
    Ok(cols)
}

fn bind_json_value<'q>(
    query: sqlx::query::Query<'q, sqlx::Sqlite, sqlx::sqlite::SqliteArguments>,
    val: &'q Value,
) -> sqlx::query::Query<'q, sqlx::Sqlite, sqlx::sqlite::SqliteArguments> {
    match val {
        Value::Null => query.bind(Option::<String>::None),
        Value::Bool(b) => query.bind(if *b { 1_i64 } else { 0_i64 }),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                query.bind(i)
            } else {
                query.bind(n.as_f64())
            }
        }
        Value::String(s) => query.bind(s.as_str()),
        Value::Array(_) | Value::Object(_) => query.bind(val.to_string()),
    }
}

/// Queues an upsert for one row from inside a trigger-suppressed transaction.
/// `fresh_version` stamps it as a new local change; otherwise the row's known
/// version is kept so it does not override newer edits elsewhere.
async fn enqueue_row_upsert(
    conn: &mut sqlx::SqliteConnection,
    table_name: &str,
    row_id: &str,
    fresh_version: bool,
) -> Result<(), AppError> {
    let now = sync_hlc_now();
    let (origin_sql, hlc_sql) = if fresh_version {
        ("d.device_id", "?")
    } else {
        (
            "COALESCE(v.last_device_id, d.device_id)",
            "COALESCE(v.last_hlc_utc, ?)",
        )
    };
    let sql = format!(
        "INSERT INTO sync_changelog
            (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
         SELECT lower(hex(randomblob(16))), {origin_sql}, ?, ?, 'upsert', {hlc_sql}, ?
         FROM sync_device_state d
         LEFT JOIN sync_row_versions v ON v.table_name = ? AND v.row_id = ?
         WHERE d.id = 1"
    );
    sqlx::query(sqlx::AssertSqlSafe(sql))
        .bind(table_name)
        .bind(row_id)
        .bind(&now)
        .bind(&now)
        .bind(table_name)
        .bind(row_id)
        .execute(&mut *conn)
        .await?;
    Ok(())
}

enum CalendarEventConflict {
    /// No other local row holds this meeting.
    None,
    /// A local row with a smaller id holds this meeting and is kept.
    KeepLocal,
    /// The local duplicate was removed. Carries the incoming row with local
    /// meeting state merged in, when there was any to keep.
    ReplacedLocal(Option<Map<String, Value>>),
}

/// Calendar events are unique per `(connection_id, external_uid)`, but each
/// device that fetches a calendar may have created the same meeting under its
/// own id. Both devices settle on the smaller id so they converge, keeping any
/// meeting state (status, notes, linked task) set on the dropped copy.
async fn resolve_calendar_event_conflict(
    conn: &mut sqlx::SqliteConnection,
    incoming_id: &str,
    incoming: &Map<String, Value>,
) -> Result<CalendarEventConflict, AppError> {
    let (Some(Value::String(connection_id)), Some(Value::String(external_uid))) =
        (incoming.get("connection_id"), incoming.get("external_uid"))
    else {
        return Ok(CalendarEventConflict::None);
    };
    type LocalMeeting = (
        String,
        String,
        Option<String>,
        Option<String>,
        Option<String>,
    );
    let local: Option<LocalMeeting> = sqlx::query_as(
        "SELECT id, control_status, cancelled_at, notes, linked_task_id FROM calendar_events
         WHERE connection_id = ? AND external_uid = ? AND id <> ?",
    )
    .bind(connection_id)
    .bind(external_uid)
    .bind(incoming_id)
    .fetch_optional(&mut *conn)
    .await?;
    let Some((local_id, control_status, cancelled_at, notes, linked_task_id)) = local else {
        return Ok(CalendarEventConflict::None);
    };

    if local_id.as_str() < incoming_id {
        // Make sure the device that sent the duplicate receives our copy.
        enqueue_row_upsert(conn, "calendar_events", &local_id, false).await?;
        return Ok(CalendarEventConflict::KeepLocal);
    }

    sqlx::query("DELETE FROM calendar_events WHERE id = ?")
        .bind(&local_id)
        .execute(&mut *conn)
        .await?;

    let is_unset = |key: &str| matches!(incoming.get(key), None | Some(Value::Null));
    let mut merged = incoming.clone();
    let mut changed = false;
    if control_status != "planned"
        && incoming.get("control_status").and_then(Value::as_str) == Some("planned")
    {
        merged.insert("control_status".into(), Value::from(control_status));
        merged.insert("cancelled_at".into(), Value::from(cancelled_at));
        changed = true;
    }
    if let Some(notes) = notes.filter(|_| is_unset("notes")) {
        merged.insert("notes".into(), Value::from(notes));
        changed = true;
    }
    if let Some(task_id) = linked_task_id.filter(|_| is_unset("linked_task_id")) {
        merged.insert("linked_task_id".into(), Value::from(task_id));
        changed = true;
    }
    Ok(CalendarEventConflict::ReplacedLocal(
        changed.then_some(merged),
    ))
}

/// Applies an incoming `SyncBatch` inside a single transaction with trigger
/// suppression enabled so incoming mutations do not re-enter `sync_changelog`.
/// Uses Last-Write-Wins (LWW) on `(hlc_utc, origin_device_id)`.
pub async fn apply_remote_batch(
    pool: &SqlitePool,
    batch: &SyncBatch,
) -> Result<SyncApplyReport, AppError> {
    if batch.records.is_empty() {
        return Ok(SyncApplyReport::default());
    }
    // A newer app sends tables and columns this build would skip, and they are
    // never sent again. Failing keeps the cursor, so they arrive after an update.
    if batch.schema_version > crate::state::schema_version() {
        return Err(AppError::invalid("errors.invalid.syncNeedsUpdate"));
    }
    snapshot_before_remote_apply(pool, &batch.source_device_id).await;

    // Note: PRAGMA foreign_keys MUST be toggled outside an active transaction in SQLite;
    // executing it inside BEGIN is a silent no-op in SQLite.
    let mut conn = pool.acquire().await?;
    sqlx::query("PRAGMA foreign_keys = OFF")
        .execute(&mut *conn)
        .await?;
    let result = apply_records(&mut conn, batch).await;
    // Also after a failure: the connection goes back to the pool, where later
    // deletes rely on foreign keys.
    sqlx::query("PRAGMA foreign_keys = ON")
        .execute(&mut *conn)
        .await?;
    result
}

async fn apply_records(
    conn: &mut sqlx::SqliteConnection,
    batch: &SyncBatch,
) -> Result<SyncApplyReport, AppError> {
    let mut report = SyncApplyReport::default();
    let mut tx = conn.begin().await?;
    sqlx::query("UPDATE sync_internal_flags SET suppress_triggers = 1 WHERE id = 1")
        .execute(&mut *tx)
        .await?;
    // Queued local edits take part in LWW, so an older remote change cannot
    // overwrite a newer local one.
    fold_changelog_into_row_versions(&mut tx, i64::MAX).await?;

    let mut cols_cache: HashMap<String, Vec<String>> = HashMap::new();

    for rec in &batch.records {
        if !is_synced_table(&rec.table_name) {
            report.skipped_unknown_table += 1;
            continue;
        }

        // Check LWW version
        let existing_ver = sqlx::query(
            "SELECT last_hlc_utc, last_device_id FROM sync_row_versions
             WHERE table_name = ? AND row_id = ?",
        )
        .bind(&rec.table_name)
        .bind(&rec.row_id)
        .fetch_optional(&mut *tx)
        .await?;

        if let Some(ver) = existing_ver {
            let last_hlc: String = ver.try_get("last_hlc_utc")?;
            let last_dev: String = ver.try_get("last_device_id")?;
            let incoming = (rec.hlc_utc.as_str(), rec.origin_device_id.as_str());
            let current = (last_hlc.as_str(), last_dev.as_str());
            if incoming <= current {
                report.skipped_older += 1;
                continue;
            }
        }

        match rec.operation {
            SyncOperation::Delete => {
                let sql = format!("DELETE FROM {} WHERE id = ?", rec.table_name);
                sqlx::query(sqlx::AssertSqlSafe(sql))
                    .bind(&rec.row_id)
                    .execute(&mut *tx)
                    .await?;
                sqlx::query(
                    "INSERT INTO sync_row_versions (table_name, row_id, last_hlc_utc, last_device_id, deleted)
                     VALUES (?, ?, ?, ?, 1)
                     ON CONFLICT(table_name, row_id) DO UPDATE SET
                        last_hlc_utc = excluded.last_hlc_utc,
                        last_device_id = excluded.last_device_id,
                        deleted = 1",
                )
                .bind(&rec.table_name)
                .bind(&rec.row_id)
                .bind(&rec.hlc_utc)
                .bind(&rec.origin_device_id)
                .execute(&mut *tx)
                .await?;
                report.applied_deletes += 1;
            }
            SyncOperation::Upsert => {
                let Some(Value::Object(incoming_obj)) = &rec.payload else {
                    continue;
                };
                let mut merged: Option<Map<String, Value>> = None;
                if rec.table_name == "calendar_events" {
                    match resolve_calendar_event_conflict(&mut tx, &rec.row_id, incoming_obj)
                        .await?
                    {
                        CalendarEventConflict::None => {}
                        CalendarEventConflict::KeepLocal => {
                            report.skipped_older += 1;
                            continue;
                        }
                        CalendarEventConflict::ReplacedLocal(m) => merged = m,
                    }
                }
                let obj = merged.as_ref().unwrap_or(incoming_obj);
                if !cols_cache.contains_key(&rec.table_name) {
                    let cols = table_columns(&mut tx, &rec.table_name).await?;
                    cols_cache.insert(rec.table_name.clone(), cols);
                }
                let valid_cols = &cols_cache[&rec.table_name];
                let mut col_names: Vec<&str> = Vec::new();
                let mut col_vals: Vec<&Value> = Vec::new();
                for col in valid_cols {
                    if let Some(val) = obj.get(col) {
                        col_names.push(col.as_str());
                        col_vals.push(val);
                    }
                }
                if col_names.is_empty() {
                    continue;
                }
                let cols_sql = col_names.join(", ");
                let placeholders = vec!["?"; col_names.len()].join(", ");

                let sql = if is_append_only_table(&rec.table_name) {
                    format!(
                        "INSERT OR IGNORE INTO {} ({}) VALUES ({})",
                        rec.table_name, cols_sql, placeholders
                    )
                } else {
                    let updates: Vec<String> = col_names
                        .iter()
                        .filter(|c| **c != "id")
                        .map(|c| format!("{c} = excluded.{c}"))
                        .collect();
                    if updates.is_empty() {
                        format!(
                            "INSERT OR IGNORE INTO {} ({}) VALUES ({})",
                            rec.table_name, cols_sql, placeholders
                        )
                    } else {
                        format!(
                            "INSERT INTO {} ({}) VALUES ({}) ON CONFLICT(id) DO UPDATE SET {}",
                            rec.table_name,
                            cols_sql,
                            placeholders,
                            updates.join(", ")
                        )
                    }
                };

                let mut query = sqlx::query(sqlx::AssertSqlSafe(sql));
                for val in col_vals {
                    query = bind_json_value(query, val);
                }
                query.execute(&mut *tx).await?;

                sqlx::query(
                    "INSERT INTO sync_row_versions (table_name, row_id, last_hlc_utc, last_device_id, deleted)
                     VALUES (?, ?, ?, ?, 0)
                     ON CONFLICT(table_name, row_id) DO UPDATE SET
                        last_hlc_utc = excluded.last_hlc_utc,
                        last_device_id = excluded.last_device_id,
                        deleted = 0",
                )
                .bind(&rec.table_name)
                .bind(&rec.row_id)
                .bind(&rec.hlc_utc)
                .bind(&rec.origin_device_id)
                .execute(&mut *tx)
                .await?;
                if merged.is_some() {
                    // Local meeting state was carried over; send the merged row
                    // back out so every device converges on it.
                    enqueue_row_upsert(&mut tx, &rec.table_name, &rec.row_id, true).await?;
                }
                report.applied_upserts += 1;
            }
        }
    }

    sqlx::query("UPDATE sync_internal_flags SET suppress_triggers = 0 WHERE id = 1")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(report)
}

/// Indexes local file attachments in `sync_attachments_state` by SHA-256 so only
/// missing or changed attachment blobs need to be transferred during sync.
pub async fn index_local_attachments(
    pool: &SqlitePool,
    attachments_dir: &std::path::Path,
) -> Result<usize, AppError> {
    let rows = sqlx::query(
        "SELECT id, file_path FROM evidence WHERE evidence_type = 'file' AND file_path IS NOT NULL",
    )
    .fetch_all(pool)
    .await?;

    let mut indexed = 0usize;
    for row in rows {
        let evidence_id: String = row.try_get("id")?;
        let rel_path: String = row.try_get("file_path")?;
        let full_path = attachments_dir.join(&rel_path);
        if !full_path.exists() {
            continue;
        }
        let bytes = std::fs::read(&full_path).map_err(|e| AppError::Path(e.to_string()))?;
        let hash = encode_hex(&Sha256::digest(&bytes));
        let size = bytes.len() as i64;
        sqlx::query(
            "INSERT INTO sync_attachments_state (evidence_id, file_name, sha256, file_size, uploaded_remote)
             VALUES (?, ?, ?, ?, 0)
             ON CONFLICT(evidence_id) DO UPDATE SET
                file_name = excluded.file_name,
                sha256 = excluded.sha256,
                file_size = excluded.file_size,
                uploaded_remote = CASE WHEN sync_attachments_state.sha256 = excluded.sha256 THEN sync_attachments_state.uploaded_remote ELSE 0 END",
        )
        .bind(&evidence_id)
        .bind(&rel_path)
        .bind(&hash)
        .bind(size)
        .execute(pool)
        .await?;
        indexed += 1;
    }
    Ok(indexed)
}

/// Backfills any pre-existing domain rows (created before sync triggers existed)
/// into `sync_changelog` so a newly paired device receives the full initial state.
/// Version given to rows that existed before change tracking (seeded defaults,
/// data from before sync). Their real edit time is unknown, so they must lose
/// against any tracked edit: a freshly installed device must not overwrite
/// another device's real data with its defaults.
pub const BACKFILL_HLC: &str = "1970-01-01T00:00:00.000Z";

pub async fn backfill_existing_rows_for_sync(pool: &SqlitePool) -> Result<usize, AppError> {
    let device = ensure_device_identity(pool, "TeamBin Device").await?;
    let now = Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string();
    let mut total_inserted = 0usize;

    for table in SYNCED_TABLES {
        let sql = format!(
            "INSERT INTO sync_changelog (event_id, origin_device_id, table_name, row_id, operation, hlc_utc, created_at)
             SELECT lower(hex(randomblob(16))), ?, ?, t.id, 'upsert', ?, ?
             FROM {table} t
             WHERE NOT EXISTS (
                 SELECT 1 FROM sync_changelog sc WHERE sc.table_name = ? AND sc.row_id = t.id
             )
             AND NOT EXISTS (
                 SELECT 1 FROM sync_row_versions srv WHERE srv.table_name = ? AND srv.row_id = t.id
             )"
        );
        let res = sqlx::query(sqlx::AssertSqlSafe(sql))
            .bind(&device.device_id)
            .bind(*table)
            .bind(BACKFILL_HLC)
            .bind(&now)
            .bind(*table)
            .bind(*table)
            .execute(pool)
            .await?;
        total_inserted += res.rows_affected() as usize;
    }

    Ok(total_inserted)
}
