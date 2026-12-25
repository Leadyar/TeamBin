use super::{notify_changed, notify_sync};
use crate::application::operations;
use crate::domain::types::*;
use crate::error::AppError;
use crate::state::AppState;
use tauri::{AppHandle, State};

#[tauri::command]
pub async fn checklist_template_list(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<ChecklistTemplate>, AppError> {
    let pool = state.pool().await;
    operations::checklist_template_list(&pool, input).await
}

#[tauri::command]
pub async fn checklist_template_create(
    state: State<'_, AppState>,
    input: CreateChecklistTemplateInput,
) -> Result<ChecklistTemplate, AppError> {
    let pool = state.pool().await;
    let res = operations::checklist_template_create(&pool, input).await?;
    notify_sync(&state);
    Ok(res)
}

#[tauri::command]
pub async fn checklist_template_update(
    state: State<'_, AppState>,
    input: UpdateChecklistTemplateInput,
) -> Result<ChecklistTemplate, AppError> {
    let pool = state.pool().await;
    let res = operations::checklist_template_update(&pool, input).await?;
    notify_sync(&state);
    Ok(res)
}

#[tauri::command]
pub async fn checklist_template_delete(
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    operations::checklist_template_delete(&pool, input).await?;
    notify_sync(&state);
    Ok(())
}

#[tauri::command]
pub async fn checklist_instance_list(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<ChecklistInstance>, AppError> {
    let pool = state.pool().await;
    operations::checklist_instance_list(&pool, input).await
}

#[tauri::command]
pub async fn checklist_generate(
    state: State<'_, AppState>,
    input: GenerateChecklistInput,
) -> Result<ChecklistInstance, AppError> {
    let pool = state.pool().await;
    let res = operations::checklist_generate(&pool, input).await?;
    notify_sync(&state);
    Ok(res)
}

#[tauri::command]
pub async fn task_template_list(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<TaskTemplate>, AppError> {
    let pool = state.pool().await;
    operations::task_template_list(&pool, input).await
}

#[tauri::command]
pub async fn task_template_usage(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<TaskTemplateUsage>, AppError> {
    let pool = state.pool().await;
    operations::task_template_usage(&pool, input).await
}

#[tauri::command]
pub async fn task_template_create(
    state: State<'_, AppState>,
    input: CreateTaskTemplateInput,
) -> Result<TaskTemplate, AppError> {
    let pool = state.pool().await;
    let res = operations::task_template_create(&pool, input).await?;
    notify_sync(&state);
    Ok(res)
}

#[tauri::command]
pub async fn task_template_update(
    state: State<'_, AppState>,
    input: UpdateTaskTemplateInput,
) -> Result<TaskTemplate, AppError> {
    let pool = state.pool().await;
    let res = operations::task_template_update(&pool, input).await?;
    notify_sync(&state);
    Ok(res)
}

#[tauri::command]
pub async fn task_template_delete(
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    operations::task_template_delete(&pool, input).await?;
    notify_sync(&state);
    Ok(())
}

#[tauri::command]
pub async fn task_list(
    state: State<'_, AppState>,
    input: TaskListInput,
) -> Result<Vec<TaskInstance>, AppError> {
    let pool = state.pool().await;
    operations::task_list(&pool, input).await
}

#[tauri::command]
pub async fn task_label_list(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<TaskLabel>, AppError> {
    operations::task_label_list(&state.pool().await, &input.workspace_id).await
}

#[tauri::command]
pub async fn task_label_create(
    app: AppHandle,
    state: State<'_, AppState>,
    input: TaskLabelInput,
) -> Result<TaskLabel, AppError> {
    let label = operations::task_label_create(&state.pool().await, input).await?;
    notify_changed(&app, &state, &label.workspace_id);
    Ok(label)
}

#[tauri::command]
pub async fn task_label_update(
    app: AppHandle,
    state: State<'_, AppState>,
    input: TaskLabelUpdateInput,
) -> Result<TaskLabel, AppError> {
    let label = operations::task_label_update(&state.pool().await, input).await?;
    notify_changed(&app, &state, &label.workspace_id);
    Ok(label)
}

#[tauri::command]
pub async fn task_label_delete(
    app: AppHandle,
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    let workspace_id = input.workspace_id.clone();
    operations::task_label_delete(&state.pool().await, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(())
}

#[tauri::command]
pub async fn task_delete(
    app: AppHandle,
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    let ws = input.workspace_id.clone();
    operations::task_delete(&pool, &state.attachments_dir, input).await?;
    notify_changed(&app, &state, &ws);
    Ok(())
}

#[tauri::command]
pub async fn task_get(
    state: State<'_, AppState>,
    input: TaskInput,
) -> Result<TaskInstance, AppError> {
    let pool = state.pool().await;
    operations::task_get(&pool, input).await
}

#[tauri::command]
pub async fn task_generate(
    state: State<'_, AppState>,
    input: GenerateTasksInput,
) -> Result<Vec<TaskInstance>, AppError> {
    let pool = state.pool().await;
    let res = operations::task_generate(&pool, input).await?;
    notify_sync(&state);
    Ok(res)
}

#[tauri::command]
pub async fn task_set_execution_status(
    app: AppHandle,
    state: State<'_, AppState>,
    input: SetTaskExecutionStatusInput,
) -> Result<TaskInstance, AppError> {
    let pool = state.pool().await;
    let ws = input.workspace_id.clone();
    let res = operations::task_set_execution_status(&pool, input).await?;
    notify_changed(&app, &state, &ws);
    Ok(res)
}

#[tauri::command]
pub async fn task_set_verification_status(
    app: AppHandle,
    state: State<'_, AppState>,
    input: SetTaskVerificationStatusInput,
) -> Result<TaskInstance, AppError> {
    let pool = state.pool().await;
    let ws = input.workspace_id.clone();
    let res = operations::task_set_verification_status(&pool, input).await?;
    notify_changed(&app, &state, &ws);
    Ok(res)
}

#[tauri::command]
pub async fn task_transition_execution(
    app: AppHandle,
    state: State<'_, AppState>,
    input: TransitionTaskExecutionInput,
) -> Result<TaskInstance, AppError> {
    let pool = state.pool().await;
    let ws = input.workspace_id.clone();
    let res = operations::task_transition_execution(&pool, input).await?;
    notify_changed(&app, &state, &ws);
    Ok(res)
}

#[tauri::command]
pub async fn task_postpone(
    app: AppHandle,
    state: State<'_, AppState>,
    input: PostponeTaskInput,
) -> Result<TaskInstance, AppError> {
    let pool = state.pool().await;
    let ws = input.workspace_id.clone();
    let res = operations::task_postpone(&pool, input).await?;
    notify_changed(&app, &state, &ws);
    Ok(res)
}

#[tauri::command]
pub async fn task_quick_create(
    app: AppHandle,
    state: State<'_, AppState>,
    input: QuickCreateTaskInput,
) -> Result<QuickCreatedTask, AppError> {
    let pool = state.pool().await;
    let ws = input.workspace_id.clone();
    let res = operations::quick_create_task(&pool, input).await?;
    notify_changed(&app, &state, &ws);
    Ok(res)
}

#[tauri::command]
pub async fn task_update_meta(
    app: AppHandle,
    state: State<'_, AppState>,
    input: UpdateTaskInstanceMetaInput,
) -> Result<TaskInstance, AppError> {
    let pool = state.pool().await;
    let ws = input.workspace_id.clone();
    let res = operations::task_update_meta(&pool, input).await?;
    notify_changed(&app, &state, &ws);
    Ok(res)
}

#[tauri::command]
pub async fn task_list_range(
    state: State<'_, AppState>,
    input: TaskRangeListInput,
) -> Result<Vec<TaskInstance>, AppError> {
    let pool = state.pool().await;
    operations::task_list_range(&pool, input).await
}

#[tauri::command]
pub async fn task_events(
    state: State<'_, AppState>,
    input: TaskInput,
) -> Result<Vec<TaskEvent>, AppError> {
    let pool = state.pool().await;
    operations::task_events(&pool, input).await
}

#[tauri::command]
pub async fn postponement_events(
    state: State<'_, AppState>,
    input: TaskInput,
) -> Result<Vec<PostponementEvent>, AppError> {
    let pool = state.pool().await;
    operations::postponement_events(&pool, input).await
}

#[tauri::command]
pub async fn task_history_event_delete(
    app: AppHandle,
    state: State<'_, AppState>,
    input: DeleteTaskHistoryEventInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    operations::task_history_event_delete(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(())
}

#[tauri::command]
pub async fn task_history_clear(
    app: AppHandle,
    state: State<'_, AppState>,
    input: TaskInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    operations::task_history_clear(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(())
}

#[tauri::command]
pub async fn task_reorder(
    app: AppHandle,
    state: State<'_, AppState>,
    input: ReorderTasksInput,
) -> Result<Vec<TaskInstance>, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let updated = operations::reorder_tasks(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(updated)
}
