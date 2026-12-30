//! Document collector: an index of team documents (files, links, notes, and
//! technical decisions) kept in a managed library folder.
//!
//! Source folders are read-only inputs; files are copied (never moved) into
//! `<library>/<category folder>/<subfolder>/`, or below a document folder
//! (ADR 0012) when the item is in one. Links, notes, and decisions are
//! written to the library as Markdown. Everything is local to this computer.

pub mod agent;
pub mod archive;
pub mod categorize;
pub mod copy;
pub mod export;
pub mod folders;
pub mod import;
pub mod library_sync;
pub mod markdown;
pub mod proposals;
pub mod recordings;
pub mod scan;

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::{SqliteConnection, SqlitePool};
use uuid::Uuid;

use crate::application::transcription;
use crate::application::workspace::ensure_workspace;
use crate::domain::documents::{
    folders_overlap, library_relative_path, markdown_file_name, normalize_tags, resolve_in_library,
    sanitize_name, sanitize_subfolder, split_list, validate_absolute_folder,
    validate_decision_status, validate_kind, validate_link_target, CategorizeSubject, CategoryRule,
    CATEGORIZE_TEXT_CHARS, DEFAULT_CATEGORIES,
};
use crate::domain::{normalize_optional, required, validate_evidence_url};
use crate::error::AppError;
use crate::infrastructure::document_library::{
    ensure_library_folders, move_in_library, remove_library_file, remove_top_folder,
    write_library_text,
};
use crate::infrastructure::document_text::{is_sheet_extension, SheetPreview};

use categorize::{CategorySource, DocumentCategorizer};
use folders::{DocumentFolder, FolderRow};

/// Serde helper for optional fields where an absent field keeps the value and
/// `null` (or an empty string) clears it.
pub(crate) fn double_option<'de, D>(deserializer: D) -> Result<Option<Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(Some(
        Option::<String>::deserialize(deserializer)?.filter(|value| !value.trim().is_empty()),
    ))
}

pub(crate) fn now() -> String {
    Utc::now().to_rfc3339()
}

// ---------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct DocumentCategory {
    pub id: String,
    pub slug: String,
    pub name: Option<String>,
    pub folder_name: String,
    pub keywords: String,
    pub extensions: String,
    pub sort_order: i64,
    pub is_fallback: bool,
    pub item_count: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanSummary {
    pub scanned: u32,
    pub added: u32,
    pub updated: u32,
    pub duplicates: u32,
    pub unchanged: u32,
    pub removed: u32,
    pub skipped: u32,
    pub failed: u32,
    pub unreadable_folders: u32,
}

