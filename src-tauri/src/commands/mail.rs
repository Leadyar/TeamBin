use crate::application::mail::{
    self, is_executable_name, MailAccount, MailAttachmentInput, MailAttachmentSaveInput,
    MailBodyInput, MailInboxInput,
};
use crate::domain::types::WorkspaceIdInput;
use crate::error::AppError;
use crate::infrastructure::activesync_mail::{MailAttachmentData, MailBody, MailInbox};
use crate::state::AppState;
use serde::Serialize;
use tauri::{AppHandle, Manager, State};

#[tauri::command]
pub async fn mail_accounts(
    state: State<'_, AppState>,
    input: WorkspaceIdInput,
) -> Result<Vec<MailAccount>, AppError> {
    let pool = state.pool().await;
    mail::mail_accounts(&pool, &input.workspace_id).await
}

#[tauri::command]
pub async fn mail_inbox(
    state: State<'_, AppState>,
    input: MailInboxInput,
) -> Result<MailInbox, AppError> {
    let pool = state.pool().await;
    mail::mail_inbox(
        &pool,
        &state.http_client,
        state.credential_store.as_ref(),
        input,
    )
    .await
}

#[tauri::command]
pub async fn mail_message_body(
    state: State<'_, AppState>,
    input: MailBodyInput,
) -> Result<MailBody, AppError> {
    let pool = state.pool().await;
    mail::mail_message_body(
        &pool,
        &state.http_client,
        state.credential_store.as_ref(),
        input,
    )
    .await
}

#[tauri::command]
pub async fn mail_attachment_data(
    state: State<'_, AppState>,
    input: MailAttachmentInput,
) -> Result<MailAttachmentData, AppError> {
    let pool = state.pool().await;
    mail::mail_attachment_data(
        &pool,
        &state.http_client,
        state.credential_store.as_ref(),
        input,
    )
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedAttachment {
    pub path: String,
    /// False when the file was only shown in its folder (always for programs and scripts).
    pub opened: bool,
}

/// Saves an attachment to Downloads, then opens it or shows it in its folder.
#[tauri::command]
pub async fn mail_attachment_save(
    app: AppHandle,
    state: State<'_, AppState>,
    input: MailAttachmentSaveInput,
) -> Result<SavedAttachment, AppError> {
    let folder = app
        .path()
        .download_dir()
        .map_err(|err| AppError::Path(err.to_string()))?;
    let pool = state.pool().await;
    let path = mail::mail_attachment_save(
        &pool,
        &state.http_client,
        state.credential_store.as_ref(),
        &input,
        &folder,
    )
    .await?;
    let open = input.open && !is_executable_name(&path.to_string_lossy());
    show_file(&path, open)?;
    Ok(SavedAttachment {
        path: path.to_string_lossy().into_owned(),
        opened: open,
    })
}

/// Opens a file with its default app, or reveals it in the file manager.
pub(super) fn show_file(path: &std::path::Path, open: bool) -> Result<(), AppError> {
    let failed = |err: std::io::Error| AppError::Unavailable(format!("failed to open file: {err}"));
    #[cfg(target_os = "macos")]
    {
        let mut command = std::process::Command::new("open");
        if !open {
            command.arg("-R");
        }
        command.arg(path).spawn().map_err(failed)?;
    }
    #[cfg(target_os = "windows")]
    {
        if open {
            std::process::Command::new("explorer")
                .arg(path)
                .spawn()
                .map_err(failed)?;
        } else {
            std::process::Command::new("explorer")
                .arg(format!("/select,{}", path.display()))
                .spawn()
                .map_err(failed)?;
        }
    }
    #[cfg(target_os = "linux")]
    {
        let target = if open {
            path.to_path_buf()
        } else {
            path.parent().map(|p| p.to_path_buf()).unwrap_or_default()
        };
        std::process::Command::new("xdg-open")
            .arg(target)
            .spawn()
            .map_err(failed)?;
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        let _ = (path, open, failed);
    }
    Ok(())
}
