use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use chrono::Utc;
use sqlx::SqlitePool;
use tokio::sync::{Notify, OwnedMutexGuard, RwLock};

use crate::domain::sync::{
    SyncConnectionMode, SyncP2pConfigInput, SyncP2pMode, SyncPairingBundle, SyncPeerView,
    SyncPreviewReport, SyncProgressEvent, SyncRelayConfigInput, SyncStatusSnapshot,
};
use crate::error::AppError;
use crate::infrastructure::crypto::generate_random_key;
use crate::infrastructure::sync::{
    backfill_existing_rows_for_sync, decode_hex_key, encode_hex, ensure_device_identity,
    ensure_peer_push_cursor, get_relay_credentials, list_peers, pending_changes_count,
    prune_expired_pending_pairings, prune_synced_changelog, refresh_peer_name, rename_device,
    revoke_peer, save_p2p_mode, save_pending_pairing_secret, save_relay_config,
    sync_network_needed, update_peer_sync_progress, upsert_peer,
};
use crate::infrastructure::sync_p2p::{
    exchange_with_p2p_peer, fetch_p2p_sync_preview, send_pair_hello_to_p2p_peer,
    start_p2p_sync_service, stop_p2p_sync_service,
};
use crate::infrastructure::sync_transport::{
    detect_lan_ipv4_candidates, exchange_with_lan_peer, fetch_lan_sync_preview, pull_from_relay,
    push_to_relay, send_pair_hello_to_lan_peer, start_lan_sync_services, stop_lan_sync_services,
    ExchangeOutcome, SyncRuntimeState,
};

const MAX_PAGES_PER_CYCLE: usize = 50;
const LAN_ACTIVE_TIMEOUT: Duration = Duration::from_secs(5);
const LAN_FALLBACK_PROBE_TIMEOUT: Duration = Duration::from_millis(1500);

/// Runs the LAN and P2P services only while this device has someone to sync
/// with, so an installation that never pairs stays silent on the network. Safe
/// to call at any time; does nothing while a pairing holds the services.
pub async fn reconcile_sync_network(
    pool: &SqlitePool,
    runtime: &Arc<RwLock<SyncRuntimeState>>,
    sync_notify: &Arc<Notify>,
    on_remote_applied: &Arc<dyn Fn() + Send + Sync>,
) -> Result<(), AppError> {
    let lock = runtime.read().await.network_lock.clone();
    let Ok(_guard) = lock.try_lock() else {
        return Ok(());
    };
    if sync_network_needed(pool).await? {
        start_sync_network(pool, runtime, sync_notify, on_remote_applied).await;
    } else {
        stop_lan_sync_services(runtime).await;
        stop_p2p_sync_service(runtime).await;
    }
    Ok(())
}

/// Starts the services for a pairing. They keep running at least until the
/// guard is dropped; after that `reconcile_sync_network` decides.
pub async fn hold_sync_network(
    pool: &SqlitePool,
    runtime: &Arc<RwLock<SyncRuntimeState>>,
    sync_notify: &Arc<Notify>,
    on_remote_applied: &Arc<dyn Fn() + Send + Sync>,
) -> OwnedMutexGuard<()> {
    let lock = runtime.read().await.network_lock.clone();
    let guard = lock.lock_owned().await;
    start_sync_network(pool, runtime, sync_notify, on_remote_applied).await;
    guard
}

async fn start_sync_network(
    pool: &SqlitePool,
    runtime: &Arc<RwLock<SyncRuntimeState>>,
    sync_notify: &Arc<Notify>,
    on_remote_applied: &Arc<dyn Fn() + Send + Sync>,
) {
    let (lan_running, p2p_running) = {
        let rt = runtime.read().await;
        (rt.lan_port.is_some(), rt.p2p_endpoint.is_some())
    };
    if !lan_running {
        start_lan_sync_services(
            pool.clone(),
            runtime.clone(),
            sync_notify.clone(),
            on_remote_applied.clone(),
        )
        .await;
    }
    if !p2p_running {
        start_p2p_sync_service(
            pool.clone(),
            runtime.clone(),
            sync_notify.clone(),
            on_remote_applied.clone(),
        )
        .await;
    }
}

