//! The app was called TeamPulse up to its first beta and kept its data under
//! another identifier. The first start under the new name copies that data. The
//! old folder is never changed, so the old app still opens with what it had.

use std::io;
use std::path::Path;

use crate::error::AppError;
use crate::state::lock_data_dir;

const IDENTIFIER: &str = "com.teambin.desktop";
const DATABASE: &str = "teambin.sqlite3";
const FORMER_IDENTIFIER: &str = "com.teampulse.desktop";
const FORMER_DATABASE: &str = "teampulse.sqlite3";

/// Everything the app keeps in its data folder besides the database itself.
const ENTRIES: [&str; 8] = [
    "attachments",
    "backups",
    "reports",
    ".secrets.key",
    ".secrets.vault",
    "sync-device-id",
    "ui-settings.json",
    "teampulse.sqlite3-wal",
];

/// Returns whether data was copied. Does nothing once this app has a database.
/// The database arrives last and under its final name in one step, so an
/// interrupted copy starts again on the next start.
pub fn import_teampulse_data(data_dir: &Path) -> Result<bool, AppError> {
    // A build with its own identifier, such as one for screenshots, stays empty.
    if !data_dir.ends_with(IDENTIFIER) {
        return Ok(false);
    }
    let former_dir = data_dir.with_file_name(FORMER_IDENTIFIER);
    let former_database = former_dir.join(FORMER_DATABASE);
    let database = data_dir.join(DATABASE);
    if database.exists() || !former_database.is_file() {
        return Ok(false);
    }
    // Copying a database while the old app writes to it would damage the copy.
    let _former_lock = lock_data_dir(&former_dir).map_err(|error| match error {
        AppError::Localized(_) => AppError::invalid("errors.invalid.teamPulseRunning"),
        other => other,
    })?;

    let copy = || -> io::Result<()> {
        // A log left by an interrupted copy belongs to an older state of the
        // database. SQLite would replay it over the new copy.
        match std::fs::remove_file(data_dir.join(format!("{DATABASE}-wal"))) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error),
            _ => {}
        }
        for entry in ENTRIES {
            let from = former_dir.join(entry);
            if from.exists() {
                copy_renamed(&from, data_dir)?;
            }
        }
        let partial = data_dir.join(format!("{DATABASE}.partial"));
        std::fs::copy(&former_database, &partial)?;
        std::fs::rename(&partial, &database)
    };
    copy().map_err(|error| AppError::Path(error.to_string()))?;
    Ok(true)
}

/// Copies a file or folder into `target_dir`. Databases inside backups get the
/// new file name, because a restore looks for it.
fn copy_renamed(from: &Path, target_dir: &Path) -> io::Result<()> {
    let name = from.file_name().unwrap_or_default().to_string_lossy();
    let to = target_dir.join(match name.strip_prefix(FORMER_DATABASE) {
        Some(suffix) => format!("{DATABASE}{suffix}"),
        None => name.into_owned(),
    });
    if !from.is_dir() {
        return std::fs::copy(from, to).map(drop);
    }
    std::fs::create_dir_all(&to)?;
    for entry in std::fs::read_dir(from)? {
        copy_renamed(&entry?.path(), &to)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::{open_sqlite_pool, run_migrations};
    use std::path::PathBuf;

    struct Home(PathBuf);

    impl Home {
        async fn with_former_data() -> Self {
            let home =
                Self(std::env::temp_dir().join(format!("teambin-import-{}", uuid::Uuid::new_v4())));
            let former = home.former();
            std::fs::create_dir_all(former.join("backups/b1")).unwrap();
            std::fs::create_dir_all(former.join("attachments/ws")).unwrap();
            std::fs::create_dir_all(home.current()).unwrap();
            std::fs::write(former.join("backups/b1").join(FORMER_DATABASE), "backup").unwrap();
            std::fs::write(former.join("attachments/ws/abc"), "evidence").unwrap();
            std::fs::write(former.join(".secrets.key"), "key").unwrap();
            home
        }

        fn former(&self) -> PathBuf {
            self.0.join(FORMER_IDENTIFIER)
        }

        fn current(&self) -> PathBuf {
            self.0.join(IDENTIFIER)
        }
    }

    impl Drop for Home {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[tokio::test]
    async fn the_first_start_copies_everything_and_leaves_the_old_folder_alone() {
        let home = Home::with_former_data().await;
        let former = open_sqlite_pool(&home.former().join(FORMER_DATABASE))
            .await
            .unwrap();
        run_migrations(&former).await.unwrap();
        sqlx::query("CREATE TABLE marker (value TEXT)")
            .execute(&former)
            .await
            .unwrap();
        // The pool stays open, so this row is still in the write-ahead log.
        sqlx::query("INSERT INTO marker VALUES ('kept')")
            .execute(&former)
            .await
            .unwrap();
        assert!(home.former().join("teampulse.sqlite3-wal").is_file());

        assert!(import_teampulse_data(&home.current()).unwrap());

        let read = |path: &str| std::fs::read_to_string(home.current().join(path)).unwrap();
        assert_eq!(read("backups/b1/teambin.sqlite3"), "backup");
        assert_eq!(read("attachments/ws/abc"), "evidence");
        assert_eq!(read(".secrets.key"), "key");
        let copied = open_sqlite_pool(&home.current().join(DATABASE))
            .await
            .unwrap();
        let value: String = sqlx::query_scalar("SELECT value FROM marker")
            .fetch_one(&copied)
            .await
            .unwrap();
        assert_eq!(value, "kept");
        copied.close().await;
        former.close().await;
        assert!(home.former().join(FORMER_DATABASE).is_file());
        assert!(home
            .former()
            .join("backups/b1")
            .join(FORMER_DATABASE)
            .is_file());

        // A second start must not bring the old state back.
        assert!(!import_teampulse_data(&home.current()).unwrap());
    }

    #[tokio::test]
    async fn nothing_is_copied_while_the_old_app_runs() {
        let home = Home::with_former_data().await;
        std::fs::write(home.former().join(FORMER_DATABASE), "db").unwrap();
        let running = lock_data_dir(&home.former()).unwrap();
        assert!(import_teampulse_data(&home.current()).is_err());
        assert!(!home.current().join(DATABASE).exists());
        assert!(!home.current().join(".secrets.key").exists());
        drop(running);
        assert!(import_teampulse_data(&home.current()).unwrap());
    }

    #[tokio::test]
    async fn a_log_from_an_interrupted_copy_is_not_replayed() {
        let home = Home::with_former_data().await;
        std::fs::write(home.former().join(FORMER_DATABASE), "db").unwrap();
        let stale_log = home.current().join("teambin.sqlite3-wal");
        std::fs::write(&stale_log, "stale").unwrap();
        assert!(import_teampulse_data(&home.current()).unwrap());
        assert!(!stale_log.exists());
    }

    #[tokio::test]
    async fn a_build_with_its_own_identifier_stays_empty() {
        let home = Home::with_former_data().await;
        std::fs::write(home.former().join(FORMER_DATABASE), "db").unwrap();
        let other = home.0.join("com.teambin.screenshots");
        std::fs::create_dir_all(&other).unwrap();
        assert!(!import_teampulse_data(&other).unwrap());
        assert!(!other.join(DATABASE).exists());
    }
}
