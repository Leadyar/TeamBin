use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::application::documents::archive::{
    self, ArchiveCopyInput, ArchiveCopyResult, ArchiveEntry, ArchiveListInput,
};
use crate::application::documents::copy::{self, CopyResult, FolderCopyInput, ItemsCopyInput};
use crate::application::documents::{
    self, agent,
    categorize::RuleCategorizer,
    export,
    folders::{
        self, DocumentFolder, FolderDeleteResult, FolderSaveInput, FolderSaveResult,
        ItemsMoveInput, ItemsMoveResult,
    },
    import::{self as import_paths, ImportPathsInput, ImportSummary},
    library_sync::{self, LibrarySyncInput, LibrarySyncSummary},
    markdown::{self, MarkdownFile, MarkdownSaveInput},
    proposals::{self, FolderProposal, ProposalsApplyInput, ProposalsApplyResult},
    scan, CategorySaveInput, DocumentCategory, DocumentDetail, DocumentFacets, DocumentFileContent,
    DocumentLink, DocumentSearchInput, DocumentSearchResult, DocumentSettings, DocumentsForTarget,
    ItemCreateInput, ItemLinkInput, ItemUpdateInput, LibrarySetInput, ScanSummary, SourceAddInput,
    SourceUpdateInput,
};
use crate::domain::types::{WorkspaceIdInput, WorkspaceResourceInput};
use crate::error::AppError;
use crate::state::AppState;

