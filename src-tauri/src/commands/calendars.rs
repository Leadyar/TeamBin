use super::{notify_changed, notify_notifications};
use crate::application::calendars;
use crate::domain::types::*;
use crate::error::AppError;
use crate::state::AppState;
use tauri::{AppHandle, Emitter, State};

#[tauri::command]
pub async fn calendar_connection_list(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<CalendarConnection>, AppError> {
    let pool = state.pool().await;
    calendars::calendar_connection_list(&pool, &input.workspace_id).await
}

#[tauri::command]
pub async fn calendar_connection_create(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CreateCalendarConnectionInput,
) -> Result<CalendarConnection, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let created =
        calendars::calendar_connection_create(&pool, state.credential_store.as_ref(), input)
            .await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(created)
}

#[tauri::command]
pub async fn calendar_connection_update(
    app: AppHandle,
    state: State<'_, AppState>,
    input: UpdateCalendarConnectionInput,
) -> Result<CalendarConnection, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let updated =
        calendars::calendar_connection_update(&pool, state.credential_store.as_ref(), input)
            .await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(updated)
}

#[tauri::command]
pub async fn calendar_connection_toggle(
    app: AppHandle,
    state: State<'_, AppState>,
    input: ToggleCalendarConnectionInput,
) -> Result<CalendarConnection, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let updated = calendars::calendar_connection_toggle(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    notify_notifications(&state);
    let _ = app.emit("teambin://notifications-updated", &workspace_id);
    Ok(updated)
}

#[tauri::command]
pub async fn calendar_connection_delete(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CalendarConnectionInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    calendars::calendar_connection_delete(&pool, state.credential_store.as_ref(), input).await?;
    notify_changed(&app, &state, &workspace_id);
    notify_notifications(&state);
    let _ = app.emit("teambin://notifications-updated", &workspace_id);
    Ok(())
}

#[tauri::command]
pub async fn calendar_connection_sync(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CalendarConnectionInput,
) -> Result<CalendarSyncResult, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let result = calendars::calendar_connection_sync(
        &pool,
        &state.http_client,
        state.credential_store.as_ref(),
        input,
    )
    .await?;
    notify_changed(&app, &state, &workspace_id);
    notify_notifications(&state);
    let _ = app.emit("teambin://notifications-updated", &workspace_id);
    Ok(result)
}

#[tauri::command]
pub async fn calendar_connection_test(
    state: State<'_, AppState>,
    input: TestCalendarConnectionInput,
) -> Result<CalendarTestResult, AppError> {
    let pool = state.pool().await;
    calendars::calendar_connection_test(
        &pool,
        &state.http_client,
        state.credential_store.as_ref(),
        input,
    )
    .await
}

#[tauri::command]
pub async fn calendar_connection_username(
    state: State<'_, AppState>,
    input: CalendarConnectionInput,
) -> Result<Option<String>, AppError> {
    let pool = state.pool().await;
    calendars::calendar_connection_username(&pool, state.credential_store.as_ref(), input).await
}

#[tauri::command]
pub async fn calendar_connection_diagnostics(
    state: State<'_, AppState>,
    input: CalendarConnectionInput,
) -> Result<calendars::CalendarDiagnostics, AppError> {
    let pool = state.pool().await;
    calendars::calendar_connection_diagnostics(&pool, state.credential_store.as_ref(), input).await
}

#[tauri::command]
pub async fn calendar_import_ics(
    app: AppHandle,
    state: State<'_, AppState>,
    input: ImportCalendarIcsInput,
) -> Result<CalendarSyncResult, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let result = calendars::calendar_import_ics(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    notify_notifications(&state);
    let _ = app.emit("teambin://notifications-updated", &workspace_id);
    Ok(result)
}

#[tauri::command]
pub async fn calendar_event_list(
    state: State<'_, AppState>,
    input: CalendarEventListInput,
) -> Result<Vec<CalendarEvent>, AppError> {
    let pool = state.pool().await;
    calendars::calendar_event_list(&pool, input).await
}

#[tauri::command]
pub async fn calendar_event_control(
    app: AppHandle,
    state: State<'_, AppState>,
    input: ControlCalendarEventInput,
) -> Result<CalendarEvent, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let updated = calendars::calendar_event_control(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    notify_notifications(&state);
    let _ = app.emit("teambin://notifications-updated", &workspace_id);
    Ok(updated)
}

#[tauri::command]
pub async fn calendar_event_create_task(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CreateTaskFromCalendarEventInput,
) -> Result<calendars::CreatedCalendarTaskResult, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let res = calendars::calendar_event_create_task(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(res)
}
