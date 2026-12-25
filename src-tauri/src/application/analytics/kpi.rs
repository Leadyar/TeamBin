//! Explainable KPI definitions and immutable KPI snapshots.

use chrono::Utc;
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::application::workspace::ensure_workspace;

use crate::domain::types::{
    CreateKpiDefinitionInput, KpiDefinition, KpiPeriodInput, KpiSnapshot, WorkspaceIdInput,
};
use crate::domain::{required, validate_metric_type, validate_period};
use crate::error::AppError;

pub async fn calculate_kpi(
    pool: &SqlitePool,
    definition: &KpiDefinition,
    period_start: &str,
    period_end: &str,
) -> Result<(serde_json::Value, serde_json::Value, String), AppError> {
    validate_period(period_start, period_end)?;
    let (numerator, denominator) = match definition.metric_type.as_str() {
        "completed_task_count" => (
            sqlx::query_scalar::<_, i64>(
                "SELECT COUNT(*) FROM task_instances
                 WHERE workspace_id = ?
                   AND ((completed_at IS NOT NULL AND completed_at >= ? AND completed_at < ?)
                        OR (completed_at IS NULL AND due_at >= ? AND due_at < ?))
                   AND execution_status = 'completed'",
            )
            .bind(&definition.workspace_id)
            .bind(period_start)
            .bind(period_end)
            .bind(period_start)
            .bind(period_end)
            .fetch_one(pool)
            .await?,
            1,
        ),
        "verified_task_count" => (
            sqlx::query_scalar::<_, i64>(
                "SELECT COUNT(*) FROM task_instances WHERE workspace_id = ? AND due_at >= ? AND due_at < ? AND verification_status = 'approved'",
            )
            .bind(&definition.workspace_id)
            .bind(period_start)
            .bind(period_end)
            .fetch_one(pool)
            .await?,
            1,
        ),
        "observation_count" => (
            sqlx::query_scalar::<_, i64>(
                "SELECT COUNT(*) FROM observations WHERE workspace_id = ? AND created_at >= ? AND created_at < ?",
            )
            .bind(&definition.workspace_id)
            .bind(period_start)
            .bind(period_end)
            .fetch_one(pool)
            .await?,
            1,
        ),
        "completion_rate" => {
            let total = sqlx::query_scalar::<_, i64>(
                "SELECT COUNT(*) FROM task_instances
                 WHERE workspace_id = ?
                   AND ((completed_at IS NOT NULL AND completed_at >= ? AND completed_at < ?)
                        OR (due_at >= ? AND due_at < ?))",
            )
            .bind(&definition.workspace_id)
            .bind(period_start)
            .bind(period_end)
            .bind(period_start)
            .bind(period_end)
            .fetch_one(pool)
            .await?;
            let completed = sqlx::query_scalar::<_, i64>(
                "SELECT COUNT(*) FROM task_instances
                 WHERE workspace_id = ?
                   AND ((completed_at IS NOT NULL AND completed_at >= ? AND completed_at < ?)
                        OR (completed_at IS NULL AND due_at >= ? AND due_at < ?))
                   AND execution_status = 'completed'",
            )
            .bind(&definition.workspace_id)
            .bind(period_start)
            .bind(period_end)
            .bind(period_start)
            .bind(period_end)
            .fetch_one(pool)
            .await?;
            (completed, total.max(1))
        }
        _ => return Err(AppError::invalid("errors.invalid.kpiMetricType")),
    };
    let value = if definition.metric_type == "completion_rate" {
        serde_json::json!({ "value": numerator as f64 / denominator as f64, "unit": "ratio" })
    } else {
        serde_json::json!({ "value": numerator, "unit": "count" })
    };
    let calculation = serde_json::json!({
        "metricType": definition.metric_type,
        "numerator": numerator,
        "denominator": denominator,
        "periodStart": period_start,
        "periodEnd": period_end,
        "source": "TeamBin-owned SQLite records"
    });
    let watermark = sqlx::query_scalar::<_, Option<String>>(
        "SELECT MAX(value) FROM (
            SELECT MAX(updated_at) AS value FROM task_instances WHERE workspace_id = ?
            UNION ALL
            SELECT MAX(updated_at) FROM observations WHERE workspace_id = ?
            UNION ALL
            SELECT MAX(created_at) FROM reviews WHERE workspace_id = ?
         )",
    )
    .bind(&definition.workspace_id)
    .bind(&definition.workspace_id)
    .bind(&definition.workspace_id)
    .fetch_one(pool)
    .await?
    .unwrap_or_else(|| period_end.to_owned());
    Ok((value, calculation, watermark))
}

