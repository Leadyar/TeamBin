//! Recordings without a meeting: each becomes a note in the workspace's
//! recordings folder. The note grows while people speak, so a crash loses
//! nothing that was already recognized.

use serde::Deserialize;
use sqlx::SqlitePool;

use super::categorize::RuleCategorizer;
use super::{
    folders, item_create, item_delete, load_item, now, refresh_text_copy, reindex_item,
    require_library, settings_get, DocumentSettings, ItemCreateInput,
};
use crate::error::AppError;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingsFolderInput {
    pub workspace_id: String,
    pub folder_id: String,
}

pub async fn folder_set(
    pool: &SqlitePool,
    input: RecordingsFolderInput,
) -> Result<DocumentSettings, AppError> {
    require_library(pool, &input.workspace_id).await?;
    folders::validate_folder(pool, &input.workspace_id, &input.folder_id).await?;
    sqlx::query(
        "UPDATE document_settings SET recordings_folder_id = ?, updated_at = ? WHERE workspace_id = ?",
    )
    .bind(&input.folder_id)
    .bind(now())
    .bind(&input.workspace_id)
    .execute(pool)
    .await?;
    settings_get(pool, &input.workspace_id).await
}

/// The folder for recordings; the library has to be reachable, too.
pub(crate) async fn require_folder(
    pool: &SqlitePool,
    workspace_id: &str,
) -> Result<String, AppError> {
    require_library(pool, workspace_id).await?;
    sqlx::query_scalar::<_, Option<String>>(
        "SELECT recordings_folder_id FROM document_settings WHERE workspace_id = ?",
    )
    .bind(workspace_id)
    .fetch_optional(pool)
    .await?
    .flatten()
    .ok_or_else(|| AppError::invalid("errors.invalid.recordingsFolderMissing"))
}

/// Creates the empty note of a recording; returns its id.
pub(crate) async fn create(
    pool: &SqlitePool,
    workspace_id: &str,
    title: String,
) -> Result<String, AppError> {
    let folder_id = require_folder(pool, workspace_id).await?;
    let created = item_create(
        pool,
        &RuleCategorizer,
        ItemCreateInput {
            workspace_id: workspace_id.to_owned(),
            kind: "note".to_owned(),
            title,
            folder_id: Some(folder_id),
            ..ItemCreateInput::default()
        },
    )
    .await?;
    Ok(created.item.id)
}

/// Adds recognized paragraphs, each starting with `**HH:MM:SS`. Two voices are
/// recognized on their own and can arrive slightly out of order.
pub(crate) async fn append(
    pool: &SqlitePool,
    workspace_id: &str,
    id: &str,
    paragraphs: Vec<String>,
) -> Result<(), AppError> {
    const TIME: usize = "**00:00:00".len();
    let mut tx = pool.begin().await?;
    let body: String =
        sqlx::query_scalar("SELECT body FROM document_items WHERE id = ? AND workspace_id = ?")
            .bind(id)
            .bind(workspace_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::not_found("document", id))?;
    let mut all: Vec<&str> = body.split("\n\n").filter(|p| !p.is_empty()).collect();
    all.extend(paragraphs.iter().map(String::as_str));
    all.sort_by_key(|paragraph| paragraph.get(..TIME).unwrap_or_default());
    sqlx::query("UPDATE document_items SET body = ?, updated_at = ? WHERE id = ?")
        .bind(all.join("\n\n"))
        .bind(now())
        .bind(id)
        .execute(&mut *tx)
        .await?;
    reindex_item(&mut tx, id, None).await?;
    tx.commit().await?;
    Ok(())
}

/// Writes the finished note to its file, or removes it when nothing was said.
pub(crate) async fn finish(
    pool: &SqlitePool,
    workspace_id: &str,
    id: &str,
) -> Result<(), AppError> {
    load_item(pool, workspace_id, id).await?;
    let body: String = sqlx::query_scalar("SELECT body FROM document_items WHERE id = ?")
        .bind(id)
        .fetch_one(pool)
        .await?;
    if body.is_empty() {
        return item_delete(pool, workspace_id, id).await;
    }
    require_library(pool, workspace_id).await?;
    refresh_text_copy(pool, workspace_id, id).await
}
