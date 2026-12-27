//! Meeting notes and 1:1s: one aggregate. A 1:1 is a note with `kind =
//! one_on_one` and a person. Action items are follow-ups that carry the note's
//! id, so they show up in Follow-ups and keep their own history.

use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, SqlitePool};
use uuid::Uuid;

use crate::application::workspace::{ensure_person, ensure_workspace};
use crate::domain::types::{FollowUpAction, WorkspaceIdInput, WorkspaceResourceInput};
use crate::domain::{normalize_optional, parse_due_at};
use crate::error::AppError;

/// Whether an action item (`f`, with the task it became as `t`) still needs
/// work. A post-mortem's action that became a task is as open as that task;
/// its follow-up is closed, so the work is not tracked twice.
const ITEM_IS_OPEN: &str = "CASE
    WHEN t.id IS NOT NULL AND EXISTS (SELECT 1 FROM post_mortems pm WHERE pm.id = f.meeting_note_id)
    THEN t.execution_status NOT IN ('completed', 'cancelled')
    ELSE f.status IN ('open', 'in_progress') END";

/// Counts the open action items of the note `n`.
pub(crate) fn open_action_item_count_sql() -> String {
    format!(
        "(SELECT COUNT(*) FROM follow_up_actions f
            LEFT JOIN task_instances t ON t.id = f.resulting_task_instance_id
           WHERE f.meeting_note_id = n.id AND {ITEM_IS_OPEN})"
    )
}

const NOTE_COLS: &str = "n.id, n.workspace_id, n.kind, n.person_id, n.calendar_event_id, n.title,
    n.held_at, n.agenda, n.notes, n.created_at, n.updated_at, n.transcript <> '' AS has_transcript,
    (SELECT COUNT(*) FROM follow_up_actions f WHERE f.meeting_note_id = n.id) AS action_item_count,
    EXISTS (SELECT 1 FROM post_mortems pm WHERE pm.id = n.id) AS is_post_mortem";

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct MeetingNote {
    pub id: String,
    pub workspace_id: String,
    pub kind: String,
    pub person_id: Option<String>,
    pub calendar_event_id: Option<String>,
    pub title: String,
    pub held_at: String,
    pub agenda: String,
    pub notes: String,
    pub created_at: String,
    pub updated_at: String,
    pub action_item_count: i64,
    pub open_action_item_count: i64,
    /// The note is a post-mortem; its sections are in `post_mortems`.
    pub is_post_mortem: bool,
    /// The text itself is long and loads on its own.
    pub has_transcript: bool,
}

