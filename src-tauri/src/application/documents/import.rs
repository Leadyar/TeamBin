//! Importing files and folders dropped onto the library (ADR 0012, "Drag and
//! drop").
//!
//! Like a scan, an import only copies: the dropped files stay untouched. A
//! dropped folder becomes a library folder (found or created by its own name)
//! with its sub-folders mirrored below it; loose files go into the target
//! folder, or stay unfiled for the categorizer. Imported items have no
//! `document_origins` row, since no source watches them.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;

use super::categorize::DocumentCategorizer;
use super::folders::{self, validate_folder};
use super::proposals::find_or_create;
use super::scan::{blocking, Ingest, Placement, ProgressFn, ScanGuard, ScanProgress};
use super::{agent, ensure_categories, require_library};
use crate::application::workspace::ensure_workspace;
use crate::domain::documents::{
    folders_overlap, validate_absolute_folder, validate_folder_section, FOLDER_SECTION_SUBJECT,
};
use crate::error::AppError;
use crate::infrastructure::document_library::{
    ensure_library_folders, hash_file, is_ignored_name, list_source_files, single_source_file,
    SourceFile,
};

/// Progress events of an import carry this in place of a source id.
pub const IMPORT_PROGRESS_ID: &str = "import";

/// Copies dropped paths into the library. With `folder_id`, everything goes
/// below that folder; with only `section`, a dropped folder becomes a root
/// folder of that section; with neither, of the Subjects section.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPathsInput {
    pub workspace_id: String,
    pub paths: Vec<String>,
    pub folder_id: Option<String>,
    pub section: Option<String>,
}

#[derive(Debug, Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSummary {
    pub imported: u32,
    /// Files whose content is already in the library; nothing was copied.
    pub duplicates: u32,
    /// Hidden files, links, and paths that no longer exist.
    pub skipped: u32,
    pub failed: u32,
    pub unreadable_folders: u32,
}

/// One dropped path, resolved to the files it brings.
struct Dropped {
    /// Title of the folder a dropped directory becomes; None for a file.
    folder_title: Option<String>,
    files: Vec<SourceFile>,
}

fn resolve(path: &Path, summary: &mut ImportSummary) -> Option<Dropped> {
    let name = path.file_name()?.to_string_lossy().into_owned();
    if is_ignored_name(&name) {
        summary.skipped += 1;
        return None;
    }
    let metadata = std::fs::symlink_metadata(path).ok()?;
    if metadata.is_dir() {
        let (files, unreadable) = list_source_files(path).ok()?;
        summary.unreadable_folders += unreadable as u32;
        let files = files
            .into_iter()
            .map(|file| SourceFile {
                // Prefixed with the folder name: the categorizer sees it, and
                // the folder chain below the target starts with it.
                relative_path: format!("{name}/{}", file.relative_path),
                ..file
            })
            .collect();
        return Some(Dropped {
            folder_title: Some(name),
            files,
        });
    }
    single_source_file(path).map(|file| Dropped {
        folder_title: None,
        files: vec![file],
    })
}

/// Checks every path before anything is copied: each must be absolute and
/// outside the library, or the library would import itself.
fn validate_paths(library_root: &Path, raw: &[String]) -> Result<Vec<PathBuf>, AppError> {
    if raw.is_empty() {
        return Err(AppError::required("paths"));
    }
    let library = library_root
        .canonicalize()
        .unwrap_or_else(|_| library_root.to_path_buf());
    raw.iter()
        .map(|raw| {
            let path = validate_absolute_folder(raw)?;
            let resolved = path.canonicalize().unwrap_or_else(|_| path.clone());
            if folders_overlap(&library, &resolved) {
                return Err(AppError::invalid("errors.invalid.documentImportInLibrary"));
            }
            Ok(path)
        })
        .collect()
}

