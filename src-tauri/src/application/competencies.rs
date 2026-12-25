//! Competencies scored in every 1:1, and the scores (self-assessment and the
//! lead's view, 1-10).
//!
//! Built-in competencies are seeded per workspace with the id
//! `<workspace id>:<key>`; their text lives in the app's language files and
//! the row only holds the lead's own wording once edited. Competencies are
//! archived, never deleted, so earlier scores stay comparable.

use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::application::meetings::ensure_meeting_note;
use crate::application::workspace::ensure_workspace;
use crate::domain::types::{WorkspaceIdInput, WorkspaceResourceInput};
use crate::error::AppError;

/// Built-in competencies in their default order, and whether each starts on.
pub const BUILTIN: &[(&str, bool)] = &[
    ("ownership", true),
    ("reliability", true),
    ("estimation", true),
    ("not_a_bottleneck", true),
    ("domain_knowledge", true),
    ("project_depth", true),
    ("cross_project", true),
    ("analytical_thinking", true),
    ("speed_of_understanding", true),
    ("well_founded_opinions", true),
    ("courage", true),
    ("communication", true),
    ("collaboration", true),
    ("quality_of_work", false),
    ("knowledge_sharing", false),
    ("learning_and_growth", false),
];

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Competency {
    pub id: String,
    pub workspace_id: String,
    /// Set for built-in competencies: their default text is in the language files.
    pub builtin_key: Option<String>,
    /// The lead's own wording; `None` uses the built-in text.
    pub name: Option<String>,
    pub definition: Option<String>,
    pub band_low: Option<String>,
    pub band_mid: Option<String>,
    pub band_good: Option<String>,
    pub band_top: Option<String>,
    pub enabled: bool,
    pub position: i64,
    pub archived_at: Option<String>,
    pub updated_at: String,
}