fn derive_connection_mode(
    rt: &SyncRuntimeState,
    online_lan_count: usize,
    online_p2p_paths: &HashMap<String, String>,
    relay_configured: bool,
    force_error: bool,
) -> SyncConnectionMode {
    if rt.mode == SyncConnectionMode::Syncing {
        SyncConnectionMode::Syncing
    } else if online_lan_count > 0 {
        SyncConnectionMode::Lan
    } else if online_p2p_paths.values().any(|p| p == "direct") {
        SyncConnectionMode::P2pDirect
    } else if !online_p2p_paths.is_empty() {
        SyncConnectionMode::P2pRelay
    } else if relay_configured {
        SyncConnectionMode::Relay
    } else if force_error || rt.last_error.is_some() {
        SyncConnectionMode::Error
    } else {
        SyncConnectionMode::Offline
    }
}

pub async fn get_sync_status(
    pool: &SqlitePool,
    runtime: &Arc<RwLock<SyncRuntimeState>>,
) -> Result<SyncStatusSnapshot, AppError> {
    let mut device = ensure_device_identity(pool, "TeamBin Device").await?;
    let (relay_url, relay_token) = get_relay_credentials(pool).await?;
    let relay_configured =
        relay_url.as_deref().is_some_and(|u| !u.is_empty()) && relay_token.is_some();
    let pending_count = pending_changes_count(pool).await?;

    let rt = runtime.read().await;
    device.lan_port = rt.lan_port;
    if let Some(ref ep_id) = rt.p2p_endpoint_id {
        device.p2p_endpoint_id = Some(ep_id.clone());
    }
    let online_lan_ids = rt.active_lan_peer_ids();
    let online_p2p_paths = rt.active_p2p_peer_paths();
    let mode = derive_connection_mode(
        &rt,
        online_lan_ids.len(),
        &online_p2p_paths,
        relay_configured,
        false,
    );
    let last_synced_at = rt.last_synced_at.clone();
    let last_error = rt.last_error.clone();
    drop(rt);

    let peers = list_peers(pool, &online_lan_ids, &online_p2p_paths, relay_configured).await?;
    // Persisted per-device times survive restarts and include syncs the other
    // device started; the newest one is this device's "last synced".
    let last_synced_at = peers
        .iter()
        .filter_map(|p| p.last_synced_at.clone())
        .chain(last_synced_at)
        .max_by(|a, b| {
            let parse = |s: &str| chrono::DateTime::parse_from_rfc3339(s).ok();
            parse(a).cmp(&parse(b))
        });

    Ok(SyncStatusSnapshot {
        mode,
        pending_count,
        last_synced_at,
        last_error,
        device,
        peers,
    })
}

pub async fn list_sync_peers(
    pool: &SqlitePool,
    runtime: &Arc<RwLock<SyncRuntimeState>>,
) -> Result<Vec<SyncPeerView>, AppError> {
    let (relay_url, relay_token) = get_relay_credentials(pool).await?;
    let relay_configured =
        relay_url.as_deref().is_some_and(|u| !u.is_empty()) && relay_token.is_some();
    let rt = runtime.read().await;
    let online_lan_ids = rt.active_lan_peer_ids();
    let online_p2p_paths = rt.active_p2p_peer_paths();
    drop(rt);
    list_peers(pool, &online_lan_ids, &online_p2p_paths, relay_configured).await
}

pub async fn create_pairing_bundle(
    pool: &SqlitePool,
    runtime: &Arc<RwLock<SyncRuntimeState>>,
) -> Result<String, AppError> {
    let _ = backfill_existing_rows_for_sync(pool).await?;
    let device = ensure_device_identity(pool, "TeamBin Device").await?;
    let (relay_url, _) = get_relay_credentials(pool).await?;
    let rt = runtime.read().await;
    let lan_port = rt.lan_port;
    let lan_urls: Vec<String> = match lan_port {
        Some(port) if port > 0 => detect_lan_ipv4_candidates()
            .into_iter()
            .map(|ip| format!("http://{ip}:{port}"))
            .collect(),
        _ => Vec::new(),
    };
    let lan_url = lan_urls.first().cloned();
    let p2p_endpoint_id = rt.p2p_endpoint_id.clone().or(device.p2p_endpoint_id);
    drop(rt);

    let key = generate_random_key()?;
    let shared_secret_hex = encode_hex(&key);
    prune_expired_pending_pairings(pool).await?;
    save_pending_pairing_secret(pool, &shared_secret_hex).await?;
    let bundle = SyncPairingBundle {
        device_id: device.device_id,
        device_name: device.device_name,
        platform: device.platform,
        lan_url,
        lan_urls,
        p2p_endpoint_id,
        relay_url,
        shared_secret_hex,
    };
    let json = serde_json::to_vec(&bundle).map_err(|e| AppError::InvalidInput(e.to_string()))?;
    Ok(format!("TPSYNC1:{}", B64.encode(json)))
}

