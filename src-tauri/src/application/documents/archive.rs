//! The app archive: files and write-ups that already live elsewhere in
//! TeamBin (task evidence, meeting images, post-mortems, meeting notes),
//! listed next to the library and copied into it on request.
//!
//! The originals are never changed. A copy remembers its record, so copying
//! twice finds the first copy, and it is linked to the task or meeting it came
//! from. 1:1 notes and their images are private and are never listed.

use std::path::Path;

use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;

use super::categorize::DocumentCategorizer;
use super::folders::{self, validate_folder};
use super::scan::{blocking, Ingest, Placement, ScanGuard};
use super::{
    agent, ensure_categories, item_create, item_link_add, normalize_search_text, now, reindex_item,
    require_library, ItemCreateInput, ItemLinkInput,
};
use crate::application::workspace::ensure_workspace;
use crate::domain::documents::{extension_of, resolve_in_library};
use crate::domain::normalize_optional;
use crate::error::AppError;
use crate::infrastructure::document_library::{ensure_library_folders, hash_file, SourceFile};

/// Longest write-up returned with the list.
const TEXT_CHARS: usize = 20_000;

/// Sections of a post-mortem, in the order they are written to a copy.
const POST_MORTEM_SECTIONS: &[(&str, &str)] = &[
    ("summary", "Summary"),
    ("impact", "Impact"),
    ("issues", "Issues"),
    ("detection", "Detection"),
    ("response", "Response"),
    ("root_causes", "Root causes"),
    ("contributing_factors", "Contributing factors"),
    ("went_well", "What went well"),
    ("went_wrong", "What went wrong"),
    ("lucky", "Where we got lucky"),
    ("lessons", "Lessons"),
];

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveEntry {
    /// `evidence`, `meeting_image`, `post_mortem`, or `meeting_note`.
    pub source: String,
    pub id: String,
    /// `file`, `link`, or `text`.
    pub kind: String,
    pub title: String,
    /// Title of the task or meeting it belongs to.
    pub context: Option<String>,
    pub target_type: Option<String>,
    pub target_id: Option<String>,
    pub file_name: Option<String>,
    #[sqlx(skip)]
    pub extension: Option<String>,
    pub mime_type: Option<String>,
    pub size_bytes: Option<i64>,
    pub url: Option<String>,
    pub text: String,
    pub created_at: String,
    /// Library copy of this record, when there is one.
    pub item_id: Option<String>,
    pub item_ref_no: Option<i64>,
    #[serde(skip)]
    pub sha256: Option<String>,
    #[serde(skip)]
    pub relative_path: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveListInput {
    pub workspace_id: String,
    pub query: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveRef {
    pub source: String,
    pub id: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveCopyInput {
    pub workspace_id: String,
    pub entries: Vec<ArchiveRef>,
    /// Target folder; None puts the copies in the category layout.
    pub folder_id: Option<String>,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveCopyResult {
    pub copied: u32,
    /// Already in the library; the existing document was linked instead.
    pub existing: u32,
    pub failed: u32,
    /// Library documents, new and existing.
    pub ids: Vec<String>,
}

async fn load_entries(
    pool: &SqlitePool,
    workspace_id: &str,
) -> Result<Vec<ArchiveEntry>, AppError> {
    let post_mortem_text = POST_MORTEM_SECTIONS
        .iter()
        .map(|(column, heading)| {
            format!(
                "CASE WHEN trim(p.{column}) = '' THEN '' ELSE '## {heading}' || char(10, 10) || trim(p.{column}) || char(10, 10) END"
            )
        })
        .collect::<Vec<_>>()
        .join(" || ");
    let sql = format!(
        "WITH entries AS (
            SELECT 'evidence' AS source, e.id, e.evidence_kind AS kind,
                COALESCE(NULLIF(trim(e.title), ''), e.original_name) AS title,
                COALESCE(tt.name, o.title) AS context,
                CASE WHEN t.id IS NULL THEN NULL ELSE 'task' END AS target_type, t.id AS target_id,
                CASE WHEN e.evidence_kind = 'file' THEN e.original_name END AS file_name,
                e.mime_type, e.size_bytes, e.url, COALESCE(e.text_content, '') AS text,
                e.created_at, e.sha256, e.relative_path
            FROM evidence e
            LEFT JOIN task_instances t ON t.id = e.task_instance_id
            LEFT JOIN task_templates tt ON tt.id = t.template_id
            LEFT JOIN observations o ON o.id = e.observation_id
            WHERE e.workspace_id = ?1
            UNION ALL
            SELECT 'meeting_image', a.id, 'file',
                COALESCE(NULLIF(trim(a.caption), ''), a.original_name), n.title, 'meeting', n.id,
                a.original_name, a.mime_type, a.size_bytes, NULL, '', a.created_at, a.sha256,
                a.relative_path
            FROM meeting_attachments a JOIN meeting_notes n ON n.id = a.meeting_note_id
            WHERE a.workspace_id = ?1 AND n.kind = 'meeting'
            UNION ALL
            SELECT 'post_mortem', p.id, 'text', n.title, NULL, 'meeting', n.id, NULL, NULL, NULL,
                NULL, {post_mortem_text}, n.held_at, NULL, NULL
            FROM post_mortems p JOIN meeting_notes n ON n.id = p.id
            WHERE p.workspace_id = ?1 AND n.kind = 'meeting'
            UNION ALL
            SELECT 'meeting_note', n.id, 'text', n.title, NULL, 'meeting', n.id, NULL, NULL, NULL,
                NULL,
                CASE WHEN trim(n.agenda) = '' THEN '' ELSE '## Agenda' || char(10, 10) || trim(n.agenda) || char(10, 10) END
                || CASE WHEN trim(n.notes) = '' THEN '' ELSE '## Notes' || char(10, 10) || trim(n.notes) END,
                n.held_at, NULL, NULL
            FROM meeting_notes n
            WHERE n.workspace_id = ?1 AND n.kind = 'meeting'
                AND (trim(n.agenda) <> '' OR trim(n.notes) <> '')
                AND NOT EXISTS (SELECT 1 FROM post_mortems p WHERE p.id = n.id)
        )
        SELECT entries.*, i.id AS item_id, i.ref_no AS item_ref_no
        FROM entries LEFT JOIN document_items i ON i.doc_no = (
            SELECT MIN(d.doc_no) FROM document_items d
            WHERE d.workspace_id = ?1 AND d.archive_source = entries.source AND d.archive_id = entries.id)
        ORDER BY entries.created_at DESC"
    );
    let mut entries = sqlx::query_as::<_, ArchiveEntry>(sqlx::AssertSqlSafe(sql))
        .bind(workspace_id)
        .fetch_all(pool)
        .await?;
    for entry in &mut entries {
        entry.extension = entry.file_name.as_deref().and_then(extension_of);
    }
    Ok(entries)
}

/// Everything in the app archive, newest first. With a query, every word must
/// appear in the title, the task or meeting title, the file name, the URL, or
/// the text.
pub async fn archive_list(
    pool: &SqlitePool,
    input: ArchiveListInput,
) -> Result<Vec<ArchiveEntry>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let mut entries = load_entries(pool, &input.workspace_id).await?;
    let query = normalize_search_text(input.query.as_deref().unwrap_or_default()).to_lowercase();
    let words: Vec<&str> = query.split_whitespace().collect();
    if !words.is_empty() {
        entries.retain(|entry| {
            let haystack = normalize_search_text(&format!(
                "{}\n{}\n{}\n{}\n{}",
                entry.title,
                entry.context.as_deref().unwrap_or_default(),
                entry.file_name.as_deref().unwrap_or_default(),
                entry.url.as_deref().unwrap_or_default(),
                entry.text
            ))
            .to_lowercase();
            words.iter().all(|word| haystack.contains(word))
        });
    }
    for entry in &mut entries {
        if let Some((end, _)) = entry.text.char_indices().nth(TEXT_CHARS) {
            entry.text.truncate(end);
        }
    }
    Ok(entries)
}

pub async fn archive_copy(
    pool: &SqlitePool,
    attachments_dir: &Path,
    input: ArchiveCopyInput,
    categorizer: &dyn DocumentCategorizer,
) -> Result<ArchiveCopyResult, AppError> {
    let workspace_id = input.workspace_id.as_str();
    ensure_workspace(pool, workspace_id).await?;
    agent::ensure_idle(workspace_id)?;
    let root = require_library(pool, workspace_id).await?;
    let folder_id = normalize_optional(input.folder_id);
    if let Some(folder_id) = &folder_id {
        validate_folder(pool, workspace_id, folder_id).await?;
    }
    let all = load_entries(pool, workspace_id).await?;
    let mut picked = Vec::new();
    for wanted in &input.entries {
        let entry = all
            .iter()
            .find(|e| e.source == wanted.source && e.id == wanted.id)
            .ok_or_else(|| AppError::not_found("archive entry", &wanted.id))?;
        picked.push(entry);
    }

    let _guard = ScanGuard::acquire(&root.to_string_lossy())?;
    let categories = ensure_categories(pool, workspace_id).await?;
    let names: Vec<String> = categories.iter().map(|c| c.folder_name.clone()).collect();
    ensure_library_folders(&root, &names)?;
    let rows = folders::load_folders(pool, workspace_id).await?;
    let ingest = Ingest::new(pool, workspace_id, root, &categories, categorizer, rows);

    let mut result = ArchiveCopyResult::default();
    for entry in picked {
        let copied = match &entry.item_id {
            Some(existing) => Ok((existing.clone(), false)),
            None if entry.kind == "file" => {
                copy_file(pool, &ingest, attachments_dir, entry, folder_id.as_deref()).await
            }
            None => copy_text(pool, workspace_id, categorizer, entry, folder_id.as_deref()).await,
        };
        let finished = match copied {
            Ok((id, created)) => remember(pool, workspace_id, entry, &id)
                .await
                .map(|_| (id, created)),
            Err(error) => Err(error),
        };
        match finished {
            Ok((id, created)) => {
                if created {
                    result.copied += 1;
                } else {
                    result.existing += 1;
                }
                result.ids.push(id);
            }
            Err(error) => {
                eprintln!("[documents] archive copy failed: {}", error.code());
                result.failed += 1;
            }
        }
    }
    Ok(result)
}

/// Copies an attachment; returns the document and whether it is new (a file
/// with the same content may already be in the library).
async fn copy_file(
    pool: &SqlitePool,
    ingest: &Ingest<'_>,
    attachments_dir: &Path,
    entry: &ArchiveEntry,
    folder_id: Option<&str>,
) -> Result<(String, bool), AppError> {
    let (Some(relative), Some(expected)) = (&entry.relative_path, &entry.sha256) else {
        return Err(AppError::not_found("attachment", &entry.title));
    };
    let path = resolve_in_library(attachments_dir, relative)?;
    if !path.is_file() {
        return Err(AppError::not_found("attachment", &entry.title));
    }
    let hashed = path.clone();
    let sha = blocking(move || hash_file(&hashed)).await?;
    if &sha != expected {
        return Err(AppError::invalid("errors.invalid.documentFileMissing"));
    }
    if let Some(existing) = ingest.find_by_sha(&sha).await? {
        return Ok((existing, false));
    }
    let file = SourceFile {
        relative_path: entry
            .file_name
            .as_deref()
            .unwrap_or(&entry.title)
            .replace(['/', '\\'], "-"),
        absolute_path: path,
        size: entry.size_bytes.unwrap_or(0).max(0) as u64,
        modified_at: entry.created_at.clone(),
    };
    let placement = match folder_id {
        Some(root) => Placement::Folder {
            root: root.to_owned(),
            segments: Vec::new(),
        },
        None => Placement::Unfiled {
            subfolder: String::new(),
        },
    };
    let id = ingest.add_file(&file, &sha, placement, None).await?;
    // A caption or evidence title says more than a name like "image.png".
    if Some(&entry.title) != entry.file_name.as_ref() {
        let mut tx = pool.begin().await?;
        sqlx::query("UPDATE document_items SET title = ? WHERE id = ?")
            .bind(&entry.title)
            .bind(&id)
            .execute(&mut *tx)
            .await?;
        reindex_item(&mut tx, &id, None).await?;
        tx.commit().await?;
    }
    Ok((id, true))
}

async fn copy_text(
    pool: &SqlitePool,
    workspace_id: &str,
    categorizer: &dyn DocumentCategorizer,
    entry: &ArchiveEntry,
    folder_id: Option<&str>,
) -> Result<(String, bool), AppError> {
    let detail = item_create(
        pool,
        categorizer,
        ItemCreateInput {
            workspace_id: workspace_id.to_owned(),
            kind: if entry.kind == "link" { "link" } else { "note" }.to_owned(),
            title: entry.title.clone(),
            url: entry.url.clone().filter(|_| entry.kind == "link"),
            body: Some(entry.text.trim().to_owned()),
            folder_id: folder_id.map(str::to_owned),
            ..Default::default()
        },
    )
    .await?;
    Ok((detail.item.id, true))
}

/// Records where the copy came from and links it to that task or meeting.
async fn remember(
    pool: &SqlitePool,
    workspace_id: &str,
    entry: &ArchiveEntry,
    item_id: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE document_items SET archive_source = ?, archive_id = ?, updated_at = ?
         WHERE id = ? AND archive_id IS NULL",
    )
    .bind(&entry.source)
    .bind(&entry.id)
    .bind(now())
    .bind(item_id)
    .execute(pool)
    .await?;
    if let (Some(target_type), Some(target_id)) = (&entry.target_type, &entry.target_id) {
        item_link_add(
            pool,
            ItemLinkInput {
                workspace_id: workspace_id.to_owned(),
                id: Some(item_id.to_owned()),
                folder_id: None,
                target_type: target_type.clone(),
                target_id: target_id.clone(),
            },
        )
        .await?;
    }
    Ok(())
}