impl ScanSummary {
    pub fn add(&mut self, other: &ScanSummary) {
        self.scanned += other.scanned;
        self.added += other.added;
        self.updated += other.updated;
        self.duplicates += other.duplicates;
        self.unchanged += other.unchanged;
        self.removed += other.removed;
        self.skipped += other.skipped;
        self.failed += other.failed;
        self.unreadable_folders += other.unreadable_folders;
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentSource {
    pub id: String,
    pub name: String,
    pub path: String,
    pub is_active: bool,
    pub available: bool,
    pub last_scanned_at: Option<String>,
    pub last_scan: Option<ScanSummary>,
    pub file_count: i64,
    /// Folder that scans place this source's new files under.
    pub target_folder_id: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentSettings {
    pub library_path: Option<String>,
    pub library_available: bool,
    /// Where recordings without a meeting are stored.
    pub recordings_folder_id: Option<String>,
    pub categories: Vec<DocumentCategory>,
    pub sources: Vec<DocumentSource>,
    pub item_count: i64,
    pub review_count: i64,
}

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct DocumentItem {
    pub id: String,
    /// Permanent number behind the `DOC-<n>` reference.
    pub ref_no: i64,
    pub kind: String,
    pub title: String,
    pub category_id: Option<String>,
    pub category_source: String,
    pub needs_review: bool,
    /// Document folder (ADR 0012); None keeps the category layout.
    pub folder_id: Option<String>,
    pub subfolder: String,
    pub library_path: Option<String>,
    pub file_name: Option<String>,
    pub extension: Option<String>,
    pub mime_type: Option<String>,
    pub size_bytes: Option<i64>,
    pub extraction_status: String,
    pub url: Option<String>,
    pub decision_number: Option<i64>,
    pub decision_status: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    /// Matching excerpt when the list comes from a text search.
    pub snippet: Option<String>,
    #[sqlx(skip)]
    pub tags: Vec<String>,
}

const ITEM_COLUMNS: &str =
    "i.id, i.ref_no, i.kind, i.title, i.category_id, i.category_source, i.needs_review, i.folder_id,
    i.subfolder, i.library_path, i.file_name, i.extension, i.mime_type, i.size_bytes,
    i.extraction_status, i.url, i.decision_number, i.decision_status, i.created_at, i.updated_at";

#[derive(Debug, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct DocumentOrigin {
    pub source_id: String,
    pub source_name: String,
    pub relative_path: String,
}

#[derive(Debug, Serialize, Deserialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct DocumentLink {
    pub target_type: String,
    pub target_id: String,
    /// Title of the linked record; None when it no longer exists.
    #[serde(default)]
    pub label: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentDetail {
    #[serde(flatten)]
    pub item: DocumentItem,
    pub body: String,
    pub decision_context: String,
    pub decision_consequences: String,
    pub decided_on: Option<String>,
    pub content_sha256: Option<String>,
    /// Text extracted from the file (shortened for display).
    pub extracted_text: Option<String>,
    pub origins: Vec<DocumentOrigin>,
    pub links: Vec<DocumentLink>,
    /// Absolute path of the library copy, when the library is available.
    pub absolute_path: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentSearchResult {
    pub items: Vec<DocumentItem>,
    pub total: i64,
}

/// How many matching documents share one value (a folder, a tag, ...).
#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct FacetCount {
    pub id: String,
    pub count: i64,
}

/// What the current search matches, grouped by the ways to narrow it further.
/// `total`, `folders`, and `unfiled` ignore the open folder, so the tree shows
/// where matches are; the rest counts only what is in it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentFacets {
    pub total: i64,
    /// Documents directly in each folder.
    pub folders: Vec<FacetCount>,
    pub unfiled: i64,
    pub categories: Vec<FacetCount>,
    pub tags: Vec<FacetCount>,
    pub kinds: Vec<FacetCount>,
    pub extensions: Vec<FacetCount>,
    pub needs_review: i64,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentSearchInput {
    pub workspace_id: String,
    pub query: Option<String>,
    pub kind: Option<String>,
    pub category_id: Option<String>,
    /// Only documents in this folder or any folder below it.
    pub folder_id: Option<String>,
    /// Only documents in folders of this section (`subject`, `third_party`).
    pub section: Option<String>,
    /// With `folder_id`: only documents directly in that folder.
    #[serde(default)]
    pub direct_only: bool,
    /// Only documents that are in no folder.
    #[serde(default)]
    pub unfiled: bool,
    /// Only documents that have every one of these tags.
    #[serde(default)]
    pub tags: Vec<String>,
    /// Lower-case file extension without the dot.
    pub extension: Option<String>,
    pub needs_review: Option<bool>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibrarySetInput {
    pub workspace_id: String,
    pub path: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceAddInput {
    pub workspace_id: String,
    pub path: String,
    pub name: Option<String>,
    #[serde(default)]
    pub target_folder_id: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceUpdateInput {
    pub workspace_id: String,
    pub id: String,
    pub name: Option<String>,
    pub is_active: Option<bool>,
    /// Absent keeps the target folder; null clears it.
    #[serde(default, deserialize_with = "double_option")]
    pub target_folder_id: Option<Option<String>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategorySaveInput {
    pub workspace_id: String,
    /// None creates a new category.
    pub id: Option<String>,
    pub name: Option<String>,
    pub keywords: String,
    pub extensions: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemCreateInput {
    pub workspace_id: String,
    pub kind: String,
    pub title: String,
    pub url: Option<String>,
    pub body: Option<String>,
    pub category_id: Option<String>,
    #[serde(default)]
    pub folder_id: Option<String>,
    pub subfolder: Option<String>,
    pub tags: Option<Vec<String>>,
    pub decision_status: Option<String>,
    pub decision_context: Option<String>,
    pub decision_consequences: Option<String>,
    pub decided_on: Option<String>,
}

/// Fields left as None keep their value.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemUpdateInput {
    pub workspace_id: String,
    pub id: String,
    pub title: Option<String>,
    pub url: Option<String>,
    pub body: Option<String>,
    pub category_id: Option<String>,
    /// Absent keeps the folder; null makes the document unfiled.
    #[serde(default, deserialize_with = "double_option")]
    pub folder_id: Option<Option<String>>,
    pub subfolder: Option<String>,
    pub tags: Option<Vec<String>>,
    pub needs_review: Option<bool>,
    pub decision_status: Option<String>,
    pub decision_context: Option<String>,
    pub decision_consequences: Option<String>,
    pub decided_on: Option<String>,
}

/// Links a document (`id`) or a folder (`folder_id`) to a TeamBin record.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemLinkInput {
    pub workspace_id: String,
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub folder_id: Option<String>,
    pub target_type: String,
    pub target_id: String,
}

/// Documents and folders linked to one TeamBin record.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentsForTarget {
    pub items: Vec<DocumentItem>,
    pub folders: Vec<DocumentFolder>,
}

// ---------------------------------------------------------------------------
// Settings, library, and categories
// ---------------------------------------------------------------------------

pub(crate) async fn library_root(
    pool: &SqlitePool,
    workspace_id: &str,
) -> Result<Option<PathBuf>, AppError> {
    let path: Option<Option<String>> =
        sqlx::query_scalar("SELECT library_path FROM document_settings WHERE workspace_id = ?")
            .bind(workspace_id)
            .fetch_optional(pool)
            .await?;
    Ok(path.flatten().map(PathBuf::from))
}

/// The library folder, which must be configured and reachable.
pub(crate) async fn require_library(
    pool: &SqlitePool,
    workspace_id: &str,
) -> Result<PathBuf, AppError> {
    let root = library_root(pool, workspace_id)
        .await?
        .ok_or_else(|| AppError::invalid("errors.invalid.documentLibraryMissing"))?;
    if !root.is_dir() {
        return Err(AppError::invalid(
            "errors.invalid.documentLibraryUnavailable",
        ));
    }
    Ok(root)
}

/// Categories of the workspace, creating the built-in set on first use.
pub(crate) async fn ensure_categories(
    pool: &SqlitePool,
    workspace_id: &str,
) -> Result<Vec<DocumentCategory>, AppError> {
    let existing: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM document_categories WHERE workspace_id = ?")
            .bind(workspace_id)
            .fetch_one(pool)
            .await?;
    if existing == 0 {
        let created_at = now();
        let mut tx = pool.begin().await?;
        for (index, category) in DEFAULT_CATEGORIES.iter().enumerate() {
            sqlx::query(
                "INSERT OR IGNORE INTO document_categories
                 (id, workspace_id, slug, name, folder_name, keywords, extensions, sort_order,
                  is_fallback, created_at, updated_at)
                 VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(Uuid::new_v4().to_string())
            .bind(workspace_id)
            .bind(category.slug)
            .bind(category.folder_name)
            .bind(category.keywords)
            .bind(category.extensions)
            .bind(index as i64 * 10)
            .bind(category.is_fallback)
            .bind(&created_at)
            .bind(&created_at)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
    }
    Ok(sqlx::query_as::<_, DocumentCategory>(
        "SELECT c.id, c.slug, c.name, c.folder_name, c.keywords, c.extensions, c.sort_order,
                c.is_fallback,
                (SELECT COUNT(*) FROM document_items i WHERE i.category_id = c.id) AS item_count
         FROM document_categories c WHERE c.workspace_id = ? ORDER BY c.sort_order, c.folder_name",
    )
    .bind(workspace_id)
    .fetch_all(pool)
    .await?)
}

pub(crate) fn category_rules(categories: &[DocumentCategory]) -> Vec<CategoryRule> {
    categories
        .iter()
        .map(|c| CategoryRule {
            id: c.id.clone(),
            slug: c.slug.clone(),
            keywords: split_list(&c.keywords),
            extensions: split_list(&c.extensions),
            is_fallback: c.is_fallback,
        })
        .collect()
}

fn folder_for<'a>(categories: &'a [DocumentCategory], category_id: Option<&str>) -> &'a str {
    categories
        .iter()
        .find(|c| Some(c.id.as_str()) == category_id)
        .or_else(|| categories.iter().find(|c| c.is_fallback))
        .map_or("99-Unsorted", |c| c.folder_name.as_str())
}

/// Categories and folders, loaded once per operation, that decide where an
/// item's library copy lives.
#[derive(Debug, Clone)]
pub(crate) struct Layout {
    pub categories: Vec<DocumentCategory>,
    pub folders: Vec<FolderRow>,
}

impl Layout {
    /// Library-relative folder of an item: below its document folder when it
    /// is in one, else `<category folder>/<subfolder>`.
    pub fn item_dir(
        &self,
        folder_id: Option<&str>,
        category_id: Option<&str>,
        subfolder: &str,
    ) -> String {
        folder_id
            .and_then(|id| folders::folder_dir(&self.folders, id, subfolder))
            .unwrap_or_else(|| item_dir(&self.categories, category_id, subfolder))
    }

    fn dir_of(&self, item: &DocumentItem) -> String {
        self.item_dir(
            item.folder_id.as_deref(),
            item.category_id.as_deref(),
            &item.subfolder,
        )
    }
}

pub(crate) async fn load_layout(pool: &SqlitePool, workspace_id: &str) -> Result<Layout, AppError> {
    Ok(Layout {
        categories: ensure_categories(pool, workspace_id).await?,
        folders: folders::load_folders(pool, workspace_id).await?,
    })
}

/// Library-relative folder of an unfiled item: `<category folder>/<subfolder>`.
pub(crate) fn item_dir(
    categories: &[DocumentCategory],
    category_id: Option<&str>,
    subfolder: &str,
) -> String {
    let marker = "\u{0}";
    let path = library_relative_path(folder_for(categories, category_id), subfolder, marker);
    path.trim_end_matches(marker)
        .trim_end_matches('/')
        .to_owned()
}

pub async fn settings_get(
    pool: &SqlitePool,
    workspace_id: &str,
) -> Result<DocumentSettings, AppError> {
    ensure_workspace(pool, workspace_id).await?;
    let categories = ensure_categories(pool, workspace_id).await?;
    let library_path = library_root(pool, workspace_id).await?;
    let recordings_folder_id = sqlx::query_scalar::<_, Option<String>>(
        "SELECT recordings_folder_id FROM document_settings WHERE workspace_id = ?",
    )
    .bind(workspace_id)
    .fetch_optional(pool)
    .await?
    .flatten();
    #[derive(sqlx::FromRow)]
    struct SourceRow {
        id: String,
        name: String,
        path: String,
        is_active: bool,
        last_scanned_at: Option<String>,
        last_scan_summary: Option<String>,
        file_count: i64,
        target_folder_id: Option<String>,
    }
    let rows = sqlx::query_as::<_, SourceRow>(
        "SELECT s.id, s.name, s.path, s.is_active, s.last_scanned_at, s.last_scan_summary, s.target_folder_id,
                (SELECT COUNT(*) FROM document_origins o WHERE o.source_id = s.id AND o.item_id IS NOT NULL) AS file_count
         FROM document_sources s WHERE s.workspace_id = ? ORDER BY s.created_at",
    )
    .bind(workspace_id)
    .fetch_all(pool)
    .await?;
    let sources = rows
        .into_iter()
        .map(|row| DocumentSource {
            available: Path::new(&row.path).is_dir(),
            last_scan: row
                .last_scan_summary
                .and_then(|json| serde_json::from_str(&json).ok()),
            id: row.id,
            name: row.name,
            path: row.path,
            is_active: row.is_active,
            last_scanned_at: row.last_scanned_at,
            file_count: row.file_count,
            target_folder_id: row.target_folder_id,
        })
        .collect();
    let (item_count, review_count): (i64, i64) = sqlx::query_as(
        "SELECT COUNT(*), COALESCE(SUM(needs_review), 0) FROM document_items WHERE workspace_id = ?",
    )
    .bind(workspace_id)
    .fetch_one(pool)
    .await?;
    Ok(DocumentSettings {
        library_available: library_path.as_ref().is_some_and(|p| p.is_dir()),
        library_path: library_path.map(|p| p.to_string_lossy().into_owned()),
        recordings_folder_id,
        categories,
        sources,
        item_count,
        review_count,
    })
}

async fn source_paths(
    pool: &SqlitePool,
    workspace_id: &str,
) -> Result<Vec<(String, PathBuf)>, AppError> {
    let rows: Vec<(String, String)> =
        sqlx::query_as("SELECT id, path FROM document_sources WHERE workspace_id = ?")
            .bind(workspace_id)
            .fetch_all(pool)
            .await?;
    Ok(rows
        .into_iter()
        .map(|(id, path)| (id, PathBuf::from(path)))
        .collect())
}

/// Sets the library folder. It cannot overlap a source folder, and it cannot
/// change once documents were copied into another folder.
pub async fn library_set(
    pool: &SqlitePool,
    input: LibrarySetInput,
) -> Result<DocumentSettings, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let root = validate_absolute_folder(&input.path)?;
    for (_, source) in source_paths(pool, &input.workspace_id).await? {
        if folders_overlap(&root, &source) {
            return Err(AppError::invalid("errors.invalid.documentFoldersOverlap"));
        }
    }
    let current = library_root(pool, &input.workspace_id).await?;
    if current.as_deref().is_some_and(|c| c != root) {
        let stored: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM document_items WHERE workspace_id = ? AND library_path IS NOT NULL",
        )
        .bind(&input.workspace_id)
        .fetch_one(pool)
        .await?;
        if stored > 0 {
            return Err(AppError::invalid("errors.invalid.documentLibraryInUse"));
        }
    }
    let categories = ensure_categories(pool, &input.workspace_id).await?;
    let folders: Vec<String> = categories.iter().map(|c| c.folder_name.clone()).collect();
    ensure_library_folders(&root, &folders)?;
    sqlx::query(
        "INSERT INTO document_settings (workspace_id, library_path, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(workspace_id) DO UPDATE SET library_path = excluded.library_path, updated_at = excluded.updated_at",
    )
    .bind(&input.workspace_id)
    .bind(root.to_string_lossy().as_ref())
    .bind(now())
    .execute(pool)
    .await?;
    // Links, notes, and decisions created before the library existed.
    let pending: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM document_items WHERE workspace_id = ? AND kind != 'file' AND library_path IS NULL",
    )
    .bind(&input.workspace_id)
    .fetch_all(pool)
    .await?;
    for id in pending {
        refresh_text_copy(pool, &input.workspace_id, &id).await?;
    }
    settings_get(pool, &input.workspace_id).await
}

pub async fn category_save(
    pool: &SqlitePool,
    input: CategorySaveInput,
) -> Result<DocumentCategory, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    agent::ensure_idle(&input.workspace_id)?;
    let categories = ensure_categories(pool, &input.workspace_id).await?;
    let name = normalize_optional(input.name);
    let keywords = split_list(&input.keywords).join(", ");
    let extensions = split_list(&input.extensions).join(", ");
    let updated_at = now();
    let id = match input.id {
        Some(id) => {
            let result = sqlx::query(
                "UPDATE document_categories SET name = ?, keywords = ?, extensions = ?, updated_at = ?
                 WHERE id = ? AND workspace_id = ?",
            )
            .bind(&name)
            .bind(&keywords)
            .bind(&extensions)
            .bind(&updated_at)
            .bind(&id)
            .bind(&input.workspace_id)
            .execute(pool)
            .await?;
            if result.rows_affected() == 0 {
                return Err(AppError::not_found("document category", &id));
            }
            id
        }
        None => {
            let name = required(name.unwrap_or_default(), "document category name")?;
            let sort_order = categories
                .iter()
                .filter(|c| !c.is_fallback)
                .map(|c| c.sort_order)
                .max()
                .unwrap_or(0)
                + 10;
            let number = (sort_order / 10 + 1).min(98);
            let mut folder_name = format!(
                "{number:02}-{}",
                sanitize_name(&name, "Category").replace(' ', "-")
            );
            let mut n = 2;
            while categories
                .iter()
                .any(|c| c.folder_name.eq_ignore_ascii_case(&folder_name))
            {
                folder_name = format!(
                    "{number:02}-{}-{n}",
                    sanitize_name(&name, "Category").replace(' ', "-")
                );
                n += 1;
            }
            let id = Uuid::new_v4().to_string();
            sqlx::query(
                "INSERT INTO document_categories
                 (id, workspace_id, slug, name, folder_name, keywords, extensions, sort_order,
                  is_fallback, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)",
            )
            .bind(&id)
            .bind(&input.workspace_id)
            .bind(format!("custom-{}", &id[..8]))
            .bind(&name)
            .bind(&folder_name)
            .bind(&keywords)
            .bind(&extensions)
            .bind(sort_order)
            .bind(&updated_at)
            .bind(&updated_at)
            .execute(pool)
            .await?;
            if let Some(root) = library_root(pool, &input.workspace_id)
                .await?
                .filter(|r| r.is_dir())
            {
                ensure_library_folders(&root, &[folder_name])?;
            }
            id
        }
    };
    ensure_categories(pool, &input.workspace_id)
        .await?
        .into_iter()
        .find(|c| c.id == id)
        .ok_or_else(|| AppError::not_found("document category", &id))
}

