use std::str::FromStr;
use std::sync::Arc;
use std::time::Duration;

use iroh::endpoint::{presets, Connection, RecvStream, SendStream};
use iroh::{Endpoint, EndpointAddr, EndpointId, SecretKey};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use tokio::sync::{Notify, RwLock};

use crate::domain::sync::{SyncP2pMode, SyncPreviewReport};
use crate::error::AppError;
use crate::infrastructure::sync::{get_p2p_identity, update_peer_p2p_path};
use crate::infrastructure::sync_transport::{
    build_pair_complete_request, complete_encrypted_exchange, decode_preview_response,
    prepare_encrypted_exchange, prepare_preview_request, process_encrypted_exchange,
    process_pair_complete, process_sync_preview, EncryptedExchangeRequest,
    EncryptedExchangeResponse, ExchangeOutcome, PairCompleteRequest, PreviewAuthRequest,
    SyncRuntimeState,
};

pub const P2P_SYNC_ALPN: &[u8] = b"/teambin/sync/1";
const MAX_P2P_FRAME_BYTES: usize = 16 * 1024 * 1024;
const P2P_CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const P2P_RPC_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum P2pWireRequest {
    PairComplete(PairCompleteRequest),
    Preview(PreviewAuthRequest),
    Exchange(EncryptedExchangeRequest),
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
enum P2pWireResponse {
    Ok { payload_json: String },
    Err { message: String },
}

async fn write_frame(send: &mut SendStream, payload: &[u8]) -> Result<(), AppError> {
    if payload.len() > MAX_P2P_FRAME_BYTES {
        return Err(AppError::InvalidInput(
            "P2P payload exceeds 16 MiB frame limit".to_string(),
        ));
    }
    let len = (payload.len() as u32).to_be_bytes();
    send.write_all(&len)
        .await
        .map_err(|e| AppError::Unavailable(format!("P2P write length failed: {e}")))?;
    send.write_all(payload)
        .await
        .map_err(|e| AppError::Unavailable(format!("P2P write payload failed: {e}")))?;
    send.finish()
        .map_err(|e| AppError::Unavailable(format!("P2P stream finish failed: {e}")))?;
    Ok(())
}

async fn read_frame(recv: &mut RecvStream) -> Result<Vec<u8>, AppError> {
    let mut len_buf = [0u8; 4];
    recv.read_exact(&mut len_buf)
        .await
        .map_err(|e| AppError::Unavailable(format!("P2P read length failed: {e}")))?;
    let len = u32::from_be_bytes(len_buf) as usize;
    if len > MAX_P2P_FRAME_BYTES {
        return Err(AppError::InvalidInput(
            "Incoming P2P frame exceeds 16 MiB limit".to_string(),
        ));
    }
    let mut buf = vec![0u8; len];
    recv.read_exact(&mut buf)
        .await
        .map_err(|e| AppError::Unavailable(format!("P2P read payload failed: {e}")))?;
    Ok(buf)
}

pub fn detect_connection_path(conn: &Connection) -> &'static str {
    let paths = conn.paths();
    if let Some(selected) = paths.iter().find(|p| p.is_selected()) {
        return if selected.is_relay() {
            "relay"
        } else {
            "direct"
        };
    }
    if paths.iter().any(|p| p.is_ip()) {
        "direct"
    } else if paths.iter().any(|p| p.is_relay()) {
        "relay"
    } else {
        "direct"
    }
}

pub async fn bind_p2p_endpoint(
    secret_key: SecretKey,
    mode: SyncP2pMode,
) -> Result<Option<Endpoint>, AppError> {
    let endpoint = match mode {
        SyncP2pMode::Disabled => return Ok(None),
        SyncP2pMode::DirectOnly => Endpoint::builder(presets::N0DisableRelay)
            .secret_key(secret_key)
            .alpns(vec![P2P_SYNC_ALPN.to_vec()])
            .bind()
            .await
            .map_err(|e| AppError::Unavailable(format!("iroh direct endpoint bind failed: {e}")))?,
        SyncP2pMode::DirectWithRelayFallback => Endpoint::builder(presets::N0)
            .secret_key(secret_key)
            .alpns(vec![P2P_SYNC_ALPN.to_vec()])
            .bind()
            .await
            .map_err(|e| AppError::Unavailable(format!("iroh endpoint bind failed: {e}")))?,
    };
    Ok(Some(endpoint))
}

