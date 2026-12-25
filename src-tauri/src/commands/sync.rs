use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::application::sync as sync_service;
use crate::domain::sync::{
    SyncP2pConfigInput, SyncPairAcceptResult, SyncPeerView, SyncPreviewReport,
    SyncRelayConfigInput, SyncStatusSnapshot,
};
use crate::error::AppError;
use crate::state::AppState;

/// Called once per applied page of remote changes, which can be many times per
/// second during a first sync. Bursts are coalesced into one UI refresh and
/// notification reconcile shortly after they stop.
pub(crate) fn build_sync_applied_callback(app: AppHandle) -> Arc<dyn Fn() + Send + Sync> {
    let scheduled = Arc::new(AtomicBool::new(false));
    Arc::new(move || {
        if scheduled.swap(true, Ordering::SeqCst) {
            return;
        }
        let scheduled = scheduled.clone();
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(400)).await;
            scheduled.store(false, Ordering::SeqCst);
            let state = app.state::<AppState>();
            let pool = state.pool().await;
            let _ = app.emit("sync://updated", ());
            let _ = crate::application::notifications::reconcile_calendar_meeting_notifications(
                &pool, None,
            )
            .await;
            state.notification_notify.notify_one();
            let _ = app.emit("teambin://notifications-updated", ());
            if let Ok(snapshot) = sync_service::get_sync_status(&pool, &state.sync_runtime).await {
                let _ = app.emit("sync://status-changed", &snapshot);
            }
        });
    })
}

#[tauri::command]
pub async fn sync_status_get(state: State<'_, AppState>) -> Result<SyncStatusSnapshot, AppError> {
    let pool = state.pool().await;
    sync_service::get_sync_status(&pool, &state.sync_runtime).await
}

#[tauri::command]
pub async fn sync_peers_list(state: State<'_, AppState>) -> Result<Vec<SyncPeerView>, AppError> {
    let pool = state.pool().await;
    sync_service::list_sync_peers(&pool, &state.sync_runtime).await
}

#[tauri::command]
pub async fn sync_now(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<SyncStatusSnapshot, AppError> {
    let pool = state.pool().await;
    let applied = sync_service::run_sync_cycle_with_progress(
        &pool,
        &state.http_client,
        &state.sync_runtime,
        |progress| {
            let _ = app.emit("sync://progress", &progress);
        },
    )
    .await?;
    let snapshot = sync_service::get_sync_status(&pool, &state.sync_runtime).await?;
    let _ = app.emit("sync://status-changed", &snapshot);
    if applied {
        let _ = app.emit("sync://updated", ());
    }
    Ok(snapshot)
}

#[tauri::command]
pub async fn sync_pair_create(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<String, AppError> {
    let pool = state.pool().await;
    let on_applied = build_sync_applied_callback(app);
    // The code contains this device's address, so the listener has to run first.
    let _network = sync_service::hold_sync_network(
        &pool,
        &state.sync_runtime,
        &state.sync_notify,
        &on_applied,
    )
    .await;
    sync_service::create_pairing_bundle(&pool, &state.sync_runtime).await
}

#[tauri::command]
pub async fn sync_pair_accept(
    app: AppHandle,
    state: State<'_, AppState>,
    code: String,
) -> Result<SyncPairAcceptResult, AppError> {
    let pool = state.pool().await;
    let bundle = sync_service::accept_pairing_bundle(&pool, &code).await?;
    let on_applied = build_sync_applied_callback(app.clone());
    let network = sync_service::hold_sync_network(
        &pool,
        &state.sync_runtime,
        &state.sync_notify,
        &on_applied,
    )
    .await;
    // Pairing succeeds only when the other device confirmed the code;
    // otherwise neither side keeps a half-finished pairing.
    sync_service::complete_lan_pairing(&state.http_client, &pool, &state.sync_runtime, &bundle)
        .await?;
    drop(network);
    state.sync_notify.notify_one();
    let snapshot = sync_service::get_sync_status(&pool, &state.sync_runtime).await?;
    let _ = app.emit("sync://status-changed", &snapshot);
    Ok(SyncPairAcceptResult {
        paired_peer_id: bundle.device_id,
        snapshot,
    })
}

#[tauri::command]
pub async fn sync_device_rename(
    app: AppHandle,
    state: State<'_, AppState>,
    name: String,
) -> Result<SyncStatusSnapshot, AppError> {
    let pool = state.pool().await;
    sync_service::rename_this_device(&pool, &name).await?;
    // Push the new name to paired devices right away.
    state.sync_notify.notify_one();
    let snapshot = sync_service::get_sync_status(&pool, &state.sync_runtime).await?;
    let _ = app.emit("sync://status-changed", &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub async fn sync_preview_peer(
    state: State<'_, AppState>,
    peer_device_id: String,
) -> Result<SyncPreviewReport, AppError> {
    let pool = state.pool().await;
    sync_service::preview_peer_sync(
        &state.http_client,
        &pool,
        &state.sync_runtime,
        &peer_device_id,
    )
    .await
}

#[tauri::command]
pub async fn sync_peer_revoke(
    app: AppHandle,
    state: State<'_, AppState>,
    peer_device_id: String,
) -> Result<SyncStatusSnapshot, AppError> {
    let pool = state.pool().await;
    sync_service::revoke_sync_peer(&pool, &peer_device_id).await?;
    {
        let mut rt = state.sync_runtime.write().await;
        rt.p2p_connections.remove(&peer_device_id);
        rt.online_p2p_peers.remove(&peer_device_id);
        rt.online_lan_peers.remove(&peer_device_id);
    }
    let on_applied = build_sync_applied_callback(app.clone());
    sync_service::reconcile_sync_network(
        &pool,
        &state.sync_runtime,
        &state.sync_notify,
        &on_applied,
    )
    .await?;
    let snapshot = sync_service::get_sync_status(&pool, &state.sync_runtime).await?;
    let _ = app.emit("sync://status-changed", &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub async fn sync_relay_config_save(
    app: AppHandle,
    state: State<'_, AppState>,
    input: SyncRelayConfigInput,
) -> Result<SyncStatusSnapshot, AppError> {
    let pool = state.pool().await;
    sync_service::save_relay_configuration(&pool, input).await?;
    state.sync_notify.notify_one();
    let snapshot = sync_service::get_sync_status(&pool, &state.sync_runtime).await?;
    let _ = app.emit("sync://status-changed", &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub async fn sync_p2p_config_save(
    app: AppHandle,
    state: State<'_, AppState>,
    input: SyncP2pConfigInput,
) -> Result<SyncStatusSnapshot, AppError> {
    let pool = state.pool().await;
    sync_service::save_p2p_configuration(&pool, &state.sync_runtime, input).await?;
    let on_applied = build_sync_applied_callback(app.clone());
    sync_service::reconcile_sync_network(
        &pool,
        &state.sync_runtime,
        &state.sync_notify,
        &on_applied,
    )
    .await?;
    state.sync_notify.notify_one();
    let snapshot = sync_service::get_sync_status(&pool, &state.sync_runtime).await?;
    let _ = app.emit("sync://status-changed", &snapshot);
    Ok(snapshot)
}