/// Deletes an empty, non-fallback category.
pub async fn category_delete(
    pool: &SqlitePool,
    workspace_id: &str,
    id: &str,
) -> Result<(), AppError> {
    agent::ensure_idle(workspace_id)?;
    let categories = ensure_categories(pool, workspace_id).await?;
    let category = categories
        .iter()
        .find(|c| c.id == id)
        .ok_or_else(|| AppError::not_found("document category", id))?;
    if category.is_fallback || category.item_count > 0 {
        return Err(AppError::invalid("errors.invalid.documentCategoryNotEmpty"));
    }
    sqlx::query("DELETE FROM document_categories WHERE id = ? AND workspace_id = ?")
        .bind(id)
        .bind(workspace_id)
        .execute(pool)
        .await?;
    if let Some(root) = library_root(pool, workspace_id)
        .await?
        .filter(|r| r.is_dir())
    {
        remove_top_folder(&root, &category.folder_name);
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

pub async fn source_add(
    pool: &SqlitePool,
    input: SourceAddInput,
) -> Result<DocumentSettings, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let path = validate_absolute_folder(&input.path)?;
    if !path.is_dir() {
        return Err(AppError::invalid("errors.invalid.documentSourceMissing"));
    }
    if let Some(root) = library_root(pool, &input.workspace_id).await? {
        if folders_overlap(&root, &path) {
            return Err(AppError::invalid("errors.invalid.documentFoldersOverlap"));
        }
    }
    for (_, existing) in source_paths(pool, &input.workspace_id).await? {
        if folders_overlap(&existing, &path) {
            return Err(AppError::invalid("errors.invalid.documentSourceOverlap"));
        }
    }
    let name = normalize_optional(input.name).unwrap_or_else(|| {
        path.file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| path.to_string_lossy().into_owned())
    });
    let target_folder_id = normalize_optional(input.target_folder_id);
    if let Some(folder_id) = &target_folder_id {
        folders::validate_folder(pool, &input.workspace_id, folder_id).await?;
    }
    let created_at = now();
    sqlx::query(
        "INSERT INTO document_sources
         (id, workspace_id, name, path, is_active, target_folder_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?, ?)",
    )
    .bind(Uuid::new_v4().to_string())
    .bind(&input.workspace_id)
    .bind(&name)
    .bind(path.to_string_lossy().as_ref())
    .bind(&target_folder_id)
    .bind(&created_at)
    .bind(&created_at)
    .execute(pool)
    .await?;
    settings_get(pool, &input.workspace_id).await
}