/// Binds an isolated `iroh` endpoint with relays and external DNS lookup disabled
/// so offline unit tests can verify real QUIC framing on localhost.
///
/// The socket is bound to loopback only. Binding on all interfaces lets iroh
/// advertise and migrate to LAN, VPN, or VM-bridge addresses that may not be
/// routable from the same host, which made the P2P tests hang intermittently.
#[cfg(test)]
pub async fn bind_offline_test_p2p_endpoint(secret_key: SecretKey) -> Result<Endpoint, AppError> {
    Endpoint::builder(presets::Minimal)
        .relay_mode(iroh::RelayMode::Disabled)
        .clear_ip_transports()
        .bind_addr("127.0.0.1:0")
        .map_err(|e| AppError::Unavailable(format!("offline iroh bind address invalid: {e}")))?
        .secret_key(secret_key)
        .alpns(vec![P2P_SYNC_ALPN.to_vec()])
        .bind()
        .await
        .map_err(|e| AppError::Unavailable(format!("offline iroh bind failed: {e}")))
}

pub async fn start_p2p_sync_service(
    pool: SqlitePool,
    runtime: Arc<RwLock<SyncRuntimeState>>,
    sync_notify: Arc<Notify>,
    on_remote_applied: Arc<dyn Fn() + Send + Sync>,
) {
    let Ok((secret_key, mode)) = get_p2p_identity(&pool).await else {
        return;
    };
    let endpoint_id_str = secret_key.public().to_string();
    {
        let mut rt = runtime.write().await;
        rt.p2p_endpoint_id = Some(endpoint_id_str);
        rt.p2p_mode = mode;
    }

    match bind_p2p_endpoint(secret_key, mode).await {
        Ok(Some(endpoint)) => {
            {
                let mut rt = runtime.write().await;
                rt.p2p_endpoint = Some(endpoint.clone());
            }
            spawn_p2p_accept_loop(endpoint, pool, runtime, sync_notify, on_remote_applied);
        }
        Ok(None) => {
            let mut rt = runtime.write().await;
            rt.p2p_endpoint = None;
            rt.p2p_connections.clear();
            rt.online_p2p_peers.clear();
        }
        Err(err) => {
            let mut rt = runtime.write().await;
            rt.last_error = Some(err.to_string());
        }
    }
}

pub async fn stop_p2p_sync_service(runtime: &Arc<RwLock<SyncRuntimeState>>) {
    let old_endpoint = {
        let mut rt = runtime.write().await;
        rt.p2p_connections.clear();
        rt.online_p2p_peers.clear();
        rt.p2p_endpoint.take()
    };
    if let Some(ep) = old_endpoint {
        ep.close().await;
    }
}

pub fn spawn_p2p_accept_loop(
    endpoint: Endpoint,
    pool: SqlitePool,
    runtime: Arc<RwLock<SyncRuntimeState>>,
    _sync_notify: Arc<Notify>,
    on_remote_applied: Arc<dyn Fn() + Send + Sync>,
) {
    tokio::spawn(async move {
        while let Some(incoming) = endpoint.accept().await {
            let pool_conn = pool.clone();
            let runtime_conn = runtime.clone();
            let on_applied = on_remote_applied.clone();
            tokio::spawn(async move {
                let Ok(conn) = incoming.await else {
                    return;
                };
                if conn.alpn() != P2P_SYNC_ALPN {
                    return;
                }
                handle_p2p_connection(conn, pool_conn, runtime_conn, on_applied).await;
            });
        }
    });
}

async fn handle_p2p_connection(
    conn: Connection,
    pool: SqlitePool,
    runtime: Arc<RwLock<SyncRuntimeState>>,
    on_remote_applied: Arc<dyn Fn() + Send + Sync>,
) {
    let remote_ep_id = conn.remote_id().to_string();
    loop {
        let Ok((mut send, mut recv)) = conn.accept_bi().await else {
            break;
        };
        let pool_req = pool.clone();
        let runtime_req = runtime.clone();
        let on_applied = on_remote_applied.clone();
        let path_kind = detect_connection_path(&conn);
        let remote_ep_copy = remote_ep_id.clone();

        tokio::spawn(async move {
            let resp = match read_frame(&mut recv).await {
                Ok(bytes) => match serde_json::from_slice::<P2pWireRequest>(&bytes) {
                    Ok(req) => {
                        dispatch_p2p_request(
                            &pool_req,
                            &runtime_req,
                            req,
                            &remote_ep_copy,
                            path_kind,
                            &on_applied,
                        )
                        .await
                    }
                    Err(err) => P2pWireResponse::Err {
                        message: err.to_string(),
                    },
                },
                Err(err) => P2pWireResponse::Err {
                    message: err.to_string(),
                },
            };
            if let Ok(encoded) = serde_json::to_vec(&resp) {
                let _ = write_frame(&mut send, &encoded).await;
            }
        });
    }
}

