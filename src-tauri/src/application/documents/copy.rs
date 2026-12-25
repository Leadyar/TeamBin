//! Copying documents and folders inside the library. A copy is a document of
//! its own: new reference, its own file, same category and tags. It starts
//! without links and source origins, which belong to the original.

use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use uuid::Uuid;

use super::folders::{self, folder_save, load_folders, subtree, validate_folder, FolderSaveInput};
use super::scan::blocking;
use super::{
    agent, library_root, load_item, load_layout, now, reindex_item, relocate_item, DocumentItem,
    Layout,
};
use crate::application::workspace::ensure_workspace;
use crate::domain::documents::resolve_in_library;
use crate::domain::normalize_optional;
use crate::error::AppError;
use crate::infrastructure::document_library::{copy_into_library, remove_library_file};

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemsCopyInput {
    pub workspace_id: String,
    pub ids: Vec<String>,
    /// Target folder; None puts the copies in the category layout.
    pub folder_id: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderCopyInput {
    pub workspace_id: String,
    pub id: String,
    /// Folder that receives the copy; without it, `section` makes it a root.
    pub parent_id: Option<String>,
    pub section: Option<String>,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyResult {
    pub copied: u32,
    /// Documents whose file is missing or could not be written.
    pub failed: u32,
    /// The new documents.
    pub ids: Vec<String>,
    /// The new top folder, when a folder was copied.
    pub folder_id: Option<String>,
}

/// `title`, numbered when a neighbour already has it.
fn free_title(title: &str, taken: &[&str]) -> String {
    if !taken.contains(&title) {
        return title.to_owned();
    }
    (2..)
        .map(|n| format!("{title} ({n})"))
        .find(|candidate| !taken.contains(&candidate.as_str()))
        .unwrap_or_else(|| title.to_owned())
}

pub async fn items_copy(pool: &SqlitePool, input: ItemsCopyInput) -> Result<CopyResult, AppError> {
    let workspace_id = input.workspace_id.as_str();
    ensure_workspace(pool, workspace_id).await?;
    agent::ensure_idle(workspace_id)?;
    let folder_id = normalize_optional(input.folder_id);
    if let Some(folder_id) = &folder_id {
        validate_folder(pool, workspace_id, folder_id).await?;
    }
    let mut result = CopyResult::default();
    copy_into(
        pool,
        workspace_id,
        &input.ids,
        folder_id.as_deref(),
        &mut result,
    )
    .await?;
    Ok(result)
}

pub async fn folder_copy(
    pool: &SqlitePool,
    input: FolderCopyInput,
) -> Result<CopyResult, AppError> {
    let workspace_id = input.workspace_id.as_str();
    ensure_workspace(pool, workspace_id).await?;
    agent::ensure_idle(workspace_id)?;
    validate_folder(pool, workspace_id, &input.id).await?;
    let parent_id = normalize_optional(input.parent_id);
    let section = normalize_optional(input.section);
    let all = load_folders(pool, workspace_id).await?;
    let tree = subtree(&all, &input.id);
    if parent_id.as_ref().is_some_and(|p| tree.contains(p)) {
        return Err(AppError::invalid("errors.invalid.documentFolderCycle"));
    }
    let neighbours: Vec<&str> = all
        .iter()
        .filter(|f| match &parent_id {
            Some(parent) => f.parent_id.as_ref() == Some(parent),
            None => f.parent_id.is_none() && f.section == section,
        })
        .map(|f| f.title.as_str())
        .collect();

    let mut result = CopyResult::default();
    // Parents come first, so a child always finds its new parent here.
    let mut pending = vec![(input.id.clone(), parent_id.clone())];
    while let Some((old_id, new_parent)) = pending.pop() {
        let Some(folder) = all.iter().find(|f| f.id == old_id) else {
            continue;
        };
        let top = old_id == input.id;
        let saved = folder_save(
            pool,
            FolderSaveInput {
                workspace_id: workspace_id.to_owned(),
                title: if top {
                    free_title(&folder.title, &neighbours)
                } else {
                    folder.title.clone()
                },
                description: Some(folder.description.clone()),
                parent_id: new_parent,
                section: if top { section.clone() } else { None },
                sort_order: (!top).then_some(folder.sort_order),
                ..Default::default()
            },
        )
        .await?;
        let new_id = saved.folder.id;
        if top {
            result.folder_id = Some(new_id.clone());
        }
        let ids = folders::items_in(pool, workspace_id, std::slice::from_ref(&old_id)).await?;
        copy_into(pool, workspace_id, &ids, Some(&new_id), &mut result).await?;
        pending.extend(
            all.iter()
                .filter(|f| f.parent_id.as_deref() == Some(old_id.as_str()))
                .map(|f| (f.id.clone(), Some(new_id.clone()))),
        );
    }
    Ok(result)
}

/// Copies each document; one that fails is counted and the rest go on.
async fn copy_into(
    pool: &SqlitePool,
    workspace_id: &str,
    ids: &[String],
    folder_id: Option<&str>,
    result: &mut CopyResult,
) -> Result<(), AppError> {
    let layout = load_layout(pool, workspace_id).await?;
    for (index, id) in ids.iter().enumerate() {
        if ids[..index].contains(id) {
            continue;
        }
        let item = load_item(pool, workspace_id, id).await?;
        match copy_item(pool, workspace_id, &item, folder_id, &layout).await {
            Ok(new_id) => {
                result.copied += 1;
                result.ids.push(new_id);
            }
            Err(error) => {
                eprintln!("[documents] copy failed for a document: {}", error.code());
                result.failed += 1;
            }
        }
    }
    Ok(())
}

async fn copy_item(
    pool: &SqlitePool,
    workspace_id: &str,
    item: &DocumentItem,
    folder_id: Option<&str>,
    layout: &Layout,
) -> Result<String, AppError> {
    let same_place = item.folder_id.as_deref() == folder_id;
    let subfolder = if same_place {
        item.subfolder.as_str()
    } else {
        ""
    };
    let title = if same_place {
        let taken: Vec<String> = sqlx::query_scalar(
            "SELECT title FROM document_items WHERE workspace_id = ? AND folder_id IS ?",
        )
        .bind(workspace_id)
        .bind(folder_id)
        .fetch_all(pool)
        .await?;
        free_title(
            &item.title,
            &taken.iter().map(String::as_str).collect::<Vec<_>>(),
        )
    } else {
        item.title.clone()
    };

    let root = library_root(pool, workspace_id).await?;
    let mut new_path: Option<String> = None;
    if item.kind == "file" {
        let (Some(root), Some(relative)) = (root.clone(), item.library_path.as_deref()) else {
            return Err(AppError::invalid("errors.invalid.documentFileMissing"));
        };
        let source = resolve_in_library(&root, relative)?;
        if !source.is_file() {
            return Err(AppError::invalid("errors.invalid.documentFileMissing"));
        }
        let dir = layout.item_dir(folder_id, item.category_id.as_deref(), subfolder);
        let name = relative.rsplit('/').next().unwrap_or(relative).to_owned();
        new_path = Some(blocking(move || copy_into_library(&root, &dir, &name, &source)).await?);
    }

    let id = Uuid::new_v4().to_string();
    let inserted = insert_copy(pool, item, &id, &title, folder_id, subfolder, &new_path).await;
    if let Err(error) = inserted {
        if let (Some(root), Some(path)) = (&root, &new_path) {
            let _ = remove_library_file(root, path);
        }
        return Err(error);
    }
    if item.kind != "file" {
        relocate_item(pool, workspace_id, &id, layout).await?;
    }
    Ok(id)
}

async fn insert_copy(
    pool: &SqlitePool,
    item: &DocumentItem,
    id: &str,
    title: &str,
    folder_id: Option<&str>,
    subfolder: &str,
    library_path: &Option<String>,
) -> Result<(), AppError> {
    let created_at = now();
    let mut tx = pool.begin().await?;
    // Decision numbers are unique, so a copied decision gets the next one.
    sqlx::query(
        "INSERT INTO document_items
         (id, workspace_id, kind, title, category_id, category_source, needs_review, folder_id,
          subfolder, library_path, file_name, extension, mime_type, size_bytes, content_sha256,
          extraction_status, url, body, decision_number, decision_status, decision_context,
          decision_consequences, decided_on, created_at, updated_at)
         SELECT ?, workspace_id, kind, ?, category_id, category_source, needs_review, ?, ?, ?,
          file_name, extension, mime_type, size_bytes, content_sha256, extraction_status, url, body,
          CASE WHEN decision_number IS NULL THEN NULL ELSE
            (SELECT MAX(d.decision_number) + 1 FROM document_items d
             WHERE d.workspace_id = document_items.workspace_id) END,
          decision_status, decision_context, decision_consequences, decided_on, ?, ?
         FROM document_items WHERE id = ?",
    )
    .bind(id)
    .bind(title)
    .bind(folder_id)
    .bind(subfolder)
    .bind(library_path)
    .bind(&created_at)
    .bind(&created_at)
    .bind(&item.id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO document_item_tags (item_id, tag)
         SELECT ?, tag FROM document_item_tags WHERE item_id = ?",
    )
    .bind(id)
    .bind(&item.id)
    .execute(&mut *tx)
    .await?;
    let content: Option<String> = sqlx::query_scalar(
        "SELECT content FROM document_fts
         WHERE rowid = (SELECT doc_no FROM document_items WHERE id = ?)",
    )
    .bind(&item.id)
    .fetch_optional(&mut *tx)
    .await?;
    reindex_item(&mut tx, id, Some(content.unwrap_or_default())).await?;
    tx.commit().await?;
    Ok(())
}
