use super::{notify_changed, notify_notifications, notify_sync};
use crate::application::jira_sync::{TimeRepairApplyInput, TimeRepairPreview, TimeRepairResult};
use crate::application::{backup, jira_sync, operations};
use crate::domain::types::*;
use crate::error::AppError;
use crate::state::AppState;
use tauri::{AppHandle, Emitter, Manager, State};

#[tauri::command]
pub async fn task_jira_link_list(
    state: State<'_, AppState>,
    input: TaskInput,
) -> Result<Vec<TaskJiraLink>, AppError> {
    let pool = state.pool().await;
    operations::task_jira_link_list(&pool, input).await
}

#[tauri::command]
pub async fn workspace_task_jira_links_list(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<TaskJiraLink>, AppError> {
    let pool = state.pool().await;
    operations::workspace_task_jira_links_list(&pool, input).await
}

#[tauri::command]
pub async fn task_jira_link_create(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CreateTaskJiraLinkInput,
) -> Result<TaskJiraLink, AppError> {
    let pool = state.pool().await;
    let res = operations::task_jira_link_create(&pool, input).await?;
    notify_sync(&state);
    notify_notifications(&state);
    refresh_linked_task(app, &res);
    Ok(res)
}

/// Brings a newly linked task up to date with Jira in the background. When Jira
/// cannot be reached the link stays, and the next sync does the same.
fn refresh_linked_task(app: AppHandle, link: &TaskJiraLink) {
    let input = SyncLinkedJiraTasksInput {
        workspace_id: link.workspace_id.clone(),
        task_instance_id: Some(link.task_instance_id.clone()),
    };
    tauri::async_runtime::spawn(async move {
        if let Err(err) = sync_linked_jira_tasks(app.clone(), app.state(), input).await {
            eprintln!("Could not refresh the linked task from Jira: {err}");
        }
    });
}

#[tauri::command]
pub async fn task_jira_link_delete(
    state: State<'_, AppState>,
    input: DeleteTaskJiraLinkInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    operations::task_jira_link_delete(&pool, input).await?;
    notify_sync(&state);
    Ok(())
}

#[tauri::command]
pub async fn jira_connection_list(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<JiraConnection>, AppError> {
    let pool = state.pool().await;
    jira_sync::jira_connection_list(&pool, input).await
}

#[tauri::command]
pub async fn jira_connection_create(
    state: State<'_, AppState>,
    input: CreateJiraConnectionInput,
) -> Result<JiraConnection, AppError> {
    let pool = state.pool().await;
    let res =
        jira_sync::jira_connection_create(&pool, state.credential_store.as_ref(), input).await?;
    notify_sync(&state);
    notify_notifications(&state);
    Ok(res)
}

#[tauri::command]
pub async fn jira_connection_delete(
    state: State<'_, AppState>,
    input: JiraConnectionInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    jira_sync::jira_connection_delete(&pool, state.credential_store.as_ref(), input).await?;
    notify_sync(&state);
    Ok(())
}

#[tauri::command]
pub async fn jira_connection_set_project(
    state: State<'_, AppState>,
    input: SetJiraConnectionProjectInput,
) -> Result<JiraConnection, AppError> {
    let pool = state.pool().await;
    let res = jira_sync::jira_connection_set_project(&pool, input).await?;
    notify_sync(&state);
    notify_notifications(&state);
    Ok(res)
}

#[tauri::command]
pub async fn jira_connection_update_settings(
    state: State<'_, AppState>,
    input: UpdateJiraConnectionSettingsInput,
) -> Result<JiraConnection, AppError> {
    let pool = state.pool().await;
    let res = jira_sync::jira_connection_update_settings(&pool, input).await?;
    notify_sync(&state);
    notify_notifications(&state);
    Ok(res)
}

#[tauri::command]
pub async fn jira_connection_update_pat(
    state: State<'_, AppState>,
    input: UpdateJiraConnectionPatInput,
) -> Result<JiraConnection, AppError> {
    let pool = state.pool().await;
    jira_sync::jira_connection_update_pat(&pool, state.credential_store.as_ref(), input).await
}

#[tauri::command]
pub async fn jira_connection_test(
    state: State<'_, AppState>,
    input: JiraConnectionInput,
) -> Result<JiraConnectionTest, AppError> {
    let pool = state.pool().await;
    jira_sync::jira_connection_test(
        &pool,
        &state.http_client,
        state.credential_store.as_ref(),
        input,
    )
    .await
}

#[tauri::command]
pub async fn jira_board_list(
    state: State<'_, AppState>,
    input: JiraConnectionInput,
) -> Result<Vec<JiraBoard>, AppError> {
    let pool = state.pool().await;
    jira_sync::jira_board_list(
        &pool,
        &state.http_client,
        state.credential_store.as_ref(),
        input,
    )
    .await
}

#[tauri::command]
pub async fn jira_board_columns(
    state: State<'_, AppState>,
    input: JiraBoardInput,
) -> Result<Vec<JiraBoardColumn>, AppError> {
    let pool = state.pool().await;
    jira_sync::jira_board_columns(
        &pool,
        &state.http_client,
        state.credential_store.as_ref(),
        input,
    )
    .await
}

#[tauri::command]
pub async fn jira_status_mapping_settings(
    state: State<'_, AppState>,
    input: JiraConnectionInput,
) -> Result<JiraStatusMappingSettings, AppError> {
    let pool = state.pool().await;
    jira_sync::jira_status_mapping_settings(&pool, input).await
}

#[tauri::command]
pub async fn jira_status_mapping_settings_save(
    state: State<'_, AppState>,
    input: SaveJiraStatusMappingSettingsInput,
) -> Result<JiraStatusMappingSettings, AppError> {
    let pool = state.pool().await;
    let res = jira_sync::jira_status_mapping_settings_save(&pool, input).await?;
    notify_sync(&state);
    notify_notifications(&state);
    Ok(res)
}

#[tauri::command]
pub async fn jira_project_list(
    state: State<'_, AppState>,
    input: JiraConnectionInput,
) -> Result<Vec<JiraProjectRecord>, AppError> {
    let pool = state.pool().await;
    jira_sync::jira_project_list(&pool, input).await
}

#[tauri::command]
pub async fn jira_project_discover(
    state: State<'_, AppState>,
    input: JiraConnectionInput,
) -> Result<Vec<JiraProjectRecord>, AppError> {
    let pool = state.pool().await;
    let res = jira_sync::jira_project_discover(
        &pool,
        &state.http_client,
        state.credential_store.as_ref(),
        input,
    )
    .await?;
    notify_sync(&state);
    notify_notifications(&state);
    Ok(res)
}

#[tauri::command]
pub async fn jira_user_list(
    state: State<'_, AppState>,
    input: JiraConnectionInput,
) -> Result<Vec<JiraUserRecord>, AppError> {
    let pool = state.pool().await;
    jira_sync::jira_user_list(&pool, input).await
}

#[tauri::command]
pub async fn jira_user_discover(
    state: State<'_, AppState>,
    input: JiraProjectInput,
) -> Result<Vec<JiraUserRecord>, AppError> {
    let pool = state.pool().await;
    let res = jira_sync::jira_user_discover(
        &pool,
        &state.http_client,
        state.credential_store.as_ref(),
        input,
    )
    .await?;
    notify_sync(&state);
    notify_notifications(&state);
    Ok(res)
}

#[tauri::command]
pub async fn jira_user_map(
    state: State<'_, AppState>,
    input: JiraUserMapInput,
) -> Result<JiraUserRecord, AppError> {
    let pool = state.pool().await;
    let res = jira_sync::jira_user_map(&pool, input).await?;
    notify_sync(&state);
    notify_notifications(&state);
    Ok(res)
}

#[tauri::command]
pub async fn jira_user_download_avatar(
    state: State<'_, AppState>,
    input: JiraUserDownloadAvatarInput,
) -> Result<Option<String>, AppError> {
    let pool = state.pool().await;
    jira_sync::jira_user_download_avatar(
        &pool,
        &state.http_client,
        state.credential_store.as_ref(),
        input,
    )
    .await
}

#[tauri::command]
pub async fn jira_search(
    state: State<'_, AppState>,
    input: JiraSearchInput,
) -> Result<Vec<JiraIssuePreview>, AppError> {
    let pool = state.pool().await;
    jira_sync::jira_search(
        &pool,
        &state.http_client,
        state.credential_store.as_ref(),
        input,
    )
    .await
}

#[tauri::command]
pub async fn jira_issue_list(
    state: State<'_, AppState>,
    input: JiraIssueListInput,
) -> Result<Vec<JiraIssueRecord>, AppError> {
    let pool = state.pool().await;
    jira_sync::jira_issue_list(&pool, input).await
}

#[tauri::command]
pub async fn jira_issue_links_list(
    state: State<'_, AppState>,
    input: JiraIssueInput,
) -> Result<Vec<JiraIssueLinkRecord>, AppError> {
    let pool = state.pool().await;
    jira_sync::jira_issue_links_list(&pool, input).await
}

#[tauri::command]
pub async fn jira_issue_import(
    state: State<'_, AppState>,
    input: JiraIssueInput,
) -> Result<JiraIssueRecord, AppError> {
    let pool = state.pool().await;
    let res = jira_sync::jira_issue_import(
        &pool,
        &state.http_client,
        state.credential_store.as_ref(),
        input,
    )
    .await?;
    notify_sync(&state);
    notify_notifications(&state);
    Ok(res)
}

#[tauri::command]
pub async fn jira_get_issue_for_task(
    state: State<'_, AppState>,
    input: JiraGetIssueForTaskInput,
) -> Result<JiraIssueForTask, AppError> {
    let pool = state.pool().await;
    jira_sync::jira_get_issue_for_task(
        &pool,
        &state.http_client,
        state.credential_store.as_ref(),
        input,
    )
    .await
}

#[tauri::command]
pub async fn jira_issue_changelog(
    state: State<'_, AppState>,
    input: JiraIssueInput,
) -> Result<serde_json::Value, AppError> {
    let pool = state.pool().await;
    jira_sync::jira_issue_changelog(
        &pool,
        &state.http_client,
        state.credential_store.as_ref(),
        input,
    )
    .await
}

#[tauri::command]
pub async fn jira_sync(
    app: AppHandle,
    state: State<'_, AppState>,
    input: JiraSyncInput,
) -> Result<JiraSyncRunRecord, AppError> {
    let pool = state.pool().await;
    let res = jira_sync::jira_sync(
        &pool,
        &state.http_client,
        state.credential_store.as_ref(),
        input,
    )
    .await?;
    notify_sync(&state);
    notify_notifications(&state);
    let _ = app.emit("teambin://notifications-updated", ());
    Ok(res)
}

#[tauri::command]
pub async fn jira_sync_run_list(
    state: State<'_, AppState>,
    input: JiraConnectionInput,
) -> Result<Vec<JiraSyncRunRecord>, AppError> {
    let pool = state.pool().await;
    jira_sync::jira_sync_run_list(&pool, input).await
}

#[tauri::command]
pub async fn sync_linked_jira_tasks(
    app: AppHandle,
    state: State<'_, AppState>,
    input: SyncLinkedJiraTasksInput,
) -> Result<SyncLinkedJiraTasksResult, AppError> {
    let pool = state.pool().await;
    let ws_id = input.workspace_id.clone();
    let res = jira_sync::sync_linked_jira_tasks(
        &pool,
        &state.http_client,
        state.credential_store.as_ref(),
        input,
    )
    .await?;
    notify_changed(&app, &state, &ws_id);
    notify_notifications(&state);
    let _ = app.emit("teambin://notifications-updated", &ws_id);
    Ok(res)
}

#[tauri::command]
pub async fn jira_time_repair_preview(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<TimeRepairPreview, AppError> {
    let pool = state.pool().await;
    let (preview, plan) = jira_sync::time_repair_preview(
        &pool,
        &state.http_client,
        state.credential_store.as_ref(),
        &input.workspace_id,
    )
    .await?;
    *state.time_repair.lock().await = Some(plan);
    Ok(preview)
}

#[tauri::command]
pub async fn jira_time_repair_apply(
    app: AppHandle,
    state: State<'_, AppState>,
    input: TimeRepairApplyInput,
) -> Result<TimeRepairResult, AppError> {
    let mut previewed = state.time_repair.lock().await;
    let plan = previewed
        .as_ref()
        .filter(|plan| plan.id == input.repair_id && plan.workspace_id == input.workspace_id)
        .ok_or_else(|| AppError::invalid("errors.invalid.timeRepairExpired"))?;
    backup::backup_create(
        &state,
        BackupCreateInput {
            workspace_id: Some(input.workspace_id.clone()),
            protection_mode: None,
            passphrase: None,
        },
    )
    .await?;
    let pool = state.pool().await;
    let result = jira_sync::time_repair_apply(&pool, plan, &input.skip_task_ids).await?;
    *previewed = None;
    notify_changed(&app, &state, &input.workspace_id);
    Ok(result)
}

#[tauri::command]
pub async fn jira_create_issue_from_task(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CreateJiraIssueFromTaskInput,
) -> Result<CreateJiraIssueFromTaskResult, AppError> {
    let pool = state.pool().await;
    let ws_id = input.workspace_id.clone();
    let res = jira_sync::jira_create_issue_from_task(
        &pool,
        &state.http_client,
        state.credential_store.as_ref(),
        input,
    )
    .await?;
    notify_changed(&app, &state, &ws_id);
    refresh_linked_task(app, &res.link);
    Ok(res)
}