pub async fn accept_pairing_bundle(
    pool: &SqlitePool,
    code_or_json: &str,
) -> Result<SyncPairingBundle, AppError> {
    let trimmed = code_or_json.trim();
    let bundle: SyncPairingBundle = if let Some(b64) = trimmed.strip_prefix("TPSYNC1:") {
        let bytes = B64
            .decode(b64.trim().as_bytes())
            .map_err(|_| AppError::invalid("errors.invalid.pairingCode"))?;
        serde_json::from_slice(&bytes)
            .map_err(|e| AppError::InvalidInput(format!("invalid pairing bundle: {e}")))?
    } else {
        serde_json::from_str(trimmed)
            .map_err(|e| AppError::InvalidInput(format!("invalid pairing JSON: {e}")))?
    };

    let _ = decode_hex_key(&bundle.shared_secret_hex)?;
    let _ = backfill_existing_rows_for_sync(pool).await?;
    let self_device = ensure_device_identity(pool, "TeamBin Device").await?;
    if bundle.device_id == self_device.device_id {
        return Err(AppError::invalid("errors.invalid.pairWithSelf"));
    }

    // The device is saved only after the other side confirms the code
    // (`complete_lan_pairing`), so a failed attempt leaves nothing half-paired.
    Ok(bundle)
}

/// Renames this device; paired devices see the new name after the next sync.
pub async fn rename_this_device(pool: &SqlitePool, name: &str) -> Result<String, AppError> {
    rename_device(pool, name).await
}

pub async fn complete_lan_pairing(
    http_client: &reqwest::Client,
    pool: &SqlitePool,
    runtime: &Arc<RwLock<SyncRuntimeState>>,
    bundle: &SyncPairingBundle,
) -> Result<(), AppError> {
    let mut candidates = Vec::new();
    {
        let rt = runtime.read().await;
        if let Some(ep) = rt.online_lan_peers.get(&bundle.device_id) {
            candidates.push(ep.url.clone());
        }
    }
    for url in &bundle.lan_urls {
        if !candidates.contains(url) {
            candidates.push(url.clone());
        }
    }
    if let Some(ref lan_url) = bundle.lan_url {
        if !candidates.contains(lan_url) {
            candidates.push(lan_url.clone());
        }
    }

    let mut last_err = None;
    for url in candidates {
        match send_pair_hello_to_lan_peer(
            http_client,
            pool,
            runtime,
            &url,
            &bundle.shared_secret_hex,
        )
        .await
        {
            Ok(()) => {
                let _ = upsert_peer(
                    pool,
                    &bundle.device_id,
                    &bundle.device_name,
                    &bundle.platform,
                    &bundle.shared_secret_hex,
                    Some(&url),
                    bundle.p2p_endpoint_id.as_deref(),
                )
                .await;
                return Ok(());
            }
            // The device answered and refused the code: other addresses
            // would get the same answer.
            Err(err @ AppError::Localized(_)) => return Err(err),
            Err(err) => {
                last_err = Some(err);
            }
        }
    }

    // Fallback to direct Internet P2P handshake when peers are on different networks
    if let Some(ref peer_ep_id) = bundle.p2p_endpoint_id {
        let p2p_ready = {
            let rt = runtime.read().await;
            rt.p2p_endpoint.is_some() && rt.p2p_mode != SyncP2pMode::Disabled
        };
        if p2p_ready {
            match send_pair_hello_to_p2p_peer(
                pool,
                runtime,
                &bundle.device_id,
                peer_ep_id,
                &bundle.shared_secret_hex,
            )
            .await
            {
                Ok(_) => {
                    upsert_peer(
                        pool,
                        &bundle.device_id,
                        &bundle.device_name,
                        &bundle.platform,
                        &bundle.shared_secret_hex,
                        None,
                        Some(peer_ep_id),
                    )
                    .await?;
                    return Ok(());
                }
                Err(err) => last_err = Some(err),
            }
        }
    }

    Err(last_err.unwrap_or_else(|| {
        AppError::Unavailable("peer is not reachable over LAN or P2P".to_string())
    }))
}