pub async fn source_update(
    pool: &SqlitePool,
    input: SourceUpdateInput,
) -> Result<DocumentSettings, AppError> {
    let name = match input.name {
        Some(name) => Some(required(name, "document source name")?),
        None => None,
    };
    if let Some(target) = &input.target_folder_id {
        // Placing the source's documents moves library copies.
        agent::ensure_idle(&input.workspace_id)?;
        if let Some(folder_id) = target {
            folders::validate_folder(pool, &input.workspace_id, folder_id).await?;
        }
    }
    let result = sqlx::query(
        "UPDATE document_sources SET name = COALESCE(?, name), is_active = COALESCE(?, is_active),
            target_folder_id = CASE WHEN ? THEN ? ELSE target_folder_id END, updated_at = ?
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(name)
    .bind(input.is_active)
    .bind(input.target_folder_id.is_some())
    .bind(input.target_folder_id.clone().flatten())
    .bind(now())
    .bind(&input.id)
    .bind(&input.workspace_id)
    .execute(pool)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("document source", &input.id));
    }
    if let Some(Some(folder_id)) = &input.target_folder_id {
        let failures =
            folders::place_source_items(pool, &input.workspace_id, &input.id, folder_id).await?;
        if failures > 0 {
            eprintln!("[documents] {failures} library copies could not be moved");
        }
    }
    settings_get(pool, &input.workspace_id).await
}

/// Forgets a source folder. Documents already copied stay in the library.
pub async fn source_remove(
    pool: &SqlitePool,
    workspace_id: &str,
    id: &str,
) -> Result<DocumentSettings, AppError> {
    let result = sqlx::query("DELETE FROM document_sources WHERE id = ? AND workspace_id = ?")
        .bind(id)
        .bind(workspace_id)
        .execute(pool)
        .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("document source", id));
    }
    settings_get(pool, workspace_id).await
}

// ---------------------------------------------------------------------------
// Full-text index
// ---------------------------------------------------------------------------

/// Normalization applied to indexed text and queries alike, so Arabic and
/// Persian letter variants and zero-width joiners do not split matches.
pub(crate) fn normalize_search_text(text: &str) -> String {
    text.chars()
        .filter_map(|c| match c {
            'ي' => Some('ی'),
            'ك' => Some('ک'),
            '\u{200c}' | '\u{200d}' => None,
            other => Some(other),
        })
        .collect()
}

/// Rebuilds the full-text row of an item. `content` replaces the extracted
/// text; None keeps what is indexed now.
pub(crate) async fn reindex_item(
    conn: &mut SqliteConnection,
    item_id: &str,
    content: Option<String>,
) -> Result<(), AppError> {
    #[derive(sqlx::FromRow)]
    struct Row {
        doc_no: i64,
        title: String,
        body: String,
        url: Option<String>,
        file_name: Option<String>,
        subfolder: String,
        decision_context: String,
        decision_consequences: String,
    }
    let row = sqlx::query_as::<_, Row>(
        "SELECT doc_no, title, body, url, file_name, subfolder, decision_context, decision_consequences
         FROM document_items WHERE id = ?",
    )
    .bind(item_id)
    .fetch_optional(&mut *conn)
    .await?
    .ok_or_else(|| AppError::not_found("document", item_id))?;
    let content = match content {
        Some(content) => content,
        None => sqlx::query_scalar::<_, String>("SELECT content FROM document_fts WHERE rowid = ?")
            .bind(row.doc_no)
            .fetch_optional(&mut *conn)
            .await?
            .unwrap_or_default(),
    };
    let tags: Vec<String> =
        sqlx::query_scalar("SELECT tag FROM document_item_tags WHERE item_id = ? ORDER BY tag")
            .bind(item_id)
            .fetch_all(&mut *conn)
            .await?;
    let origins: Vec<String> =
        sqlx::query_scalar("SELECT relative_path FROM document_origins WHERE item_id = ?")
            .bind(item_id)
            .fetch_all(&mut *conn)
            .await?;
    let folder_titles: Vec<String> = sqlx::query_scalar(
        "WITH RECURSIVE up(id, title, parent_id, depth) AS (
            SELECT f.id, f.title, f.parent_id, 0 FROM document_folders f
            JOIN document_items i ON i.folder_id = f.id WHERE i.id = ?
            UNION ALL
            SELECT f.id, f.title, f.parent_id, up.depth + 1
            FROM document_folders f JOIN up ON f.id = up.parent_id WHERE up.depth < 64)
         SELECT title FROM up",
    )
    .bind(item_id)
    .fetch_all(&mut *conn)
    .await?;
    let body = [
        row.body.as_str(),
        row.decision_context.as_str(),
        row.decision_consequences.as_str(),
        row.url.as_deref().unwrap_or_default(),
        row.file_name.as_deref().unwrap_or_default(),
        row.subfolder.as_str(),
        &origins.join("\n"),
        &folder_titles.join("\n"),
    ]
    .iter()
    .filter(|part| !part.is_empty())
    .copied()
    .collect::<Vec<_>>()
    .join("\n");
    sqlx::query("DELETE FROM document_fts WHERE rowid = ?")
        .bind(row.doc_no)
        .execute(&mut *conn)
        .await?;
    sqlx::query(
        "INSERT INTO document_fts (rowid, title, body, content, tags) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(row.doc_no)
    .bind(normalize_search_text(&row.title))
    .bind(normalize_search_text(&body))
    .bind(normalize_search_text(&content))
    .bind(tags.join(" "))
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// The number in a typed reference: `DOC-42`, `doc42`, or `#42`.
pub(crate) fn parse_reference(raw: &str) -> Option<i64> {
    let text = raw.trim().to_ascii_lowercase();
    let digits = text.strip_prefix('#').or_else(|| {
        text.strip_prefix("doc")
            .map(|r| r.strip_prefix('-').unwrap_or(r))
    })?;
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse().ok()
}

/// FTS5 query for what the user typed: every word must match, each as a prefix.
pub(crate) fn fts_query(raw: &str) -> Option<String> {
    let words: Vec<String> = normalize_search_text(raw)
        .split(|c: char| !c.is_alphanumeric() && c != '_' && c != '-')
        .flat_map(|word| word.split('-'))
        .filter(|word| !word.is_empty())
        .map(|word| format!("\"{}\"*", word.replace('"', "")))
        .collect();
    if words.is_empty() {
        None
    } else {
        Some(words.join(" "))
    }
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

async fn attach_tags(pool: &SqlitePool, items: &mut [DocumentItem]) -> Result<(), AppError> {
    if items.is_empty() {
        return Ok(());
    }
    let placeholders = vec!["?"; items.len()].join(", ");
    let sql = format!("SELECT item_id, tag FROM document_item_tags WHERE item_id IN ({placeholders}) ORDER BY tag");
    let mut query = sqlx::query_as::<_, (String, String)>(sqlx::AssertSqlSafe(sql));
    for item in items.iter() {
        query = query.bind(&item.id);
    }
    let mut by_item: HashMap<String, Vec<String>> = HashMap::new();
    for (item_id, tag) in query.fetch_all(pool).await? {
        by_item.entry(item_id).or_default().push(tag);
    }
    for item in items.iter_mut() {
        item.tags = by_item.remove(&item.id).unwrap_or_default();
    }
    Ok(())
}

#[derive(Clone, Copy, PartialEq)]
enum Scope {
    /// Only the folder, section, or unfiled documents the input names.
    Location,
    Library,
}

/// FROM and WHERE of a document search, with its values in order.
struct ItemFilter {
    from: &'static str,
    where_sql: String,
    binds: Vec<String>,
    /// Matches text, so results can be ranked and have an excerpt.
    text: bool,
}

async fn item_filter(
    pool: &SqlitePool,
    input: &DocumentSearchInput,
    scope: Scope,
) -> Result<ItemFilter, AppError> {
    // A typed reference finds exactly that document; otherwise search the text.
    let reference = match input.query.as_deref().and_then(parse_reference) {
        Some(number) => {
            sqlx::query_scalar::<_, String>(
                "SELECT id FROM document_items WHERE workspace_id = ? AND ref_no = ?",
            )
            .bind(&input.workspace_id)
            .bind(number)
            .fetch_optional(pool)
            .await?
        }
        None => None,
    };
    let match_query = match reference {
        Some(_) => None,
        None => input.query.as_deref().and_then(fts_query),
    };

    let mut filters = vec!["i.workspace_id = ?".to_owned()];
    let mut binds: Vec<String> = vec![input.workspace_id.clone()];
    if let Some(id) = reference {
        filters.push("i.id = ?".into());
        binds.push(id);
    }
    if let Some(kind) = input.kind.clone().filter(|k| !k.is_empty()) {
        filters.push("i.kind = ?".into());
        binds.push(kind);
    }
    if let Some(category_id) = input.category_id.clone().filter(|c| !c.is_empty()) {
        filters.push("i.category_id = ?".into());
        binds.push(category_id);
    }
    if scope == Scope::Location {
        if let Some(folder_id) = input.folder_id.clone().filter(|f| !f.is_empty()) {
            if input.direct_only {
                filters.push("i.folder_id = ?".into());
                binds.push(folder_id);
            } else {
                filters.push(
                    "i.folder_id IN (WITH RECURSIVE sub(id) AS (SELECT ?
                UNION SELECT f.id FROM document_folders f JOIN sub ON f.parent_id = sub.id)
             SELECT id FROM sub)"
                        .into(),
                );
                binds.push(folder_id);
            }
        }
        if let Some(section) = input.section.clone().filter(|s| !s.is_empty()) {
            filters.push(
                "i.folder_id IN (WITH RECURSIVE sub(id) AS (
                SELECT id FROM document_folders WHERE workspace_id = ? AND section = ?
                UNION SELECT f.id FROM document_folders f JOIN sub ON f.parent_id = sub.id)
             SELECT id FROM sub)"
                    .into(),
            );
            binds.push(input.workspace_id.clone());
            binds.push(section);
        }
        if input.unfiled {
            filters.push("i.folder_id IS NULL".into());
        }
    }
    for tag in normalize_tags(input.tags.clone()) {
        filters.push(
            "EXISTS (SELECT 1 FROM document_item_tags t WHERE t.item_id = i.id AND t.tag = ?)"
                .into(),
        );
        binds.push(tag);
    }
    if let Some(extension) = input.extension.clone().filter(|e| !e.is_empty()) {
        filters.push("i.extension = ?".into());
        binds.push(extension.to_lowercase());
    }
    if let Some(needs_review) = input.needs_review {
        filters.push(
            if needs_review {
                "i.needs_review = 1"
            } else {
                "i.needs_review = 0"
            }
            .into(),
        );
    }
    let from = match &match_query {
        Some(query) => {
            filters.push("document_fts MATCH ?".into());
            binds.push(query.clone());
            "document_fts JOIN document_items i ON i.doc_no = document_fts.rowid"
        }
        None => "document_items i",
    };
    Ok(ItemFilter {
        from,
        where_sql: filters.join(" AND "),
        binds,
        text: match_query.is_some(),
    })
}

