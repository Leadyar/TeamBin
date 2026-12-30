use serde::Serialize;
use tauri::{ipc::Channel, AppHandle, State};

use crate::application::updates::UpdateChannel;
use crate::error::AppError;
use crate::state::AppState;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub notes: String,
    pub url: String,
}

/// Asks GitHub for a newer release of the channel and keeps it for `update_install`.
#[cfg(desktop)]
#[tauri::command]
pub async fn update_check(
    app: AppHandle,
    state: State<'_, AppState>,
    channel: UpdateChannel,
) -> Result<Option<UpdateInfo>, AppError> {
    use crate::application::updates::{failed, fetch_releases, newest_release};
    use tauri_plugin_updater::UpdaterExt;

    const FAILED: &str = "errors.invalid.updateCheckFailed";
    let releases = fetch_releases(&state.http_client)
        .await
        .map_err(|error| failed(FAILED, error))?;
    let mut pending = state.pending_update.lock().await;
    *pending = None;
    let Some(release) = newest_release(releases, channel, &app.package_info().version) else {
        return Ok(None);
    };
    let manifest = release
        .manifest_url()
        .unwrap_or_default()
        .parse()
        .map_err(|error| failed(FAILED, error))?;
    let updater = app
        .updater_builder()
        .endpoints(vec![manifest])
        .and_then(|builder| builder.build())
        .map_err(|error| failed(FAILED, error))?;
    let update = tokio::time::timeout(std::time::Duration::from_secs(30), updater.check())
        .await
        .map_err(|error| failed(FAILED, error))?
        .map_err(|error| failed(FAILED, error))?;
    let info = update.as_ref().map(|update| UpdateInfo {
        version: update.version.clone(),
        notes: release.notes(),
        url: release.html_url.clone(),
    });
    *pending = update;
    Ok(info)
}

/// Downloads the update found by `update_check`, checks its signature,
/// installs it, and starts the new version. Sends the percentage while it loads.
#[cfg(desktop)]
#[tauri::command]
pub async fn update_install(
    app: AppHandle,
    state: State<'_, AppState>,
    version: String,
    on_progress: Channel<u8>,
) -> Result<(), AppError> {
    use crate::application::updates::failed;

    const FAILED: &str = "errors.invalid.updateInstallFailed";
    // Held to the end, so a second click or a check cannot get in between.
    let pending = state.pending_update.lock().await;
    let update = pending
        .as_ref()
        .filter(|update| update.version == version)
        .ok_or_else(|| failed(FAILED, "the update was not checked first"))?;
    let (mut loaded, mut shown) = (0u64, 0u8);
    let bytes = update
        .download(
            |chunk, total| {
                loaded += chunk as u64;
                let percent = total.map_or(0, |total| (loaded * 100 / total.max(1)).min(100) as u8);
                if percent > shown {
                    shown = percent;
                    let _ = on_progress.send(percent);
                }
            },
            || {},
        )
        .await
        .map_err(|error| failed(FAILED, error))?;
    // On Windows this starts the installer and ends the app; the installer
    // opens the new version.
    update
        .install(bytes)
        .map_err(|error| failed(FAILED, error))?;
    state.release_data().await;
    app.request_restart();
    Ok(())
}

#[cfg(not(desktop))]
#[tauri::command]
pub async fn update_check(_channel: UpdateChannel) -> Result<Option<UpdateInfo>, AppError> {
    Ok(None)
}

#[cfg(not(desktop))]
#[tauri::command]
pub async fn update_install(_version: String, _on_progress: Channel<u8>) -> Result<(), AppError> {
    Err(AppError::invalid("errors.invalid.updateInstallFailed"))
}
