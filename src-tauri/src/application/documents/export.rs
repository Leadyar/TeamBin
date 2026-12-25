//! Hand-off to an external AI agent.
//!
//! `export_manifest` writes `<library>/.teambin/ai-manifest.json`: the
//! categories, every item with a short text excerpt, and the expected answer
//! format. The agent writes `<library>/.teambin/ai-categorization.json`,
//! which `apply_categorization` reads. Manual choices are never overwritten.

use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;

use super::categorize::CategorySource;
use super::{
    ensure_categories, load_item, now, refresh_text_copy, reindex_item, relocate_file,
    require_library, DocumentCategory,
};
use crate::domain::documents::{normalize_tags, sanitize_subfolder};
use crate::error::AppError;
use crate::infrastructure::document_library::write_library_text;

pub const MANIFEST_FILE: &str = ".teambin/ai-manifest.json";
pub const RESPONSE_FILE: &str = ".teambin/ai-categorization.json";
const EXCERPT_CHARS: usize = 1_500;

const INSTRUCTIONS: &str = "Categorize each item of this team documentation library. \
Pick one category slug from `categories` per item, optionally a subfolder path inside \
that category (use `/` between folder names) and up to five short tags. Keep items whose \
categorySource is `manual` as they are. Write the answer as JSON in the shape of \
`responseExample` to the file named in `responseFile`, relative to the library folder.";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ManifestCategory<'a> {
    slug: &'a str,
    folder_name: &'a str,
    name: Option<&'a str>,
    keywords: &'a str,
    extensions: &'a str,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub(super) struct ManifestItem {
    pub id: String,
    pub kind: String,
    pub title: String,
    #[sqlx(default)]
    pub category_slug: Option<String>,
    pub category_source: String,
    pub needs_review: bool,
    pub subfolder: String,
    pub library_path: Option<String>,
    pub extension: Option<String>,
    pub excerpt: String,
    #[sqlx(skip)]
    pub tags: Vec<String>,
    /// Document folder, for the agent's folder context (not in the manifest file).
    #[sqlx(default)]
    #[serde(skip)]
    pub folder_id: Option<String>,
    /// `<source name>/<relative path>` of the item's first origin.
    #[sqlx(default)]
    #[serde(skip)]
    pub origin_path: Option<String>,
}

/// Which items a manifest or an agent run covers.
#[derive(Debug, Clone, Copy)]
pub(super) enum ItemScope<'a> {
    All,
    NeedsReview,
    /// Items copied from one source folder.
    Source(&'a str),
}