/// An action item, with the status of the task it became (if it did).
#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct MeetingActionItem {
    #[serde(flatten)]
    #[sqlx(flatten)]
    pub action: FollowUpAction,
    pub resulting_task_execution_status: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeetingNoteListInput {
    pub workspace_id: String,
    #[serde(default)]
    pub person_id: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub calendar_event_id: Option<String>,
    #[serde(default)]
    pub limit: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeetingNoteSaveInput {
    pub workspace_id: String,
    /// Updates this note when set, otherwise creates one.
    #[serde(default)]
    pub id: Option<String>,
    pub kind: String,
    #[serde(default)]
    pub person_id: Option<String>,
    #[serde(default)]
    pub calendar_event_id: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    /// Defaults to the event start, else now.
    #[serde(default)]
    pub held_at: Option<String>,
    #[serde(default)]
    pub agenda: String,
    #[serde(default)]
    pub notes: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OneOnOneStatus {
    pub person_id: String,
    pub cadence_days: Option<i64>,
    pub one_on_one_count: i64,
    pub last_held_at: Option<String>,
    /// Last 1:1 plus the cadence; now when there is a cadence but no 1:1 yet.
    pub next_due_at: Option<String>,
    pub overdue: bool,
    /// Open action items from this person's 1:1s.
    pub open_action_items: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OneOnOneCadenceInput {
    pub workspace_id: String,
    pub person_id: String,
    /// `None` stops tracking a cadence for the person.
    #[serde(default)]
    pub cadence_days: Option<i64>,
}

pub async fn ensure_meeting_note(
    pool: &SqlitePool,
    workspace_id: &str,
    id: &str,
) -> Result<(), AppError> {
    let found: Option<(String,)> =
        sqlx::query_as("SELECT id FROM meeting_notes WHERE id = ? AND workspace_id = ?")
            .bind(id)
            .bind(workspace_id)
            .fetch_optional(pool)
            .await?;
    found
        .map(|_| ())
        .ok_or_else(|| AppError::not_found("meeting note", id))
}

async fn fetch_note(
    pool: &SqlitePool,
    workspace_id: &str,
    id: &str,
) -> Result<MeetingNote, AppError> {
    let sql = format!(
        "SELECT {NOTE_COLS}, {} AS open_action_item_count
         FROM meeting_notes n WHERE n.id = ? AND n.workspace_id = ?",
        open_action_item_count_sql()
    );
    sqlx::query_as::<_, MeetingNote>(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .bind(workspace_id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::not_found("meeting note", id))
}

pub async fn meeting_note_list(
    pool: &SqlitePool,
    input: MeetingNoteListInput,
) -> Result<Vec<MeetingNote>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let limit = input.limit.unwrap_or(500).clamp(1, 2000);
    let sql = format!(
        "SELECT {NOTE_COLS}, {} AS open_action_item_count
         FROM meeting_notes n
         WHERE n.workspace_id = ?
           AND (? IS NULL OR n.person_id = ?)
           AND (? IS NULL OR n.kind = ?)
           AND (? IS NULL OR n.calendar_event_id = ?)
         ORDER BY n.held_at DESC, n.created_at DESC
         LIMIT ?",
        open_action_item_count_sql()
    );
    Ok(sqlx::query_as::<_, MeetingNote>(sqlx::AssertSqlSafe(sql))
        .bind(&input.workspace_id)
        .bind(&input.person_id)
        .bind(&input.person_id)
        .bind(&input.kind)
        .bind(&input.kind)
        .bind(&input.calendar_event_id)
        .bind(&input.calendar_event_id)
        .bind(limit)
        .fetch_all(pool)
        .await?)
}

pub async fn meeting_note_get(
    pool: &SqlitePool,
    input: WorkspaceResourceInput,
) -> Result<MeetingNote, AppError> {
    fetch_note(pool, &input.workspace_id, &input.id).await
}

pub async fn meeting_note_save(
    pool: &SqlitePool,
    input: MeetingNoteSaveInput,
) -> Result<MeetingNote, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let kind = input.kind.trim();
    if !matches!(kind, "one_on_one" | "meeting") {
        return Err(AppError::InvalidInput(format!(
            "unsupported meeting note kind: {kind}"
        )));
    }
    let person_id = normalize_optional(input.person_id);
    if let Some(person) = person_id.as_deref() {
        ensure_person(pool, &input.workspace_id, person).await?;
    }
    if kind == "one_on_one" && person_id.is_none() {
        return Err(AppError::invalid("errors.invalid.oneOnOnePerson"));
    }
    let calendar_event_id = normalize_optional(input.calendar_event_id);
    let event: Option<(String, String)> = match calendar_event_id.as_deref() {
        Some(event_id) => Some(
            sqlx::query_as(
                "SELECT title, starts_at FROM calendar_events WHERE id = ? AND workspace_id = ?",
            )
            .bind(event_id)
            .bind(&input.workspace_id)
            .fetch_optional(pool)
            .await?
            .ok_or_else(|| AppError::not_found("calendar event", event_id))?,
        ),
        None => None,
    };
    let held_at = match normalize_optional(input.held_at) {
        Some(raw) => parse_due_at(&raw)?.to_rfc3339(),
        None => match &event {
            Some((_, starts_at)) => parse_due_at(starts_at)?.to_rfc3339(),
            None => Utc::now().to_rfc3339(),
        },
    };
    let title = match normalize_optional(input.title) {
        Some(title) => title,
        None => match (&event, person_id.as_deref()) {
            (Some((event_title, _)), _) => event_title.clone(),
            (None, Some(person)) => {
                let name: String =
                    sqlx::query_scalar("SELECT display_name FROM people WHERE id = ?")
                        .bind(person)
                        .fetch_one(pool)
                        .await?;
                format!("1:1 · {name}")
            }
            (None, None) => return Err(AppError::required("meeting title")),
        },
    };
    let now = Utc::now().to_rfc3339();
    let id = match normalize_optional(input.id) {
        Some(id) => {
            fetch_note(pool, &input.workspace_id, &id).await?;
            sqlx::query(
                "UPDATE meeting_notes
                 SET kind = ?, person_id = ?, calendar_event_id = ?, title = ?, held_at = ?,
                     agenda = ?, notes = ?, updated_at = ?
                 WHERE id = ? AND workspace_id = ?",
            )
            .bind(kind)
            .bind(&person_id)
            .bind(&calendar_event_id)
            .bind(&title)
            .bind(&held_at)
            .bind(&input.agenda)
            .bind(&input.notes)
            .bind(&now)
            .bind(&id)
            .bind(&input.workspace_id)
            .execute(pool)
            .await?;
            id
        }
        None => {
            let id = Uuid::new_v4().to_string();
            sqlx::query(
                "INSERT INTO meeting_notes
                 (id, workspace_id, kind, person_id, calendar_event_id, title, held_at, agenda, notes,
                  created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&id)
            .bind(&input.workspace_id)
            .bind(kind)
            .bind(&person_id)
            .bind(&calendar_event_id)
            .bind(&title)
            .bind(&held_at)
            .bind(&input.agenda)
            .bind(&input.notes)
            .bind(&now)
            .bind(&now)
            .execute(pool)
            .await?;
            id
        }
    };
    fetch_note(pool, &input.workspace_id, &id).await
}

/// Deletes a note. Its action items stay in Follow-ups without the link.
pub async fn meeting_note_delete(
    pool: &SqlitePool,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    let result = sqlx::query("DELETE FROM meeting_notes WHERE id = ? AND workspace_id = ?")
        .bind(&input.id)
        .bind(&input.workspace_id)
        .execute(pool)
        .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("meeting note", &input.id));
    }
    Ok(())
}

/// Action items of one note, open first.
pub async fn meeting_note_action_items(
    pool: &SqlitePool,
    input: WorkspaceResourceInput,
) -> Result<Vec<MeetingActionItem>, AppError> {
    fetch_note(pool, &input.workspace_id, &input.id).await?;
    let sql = format!(
        "SELECT f.id, f.workspace_id, f.task_instance_id, f.title, f.description, f.owner_type,
                f.assignee_person_id, f.due_at, f.status, f.priority, f.resolution_notes,
                f.resulting_task_instance_id, f.completed_at, f.created_at, f.updated_at,
                f.meeting_note_id, t.execution_status AS resulting_task_execution_status
         FROM follow_up_actions f
         LEFT JOIN task_instances t ON t.id = f.resulting_task_instance_id
         WHERE f.workspace_id = ? AND f.meeting_note_id = ?
         ORDER BY {ITEM_IS_OPEN} DESC,
                  CASE f.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END,
                  f.due_at, f.created_at"
    );
    Ok(
        sqlx::query_as::<_, MeetingActionItem>(sqlx::AssertSqlSafe(sql))
            .bind(&input.workspace_id)
            .bind(&input.id)
            .fetch_all(pool)
            .await?,
    )
}

/// Open action items from earlier 1:1s with a person (carried into the next one).
pub async fn one_on_one_open_items(
    pool: &SqlitePool,
    input: WorkspaceResourceInput,
) -> Result<Vec<FollowUpAction>, AppError> {
    ensure_person(pool, &input.workspace_id, &input.id).await?;
    Ok(sqlx::query_as::<_, FollowUpAction>(
        "SELECT f.id, f.workspace_id, f.task_instance_id, f.title, f.description, f.owner_type,
                f.assignee_person_id, f.due_at, f.status, f.priority, f.resolution_notes,
                f.resulting_task_instance_id, f.completed_at, f.created_at, f.updated_at,
                f.meeting_note_id
         FROM follow_up_actions f
         JOIN meeting_notes n ON n.id = f.meeting_note_id
         WHERE f.workspace_id = ? AND n.kind = 'one_on_one' AND n.person_id = ?
           AND f.status IN ('open', 'in_progress')
         ORDER BY f.due_at, f.created_at",
    )
    .bind(&input.workspace_id)
    .bind(&input.id)
    .fetch_all(pool)
    .await?)
}

/// Per-person 1:1 status for everyone in the workspace.
pub async fn one_on_one_overview(
    pool: &SqlitePool,
    input: WorkspaceIdInput,
) -> Result<Vec<OneOnOneStatus>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let rows: Vec<(String, Option<i64>, i64, Option<String>, i64)> = sqlx::query_as(
        "SELECT p.id,
                c.cadence_days,
                (SELECT COUNT(*) FROM meeting_notes n
                  WHERE n.person_id = p.id AND n.kind = 'one_on_one') AS one_on_one_count,
                (SELECT MAX(n.held_at) FROM meeting_notes n
                  WHERE n.person_id = p.id AND n.kind = 'one_on_one') AS last_held_at,
                (SELECT COUNT(*) FROM follow_up_actions f
                   JOIN meeting_notes n ON n.id = f.meeting_note_id
                  WHERE n.person_id = p.id AND n.kind = 'one_on_one'
                    AND f.status IN ('open', 'in_progress')) AS open_action_items
         FROM people p
         LEFT JOIN one_on_one_cadences c ON c.id = p.id
         WHERE p.workspace_id = ?
         ORDER BY p.display_name",
    )
    .bind(&input.workspace_id)
    .fetch_all(pool)
    .await?;
    let now = Utc::now();
    Ok(rows
        .into_iter()
        .map(
            |(person_id, cadence_days, one_on_one_count, last_held_at, open_action_items)| {
                let next_due = next_one_on_one_due(cadence_days, last_held_at.as_deref(), now);
                OneOnOneStatus {
                    person_id,
                    cadence_days,
                    one_on_one_count,
                    last_held_at,
                    next_due_at: next_due.map(|due| due.to_rfc3339()),
                    overdue: next_due.is_some_and(|due| due < now),
                    open_action_items,
                }
            },
        )
        .collect())
}

