//! Finalized report snapshots (the weekly report).
//!
//! A snapshot is immutable: the report is computed once, stored as JSON with
//! its schema version, locale, and team, and read back as-is.

use chrono::Utc;
use sqlx::SqlitePool;
use uuid::Uuid;

use super::dataset::{AnalyticsDataset, AnalyticsScope};
use super::kpi::calculate_kpi;
use super::personal::Report;
use super::weekly::{
    build_weekly_report, load_period_reviews, WeeklyOptions, WEEKLY_SCHEMA_VERSION,
};
use crate::application::workspace::ensure_workspace;
use crate::domain::types::{KpiDefinition, ReportGenerateInput, ReportSnapshot, WorkspaceIdInput};
use crate::domain::{required, validate_importance, validate_period};
use crate::error::AppError;

fn report_locale(locale: Option<String>) -> String {
    match locale.as_deref().map(str::trim) {
        Some("fa") => "fa".to_owned(),
        _ => "en".to_owned(),
    }
}

async fn team_name(
    pool: &SqlitePool,
    workspace_id: &str,
    team_id: Option<&str>,
) -> Result<Option<String>, AppError> {
    let Some(team_id) = team_id else {
        return Ok(None);
    };
    sqlx::query_scalar::<_, String>("SELECT name FROM teams WHERE id = ? AND workspace_id = ?")
        .bind(team_id)
        .bind(workspace_id)
        .fetch_optional(pool)
        .await?
        .map(Some)
        .ok_or_else(|| AppError::not_found("team", team_id))
}

pub async fn report_snapshot_generate(
    pool: &SqlitePool,
    input: ReportGenerateInput,
) -> Result<ReportSnapshot, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let name = required(input.name, "report name")?;
    validate_period(&input.period_start, &input.period_end)?;
    let min_importance = validate_importance(input.min_importance)?;
    let include_non_observable = input.include_non_observable.unwrap_or(true);
    let locale = report_locale(input.locale);
    let team_id = input.team_id.filter(|id| !id.trim().is_empty());
    let team_name = team_name(pool, &input.workspace_id, team_id.as_deref()).await?;
    let start = crate::domain::parse_due_at(&input.period_start)?;
    let end = crate::domain::parse_due_at(&input.period_end)?;

    let definitions = sqlx::query_as::<_, KpiDefinition>(
        "SELECT id, workspace_id, key, name, description, metric_type, active, created_at, updated_at
         FROM kpi_definitions WHERE workspace_id = ? AND active = 1 ORDER BY name",
    )
    .bind(&input.workspace_id)
    .fetch_all(pool)
    .await?;
    let mut kpis = Vec::new();
    let mut watermark = input.period_end.clone();
    for definition in definitions {
        let (value, calculation, definition_watermark) =
            calculate_kpi(pool, &definition, &input.period_start, &input.period_end).await?;
        watermark = watermark.max(definition_watermark);
        kpis.push(serde_json::json!({
            "key": definition.key,
            "name": definition.name,
            "description": definition.description,
            "value": value,
            "calculation": calculation
        }));
    }

    let data = AnalyticsDataset::load(
        pool,
        AnalyticsScope {
            workspace_id: input.workspace_id.clone(),
            period_start: start,
            period_end: end,
            team_id: team_id.clone(),
            person_ids: None,
        },
    )
    .await?;
    let stored = super::settings::load(pool, &input.workspace_id).await?;
    let report = Report {
        schedule: super::settings::resolve_schedule(
            data.timezone.clone(),
            super::settings::ScheduleOverrides {
                working_days: input.working_days,
                start_hour: input.working_start_hour.as_deref(),
                end_hour: input.working_end_hour.as_deref(),
                enabled: input.working_hours_enabled,
            },
            stored.as_ref(),
        )
        .with_availability(&data.availability),
        data: &data,
        thresholds: super::settings::resolve_thresholds(None, stored.as_ref()),
        start,
        end,
        as_of: end.min(Utc::now()),
    };
    let facts = report.all_facts();
    let people = report.people_summaries(&facts);
    let reviews = load_period_reviews(pool, &data).await?;
    let team_names: std::collections::HashMap<String, String> =
        sqlx::query_as::<_, (String, String)>("SELECT id, name FROM teams WHERE workspace_id = ?")
            .bind(&input.workspace_id)
            .fetch_all(pool)
            .await?
            .into_iter()
            .collect();
    let weekly = build_weekly_report(
        &report,
        &facts,
        &people,
        reviews,
        WeeklyOptions {
            name: name.clone(),
            locale: locale.clone(),
            team_name,
            team_names,
            min_importance,
            include_non_observable,
            kpis,
        },
    );
    let snapshot_json = serde_json::to_string(&weekly)
        .map_err(|error| AppError::InvalidInput(format!("report serialization failed: {error}")))?;

    let id = Uuid::new_v4().to_string();
    let finalized_at = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO report_snapshots
         (id, workspace_id, name, period_start, period_end, snapshot_json, input_watermark,
          finalized_at, report_kind, schema_version, locale, team_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'weekly', ?, ?, ?)",
    )
    .bind(&id)
    .bind(&input.workspace_id)
    .bind(&name)
    .bind(&input.period_start)
    .bind(&input.period_end)
    .bind(&snapshot_json)
    .bind(&watermark)
    .bind(&finalized_at)
    .bind(WEEKLY_SCHEMA_VERSION)
    .bind(&locale)
    .bind(&team_id)
    .execute(pool)
    .await?;
    sqlx::query_as::<_, ReportSnapshot>(
        "SELECT id, workspace_id, name, period_start, period_end, snapshot_json, input_watermark,
                finalized_at, report_kind, schema_version, locale, team_id
         FROM report_snapshots WHERE id = ?",
    )
    .bind(&id)
    .fetch_one(pool)
    .await
    .map_err(AppError::from)
}

pub async fn report_snapshot_list(
    pool: &SqlitePool,
    input: WorkspaceIdInput,
) -> Result<Vec<ReportSnapshot>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    Ok(sqlx::query_as::<_, ReportSnapshot>(
        "SELECT id, workspace_id, name, period_start, period_end, snapshot_json, input_watermark,
                finalized_at, report_kind, schema_version, locale, team_id
         FROM report_snapshots
         WHERE workspace_id = ? AND report_kind = 'weekly'
         ORDER BY finalized_at DESC LIMIT 100",
    )
    .bind(&input.workspace_id)
    .fetch_all(pool)
    .await?)
}
