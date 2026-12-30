use chrono::Utc;
use sqlx::{sqlite::SqlitePoolOptions, SqlitePool};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::Manager;
use tokio::sync::RwLock;

use crate::application::jira_sync::TimeRepairPlan;
use crate::error::AppError;
use crate::infrastructure::credentials::{CredentialStore, EncryptedVaultCredentialStore};
use crate::infrastructure::crypto::generate_random_key;
use crate::infrastructure::sync::{
    decode_hex_key, encode_hex, install_safety_backup_dir, install_secret_sealing_key,
    prune_expired_pending_pairings, reconcile_device_identity, seal_legacy_sync_secrets,
    SECRET_SEALING_KEY_CREDENTIAL,
};
use crate::infrastructure::sync_p2p::stop_p2p_sync_service;
use crate::infrastructure::sync_transport::{stop_lan_sync_services, SyncRuntimeState};

/// Embeds all ordered SQL files in ./migrations. Databases from before the
/// first beta also have records of the steps that `0031_baseline` replaced;
/// `ignore_missing` lets them stay.
pub static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate::Migrator {
    ignore_missing: true,
    ..sqlx::migrate!("./migrations")
};

/// The migration that creates the complete schema. Nothing older can be upgraded.
const BASELINE_VERSION: i64 = 31;

/// The newest database version this build knows.
pub fn schema_version() -> i64 {
    MIGRATOR.iter().map(|m| m.version).max().unwrap_or(0)
}

/// The last migration a database has, or 0 for a new one.
async fn applied_version(pool: &SqlitePool) -> Result<i64, AppError> {
    let recorded = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = '_sqlx_migrations'",
    )
    .fetch_one(pool)
    .await?;
    if recorded == 0 {
        return Ok(0);
    }
    Ok(
        sqlx::query_scalar("SELECT COALESCE(MAX(version), 0) FROM _sqlx_migrations")
            .fetch_one(pool)
            .await?,
    )
}

/// Fails for a database that this build cannot open, before anything changes:
/// one that a newer TeamBin has migrated (its tables are unknown here), or
/// one from before the baseline (the steps that upgrade it are gone).
async fn ensure_supported(pool: &SqlitePool) -> Result<(), AppError> {
    let applied = applied_version(pool).await?;
    if applied > schema_version() {
        return Err(AppError::invalid("errors.invalid.newerDatabase"));
    }
    if applied > 0 && applied < BASELINE_VERSION {
        return Err(AppError::invalid("errors.invalid.olderDatabase"));
    }
    Ok(())
}

/// Lets only one TeamBin work on a data folder: two would sync under one
/// device identity and send every reminder twice. The operating system frees
/// the lock when the process ends, also after a crash.
#[cfg(desktop)]
pub(crate) fn lock_data_dir(data_dir: &Path) -> Result<std::fs::File, AppError> {
    let file = std::fs::File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open(data_dir.join(".lock"))
        .map_err(|error| AppError::Path(error.to_string()))?;
    match file.try_lock() {
        Err(std::fs::TryLockError::WouldBlock) => {
            Err(AppError::invalid("errors.invalid.alreadyRunning"))
        }
        // A file system without locks must not keep the app from starting.
        Ok(()) | Err(std::fs::TryLockError::Error(_)) => Ok(file),
    }
}

pub struct AppState {
    #[cfg(desktop)]
    data_dir_lock: std::fs::File,
    pool: RwLock<SqlitePool>,
    pub attachments_dir: PathBuf,
    pub data_dir: PathBuf,
    pub backups_dir: PathBuf,
    pub reports_dir: PathBuf,
    pub database_path: PathBuf,
    pub http_client: reqwest::Client,
    pub credential_store: Arc<dyn CredentialStore>,
    pub sync_runtime: Arc<RwLock<SyncRuntimeState>>,
    pub sync_notify: Arc<tokio::sync::Notify>,
    pub notification_notify: Arc<tokio::sync::Notify>,
    /// The last previewed repair of stage times, until it is applied.
    pub time_repair: tokio::sync::Mutex<Option<TimeRepairPlan>>,
    /// The update the user was shown, until it is installed.
    #[cfg(desktop)]
    pub pending_update: tokio::sync::Mutex<Option<tauri_plugin_updater::Update>>,
}

async fn open_sqlite_pool_with_foreign_keys(
    database_path: &Path,
    foreign_keys: bool,
) -> Result<SqlitePool, AppError> {
    let options = sqlx::sqlite::SqliteConnectOptions::new()
        .filename(database_path)
        .create_if_missing(true)
        .foreign_keys(foreign_keys)
        .journal_mode(sqlx::sqlite::SqliteJournalMode::Wal);
    Ok(SqlitePoolOptions::new()
        .max_connections(5)
        .connect_with(options)
        .await?)
}