const COLS: &str = "id, workspace_id, builtin_key, name, definition, band_low, band_mid, band_good, band_top, enabled, position, archived_at, updated_at";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompetencySaveInput {
    pub workspace_id: String,
    /// `None` adds a new competency.
    #[serde(default)]
    pub id: Option<String>,
    /// Blank keeps (or restores) the built-in text.
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub definition: Option<String>,
    #[serde(default)]
    pub band_low: Option<String>,
    #[serde(default)]
    pub band_mid: Option<String>,
    #[serde(default)]
    pub band_good: Option<String>,
    #[serde(default)]
    pub band_top: Option<String>,
    pub enabled: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompetencyReorderInput {
    pub workspace_id: String,
    /// Competency ids in their new order.
    pub ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct CompetencyScore {
    pub meeting_note_id: String,
    pub competency_id: String,
    pub self_score: Option<i64>,
    pub lead_score: Option<i64>,
    pub note: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OneOnOneScores {
    pub scores: Vec<CompetencyScore>,
    /// The person's most recent earlier 1:1 that has scores, for the change since then.
    pub previous_note_id: Option<String>,
    pub previous_held_at: Option<String>,
    pub previous: Vec<CompetencyScore>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompetencyScoreSaveInput {
    pub workspace_id: String,
    pub meeting_note_id: String,
    pub competency_id: String,
    #[serde(default)]
    pub self_score: Option<i64>,
    #[serde(default)]
    pub lead_score: Option<i64>,
    #[serde(default)]
    pub note: String,
}

fn text(value: Option<String>) -> Option<String> {
    value.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty())
}

/// Adds any built-in competency the workspace does not have yet.
async fn seed_builtins(pool: &SqlitePool, workspace_id: &str) -> Result<(), AppError> {
    let now = Utc::now().to_rfc3339();
    for (position, (key, enabled)) in BUILTIN.iter().enumerate() {
        sqlx::query(
            "INSERT INTO competencies (id, workspace_id, builtin_key, enabled, position, created_at, updated_at)
             SELECT ?, ?, ?, ?, ?, ?, ?
             WHERE NOT EXISTS (SELECT 1 FROM competencies WHERE id = ?)",
        )
        .bind(format!("{workspace_id}:{key}"))
        .bind(workspace_id)
        .bind(key)
        .bind(enabled)
        .bind(position as i64)
        .bind(&now)
        .bind(&now)
        .bind(format!("{workspace_id}:{key}"))
        .execute(pool)
        .await?;
    }
    Ok(())
}

async fn fetch(pool: &SqlitePool, workspace_id: &str, id: &str) -> Result<Competency, AppError> {
    let sql = format!("SELECT {COLS} FROM competencies WHERE id = ? AND workspace_id = ?");
    sqlx::query_as::<_, Competency>(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .bind(workspace_id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::not_found("competency", id))
}

/// Every competency of the workspace, archived ones included, in order.
pub async fn competency_list(
    pool: &SqlitePool,
    input: WorkspaceIdInput,
) -> Result<Vec<Competency>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    seed_builtins(pool, &input.workspace_id).await?;
    let sql = format!(
        "SELECT {COLS} FROM competencies WHERE workspace_id = ? ORDER BY position, created_at"
    );
    Ok(sqlx::query_as::<_, Competency>(sqlx::AssertSqlSafe(sql))
        .bind(&input.workspace_id)
        .fetch_all(pool)
        .await?)
}

pub async fn competency_save(
    pool: &SqlitePool,
    input: CompetencySaveInput,
) -> Result<Competency, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let now = Utc::now().to_rfc3339();
    let name = text(input.name);
    let id = match input.id {
        Some(id) => {
            let existing = fetch(pool, &input.workspace_id, &id).await?;
            if existing.builtin_key.is_none() && name.is_none() {
                return Err(AppError::required("name"));
            }
            sqlx::query(
                "UPDATE competencies SET name = ?, definition = ?, band_low = ?, band_mid = ?,
                        band_good = ?, band_top = ?, enabled = ?, updated_at = ?
                 WHERE id = ? AND workspace_id = ?",
            )
            .bind(&name)
            .bind(text(input.definition))
            .bind(text(input.band_low))
            .bind(text(input.band_mid))
            .bind(text(input.band_good))
            .bind(text(input.band_top))
            .bind(input.enabled)
            .bind(&now)
            .bind(&id)
            .bind(&input.workspace_id)
            .execute(pool)
            .await?;
            id
        }
        None => {
            if name.is_none() {
                return Err(AppError::required("name"));
            }
            let position: i64 = sqlx::query_scalar(
                "SELECT COALESCE(MAX(position), -1) + 1 FROM competencies WHERE workspace_id = ?",
            )
            .bind(&input.workspace_id)
            .fetch_one(pool)
            .await?;
            let id = Uuid::new_v4().to_string();
            sqlx::query(
                "INSERT INTO competencies (id, workspace_id, name, definition, band_low, band_mid,
                        band_good, band_top, enabled, position, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&id)
            .bind(&input.workspace_id)
            .bind(&name)
            .bind(text(input.definition))
            .bind(text(input.band_low))
            .bind(text(input.band_mid))
            .bind(text(input.band_good))
            .bind(text(input.band_top))
            .bind(input.enabled)
            .bind(position)
            .bind(&now)
            .bind(&now)
            .execute(pool)
            .await?;
            id
        }
    };
    fetch(pool, &input.workspace_id, &id).await
}

pub async fn competency_reorder(
    pool: &SqlitePool,
    input: CompetencyReorderInput,
) -> Result<(), AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let now = Utc::now().to_rfc3339();
    let mut tx = pool.begin().await?;
    for (position, id) in input.ids.iter().enumerate() {
        sqlx::query(
            "UPDATE competencies SET position = ?, updated_at = ?
             WHERE id = ? AND workspace_id = ? AND position <> ?",
        )
        .bind(position as i64)
        .bind(&now)
        .bind(id)
        .bind(&input.workspace_id)
        .bind(position as i64)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Hides a competency from new 1:1s; its earlier scores are kept.
pub async fn competency_archive(
    pool: &SqlitePool,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    fetch(pool, &input.workspace_id, &input.id).await?;
    sqlx::query(
        "UPDATE competencies SET archived_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
    )
    .bind(Utc::now().to_rfc3339())
    .bind(Utc::now().to_rfc3339())
    .bind(&input.id)
    .bind(&input.workspace_id)
    .execute(pool)
    .await?;
    Ok(())
}

/// Puts the built-in competencies back to their default text, order and
/// on/off state. The lead's own competencies stay, after the built-in ones.
pub async fn competency_reset_defaults(
    pool: &SqlitePool,
    input: WorkspaceIdInput,
) -> Result<Vec<Competency>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    seed_builtins(pool, &input.workspace_id).await?;
    let now = Utc::now().to_rfc3339();
    let mut tx = pool.begin().await?;
    for (position, (key, enabled)) in BUILTIN.iter().enumerate() {
        sqlx::query(
            "UPDATE competencies SET name = NULL, definition = NULL, band_low = NULL,
                    band_mid = NULL, band_good = NULL, band_top = NULL, enabled = ?,
                    position = ?, archived_at = NULL, updated_at = ?
             WHERE id = ? AND workspace_id = ?",
        )
        .bind(enabled)
        .bind(position as i64)
        .bind(&now)
        .bind(format!("{}:{key}", input.workspace_id))
        .bind(&input.workspace_id)
        .execute(&mut *tx)
        .await?;
    }
    sqlx::query(
        "UPDATE competencies SET position = position + ?, updated_at = ?
         WHERE workspace_id = ? AND builtin_key IS NULL AND position < ?",
    )
    .bind(BUILTIN.len() as i64)
    .bind(&now)
    .bind(&input.workspace_id)
    .bind(BUILTIN.len() as i64)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    competency_list(pool, input).await
}

const SCORE_COLS: &str = "meeting_note_id, competency_id, self_score, lead_score, note, updated_at";

async fn scores_of(pool: &SqlitePool, note_id: &str) -> Result<Vec<CompetencyScore>, AppError> {
    let sql = format!("SELECT {SCORE_COLS} FROM one_on_one_scores WHERE meeting_note_id = ?");
    Ok(
        sqlx::query_as::<_, CompetencyScore>(sqlx::AssertSqlSafe(sql))
            .bind(note_id)
            .fetch_all(pool)
            .await?,
    )
}

/// Scores of a 1:1, and those of the person's previous scored 1:1.
pub async fn one_on_one_scores_get(
    pool: &SqlitePool,
    input: WorkspaceResourceInput,
) -> Result<OneOnOneScores, AppError> {
    ensure_meeting_note(pool, &input.workspace_id, &input.id).await?;
    let scores = scores_of(pool, &input.id).await?;
    let previous: Option<(String, String)> = sqlx::query_as(
        "SELECT p.id, p.held_at FROM meeting_notes n
         JOIN meeting_notes p ON p.workspace_id = n.workspace_id AND p.person_id = n.person_id
                             AND p.kind = 'one_on_one' AND p.id <> n.id
                             AND (p.held_at < n.held_at OR (p.held_at = n.held_at AND p.id < n.id))
         WHERE n.id = ? AND n.person_id IS NOT NULL
           AND EXISTS (SELECT 1 FROM one_on_one_scores s WHERE s.meeting_note_id = p.id)
         ORDER BY p.held_at DESC LIMIT 1",
    )
    .bind(&input.id)
    .fetch_optional(pool)
    .await?;
    let (previous_note_id, previous_held_at, previous) = match previous {
        Some((id, held_at)) => {
            let rows = scores_of(pool, &id).await?;
            (Some(id), Some(held_at), rows)
        }
        None => (None, None, Vec::new()),
    };
    Ok(OneOnOneScores {
        scores,
        previous_note_id,
        previous_held_at,
        previous,
    })
}

/// Saves one competency's scores in a 1:1. An empty row (no scores, no note) is removed.
pub async fn one_on_one_score_save(
    pool: &SqlitePool,
    input: CompetencyScoreSaveInput,
) -> Result<Option<CompetencyScore>, AppError> {
    ensure_meeting_note(pool, &input.workspace_id, &input.meeting_note_id).await?;
    let kind: String = sqlx::query_scalar("SELECT kind FROM meeting_notes WHERE id = ?")
        .bind(&input.meeting_note_id)
        .fetch_one(pool)
        .await?;
    if kind != "one_on_one" {
        return Err(AppError::invalid("errors.invalid.scoreOnlyInOneOnOne"));
    }
    fetch(pool, &input.workspace_id, &input.competency_id).await?;
    for score in [input.self_score, input.lead_score].into_iter().flatten() {
        if !(1..=10).contains(&score) {
            return Err(AppError::invalid("errors.invalid.scoreRange"));
        }
    }
    let id = format!("{}:{}", input.meeting_note_id, input.competency_id);
    let note = input.note.trim().to_owned();
    if input.self_score.is_none() && input.lead_score.is_none() && note.is_empty() {
        sqlx::query("DELETE FROM one_on_one_scores WHERE id = ?")
            .bind(&id)
            .execute(pool)
            .await?;
        return Ok(None);
    }
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO one_on_one_scores (id, workspace_id, meeting_note_id, competency_id,
                self_score, lead_score, note, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET self_score = excluded.self_score,
                lead_score = excluded.lead_score, note = excluded.note,
                updated_at = excluded.updated_at",
    )
    .bind(&id)
    .bind(&input.workspace_id)
    .bind(&input.meeting_note_id)
    .bind(&input.competency_id)
    .bind(input.self_score)
    .bind(input.lead_score)
    .bind(&note)
    .bind(&now)
    .execute(pool)
    .await?;
    Ok(Some(CompetencyScore {
        meeting_note_id: input.meeting_note_id,
        competency_id: input.competency_id,
        self_score: input.self_score,
        lead_score: input.lead_score,
        note,
        updated_at: now,
    }))
}