pub async fn preview_peer_sync(
    http_client: &reqwest::Client,
    pool: &SqlitePool,
    runtime: &Arc<RwLock<SyncRuntimeState>>,
    peer_device_id: &str,
) -> Result<SyncPreviewReport, AppError> {
    let (online_ids, active_endpoints, online_p2p_paths, p2p_ready) = {
        let rt = runtime.read().await;
        (
            rt.active_lan_peer_ids(),
            rt.active_lan_endpoints()
                .into_iter()
                .collect::<HashMap<String, String>>(),
            rt.active_p2p_peer_paths(),
            rt.p2p_endpoint.is_some() && rt.p2p_mode != SyncP2pMode::Disabled,
        )
    };

    let peers = list_peers(pool, &online_ids, &online_p2p_paths, false).await?;
    let peer = peers
        .into_iter()
        .find(|p| p.peer_device_id == peer_device_id)
        .ok_or_else(|| AppError::not_found("paired device", peer_device_id))?;

    let mut lan_err = None;
    if let Some(url) = active_endpoints
        .get(&peer.peer_device_id)
        .cloned()
        .or_else(|| peer.last_lan_url.clone())
    {
        match fetch_lan_sync_preview(
            http_client,
            pool,
            runtime,
            &peer.peer_device_id,
            &url,
            peer.last_pulled_seq,
        )
        .await
        {
            Ok(report) => return Ok(report),
            Err(err) => lan_err = Some(err),
        }
    }

    if p2p_ready {
        if let Some(ref peer_ep_id) = peer.p2p_endpoint_id {
            return fetch_p2p_sync_preview(
                pool,
                runtime,
                &peer.peer_device_id,
                peer_ep_id,
                peer.last_pulled_seq,
            )
            .await;
        }
    }

    Err(lan_err.unwrap_or_else(|| {
        AppError::Unavailable("peer LAN or P2P endpoint is not available".to_string())
    }))
}

pub async fn revoke_sync_peer(pool: &SqlitePool, peer_device_id: &str) -> Result<(), AppError> {
    revoke_peer(pool, peer_device_id).await
}

pub async fn save_relay_configuration(
    pool: &SqlitePool,
    input: SyncRelayConfigInput,
) -> Result<(), AppError> {
    save_relay_config(
        pool,
        input.relay_url.as_deref(),
        input.relay_token.as_deref(),
    )
    .await
}

pub async fn save_p2p_configuration(
    pool: &SqlitePool,
    runtime: &Arc<RwLock<SyncRuntimeState>>,
    input: SyncP2pConfigInput,
) -> Result<(), AppError> {
    let lock = runtime.read().await.network_lock.clone();
    let _guard = lock.lock_owned().await;
    save_p2p_mode(pool, input.p2p_mode).await?;
    // A running endpoint keeps the mode it was bound with.
    stop_p2p_sync_service(runtime).await;
    let mut rt = runtime.write().await;
    rt.p2p_mode = input.p2p_mode;
    Ok(())
}

async fn apply_exchange_outcome(
    pool: &SqlitePool,
    peer_device_id: &str,
    lan_url_opt: Option<&str>,
    outcome: &ExchangeOutcome,
    cur_pulled: &mut i64,
    cur_pushed: &mut i64,
) -> Result<(usize, bool), AppError> {
    let pulled_next = if outcome.incoming_batch.max_seq > *cur_pulled {
        *cur_pulled = outcome.incoming_batch.max_seq;
        Some(*cur_pulled)
    } else {
        None
    };
    let pushed_next = if outcome.outgoing_max_seq > *cur_pushed {
        *cur_pushed = outcome.outgoing_max_seq;
        Some(*cur_pushed)
    } else {
        None
    };
    update_peer_sync_progress(pool, peer_device_id, pulled_next, pushed_next, lan_url_opt).await?;
    // Keep exchanging while either side still has queued changes. After data
    // arrives, one more round acknowledges it so the peer can clear its queue.
    let more_outgoing: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM sync_changelog WHERE seq > ?)")
            .bind(*cur_pushed)
            .fetch_one(pool)
            .await?;
    let has_more = pulled_next.is_some() || more_outgoing;
    Ok((outcome.applied_total, has_more))
}

/// Runs a single hybrid sync cycle: prefers active LAN peers first, then
/// direct/hole-punched Internet P2P (`iroh`), and finally optional Cloud Relay.
/// Returns `true` if any remote changes were applied locally.
#[cfg(test)]
pub async fn run_sync_cycle(
    pool: &SqlitePool,
    http_client: &reqwest::Client,
    runtime: &Arc<RwLock<SyncRuntimeState>>,
) -> Result<bool, AppError> {
    run_sync_cycle_with_progress(pool, http_client, runtime, |_| {}).await
}