/// Loads the sync secret sealing key from the credential vault, creating it on
/// first run, and installs it for the process.
fn load_or_create_secret_sealing_key(credentials: &dyn CredentialStore) -> Result<(), AppError> {
    let key = match credentials
        .get_secret(SECRET_SEALING_KEY_CREDENTIAL)
        .ok()
        .and_then(|hex| decode_hex_key(&hex).ok())
    {
        Some(key) => key,
        None => {
            let key = generate_random_key()?;
            credentials.set_secret(SECRET_SEALING_KEY_CREDENTIAL, &encode_hex(&key))?;
            key
        }
    };
    install_secret_sealing_key(key);
    Ok(())
}

/// File (next to the database) naming the sync device id this installation owns.
const SYNC_DEVICE_MARKER: &str = "sync-device-id";

pub async fn open_sqlite_pool(database_path: &Path) -> Result<SqlitePool, AppError> {
    open_sqlite_pool_with_foreign_keys(database_path, true).await
}

pub async fn open_sqlite_migration_pool(database_path: &Path) -> Result<SqlitePool, AppError> {
    // A migration may rebuild a table that is referenced by rows using ON
    // DELETE SET NULL. SQLite applies those actions when the parent table is
    // dropped, so migrations need a connection with foreign-key
    // enforcement disabled. This pool is closed before the normal pool is
    // opened, so the application always runs with foreign keys enabled.
    open_sqlite_pool_with_foreign_keys(database_path, false).await
}

async fn create_pre_migration_snapshot_if_needed(
    pool: &SqlitePool,
    backups_dir: &Path,
) -> Result<(), AppError> {
    let applied = applied_version(pool).await?;
    if applied > 0 && applied < schema_version() {
        let stamp = Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
        let snapshot_dir = backups_dir.join(format!("pre-migration-{stamp}"));
        std::fs::create_dir_all(&snapshot_dir)
            .map_err(|error| AppError::Path(error.to_string()))?;
        let snapshot_db = snapshot_dir.join("teambin.sqlite3");
        sqlx::query("VACUUM INTO ?")
            .bind(snapshot_db.to_string_lossy().to_string())
            .execute(pool)
            .await?;
    }
    Ok(())
}

pub async fn run_migrations(pool: &SqlitePool) -> Result<(), AppError> {
    ensure_supported(pool).await?;
    // Databases that reached the baseline step by step recorded the checksum
    // of the last step.
    if applied_version(pool).await? > 0 {
        if let Some(baseline) = MIGRATOR.iter().find(|m| m.version == BASELINE_VERSION) {
            sqlx::query(
                "UPDATE _sqlx_migrations SET checksum = ?1 WHERE version = ?2 AND checksum <> ?1",
            )
            .bind(baseline.checksum.as_ref())
            .bind(baseline.version)
            .execute(pool)
            .await?;
        }
    }
    MIGRATOR.run(pool).await?;
    Ok(())
}