impl ItemFilter {
    async fn count(&self, pool: &SqlitePool, extra: &str) -> Result<i64, AppError> {
        let sql = format!(
            "SELECT COUNT(*) FROM {} WHERE {}{extra}",
            self.from, self.where_sql
        );
        let mut query = sqlx::query_scalar::<_, i64>(sqlx::AssertSqlSafe(sql));
        for bind in &self.binds {
            query = query.bind(bind);
        }
        Ok(query.fetch_one(pool).await?)
    }

    /// Matching documents per value of `column`, most common first.
    async fn group(
        &self,
        pool: &SqlitePool,
        column: &str,
        join: &str,
    ) -> Result<Vec<FacetCount>, AppError> {
        let sql = format!(
            "SELECT {column} AS id, COUNT(*) AS count FROM {} {join}
             WHERE {} AND {column} IS NOT NULL GROUP BY {column} ORDER BY count DESC, id",
            self.from, self.where_sql
        );
        let mut query = sqlx::query_as::<_, FacetCount>(sqlx::AssertSqlSafe(sql));
        for bind in &self.binds {
            query = query.bind(bind);
        }
        Ok(query.fetch_all(pool).await?)
    }
}

pub async fn search(
    pool: &SqlitePool,
    input: DocumentSearchInput,
) -> Result<DocumentSearchResult, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let limit = input.limit.unwrap_or(100).clamp(1, 500);
    let offset = input.offset.unwrap_or(0).max(0);
    let filter = item_filter(pool, &input, Scope::Location).await?;
    let (order, snippet) = if filter.text {
        (
            "bm25(document_fts, 10.0, 4.0, 1.0, 6.0), i.updated_at DESC",
            "snippet(document_fts, -1, '', '', '…', 18)",
        )
    } else {
        ("i.updated_at DESC", "NULL")
    };
    let total = filter.count(pool, "").await?;
    let sql = format!(
        "SELECT {ITEM_COLUMNS}, {snippet} AS snippet FROM {} WHERE {} ORDER BY {order} LIMIT ? OFFSET ?",
        filter.from, filter.where_sql
    );
    let mut query = sqlx::query_as::<_, DocumentItem>(sqlx::AssertSqlSafe(sql));
    for bind in &filter.binds {
        query = query.bind(bind);
    }
    let mut items = query.bind(limit).bind(offset).fetch_all(pool).await?;
    attach_tags(pool, &mut items).await?;
    Ok(DocumentSearchResult { items, total })
}

pub async fn facets(
    pool: &SqlitePool,
    input: DocumentSearchInput,
) -> Result<DocumentFacets, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let library = item_filter(pool, &input, Scope::Library).await?;
    let here = item_filter(pool, &input, Scope::Location).await?;
    Ok(DocumentFacets {
        total: library.count(pool, "").await?,
        folders: library.group(pool, "i.folder_id", "").await?,
        unfiled: library.count(pool, " AND i.folder_id IS NULL").await?,
        categories: here.group(pool, "i.category_id", "").await?,
        tags: here
            .group(
                pool,
                "it.tag",
                "JOIN document_item_tags it ON it.item_id = i.id",
            )
            .await?,
        kinds: here.group(pool, "i.kind", "").await?,
        extensions: here.group(pool, "i.extension", "").await?,
        needs_review: here.count(pool, " AND i.needs_review = 1").await?,
    })
}