pub async fn run_sync_cycle_with_progress<F>(
    pool: &SqlitePool,
    http_client: &reqwest::Client,
    runtime: &Arc<RwLock<SyncRuntimeState>>,
    on_progress: F,
) -> Result<bool, AppError>
where
    F: Fn(SyncProgressEvent),
{
    {
        let mut rt = runtime.write().await;
        rt.mode = SyncConnectionMode::Syncing;
        rt.last_error = None;
    }

    let mut applied_any = false;
    let mut reached_any = false;
    let mut last_err: Option<String> = None;
    // An unreachable device is just offline (phone asleep, other network);
    // only failures from a device that answered count as sync errors.
    fn note_error(err: &AppError, last_err: &mut Option<String>) {
        if !matches!(err, AppError::Unavailable(_)) {
            *last_err = Some(err.to_string());
        }
    }

    let _ = backfill_existing_rows_for_sync(pool).await;
    let (relay_url, relay_token) = get_relay_credentials(pool).await?;
    let relay_creds = match (relay_url.as_deref(), relay_token.as_deref()) {
        (Some(u), Some(t)) if !u.is_empty() && !t.is_empty() => {
            Some((u.to_string(), t.to_string()))
        }
        _ => None,
    };

    let (active_endpoints, online_p2p_paths, p2p_ready, peers) = {
        let rt = runtime.read().await;
        let online_ids = rt.active_lan_peer_ids();
        let endpoints: HashMap<String, String> = rt.active_lan_endpoints().into_iter().collect();
        let p2p_paths = rt.active_p2p_peer_paths();
        let p2p_ready = rt.p2p_endpoint.is_some() && rt.p2p_mode != SyncP2pMode::Disabled;
        drop(rt);
        let peers = list_peers(pool, &online_ids, &p2p_paths, relay_creds.is_some()).await?;
        (endpoints, p2p_paths, p2p_ready, peers)
    };
    let _ = online_p2p_paths;

    for peer in peers {
        on_progress(SyncProgressEvent {
            stage: "connecting".to_string(),
            peer_name: Some(peer.peer_name.clone()),
            processed: 0,
            total: 0,
            percent: 15,
            message: format!("Connecting to {}...", peer.peer_name),
        });

        let active_lan_url = active_endpoints.get(&peer.peer_device_id).cloned();
        let (lan_url_opt, lan_timeout) = match active_lan_url {
            Some(url) => (Some(url), LAN_ACTIVE_TIMEOUT),
            None => (peer.last_lan_url.clone(), LAN_FALLBACK_PROBE_TIMEOUT),
        };

        let mut synced_via_lan = false;
        let mut cur_pulled = peer.last_pulled_seq;
        // A peer behind the cleared part of the queue gets a snapshot queued.
        let mut cur_pushed = ensure_peer_push_cursor(pool, &peer.peer_device_id)
            .await?
            .max(peer.last_pushed_seq);
        let mut total_applied = 0usize;

        // Tier 1: Direct Local LAN
        if let Some(url) = lan_url_opt {
            for _page in 0..MAX_PAGES_PER_CYCLE {
                on_progress(SyncProgressEvent {
                    stage: "pulling".to_string(),
                    peer_name: Some(peer.peer_name.clone()),
                    processed: total_applied,
                    total: total_applied,
                    percent: 50,
                    message: format!("Syncing data with {}...", peer.peer_name),
                });
                match exchange_with_lan_peer(
                    http_client,
                    pool,
                    &peer.peer_device_id,
                    &url,
                    cur_pulled,
                    cur_pushed,
                    lan_timeout,
                )
                .await
                {
                    Ok(outcome) => {
                        synced_via_lan = true;
                        let _ = refresh_peer_name(
                            pool,
                            &peer.peer_device_id,
                            &outcome.incoming_batch.source_device_name,
                        )
                        .await;
                        let (applied_count, has_more) = apply_exchange_outcome(
                            pool,
                            &peer.peer_device_id,
                            Some(&url),
                            &outcome,
                            &mut cur_pulled,
                            &mut cur_pushed,
                        )
                        .await?;
                        total_applied += applied_count;
                        if applied_count > 0 {
                            applied_any = true;
                        }
                        if !has_more {
                            break;
                        }
                    }
                    Err(err) => {
                        let has_p2p = p2p_ready && peer.p2p_endpoint_id.is_some();
                        if !has_p2p && relay_creds.is_none() {
                            note_error(&err, &mut last_err);
                        }
                        break;
                    }
                }
            }
        }

        // Tier 2: Serverless Direct Internet P2P (iroh QUIC + hole-punching)
        let mut synced_via_p2p = false;
        if !synced_via_lan && p2p_ready {
            if let Some(ref peer_ep_id) = peer.p2p_endpoint_id {
                for _page in 0..MAX_PAGES_PER_CYCLE {
                    on_progress(SyncProgressEvent {
                        stage: "pulling".to_string(),
                        peer_name: Some(peer.peer_name.clone()),
                        processed: total_applied,
                        total: total_applied,
                        percent: 60,
                        message: format!("Syncing via P2P with {}...", peer.peer_name),
                    });
                    match exchange_with_p2p_peer(
                        pool,
                        runtime,
                        &peer.peer_device_id,
                        peer_ep_id,
                        cur_pulled,
                        cur_pushed,
                    )
                    .await
                    {
                        Ok((outcome, _path_kind)) => {
                            synced_via_p2p = true;
                            let _ = refresh_peer_name(
                                pool,
                                &peer.peer_device_id,
                                &outcome.incoming_batch.source_device_name,
                            )
                            .await;
                            let (applied_count, has_more) = apply_exchange_outcome(
                                pool,
                                &peer.peer_device_id,
                                None,
                                &outcome,
                                &mut cur_pulled,
                                &mut cur_pushed,
                            )
                            .await?;
                            total_applied += applied_count;
                            if applied_count > 0 {
                                applied_any = true;
                            }
                            if !has_more {
                                break;
                            }
                        }
                        Err(err) => {
                            if relay_creds.is_none() {
                                note_error(&err, &mut last_err);
                            }
                            break;
                        }
                    }
                }
            }
        }

        if synced_via_lan || synced_via_p2p {
            reached_any = true;
            on_progress(SyncProgressEvent {
                stage: "completed".to_string(),
                peer_name: Some(peer.peer_name.clone()),
                processed: total_applied,
                total: total_applied,
                percent: 100,
                message: format!(
                    "Synced with {} ({} changes applied)",
                    peer.peer_name, total_applied
                ),
            });
        }

        // Tier 3: Optional async Cloud Relay fallback
        if !synced_via_lan && !synced_via_p2p {
            if let Some((ref r_url, ref r_token)) = relay_creds {
                let mut pushed_seq = None;
                match push_to_relay(
                    http_client,
                    pool,
                    r_url,
                    r_token,
                    &peer.peer_device_id,
                    cur_pushed,
                )
                .await
                {
                    Ok(max_seq) if max_seq > cur_pushed => {
                        pushed_seq = Some(max_seq);
                    }
                    Ok(_) => {}
                    Err(err) => note_error(&err, &mut last_err),
                }

                match pull_from_relay(
                    http_client,
                    pool,
                    r_url,
                    r_token,
                    &peer.peer_device_id,
                    cur_pulled,
                )
                .await
                {
                    Ok((pulled_max, applied_count)) => {
                        reached_any = true;
                        if applied_count > 0 {
                            applied_any = true;
                        }
                        let pulled_seq = if pulled_max > cur_pulled {
                            Some(pulled_max)
                        } else {
                            None
                        };
                        update_peer_sync_progress(
                            pool,
                            &peer.peer_device_id,
                            pulled_seq,
                            pushed_seq,
                            None,
                        )
                        .await?;
                    }
                    Err(err) => note_error(&err, &mut last_err),
                }
            }
        }
    }

    // Clear everything all active peers have now received.
    if let Err(err) = prune_synced_changelog(pool).await {
        last_err.get_or_insert(err.to_string());
    }

    let now = Utc::now().to_rfc3339();
    {
        let mut rt = runtime.write().await;
        let online_ids = rt.active_lan_peer_ids();
        let p2p_paths = rt.active_p2p_peer_paths();
        rt.mode = SyncConnectionMode::Offline;
        if last_err.is_none() {
            // "Last synced" means data was actually exchanged with a device,
            // not merely that a cycle ran with nobody reachable.
            if reached_any {
                rt.last_synced_at = Some(now);
            }
            rt.mode = derive_connection_mode(
                &rt,
                online_ids.len(),
                &p2p_paths,
                relay_creds.is_some(),
                false,
            );
        } else {
            rt.last_error = last_err;
            rt.mode = derive_connection_mode(
                &rt,
                online_ids.len(),
                &p2p_paths,
                relay_creds.is_some(),
                true,
            );
        }
    }

    Ok(applied_any)
}
