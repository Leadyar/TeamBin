use crate::state::MIGRATOR;
use sqlx::{sqlite::SqlitePoolOptions, SqlitePool};
use std::path::PathBuf;
use uuid::Uuid;

/// Fixed sync secret sealing key for tests. Production loads it from the
/// credential vault in `AppState::initialize`.
pub(crate) const TEST_SEALING_KEY: [u8; 32] = [7; 32];

pub(super) async fn temp_pool() -> SqlitePool {
    crate::infrastructure::sync::install_secret_sealing_key(TEST_SEALING_KEY);
    let options = sqlx::sqlite::SqliteConnectOptions::new()
        .filename(":memory:")
        .foreign_keys(true);
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .unwrap();
    MIGRATOR.run(&pool).await.unwrap();
    pool
}

pub(super) struct TempDirGuard(pub(super) PathBuf);
impl TempDirGuard {
    pub(super) fn new(prefix: &str) -> Self {
        let path = std::env::temp_dir().join(format!("{prefix}-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&path).unwrap();
        Self(path)
    }
}
impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