/// Items with a text excerpt and their tags, oldest first.
pub(super) async fn manifest_items(
    pool: &SqlitePool,
    workspace_id: &str,
    scope: ItemScope<'_>,
    skip_manual: bool,
) -> Result<Vec<ManifestItem>, AppError> {
    let scope_clause = match scope {
        ItemScope::All => "",
        ItemScope::NeedsReview => "AND i.needs_review = 1",
        ItemScope::Source(_) => {
            "AND EXISTS (SELECT 1 FROM document_origins o WHERE o.item_id = i.id AND o.source_id = ?)"
        }
    };
    let manual_clause = if skip_manual {
        "AND i.category_source <> 'manual'"
    } else {
        ""
    };
    let sql = format!(
        "SELECT i.id, i.kind, i.title, c.slug AS category_slug, i.category_source, i.needs_review,
                i.subfolder, i.library_path, i.extension, i.folder_id,
                (SELECT s.name || '/' || o.relative_path FROM document_origins o
                 JOIN document_sources s ON s.id = o.source_id
                 WHERE o.item_id = i.id ORDER BY o.source_id, o.relative_path LIMIT 1) AS origin_path,
                substr(COALESCE(NULLIF(f.content, ''), f.body, ''), 1, {EXCERPT_CHARS}) AS excerpt
         FROM document_items i
         LEFT JOIN document_categories c ON c.id = i.category_id
         LEFT JOIN document_fts f ON f.rowid = i.doc_no
         WHERE i.workspace_id = ? {scope_clause} {manual_clause}
         ORDER BY i.created_at, i.doc_no"
    );
    let mut query = sqlx::query_as::<_, ManifestItem>(sqlx::AssertSqlSafe(sql)).bind(workspace_id);
    if let ItemScope::Source(source_id) = scope {
        query = query.bind(source_id);
    }
    let mut items = query.fetch_all(pool).await?;
    let tags: Vec<(String, String)> = sqlx::query_as(
        "SELECT t.item_id, t.tag FROM document_item_tags t JOIN document_items i ON i.id = t.item_id
         WHERE i.workspace_id = ? ORDER BY t.tag",
    )
    .bind(workspace_id)
    .fetch_all(pool)
    .await?;
    let mut by_item: std::collections::HashMap<String, Vec<String>> = Default::default();
    for (item_id, tag) in tags {
        by_item.entry(item_id).or_default().push(tag);
    }
    for item in &mut items {
        item.tags = by_item.remove(&item.id).unwrap_or_default();
    }
    Ok(items)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Assignment {
    pub id: String,
    pub category: String,
    pub subfolder: Option<String>,
    pub tags: Option<Vec<String>>,
    /// `low` keeps the item in the review queue.
    #[serde(default)]
    pub confidence: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategorizationResponse {
    pub assignments: Vec<Assignment>,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub path: String,
    pub item_count: usize,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyResult {
    pub applied: u32,
    /// Items the user had placed by hand.
    pub kept_manual: u32,
    /// Unknown item ids or category slugs.
    pub ignored: u32,
    /// Applied, but left in the review queue because the answer was unsure.
    pub low_confidence: u32,
}

pub async fn export_manifest(
    pool: &SqlitePool,
    workspace_id: &str,
    only_needs_review: bool,
) -> Result<ExportResult, AppError> {
    let root = require_library(pool, workspace_id).await?;
    let categories = ensure_categories(pool, workspace_id).await?;
    let scope = if only_needs_review {
        ItemScope::NeedsReview
    } else {
        ItemScope::All
    };
    let items = manifest_items(pool, workspace_id, scope, false).await?;
    let manifest = serde_json::json!({
        "format": "teambin.documents.manifest",
        "version": 1,
        "generatedAt": now(),
        "instructions": INSTRUCTIONS,
        "responseFile": RESPONSE_FILE,
        "responseExample": {
            "assignments": [
                { "id": "<item id>", "category": "<category slug>", "subfolder": "Payments/Gateway", "tags": ["payment"] }
            ]
        },
        "categories": categories.iter().map(|c| ManifestCategory {
            slug: &c.slug,
            folder_name: &c.folder_name,
            name: c.name.as_deref(),
            keywords: &c.keywords,
            extensions: &c.extensions,
        }).collect::<Vec<_>>(),
        "items": items,
    });
    let json = serde_json::to_string_pretty(&manifest)
        .map_err(|e| AppError::Unavailable(e.to_string()))?;
    let (dir, name) = MANIFEST_FILE
        .rsplit_once('/')
        .unwrap_or(("", MANIFEST_FILE));
    let relative = write_library_text(&root, dir, name, &json, Some(MANIFEST_FILE))?;
    Ok(ExportResult {
        path: root.join(relative).to_string_lossy().into_owned(),
        item_count: items.len(),
    })
}

/// Reads the agent's answer from the library and applies it.
pub async fn import_categorization(
    pool: &SqlitePool,
    workspace_id: &str,
) -> Result<ApplyResult, AppError> {
    super::agent::ensure_idle(workspace_id)?;
    let root = require_library(pool, workspace_id).await?;
    let raw = tokio::fs::read_to_string(root.join(RESPONSE_FILE))
        .await
        .map_err(|_| AppError::invalid("errors.invalid.documentAiResponseMissing"))?;
    let response: CategorizationResponse = serde_json::from_str(&raw)
        .map_err(|_| AppError::invalid("errors.invalid.documentAiResponseInvalid"))?;
    apply_categorization(pool, workspace_id, response.assignments).await
}

pub async fn apply_categorization(
    pool: &SqlitePool,
    workspace_id: &str,
    assignments: Vec<Assignment>,
) -> Result<ApplyResult, AppError> {
    let layout = super::load_layout(pool, workspace_id).await?;
    let categories: &[DocumentCategory] = &layout.categories;
    let mut result = ApplyResult::default();
    for assignment in assignments {
        let Some(category) = categories.iter().find(|c| c.slug == assignment.category) else {
            result.ignored += 1;
            continue;
        };
        let Ok(item) = load_item(pool, workspace_id, &assignment.id).await else {
            result.ignored += 1;
            continue;
        };
        if item.category_source == "manual" {
            result.kept_manual += 1;
            continue;
        }
        // Folders belong to the user (ADR 0012): a document in one keeps its place.
        let subfolder = match (&item.folder_id, assignment.subfolder.as_deref()) {
            (None, Some(raw)) => sanitize_subfolder(raw),
            _ => item.subfolder.clone(),
        };
        let unsure = assignment.confidence.as_deref() == Some("low");
        let mut tx = pool.begin().await?;
        sqlx::query(
            "UPDATE document_items SET category_id = ?, category_source = ?, needs_review = ?,
                subfolder = ?, updated_at = ? WHERE id = ?",
        )
        .bind(&category.id)
        .bind(CategorySource::Ai.as_str())
        .bind(unsure)
        .bind(&subfolder)
        .bind(now())
        .bind(&item.id)
        .execute(&mut *tx)
        .await?;
        for tag in normalize_tags(assignment.tags.unwrap_or_default())
            .into_iter()
            .take(5)
        {
            sqlx::query("INSERT OR IGNORE INTO document_item_tags (item_id, tag) VALUES (?, ?)")
                .bind(&item.id)
                .bind(tag)
                .execute(&mut *tx)
                .await?;
        }
        reindex_item(&mut tx, &item.id, None).await?;
        tx.commit().await?;
        if item.kind == "file" {
            relocate_file(pool, workspace_id, &item.id, &layout).await?;
        } else {
            refresh_text_copy(pool, workspace_id, &item.id).await?;
        }
        result.applied += 1;
        if unsure {
            result.low_confidence += 1;
        }
    }
    Ok(result)
}