pub(crate) async fn load_item(
    pool: &SqlitePool,
    workspace_id: &str,
    id: &str,
) -> Result<DocumentItem, AppError> {
    let sql = format!("SELECT {ITEM_COLUMNS}, NULL AS snippet FROM document_items i WHERE i.id = ? AND i.workspace_id = ?");
    let mut item = sqlx::query_as::<_, DocumentItem>(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .bind(workspace_id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::not_found("document", id))?;
    attach_tags(pool, std::slice::from_mut(&mut item)).await?;
    Ok(item)
}

const DETAIL_TEXT_CHARS: usize = 20_000;

pub async fn item_get(
    pool: &SqlitePool,
    workspace_id: &str,
    id: &str,
) -> Result<DocumentDetail, AppError> {
    let item = load_item(pool, workspace_id, id).await?;
    #[derive(sqlx::FromRow)]
    struct Extra {
        doc_no: i64,
        body: String,
        decision_context: String,
        decision_consequences: String,
        decided_on: Option<String>,
        content_sha256: Option<String>,
    }
    let extra = sqlx::query_as::<_, Extra>(
        "SELECT doc_no, body, decision_context, decision_consequences, decided_on, content_sha256
         FROM document_items WHERE id = ?",
    )
    .bind(id)
    .fetch_one(pool)
    .await?;
    let extracted_text: Option<String> = if item.kind == "file" {
        sqlx::query_scalar::<_, String>("SELECT content FROM document_fts WHERE rowid = ?")
            .bind(extra.doc_no)
            .fetch_optional(pool)
            .await?
            .filter(|text| !text.is_empty())
            .map(|text| {
                crate::infrastructure::document_text::truncate_chars(text, DETAIL_TEXT_CHARS)
            })
    } else {
        None
    };
    let origins = sqlx::query_as::<_, DocumentOrigin>(
        "SELECT o.source_id, s.name AS source_name, o.relative_path
         FROM document_origins o JOIN document_sources s ON s.id = o.source_id
         WHERE o.item_id = ? ORDER BY s.name, o.relative_path",
    )
    .bind(id)
    .fetch_all(pool)
    .await?;
    let links = links_of(pool, &LinkOwner::Item(id.to_owned())).await?;
    let absolute_path = match (&item.library_path, library_root(pool, workspace_id).await?) {
        (Some(relative), Some(root)) => resolve_in_library(&root, relative)
            .ok()
            .filter(|p| p.exists())
            .map(|p| p.to_string_lossy().into_owned()),
        _ => None,
    };
    Ok(DocumentDetail {
        item,
        body: extra.body,
        decision_context: extra.decision_context,
        decision_consequences: extra.decision_consequences,
        decided_on: extra.decided_on,
        content_sha256: extra.content_sha256,
        extracted_text,
        origins,
        links,
        absolute_path,
    })
}

async fn validate_category(
    categories: &[DocumentCategory],
    category_id: Option<String>,
) -> Result<Option<String>, AppError> {
    match category_id.filter(|c| !c.is_empty()) {
        Some(id) if categories.iter().any(|c| c.id == id) => Ok(Some(id)),
        Some(id) => Err(AppError::not_found("document category", id)),
        None => Ok(None),
    }
}

fn validate_date(value: Option<String>) -> Result<Option<String>, AppError> {
    match normalize_optional(value) {
        Some(date) => chrono::NaiveDate::parse_from_str(&date, "%Y-%m-%d")
            .map(|_| Some(date))
            .map_err(|_| AppError::invalid("errors.invalid.dateFormat")),
        None => Ok(None),
    }
}

async fn replace_tags(
    conn: &mut SqliteConnection,
    item_id: &str,
    tags: Vec<String>,
) -> Result<(), AppError> {
    sqlx::query("DELETE FROM document_item_tags WHERE item_id = ?")
        .bind(item_id)
        .execute(&mut *conn)
        .await?;
    for tag in normalize_tags(tags) {
        sqlx::query("INSERT OR IGNORE INTO document_item_tags (item_id, tag) VALUES (?, ?)")
            .bind(item_id)
            .bind(tag)
            .execute(&mut *conn)
            .await?;
    }
    Ok(())
}

/// Creates a link, note, or decision. Files only enter through scans.
pub async fn item_create(
    pool: &SqlitePool,
    categorizer: &dyn DocumentCategorizer,
    input: ItemCreateInput,
) -> Result<DocumentDetail, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    validate_kind(&input.kind)?;
    if input.kind == "file" {
        return Err(AppError::InvalidInput(
            "files are added by scanning a source folder".into(),
        ));
    }
    let categories = ensure_categories(pool, &input.workspace_id).await?;
    let title = required(input.title, "document title")?;
    let folder_id = normalize_optional(input.folder_id);
    if let Some(folder_id) = &folder_id {
        folders::validate_folder(pool, &input.workspace_id, folder_id).await?;
    }
    let url = match (&input.kind[..], input.url) {
        ("link", Some(url)) => Some(validate_evidence_url(url)?),
        ("link", None) => return Err(AppError::required("document URL")),
        (_, url) => normalize_optional(url),
    };
    let body = input.body.unwrap_or_default().trim().to_owned();
    let (decision_status, decided_on) = if input.kind == "decision" {
        (
            Some(validate_decision_status(input.decision_status)?),
            validate_date(input.decided_on)?,
        )
    } else {
        (None, None)
    };
    let (category_id, category_source, needs_review) =
        match validate_category(&categories, input.category_id).await? {
            Some(id) => (Some(id), CategorySource::Manual, false),
            None => {
                let subject = CategorizeSubject {
                    kind: input.kind.clone(),
                    title: title.clone(),
                    relative_path: url.clone(),
                    extension: None,
                    text_head: body.chars().take(CATEGORIZE_TEXT_CHARS).collect(),
                };
                match categorizer
                    .suggest(&subject, &category_rules(&categories))
                    .await
                {
                    Some(s) => (Some(s.category_id), s.source, s.needs_review),
                    None => (None, CategorySource::Rule, true),
                }
            }
        };
    let id = Uuid::new_v4().to_string();
    let created_at = now();
    let mut tx = pool.begin().await?;
    let decision_number: Option<i64> = if input.kind == "decision" {
        Some(
            sqlx::query_scalar(
                "SELECT COALESCE(MAX(decision_number), 0) + 1 FROM document_items WHERE workspace_id = ?",
            )
            .bind(&input.workspace_id)
            .fetch_one(&mut *tx)
            .await?,
        )
    } else {
        None
    };
    sqlx::query(
        "INSERT INTO document_items
         (id, workspace_id, kind, title, category_id, category_source, needs_review, folder_id,
          subfolder, url, body, decision_number, decision_status, decision_context,
          decision_consequences, decided_on, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&input.workspace_id)
    .bind(&input.kind)
    .bind(&title)
    .bind(&category_id)
    .bind(category_source.as_str())
    .bind(needs_review)
    .bind(&folder_id)
    .bind(sanitize_subfolder(
        input.subfolder.as_deref().unwrap_or_default(),
    ))
    .bind(&url)
    .bind(&body)
    .bind(decision_number)
    .bind(&decision_status)
    .bind(input.decision_context.unwrap_or_default().trim())
    .bind(input.decision_consequences.unwrap_or_default().trim())
    .bind(&decided_on)
    .bind(&created_at)
    .bind(&created_at)
    .execute(&mut *tx)
    .await?;
    replace_tags(&mut tx, &id, input.tags.unwrap_or_default()).await?;
    reindex_item(&mut tx, &id, Some(String::new())).await?;
    tx.commit().await?;
    refresh_text_copy(pool, &input.workspace_id, &id).await?;
    item_get(pool, &input.workspace_id, &id).await
}

pub async fn item_update(
    pool: &SqlitePool,
    input: ItemUpdateInput,
) -> Result<DocumentDetail, AppError> {
    if input.category_id.is_some()
        || input.folder_id.is_some()
        || input.subfolder.is_some()
        || input.tags.is_some()
        || input.needs_review.is_some()
    {
        agent::ensure_idle(&input.workspace_id)?;
    }
    if input.body.is_some() {
        transcription::ensure_not_recorded(&input.id)?;
    }
    let current = load_item(pool, &input.workspace_id, &input.id).await?;
    let layout = load_layout(pool, &input.workspace_id).await?;
    let categories = &layout.categories;
    let folder_id = match &input.folder_id {
        Some(Some(id)) => {
            folders::validate_folder(pool, &input.workspace_id, id).await?;
            Some(id.clone())
        }
        Some(None) => None,
        None => current.folder_id.clone(),
    };
    let folder_changed = folder_id != current.folder_id;
    let title = match input.title {
        Some(title) => required(title, "document title")?,
        None => current.title.clone(),
    };
    let url = match input.url {
        Some(url) if current.kind == "link" => Some(validate_evidence_url(url)?),
        Some(url) => normalize_optional(Some(url)),
        None => current.url.clone(),
    };
    let decision_status = match (&current.kind[..], input.decision_status) {
        ("decision", Some(status)) => Some(validate_decision_status(Some(status))?),
        _ => current.decision_status.clone(),
    };
    // None keeps the date; an empty string clears it.
    let decided_on: Option<Option<String>> = input
        .decided_on
        .map(|d| validate_date(Some(d)))
        .transpose()?;
    let category_changed = input.category_id.is_some();
    let category_id = match input.category_id {
        Some(id) => validate_category(categories, Some(id)).await?,
        None => current.category_id.clone(),
    };
    // Moving into a folder starts at the folder itself unless a subfolder is given.
    let subfolder = match input.subfolder.as_deref() {
        Some(raw) => sanitize_subfolder(raw),
        None if folder_changed && folder_id.is_some() => String::new(),
        None => current.subfolder.clone(),
    };
    // Choosing a category, or confirming the current one, settles the review.
    let needs_review = if category_changed {
        false
    } else {
        input.needs_review.unwrap_or(current.needs_review)
    };
    let category_source = if category_changed {
        "manual"
    } else {
        current.category_source.as_str()
    };

    let mut tx = pool.begin().await?;
    sqlx::query(
        "UPDATE document_items SET title = ?, url = ?, body = COALESCE(?, body),
            category_id = ?, category_source = ?, needs_review = ?, folder_id = ?, subfolder = ?,
            decision_status = ?, decision_context = COALESCE(?, decision_context),
            decision_consequences = COALESCE(?, decision_consequences),
            decided_on = CASE WHEN ? THEN ? ELSE decided_on END, updated_at = ?
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(&title)
    .bind(&url)
    .bind(input.body.map(|b| b.trim().to_owned()))
    .bind(&category_id)
    .bind(category_source)
    .bind(needs_review)
    .bind(&folder_id)
    .bind(&subfolder)
    .bind(&decision_status)
    .bind(input.decision_context.map(|b| b.trim().to_owned()))
    .bind(input.decision_consequences.map(|b| b.trim().to_owned()))
    .bind(decided_on.is_some())
    .bind(decided_on.flatten())
    .bind(now())
    .bind(&input.id)
    .bind(&input.workspace_id)
    .execute(&mut *tx)
    .await?;
    if let Some(tags) = input.tags {
        replace_tags(&mut tx, &input.id, tags).await?;
    }
    reindex_item(&mut tx, &input.id, None).await?;
    tx.commit().await?;

    let layout = if folder_changed {
        load_layout(pool, &input.workspace_id).await?
    } else {
        layout
    };
    relocate_item(pool, &input.workspace_id, &input.id, &layout).await?;
    item_get(pool, &input.workspace_id, &input.id).await
}

/// Moves a file's library copy, or rewrites the Markdown copy of a link,
/// note, or decision, to where the layout puts the item.
pub(crate) async fn relocate_item(
    pool: &SqlitePool,
    workspace_id: &str,
    id: &str,
    layout: &Layout,
) -> Result<(), AppError> {
    let kind: String =
        sqlx::query_scalar("SELECT kind FROM document_items WHERE id = ? AND workspace_id = ?")
            .bind(id)
            .bind(workspace_id)
            .fetch_optional(pool)
            .await?
            .ok_or_else(|| AppError::not_found("document", id))?;
    if kind == "file" {
        relocate_file(pool, workspace_id, id, layout).await
    } else {
        write_text_copy(pool, workspace_id, id, layout).await
    }
}

/// Moves a file item's library copy to match its folder, category, and
/// subfolder. The stored path changes only after the file moved.
pub(crate) async fn relocate_file(
    pool: &SqlitePool,
    workspace_id: &str,
    id: &str,
    layout: &Layout,
) -> Result<(), AppError> {
    let item = load_item(pool, workspace_id, id).await?;
    let (Some(relative), Some(root)) = (
        item.library_path.as_deref(),
        library_root(pool, workspace_id).await?,
    ) else {
        return Ok(());
    };
    let dir = layout.dir_of(&item);
    let moved = move_in_library(&root, relative, &dir)?;
    if moved != relative {
        sqlx::query("UPDATE document_items SET library_path = ? WHERE id = ?")
            .bind(&moved)
            .bind(id)
            .execute(pool)
            .await?;
    }
    Ok(())
}

/// Markdown copy of a link, note, or decision for the library.
fn render_markdown(
    item: &DocumentItem,
    detail_body: &str,
    context: &str,
    consequences: &str,
    decided_on: Option<&str>,
) -> String {
    let mut out = String::new();
    match (item.kind.as_str(), item.decision_number) {
        ("decision", Some(n)) => out.push_str(&format!("# ADR-{n:04}: {}\n\n", item.title)),
        _ => out.push_str(&format!("# {}\n\n", item.title)),
    }
    if let Some(status) = &item.decision_status {
        out.push_str(&format!("- Status: {status}\n"));
    }
    if let Some(date) = decided_on {
        out.push_str(&format!("- Date: {date}\n"));
    }
    if let Some(url) = &item.url {
        out.push_str(&format!("- URL: <{url}>\n"));
    }
    if !item.tags.is_empty() {
        out.push_str(&format!("- Tags: {}\n", item.tags.join(", ")));
    }
    out.push_str(&format!(
        "- Created: {}\n- Updated: {}\n\n",
        item.created_at, item.updated_at
    ));
    if item.kind == "decision" {
        for (heading, text) in [
            ("Context", context),
            ("Decision", detail_body),
            ("Consequences", consequences),
        ] {
            if !text.is_empty() {
                out.push_str(&format!("## {heading}\n\n{text}\n\n"));
            }
        }
    } else if !detail_body.is_empty() {
        out.push_str(detail_body);
        out.push('\n');
    }
    out
}

/// Writes (or moves) the Markdown copy of a link, note, or decision. Does
/// nothing while no library folder is set.
pub(crate) async fn refresh_text_copy(
    pool: &SqlitePool,
    workspace_id: &str,
    id: &str,
) -> Result<(), AppError> {
    let layout = load_layout(pool, workspace_id).await?;
    write_text_copy(pool, workspace_id, id, &layout).await
}

async fn write_text_copy(
    pool: &SqlitePool,
    workspace_id: &str,
    id: &str,
    layout: &Layout,
) -> Result<(), AppError> {
    let Some(root) = library_root(pool, workspace_id)
        .await?
        .filter(|r| r.is_dir())
    else {
        return Ok(());
    };
    let detail = item_get(pool, workspace_id, id).await?;
    if detail.item.kind == "file" {
        return Ok(());
    }
    let markdown = render_markdown(
        &detail.item,
        &detail.body,
        &detail.decision_context,
        &detail.decision_consequences,
        detail.decided_on.as_deref(),
    );
    let dir = layout.dir_of(&detail.item);
    let name = markdown_file_name(
        &detail.item.kind,
        &detail.item.title,
        detail.item.decision_number,
    );
    let relative = write_library_text(
        &root,
        &dir,
        &name,
        &markdown,
        detail.item.library_path.as_deref(),
    )?;
    if detail.item.library_path.as_deref() != Some(relative.as_str()) {
        sqlx::query("UPDATE document_items SET library_path = ?, file_name = ? WHERE id = ?")
            .bind(&relative)
            .bind(&name)
            .bind(id)
            .execute(pool)
            .await?;
    }
    Ok(())
}

/// Deletes an item and its library copy. The original file in a source folder
/// is untouched, and later scans skip it.
pub async fn item_delete(pool: &SqlitePool, workspace_id: &str, id: &str) -> Result<(), AppError> {
    let item = load_item(pool, workspace_id, id).await?;
    if let (Some(relative), Some(root)) = (
        item.library_path.as_deref(),
        library_root(pool, workspace_id).await?,
    ) {
        if root.is_dir() {
            remove_library_file(&root, relative)?;
        }
    }
    // Origins keep a NULL item_id (ON DELETE SET NULL) so scans skip the file.
    sqlx::query("DELETE FROM document_items WHERE id = ? AND workspace_id = ?")
        .bind(id)
        .bind(workspace_id)
        .execute(pool)
        .await?;
    Ok(())
}

/// What a link starts from: a document or a folder.
pub(crate) enum LinkOwner {
    Item(String),
    Folder(String),
}

async fn link_owner(pool: &SqlitePool, input: &ItemLinkInput) -> Result<LinkOwner, AppError> {
    let item_id = input.id.clone().filter(|id| !id.is_empty());
    let folder_id = input.folder_id.clone().filter(|id| !id.is_empty());
    match (item_id, folder_id) {
        (Some(id), None) => {
            load_item(pool, &input.workspace_id, &id).await?;
            Ok(LinkOwner::Item(id))
        }
        (None, Some(id)) => {
            folders::validate_folder(pool, &input.workspace_id, &id).await?;
            Ok(LinkOwner::Folder(id))
        }
        _ => Err(AppError::InvalidInput(
            "a link needs either a document id or a folder id".into(),
        )),
    }
}

pub async fn item_link_add(
    pool: &SqlitePool,
    input: ItemLinkInput,
) -> Result<Vec<DocumentLink>, AppError> {
    let owner = link_owner(pool, &input).await?;
    validate_link_target(&input.target_type)?;
    let target_id = required(input.target_id, "link target")?;
    let (item_id, folder_id) = match &owner {
        LinkOwner::Item(id) => (Some(id.as_str()), None),
        LinkOwner::Folder(id) => (None, Some(id.as_str())),
    };
    sqlx::query(
        "INSERT OR IGNORE INTO document_links
         (workspace_id, item_id, folder_id, target_type, target_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(&input.workspace_id)
    .bind(item_id)
    .bind(folder_id)
    .bind(&input.target_type)
    .bind(&target_id)
    .bind(now())
    .execute(pool)
    .await?;
    links_of(pool, &owner).await
}

pub async fn item_link_remove(
    pool: &SqlitePool,
    input: ItemLinkInput,
) -> Result<Vec<DocumentLink>, AppError> {
    let owner = link_owner(pool, &input).await?;
    let (column, id) = match &owner {
        LinkOwner::Item(id) => ("item_id", id),
        LinkOwner::Folder(id) => ("folder_id", id),
    };
    let sql = format!(
        "DELETE FROM document_links WHERE {column} = ? AND target_type = ? AND target_id = ?"
    );
    sqlx::query(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .bind(&input.target_type)
        .bind(&input.target_id)
        .execute(pool)
        .await?;
    links_of(pool, &owner).await
}

pub(crate) async fn links_of(
    pool: &SqlitePool,
    owner: &LinkOwner,
) -> Result<Vec<DocumentLink>, AppError> {
    let (column, id) = match owner {
        LinkOwner::Item(id) => ("item_id", id),
        LinkOwner::Folder(id) => ("folder_id", id),
    };
    let sql = format!(
        "SELECT l.target_type, l.target_id,
            CASE l.target_type
                WHEN 'task' THEN (SELECT tt.name FROM task_instances t
                    JOIN task_templates tt ON tt.id = t.template_id WHERE t.id = l.target_id)
                WHEN 'meeting' THEN (SELECT title FROM meeting_notes WHERE id = l.target_id)
                WHEN 'person' THEN (SELECT display_name FROM people WHERE id = l.target_id)
                WHEN 'team' THEN (SELECT name FROM teams WHERE id = l.target_id)
                WHEN 'jira_issue' THEN (SELECT issue_key || ' ' || summary FROM jira_issues WHERE id = l.target_id)
            END AS label
         FROM document_links l WHERE l.{column} = ? ORDER BY l.created_at"
    );
    Ok(sqlx::query_as::<_, DocumentLink>(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .fetch_all(pool)
        .await?)
}

/// TeamBin records a folder is linked to.
pub async fn folder_links(
    pool: &SqlitePool,
    workspace_id: &str,
    folder_id: &str,
) -> Result<Vec<DocumentLink>, AppError> {
    folders::validate_folder(pool, workspace_id, folder_id).await?;
    links_of(pool, &LinkOwner::Folder(folder_id.to_owned())).await
}

/// Documents and folders linked to one TeamBin record (for example a task
/// or a meeting).
pub async fn items_for_target(
    pool: &SqlitePool,
    workspace_id: &str,
    target_type: &str,
    target_id: &str,
) -> Result<DocumentsForTarget, AppError> {
    validate_link_target(target_type)?;
    let sql = format!(
        "SELECT {ITEM_COLUMNS}, NULL AS snippet FROM document_items i
         JOIN document_links l ON l.item_id = i.id
         WHERE i.workspace_id = ? AND l.target_type = ? AND l.target_id = ? ORDER BY i.title"
    );
    let mut items = sqlx::query_as::<_, DocumentItem>(sqlx::AssertSqlSafe(sql))
        .bind(workspace_id)
        .bind(target_type)
        .bind(target_id)
        .fetch_all(pool)
        .await?;
    attach_tags(pool, &mut items).await?;
    let folders = folders::folders_for_target(pool, workspace_id, target_type, target_id).await?;
    Ok(DocumentsForTarget { items, folders })
}

/// All tags in use, most used first.
pub async fn tags_list(
    pool: &SqlitePool,
    workspace_id: &str,
) -> Result<Vec<(String, i64)>, AppError> {
    Ok(sqlx::query_as(
        "SELECT t.tag, COUNT(*) AS uses FROM document_item_tags t
         JOIN document_items i ON i.id = t.item_id
         WHERE i.workspace_id = ? GROUP BY t.tag ORDER BY uses DESC, t.tag LIMIT 200",
    )
    .bind(workspace_id)
    .fetch_all(pool)
    .await?)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentFileContent {
    pub mime_type: String,
    pub content_base64: String,
}

/// Largest library file returned for in-app preview.
const MAX_PREVIEW_BYTES: u64 = 30 * 1024 * 1024;

pub async fn file_read(
    pool: &SqlitePool,
    workspace_id: &str,
    id: &str,
) -> Result<DocumentFileContent, AppError> {
    use base64::Engine as _;
    let path = library_file_path(pool, workspace_id, id).await?;
    let item = load_item(pool, workspace_id, id).await?;
    let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    if size > MAX_PREVIEW_BYTES {
        return Err(AppError::invalid(
            "errors.invalid.documentTooLargeToPreview",
        ));
    }
    let bytes = tokio::fs::read(&path)
        .await
        .map_err(|e| AppError::Path(e.to_string()))?;
    Ok(DocumentFileContent {
        mime_type: item.mime_type.unwrap_or_else(|| "text/markdown".to_owned()),
        content_base64: base64::engine::general_purpose::STANDARD.encode(bytes),
    })
}

/// Absolute path of an item's library copy, which must exist.
pub async fn library_file_path(
    pool: &SqlitePool,
    workspace_id: &str,
    id: &str,
) -> Result<PathBuf, AppError> {
    let item = load_item(pool, workspace_id, id).await?;
    let root = require_library(pool, workspace_id).await?;
    let relative = item
        .library_path
        .ok_or_else(|| AppError::invalid("errors.invalid.documentFileMissing"))?;
    let path = resolve_in_library(&root, &relative)?;
    if !path.is_file() {
        return Err(AppError::invalid("errors.invalid.documentFileMissing"));
    }
    Ok(path)
}

/// Absolute path of a document folder, which must exist, or of a section.
/// A section without a directory yet, or neither, gives the library itself.
pub async fn library_folder_path(
    pool: &SqlitePool,
    workspace_id: &str,
    folder_id: Option<&str>,
    section: Option<&str>,
) -> Result<PathBuf, AppError> {
    let root = require_library(pool, workspace_id).await?;
    if let Some(id) = folder_id {
        let rows = folders::load_folders(pool, workspace_id).await?;
        let relative = folders::folder_dir(&rows, id, "")
            .ok_or_else(|| AppError::not_found("document folder", id))?;
        let path = resolve_in_library(&root, &relative)?;
        if !path.is_dir() {
            return Err(AppError::invalid("errors.invalid.documentFolderMissing"));
        }
        return Ok(path);
    }
    if let Some(section) = section {
        let path = resolve_in_library(&root, crate::domain::documents::section_root(section))?;
        if path.is_dir() {
            return Ok(path);
        }
    }
    Ok(root)
}

/// A capped table preview of a spreadsheet, CSV, or TSV document.
pub async fn sheet_preview(
    pool: &SqlitePool,
    workspace_id: &str,
    id: &str,
    sheet: Option<String>,
) -> Result<SheetPreview, AppError> {
    let item = load_item(pool, workspace_id, id).await?;
    let extension = item.extension.unwrap_or_default().to_lowercase();
    if !is_sheet_extension(&extension) {
        return Err(AppError::invalid("errors.invalid.documentSheetUnsupported"));
    }
    let path = library_file_path(pool, workspace_id, id).await?;
    tokio::task::spawn_blocking(move || {
        crate::infrastructure::document_text::sheet_preview(&path, &extension, sheet.as_deref())
    })
    .await
    .map_err(|e| AppError::Unavailable(format!("document worker failed: {e}")))?
    .map_err(|error| {
        eprintln!("[documents] sheet preview failed: {error}");
        AppError::invalid("errors.invalid.documentSheetUnreadable")
    })
}
