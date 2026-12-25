use super::notify_changed;
use crate::application::competencies::{
    self, Competency, CompetencyReorderInput, CompetencySaveInput, CompetencyScore,
    CompetencyScoreSaveInput, OneOnOneScores,
};
use crate::domain::types::{WorkspaceIdInput, WorkspaceResourceInput};
use crate::error::AppError;
use crate::state::AppState;
use tauri::{AppHandle, State};

#[tauri::command]
pub async fn competency_list(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<Competency>, AppError> {
    let pool = state.pool().await;
    competencies::competency_list(&pool, input).await
}

#[tauri::command]
pub async fn competency_save(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CompetencySaveInput,
) -> Result<Competency, AppError> {
    let pool = state.pool().await;
    let saved = competencies::competency_save(&pool, input).await?;
    notify_changed(&app, &state, &saved.workspace_id);
    Ok(saved)
}

#[tauri::command]
pub async fn competency_reorder(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CompetencyReorderInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    competencies::competency_reorder(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(())
}

#[tauri::command]
pub async fn competency_archive(
    app: AppHandle,
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    competencies::competency_archive(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(())
}

#[tauri::command]
pub async fn competency_reset_defaults(
    app: AppHandle,
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<Competency>, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let list = competencies::competency_reset_defaults(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(list)
}

#[tauri::command]
pub async fn one_on_one_scores_get(
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<OneOnOneScores, AppError> {
    let pool = state.pool().await;
    competencies::one_on_one_scores_get(&pool, input).await
}

#[tauri::command]
pub async fn one_on_one_score_save(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CompetencyScoreSaveInput,
) -> Result<Option<CompetencyScore>, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let saved = competencies::one_on_one_score_save(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(saved)
}