async fn dispatch_p2p_request(
    pool: &SqlitePool,
    runtime: &Arc<RwLock<SyncRuntimeState>>,
    req: P2pWireRequest,
    remote_endpoint_id: &str,
    path_kind: &str,
    on_remote_applied: &Arc<dyn Fn() + Send + Sync>,
) -> P2pWireResponse {
    let mode_str = if path_kind == "direct" {
        "p2p_direct"
    } else {
        "p2p_relay"
    };

    match req {
        P2pWireRequest::PairComplete(pair_req) => {
            match process_pair_complete(pool, runtime, &pair_req, on_remote_applied).await {
                Ok(val) => P2pWireResponse::Ok {
                    payload_json: serde_json::to_string(&val).unwrap_or_default(),
                },
                Err(err) => P2pWireResponse::Err {
                    message: err.to_string(),
                },
            }
        }
        P2pWireRequest::Preview(preview_req) => {
            let sender_id = preview_req.sender_device_id.clone();
            match process_sync_preview(pool, runtime, &preview_req, mode_str, on_remote_applied)
                .await
            {
                Ok(resp) => {
                    record_p2p_telemetry(
                        pool,
                        runtime,
                        &sender_id,
                        Some(remote_endpoint_id),
                        path_kind,
                    )
                    .await;
                    P2pWireResponse::Ok {
                        payload_json: serde_json::to_string(&resp).unwrap_or_default(),
                    }
                }
                Err(err) => P2pWireResponse::Err {
                    message: err.to_string(),
                },
            }
        }
        P2pWireRequest::Exchange(ex_req) => {
            let sender_id = ex_req.sender_device_id.clone();
            match process_encrypted_exchange(pool, &ex_req, on_remote_applied).await {
                Ok(resp) => {
                    record_p2p_telemetry(
                        pool,
                        runtime,
                        &sender_id,
                        Some(remote_endpoint_id),
                        path_kind,
                    )
                    .await;
                    P2pWireResponse::Ok {
                        payload_json: serde_json::to_string(&resp).unwrap_or_default(),
                    }
                }
                Err(err) => P2pWireResponse::Err {
                    message: err.to_string(),
                },
            }
        }
    }
}

async fn record_p2p_telemetry(
    pool: &SqlitePool,
    runtime: &Arc<RwLock<SyncRuntimeState>>,
    peer_device_id: &str,
    peer_endpoint_id: Option<&str>,
    path_kind: &str,
) {
    {
        let mut rt = runtime.write().await;
        rt.record_p2p_peer(peer_device_id.to_string(), path_kind.to_string());
    }
    let _ = update_peer_p2p_path(pool, peer_device_id, peer_endpoint_id, path_kind).await;
}

async fn connect_p2p_peer(
    runtime: &Arc<RwLock<SyncRuntimeState>>,
    peer_device_id: &str,
    peer_endpoint_id: &str,
) -> Result<(Connection, String), AppError> {
    let (endpoint, cached_conn, addr_hint) = {
        let rt = runtime.read().await;
        let ep = rt.p2p_endpoint.clone().ok_or_else(|| {
            AppError::Unavailable("P2P endpoint is not enabled on this device".to_string())
        })?;
        let cached = rt
            .p2p_connections
            .get(peer_device_id)
            .filter(|c| c.close_reason().is_none())
            .cloned();
        let hint = rt.p2p_peer_addrs.get(peer_device_id).cloned();
        (ep, cached, hint)
    };

    if let Some(conn) = cached_conn {
        let path_kind = detect_connection_path(&conn).to_string();
        return Ok((conn, path_kind));
    }

    let target: EndpointAddr = if let Some(addr) = addr_hint {
        addr
    } else {
        let id = EndpointId::from_str(peer_endpoint_id.trim())
            .map_err(|e| AppError::InvalidInput(format!("invalid peer P2P EndpointId: {e}")))?;
        id.into()
    };

    let conn = tokio::time::timeout(P2P_CONNECT_TIMEOUT, endpoint.connect(target, P2P_SYNC_ALPN))
        .await
        .map_err(|_| AppError::Unavailable("P2P connection timed out".to_string()))?
        .map_err(|e| AppError::Unavailable(format!("P2P connect failed: {e}")))?;

    let path_kind = detect_connection_path(&conn).to_string();
    {
        let mut rt = runtime.write().await;
        rt.p2p_connections
            .insert(peer_device_id.to_string(), conn.clone());
    }
    Ok((conn, path_kind))
}