impl AppState {
    pub async fn initialize<R: tauri::Runtime>(app: &tauri::App<R>) -> Result<Self, AppError> {
        let data_dir = app
            .path()
            .app_local_data_dir()
            .map_err(|error| AppError::Path(error.to_string()))?;
        std::fs::create_dir_all(&data_dir).map_err(|error| AppError::Path(error.to_string()))?;
        crate::infrastructure::i18n::load_persisted_locale(&data_dir);
        #[cfg(desktop)]
        let data_dir_lock = lock_data_dir(&data_dir)?;
        #[cfg(desktop)]
        if crate::teampulse_import::import_teampulse_data(&data_dir)? {
            crate::infrastructure::i18n::load_persisted_locale(&data_dir);
        }
        let attachments_dir = data_dir.join("attachments");
        std::fs::create_dir_all(&attachments_dir)
            .map_err(|error| AppError::Path(error.to_string()))?;
        let backups_dir = data_dir.join("backups");
        std::fs::create_dir_all(&backups_dir).map_err(|error| AppError::Path(error.to_string()))?;
        let reports_dir = data_dir.join("reports");
        std::fs::create_dir_all(&reports_dir).map_err(|error| AppError::Path(error.to_string()))?;
        let database_path = data_dir.join("teambin.sqlite3");
        let snapshot_pool = open_sqlite_pool(&database_path).await?;
        ensure_supported(&snapshot_pool).await?;
        create_pre_migration_snapshot_if_needed(&snapshot_pool, &backups_dir).await?;
        snapshot_pool.close().await;

        let migration_pool = open_sqlite_migration_pool(&database_path).await?;
        run_migrations(&migration_pool).await?;
        migration_pool.close().await;
        let pool = open_sqlite_pool(&database_path).await?;
        let credential_store = Arc::new(EncryptedVaultCredentialStore::open(&data_dir)?);
        load_or_create_secret_sealing_key(credential_store.as_ref())?;
        seal_legacy_sync_secrets(&pool).await?;
        // A database copied from another device must not share its sync
        // identity; and remote data is never applied without a local copy.
        reconcile_device_identity(&pool, &data_dir.join(SYNC_DEVICE_MARKER)).await?;
        // Pairing codes are only valid for a short window; drop stale ones.
        prune_expired_pending_pairings(&pool).await?;
        install_safety_backup_dir(backups_dir.clone());
        crate::application::tls::load_trusted_certificates(&pool).await?;
        let http_client = reqwest::Client::builder()
            .user_agent("TeamBin/0.1")
            .use_preconfigured_tls(
                crate::infrastructure::tls::client_config()
                    .map_err(|_| AppError::Integration("could not initialize TLS".to_owned()))?
                    .as_ref()
                    .clone(),
            )
            .timeout(std::time::Duration::from_secs(20))
            .cookie_store(true)
            .build()
            .map_err(|_| AppError::Integration("could not initialize HTTP client".to_owned()))?;
        let sync_runtime = Arc::new(RwLock::new(SyncRuntimeState::default()));
        let sync_notify = Arc::new(tokio::sync::Notify::new());
        let notification_notify = Arc::new(tokio::sync::Notify::new());
        Ok(Self {
            #[cfg(desktop)]
            data_dir_lock,
            #[cfg(desktop)]
            pending_update: tokio::sync::Mutex::new(None),
            pool: RwLock::new(pool),
            attachments_dir,
            data_dir,
            backups_dir,
            reports_dir,
            database_path,
            http_client,
            credential_store,
            sync_runtime,
            sync_notify,
            notification_notify,
            time_repair: Default::default(),
        })
    }

    pub async fn pool(&self) -> SqlitePool {
        self.pool.read().await.clone()
    }

    /// Closes the database and frees the data folder for the next process: a
    /// restart starts it before this one has ended.
    #[cfg(desktop)]
    pub async fn release_data(&self) {
        self.pool().await.close().await;
        if let Err(error) = self.data_dir_lock.unlock() {
            eprintln!("TeamBin could not unlock the data folder: {error}");
        }
    }

    pub async fn swap_pool_for_restore<F, Fut>(&self, replace_fn: F) -> Result<i64, AppError>
    where
        F: FnOnce() -> Fut,
        Fut: std::future::Future<Output = Result<(), AppError>>,
    {
        // The sync services keep using the pool they started with. Stop them;
        // the sync loop starts them again on the new one.
        let network_lock = self.sync_runtime.read().await.network_lock.clone();
        let _network = network_lock.lock_owned().await;
        stop_lan_sync_services(&self.sync_runtime).await;
        stop_p2p_sync_service(&self.sync_runtime).await;
        let mut guard = self.pool.write().await;
        guard.close().await;
        // Open whatever is there afterwards: a replacement that failed must not
        // leave the app without a database.
        let replaced = replace_fn().await;
        let migration_pool = open_sqlite_migration_pool(&self.database_path).await?;
        run_migrations(&migration_pool).await?;
        migration_pool.close().await;
        let next_pool = open_sqlite_pool(&self.database_path).await?;
        // A restored database may come from before secrets were sealed.
        seal_legacy_sync_secrets(&next_pool).await?;
        reconcile_device_identity(&next_pool, &self.data_dir.join(SYNC_DEVICE_MARKER)).await?;
        crate::application::tls::load_trusted_certificates(&next_pool).await?;
        let schema_version = sqlx::query_scalar::<_, i64>(
            "SELECT COALESCE(MAX(version), 0) FROM _sqlx_migrations WHERE success = 1",
        )
        .fetch_one(&next_pool)
        .await?;
        *guard = next_pool;
        replaced.map(|()| schema_version)
    }
}

