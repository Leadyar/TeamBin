use super::notify_sync;
use crate::application::analytics;
use crate::domain::types::*;
use crate::error::AppError;
use crate::state::AppState;
use tauri::State;

#[tauri::command]
pub async fn kpi_definition_list(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<KpiDefinition>, AppError> {
    let pool = state.pool().await;
    analytics::kpi_definition_list(&pool, input).await
}

#[tauri::command]
pub async fn kpi_definition_create(
    state: State<'_, AppState>,
    input: CreateKpiDefinitionInput,
) -> Result<KpiDefinition, AppError> {
    let pool = state.pool().await;
    let res = analytics::kpi_definition_create(&pool, input).await?;
    notify_sync(&state);
    Ok(res)
}

#[tauri::command]
pub async fn kpi_snapshot_generate(
    state: State<'_, AppState>,
    input: KpiPeriodInput,
) -> Result<KpiSnapshot, AppError> {
    let pool = state.pool().await;
    analytics::kpi_snapshot_generate(&pool, input).await
}

#[tauri::command]
pub async fn kpi_snapshot_list(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<KpiSnapshot>, AppError> {
    let pool = state.pool().await;
    analytics::kpi_snapshot_list(&pool, input).await
}

#[tauri::command]
pub async fn report_snapshot_generate(
    state: State<'_, AppState>,
    input: ReportGenerateInput,
) -> Result<ReportSnapshot, AppError> {
    let pool = state.pool().await;
    analytics::report_snapshot_generate(&pool, input).await
}

#[tauri::command]
pub async fn report_snapshot_list(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<ReportSnapshot>, AppError> {
    let pool = state.pool().await;
    analytics::report_snapshot_list(&pool, input).await
}

#[tauri::command]
pub async fn team_effectiveness_breakdown(
    state: State<'_, AppState>,
    input: TeamEffectivenessInput,
) -> Result<Vec<PersonEffectivenessSummary>, AppError> {
    let pool = state.pool().await;
    analytics::team_effectiveness_breakdown(&pool, input).await
}

#[tauri::command]
pub async fn personal_kpi_analysis(
    state: State<'_, AppState>,
    input: PersonalKpiAnalysisInput,
) -> Result<PersonalKpiAnalysis, AppError> {
    let pool = state.pool().await;
    analytics::personal_kpi_analysis(&pool, input).await
}

#[tauri::command]
pub async fn saved_report_save(
    state: State<'_, AppState>,
    input: SaveReportInput,
) -> Result<SavedReportHeader, AppError> {
    let pool = state.pool().await;
    analytics::saved_report_save(&pool, input).await
}

#[tauri::command]
pub async fn saved_report_list(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<SavedReportHeader>, AppError> {
    let pool = state.pool().await;
    analytics::saved_report_list(&pool, &state.reports_dir, &input.workspace_id).await
}

#[tauri::command]
pub async fn saved_report_get(
    state: State<'_, AppState>,
    input: SavedReportGetInput,
) -> Result<SavedReportDetail, AppError> {
    let pool = state.pool().await;
    analytics::saved_report_get(&pool, &input.id).await
}

#[tauri::command]
pub async fn saved_report_delete(
    state: State<'_, AppState>,
    input: SavedReportGetInput,
) -> Result<bool, AppError> {
    let pool = state.pool().await;
    analytics::saved_report_delete(&pool, &input.id).await
}

#[tauri::command]
pub async fn analytics_settings_get(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Option<AnalyticsSettings>, AppError> {
    let pool = state.pool().await;
    analytics::analytics_settings_get(&pool, input).await
}

#[tauri::command]
pub async fn analytics_settings_save(
    state: State<'_, AppState>,
    input: AnalyticsSettingsInput,
) -> Result<AnalyticsSettings, AppError> {
    let pool = state.pool().await;
    let saved = analytics::analytics_settings_save(&pool, input).await?;
    notify_sync(&state);
    Ok(saved)
}
