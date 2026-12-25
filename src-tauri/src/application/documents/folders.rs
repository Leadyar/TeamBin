//! Document folders (ADR 0012): a user-owned tree on top of the category
//! layout. Root folders belong to a section (`subject` or `third_party`); an
//! item in a folder is copied to
//! `<library>/<section root>/<folder>/<child>/.../<subfolder>/<file>`.
//!
//! Every change that moves library copies relocates them right away through
//! `relocate_file`, which updates an item's path only after its file moved.
//! Relocation is idempotent, so saving a folder again finishes a partial move.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use uuid::Uuid;

use super::{
    agent, library_root, load_layout, now, reindex_item, relocate_item, DocumentItem, Layout,
};
use crate::application::workspace::ensure_workspace;
use crate::domain::documents::{
    folder_relative_dir, sanitize_name, unique_folder_name, validate_folder_section,
};
use crate::domain::{normalize_optional, required};
use crate::error::AppError;
use crate::infrastructure::document_library::{
    ensure_library_dir, fix_dir_case, remove_empty_dirs,
};

/// Deepest folder chain followed; guards against a corrupted (cyclic) tree.
const MAX_DEPTH: usize = 64;
/// Source sub-folders turned into child folders, at most.
const MAX_SOURCE_DEPTH: usize = 16;

#[derive(Debug, Clone, sqlx::FromRow)]
pub(crate) struct FolderRow {
    pub id: String,
    pub parent_id: Option<String>,
    pub section: Option<String>,
    pub title: String,
    pub folder_name: String,
    pub description: String,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentFolder {
    pub id: String,
    pub parent_id: Option<String>,
    /// Section of the folder's root, for every folder.
    pub section: String,
    pub title: String,
    pub folder_name: String,
    pub description: String,
    pub sort_order: i64,
    /// Documents directly in this folder.
    pub item_count: i64,
    /// Documents in this folder and all of its sub-folders.
    pub total_count: i64,
    pub created_at: String,
    pub updated_at: String,
}

/// Creates a folder (no `id`) or updates one. Placement: `parent_id` puts it
/// under another folder, `section` makes it a root folder; with neither, an
/// existing folder stays where it is.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderSaveInput {
    pub workspace_id: String,
    pub id: Option<String>,
    pub title: String,
    pub description: Option<String>,
    pub parent_id: Option<String>,
    pub section: Option<String>,
    pub sort_order: Option<i64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderSaveResult {
    pub folder: DocumentFolder,
    pub folders: Vec<DocumentFolder>,
    /// Library copies that could not be moved; saving again retries them.
    pub relocation_failures: u32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderDeleteResult {
    pub folders: Vec<DocumentFolder>,
    pub relocation_failures: u32,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemsMoveInput {
    pub workspace_id: String,
    pub ids: Vec<String>,
    /// Target folder; None makes the documents unfiled (category layout).
    pub folder_id: Option<String>,
    /// Folder path below the target. Omitted: reset to the folder itself when
    /// the document changes folder, kept otherwise.
    pub subfolder: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemsMoveResult {
    pub moved: u32,
    pub relocation_failures: u32,
}

// ---------------------------------------------------------------------------
// Tree helpers
// ---------------------------------------------------------------------------

pub(crate) async fn load_folders(
    pool: &SqlitePool,
    workspace_id: &str,
) -> Result<Vec<FolderRow>, AppError> {
    Ok(sqlx::query_as::<_, FolderRow>(
        "SELECT id, parent_id, section, title, folder_name, description, sort_order, created_at, updated_at
         FROM document_folders WHERE workspace_id = ? ORDER BY sort_order, title",
    )
    .bind(workspace_id)
    .fetch_all(pool)
    .await?)
}

fn find<'a>(folders: &'a [FolderRow], id: &str) -> Option<&'a FolderRow> {
    folders.iter().find(|f| f.id == id)
}

/// The folder and its ancestors, root first. None for an unknown folder or a
/// broken chain.
pub(crate) fn chain<'a>(folders: &'a [FolderRow], id: &str) -> Option<Vec<&'a FolderRow>> {
    let mut out = Vec::new();
    let mut current = find(folders, id)?;
    loop {
        out.push(current);
        match &current.parent_id {
            None => break,
            Some(parent) if out.len() < MAX_DEPTH => current = find(folders, parent)?,
            Some(_) => return None,
        }
    }
    out.reverse();
    Some(out)
}

