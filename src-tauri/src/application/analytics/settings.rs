//! Per-workspace analytics settings: the working schedule and the personal
//! report thresholds, one synced `analytics_settings` row per workspace.
//!
//! Reports resolve each value in the same order: what the request sends, else
//! the stored settings, else the built-in defaults.

use chrono::Utc;
use sqlx::{FromRow, SqlitePool};

use super::dataset::AnalyticsDataset;
use super::metrics::WorkingSchedule;
use crate::domain::types::{
    AnalyticsSettings, AnalyticsSettingsInput, PersonalReportThresholds, WorkspaceIdInput,
};
use crate::error::AppError;

#[derive(FromRow)]
struct SettingsRow {
    workspace_id: String,
    working_hours_enabled: i64,
    working_start_hour: String,
    working_end_hour: String,
    working_days: String,
    personal_thresholds_json: Option<String>,
    updated_at: String,
}

impl SettingsRow {
    /// Stored JSON that no longer parses falls back to the defaults rather than
    /// failing every report; a synced row from a newer build may carry fields
    /// this build ignores.
    fn into_settings(self) -> AnalyticsSettings {
        AnalyticsSettings {
            workspace_id: self.workspace_id,
            working_hours_enabled: self.working_hours_enabled != 0,
            working_start_hour: self.working_start_hour,
            working_end_hour: self.working_end_hour,
            working_days: serde_json::from_str(&self.working_days)
                .unwrap_or_else(|_| vec![6, 0, 1, 2, 3]),
            personal_thresholds: self
                .personal_thresholds_json
                .and_then(|json| serde_json::from_str(&json).ok()),
            updated_at: self.updated_at,
        }
    }
}

pub(super) async fn load(
    pool: &SqlitePool,
    workspace_id: &str,
) -> Result<Option<AnalyticsSettings>, AppError> {
    let row = sqlx::query_as::<_, SettingsRow>(
        "SELECT workspace_id, working_hours_enabled, working_start_hour, working_end_hour,
                working_days, personal_thresholds_json, updated_at
         FROM analytics_settings WHERE workspace_id = ?",
    )
    .bind(workspace_id)
    .fetch_optional(pool)
    .await?;
    Ok(row.map(SettingsRow::into_settings))
}

pub async fn analytics_settings_get(
    pool: &SqlitePool,
    input: WorkspaceIdInput,
) -> Result<Option<AnalyticsSettings>, AppError> {
    load(pool, &input.workspace_id).await
}

/// Minutes since midnight for a strict "HH:mm" (00:00–23:59).
fn parse_clock(value: &str) -> Option<u32> {
    let (hours, minutes) = value.split_once(':')?;
    if hours.len() != 2 || minutes.len() != 2 {
        return None;
    }
    let hours: u32 = hours.parse().ok()?;
    let minutes: u32 = minutes.parse().ok()?;
    (hours < 24 && minutes < 60).then_some(hours * 60 + minutes)
}

fn validate_thresholds(t: &PersonalReportThresholds) -> bool {
    let ratio = |value: f64| (0.0..=1.0).contains(&value);
    let days = |value: f64| value > 0.0 && value <= 60.0;
    days(t.stalled_working_days)
        && days(t.waiting_working_days)
        && days(t.development_working_days)
        && days(t.testing_working_days)
        && days(t.waiting_deploy_working_days)
        && (1..=50).contains(&t.repeat_postponement_count)
        && (1..=50).contains(&t.wip_limit)
        && ratio(t.on_time_target)
        && ratio(t.first_pass_target)
        && ratio(t.postponement_rate_limit)
        && ratio(t.evidence_coverage_target)
        && ratio(t.time_tracking_target)
        && (1..=100).contains(&t.min_sample)
}

