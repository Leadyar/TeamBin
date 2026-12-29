//! Scanning source folders into the library.
//!
//! A scan is incremental: files whose size and modification time match the
//! last scan are skipped without reading them. Content is identified by
//! SHA-256, so identical files found in several places become one item.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde::Serialize;
use sqlx::SqlitePool;
use uuid::Uuid;

use super::categorize::DocumentCategorizer;
use super::folders::{self, FolderRow};
use super::{
    category_rules, ensure_categories, item_dir, now, reindex_item, require_library,
    DocumentCategory, ScanSummary,
};
use crate::domain::documents::{
    extension_of, mime_for_extension, sanitize_name, sanitize_subfolder, CategorizeSubject,
    CategoryRule, CATEGORIZE_TEXT_CHARS,
};
use crate::error::AppError;
use crate::infrastructure::document_library::{
    copy_into_library, ensure_library_folders, hash_file, in_place_path, list_source_files,
    replace_library_file, SourceFile,
};
use crate::infrastructure::document_text::{extract_text, Extraction};

/// Library folders with a scan in progress; a second scan into the same
/// library is refused, not queued.
static SCANNING: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

pub(super) struct ScanGuard(String);

impl ScanGuard {
    pub(super) fn acquire(key: &str) -> Result<Self, AppError> {
        let mut scanning = SCANNING.lock().unwrap_or_else(|e| e.into_inner());
        if scanning.iter().any(|id| id == key) {
            return Err(AppError::invalid("errors.invalid.documentScanRunning"));
        }
        scanning.push(key.to_owned());
        Ok(Self(key.to_owned()))
    }
}

impl Drop for ScanGuard {
    fn drop(&mut self) {
        let mut scanning = SCANNING.lock().unwrap_or_else(|e| e.into_inner());
        scanning.retain(|id| id != &self.0);
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub source_id: String,
    pub processed: usize,
    pub total: usize,
}

pub type ProgressFn<'a> = &'a (dyn Fn(ScanProgress) + Send + Sync);

#[derive(sqlx::FromRow)]
struct OriginRow {
    relative_path: String,
    item_id: Option<String>,
    size_bytes: i64,
    modified_at: String,
}

/// Scans one source, or every active source when `source_id` is None.
pub async fn scan(
    pool: &SqlitePool,
    workspace_id: &str,
    source_id: Option<&str>,
    categorizer: &dyn DocumentCategorizer,
    progress: ProgressFn<'_>,
) -> Result<ScanSummary, AppError> {
    let root = require_library(pool, workspace_id).await?;
    let _guard = ScanGuard::acquire(&root.to_string_lossy())?;
    let categories = ensure_categories(pool, workspace_id).await?;
    let folders: Vec<String> = categories.iter().map(|c| c.folder_name.clone()).collect();
    ensure_library_folders(&root, &folders)?;
    let sources: Vec<(String, String, String, Option<String>)> = match source_id {
        Some(id) => sqlx::query_as("SELECT id, name, path, target_folder_id FROM document_sources WHERE id = ? AND workspace_id = ?")
            .bind(id)
            .bind(workspace_id)
            .fetch_all(pool)
            .await?,
        None => sqlx::query_as(
            "SELECT id, name, path, target_folder_id FROM document_sources WHERE workspace_id = ? AND is_active = 1 ORDER BY created_at",
        )
        .bind(workspace_id)
        .fetch_all(pool)
        .await?,
    };
    if let (Some(id), true) = (source_id, sources.is_empty()) {
        return Err(AppError::not_found("document source", id));
    }
    let mut total = ScanSummary::default();
    for (id, _name, path, target_folder_id) in sources {
        let folders = folders::load_folders(pool, workspace_id).await?;
        let target_folder_id = target_folder_id.filter(|t| folders.iter().any(|f| &f.id == t));
        let scanner = SourceScan {
            ingest: Ingest::new(
                pool,
                workspace_id,
                root.clone(),
                &categories,
                categorizer,
                folders,
            ),
            source_id: &id,
            source_root: PathBuf::from(path),
            target_folder_id,
        };
        let summary = scanner.run(progress).await?;
        total.add(&summary);
    }
    Ok(total)
}

struct SourceScan<'a> {
    ingest: Ingest<'a>,
    source_id: &'a str,
    source_root: PathBuf,
    /// New files go below this folder, mirroring their sub-folders (ADR 0012).
    target_folder_id: Option<String>,
}

