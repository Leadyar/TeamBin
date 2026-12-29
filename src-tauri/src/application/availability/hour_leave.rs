//! Leave for some hours of one day. It is a log with a total: a day with
//! hourly leave stays a working day in the overview and in the reports.

use chrono::{NaiveTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, SqlitePool};
use uuid::Uuid;

use super::{parse_date, PersonListInput, TIME_OFF_KINDS};
use crate::application::workspace::{ensure_person, ensure_workspace};
use crate::domain::normalize_optional;
use crate::domain::types::WorkspaceResourceInput;
use crate::error::AppError;

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct HourLeave {
    pub id: String,
    pub workspace_id: String,
    pub person_id: String,
    pub kind: String,
    pub date: String,
    /// `HH:MM` in the workspace timezone.
    pub start_time: String,
    pub end_time: String,
    pub note: String,
    pub created_at: String,
    pub updated_at: String,
}

impl HourLeave {
    pub fn minutes(&self) -> i64 {
        match (parse_time(&self.start_time), parse_time(&self.end_time)) {
            (Ok(start), Ok(end)) => (end - start).num_minutes().max(0),
            _ => 0,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HourLeaveSaveInput {
    pub workspace_id: String,
    #[serde(default)]
    pub id: Option<String>,
    pub person_id: String,
    pub kind: String,
    pub date: String,
    pub start_time: String,
    pub end_time: String,
    #[serde(default)]
    pub note: Option<String>,
}

fn parse_time(value: &str) -> Result<NaiveTime, AppError> {
    NaiveTime::parse_from_str(value.trim(), "%H:%M")
        .map_err(|_| AppError::invalid("errors.invalid.hourLeaveRange"))
}

pub async fn hour_leave_list(
    pool: &SqlitePool,
    input: PersonListInput,
) -> Result<Vec<HourLeave>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    Ok(sqlx::query_as::<_, HourLeave>(
        "SELECT * FROM person_hour_leave WHERE workspace_id = ? AND person_id = ?
         ORDER BY date DESC, start_time DESC",
    )
    .bind(&input.workspace_id)
    .bind(&input.person_id)
    .fetch_all(pool)
    .await?)
}

pub async fn hour_leave_save(
    pool: &SqlitePool,
    input: HourLeaveSaveInput,
) -> Result<HourLeave, AppError> {
    ensure_person(pool, &input.workspace_id, &input.person_id).await?;
    if !TIME_OFF_KINDS.contains(&input.kind.as_str()) {
        return Err(AppError::invalid("errors.invalid.timeOffKind"));
    }
    let date = parse_date(&input.date)?.to_string();
    let (start, end) = (parse_time(&input.start_time)?, parse_time(&input.end_time)?);
    if end <= start {
        return Err(AppError::invalid("errors.invalid.hourLeaveRange"));
    }
    // Zero-padded, so that times compare as text.
    let (start, end) = (
        start.format("%H:%M").to_string(),
        end.format("%H:%M").to_string(),
    );
    let is_new = input.id.is_none();
    let id = input.id.unwrap_or_else(|| Uuid::new_v4().to_string());
    let overlaps: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM person_hour_leave
         WHERE person_id = ? AND date = ? AND id <> ? AND start_time < ? AND end_time > ?)",
    )
    .bind(&input.person_id)
    .bind(&date)
    .bind(&id)
    .bind(&end)
    .bind(&start)
    .fetch_one(pool)
    .await?;
    if overlaps {
        return Err(AppError::invalid("errors.invalid.hourLeaveOverlap"));
    }
    let note = normalize_optional(input.note).unwrap_or_default();
    let now = Utc::now().to_rfc3339();
    if is_new {
        sqlx::query(
            "INSERT INTO person_hour_leave
                (id, workspace_id, person_id, kind, date, start_time, end_time, note, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&id)
        .bind(&input.workspace_id)
        .bind(&input.person_id)
        .bind(&input.kind)
        .bind(&date)
        .bind(&start)
        .bind(&end)
        .bind(&note)
        .bind(&now)
        .bind(&now)
        .execute(pool)
        .await?;
    } else {
        let updated = sqlx::query(
            "UPDATE person_hour_leave
             SET kind = ?, date = ?, start_time = ?, end_time = ?, note = ?, updated_at = ?
             WHERE id = ? AND workspace_id = ? AND person_id = ?",
        )
        .bind(&input.kind)
        .bind(&date)
        .bind(&start)
        .bind(&end)
        .bind(&note)
        .bind(&now)
        .bind(&id)
        .bind(&input.workspace_id)
        .bind(&input.person_id)
        .execute(pool)
        .await?;
        if updated.rows_affected() == 0 {
            return Err(AppError::not_found("hourly leave", &id));
        }
    }
    Ok(
        sqlx::query_as::<_, HourLeave>("SELECT * FROM person_hour_leave WHERE id = ?")
            .bind(&id)
            .fetch_one(pool)
            .await?,
    )
}

pub async fn hour_leave_delete(
    pool: &SqlitePool,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    let deleted = sqlx::query("DELETE FROM person_hour_leave WHERE id = ? AND workspace_id = ?")
        .bind(&input.id)
        .bind(&input.workspace_id)
        .execute(pool)
        .await?;
    if deleted.rows_affected() == 0 {
        return Err(AppError::not_found("hourly leave", &input.id));
    }
    Ok(())
}
