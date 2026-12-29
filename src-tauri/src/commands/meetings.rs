use super::notify_changed;
use crate::application::meeting_attachments::{
    self, MeetingAttachment, MeetingAttachmentContent, MeetingAttachmentCreateInput,
    MeetingAttachmentListInput, MeetingAttachmentUpdateInput,
};
use crate::application::meetings::{
    self, MeetingNote, MeetingNoteListInput, MeetingNoteSaveInput, OneOnOneCadenceInput,
    OneOnOneStatus,
};
use crate::application::post_mortems::{self, PostMortem, PostMortemSaveInput, PostMortemSummary};
use crate::application::transcription::{
    self, TranscriptionEvent, TranscriptionLanguage, TranscriptionStartInput, TranscriptionStarted,
};
use crate::domain::types::{FollowUpAction, WorkspaceIdInput, WorkspaceResourceInput};
use crate::error::AppError;
use crate::state::AppState;
use tauri::{ipc::Channel, AppHandle, State};

#[tauri::command]
pub async fn meeting_note_list(
    state: State<'_, AppState>,
    input: MeetingNoteListInput,
) -> Result<Vec<MeetingNote>, AppError> {
    let pool = state.pool().await;
    meetings::meeting_note_list(&pool, input).await
}

#[tauri::command]
pub async fn meeting_note_get(
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<MeetingNote, AppError> {
    let pool = state.pool().await;
    meetings::meeting_note_get(&pool, input).await
}

#[tauri::command]
pub async fn meeting_note_save(
    app: AppHandle,
    state: State<'_, AppState>,
    input: MeetingNoteSaveInput,
) -> Result<MeetingNote, AppError> {
    let pool = state.pool().await;
    let note = meetings::meeting_note_save(&pool, input).await?;
    notify_changed(&app, &state, &note.workspace_id);
    Ok(note)
}

#[tauri::command]
pub async fn meeting_note_delete(
    app: AppHandle,
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    meetings::meeting_note_delete(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(())
}

#[tauri::command]
pub async fn meeting_note_action_items(
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<Vec<meetings::MeetingActionItem>, AppError> {
    let pool = state.pool().await;
    meetings::meeting_note_action_items(&pool, input).await
}

/// `input.id` is the person id.
#[tauri::command]
pub async fn one_on_one_open_items(
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<Vec<FollowUpAction>, AppError> {
    let pool = state.pool().await;
    meetings::one_on_one_open_items(&pool, input).await
}

#[tauri::command]
pub async fn one_on_one_overview(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<OneOnOneStatus>, AppError> {
    let pool = state.pool().await;
    meetings::one_on_one_overview(&pool, input).await
}

#[tauri::command]
pub async fn one_on_one_cadence_set(
    app: AppHandle,
    state: State<'_, AppState>,
    input: OneOnOneCadenceInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    meetings::one_on_one_cadence_set(&pool, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(())
}

// ---------------------------------------------------------------------------
// AI analysis of a team member for a 1:1 (the shared Claude Code connection)
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn one_on_one_analysis_run(
    state: tauri::State<'_, crate::state::AppState>,
    input: crate::application::one_on_one_ai::AnalysisRunInput,
) -> Result<crate::application::one_on_one_ai::OneOnOneAnalysis, crate::error::AppError> {
    use crate::application::{ai::ClaudeCliRunner, documents::agent, one_on_one_ai};
    let pool = state.pool().await;
    let settings = agent::settings_get(&pool, &input.workspace_id).await?;
    let runner = ClaudeCliRunner::from_settings(&settings)?;
    one_on_one_ai::run(&pool, &input, &runner, &settings.model).await
}

#[tauri::command]
pub async fn one_on_one_analysis_list(
    state: tauri::State<'_, crate::state::AppState>,
    input: crate::application::one_on_one_ai::AnalysisNoteInput,
) -> Result<Vec<crate::application::one_on_one_ai::OneOnOneAnalysis>, crate::error::AppError> {
    let pool = state.pool().await;
    crate::application::one_on_one_ai::list(&pool, input).await
}

#[tauri::command]
pub async fn one_on_one_analysis_delete(
    state: tauri::State<'_, crate::state::AppState>,
    input: crate::domain::types::WorkspaceResourceInput,
) -> Result<(), crate::error::AppError> {
    let pool = state.pool().await;
    crate::application::one_on_one_ai::delete(&pool, &input.workspace_id, &input.id).await
}

/// Stops the analysis running for this note; nothing is stored.
#[tauri::command]
pub async fn one_on_one_analysis_cancel(
    input: crate::application::one_on_one_ai::AnalysisNoteInput,
) -> Result<(), crate::error::AppError> {
    crate::application::one_on_one_ai::cancel(&input.meeting_note_id);
    Ok(())
}

#[tauri::command]
pub async fn one_on_one_analysis_progress(
    input: crate::application::one_on_one_ai::AnalysisNoteInput,
) -> Result<Option<crate::application::one_on_one_ai::AnalysisProgress>, crate::error::AppError> {
    Ok(crate::application::one_on_one_ai::progress(
        &input.meeting_note_id,
    ))
}

#[tauri::command]
pub async fn one_on_one_analysis_running(
    input: crate::application::one_on_one_ai::AnalysisNoteInput,
) -> Result<bool, crate::error::AppError> {
    Ok(crate::application::one_on_one_ai::is_running(
        &input.meeting_note_id,
    ))
}

#[tauri::command]
pub async fn post_mortem_list(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<PostMortemSummary>, AppError> {
    let pool = state.pool().await;
    post_mortems::post_mortem_list(&pool, input).await
}

#[tauri::command]
pub async fn post_mortem_get(
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<PostMortem, AppError> {
    let pool = state.pool().await;
    post_mortems::post_mortem_get(&pool, input).await
}

#[tauri::command]
pub async fn post_mortem_save(
    app: AppHandle,
    state: State<'_, AppState>,
    input: PostMortemSaveInput,
) -> Result<PostMortem, AppError> {
    let pool = state.pool().await;
    let saved = post_mortems::post_mortem_save(&pool, input).await?;
    notify_changed(&app, &state, &saved.note.workspace_id);
    Ok(saved)
}

#[tauri::command]
pub async fn meeting_attachment_list(
    state: State<'_, AppState>,
    input: MeetingAttachmentListInput,
) -> Result<Vec<MeetingAttachment>, AppError> {
    let pool = state.pool().await;
    meeting_attachments::meeting_attachment_list(&pool, input).await
}

#[tauri::command]
pub async fn meeting_attachment_create(
    app: AppHandle,
    state: State<'_, AppState>,
    input: MeetingAttachmentCreateInput,
) -> Result<MeetingAttachment, AppError> {
    let pool = state.pool().await;
    let saved =
        meeting_attachments::meeting_attachment_create(&pool, &state.attachments_dir, input)
            .await?;
    notify_changed(&app, &state, &saved.workspace_id);
    Ok(saved)
}

#[tauri::command]
pub async fn meeting_attachment_update(
    app: AppHandle,
    state: State<'_, AppState>,
    input: MeetingAttachmentUpdateInput,
) -> Result<MeetingAttachment, AppError> {
    let pool = state.pool().await;
    let saved = meeting_attachments::meeting_attachment_update(&pool, input).await?;
    notify_changed(&app, &state, &saved.workspace_id);
    Ok(saved)
}

#[tauri::command]
pub async fn meeting_attachment_delete(
    app: AppHandle,
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    let workspace_id = input.workspace_id.clone();
    meeting_attachments::meeting_attachment_delete(&pool, &state.attachments_dir, input).await?;
    notify_changed(&app, &state, &workspace_id);
    Ok(())
}

#[tauri::command]
pub async fn meeting_attachment_read(
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<MeetingAttachmentContent, AppError> {
    let pool = state.pool().await;
    meeting_attachments::meeting_attachment_read(&pool, &state.attachments_dir, input).await
}

#[tauri::command]
pub async fn transcription_languages(
    state: State<'_, AppState>,
) -> Result<Vec<TranscriptionLanguage>, AppError> {
    Ok(transcription::languages(&state.data_dir))
}

#[tauri::command]
pub async fn transcription_start(
    state: State<'_, AppState>,
    input: TranscriptionStartInput,
    on_event: Channel<TranscriptionEvent>,
) -> Result<TranscriptionStarted, AppError> {
    let pool = state.pool().await;
    transcription::start(
        pool,
        &state.http_client,
        &state.data_dir,
        input,
        move |event| {
            let _ = on_event.send(event);
        },
    )
    .await
}

/// Whether this system lets the app hear the other people of an online meeting.
#[tauri::command]
pub async fn transcription_can_separate_voices() -> bool {
    crate::infrastructure::system_audio::available()
}

#[tauri::command]
pub async fn transcription_audio(recording_id: String, samples: Vec<i16>) -> Result<(), AppError> {
    transcription::push_audio(&recording_id, samples)
}

#[tauri::command]
pub async fn transcription_stop(
    state: State<'_, AppState>,
    recording_id: String,
) -> Result<(), AppError> {
    let result = transcription::stop(&recording_id).await;
    super::notify_sync(&state);
    result
}

#[tauri::command]
pub async fn meeting_transcript_get(
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<String, AppError> {
    let pool = state.pool().await;
    transcription::transcript(&pool, &input.workspace_id, &input.id).await
}

#[tauri::command]
pub async fn meeting_transcript_clear(
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    transcription::clear(&pool, &input.workspace_id, &input.id).await?;
    super::notify_sync(&state);
    Ok(())
}