/// When the next 1:1 is due: last + cadence, or now if none was held yet.
pub fn next_one_on_one_due(
    cadence_days: Option<i64>,
    last_held_at: Option<&str>,
    now: DateTime<Utc>,
) -> Option<DateTime<Utc>> {
    let days = cadence_days?;
    match last_held_at.and_then(|raw| DateTime::parse_from_rfc3339(raw).ok()) {
        Some(last) => Some(last.with_timezone(&Utc) + Duration::days(days)),
        None => Some(now),
    }
}

pub async fn one_on_one_cadence_set(
    pool: &SqlitePool,
    input: OneOnOneCadenceInput,
) -> Result<(), AppError> {
    ensure_person(pool, &input.workspace_id, &input.person_id).await?;
    match input.cadence_days {
        Some(days) => {
            if !(1..=365).contains(&days) {
                return Err(AppError::InvalidInput(
                    "1:1 cadence must be between 1 and 365 days".to_owned(),
                ));
            }
            sqlx::query(
                "INSERT INTO one_on_one_cadences (id, workspace_id, cadence_days, updated_at)
                 VALUES (?, ?, ?, ?)
                 ON CONFLICT(id) DO UPDATE SET cadence_days = excluded.cadence_days,
                                               updated_at = excluded.updated_at",
            )
            .bind(&input.person_id)
            .bind(&input.workspace_id)
            .bind(days)
            .bind(Utc::now().to_rfc3339())
            .execute(pool)
            .await?;
        }
        None => {
            sqlx::query("DELETE FROM one_on_one_cadences WHERE id = ? AND workspace_id = ?")
                .bind(&input.person_id)
                .bind(&input.workspace_id)
                .execute(pool)
                .await?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn next_due_adds_the_cadence_to_the_last_one_on_one() {
        let now = DateTime::parse_from_rfc3339("2026-12-21T10:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        assert_eq!(
            next_one_on_one_due(None, Some("2026-12-01T10:00:00Z"), now),
            None
        );
        assert_eq!(next_one_on_one_due(Some(14), None, now), Some(now));
        assert_eq!(
            next_one_on_one_due(Some(14), Some("2026-12-01T10:00:00Z"), now)
                .unwrap()
                .to_rfc3339(),
            "2026-12-15T10:00:00+00:00"
        );
    }
}
