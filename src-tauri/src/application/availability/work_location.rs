//! On site or remote: a person's usual week, and dates that differ from it.

use chrono::{NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, SqlitePool};
use uuid::Uuid;

use super::{parse_date, PersonListInput, MAX_RANGE_DAYS};
use crate::application::workspace::{ensure_person, ensure_workspace};
use crate::domain::normalize_optional;
use crate::domain::types::WorkspaceResourceInput;
use crate::domain::work_calendar::weekday;
use crate::error::AppError;

const ON_SITE: &str = "on_site";
const REMOTE: &str = "remote";

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct WorkLocation {
    pub id: String,
    pub workspace_id: String,
    pub person_id: String,
    /// `on_site` or `remote`.
    pub location: String,
    pub start_date: String,
    pub end_date: String,
    pub note: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkLocationSaveInput {
    pub workspace_id: String,
    #[serde(default)]
    pub id: Option<String>,
    pub person_id: String,
    pub location: String,
    pub start_date: String,
    pub end_date: String,
    #[serde(default)]
    pub note: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocationPlanInput {
    pub workspace_id: String,
    pub person_id: String,
    /// Weekdays worked remotely (Sunday = 0), the others on site. `None`: not
    /// recorded.
    #[serde(default)]
    pub remote_days: Option<Vec<u32>>,
}

/// Where the person works on `date`. The entry changed last wins over the
/// others and over the usual week.
pub fn location_on(
    date: NaiveDate,
    remote_days: Option<&[u32]>,
    entries: &[&WorkLocation],
) -> Option<&'static str> {
    let key = date.to_string();
    let remote = match entries
        .iter()
        .filter(|entry| entry.start_date <= key && key <= entry.end_date)
        .max_by(|a, b| (&a.updated_at, &a.id).cmp(&(&b.updated_at, &b.id)))
    {
        Some(entry) => entry.location == REMOTE,
        None => remote_days?.contains(&weekday(date)),
    };
    Some(if remote { REMOTE } else { ON_SITE })
}

pub async fn work_location_list(
    pool: &SqlitePool,
    input: PersonListInput,
) -> Result<Vec<WorkLocation>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    Ok(sqlx::query_as::<_, WorkLocation>(
        "SELECT * FROM person_work_locations WHERE workspace_id = ? AND person_id = ?
         ORDER BY start_date DESC, created_at DESC",
    )
    .bind(&input.workspace_id)
    .bind(&input.person_id)
    .fetch_all(pool)
    .await?)
}

pub async fn work_location_save(
    pool: &SqlitePool,
    input: WorkLocationSaveInput,
) -> Result<WorkLocation, AppError> {
    ensure_person(pool, &input.workspace_id, &input.person_id).await?;
    if ![ON_SITE, REMOTE].contains(&input.location.as_str()) {
        return Err(AppError::invalid("errors.invalid.workLocation"));
    }
    let start = parse_date(&input.start_date)?;
    let end = parse_date(&input.end_date)?;
    if end < start || (end - start).num_days() >= MAX_RANGE_DAYS {
        return Err(AppError::invalid("errors.invalid.timeOffRange"));
    }
    let note = normalize_optional(input.note).unwrap_or_default();
    let now = Utc::now().to_rfc3339();
    let id = match input.id {
        Some(id) => {
            let updated = sqlx::query(
                "UPDATE person_work_locations
                 SET location = ?, start_date = ?, end_date = ?, note = ?, updated_at = ?
                 WHERE id = ? AND workspace_id = ? AND person_id = ?",
            )
            .bind(&input.location)
            .bind(start.to_string())
            .bind(end.to_string())
            .bind(&note)
            .bind(&now)
            .bind(&id)
            .bind(&input.workspace_id)
            .bind(&input.person_id)
            .execute(pool)
            .await?;
            if updated.rows_affected() == 0 {
                return Err(AppError::not_found("work location", &id));
            }
            id
        }
        None => {
            let id = Uuid::new_v4().to_string();
            sqlx::query(
                "INSERT INTO person_work_locations
                    (id, workspace_id, person_id, location, start_date, end_date, note, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&id)
            .bind(&input.workspace_id)
            .bind(&input.person_id)
            .bind(&input.location)
            .bind(start.to_string())
            .bind(end.to_string())
            .bind(&note)
            .bind(&now)
            .bind(&now)
            .execute(pool)
            .await?;
            id
        }
    };
    Ok(
        sqlx::query_as::<_, WorkLocation>("SELECT * FROM person_work_locations WHERE id = ?")
            .bind(&id)
            .fetch_one(pool)
            .await?,
    )
}

pub async fn work_location_delete(
    pool: &SqlitePool,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    let deleted =
        sqlx::query("DELETE FROM person_work_locations WHERE id = ? AND workspace_id = ?")
            .bind(&input.id)
            .bind(&input.workspace_id)
            .execute(pool)
            .await?;
    if deleted.rows_affected() == 0 {
        return Err(AppError::not_found("work location", &input.id));
    }
    Ok(())
}

pub async fn location_plan_set(
    pool: &SqlitePool,
    input: LocationPlanInput,
) -> Result<(), AppError> {
    ensure_person(pool, &input.workspace_id, &input.person_id).await?;
    let Some(mut days) = input.remote_days else {
        sqlx::query("DELETE FROM person_location_plans WHERE id = ? AND workspace_id = ?")
            .bind(&input.person_id)
            .bind(&input.workspace_id)
            .execute(pool)
            .await?;
        return Ok(());
    };
    days.sort_unstable();
    days.dedup();
    if days.iter().any(|day| *day > 6) {
        return Err(AppError::invalid("errors.invalid.workLocation"));
    }
    sqlx::query(
        "INSERT INTO person_location_plans (id, workspace_id, remote_days, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET remote_days = excluded.remote_days,
                                       updated_at = excluded.updated_at",
    )
    .bind(&input.person_id)
    .bind(&input.workspace_id)
    .bind(serde_json::to_string(&days).unwrap_or_else(|_| "[]".to_owned()))
    .bind(Utc::now().to_rfc3339())
    .execute(pool)
    .await?;
    Ok(())
}