pub async fn kpi_definition_list(
    pool: &SqlitePool,
    input: WorkspaceIdInput,
) -> Result<Vec<KpiDefinition>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    Ok(sqlx::query_as::<_, KpiDefinition>(
        "SELECT id, workspace_id, key, name, description, metric_type, active, created_at, updated_at
         FROM kpi_definitions WHERE workspace_id = ? ORDER BY name",
    )
    .bind(&input.workspace_id)
    .fetch_all(pool)
    .await?)
}

pub async fn kpi_definition_create(
    pool: &SqlitePool,
    input: CreateKpiDefinitionInput,
) -> Result<KpiDefinition, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let key = required(input.key, "KPI key")?;
    let name = required(input.name, "KPI name")?;
    let description = required(input.description, "KPI description")?;
    validate_metric_type(&input.metric_type)?;
    let id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO kpi_definitions (id, workspace_id, key, name, description, metric_type, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&input.workspace_id)
    .bind(&key)
    .bind(&name)
    .bind(&description)
    .bind(&input.metric_type)
    .bind(&now)
    .bind(&now)
    .execute(pool)
    .await?;
    Ok(KpiDefinition {
        id,
        workspace_id: input.workspace_id,
        key,
        name,
        description,
        metric_type: input.metric_type,
        active: 1,
        created_at: now.clone(),
        updated_at: now,
    })
}

pub async fn kpi_snapshot_generate(
    pool: &SqlitePool,
    input: KpiPeriodInput,
) -> Result<KpiSnapshot, AppError> {
    let definition = sqlx::query_as::<_, KpiDefinition>(
        "SELECT id, workspace_id, key, name, description, metric_type, active, created_at, updated_at
         FROM kpi_definitions WHERE id = ? AND workspace_id = ? AND active = 1",
    )
    .bind(&input.kpi_definition_id)
    .bind(&input.workspace_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("KPI definition", &input.kpi_definition_id))?;
    let (value, calculation, watermark) =
        calculate_kpi(pool, &definition, &input.period_start, &input.period_end).await?;
    let id = Uuid::new_v4().to_string();
    let created_at = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO kpi_snapshots
         (id, workspace_id, kpi_definition_id, period_start, period_end, value_json, calculation_json, input_watermark, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&input.workspace_id)
    .bind(&definition.id)
    .bind(&input.period_start)
    .bind(&input.period_end)
    .bind(value.to_string())
    .bind(calculation.to_string())
    .bind(&watermark)
    .bind(&created_at)
    .execute(pool)
    .await?;
    sqlx::query_as::<_, KpiSnapshot>(
        "SELECT id, workspace_id, kpi_definition_id, period_start, period_end, value_json, calculation_json, input_watermark, created_at
         FROM kpi_snapshots WHERE id = ?",
    )
    .bind(&id)
    .fetch_one(pool)
    .await
    .map_err(AppError::from)
}

pub async fn kpi_snapshot_list(
    pool: &SqlitePool,
    input: WorkspaceIdInput,
) -> Result<Vec<KpiSnapshot>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    Ok(sqlx::query_as::<_, KpiSnapshot>(
        "SELECT id, workspace_id, kpi_definition_id, period_start, period_end, value_json, calculation_json, input_watermark, created_at
         FROM kpi_snapshots WHERE workspace_id = ? ORDER BY period_start DESC, created_at DESC LIMIT 500",
    )
    .bind(&input.workspace_id)
    .fetch_all(pool)
    .await?)
}
