use super::notify_sync;
use crate::application::{backup, workspace};
use crate::domain::types::*;
use crate::error::AppError;
use crate::state::AppState;
use tauri::State;

#[tauri::command]
pub async fn backup_create(
    state: State<'_, AppState>,
    input: BackupCreateInput,
) -> Result<BackupRecord, AppError> {
    backup::backup_create(&state, input).await
}

#[tauri::command]
pub async fn backup_list(state: State<'_, AppState>) -> Result<Vec<BackupRecord>, AppError> {
    let pool = state.pool().await;
    backup::backup_list(&pool).await
}

#[tauri::command]
pub async fn backup_validate(
    state: State<'_, AppState>,
    input: BackupValidateInput,
) -> Result<BackupValidationReport, AppError> {
    backup::backup_validate(&state, input).await
}

#[tauri::command]
pub async fn backup_restore(
    state: State<'_, AppState>,
    input: BackupRestoreInput,
) -> Result<BackupRestoreReport, AppError> {
    let res = backup::backup_restore(&state, input).await?;
    notify_sync(&state);
    Ok(res)
}

#[tauri::command]
pub async fn global_search(
    state: State<'_, AppState>,
    input: WorkspaceSearchInput,
) -> Result<Vec<SearchResult>, AppError> {
    let pool = state.pool().await;
    workspace::global_search(&pool, input).await
}
