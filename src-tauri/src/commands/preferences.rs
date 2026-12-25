use super::notify_changed;
use crate::application::preferences::{self, MyTeamInput, WorkspacePreferences};
use crate::domain::types::WorkspaceIdInput;
use crate::error::AppError;
use crate::state::AppState;
use tauri::{AppHandle, State};

#[tauri::command]
pub async fn workspace_preferences_get(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<WorkspacePreferences, AppError> {
    let pool = state.pool().await;
    preferences::workspace_preferences_get(&pool, input).await
}

#[tauri::command]
pub async fn workspace_my_team_set(
    app: AppHandle,
    state: State<'_, AppState>,
    input: MyTeamInput,
) -> Result<WorkspacePreferences, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let saved = preferences::workspace_my_team_set(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(saved)
}