/// Adds new files to the library: copy, text extraction, categorization, and
/// the index. Shared by source scans and imports of dropped files.
pub(super) struct Ingest<'a> {
    pub(super) pool: &'a SqlitePool,
    workspace_id: &'a str,
    pub(super) library_root: PathBuf,
    categories: &'a [DocumentCategory],
    rules: Vec<CategoryRule>,
    categorizer: &'a dyn DocumentCategorizer,
    /// Folders of the workspace, including those this run creates.
    pub(super) folders: tokio::sync::Mutex<Vec<FolderRow>>,
}

/// Where a new file goes.
pub(super) enum Placement {
    /// Below `root`, inside the child folders named by `segments` (found or
    /// created by title).
    Folder { root: String, segments: Vec<String> },
    /// Unfiled: the category folder chosen by the categorizer, then `subfolder`.
    Unfiled { subfolder: String },
    /// Already in the library, where `relative_path` says; not copied. A known
    /// category was chosen by the user, by where they put the file.
    InPlace {
        folder_id: Option<String>,
        category_id: Option<String>,
        subfolder: String,
    },
}

/// What reading one file produced (computed off the async runtime).
struct FileContent {
    extension: Option<String>,
    extraction: Extraction,
}

pub(super) async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| AppError::Unavailable(format!("document worker failed: {e}")))?
}

fn read_content(path: PathBuf, file_name: String) -> FileContent {
    let extension = extension_of(&file_name);
    let extraction = extract_text(&path, extension.as_deref().unwrap_or_default());
    FileContent {
        extension,
        extraction,
    }
}

impl<'a> Ingest<'a> {
    pub(super) fn new(
        pool: &'a SqlitePool,
        workspace_id: &'a str,
        library_root: PathBuf,
        categories: &'a [DocumentCategory],
        categorizer: &'a dyn DocumentCategorizer,
        folders: Vec<FolderRow>,
    ) -> Self {
        Self {
            pool,
            workspace_id,
            library_root,
            categories,
            rules: category_rules(categories),
            categorizer,
            folders: tokio::sync::Mutex::new(folders),
        }
    }

    pub(super) async fn find_by_sha(&self, sha: &str) -> Result<Option<String>, AppError> {
        Ok(sqlx::query_scalar(
            "SELECT id FROM document_items WHERE workspace_id = ? AND kind = 'file' AND content_sha256 = ? LIMIT 1",
        )
        .bind(self.workspace_id)
        .bind(sha)
        .fetch_optional(self.pool)
        .await?)
    }

    pub(super) fn file_name(file: &SourceFile) -> String {
        let raw = file
            .relative_path
            .rsplit('/')
            .next()
            .unwrap_or(&file.relative_path);
        sanitize_name(raw, "document")
    }

    /// Finds or creates the folders named by `segments` below `root`.
    pub(super) async fn ensure_folder(
        &self,
        root: &str,
        segments: &[&str],
    ) -> Result<String, AppError> {
        let mut folders = self.folders.lock().await;
        folders::ensure_path(self.pool, self.workspace_id, &mut folders, root, segments).await
    }

    /// Library directory of a document in this place.
    pub(super) fn dir_for(
        &self,
        folders: &[FolderRow],
        folder_id: Option<&str>,
        category_id: Option<&str>,
        subfolder: &str,
    ) -> String {
        folder_id
            .and_then(|id| folders::folder_dir(folders, id, subfolder))
            .unwrap_or_else(|| item_dir(self.categories, category_id, subfolder))
    }

