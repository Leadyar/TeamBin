use super::notify_changed;
use crate::application::availability::{
    self, AvailabilityOverview, AvailabilityOverviewInput, Holiday, HolidaySaveInput,
    PersonScheduleInput, TimeOff, TimeOffListInput, TimeOffSaveInput,
};
use crate::domain::types::{WorkspaceIdInput, WorkspaceResourceInput};
use crate::error::AppError;
use crate::state::AppState;
use tauri::{AppHandle, State};

#[tauri::command]
pub async fn time_off_list(
    state: State<'_, AppState>,
    input: TimeOffListInput,
) -> Result<Vec<TimeOff>, AppError> {
    let pool = state.pool().await;
    availability::time_off_list(&pool, input).await
}

#[tauri::command]
pub async fn time_off_save(
    app: AppHandle,
    state: State<'_, AppState>,
    input: TimeOffSaveInput,
) -> Result<TimeOff, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let saved = availability::time_off_save(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(saved)
}

#[tauri::command]
pub async fn time_off_delete(
    app: AppHandle,
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    availability::time_off_delete(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(())
}

#[tauri::command]
pub async fn holiday_list(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<Holiday>, AppError> {
    let pool = state.pool().await;
    availability::holiday_list(&pool, input).await
}

#[tauri::command]
pub async fn holiday_save(
    app: AppHandle,
    state: State<'_, AppState>,
    input: HolidaySaveInput,
) -> Result<Holiday, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let saved = availability::holiday_save(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(saved)
}

#[tauri::command]
pub async fn holiday_delete(
    app: AppHandle,
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    availability::holiday_delete(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(())
}

#[tauri::command]
pub async fn person_schedule_set(
    app: AppHandle,
    state: State<'_, AppState>,
    input: PersonScheduleInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    availability::person_schedule_set(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(())
}

#[tauri::command]
pub async fn availability_overview(
    state: State<'_, AppState>,
    input: AvailabilityOverviewInput,
) -> Result<AvailabilityOverview, AppError> {
    let pool = state.pool().await;
    availability::availability_overview(&pool, input).await
}
