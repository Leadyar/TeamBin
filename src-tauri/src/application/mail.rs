//! Inbox mail from Exchange ActiveSync calendar connections (read-only, nothing stored).

use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;

use crate::application::calendars::local_device_seed;
use crate::application::workspace::ensure_workspace;
use crate::error::AppError;
use crate::infrastructure::activesync_calendar::{device_type, ActiveSyncAccount};
use crate::infrastructure::activesync_mail::{self, MailAttachmentData, MailBody, MailInbox};
use crate::infrastructure::calendars::parse_auth_credentials;
use crate::infrastructure::credentials::CredentialStore;

const DEFAULT_DAYS: u32 = 14;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MailAccount {
    pub id: String,
    pub name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MailInboxInput {
    pub workspace_id: String,
    pub connection_id: String,
    pub days: Option<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MailBodyInput {
    pub workspace_id: String,
    pub connection_id: String,
    pub folder_id: String,
    pub server_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MailAttachmentInput {
    pub workspace_id: String,
    pub connection_id: String,
    pub file_reference: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MailAttachmentSaveInput {
    pub workspace_id: String,
    pub connection_id: String,
    pub file_reference: String,
    pub name: String,
    /// Open the saved file with its default app (otherwise show it in the folder).
    pub open: bool,
}

/// ActiveSync connections, which can read mail as well as the calendar.
pub async fn mail_accounts(
    pool: &SqlitePool,
    workspace_id: &str,
) -> Result<Vec<MailAccount>, AppError> {
    ensure_workspace(pool, workspace_id).await?;
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT id, name FROM calendar_connections
         WHERE workspace_id = ? AND provider = 'activesync'
         ORDER BY is_active DESC, created_at ASC",
    )
    .bind(workspace_id)
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(id, name)| MailAccount { id, name })
        .collect())
}

struct StoredAccount {
    endpoint: String,
    username: String,
    password: String,
    device_seed: String,
    device_type: &'static str,
}

async fn load_account(
    pool: &SqlitePool,
    creds: &dyn CredentialStore,
    workspace_id: &str,
    connection_id: &str,
) -> Result<StoredAccount, AppError> {
    let row: Option<(String, Option<String>)> = sqlx::query_as(
        "SELECT calendar_url, credential_ref FROM calendar_connections
         WHERE id = ? AND workspace_id = ? AND provider = 'activesync'",
    )
    .bind(connection_id)
    .bind(workspace_id)
    .fetch_optional(pool)
    .await?;
    let Some((endpoint, credential_ref)) = row else {
        return Err(AppError::InvalidInput(
            "this mail account is not an Exchange ActiveSync connection".to_owned(),
        ));
    };
    let device_type = device_type(credential_ref.as_deref());
    let secret = credential_ref
        .map(|key| creds.get_secret(&key))
        .transpose()?;
    let (username, password) = parse_auth_credentials(secret.as_deref())
        .map_err(|err| AppError::InvalidInput(err.to_string()))?;
    Ok(StoredAccount {
        endpoint,
        username,
        password,
        device_seed: local_device_seed(pool)
            .await
            .unwrap_or_else(|| "teambin".to_owned()),
        device_type,
    })
}

impl StoredAccount {
    fn as_account(&self) -> ActiveSyncAccount<'_> {
        ActiveSyncAccount {
            endpoint: &self.endpoint,
            username: &self.username,
            password: &self.password,
            device_seed: &self.device_seed,
            device_type: self.device_type,
        }
    }
}

pub async fn mail_inbox(
    pool: &SqlitePool,
    http: &reqwest::Client,
    creds: &dyn CredentialStore,
    input: MailInboxInput,
) -> Result<MailInbox, AppError> {
    let stored = load_account(pool, creds, &input.workspace_id, &input.connection_id).await?;
    activesync_mail::fetch_inbox(
        http,
        &stored.as_account(),
        input.days.unwrap_or(DEFAULT_DAYS).clamp(1, 30),
    )
    .await
    .map_err(|err| AppError::InvalidInput(err.to_string()))
}

pub async fn mail_message_body(
    pool: &SqlitePool,
    http: &reqwest::Client,
    creds: &dyn CredentialStore,
    input: MailBodyInput,
) -> Result<MailBody, AppError> {
    let stored = load_account(pool, creds, &input.workspace_id, &input.connection_id).await?;
    activesync_mail::fetch_body(
        http,
        &stored.as_account(),
        &input.folder_id,
        &input.server_id,
    )
    .await
    .map_err(|err| AppError::InvalidInput(err.to_string()))
}

pub async fn mail_attachment_data(
    pool: &SqlitePool,
    http: &reqwest::Client,
    creds: &dyn CredentialStore,
    input: MailAttachmentInput,
) -> Result<MailAttachmentData, AppError> {
    let stored = load_account(pool, creds, &input.workspace_id, &input.connection_id).await?;
    activesync_mail::fetch_attachment(http, &stored.as_account(), &input.file_reference)
        .await
        .map_err(|err| AppError::InvalidInput(err.to_string()))
}