    /// Reads `file` again as the new content of a document.
    pub(super) async fn store_content(
        &self,
        item_id: &str,
        file: &SourceFile,
        sha: &str,
        library_path: &str,
    ) -> Result<(), AppError> {
        let path = file.absolute_path.clone();
        let name = Self::file_name(file);
        let content = blocking(move || Ok(read_content(path, name))).await?;
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            "UPDATE document_items SET size_bytes = ?, content_sha256 = ?, extraction_status = ?,
                library_path = ?, updated_at = ? WHERE id = ?",
        )
        .bind(file.size as i64)
        .bind(sha)
        .bind(content.extraction.status.as_str())
        .bind(library_path)
        .bind(now())
        .bind(item_id)
        .execute(&mut *tx)
        .await?;
        reindex_item(&mut tx, item_id, Some(content.extraction.text)).await?;
        tx.commit().await?;
        Ok(())
    }

    /// Copies `file` into the library (unless it is in place) and indexes it; returns the new item's
    /// id. With `origin` (a source id) the file's origin row is written in the
    /// same transaction.
    pub(super) async fn add_file(
        &self,
        file: &SourceFile,
        sha: &str,
        placement: Placement,
        origin: Option<&str>,
    ) -> Result<String, AppError> {
        let file_name = Self::file_name(file);
        let path = file.absolute_path.clone();
        let name = file_name.clone();
        let content = blocking(move || Ok(read_content(path, name))).await?;
        let title = Path::new(&file_name)
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| file_name.clone());
        let subject = CategorizeSubject {
            kind: "file".into(),
            title: title.clone(),
            // Only the path inside the source: a source named "Team docs" must not
            // pull every file into the team category.
            relative_path: Some(file.relative_path.clone()),
            extension: content.extension.clone(),
            text_head: content
                .extraction
                .text
                .chars()
                .take(CATEGORIZE_TEXT_CHARS)
                .collect(),
        };
        let in_place = matches!(placement, Placement::InPlace { .. });
        let suggestion = self.categorizer.suggest(&subject, &self.rules).await;
        let (category_id, category_source, needs_review) = match (&placement, &suggestion) {
            (
                Placement::InPlace {
                    category_id: Some(chosen),
                    ..
                },
                _,
            ) => (Some(chosen.clone()), "manual", false),
            (_, Some(s)) => (
                Some(s.category_id.clone()),
                s.source.as_str(),
                s.needs_review,
            ),
            (_, None) => (None, "rule", true),
        };
        let (folder_id, subfolder, dir) = match placement {
            Placement::Folder { root, segments } => {
                let mut folders = self.folders.lock().await;
                let segments: Vec<&str> = segments.iter().map(String::as_str).collect();
                let folder_id = folders::ensure_path(
                    self.pool,
                    self.workspace_id,
                    &mut folders,
                    &root,
                    &segments,
                )
                .await?;
                let dir = folders::folder_dir(&folders, &folder_id, "")
                    .unwrap_or_else(|| item_dir(self.categories, category_id.as_deref(), ""));
                (Some(folder_id), String::new(), dir)
            }
            Placement::Unfiled { subfolder } => {
                let dir = item_dir(self.categories, category_id.as_deref(), &subfolder);
                (None, subfolder, dir)
            }
            Placement::InPlace {
                folder_id,
                subfolder,
                ..
            } => {
                let folders = self.folders.lock().await;
                let dir = self.dir_for(
                    &folders,
                    folder_id.as_deref(),
                    category_id.as_deref(),
                    &subfolder,
                );
                (folder_id, subfolder, dir)
            }
        };

        let library_root = self.library_root.clone();
        let source = file.absolute_path.clone();
        let target_name = file_name.clone();
        let relative = file.relative_path.clone();
        let library_path = blocking(move || {
            if in_place {
                Ok(in_place_path(&library_root, &relative, &dir))
            } else {
                copy_into_library(&library_root, &dir, &target_name, &source)
            }
        })
        .await?;

        let id = Uuid::new_v4().to_string();
        let created_at = now();
        let mime = content.extension.as_deref().map(mime_for_extension);
        let insert = async {
            let mut tx = self.pool.begin().await?;
            sqlx::query(
                "INSERT INTO document_items
                 (id, workspace_id, kind, title, category_id, category_source, needs_review, folder_id,
                  subfolder, library_path, file_name, extension, mime_type, size_bytes,
                  content_sha256, extraction_status, library_modified_at, created_at, updated_at)
                 VALUES (?, ?, 'file', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&id)
            .bind(self.workspace_id)
            .bind(&title)
            .bind(&category_id)
            .bind(category_source)
            .bind(needs_review)
            .bind(&folder_id)
            .bind(&subfolder)
            .bind(&library_path)
            .bind(&file_name)
            .bind(&content.extension)
            .bind(mime)
            .bind(file.size as i64)
            .bind(sha)
            .bind(content.extraction.status.as_str())
            .bind(in_place.then_some(&file.modified_at))
            .bind(&created_at)
            .bind(&created_at)
            .execute(&mut *tx)
            .await?;
            if let Some(source_id) = origin {
                sqlx::query(
                    "INSERT INTO document_origins (source_id, relative_path, item_id, size_bytes, modified_at)
                     VALUES (?, ?, ?, ?, ?)
                     ON CONFLICT(source_id, relative_path) DO UPDATE SET
                        item_id = excluded.item_id, size_bytes = excluded.size_bytes, modified_at = excluded.modified_at",
                )
                .bind(source_id)
                .bind(&file.relative_path)
                .bind(&id)
                .bind(file.size as i64)
                .bind(&file.modified_at)
                .execute(&mut *tx)
                .await?;
            }
            reindex_item(&mut tx, &id, Some(content.extraction.text.clone())).await?;
            tx.commit().await?;
            Ok::<(), AppError>(())
        };
        if let Err(error) = insert.await {
            // Do not leave an untracked copy behind; a file in place is the user's.
            if !in_place {
                let _ = crate::infrastructure::document_library::remove_library_file(
                    &self.library_root,
                    &library_path,
                );
            }
            return Err(error);
        }
        Ok(id)
    }
}

