use super::notify_changed;
use crate::application::{followups, quality};
use crate::domain::types::*;
use crate::error::AppError;
use crate::state::AppState;
use tauri::{AppHandle, State};

#[tauri::command]
pub async fn observation_list(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<Observation>, AppError> {
    let pool = state.pool().await;
    quality::observation_list(&pool, input).await
}

#[tauri::command]
pub async fn observation_create(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CreateObservationInput,
) -> Result<Observation, AppError> {
    let pool = state.pool().await;
    let ws = input.workspace_id.clone();
    let res = quality::observation_create(&pool, input).await?;
    notify_changed(&app, &state, &ws);
    Ok(res)
}

#[tauri::command]
pub async fn observation_resolve(
    app: AppHandle,
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<Observation, AppError> {
    let pool = state.pool().await;
    let ws = input.workspace_id.clone();
    let res = quality::observation_resolve(&pool, input).await?;
    notify_changed(&app, &state, &ws);
    Ok(res)
}

#[tauri::command]
pub async fn follow_up_action_list(
    state: State<'_, AppState>,
    input: TaskInput,
) -> Result<Vec<FollowUpAction>, AppError> {
    let pool = state.pool().await;
    followups::follow_up_action_list(&pool, input).await
}

#[tauri::command]
pub async fn follow_ups_overview(
    state: State<'_, AppState>,
    workspace_id: String,
) -> Result<FollowUpsOverview, AppError> {
    let pool = state.pool().await;
    followups::follow_ups_overview(&pool, &workspace_id).await
}

#[tauri::command]
pub async fn follow_up_action_create(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CreateFollowUpActionInput,
) -> Result<FollowUpAction, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let result = followups::follow_up_action_create(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(result)
}

#[tauri::command]
pub async fn follow_up_action_update(
    app: AppHandle,
    state: State<'_, AppState>,
    input: UpdateFollowUpActionInput,
) -> Result<FollowUpAction, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let result = followups::follow_up_action_update(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(result)
}

#[tauri::command]
pub async fn follow_up_action_delete(
    app: AppHandle,
    state: State<'_, AppState>,
    input: DeleteFollowUpActionInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    followups::follow_up_action_delete(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(())
}

#[tauri::command]
pub async fn follow_up_action_set_status(
    app: AppHandle,
    state: State<'_, AppState>,
    input: SetFollowUpActionStatusInput,
) -> Result<FollowUpAction, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let result = followups::follow_up_action_set_status(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(result)
}

#[tauri::command]
pub async fn follow_up_action_create_task(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CreateTaskFromFollowUpInput,
) -> Result<FollowUpAction, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let result = followups::follow_up_action_create_resulting_task(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(result)
}

#[tauri::command]
pub async fn follow_up_add_update(
    app: AppHandle,
    state: State<'_, AppState>,
    input: AddFollowUpUpdateInput,
) -> Result<FollowUpUpdate, AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    let result = followups::follow_up_add_update(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(result)
}

#[tauri::command]
pub async fn follow_up_delete_update(
    app: AppHandle,
    state: State<'_, AppState>,
    input: DeleteFollowUpUpdateInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    followups::follow_up_delete_update(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(())
}

#[tauri::command]
pub async fn follow_up_list_updates(
    state: State<'_, AppState>,
    workspace_id: String,
    follow_up_action_id: String,
) -> Result<Vec<FollowUpUpdate>, AppError> {
    let pool = state.pool().await;
    followups::follow_up_list_updates(&pool, &workspace_id, &follow_up_action_id).await
}

#[tauri::command]
pub async fn flagged_blocker_resolve(
    app: AppHandle,
    state: State<'_, AppState>,
    input: ResolveBlockerInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    followups::flagged_blocker_resolve(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(())
}

#[tauri::command]
pub async fn review_list(
    state: State<'_, AppState>,
    input: TaskInput,
) -> Result<Vec<Review>, AppError> {
    let pool = state.pool().await;
    quality::review_list(&pool, input).await
}

#[tauri::command]
pub async fn review_list_workspace(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<Review>, AppError> {
    let pool = state.pool().await;
    quality::review_list_workspace(&pool, input).await
}

#[tauri::command]
pub async fn review_create(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CreateReviewInput,
) -> Result<Review, AppError> {
    let pool = state.pool().await;
    let ws = input.workspace_id.clone();
    let res = quality::review_create(&pool, input).await?;
    notify_changed(&app, &state, &ws);
    Ok(res)
}

#[tauri::command]
pub async fn review_update(
    app: AppHandle,
    state: State<'_, AppState>,
    input: UpdateReviewInput,
) -> Result<Review, AppError> {
    let pool = state.pool().await;
    let ws = input.workspace_id.clone();
    let res = quality::review_update(&pool, input).await?;
    notify_changed(&app, &state, &ws);
    Ok(res)
}

#[tauri::command]
pub async fn review_delete(
    app: AppHandle,
    state: State<'_, AppState>,
    input: DeleteReviewInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    let ws = input.workspace_id.clone();
    quality::review_delete(&pool, input).await?;
    notify_changed(&app, &state, &ws);
    Ok(())
}

#[tauri::command]
pub async fn evidence_list(
    state: State<'_, AppState>,
    input: EvidenceListInput,
) -> Result<Vec<Evidence>, AppError> {
    let pool = state.pool().await;
    quality::evidence_list(&pool, input).await
}

#[tauri::command]
pub async fn evidence_create(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CreateEvidenceInput,
) -> Result<Evidence, AppError> {
    let pool = state.pool().await;
    let ws = input.workspace_id.clone();
    let res = quality::evidence_create(&pool, &state.attachments_dir, input).await?;
    notify_changed(&app, &state, &ws);
    Ok(res)
}

#[tauri::command]
pub async fn evidence_create_link(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CreateLinkEvidenceInput,
) -> Result<Evidence, AppError> {
    let pool = state.pool().await;
    let ws = input.workspace_id.clone();
    let res = quality::evidence_create_link(&pool, input).await?;
    notify_changed(&app, &state, &ws);
    Ok(res)
}

#[tauri::command]
pub async fn evidence_create_text(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CreateTextEvidenceInput,
) -> Result<Evidence, AppError> {
    let pool = state.pool().await;
    let ws = input.workspace_id.clone();
    let res = quality::evidence_create_text(&pool, input).await?;
    notify_changed(&app, &state, &ws);
    Ok(res)
}

#[tauri::command]
pub async fn evidence_read(
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<EvidenceContent, AppError> {
    let pool = state.pool().await;
    quality::evidence_read(&pool, &state.attachments_dir, input).await
}

#[tauri::command]
pub async fn evidence_verify(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<EvidenceVerificationReport, AppError> {
    let pool = state.pool().await;
    quality::evidence_verify(&pool, &state.attachments_dir, input).await
}
