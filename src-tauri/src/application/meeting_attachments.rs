//! Images attached to a meeting note, such as the screenshots of an incident
//! in a post-mortem. Files go into the local content-addressed attachment
//! store shared with task evidence; rows hold the caption and order.

use std::path::Path;

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::domain::types::WorkspaceResourceInput;
use crate::domain::{attachment_digest, safe_attachment_name};
use crate::error::AppError;

/// Largest image accepted, so one paste cannot bloat the store or the PDF.
pub const MAX_ATTACHMENT_BYTES: usize = 20 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct MeetingAttachment {
    pub id: String,
    pub workspace_id: String,
    pub meeting_note_id: String,
    pub caption: String,
    pub sha256: String,
    pub relative_path: String,
    pub original_name: String,
    pub mime_type: String,
    pub size_bytes: i64,
    pub position: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeetingAttachmentListInput {
    pub workspace_id: String,
    pub meeting_note_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeetingAttachmentCreateInput {
    pub workspace_id: String,
    pub meeting_note_id: String,
    pub original_name: String,
    pub mime_type: String,
    #[serde(default)]
    pub caption: String,
    pub content: Vec<u8>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeetingAttachmentUpdateInput {
    pub workspace_id: String,
    pub id: String,
    pub caption: String,
}

/// The image bytes, base64-encoded for an `<img>` data URL.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MeetingAttachmentContent {
    pub id: String,
    pub mime_type: String,
    pub content_base64: String,
}

const COLS: &str = "id, workspace_id, meeting_note_id, caption, sha256, relative_path, original_name, mime_type, size_bytes, position, created_at, updated_at";

async fn fetch(
    pool: &SqlitePool,
    workspace_id: &str,
    id: &str,
) -> Result<MeetingAttachment, AppError> {
    let sql = format!("SELECT {COLS} FROM meeting_attachments WHERE id = ? AND workspace_id = ?");
    sqlx::query_as::<_, MeetingAttachment>(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .bind(workspace_id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::not_found("attachment", id))
}

pub async fn meeting_attachment_list(
    pool: &SqlitePool,
    input: MeetingAttachmentListInput,
) -> Result<Vec<MeetingAttachment>, AppError> {
    let sql = format!(
        "SELECT {COLS} FROM meeting_attachments
         WHERE workspace_id = ? AND meeting_note_id = ?
         ORDER BY position, created_at"
    );
    Ok(
        sqlx::query_as::<_, MeetingAttachment>(sqlx::AssertSqlSafe(sql))
            .bind(&input.workspace_id)
            .bind(&input.meeting_note_id)
            .fetch_all(pool)
            .await?,
    )
}

pub async fn meeting_attachment_create(
    pool: &SqlitePool,
    attachments_dir: &Path,
    input: MeetingAttachmentCreateInput,
) -> Result<MeetingAttachment, AppError> {
    let note_exists: Option<String> =
        sqlx::query_scalar("SELECT id FROM meeting_notes WHERE id = ? AND workspace_id = ?")
            .bind(&input.meeting_note_id)
            .bind(&input.workspace_id)
            .fetch_optional(pool)
            .await?;
    if note_exists.is_none() {
        return Err(AppError::not_found("meeting note", &input.meeting_note_id));
    }
    let mime_type = input.mime_type.trim().to_ascii_lowercase();
    if !mime_type.starts_with("image/") {
        return Err(AppError::invalid("errors.invalid.attachmentNotImage"));
    }
    if input.content.is_empty() {
        return Err(AppError::invalid("errors.invalid.attachmentEmpty"));
    }
    if input.content.len() > MAX_ATTACHMENT_BYTES {
        return Err(AppError::invalid("errors.invalid.attachmentTooLarge"));
    }
    let original_name = safe_attachment_name(input.original_name)?;

    let sha256 = attachment_digest(&input.content);
    let workspace_dir = attachments_dir.join(&input.workspace_id);
    std::fs::create_dir_all(&workspace_dir).map_err(|error| AppError::Path(error.to_string()))?;
    let destination = workspace_dir.join(&sha256);
    let relative_path = format!("{}/{sha256}", input.workspace_id);
    let mut wrote_file = false;
    if !destination.exists() {
        let temporary = workspace_dir.join(format!(".tmp-{}", Uuid::new_v4()));
        std::fs::write(&temporary, &input.content)
            .map_err(|error| AppError::Path(error.to_string()))?;
        if let Err(error) = std::fs::rename(&temporary, &destination) {
            let _ = std::fs::remove_file(&temporary);
            return Err(AppError::Path(error.to_string()));
        }
        wrote_file = true;
    }

    let position: i64 = sqlx::query_scalar(
        "SELECT COALESCE(MAX(position) + 1, 0) FROM meeting_attachments WHERE meeting_note_id = ?",
    )
    .bind(&input.meeting_note_id)
    .fetch_one(pool)
    .await?;
    let id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();
    let result = sqlx::query(
        "INSERT INTO meeting_attachments
         (id, workspace_id, meeting_note_id, caption, sha256, relative_path, original_name,
          mime_type, size_bytes, position, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&input.workspace_id)
    .bind(&input.meeting_note_id)
    .bind(input.caption.trim())
    .bind(&sha256)
    .bind(&relative_path)
    .bind(&original_name)
    .bind(&mime_type)
    .bind(input.content.len() as i64)
    .bind(position)
    .bind(&now)
    .bind(&now)
    .execute(pool)
    .await;
    if let Err(error) = result {
        if wrote_file {
            let _ = std::fs::remove_file(&destination);
        }
        return Err(AppError::Database(error));
    }
    fetch(pool, &input.workspace_id, &id).await
}

pub async fn meeting_attachment_update(
    pool: &SqlitePool,
    input: MeetingAttachmentUpdateInput,
) -> Result<MeetingAttachment, AppError> {
    let result = sqlx::query(
        "UPDATE meeting_attachments SET caption = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
    )
    .bind(input.caption.trim())
    .bind(Utc::now().to_rfc3339())
    .bind(&input.id)
    .bind(&input.workspace_id)
    .execute(pool)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("attachment", &input.id));
    }
    fetch(pool, &input.workspace_id, &input.id).await
}

/// Removes the attachment, and its file once nothing else points at it.
pub async fn meeting_attachment_delete(
    pool: &SqlitePool,
    attachments_dir: &Path,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    let item = fetch(pool, &input.workspace_id, &input.id).await?;
    sqlx::query("DELETE FROM meeting_attachments WHERE id = ? AND workspace_id = ?")
        .bind(&input.id)
        .bind(&input.workspace_id)
        .execute(pool)
        .await?;
    let still_used: i64 = sqlx::query_scalar(
        "SELECT (SELECT COUNT(*) FROM meeting_attachments WHERE relative_path = ?1)
              + (SELECT COUNT(*) FROM evidence WHERE relative_path = ?1)",
    )
    .bind(&item.relative_path)
    .fetch_one(pool)
    .await?;
    if still_used == 0 {
        let _ = std::fs::remove_file(attachments_dir.join(&item.relative_path));
    }
    Ok(())
}

/// The image file's bytes; not found when the file is missing on this device.
pub fn read_bytes(attachments_dir: &Path, item: &MeetingAttachment) -> Result<Vec<u8>, AppError> {
    let path = attachments_dir.join(&item.relative_path);
    if !path.is_file() {
        return Err(AppError::not_found("attachment", &item.original_name));
    }
    std::fs::read(&path).map_err(|error| AppError::Path(error.to_string()))
}

pub async fn meeting_attachment_read(
    pool: &SqlitePool,
    attachments_dir: &Path,
    input: WorkspaceResourceInput,
) -> Result<MeetingAttachmentContent, AppError> {
    let item = fetch(pool, &input.workspace_id, &input.id).await?;
    let bytes = read_bytes(attachments_dir, &item)?;
    Ok(MeetingAttachmentContent {
        id: item.id,
        mime_type: item.mime_type,
        content_base64: BASE64.encode(&bytes),
    })
}

/// Images of a note that exist on this device, in order, for the PDF.
pub async fn note_images(
    pool: &SqlitePool,
    attachments_dir: &Path,
    workspace_id: &str,
    meeting_note_id: &str,
) -> Result<Vec<(MeetingAttachment, Vec<u8>)>, AppError> {
    let items = meeting_attachment_list(
        pool,
        MeetingAttachmentListInput {
            workspace_id: workspace_id.to_owned(),
            meeting_note_id: meeting_note_id.to_owned(),
        },
    )
    .await?;
    Ok(items
        .into_iter()
        .filter_map(|item| {
            let bytes = read_bytes(attachments_dir, &item).ok()?;
            Some((item, bytes))
        })
        .collect())
}
