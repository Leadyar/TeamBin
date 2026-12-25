use super::{notify_changed, notify_sync};
use crate::application::workspace;
use crate::domain::types::*;
use crate::error::AppError;
use crate::state::AppState;
use tauri::{AppHandle, State};

#[tauri::command]
pub async fn workspace_list(state: State<'_, AppState>) -> Result<Vec<Workspace>, AppError> {
    let pool = state.pool().await;
    workspace::workspace_list(&pool).await
}

#[tauri::command]
pub async fn workspace_get(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Workspace, AppError> {
    let pool = state.pool().await;
    workspace::workspace_get(&pool, &input.workspace_id).await
}

#[tauri::command]
pub async fn workspace_create(
    state: State<'_, AppState>,
    input: CreateWorkspaceInput,
) -> Result<Workspace, AppError> {
    let pool = state.pool().await;
    let res = workspace::workspace_create(&pool, input).await?;
    notify_sync(&state);
    Ok(res)
}

#[tauri::command]
pub async fn workspace_update(
    state: State<'_, AppState>,
    input: UpdateWorkspaceInput,
) -> Result<Workspace, AppError> {
    let pool = state.pool().await;
    let res = workspace::workspace_update(&pool, input).await?;
    notify_sync(&state);
    Ok(res)
}

#[tauri::command]
pub async fn workspace_delete(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    workspace::workspace_delete(
        &pool,
        Some(state.credential_store.as_ref()),
        Some(&state.attachments_dir),
        &input.workspace_id,
    )
    .await?;
    notify_sync(&state);
    Ok(())
}

#[tauri::command]
pub async fn team_list(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<Team>, AppError> {
    let pool = state.pool().await;
    workspace::team_list(&pool, input).await
}

#[tauri::command]
pub async fn team_create(
    state: State<'_, AppState>,
    input: CreateTeamInput,
) -> Result<Team, AppError> {
    let pool = state.pool().await;
    let res = workspace::team_create(&pool, input).await?;
    notify_sync(&state);
    Ok(res)
}

#[tauri::command]
pub async fn team_update(
    state: State<'_, AppState>,
    input: UpdateTeamInput,
) -> Result<Team, AppError> {
    let pool = state.pool().await;
    let res = workspace::team_update(&pool, input).await?;
    notify_sync(&state);
    Ok(res)
}

#[tauri::command]
pub async fn team_delete(
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    workspace::team_delete(&pool, input).await?;
    notify_sync(&state);
    Ok(())
}

#[tauri::command]
pub async fn person_list(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<Person>, AppError> {
    let pool = state.pool().await;
    workspace::person_list(&pool, input).await
}

#[tauri::command]
pub async fn person_create(
    state: State<'_, AppState>,
    input: CreatePersonInput,
) -> Result<Person, AppError> {
    let pool = state.pool().await;
    let res = workspace::person_create(&pool, input).await?;
    notify_sync(&state);
    Ok(res)
}

#[tauri::command]
pub async fn person_update(
    state: State<'_, AppState>,
    input: UpdatePersonInput,
) -> Result<Person, AppError> {
    let pool = state.pool().await;
    let res = workspace::person_update(&pool, input).await?;
    notify_sync(&state);
    Ok(res)
}

#[tauri::command]
pub async fn person_delete(
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    workspace::person_delete(&pool, input).await?;
    notify_sync(&state);
    Ok(())
}

#[tauri::command]
pub async fn workspace_seed_sample(
    app: AppHandle,
    state: State<'_, AppState>,
    input: SeedSampleWorkspaceInput,
) -> Result<Workspace, AppError> {
    let pool = state.pool().await;
    let ws = workspace::seed_sample_workspace(&pool, input).await?;
    notify_changed(&app, &state, &ws.id);
    Ok(ws)
}