fn section_of(folders: &[FolderRow], id: &str) -> Option<String> {
    chain(folders, id)?.first()?.section.clone()
}

/// Library-relative folder of an item in folder `id`.
pub(crate) fn folder_dir(folders: &[FolderRow], id: &str, subfolder: &str) -> Option<String> {
    let chain = chain(folders, id)?;
    let section = chain.first()?.section.as_deref()?;
    let names: Vec<&str> = chain.iter().map(|f| f.folder_name.as_str()).collect();
    Some(folder_relative_dir(section, &names, subfolder))
}

/// The folder and every folder below it.
pub(crate) fn subtree(folders: &[FolderRow], id: &str) -> Vec<String> {
    let mut out = vec![id.to_owned()];
    let mut seen: HashSet<String> = out.iter().cloned().collect();
    let mut index = 0;
    while index < out.len() {
        let parent = out[index].clone();
        for child in folders
            .iter()
            .filter(|f| f.parent_id.as_deref() == Some(parent.as_str()))
        {
            if seen.insert(child.id.clone()) {
                out.push(child.id.clone());
            }
        }
        index += 1;
    }
    out
}

/// On-disk names used by the folders placed at (`parent_id`, `section`).
fn sibling_names<'a>(
    folders: &'a [FolderRow],
    parent_id: Option<&str>,
    section: Option<&str>,
    except: Option<&str>,
) -> Vec<&'a str> {
    folders
        .iter()
        .filter(|f| Some(f.id.as_str()) != except)
        .filter(|f| match parent_id {
            Some(parent) => f.parent_id.as_deref() == Some(parent),
            None => f.parent_id.is_none() && f.section.as_deref() == section,
        })
        .map(|f| f.folder_name.as_str())
        .collect()
}

/// Checks that a folder exists in the workspace.
pub(crate) async fn validate_folder(
    pool: &SqlitePool,
    workspace_id: &str,
    id: &str,
) -> Result<(), AppError> {
    let found: Option<i64> =
        sqlx::query_scalar("SELECT 1 FROM document_folders WHERE id = ? AND workspace_id = ?")
            .bind(id)
            .bind(workspace_id)
            .fetch_optional(pool)
            .await?;
    found
        .map(|_| ())
        .ok_or_else(|| AppError::not_found("document folder", id))
}