/// Downloads an attachment into `folder` under a safe, unused file name and returns its path.
pub async fn mail_attachment_save(
    pool: &SqlitePool,
    http: &reqwest::Client,
    creds: &dyn CredentialStore,
    input: &MailAttachmentSaveInput,
    folder: &std::path::Path,
) -> Result<std::path::PathBuf, AppError> {
    use base64::Engine as _;
    let stored = load_account(pool, creds, &input.workspace_id, &input.connection_id).await?;
    let data = activesync_mail::fetch_attachment(http, &stored.as_account(), &input.file_reference)
        .await
        .map_err(|err| AppError::InvalidInput(err.to_string()))?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data.data_base64)
        .map_err(|err| AppError::InvalidInput(format!("attachment data: {err}")))?;
    std::fs::create_dir_all(folder).map_err(|err| AppError::Path(err.to_string()))?;
    let path = target_path(folder, &safe_file_name(&input.name), &bytes);
    if !path.exists() {
        std::fs::write(&path, bytes).map_err(|err| AppError::Path(err.to_string()))?;
    }
    Ok(path)
}

/// A file name that cannot leave the folder or hide itself: no separators, control
/// characters or leading dots, at most 120 characters.
pub(crate) fn safe_file_name(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_start_matches('.').trim();
    let name: String = if trimmed.is_empty() {
        "attachment".to_owned()
    } else {
        trimmed.to_owned()
    };
    if name.chars().count() <= 120 {
        return name;
    }
    // Keep the extension when shortening.
    let (stem, ext) = match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() && ext.chars().count() <= 10 => (stem, Some(ext)),
        _ => (name.as_str(), None),
    };
    let keep = 120 - ext.map_or(0, |e| e.chars().count() + 1);
    let stem: String = stem.chars().take(keep).collect();
    match ext {
        Some(ext) => format!("{stem}.{ext}"),
        None => stem,
    }
}

/// Where to save `bytes`: an existing copy with the same content (so opening an
/// attachment twice does not fill Downloads), else `name.ext`, `name (2).ext`, ...
fn target_path(folder: &std::path::Path, name: &str, bytes: &[u8]) -> std::path::PathBuf {
    let same = |path: &std::path::Path| {
        std::fs::metadata(path).is_ok_and(|meta| meta.len() == bytes.len() as u64)
            && std::fs::read(path).is_ok_and(|existing| existing == bytes)
    };
    let first = folder.join(name);
    if !first.exists() || same(&first) {
        return first;
    }
    let (stem, ext) = match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => (stem, format!(".{ext}")),
        _ => (name, String::new()),
    };
    (2..)
        .map(|n| folder.join(format!("{stem} ({n}){ext}")))
        .find(|path| !path.exists() || same(path))
        .unwrap_or(first)
}

/// Files that run code when opened; these are only shown in their folder.
pub(crate) fn is_executable_name(name: &str) -> bool {
    const RISKY: &[&str] = &[
        "app",
        "command",
        "sh",
        "bash",
        "zsh",
        "csh",
        "tool",
        "terminal",
        "workflow",
        "scpt",
        "applescript",
        "pkg",
        "mpkg",
        "dmg",
        "jar",
        "exe",
        "com",
        "bat",
        "cmd",
        "msi",
        "msp",
        "scr",
        "pif",
        "vbs",
        "vbe",
        "js",
        "jse",
        "wsf",
        "wsh",
        "ps1",
        "psm1",
        "hta",
        "cpl",
        "lnk",
        "reg",
        "inf",
        "desktop",
        "run",
        "bin",
        "py",
        "pl",
        "rb",
        "url",
        "webloc",
        "inetloc",
        "fileloc",
        "iso",
        "img",
    ];
    name.rsplit_once('.')
        .map(|(_, ext)| RISKY.contains(&ext.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attachment_names_stay_inside_the_folder() {
        assert_eq!(safe_file_name("report.pdf"), "report.pdf");
        assert_eq!(safe_file_name("../../etc/passwd"), "_.._etc_passwd");
        assert_eq!(safe_file_name("..\\x.txt"), "_x.txt");
        assert_eq!(safe_file_name(".hidden"), "hidden");
        assert_eq!(safe_file_name("  "), "attachment");
        assert_eq!(safe_file_name("a\u{0}b.txt"), "a_b.txt");
        let long = format!("{}.xlsx", "n".repeat(300));
        let short = safe_file_name(&long);
        assert_eq!(short.chars().count(), 120);
        assert!(short.ends_with(".xlsx"));
    }

    #[test]
    fn saved_files_never_overwrite_existing_ones() {
        let dir = std::env::temp_dir().join(format!("tp-mail-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(target_path(&dir, "a.txt", b"new"), dir.join("a.txt"));
        std::fs::write(dir.join("a.txt"), "x").unwrap();
        std::fs::write(dir.join("a (2).txt"), "y").unwrap();
        assert_eq!(target_path(&dir, "a.txt", b"new"), dir.join("a (3).txt"));
        // The same file again reuses the copy already there.
        assert_eq!(target_path(&dir, "a.txt", b"y"), dir.join("a (2).txt"));
        assert_eq!(target_path(&dir, "a.txt", b"x"), dir.join("a.txt"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn programs_are_not_opened_directly() {
        assert!(is_executable_name("invoice.PDF.exe"));
        assert!(is_executable_name("setup.command"));
        assert!(!is_executable_name("invoice.pdf"));
        assert!(!is_executable_name("photo.jpeg"));
        assert!(!is_executable_name("README"));
    }
}