pub async fn analytics_settings_save(
    pool: &SqlitePool,
    input: AnalyticsSettingsInput,
) -> Result<AnalyticsSettings, AppError> {
    let start = parse_clock(&input.working_start_hour);
    let end = parse_clock(&input.working_end_hour);
    if !matches!((start, end), (Some(start), Some(end)) if start < end) {
        return Err(AppError::invalid("errors.invalid.workingHours"));
    }
    let mut days = input.working_days.clone();
    days.sort_unstable();
    days.dedup();
    if days.iter().any(|day| *day > 6) || (input.working_hours_enabled && days.is_empty()) {
        return Err(AppError::invalid("errors.invalid.workingDays"));
    }
    if input
        .personal_thresholds
        .as_ref()
        .is_some_and(|t| !validate_thresholds(t))
    {
        return Err(AppError::invalid("errors.invalid.reportThresholds"));
    }
    let exists: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM workspaces WHERE id = ?")
        .bind(&input.workspace_id)
        .fetch_one(pool)
        .await?;
    if exists == 0 {
        return Err(AppError::not_found("workspace", &input.workspace_id));
    }

    // Keep the order the user chose (e.g. Saturday first) minus duplicates.
    let mut ordered: Vec<u32> = Vec::new();
    for day in input.working_days {
        if !ordered.contains(&day) {
            ordered.push(day);
        }
    }
    let working_days =
        serde_json::to_string(&ordered).map_err(|e| AppError::InvalidInput(e.to_string()))?;
    let thresholds = input
        .personal_thresholds
        .as_ref()
        .map(serde_json::to_string)
        .transpose()
        .map_err(|e| AppError::InvalidInput(e.to_string()))?;
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO analytics_settings
            (id, workspace_id, working_hours_enabled, working_start_hour, working_end_hour,
             working_days, personal_thresholds_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
            working_hours_enabled = excluded.working_hours_enabled,
            working_start_hour = excluded.working_start_hour,
            working_end_hour = excluded.working_end_hour,
            working_days = excluded.working_days,
            personal_thresholds_json = excluded.personal_thresholds_json,
            updated_at = excluded.updated_at",
    )
    .bind(&input.workspace_id)
    .bind(&input.workspace_id)
    .bind(i64::from(input.working_hours_enabled))
    .bind(&input.working_start_hour)
    .bind(&input.working_end_hour)
    .bind(&working_days)
    .bind(&thresholds)
    .bind(&now)
    .execute(pool)
    .await?;
    load(pool, &input.workspace_id)
        .await?
        .ok_or_else(|| AppError::not_found("workspace", &input.workspace_id))
}

/// Schedule overrides a report request may carry.
pub(super) struct ScheduleOverrides<'a> {
    pub working_days: Option<Vec<u32>>,
    pub start_hour: Option<&'a str>,
    pub end_hour: Option<&'a str>,
    pub enabled: Option<bool>,
}

/// The request's values, else the stored settings, else the defaults.
pub(super) fn resolve_schedule(
    timezone: String,
    overrides: ScheduleOverrides<'_>,
    stored: Option<&AnalyticsSettings>,
) -> WorkingSchedule {
    WorkingSchedule::new(
        timezone,
        overrides
            .working_days
            .or_else(|| stored.map(|s| s.working_days.clone())),
        overrides
            .start_hour
            .or_else(|| stored.map(|s| s.working_start_hour.as_str())),
        overrides
            .end_hour
            .or_else(|| stored.map(|s| s.working_end_hour.as_str())),
        overrides
            .enabled
            .or_else(|| stored.map(|s| s.working_hours_enabled)),
    )
}

/// The working schedule of the dataset's workspace, as its reports use it.
pub async fn workspace_schedule(
    pool: &SqlitePool,
    data: &AnalyticsDataset,
) -> Result<WorkingSchedule, AppError> {
    let stored = load(pool, &data.scope.workspace_id).await?;
    let overrides = ScheduleOverrides {
        working_days: None,
        start_hour: None,
        end_hour: None,
        enabled: None,
    };
    Ok(
        resolve_schedule(data.timezone.clone(), overrides, stored.as_ref())
            .with_availability(&data.availability),
    )
}

/// The request's thresholds, else the stored ones, else the defaults.
pub(super) fn resolve_thresholds(
    requested: Option<PersonalReportThresholds>,
    stored: Option<&AnalyticsSettings>,
) -> PersonalReportThresholds {
    requested
        .or_else(|| stored.and_then(|s| s.personal_thresholds.clone()))
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::parse_clock;

    #[test]
    fn clock_parsing_is_strict() {
        assert_eq!(parse_clock("09:00"), Some(540));
        assert_eq!(parse_clock("23:59"), Some(1439));
        assert_eq!(parse_clock("9:00"), None);
        assert_eq!(parse_clock("24:00"), None);
        assert_eq!(parse_clock("12:60"), None);
        assert_eq!(parse_clock("noon"), None);
    }
}