impl SourceScan<'_> {
    async fn run(&self, progress: ProgressFn<'_>) -> Result<ScanSummary, AppError> {
        let mut summary = ScanSummary::default();
        let root = self.source_root.clone();
        let (files, unreadable) = blocking(move || list_source_files(&root)).await?;
        summary.unreadable_folders = unreadable as u32;

        let mut origins: HashMap<String, OriginRow> = sqlx::query_as::<_, OriginRow>(
            "SELECT relative_path, item_id, size_bytes, modified_at FROM document_origins WHERE source_id = ?",
        )
        .bind(self.source_id)
        .fetch_all(self.ingest.pool)
        .await?
        .into_iter()
        .map(|row| (row.relative_path.clone(), row))
        .collect();

        let total = files.len();
        for (index, file) in files.into_iter().enumerate() {
            if index % 10 == 0 {
                progress(ScanProgress {
                    source_id: self.source_id.to_owned(),
                    processed: index,
                    total,
                });
            }
            summary.scanned += 1;
            let origin = origins.remove(&file.relative_path);
            match self.process(&file, origin).await {
                Ok(outcome) => outcome.count(&mut summary),
                Err(error) => {
                    eprintln!("[documents] scan failed for a file: {}", error.code());
                    summary.failed += 1;
                }
            }
        }

        // Files that disappeared from the source keep their library copy.
        for (relative_path, origin) in origins {
            if origin.item_id.is_some() {
                summary.removed += 1;
            }
            sqlx::query("DELETE FROM document_origins WHERE source_id = ? AND relative_path = ?")
                .bind(self.source_id)
                .bind(&relative_path)
                .execute(self.ingest.pool)
                .await?;
        }

        sqlx::query("UPDATE document_sources SET last_scanned_at = ?, last_scan_summary = ?, updated_at = ? WHERE id = ?")
            .bind(now())
            .bind(serde_json::to_string(&summary).unwrap_or_default())
            .bind(now())
            .bind(self.source_id)
            .execute(self.ingest.pool)
            .await?;
        progress(ScanProgress {
            source_id: self.source_id.to_owned(),
            processed: total,
            total,
        });
        Ok(summary)
    }

    async fn process(
        &self,
        file: &SourceFile,
        origin: Option<OriginRow>,
    ) -> Result<Outcome, AppError> {
        let size = file.size as i64;
        if let Some(origin) = &origin {
            if origin.size_bytes == size && origin.modified_at == file.modified_at {
                return Ok(if origin.item_id.is_some() {
                    Outcome::Unchanged
                } else {
                    Outcome::Skipped
                });
            }
            if origin.item_id.is_none() {
                // The user deleted this document; remember the new state and keep skipping it.
                self.upsert_origin(file, None).await?;
                return Ok(Outcome::Skipped);
            }
        }
        let path = file.absolute_path.clone();
        let sha = blocking(move || hash_file(&path)).await?;

        if let Some(item_id) = origin.as_ref().and_then(|o| o.item_id.clone()) {
            let (item_sha, edited, origin_count): (Option<String>, bool, i64) = sqlx::query_as(
                "SELECT content_sha256, library_edited, (SELECT COUNT(*) FROM document_origins WHERE item_id = ?) FROM document_items WHERE id = ?",
            )
            .bind(&item_id)
            .bind(&item_id)
            .fetch_one(self.ingest.pool)
            .await?;
            if item_sha.as_deref() == Some(sha.as_str()) {
                self.upsert_origin(file, Some(&item_id)).await?;
                return Ok(Outcome::Unchanged);
            }
            if !edited && origin_count <= 1 && self.ingest.find_by_sha(&sha).await?.is_none() {
                self.update_content(file, &item_id, &sha).await?;
                return Ok(Outcome::Updated);
            }
            // Shared with other origins, or edited in the library: this path
            // now holds different content.
        }

        if let Some(existing) = self.ingest.find_by_sha(&sha).await? {
            self.upsert_origin(file, Some(&existing)).await?;
            let mut conn = self.ingest.pool.acquire().await?;
            reindex_item(&mut conn, &existing, None).await?;
            return Ok(Outcome::Duplicate);
        }
        let placement = match &self.target_folder_id {
            Some(root) => Placement::Folder {
                root: root.clone(),
                segments: folders::dir_segments(&file.relative_path)
                    .into_iter()
                    .map(str::to_owned)
                    .collect(),
            },
            None => Placement::Unfiled {
                subfolder: Self::subfolder(file),
            },
        };
        self.ingest
            .add_file(file, &sha, placement, Some(self.source_id))
            .await?;
        Ok(Outcome::Added)
    }

    async fn upsert_origin(
        &self,
        file: &SourceFile,
        item_id: Option<&str>,
    ) -> Result<(), AppError> {
        sqlx::query(
            "INSERT INTO document_origins (source_id, relative_path, item_id, size_bytes, modified_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(source_id, relative_path) DO UPDATE SET
                item_id = excluded.item_id, size_bytes = excluded.size_bytes, modified_at = excluded.modified_at",
        )
        .bind(self.source_id)
        .bind(&file.relative_path)
        .bind(item_id)
        .bind(file.size as i64)
        .bind(&file.modified_at)
        .execute(self.ingest.pool)
        .await?;
        Ok(())
    }

    /// Folder of the file inside its source, reused below the category folder.
    fn subfolder(file: &SourceFile) -> String {
        sanitize_subfolder(
            file.relative_path
                .rsplit_once('/')
                .map_or("", |(dir, _)| dir),
        )
    }

    /// The file at an origin changed: refresh the library copy and the index,
    /// keeping the item's category, tags, and links.
    async fn update_content(
        &self,
        file: &SourceFile,
        item_id: &str,
        sha: &str,
    ) -> Result<(), AppError> {
        let (library_path, folder_id, category_id, subfolder): (
            Option<String>,
            Option<String>,
            Option<String>,
            String,
        ) = sqlx::query_as(
            "SELECT library_path, folder_id, category_id, subfolder FROM document_items WHERE id = ?",
        )
        .bind(item_id)
        .fetch_one(self.ingest.pool)
        .await?;
        let library_path = match library_path {
            Some(relative) => {
                let root = self.ingest.library_root.clone();
                let source = file.absolute_path.clone();
                let target = relative.clone();
                blocking(move || replace_library_file(&root, &target, &source)).await?;
                relative
            }
            None => {
                let root = self.ingest.library_root.clone();
                let source = file.absolute_path.clone();
                let dir = {
                    let folders = self.ingest.folders.lock().await;
                    self.ingest.dir_for(
                        &folders,
                        folder_id.as_deref(),
                        category_id.as_deref(),
                        &subfolder,
                    )
                };
                let name = Ingest::file_name(file);
                blocking(move || copy_into_library(&root, &dir, &name, &source)).await?
            }
        };
        self.ingest
            .store_content(item_id, file, sha, &library_path)
            .await?;
        self.upsert_origin(file, Some(item_id)).await?;
        Ok(())
    }
}

enum Outcome {
    Added,
    Updated,
    Duplicate,
    Unchanged,
    Skipped,
}

impl Outcome {
    fn count(self, summary: &mut ScanSummary) {
        match self {
            Self::Added => summary.added += 1,
            Self::Updated => summary.updated += 1,
            Self::Duplicate => summary.duplicates += 1,
            Self::Unchanged => summary.unchanged += 1,
            Self::Skipped => summary.skipped += 1,
        }
    }
}
