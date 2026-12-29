//! Reading and editing the Markdown files of the library (ADR 0019).

use std::path::Path;

use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;

use super::scan::{blocking, ScanGuard};
use super::{item_get, library_file_path, load_item, now, reindex_item, require_library};
use super::{DocumentDetail, DocumentItem};
use crate::error::AppError;
use crate::infrastructure::document_library::{
    hash_file, overwrite_library_text, single_source_file,
};
use crate::infrastructure::document_text::extract_text;

/// Largest Markdown file shown and edited as a whole.
const MAX_MARKDOWN_BYTES: u64 = 1024 * 1024;
const BOM: char = '\u{feff}';

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarkdownFile {
    /// The text without a byte order mark, with `\n` line ends.
    pub text: String,
    /// Identifies the content on disk; a save names the one it started from.
    pub revision: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarkdownSaveInput {
    pub workspace_id: String,
    pub id: String,
    pub text: String,
    pub revision: String,
}

fn require_markdown(item: &DocumentItem) -> Result<String, AppError> {
    let extension = item.extension.as_deref().unwrap_or_default().to_lowercase();
    if item.kind != "file" || !matches!(extension.as_str(), "md" | "markdown") {
        return Err(AppError::invalid("errors.invalid.documentNotMarkdown"));
    }
    Ok(extension)
}

/// The exact text of the file. Refuses text that is not UTF-8, because saving
/// it would destroy the characters that could not be read.
fn read_exact(path: &Path) -> Result<String, AppError> {
    let size = std::fs::metadata(path)
        .map_err(|e| AppError::Path(e.to_string()))?
        .len();
    if size > MAX_MARKDOWN_BYTES {
        return Err(AppError::invalid("errors.invalid.documentTooLargeToEdit"));
    }
    let bytes = std::fs::read(path).map_err(|e| AppError::Path(e.to_string()))?;
    String::from_utf8(bytes).map_err(|_| AppError::invalid("errors.invalid.documentNotUtf8"))
}

/// `text` with the byte order mark and the line ends of `original`.
fn in_style_of(original: &str, text: &str) -> String {
    let mut out = text.replace("\r\n", "\n");
    if original.contains("\r\n") {
        out = out.replace('\n', "\r\n");
    }
    if original.starts_with(BOM) {
        out.insert(0, BOM);
    }
    out
}

pub async fn read(
    pool: &SqlitePool,
    workspace_id: &str,
    id: &str,
) -> Result<MarkdownFile, AppError> {
    require_markdown(&load_item(pool, workspace_id, id).await?)?;
    let path = library_file_path(pool, workspace_id, id).await?;
    blocking(move || {
        // Hash first: a change in between makes the next save refuse, not overwrite.
        let revision = hash_file(&path)?;
        let text = read_exact(&path)?;
        Ok(MarkdownFile {
            text: text.trim_start_matches(BOM).replace("\r\n", "\n"),
            revision,
        })
    })
    .await
}

/// Writes the library file and refreshes its index. The original in a source
/// folder is never written.
pub async fn save(pool: &SqlitePool, input: MarkdownSaveInput) -> Result<DocumentDetail, AppError> {
    let MarkdownSaveInput {
        workspace_id,
        id,
        text,
        revision,
    } = input;
    let extension = require_markdown(&load_item(pool, &workspace_id, &id).await?)?;
    if text.len() as u64 > MAX_MARKDOWN_BYTES {
        return Err(AppError::invalid("errors.invalid.documentTooLargeToEdit"));
    }
    let root = require_library(pool, &workspace_id).await?;
    // A scan or a library sync must not write the same file meanwhile.
    let _guard = ScanGuard::acquire(&root.to_string_lossy())?;
    let path = library_file_path(pool, &workspace_id, &id).await?;
    let (file, sha, extraction) = blocking(move || {
        if hash_file(&path)? != revision {
            return Err(AppError::invalid("errors.invalid.documentChangedOnDisk"));
        }
        let original = read_exact(&path)?;
        overwrite_library_text(&path, &in_style_of(&original, &text))?;
        let file = single_source_file(&path)
            .ok_or_else(|| AppError::invalid("errors.invalid.documentFileMissing"))?;
        Ok((file, hash_file(&path)?, extract_text(&path, &extension)))
    })
    .await?;

    let mut tx = pool.begin().await?;
    sqlx::query(
        "UPDATE document_items SET size_bytes = ?, content_sha256 = ?, extraction_status = ?,
            library_modified_at = ?, library_edited = 1, updated_at = ? WHERE id = ?",
    )
    .bind(file.size as i64)
    .bind(&sha)
    .bind(extraction.status.as_str())
    .bind(&file.modified_at)
    .bind(now())
    .bind(&id)
    .execute(&mut *tx)
    .await?;
    reindex_item(&mut tx, &id, Some(extraction.text)).await?;
    tx.commit().await?;
    item_get(pool, &workspace_id, &id).await
}

#[cfg(test)]
mod tests {
    use super::in_style_of;

    #[test]
    fn a_save_keeps_the_line_ends_and_byte_order_mark() {
        assert_eq!(in_style_of("a\nb", "x\ny"), "x\ny");
        assert_eq!(in_style_of("a\r\nb", "x\ny\r\nz"), "x\r\ny\r\nz");
        assert_eq!(in_style_of("\u{feff}سلام", "درود"), "\u{feff}درود");
    }
}
