use super::{notify_changed, notify_notifications};
use crate::application::notifications;
use crate::domain::notifications::{
    AppNotification, CreateCustomNotificationInput, NotificationBulkFilterInput,
    NotificationCounts, NotificationGroupPreference, NotificationIdInput, NotificationListInput,
    NotificationMarkReadInput, NotificationPlatformStatus, NotificationRescheduleInput,
    SendTestNotificationInput, UpdateNotificationGroupPreferenceInput,
};
use crate::domain::types::WorkspaceIdInput;
use crate::error::AppError;
use crate::infrastructure::notifications as infra;
use crate::state::AppState;
use tauri::{AppHandle, Emitter, State};

#[tauri::command]
pub async fn notification_list(
    state: State<'_, AppState>,
    input: NotificationListInput,
) -> Result<Vec<AppNotification>, AppError> {
    let pool = state.pool().await;
    notifications::notification_list(&pool, input).await
}

#[tauri::command]
pub async fn notification_counts(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<NotificationCounts, AppError> {
    let pool = state.pool().await;
    notifications::notification_counts(&pool, &input.workspace_id).await
}

#[tauri::command]
pub async fn notification_mark_read(
    app: AppHandle,
    state: State<'_, AppState>,
    input: NotificationMarkReadInput,
) -> Result<AppNotification, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let updated = notifications::notification_mark_read(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    let _ = app.emit("teambin://notifications-updated", &workspace_id);
    Ok(updated)
}

#[tauri::command]
pub async fn notification_mark_all_read(
    app: AppHandle,
    state: State<'_, AppState>,
    input: NotificationBulkFilterInput,
) -> Result<u64, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let count = notifications::notification_mark_all_read(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    let _ = app.emit("teambin://notifications-updated", &workspace_id);
    Ok(count)
}

#[tauri::command]
pub async fn notification_cancel(
    app: AppHandle,
    state: State<'_, AppState>,
    input: NotificationIdInput,
) -> Result<AppNotification, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let updated = notifications::notification_cancel(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    let _ = app.emit("teambin://notifications-updated", &workspace_id);
    Ok(updated)
}

#[tauri::command]
pub async fn notification_cancel_all_scheduled(
    app: AppHandle,
    state: State<'_, AppState>,
    input: NotificationBulkFilterInput,
) -> Result<u64, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let count = notifications::notification_cancel_all_scheduled(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    let _ = app.emit("teambin://notifications-updated", &workspace_id);
    Ok(count)
}

#[tauri::command]
pub async fn notification_reschedule(
    app: AppHandle,
    state: State<'_, AppState>,
    input: NotificationRescheduleInput,
) -> Result<AppNotification, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let updated = notifications::notification_reschedule(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    notify_notifications(&state);
    let _ = app.emit("teambin://notifications-updated", &workspace_id);
    Ok(updated)
}

#[tauri::command]
pub async fn notification_delete(
    app: AppHandle,
    state: State<'_, AppState>,
    input: NotificationIdInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    notifications::notification_delete(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    let _ = app.emit("teambin://notifications-updated", &workspace_id);
    Ok(())
}

#[tauri::command]
pub async fn notification_clear_history(
    app: AppHandle,
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<u64, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let count = notifications::notification_clear_history(&pool, &workspace_id).await?;
    notify_changed(&app, &state, &workspace_id);
    let _ = app.emit("teambin://notifications-updated", &workspace_id);
    Ok(count)
}

#[tauri::command]
pub async fn notification_create_custom(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CreateCustomNotificationInput,
) -> Result<AppNotification, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let created = notifications::notification_create_custom(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    notify_notifications(&state);
    let _ = app.emit("teambin://notifications-updated", &workspace_id);
    Ok(created)
}

#[tauri::command]
pub async fn notification_group_preferences_list(
    state: State<'_, AppState>,
) -> Result<Vec<NotificationGroupPreference>, AppError> {
    let pool = state.pool().await;
    notifications::notification_group_preferences_list(&pool).await
}

#[tauri::command]
pub async fn notification_group_preference_update(
    app: AppHandle,
    state: State<'_, AppState>,
    input: UpdateNotificationGroupPreferenceInput,
) -> Result<NotificationGroupPreference, AppError> {
    let pool = state.pool().await;
    let updated = notifications::notification_group_preference_update(&pool, input).await?;
    state.sync_notify.notify_one();
    notify_notifications(&state);
    let _ = app.emit("teambin://notifications-updated", ());
    Ok(updated)
}

#[tauri::command]
pub async fn notification_reconcile_calendar(
    app: AppHandle,
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<u32, AppError> {
    let pool = state.pool().await;
    let count =
        notifications::reconcile_calendar_meeting_notifications(&pool, Some(&input.workspace_id))
            .await?;
    if count > 0 {
        notify_changed(&app, &state, &input.workspace_id);
        notify_notifications(&state);
        let _ = app.emit("teambin://notifications-updated", &input.workspace_id);
    }
    Ok(count)
}

#[tauri::command]
pub async fn notification_platform_status() -> Result<NotificationPlatformStatus, AppError> {
    Ok(infra::get_platform_status())
}

#[tauri::command]
pub async fn notification_request_platform_permission() -> Result<bool, AppError> {
    Ok(infra::request_platform_permission())
}

#[tauri::command]
pub async fn notification_open_android_channel_settings(group_key: String) -> Result<(), AppError> {
    infra::open_android_channel_settings(&group_key).map_err(AppError::Unavailable)
}

#[tauri::command]
pub async fn notification_consume_pending_open() -> Result<Option<String>, AppError> {
    Ok(infra::consume_pending_opened_notification_id())
}

#[tauri::command]
pub async fn notification_send_test(
    app: AppHandle,
    input: Option<SendTestNotificationInput>,
) -> Result<(), AppError> {
    let input = input.unwrap_or_default();
    let title = input
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("TeamBin Test Notification")
        .to_owned();
    let body = input
        .body
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("OS notifications are configured and working on this device.")
        .to_owned();
    let subtitle = input
        .subtitle
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Test Notification")
        .to_owned();
    let group_key = input
        .group_key
        .as_deref()
        .and_then(|g| crate::domain::notifications::validate_group_key(g).ok())
        .unwrap_or("general")
        .to_owned();

    tokio::task::spawn_blocking(move || {
        infra::send_test_os_notification(&app, &title, &body, &subtitle, &group_key)
    })
    .await
    .map_err(|err| AppError::Unavailable(format!("failed to send test notification: {err}")))?
    .map_err(AppError::Unavailable)
}