fn to_dto(
    folders: &[FolderRow],
    counts: &HashMap<String, i64>,
    folder: &FolderRow,
) -> DocumentFolder {
    let total_count = subtree(folders, &folder.id)
        .iter()
        .map(|id| counts.get(id).copied().unwrap_or(0))
        .sum();
    DocumentFolder {
        id: folder.id.clone(),
        parent_id: folder.parent_id.clone(),
        section: section_of(folders, &folder.id).unwrap_or_default(),
        title: folder.title.clone(),
        folder_name: folder.folder_name.clone(),
        description: folder.description.clone(),
        sort_order: folder.sort_order,
        item_count: counts.get(&folder.id).copied().unwrap_or(0),
        total_count,
        created_at: folder.created_at.clone(),
        updated_at: folder.updated_at.clone(),
    }
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/// Every folder of the workspace, ordered by sort order and title (the tree is
/// built from `parentId`).
pub async fn folders_list(
    pool: &SqlitePool,
    workspace_id: &str,
) -> Result<Vec<DocumentFolder>, AppError> {
    ensure_workspace(pool, workspace_id).await?;
    let folders = load_folders(pool, workspace_id).await?;
    let counts: HashMap<String, i64> = sqlx::query_as::<_, (String, i64)>(
        "SELECT folder_id, COUNT(*) FROM document_items
         WHERE workspace_id = ? AND folder_id IS NOT NULL GROUP BY folder_id",
    )
    .bind(workspace_id)
    .fetch_all(pool)
    .await?
    .into_iter()
    .collect();
    Ok(folders
        .iter()
        .map(|f| to_dto(&folders, &counts, f))
        .collect())
}

pub async fn folder_save(
    pool: &SqlitePool,
    input: FolderSaveInput,
) -> Result<FolderSaveResult, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    agent::ensure_idle(&input.workspace_id)?;
    let workspace_id = input.workspace_id.as_str();
    let title = required(input.title, "document folder title")?;
    let folders = load_folders(pool, workspace_id).await?;
    let existing = match input.id.as_deref().filter(|id| !id.is_empty()) {
        Some(id) => Some(
            find(&folders, id)
                .cloned()
                .ok_or_else(|| AppError::not_found("document folder", id))?,
        ),
        None => None,
    };
    let parent_input = normalize_optional(input.parent_id);
    let section_input = normalize_optional(input.section);
    let (parent_id, section) = match (parent_input, section_input) {
        (Some(parent), _) => {
            if find(&folders, &parent).is_none() {
                return Err(AppError::not_found("document folder", &parent));
            }
            if let Some(current) = &existing {
                if subtree(&folders, &current.id).contains(&parent) {
                    return Err(AppError::invalid("errors.invalid.documentFolderCycle"));
                }
            }
            (Some(parent), None)
        }
        (None, Some(section)) => {
            validate_folder_section(&section)?;
            (None, Some(section))
        }
        (None, None) => match &existing {
            Some(current) => (current.parent_id.clone(), current.section.clone()),
            None => return Err(AppError::invalid("errors.invalid.documentFolderPlacement")),
        },
    };
    let placed_same = existing
        .as_ref()
        .is_some_and(|c| c.parent_id == parent_id && c.section == section);
    let folder_name = match &existing {
        Some(current) if placed_same && current.title == title => current.folder_name.clone(),
        _ => unique_folder_name(
            &title,
            &sibling_names(
                &folders,
                parent_id.as_deref(),
                section.as_deref(),
                existing.as_ref().map(|c| c.id.as_str()),
            ),
        ),
    };
    let description = input.description.map(|d| d.trim().to_owned());
    let updated_at = now();
    let id = match &existing {
        Some(current) => {
            sqlx::query(
                "UPDATE document_folders SET parent_id = ?, section = ?, title = ?, folder_name = ?,
                    description = COALESCE(?, description), sort_order = COALESCE(?, sort_order),
                    updated_at = ?
                 WHERE id = ? AND workspace_id = ?",
            )
            .bind(&parent_id)
            .bind(&section)
            .bind(&title)
            .bind(&folder_name)
            .bind(&description)
            .bind(input.sort_order)
            .bind(&updated_at)
            .bind(&current.id)
            .bind(workspace_id)
            .execute(pool)
            .await?;
            current.id.clone()
        }
        None => {
            let sort_order = input.sort_order.unwrap_or_else(|| {
                folders
                    .iter()
                    .filter(|f| match &parent_id {
                        Some(parent) => f.parent_id.as_ref() == Some(parent),
                        None => f.parent_id.is_none() && f.section == section,
                    })
                    .map(|f| f.sort_order)
                    .max()
                    .map_or(0, |max| max + 10)
            });
            let id = Uuid::new_v4().to_string();
            sqlx::query(
                "INSERT INTO document_folders
                 (id, workspace_id, parent_id, section, title, folder_name, description, sort_order,
                  created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&id)
            .bind(workspace_id)
            .bind(&parent_id)
            .bind(&section)
            .bind(&title)
            .bind(&folder_name)
            .bind(description.unwrap_or_default())
            .bind(sort_order)
            .bind(&updated_at)
            .bind(&updated_at)
            .execute(pool)
            .await?;
            id
        }
    };

    let old_dir = existing
        .as_ref()
        .and_then(|c| folder_dir(&folders, &c.id, ""));
    let layout = load_layout(pool, workspace_id).await?;
    if existing
        .as_ref()
        .is_some_and(|c| !placed_same || c.title != title)
    {
        // The folder path is part of what search finds a document by.
        let ids = items_in(pool, workspace_id, &subtree(&layout.folders, &id)).await?;
        reindex_items(pool, &ids).await?;
    }
    let relocation_failures =
        relocate_folders(pool, workspace_id, &layout, &subtree(&layout.folders, &id)).await?;
    if let Some(root) = library_root(pool, workspace_id)
        .await?
        .filter(|r| r.is_dir())
    {
        if let Some(new_dir) = folder_dir(&layout.folders, &id, "") {
            if let Some(old_dir) = old_dir.filter(|old| *old != new_dir) {
                if let Err(error) = fix_dir_case(&root, &old_dir, &new_dir) {
                    eprintln!("[documents] folder rename on disk failed: {}", error.code());
                }
                remove_empty_dirs(&root, &old_dir);
            }
            // Empty folders of the subtree keep a directory too.
            for folder_id in subtree(&layout.folders, &id) {
                if let Some(dir) = folder_dir(&layout.folders, &folder_id, "") {
                    let _ = ensure_library_dir(&root, &dir);
                }
            }
        }
    }
    let all = folders_list(pool, workspace_id).await?;
    let folder = all
        .iter()
        .find(|f| f.id == id)
        .cloned()
        .ok_or_else(|| AppError::not_found("document folder", &id))?;
    Ok(FolderSaveResult {
        folder,
        folders: all,
        relocation_failures,
    })
}

/// Deletes a folder without deleting documents: its documents and child
/// folders move up to its parent. Deleting a root folder leaves its documents
/// unfiled and makes its children root folders of the same section.
pub async fn folder_delete(
    pool: &SqlitePool,
    workspace_id: &str,
    id: &str,
) -> Result<FolderDeleteResult, AppError> {
    ensure_workspace(pool, workspace_id).await?;
    agent::ensure_idle(workspace_id)?;
    let folders = load_folders(pool, workspace_id).await?;
    let folder = find(&folders, id)
        .cloned()
        .ok_or_else(|| AppError::not_found("document folder", id))?;
    let affected = subtree(&folders, id);
    let old_dir = folder_dir(&folders, id, "");
    let item_ids = items_in(pool, workspace_id, &affected).await?;
    // Where the children go: under the parent, or roots in the same section.
    let (dest_parent, dest_section) = match &folder.parent_id {
        Some(parent) => (Some(parent.clone()), None),
        None => (None, folder.section.clone()),
    };

    let mut tx = pool.begin().await?;
    // Frees the folder's own name so a child may take it.
    sqlx::query("UPDATE document_folders SET folder_name = ? WHERE id = ?")
        .bind(format!(".deleting-{}", folder.id))
        .bind(&folder.id)
        .execute(&mut *tx)
        .await?;
    let mut taken: Vec<String> = sibling_names(
        &folders,
        dest_parent.as_deref(),
        dest_section.as_deref(),
        Some(&folder.id),
    )
    .into_iter()
    .map(str::to_owned)
    .collect();
    let updated_at = now();
    for child in folders
        .iter()
        .filter(|f| f.parent_id.as_deref() == Some(id))
    {
        let taken_refs: Vec<&str> = taken.iter().map(String::as_str).collect();
        let name = if taken_refs
            .iter()
            .any(|t| t.eq_ignore_ascii_case(&child.folder_name))
        {
            unique_folder_name(&child.title, &taken_refs)
        } else {
            child.folder_name.clone()
        };
        sqlx::query(
            "UPDATE document_folders SET parent_id = ?, section = ?, folder_name = ?, updated_at = ?
             WHERE id = ?",
        )
        .bind(&dest_parent)
        .bind(&dest_section)
        .bind(&name)
        .bind(&updated_at)
        .bind(&child.id)
        .execute(&mut *tx)
        .await?;
        taken.push(name);
    }
    sqlx::query("UPDATE document_items SET folder_id = ?, updated_at = ? WHERE folder_id = ?")
        .bind(&folder.parent_id)
        .bind(&updated_at)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE document_sources SET target_folder_id = ? WHERE target_folder_id = ?")
        .bind(&folder.parent_id)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM document_folders WHERE id = ? AND workspace_id = ?")
        .bind(id)
        .bind(workspace_id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;

    let layout = load_layout(pool, workspace_id).await?;
    reindex_items(pool, &item_ids).await?;
    let relocation_failures = relocate_ids(pool, workspace_id, &layout, &item_ids).await;
    if let (Some(root), Some(old_dir)) = (
        library_root(pool, workspace_id)
            .await?
            .filter(|r| r.is_dir()),
        old_dir,
    ) {
        remove_empty_dirs(&root, &old_dir);
    }
    Ok(FolderDeleteResult {
        folders: folders_list(pool, workspace_id).await?,
        relocation_failures,
    })
}

/// Puts documents in a folder (or makes them unfiled) and moves their copies.
pub async fn items_move(
    pool: &SqlitePool,
    input: ItemsMoveInput,
) -> Result<ItemsMoveResult, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    agent::ensure_idle(&input.workspace_id)?;
    let workspace_id = input.workspace_id.as_str();
    let folder_id = normalize_optional(input.folder_id);
    if let Some(folder_id) = &folder_id {
        validate_folder(pool, workspace_id, folder_id).await?;
    }
    let mut items: Vec<DocumentItem> = Vec::new();
    for id in &input.ids {
        if !items.iter().any(|i| &i.id == id) {
            items.push(super::load_item(pool, workspace_id, id).await?);
        }
    }
    let subfolder = input
        .subfolder
        .as_deref()
        .map(crate::domain::documents::sanitize_subfolder);
    let moves: Vec<(DocumentItem, String)> = items
        .into_iter()
        .map(|item| {
            let changed = item.folder_id != folder_id;
            let new_subfolder = match (&subfolder, changed && folder_id.is_some()) {
                (Some(given), _) => given.clone(),
                (None, true) => String::new(),
                (None, false) => item.subfolder.clone(),
            };
            (item, new_subfolder)
        })
        .collect();
    place_items(pool, workspace_id, folder_id.as_deref(), moves).await
}

/// Puts each document in `folder_id` at its own subfolder (already
/// sanitized), then moves the library copies. Documents already there are
/// skipped. Callers check the agent is idle and the folder exists.
pub(crate) async fn place_items(
    pool: &SqlitePool,
    workspace_id: &str,
    folder_id: Option<&str>,
    moves: Vec<(DocumentItem, String)>,
) -> Result<ItemsMoveResult, AppError> {
    let mut moved = 0;
    let mut tx = pool.begin().await?;
    for (item, new_subfolder) in &moves {
        if item.folder_id.as_deref() == folder_id && *new_subfolder == item.subfolder {
            continue;
        }
        sqlx::query(
            "UPDATE document_items SET folder_id = ?, subfolder = ?, updated_at = ? WHERE id = ?",
        )
        .bind(folder_id)
        .bind(new_subfolder)
        .bind(now())
        .bind(&item.id)
        .execute(&mut *tx)
        .await?;
        reindex_item(&mut tx, &item.id, None).await?;
        moved += 1;
    }
    tx.commit().await?;
    let layout = load_layout(pool, workspace_id).await?;
    let ids: Vec<String> = moves.into_iter().map(|(item, _)| item.id).collect();
    let relocation_failures = relocate_ids(pool, workspace_id, &layout, &ids).await;
    Ok(ItemsMoveResult {
        moved,
        relocation_failures,
    })
}

// ---------------------------------------------------------------------------
// Relocation
// ---------------------------------------------------------------------------

pub(crate) async fn items_in(
    pool: &SqlitePool,
    workspace_id: &str,
    folder_ids: &[String],
) -> Result<Vec<String>, AppError> {
    Ok(sqlx::query_scalar(
        "SELECT id FROM document_items
         WHERE workspace_id = ? AND folder_id IN (SELECT value FROM json_each(?))",
    )
    .bind(workspace_id)
    .bind(serde_json::to_string(folder_ids).unwrap_or_else(|_| "[]".into()))
    .fetch_all(pool)
    .await?)
}

/// Moves the copies of every document in these folders; returns how many
/// could not be moved.
async fn relocate_folders(
    pool: &SqlitePool,
    workspace_id: &str,
    layout: &Layout,
    folder_ids: &[String],
) -> Result<u32, AppError> {
    let ids = items_in(pool, workspace_id, folder_ids).await?;
    Ok(relocate_ids(pool, workspace_id, layout, &ids).await)
}

/// Moves each document's copy to where the layout puts it, carrying on past
/// failures; returns how many failed.
pub(crate) async fn relocate_ids(
    pool: &SqlitePool,
    workspace_id: &str,
    layout: &Layout,
    ids: &[String],
) -> u32 {
    let mut failures = 0;
    for id in ids {
        if let Err(error) = relocate_item(pool, workspace_id, id, layout).await {
            eprintln!(
                "[documents] could not move a library copy: {}",
                error.code()
            );
            failures += 1;
        }
    }
    failures
}

// ---------------------------------------------------------------------------
// Sources mapped to a folder
// ---------------------------------------------------------------------------

async fn reindex_items(pool: &SqlitePool, ids: &[String]) -> Result<(), AppError> {
    let mut tx = pool.begin().await?;
    for id in ids {
        reindex_item(&mut tx, id, None).await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Directory segments of a source-relative file path (`a/b/file.pdf` -> a, b).
pub(crate) fn dir_segments(relative_path: &str) -> Vec<&str> {
    let dir = relative_path.rsplit_once('/').map_or("", |(dir, _)| dir);
    dir.split(['/', '\\'])
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "." && *s != "..")
        .take(MAX_SOURCE_DEPTH)
        .collect()
}

/// Finds or creates the child folders named by `segments` below `root_id`
/// and returns the deepest one. Used by scans, so it does not wait for the
/// agent.
pub(crate) async fn ensure_path(
    pool: &SqlitePool,
    workspace_id: &str,
    folders: &mut Vec<FolderRow>,
    root_id: &str,
    segments: &[&str],
) -> Result<String, AppError> {
    let mut current = root_id.to_owned();
    for segment in segments {
        current = ensure_child(pool, workspace_id, folders, Some(&current), None, segment).await?;
    }
    Ok(current)
}

/// Finds or creates the folder called `title` below `parent_id`, or at the top
/// of `section`. Titles keep the original names; on-disk names are sanitized.
pub(crate) async fn ensure_child(
    pool: &SqlitePool,
    workspace_id: &str,
    folders: &mut Vec<FolderRow>,
    parent_id: Option<&str>,
    section: Option<&str>,
    title: &str,
) -> Result<String, AppError> {
    let sanitized = sanitize_name(title, "folder");
    let siblings: Vec<&FolderRow> = folders
        .iter()
        .filter(|f| match parent_id {
            Some(parent) => f.parent_id.as_deref() == Some(parent),
            None => f.parent_id.is_none() && f.section.as_deref() == section,
        })
        .collect();
    let existing = siblings.iter().find(|f| f.title == title).or_else(|| {
        siblings
            .iter()
            .find(|f| f.folder_name.eq_ignore_ascii_case(&sanitized))
    });
    if let Some(folder) = existing {
        return Ok(folder.id.clone());
    }
    let names: Vec<&str> = siblings.iter().map(|f| f.folder_name.as_str()).collect();
    let row = FolderRow {
        id: Uuid::new_v4().to_string(),
        parent_id: parent_id.map(str::to_owned),
        section: parent_id
            .is_none()
            .then(|| section.map(str::to_owned))
            .flatten(),
        title: title.to_owned(),
        folder_name: unique_folder_name(title, &names),
        description: String::new(),
        sort_order: siblings
            .iter()
            .map(|f| f.sort_order)
            .max()
            .map_or(0, |max| max + 10),
        created_at: now(),
        updated_at: now(),
    };
    sqlx::query(
        "INSERT INTO document_folders
         (id, workspace_id, parent_id, section, title, folder_name, description, sort_order,
          created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, ?)",
    )
    .bind(&row.id)
    .bind(workspace_id)
    .bind(&row.parent_id)
    .bind(&row.section)
    .bind(&row.title)
    .bind(&row.folder_name)
    .bind(row.sort_order)
    .bind(&row.created_at)
    .bind(&row.updated_at)
    .execute(pool)
    .await?;
    let id = row.id.clone();
    folders.push(row);
    Ok(id)
}

/// Gives a folder the place and name its directory got outside the app. A
/// title that differs from the directory's name stays when only the place
/// changed.
pub(crate) async fn follow_directory(
    pool: &SqlitePool,
    workspace_id: &str,
    folders: &mut [FolderRow],
    id: &str,
    parent_id: Option<&str>,
    section: Option<&str>,
    name: &str,
) -> Result<(), AppError> {
    let folder_name =
        unique_folder_name(name, &sibling_names(folders, parent_id, section, Some(id)));
    let row = folders
        .iter_mut()
        .find(|f| f.id == id)
        .ok_or_else(|| AppError::not_found("document folder", id))?;
    if row.folder_name != name {
        row.title = name.to_owned();
    }
    row.folder_name = folder_name;
    row.parent_id = parent_id.map(str::to_owned);
    row.section = section.map(str::to_owned);
    row.updated_at = now();
    sqlx::query(
        "UPDATE document_folders SET parent_id = ?, section = ?, title = ?, folder_name = ?,
            updated_at = ?
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(&row.parent_id)
    .bind(&row.section)
    .bind(&row.title)
    .bind(&row.folder_name)
    .bind(&row.updated_at)
    .bind(id)
    .bind(workspace_id)
    .execute(pool)
    .await?;
    // The folder path is part of what search finds a document by.
    let ids = items_in(pool, workspace_id, &subtree(folders, id)).await?;
    reindex_items(pool, &ids).await
}

/// Places a source's unfiled documents under its target folder (matching its
/// sub-folders), then moves the copies of every document of that source that
/// sits in the target's subtree. Returns how many copies could not be moved.
pub(crate) async fn place_source_items(
    pool: &SqlitePool,
    workspace_id: &str,
    source_id: &str,
    target_id: &str,
) -> Result<u32, AppError> {
    let mut folders = load_folders(pool, workspace_id).await?;
    if find(&folders, target_id).is_none() {
        return Ok(0);
    }
    let unfiled: Vec<(String, String)> = sqlx::query_as(
        "SELECT i.id, o.relative_path FROM document_origins o
         JOIN document_items i ON i.id = o.item_id
         WHERE o.source_id = ? AND i.workspace_id = ? AND i.folder_id IS NULL
         ORDER BY o.relative_path",
    )
    .bind(source_id)
    .bind(workspace_id)
    .fetch_all(pool)
    .await?;
    let mut placed: HashSet<String> = HashSet::new();
    for (item_id, relative_path) in unfiled {
        if !placed.insert(item_id.clone()) {
            continue;
        }
        let segments = dir_segments(&relative_path);
        let folder_id = ensure_path(pool, workspace_id, &mut folders, target_id, &segments).await?;
        let mut tx = pool.begin().await?;
        sqlx::query(
            "UPDATE document_items SET folder_id = ?, subfolder = '', updated_at = ?
             WHERE id = ? AND folder_id IS NULL",
        )
        .bind(&folder_id)
        .bind(now())
        .bind(&item_id)
        .execute(&mut *tx)
        .await?;
        reindex_item(&mut tx, &item_id, None).await?;
        tx.commit().await?;
    }
    let subtree_ids = subtree(&folders, target_id);
    let ids: Vec<String> = sqlx::query_scalar(
        "SELECT DISTINCT i.id FROM document_origins o
         JOIN document_items i ON i.id = o.item_id
         WHERE o.source_id = ? AND i.workspace_id = ?
           AND i.folder_id IN (SELECT value FROM json_each(?))",
    )
    .bind(source_id)
    .bind(workspace_id)
    .bind(serde_json::to_string(&subtree_ids).unwrap_or_else(|_| "[]".into()))
    .fetch_all(pool)
    .await?;
    let layout = load_layout(pool, workspace_id).await?;
    Ok(relocate_ids(pool, workspace_id, &layout, &ids).await)
}

/// Folders linked to a TeamBin record.
pub(crate) async fn folders_for_target(
    pool: &SqlitePool,
    workspace_id: &str,
    target_type: &str,
    target_id: &str,
) -> Result<Vec<DocumentFolder>, AppError> {
    let linked: HashSet<String> = sqlx::query_scalar::<_, String>(
        "SELECT folder_id FROM document_links
         WHERE workspace_id = ? AND target_type = ? AND target_id = ? AND folder_id IS NOT NULL",
    )
    .bind(workspace_id)
    .bind(target_type)
    .bind(target_id)
    .fetch_all(pool)
    .await?
    .into_iter()
    .collect();
    if linked.is_empty() {
        return Ok(Vec::new());
    }
    let mut out: Vec<DocumentFolder> = folders_list(pool, workspace_id)
        .await?
        .into_iter()
        .filter(|f| linked.contains(&f.id))
        .collect();
    out.sort_by(|a, b| a.title.cmp(&b.title));
    Ok(out)
}