async fn send_p2p_wire_request(
    runtime: &Arc<RwLock<SyncRuntimeState>>,
    peer_device_id: &str,
    peer_endpoint_id: &str,
    req: &P2pWireRequest,
) -> Result<(String, String), AppError> {
    let encoded_req = serde_json::to_vec(req).map_err(|e| AppError::InvalidInput(e.to_string()))?;

    for attempt in 0..2 {
        let (conn, path_kind) = connect_p2p_peer(runtime, peer_device_id, peer_endpoint_id).await?;
        let bi_result = tokio::time::timeout(P2P_RPC_TIMEOUT, async {
            let (mut send, mut recv) = conn
                .open_bi()
                .await
                .map_err(|e| AppError::Unavailable(format!("P2P open_bi failed: {e}")))?;
            write_frame(&mut send, &encoded_req).await?;
            let resp_bytes = read_frame(&mut recv).await?;
            let wire_resp: P2pWireResponse = serde_json::from_slice(&resp_bytes)
                .map_err(|e| AppError::InvalidInput(format!("Invalid P2P response: {e}")))?;
            Ok::<_, AppError>((wire_resp, detect_connection_path(&conn).to_string()))
        })
        .await;

        match bi_result {
            Ok(Ok((P2pWireResponse::Ok { payload_json }, live_path))) => {
                let effective_path = if live_path.is_empty() {
                    path_kind
                } else {
                    live_path
                };
                return Ok((payload_json, effective_path));
            }
            Ok(Ok((P2pWireResponse::Err { message }, _))) => {
                // The peer answered, so it is reachable: a refusal is a real
                // error (for example this device was removed there).
                return Err(AppError::InvalidInput(format!(
                    "peer rejected request: {message}"
                )));
            }
            Ok(Err(err)) => {
                let mut rt = runtime.write().await;
                rt.p2p_connections.remove(peer_device_id);
                if attempt == 1 {
                    return Err(err);
                }
            }
            Err(_) => {
                let mut rt = runtime.write().await;
                rt.p2p_connections.remove(peer_device_id);
                if attempt == 1 {
                    return Err(AppError::Unavailable("P2P request timed out".to_string()));
                }
            }
        }
    }

    Err(AppError::Unavailable("P2P request failed".to_string()))
}

pub async fn send_pair_hello_to_p2p_peer(
    pool: &SqlitePool,
    runtime: &Arc<RwLock<SyncRuntimeState>>,
    peer_device_id: &str,
    peer_endpoint_id: &str,
    shared_secret_hex: &str,
) -> Result<String, AppError> {
    let pair_req = build_pair_complete_request(pool, runtime, shared_secret_hex).await?;
    let (_, path_kind) = send_p2p_wire_request(
        runtime,
        peer_device_id,
        peer_endpoint_id,
        &P2pWireRequest::PairComplete(pair_req),
    )
    .await
    .map_err(|err| match err {
        AppError::InvalidInput(_) => AppError::invalid("errors.invalid.pairingCodeExpired"),
        other => other,
    })?;
    record_p2p_telemetry(
        pool,
        runtime,
        peer_device_id,
        Some(peer_endpoint_id),
        &path_kind,
    )
    .await;
    Ok(path_kind)
}

pub async fn fetch_p2p_sync_preview(
    pool: &SqlitePool,
    runtime: &Arc<RwLock<SyncRuntimeState>>,
    peer_device_id: &str,
    peer_endpoint_id: &str,
    since_seq: i64,
) -> Result<SyncPreviewReport, AppError> {
    let (req_body, key, local_workspaces_count) =
        prepare_preview_request(pool, runtime, peer_device_id, since_seq).await?;
    let (payload_json, path_kind) = send_p2p_wire_request(
        runtime,
        peer_device_id,
        peer_endpoint_id,
        &P2pWireRequest::Preview(req_body),
    )
    .await?;
    let payload: EncryptedExchangeResponse = serde_json::from_str(&payload_json)
        .map_err(|e| AppError::InvalidInput(format!("Invalid P2P preview payload: {e}")))?;
    record_p2p_telemetry(
        pool,
        runtime,
        peer_device_id,
        Some(peer_endpoint_id),
        &path_kind,
    )
    .await;
    decode_preview_response(payload, &key, local_workspaces_count)
}

pub(crate) async fn exchange_with_p2p_peer(
    pool: &SqlitePool,
    runtime: &Arc<RwLock<SyncRuntimeState>>,
    peer_device_id: &str,
    peer_endpoint_id: &str,
    since_seq: i64,
    pushed_seq_cursor: i64,
) -> Result<(ExchangeOutcome, String), AppError> {
    let prepared =
        prepare_encrypted_exchange(pool, peer_device_id, since_seq, pushed_seq_cursor).await?;
    let (payload_json, path_kind) = send_p2p_wire_request(
        runtime,
        peer_device_id,
        peer_endpoint_id,
        &P2pWireRequest::Exchange(prepared.req),
    )
    .await?;
    let payload: EncryptedExchangeResponse = serde_json::from_str(&payload_json)
        .map_err(|e| AppError::InvalidInput(format!("Invalid P2P exchange payload: {e}")))?;
    let outcome =
        complete_encrypted_exchange(pool, &prepared.key, prepared.outgoing_max_seq, payload)
            .await?;
    record_p2p_telemetry(
        pool,
        runtime,
        peer_device_id,
        Some(peer_endpoint_id),
        &path_kind,
    )
    .await;
    Ok((outcome, path_kind))
}