pub async fn import_paths(
    pool: &SqlitePool,
    input: ImportPathsInput,
    categorizer: &dyn DocumentCategorizer,
    progress: ProgressFn<'_>,
) -> Result<ImportSummary, AppError> {
    let workspace_id = input.workspace_id.as_str();
    ensure_workspace(pool, workspace_id).await?;
    agent::ensure_idle(workspace_id)?;
    let root = require_library(pool, workspace_id).await?;
    let target = input
        .folder_id
        .map(|id| id.trim().to_owned())
        .filter(|id| !id.is_empty());
    if let Some(id) = &target {
        validate_folder(pool, workspace_id, id).await?;
    }
    let section = match input.section.map(|s| s.trim().to_owned()) {
        Some(section) if !section.is_empty() => {
            validate_folder_section(&section)?;
            section
        }
        _ => FOLDER_SECTION_SUBJECT.to_owned(),
    };
    let paths = validate_paths(&root, &input.paths)?;
    let _guard = ScanGuard::acquire(&root.to_string_lossy())?;
    let categories = ensure_categories(pool, workspace_id).await?;
    let names: Vec<String> = categories.iter().map(|c| c.folder_name.clone()).collect();
    ensure_library_folders(&root, &names)?;

    let mut summary = ImportSummary::default();
    let mut dropped = Vec::new();
    for path in paths {
        let (entry, partial) = blocking(move || {
            let mut partial = ImportSummary::default();
            let entry = resolve(&path, &mut partial);
            if entry.is_none() && partial.skipped == 0 {
                partial.skipped += 1;
            }
            Ok((entry, partial))
        })
        .await?;
        summary.skipped += partial.skipped;
        summary.unreadable_folders += partial.unreadable_folders;
        dropped.extend(entry);
    }

    // Roots for dropped folders first, so the ingest's folder list has them.
    let mut placed: Vec<(Option<String>, Dropped)> = Vec::new();
    for entry in dropped {
        let root_id = match (&target, &entry.folder_title) {
            (Some(target), _) => Some(target.clone()),
            (None, Some(title)) => {
                Some(find_or_create(pool, workspace_id, None, &section, title, None).await?)
            }
            (None, None) => None,
        };
        placed.push((root_id, entry));
    }
    let folders = folders::load_folders(pool, workspace_id).await?;
    let ingest = Ingest::new(pool, workspace_id, root, &categories, categorizer, folders);

    let total: usize = placed.iter().map(|(_, entry)| entry.files.len()).sum();
    let mut processed = 0;
    for (root_id, entry) in placed {
        // A folder dropped as a new root is that root, so its own name is
        // not repeated below it.
        let skip = usize::from(target.is_none() && entry.folder_title.is_some());
        if let (Some(root_id), Some(title)) = (&root_id, &entry.folder_title) {
            // An empty dropped folder still shows up in the tree.
            if target.is_some() {
                ingest.ensure_folder(root_id, &[title.as_str()]).await?;
            }
        }
        for file in entry.files {
            let placement = match &root_id {
                Some(root_id) => Placement::Folder {
                    root: root_id.clone(),
                    segments: folders::dir_segments(&file.relative_path)
                        .into_iter()
                        .skip(skip)
                        .map(str::to_owned)
                        .collect(),
                },
                None => Placement::Unfiled {
                    subfolder: String::new(),
                },
            };
            match import_file(&ingest, &file, placement).await {
                Ok(true) => summary.imported += 1,
                Ok(false) => summary.duplicates += 1,
                Err(error) => {
                    eprintln!("[documents] import failed for a file: {}", error.code());
                    summary.failed += 1;
                }
            }
            processed += 1;
            progress(ScanProgress {
                source_id: IMPORT_PROGRESS_ID.to_owned(),
                processed,
                total,
            });
        }
    }
    Ok(summary)
}

/// Adds one file; false when its content is already in the library.
async fn import_file(
    ingest: &Ingest<'_>,
    file: &SourceFile,
    placement: Placement,
) -> Result<bool, AppError> {
    let path = file.absolute_path.clone();
    let sha = blocking(move || hash_file(&path)).await?;
    if ingest.find_by_sha(&sha).await?.is_some() {
        return Ok(false);
    }
    ingest.add_file(file, &sha, placement, None).await?;
    Ok(true)
}