#[cfg(test)]
impl AppState {
    /// An empty installation in `dir`.
    pub async fn for_tests(dir: &Path) -> Self {
        std::fs::create_dir_all(dir.join("backups")).unwrap();
        let database_path = dir.join("teambin.sqlite3");
        let migration_pool = open_sqlite_migration_pool(&database_path).await.unwrap();
        run_migrations(&migration_pool).await.unwrap();
        migration_pool.close().await;
        install_secret_sealing_key(crate::tests::support::TEST_SEALING_KEY);
        Self {
            #[cfg(desktop)]
            data_dir_lock: lock_data_dir(dir).unwrap(),
            #[cfg(desktop)]
            pending_update: tokio::sync::Mutex::new(None),
            pool: RwLock::new(open_sqlite_pool(&database_path).await.unwrap()),
            attachments_dir: dir.join("attachments"),
            data_dir: dir.to_owned(),
            backups_dir: dir.join("backups"),
            reports_dir: dir.join("reports"),
            database_path,
            http_client: reqwest::Client::new(),
            credential_store: Arc::new(EncryptedVaultCredentialStore::open(dir).unwrap()),
            sync_runtime: Default::default(),
            sync_notify: Default::default(),
            notification_notify: Default::default(),
            time_repair: Default::default(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_database_from_the_development_steps_opens_unchanged() {
        let dir = std::env::temp_dir().join(format!(
            "teambin-migration-reconcile-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("test.sqlite3");

        let pool = open_sqlite_migration_pool(&db_path).await.unwrap();
        run_migrations(&pool).await.unwrap();

        // As recorded by the 31 steps that the baseline replaced.
        sqlx::raw_sql(
            "UPDATE _sqlx_migrations SET checksum = x'31' WHERE version = 31;
             INSERT INTO _sqlx_migrations (version, description, success, checksum, execution_time)
             VALUES (1, 'initial schema', 1, x'01', 0), (30, 'document references', 1, x'30', 0);
             INSERT INTO workspaces (id, name, timezone, created_at)
             VALUES ('w', 'Kept', 'UTC', '2026-01-01T00:00:00Z');",
        )
        .execute(&pool)
        .await
        .unwrap();

        run_migrations(&pool).await.unwrap();
        let recorded: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM _sqlx_migrations WHERE success = 1")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(recorded, MIGRATOR.iter().count() as i64 + 2);
        let kept: String = sqlx::query_scalar("SELECT name FROM workspaces")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(kept, "Kept");

        pool.close().await;
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn replacing_the_database_stops_the_sync_services_that_use_the_old_one() {
        let dir = std::env::temp_dir().join(format!("teambin-restore-{}", uuid::Uuid::new_v4()));
        let state = AppState::for_tests(&dir).await;
        let old_pool = state.pool().await;
        crate::infrastructure::sync_transport::start_lan_sync_services(
            old_pool.clone(),
            state.sync_runtime.clone(),
            state.sync_notify.clone(),
            Arc::new(|| {}),
        )
        .await;
        assert!(state.sync_runtime.read().await.lan_port.is_some());

        state
            .swap_pool_for_restore(|| async { Ok(()) })
            .await
            .unwrap();

        assert!(state.sync_runtime.read().await.lan_port.is_none());
        assert!(old_pool.is_closed());
        sqlx::query("SELECT 1")
            .execute(&state.pool().await)
            .await
            .unwrap();

        state.pool().await.close().await;
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_failed_replacement_leaves_the_database_open() {
        let dir = std::env::temp_dir().join(format!("teambin-restore-{}", uuid::Uuid::new_v4()));
        let state = AppState::for_tests(&dir).await;

        let result = state
            .swap_pool_for_restore(|| async { Err(AppError::Path("disk full".to_owned())) })
            .await;

        assert!(result.unwrap_err().to_string().contains("disk full"));
        sqlx::query("SELECT COUNT(*) FROM workspaces")
            .execute(&state.pool().await)
            .await
            .unwrap();
        state.pool().await.close().await;
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_database_from_a_newer_app_is_refused_and_left_alone() {
        let dir =
            std::env::temp_dir().join(format!("teambin-newer-database-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let pool = open_sqlite_migration_pool(&dir.join("test.sqlite3"))
            .await
            .unwrap();
        run_migrations(&pool).await.unwrap();
        let newer = schema_version() + 1;
        sqlx::query(
            "INSERT INTO _sqlx_migrations (version, description, success, checksum, execution_time)
             VALUES (?, 'from a newer app', 1, x'00', 0)",
        )
        .bind(newer)
        .execute(&pool)
        .await
        .unwrap();

        let error = run_migrations(&pool).await.unwrap_err();
        assert!(error.to_string().contains("newer version"), "{error}");
        let last: i64 = sqlx::query_scalar("SELECT MAX(version) FROM _sqlx_migrations")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(last, newer, "the newer app still finds its record");

        pool.close().await;
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_data_folder_belongs_to_one_running_app() {
        let dir = std::env::temp_dir().join(format!("teambin-lock-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let first = lock_data_dir(&dir).unwrap();
        assert!(lock_data_dir(&dir).is_err());
        drop(first);
        assert!(lock_data_dir(&dir).is_ok());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