#[tauri::command]
pub async fn documents_settings_get(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<DocumentSettings, AppError> {
    let pool = state.pool().await;
    documents::settings_get(&pool, &input.workspace_id).await
}

#[tauri::command]
pub async fn documents_library_set(
    state: State<'_, AppState>,
    input: LibrarySetInput,
) -> Result<DocumentSettings, AppError> {
    let pool = state.pool().await;
    documents::library_set(&pool, input).await
}

/// Chooses where recordings without a meeting are stored.
#[tauri::command]
pub async fn documents_recordings_folder_set(
    state: State<'_, AppState>,
    input: documents::recordings::RecordingsFolderInput,
) -> Result<DocumentSettings, AppError> {
    let pool = state.pool().await;
    documents::recordings::folder_set(&pool, input).await
}

#[tauri::command]
pub async fn documents_category_save(
    state: State<'_, AppState>,
    input: CategorySaveInput,
) -> Result<DocumentCategory, AppError> {
    let pool = state.pool().await;
    documents::category_save(&pool, input).await
}

#[tauri::command]
pub async fn documents_category_delete(
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    documents::category_delete(&pool, &input.workspace_id, &input.id).await
}

#[tauri::command]
pub async fn documents_source_add(
    state: State<'_, AppState>,
    input: SourceAddInput,
) -> Result<DocumentSettings, AppError> {
    let pool = state.pool().await;
    documents::source_add(&pool, input).await
}

#[tauri::command]
pub async fn documents_source_update(
    state: State<'_, AppState>,
    input: SourceUpdateInput,
) -> Result<DocumentSettings, AppError> {
    let pool = state.pool().await;
    documents::source_update(&pool, input).await
}

#[tauri::command]
pub async fn documents_source_remove(
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<DocumentSettings, AppError> {
    let pool = state.pool().await;
    documents::source_remove(&pool, &input.workspace_id, &input.id).await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanInput {
    pub workspace_id: String,
    /// None scans every active source.
    pub source_id: Option<String>,
}

/// Scans source folders into the library; progress arrives as
/// `documents://scan-progress` events.
#[tauri::command]
pub async fn documents_scan(
    app: AppHandle,
    state: State<'_, AppState>,
    input: ScanInput,
) -> Result<ScanSummary, AppError> {
    let pool = state.pool().await;
    let progress = move |update: scan::ScanProgress| {
        let _ = app.emit("documents://scan-progress", update);
    };
    scan::scan(
        &pool,
        &input.workspace_id,
        input.source_id.as_deref(),
        &RuleCategorizer,
        &progress,
    )
    .await
}

/// Picks up folders and files changed in the library folder outside the app;
/// progress arrives as `documents://scan-progress` events with the source id
/// `library`.
#[tauri::command]
pub async fn documents_library_sync(
    app: AppHandle,
    state: State<'_, AppState>,
    input: LibrarySyncInput,
) -> Result<LibrarySyncSummary, AppError> {
    let pool = state.pool().await;
    let progress = move |update: scan::ScanProgress| {
        let _ = app.emit("documents://scan-progress", update);
    };
    library_sync::sync_library(
        &pool,
        input,
        &RuleCategorizer,
        library_sync::SETTLE,
        &progress,
    )
    .await
}

/// Copies files and folders dropped onto the library; progress arrives as
/// `documents://scan-progress` events with the source id `import`.
#[tauri::command]
pub async fn documents_import_paths(
    app: AppHandle,
    state: State<'_, AppState>,
    input: ImportPathsInput,
) -> Result<ImportSummary, AppError> {
    let pool = state.pool().await;
    let progress = move |update: scan::ScanProgress| {
        let _ = app.emit("documents://scan-progress", update);
    };
    import_paths::import_paths(&pool, input, &RuleCategorizer, &progress).await
}

#[tauri::command]
pub async fn documents_search(
    state: State<'_, AppState>,
    input: DocumentSearchInput,
) -> Result<DocumentSearchResult, AppError> {
    let pool = state.pool().await;
    documents::search(&pool, input).await
}

#[tauri::command]
pub async fn documents_facets(
    state: State<'_, AppState>,
    input: DocumentSearchInput,
) -> Result<DocumentFacets, AppError> {
    let pool = state.pool().await;
    documents::facets(&pool, input).await
}

#[tauri::command]
pub async fn documents_item_get(
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<DocumentDetail, AppError> {
    let pool = state.pool().await;
    documents::item_get(&pool, &input.workspace_id, &input.id).await
}

#[tauri::command]
pub async fn documents_item_create(
    state: State<'_, AppState>,
    input: ItemCreateInput,
) -> Result<DocumentDetail, AppError> {
    let pool = state.pool().await;
    documents::item_create(&pool, &RuleCategorizer, input).await
}

#[tauri::command]
pub async fn documents_item_update(
    state: State<'_, AppState>,
    input: ItemUpdateInput,
) -> Result<DocumentDetail, AppError> {
    let pool = state.pool().await;
    documents::item_update(&pool, input).await
}

#[tauri::command]
pub async fn documents_item_delete(
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    crate::application::transcription::ensure_not_recorded(&input.id)?;
    documents::item_delete(&pool, &input.workspace_id, &input.id).await
}

#[tauri::command]
pub async fn documents_item_link_add(
    state: State<'_, AppState>,
    input: ItemLinkInput,
) -> Result<Vec<DocumentLink>, AppError> {
    let pool = state.pool().await;
    documents::item_link_add(&pool, input).await
}

#[tauri::command]
pub async fn documents_item_link_remove(
    state: State<'_, AppState>,
    input: ItemLinkInput,
) -> Result<Vec<DocumentLink>, AppError> {
    let pool = state.pool().await;
    documents::item_link_remove(&pool, input).await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TargetInput {
    pub workspace_id: String,
    pub target_type: String,
    pub target_id: String,
}

#[tauri::command]
pub async fn documents_for_target(
    state: State<'_, AppState>,
    input: TargetInput,
) -> Result<DocumentsForTarget, AppError> {
    let pool = state.pool().await;
    documents::items_for_target(
        &pool,
        &input.workspace_id,
        &input.target_type,
        &input.target_id,
    )
    .await
}

#[tauri::command]
pub async fn documents_folders_list(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<DocumentFolder>, AppError> {
    let pool = state.pool().await;
    folders::folders_list(&pool, &input.workspace_id).await
}

#[tauri::command]
pub async fn documents_folder_save(
    state: State<'_, AppState>,
    input: FolderSaveInput,
) -> Result<FolderSaveResult, AppError> {
    let pool = state.pool().await;
    folders::folder_save(&pool, input).await
}

#[tauri::command]
pub async fn documents_folder_delete(
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<FolderDeleteResult, AppError> {
    let pool = state.pool().await;
    folders::folder_delete(&pool, &input.workspace_id, &input.id).await
}

#[tauri::command]
pub async fn documents_items_move(
    state: State<'_, AppState>,
    input: ItemsMoveInput,
) -> Result<ItemsMoveResult, AppError> {
    let pool = state.pool().await;
    folders::items_move(&pool, input).await
}

#[tauri::command]
pub async fn documents_items_copy(
    state: State<'_, AppState>,
    input: ItemsCopyInput,
) -> Result<CopyResult, AppError> {
    let pool = state.pool().await;
    copy::items_copy(&pool, input).await
}

#[tauri::command]
pub async fn documents_folder_copy(
    state: State<'_, AppState>,
    input: FolderCopyInput,
) -> Result<CopyResult, AppError> {
    let pool = state.pool().await;
    copy::folder_copy(&pool, input).await
}

#[tauri::command]
pub async fn documents_folder_links(
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<Vec<DocumentLink>, AppError> {
    let pool = state.pool().await;
    documents::folder_links(&pool, &input.workspace_id, &input.id).await
}

#[tauri::command]
pub async fn documents_archive_list(
    state: State<'_, AppState>,
    input: ArchiveListInput,
) -> Result<Vec<ArchiveEntry>, AppError> {
    let pool = state.pool().await;
    archive::archive_list(&pool, input).await
}

#[tauri::command]
pub async fn documents_archive_copy(
    state: State<'_, AppState>,
    input: ArchiveCopyInput,
) -> Result<ArchiveCopyResult, AppError> {
    let pool = state.pool().await;
    archive::archive_copy(&pool, &state.attachments_dir, input, &RuleCategorizer).await
}

#[tauri::command]
pub async fn documents_folder_proposals_list(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<FolderProposal>, AppError> {
    let pool = state.pool().await;
    proposals::proposals_list(&pool, &input.workspace_id).await
}

#[tauri::command]
pub async fn documents_folder_proposals_apply(
    state: State<'_, AppState>,
    input: ProposalsApplyInput,
) -> Result<ProposalsApplyResult, AppError> {
    let pool = state.pool().await;
    proposals::proposals_apply(&pool, input).await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProposalsDismissInput {
    pub workspace_id: String,
    pub ids: Vec<String>,
}

#[tauri::command]
pub async fn documents_folder_proposals_dismiss(
    state: State<'_, AppState>,
    input: ProposalsDismissInput,
) -> Result<u32, AppError> {
    let pool = state.pool().await;
    proposals::proposals_dismiss(&pool, &input.workspace_id, &input.ids).await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetPreviewInput {
    pub workspace_id: String,
    pub id: String,
    pub sheet: Option<String>,
}

#[tauri::command]
pub async fn documents_sheet_preview(
    state: State<'_, AppState>,
    input: SheetPreviewInput,
) -> Result<crate::infrastructure::document_text::SheetPreview, AppError> {
    let pool = state.pool().await;
    documents::sheet_preview(&pool, &input.workspace_id, &input.id, input.sheet).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentTag {
    pub tag: String,
    pub count: i64,
}

#[tauri::command]
pub async fn documents_tags(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<DocumentTag>, AppError> {
    let pool = state.pool().await;
    Ok(documents::tags_list(&pool, &input.workspace_id)
        .await?
        .into_iter()
        .map(|(tag, count)| DocumentTag { tag, count })
        .collect())
}

#[tauri::command]
pub async fn documents_file_read(
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<DocumentFileContent, AppError> {
    let pool = state.pool().await;
    documents::file_read(&pool, &input.workspace_id, &input.id).await
}

#[tauri::command]
pub async fn documents_markdown_read(
    state: State<'_, AppState>,
    input: WorkspaceResourceInput,
) -> Result<MarkdownFile, AppError> {
    let pool = state.pool().await;
    markdown::read(&pool, &input.workspace_id, &input.id).await
}

#[tauri::command]
pub async fn documents_markdown_save(
    state: State<'_, AppState>,
    input: MarkdownSaveInput,
) -> Result<DocumentDetail, AppError> {
    let pool = state.pool().await;
    markdown::save(&pool, input).await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileOpenInput {
    pub workspace_id: String,
    /// None opens the library folder itself.
    pub id: Option<String>,
    /// Show the file in its folder instead of opening it.
    pub reveal: bool,
}

/// Opens a library copy with its default app, or shows it in the file manager.
#[tauri::command]
pub async fn documents_file_open(
    state: State<'_, AppState>,
    input: FileOpenInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    let path = match &input.id {
        Some(id) => documents::library_file_path(&pool, &input.workspace_id, id).await?,
        None => documents::require_library(&pool, &input.workspace_id).await?,
    };
    open_path(&path, input.id.is_some() && !input.reveal)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderOpenInput {
    pub workspace_id: String,
    pub folder_id: Option<String>,
    pub section: Option<String>,
}

/// Opens a document folder, a section, or the library in the file manager.
#[tauri::command]
pub async fn documents_folder_open(
    state: State<'_, AppState>,
    input: FolderOpenInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    let path = documents::library_folder_path(
        &pool,
        &input.workspace_id,
        input.folder_id.as_deref(),
        input.section.as_deref(),
    )
    .await?;
    open_folder(&path)
}

#[cfg(desktop)]
fn open_folder(path: &std::path::Path) -> Result<(), AppError> {
    // A folder named like a program (`x.app`) is shown, so macOS cannot launch it.
    let launches = crate::application::mail::is_executable_name(&path.to_string_lossy());
    super::mail::show_file(path, !launches)
}

#[cfg(not(desktop))]
fn open_folder(path: &std::path::Path) -> Result<(), AppError> {
    open_path(path, true)
}

#[cfg(desktop)]
fn open_path(path: &std::path::Path, open: bool) -> Result<(), AppError> {
    let name = path.to_string_lossy();
    // Programs and scripts are only ever shown, never launched.
    let open = open && !crate::application::mail::is_executable_name(&name);
    super::mail::show_file(path, open || path.is_dir())
}

#[cfg(not(desktop))]
fn open_path(_path: &std::path::Path, _open: bool) -> Result<(), AppError> {
    Err(AppError::Unavailable(
        "opening files is only available on desktop".into(),
    ))
}

/// Native folder picker; None when the user cancels.
#[tauri::command]
pub async fn documents_pick_folder(app: AppHandle) -> Result<Option<String>, AppError> {
    pick_folder(app).await
}

#[cfg(desktop)]
async fn pick_folder(app: AppHandle) -> Result<Option<String>, AppError> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().pick_folder(move |folder| {
        let _ = tx.send(folder);
    });
    let folder = rx
        .await
        .map_err(|_| AppError::Unavailable("folder picker closed".into()))?;
    Ok(folder
        .and_then(|f| f.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned()))
}

#[cfg(not(desktop))]
async fn pick_folder(_app: AppHandle) -> Result<Option<String>, AppError> {
    Err(AppError::Unavailable(
        "folder picking is only available on desktop".into(),
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiExportInput {
    pub workspace_id: String,
    pub only_needs_review: bool,
}

#[tauri::command]
pub async fn documents_ai_export(
    state: State<'_, AppState>,
    input: AiExportInput,
) -> Result<export::ExportResult, AppError> {
    let pool = state.pool().await;
    export::export_manifest(&pool, &input.workspace_id, input.only_needs_review).await
}

#[tauri::command]
pub async fn documents_ai_import(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<export::ApplyResult, AppError> {
    let pool = state.pool().await;
    export::import_categorization(&pool, &input.workspace_id).await
}

// ---------------------------------------------------------------------------
// AI agent (the user's Claude Code CLI)
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn documents_agent_settings_get(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<agent::AgentSettings, AppError> {
    let pool = state.pool().await;
    agent::settings_get(&pool, &input.workspace_id).await
}

#[tauri::command]
pub async fn documents_agent_settings_save(
    state: State<'_, AppState>,
    input: agent::AgentSettingsInput,
) -> Result<agent::AgentSettings, AppError> {
    let pool = state.pool().await;
    agent::settings_save(&pool, input).await
}

/// Finds the CLI and reads its version; sends nothing to a model.
#[tauri::command]
pub async fn documents_agent_status(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<agent::AgentStatus, AppError> {
    let pool = state.pool().await;
    let settings = agent::settings_get(&pool, &input.workspace_id).await?;
    Ok(agent::status(&settings).await)
}

/// One tiny request with the configured model.
#[tauri::command]
pub async fn documents_agent_test(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<agent::AgentTestResult, AppError> {
    let pool = state.pool().await;
    let settings = agent::settings_get(&pool, &input.workspace_id).await?;
    let runner = agent::ClaudeCliRunner::from_settings(&settings)?;
    agent::test_connection(&runner).await
}

#[tauri::command]
pub async fn documents_agent_run(
    app: AppHandle,
    state: State<'_, AppState>,
    input: agent::AgentRunInput,
) -> Result<agent::AgentRunResult, AppError> {
    let pool = state.pool().await;
    let settings = agent::settings_get(&pool, &input.workspace_id).await?;
    let runner = agent::ClaudeCliRunner::from_settings(&settings)?;
    let progress = move |update: agent::AgentProgress| {
        let _ = app.emit("documents://agent-progress", update);
    };
    agent::run(&pool, &input, &runner, &progress).await
}

#[tauri::command]
pub async fn documents_agent_cancel(input: WorkspaceIdInput) -> Result<(), AppError> {
    agent::cancel(&input.workspace_id);
    Ok(())
}

/// The agent run in progress for this workspace, if any.
#[tauri::command]
pub async fn documents_agent_current(
    input: WorkspaceIdInput,
) -> Result<Option<agent::AgentProgress>, AppError> {
    Ok(agent::current(&input.workspace_id))
}
