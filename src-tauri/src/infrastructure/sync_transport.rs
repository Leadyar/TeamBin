use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket as StdUdpSocket};
use std::sync::Arc;
use std::time::{Duration, Instant};

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream, UdpSocket};
use tokio::sync::{Mutex, Notify, RwLock};
use tokio::task::JoinHandle;

use crate::domain::sync::{
    SyncBatch, SyncConnectionMode, SyncP2pMode, SyncPairHello, SyncPreviewReport,
    SyncWorkspaceSummary,
};
use crate::error::AppError;
use crate::infrastructure::crypto::{decrypt_with_raw_key, encrypt_with_raw_key};
use crate::infrastructure::sync::{
    apply_remote_batch, collect_unsynced_batch, consume_pending_pairing_secret, decode_hex_key,
    decrypt_sync_batch, encrypt_sync_batch, ensure_device_identity, ensure_peer_push_cursor,
    get_peer_secret, list_active_peer_secrets, list_pending_pairing_secrets,
    prune_synced_changelog, record_peer_exchange, refresh_peer_name, upsert_peer,
};

pub const LAN_BEACON_PORT: u16 = 48732;
const PAIR_HELLO_TIMEOUT: Duration = Duration::from_secs(8);
pub const LAN_PREFERRED_PORT: u16 = 48731;

#[derive(Debug, Clone)]
pub struct LanPeerEndpoint {
    pub url: String,
    pub last_seen: Instant,
}

#[derive(Debug, Clone)]
pub struct P2pPeerEndpoint {
    pub path_kind: String,
    pub last_seen: Instant,
}

#[derive(Debug)]
pub struct SyncRuntimeState {
    /// Held while the network services start or stop, and by a pairing for as
    /// long as it needs them.
    pub network_lock: Arc<Mutex<()>>,
    pub lan_tasks: Vec<JoinHandle<()>>,
    pub mode: SyncConnectionMode,
    pub last_synced_at: Option<String>,
    pub last_error: Option<String>,
    pub lan_port: Option<u16>,
    pub local_ip: Option<String>,
    pub online_lan_peers: HashMap<String, LanPeerEndpoint>,
    pub p2p_endpoint_id: Option<String>,
    pub p2p_mode: SyncP2pMode,
    pub p2p_endpoint: Option<iroh::Endpoint>,
    pub online_p2p_peers: HashMap<String, P2pPeerEndpoint>,
    pub p2p_connections: HashMap<String, iroh::endpoint::Connection>,
    pub p2p_peer_addrs: HashMap<String, iroh::EndpointAddr>,
}

impl Default for SyncRuntimeState {
    fn default() -> Self {
        Self {
            network_lock: Arc::new(Mutex::new(())),
            lan_tasks: Vec::new(),
            mode: SyncConnectionMode::Offline,
            last_synced_at: None,
            last_error: None,
            lan_port: None,
            local_ip: detect_local_ipv4(),
            online_lan_peers: HashMap::new(),
            p2p_endpoint_id: None,
            p2p_mode: SyncP2pMode::DirectWithRelayFallback,
            p2p_endpoint: None,
            online_p2p_peers: HashMap::new(),
            p2p_connections: HashMap::new(),
            p2p_peer_addrs: HashMap::new(),
        }
    }
}

impl SyncRuntimeState {
    pub fn active_lan_peer_ids(&self) -> HashSet<String> {
        let now = Instant::now();
        self.online_lan_peers
            .iter()
            .filter(|(_, ep)| now.duration_since(ep.last_seen) < Duration::from_secs(20))
            .map(|(id, _)| id.clone())
            .collect()
    }

    pub fn active_lan_endpoints(&self) -> Vec<(String, String)> {
        let now = Instant::now();
        self.online_lan_peers
            .iter()
            .filter(|(_, ep)| now.duration_since(ep.last_seen) < Duration::from_secs(20))
            .map(|(id, ep)| (id.clone(), ep.url.clone()))
            .collect()
    }

    pub fn active_p2p_peer_paths(&self) -> HashMap<String, String> {
        let now = Instant::now();
        self.online_p2p_peers
            .iter()
            .filter(|(_, ep)| now.duration_since(ep.last_seen) < Duration::from_secs(90))
            .map(|(id, ep)| (id.clone(), ep.path_kind.clone()))
            .collect()
    }

    pub fn record_p2p_peer(&mut self, peer_device_id: String, path_kind: String) {
        self.online_p2p_peers.insert(
            peer_device_id,
            P2pPeerEndpoint {
                path_kind,
                last_seen: Instant::now(),
            },
        );
    }
}

#[derive(Debug, Clone)]
struct LanInterfaceInfo {
    ip: Ipv4Addr,
    broadcast: Option<Ipv4Addr>,
    score: u8,
}

fn score_lan_interface(name: &str, ip: Ipv4Addr) -> u8 {
    let octets = ip.octets();
    let lower = name.to_ascii_lowercase();
    let is_virtual = lower.starts_with("utun")
        || lower.starts_with("tun")
        || lower.starts_with("tap")
        || lower.starts_with("docker")
        || lower.starts_with("br-")
        || lower.starts_with("bridge")
        || lower.starts_with("veth")
        || lower.starts_with("vmnet");

    if !is_virtual && octets[0] == 192 && octets[1] == 168 {
        0
    } else if !is_virtual && octets[0] == 10 {
        1
    } else if !is_virtual && octets[0] == 172 && (16..=31).contains(&octets[1]) {
        2
    } else if !is_virtual {
        3
    } else if octets[0] == 192 && octets[1] == 168 {
        4
    } else {
        5
    }
}

fn enumerate_lan_ipv4_interfaces() -> Vec<LanInterfaceInfo> {
    let mut list = Vec::new();
    if let Ok(ifaces) = if_addrs::get_if_addrs() {
        for iface in ifaces {
            if iface.is_loopback() {
                continue;
            }
            if let if_addrs::IfAddr::V4(v4) = iface.addr {
                let ip = v4.ip;
                if ip.is_loopback() || ip.is_link_local() || ip.is_unspecified() {
                    continue;
                }
                let broadcast = v4.broadcast.or_else(|| {
                    let ip_u = u32::from(ip);
                    let mask_u = u32::from(v4.netmask);
                    Some(Ipv4Addr::from(ip_u | !mask_u))
                });
                let score = score_lan_interface(&iface.name, ip);
                list.push(LanInterfaceInfo {
                    ip,
                    broadcast,
                    score,
                });
            }
        }
    }
    list.sort_by_key(|item| item.score);
    list
}

pub fn detect_lan_ipv4_candidates() -> Vec<String> {
    let mut out = Vec::new();
    for item in enumerate_lan_ipv4_interfaces() {
        let s = item.ip.to_string();
        if !out.contains(&s) {
            out.push(s);
        }
    }
    if out.is_empty() {
        if let Ok(socket) = StdUdpSocket::bind("0.0.0.0:0") {
            if socket.connect("8.8.8.8:80").is_ok() {
                if let Ok(addr) = socket.local_addr() {
                    if let IpAddr::V4(v4) = addr.ip() {
                        if !v4.is_loopback() {
                            out.push(v4.to_string());
                        }
                    }
                }
            }
        }
    }
    out
}

pub fn detect_local_ipv4() -> Option<String> {
    detect_lan_ipv4_candidates().into_iter().next()
}

#[derive(Debug, Serialize, Deserialize)]
struct LanBeaconPacket {
    device_id: String,
    device_name: String,
    platform: String,
    lan_port: u16,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct EncryptedExchangeRequest {
    pub sender_device_id: String,
    pub since_seq: i64,
    pub encrypted_b64: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct EncryptedExchangeResponse {
    pub sender_device_id: String,
    pub encrypted_b64: String,
}

pub async fn start_lan_sync_services(
    pool: SqlitePool,
    runtime: Arc<RwLock<SyncRuntimeState>>,
    sync_notify: Arc<Notify>,
    on_remote_applied: Arc<dyn Fn() + Send + Sync>,
) {
    let _ = crate::infrastructure::sync::backfill_existing_rows_for_sync(&pool).await;
    let listener = match TcpListener::bind(("0.0.0.0", LAN_PREFERRED_PORT)).await {
        Ok(l) => l,
        Err(_) => match TcpListener::bind(("0.0.0.0", 0)).await {
            Ok(l) => l,
            Err(err) => {
                let mut rt = runtime.write().await;
                rt.last_error = Some(format!("LAN listener failed: {err}"));
                return;
            }
        },
    };

    let bound_port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
    {
        let mut rt = runtime.write().await;
        rt.lan_port = Some(bound_port);
        if rt.local_ip.is_none() {
            rt.local_ip = detect_local_ipv4();
        }
    }

    // Spawn HTTP exchange accept loop
    let pool_http = pool.clone();
    let runtime_http = runtime.clone();
    let on_applied_http = on_remote_applied.clone();
    let accept_task = tokio::spawn(async move {
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                continue;
            };
            let pool_conn = pool_http.clone();
            let runtime_conn = runtime_http.clone();
            let on_applied = on_applied_http.clone();
            tokio::spawn(async move {
                let _ =
                    handle_lan_http_connection(stream, &pool_conn, &runtime_conn, on_applied).await;
            });
        }
    });

    // Spawn UDP LAN discovery beacon (broadcaster + listener)
    let pool_beacon = pool.clone();
    let runtime_beacon = runtime.clone();
    let beacon_task = tokio::spawn(async move {
        run_udp_discovery_loop(pool_beacon, runtime_beacon, bound_port, sync_notify).await;
    });
    runtime.write().await.lan_tasks = vec![accept_task, beacon_task];
}

/// Stops the listener and the beacon and frees their ports. Requests that are
/// already being answered finish.
pub async fn stop_lan_sync_services(runtime: &Arc<RwLock<SyncRuntimeState>>) {
    let tasks = {
        let mut rt = runtime.write().await;
        rt.lan_port = None;
        rt.online_lan_peers.clear();
        std::mem::take(&mut rt.lan_tasks)
    };
    for task in tasks {
        task.abort();
        let _ = task.await;
    }
}

async fn run_udp_discovery_loop(
    pool: SqlitePool,
    runtime: Arc<RwLock<SyncRuntimeState>>,
    lan_port: u16,
    sync_notify: Arc<Notify>,
) {
    let Ok(socket) =
        UdpSocket::bind(SocketAddr::from((Ipv4Addr::UNSPECIFIED, LAN_BEACON_PORT))).await
    else {
        return;
    };
    let _ = socket.set_broadcast(true);

    let device = match ensure_device_identity(&pool, "TeamBin Device").await {
        Ok(d) => d,
        Err(_) => return,
    };

    let mut recv_buf = [0u8; 2048];
    let mut interval = tokio::time::interval(Duration::from_secs(5));
    let broadcast_addr = SocketAddr::from((Ipv4Addr::BROADCAST, LAN_BEACON_PORT));

    loop {
        tokio::select! {
            _ = interval.tick() => {
                let pkt = LanBeaconPacket {
                    device_id: device.device_id.clone(),
                    device_name: device.device_name.clone(),
                    platform: device.platform.clone(),
                    lan_port,
                };
                if let Ok(bytes) = serde_json::to_vec(&pkt) {
                    let _ = socket.send_to(&bytes, broadcast_addr).await;
                    for iface in enumerate_lan_ipv4_interfaces() {
                        if let Some(bcast) = iface.broadcast {
                            let target = SocketAddr::from((bcast, LAN_BEACON_PORT));
                            let _ = socket.send_to(&bytes, target).await;
                        }
                    }
                }
            }
            Ok((len, src_addr)) = socket.recv_from(&mut recv_buf) => {
                if let Ok(pkt) = serde_json::from_slice::<LanBeaconPacket>(&recv_buf[..len]) {
                    if pkt.device_id == device.device_id {
                        continue;
                    }
                    let peer_url = format!("http://{}:{}", src_addr.ip(), pkt.lan_port);
                    let mut rt = runtime.write().await;
                    let is_new = !rt.online_lan_peers.contains_key(&pkt.device_id);
                    rt.online_lan_peers.insert(
                        pkt.device_id,
                        LanPeerEndpoint {
                            url: peer_url,
                            last_seen: Instant::now(),
                        },
                    );
                    drop(rt);
                    if is_new {
                        sync_notify.notify_one();
                    }
                }
            }
        }
    }
}

async fn handle_lan_http_connection(
    mut stream: TcpStream,
    pool: &SqlitePool,
    runtime: &Arc<RwLock<SyncRuntimeState>>,
    on_remote_applied: Arc<dyn Fn() + Send + Sync>,
) -> Result<(), AppError> {
    let mut buf = vec![0u8; 65536];
    let mut total = 0usize;
    loop {
        let n = stream
            .read(&mut buf[total..])
            .await
            .map_err(|e| AppError::Unavailable(e.to_string()))?;
        if n == 0 {
            break;
        }
        total += n;
        if total >= buf.len() {
            buf.resize(buf.len() * 2, 0);
        }
        if let Some(headers_end) = find_header_end(&buf[..total]) {
            let headers = String::from_utf8_lossy(&buf[..headers_end]);
            let content_len = parse_content_length(&headers).unwrap_or(0);
            if total >= headers_end + content_len {
                let body = &buf[headers_end..headers_end + content_len];
                let response_json = if headers.starts_with("GET /health") {
                    serde_json::json!({ "ok": true }).to_string()
                } else if headers.starts_with("POST /sync/pair-complete") {
                    match serde_json::from_slice::<PairCompleteRequest>(body) {
                        Ok(req) => {
                            match process_pair_complete(pool, runtime, &req, &on_remote_applied)
                                .await
                            {
                                Ok(resp) => serde_json::to_string(&resp).unwrap_or_default(),
                                Err(err) => {
                                    let err_json =
                                        serde_json::json!({ "error": err.to_string() }).to_string();
                                    let http = format!(
                                    "HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                                    err_json.len(),
                                    err_json
                                );
                                    let _ = stream.write_all(http.as_bytes()).await;
                                    return Ok(());
                                }
                            }
                        }
                        Err(err) => {
                            let err_json =
                                serde_json::json!({ "error": err.to_string() }).to_string();
                            let http = format!(
                                "HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                                err_json.len(),
                                err_json
                            );
                            let _ = stream.write_all(http.as_bytes()).await;
                            return Ok(());
                        }
                    }
                } else if headers.starts_with("POST /sync/preview") {
                    match serde_json::from_slice::<PreviewAuthRequest>(body) {
                        Ok(req) => match process_sync_preview(
                            pool,
                            runtime,
                            &req,
                            "lan",
                            &on_remote_applied,
                        )
                        .await
                        {
                            Ok(resp) => serde_json::to_string(&resp).unwrap_or_default(),
                            Err(err) => {
                                let err_json =
                                    serde_json::json!({ "error": err.to_string() }).to_string();
                                let http = format!(
                                    "HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                                    err_json.len(),
                                    err_json
                                );
                                let _ = stream.write_all(http.as_bytes()).await;
                                return Ok(());
                            }
                        },
                        Err(err) => {
                            let err_json =
                                serde_json::json!({ "error": err.to_string() }).to_string();
                            let http = format!(
                                "HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                                err_json.len(),
                                err_json
                            );
                            let _ = stream.write_all(http.as_bytes()).await;
                            return Ok(());
                        }
                    }
                } else if headers.starts_with("POST /sync/exchange") {
                    match serde_json::from_slice::<EncryptedExchangeRequest>(body) {
                        Ok(req) => {
                            match process_encrypted_exchange(pool, &req, &on_remote_applied).await {
                                Ok(resp) => serde_json::to_string(&resp).unwrap_or_default(),
                                Err(err) => {
                                    let err_json =
                                        serde_json::json!({ "error": err.to_string() }).to_string();
                                    let http = format!(
                                    "HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                                    err_json.len(),
                                    err_json
                                );
                                    let _ = stream.write_all(http.as_bytes()).await;
                                    return Ok(());
                                }
                            }
                        }
                        Err(err) => {
                            let err_json =
                                serde_json::json!({ "error": err.to_string() }).to_string();
                            let http = format!(
                                "HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                                err_json.len(),
                                err_json
                            );
                            let _ = stream.write_all(http.as_bytes()).await;
                            return Ok(());
                        }
                    }
                } else {
                    let http =
                        "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = stream.write_all(http.as_bytes()).await;
                    return Ok(());
                };

                let http = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    response_json.len(),
                    response_json
                );
                let _ = stream.write_all(http.as_bytes()).await;
                return Ok(());
            }
        }
    }
    Ok(())
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PairCompleteRequest {
    pub encrypted_hello_b64: String,
}

pub(crate) async fn process_pair_complete(
    pool: &SqlitePool,
    runtime: &Arc<RwLock<SyncRuntimeState>>,
    req: &PairCompleteRequest,
    on_remote_applied: &Arc<dyn Fn() + Send + Sync>,
) -> Result<serde_json::Value, AppError> {
    let encrypted_bytes = B64
        .decode(req.encrypted_hello_b64.as_bytes())
        .map_err(|_| AppError::InvalidInput("invalid base64 hello".to_string()))?;

    // Only codes inside their validity window are accepted; a code pairs
    // exactly one device and is invalidated as soon as it is used.
    let secrets = list_pending_pairing_secrets(pool).await?;
    let mut matched: Option<(String, SyncPairHello)> = None;
    for secret_hex in secrets {
        let Ok(key) = decode_hex_key(&secret_hex) else {
            continue;
        };
        if let Ok(plain) = decrypt_with_raw_key(&encrypted_bytes, &key) {
            if let Ok(hello) = serde_json::from_slice::<SyncPairHello>(&plain) {
                matched = Some((secret_hex, hello));
                break;
            }
        }
    }

    let Some((secret_hex, hello)) = matched else {
        // A retried hello (the first reply was lost) arrives after its code
        // was consumed: accept it when it comes from the device that code
        // paired, without creating anything new.
        for (peer_id, peer_secret) in list_active_peer_secrets(pool).await? {
            let Ok(key) = decode_hex_key(&peer_secret) else {
                continue;
            };
            if let Ok(plain) = decrypt_with_raw_key(&encrypted_bytes, &key) {
                if let Ok(hello) = serde_json::from_slice::<SyncPairHello>(&plain) {
                    if hello.device_id == peer_id {
                        return Ok(serde_json::json!({ "ok": true }));
                    }
                }
            }
        }
        return Err(AppError::invalid("errors.invalid.pairingCodeExpired"));
    };

    let self_device = ensure_device_identity(pool, "TeamBin Device").await?;
    if hello.device_id == self_device.device_id {
        return Err(AppError::invalid("errors.invalid.pairWithSelf"));
    }
    upsert_peer(
        pool,
        &hello.device_id,
        &hello.device_name,
        &hello.platform,
        &secret_hex,
        hello.lan_url.as_deref(),
        hello.p2p_endpoint_id.as_deref(),
    )
    .await?;
    consume_pending_pairing_secret(pool, &secret_hex).await?;
    {
        let mut rt = runtime.write().await;
        if let Some(url) = hello.lan_url {
            rt.online_lan_peers.insert(
                hello.device_id.clone(),
                LanPeerEndpoint {
                    url,
                    last_seen: Instant::now(),
                },
            );
        }
    }
    on_remote_applied();
    Ok(serde_json::json!({ "ok": true }))
}

pub(crate) async fn build_pair_complete_request(
    pool: &SqlitePool,
    runtime: &Arc<RwLock<SyncRuntimeState>>,
    shared_secret_hex: &str,
) -> Result<PairCompleteRequest, AppError> {
    let device = ensure_device_identity(pool, "TeamBin Device").await?;
    let rt = runtime.read().await;
    let self_lan_url = match (&rt.local_ip, rt.lan_port) {
        (Some(ip), Some(port)) if port > 0 => Some(format!("http://{ip}:{port}")),
        _ => None,
    };
    let self_p2p_id = rt.p2p_endpoint_id.clone().or(device.p2p_endpoint_id);
    drop(rt);

    let hello = SyncPairHello {
        device_id: device.device_id,
        device_name: device.device_name,
        platform: device.platform,
        lan_url: self_lan_url,
        p2p_endpoint_id: self_p2p_id,
    };
    let plain = serde_json::to_vec(&hello).map_err(|e| AppError::InvalidInput(e.to_string()))?;
    let key = decode_hex_key(shared_secret_hex)?;
    let encrypted = encrypt_with_raw_key(&plain, &key)?;
    Ok(PairCompleteRequest {
        encrypted_hello_b64: B64.encode(encrypted),
    })
}

pub async fn send_pair_hello_to_lan_peer(
    http_client: &reqwest::Client,
    pool: &SqlitePool,
    runtime: &Arc<RwLock<SyncRuntimeState>>,
    peer_lan_url: &str,
    shared_secret_hex: &str,
) -> Result<(), AppError> {
    let body = build_pair_complete_request(pool, runtime, shared_secret_hex).await?;
    let url = format!("{}/sync/pair-complete", peer_lan_url.trim_end_matches('/'));
    // Generous: a phone that was just woken or started can take a few
    // seconds to answer, and a timed-out hello means a failed pairing.
    let resp = http_client
        .post(&url)
        .timeout(PAIR_HELLO_TIMEOUT)
        .json(&body)
        .send()
        .await
        .map_err(|e| AppError::Unavailable(e.to_string()))?;

    if resp.status() == reqwest::StatusCode::FORBIDDEN {
        // The other device answered but no longer accepts this code.
        return Err(AppError::invalid("errors.invalid.pairingCodeExpired"));
    }
    if !resp.status().is_success() {
        return Err(AppError::Unavailable(format!(
            "pair-complete returned status {}",
            resp.status()
        )));
    }
    Ok(())
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PreviewAuthRequest {
    pub sender_device_id: String,
    pub since_seq: i64,
    #[serde(default)]
    pub encrypted_hello_b64: Option<String>,
}

pub(crate) async fn process_sync_preview(
    pool: &SqlitePool,
    runtime: &Arc<RwLock<SyncRuntimeState>>,
    req: &PreviewAuthRequest,
    connection_mode: &str,
    on_remote_applied: &Arc<dyn Fn() + Send + Sync>,
) -> Result<EncryptedExchangeResponse, AppError> {
    use sqlx::Row;

    let key = match get_peer_secret(pool, &req.sender_device_id).await? {
        Some(k) => k,
        None => {
            if let Some(ref hello_b64) = req.encrypted_hello_b64 {
                let pair_req = PairCompleteRequest {
                    encrypted_hello_b64: hello_b64.clone(),
                };
                let _ = process_pair_complete(pool, runtime, &pair_req, on_remote_applied).await;
            }
            get_peer_secret(pool, &req.sender_device_id)
                .await?
                .ok_or(AppError::Credential)?
        }
    };
    let device = ensure_device_identity(pool, "TeamBin Device").await?;

    let ws_rows = sqlx::query(
        "SELECT w.id, w.name, w.color, w.timezone,
                (SELECT COUNT(*) FROM task_instances t WHERE t.workspace_id = w.id) AS task_count,
                (SELECT COUNT(*) FROM people p WHERE p.workspace_id = w.id) AS people_count
         FROM workspaces w
         ORDER BY w.created_at ASC",
    )
    .fetch_all(pool)
    .await?;

    let mut workspaces = Vec::with_capacity(ws_rows.len());
    for row in ws_rows {
        workspaces.push(SyncWorkspaceSummary {
            id: row.try_get("id")?,
            name: row.try_get("name")?,
            color: row.try_get("color")?,
            timezone: row.try_get("timezone")?,
            task_count: row.try_get("task_count")?,
            people_count: row.try_get("people_count")?,
        });
    }

    let incoming_records_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM sync_changelog WHERE seq > ?")
            .bind(req.since_seq)
            .fetch_one(pool)
            .await?;

    let preview = SyncPreviewReport {
        peer_device_id: device.device_id.clone(),
        peer_name: device.device_name,
        peer_platform: device.platform,
        connection_mode: connection_mode.to_string(),
        workspaces,
        incoming_records_count,
        local_workspaces_count: 0,
    };

    let plain = serde_json::to_vec(&preview).map_err(|e| AppError::InvalidInput(e.to_string()))?;
    let encrypted = encrypt_with_raw_key(&plain, &key)?;
    Ok(EncryptedExchangeResponse {
        sender_device_id: device.device_id,
        encrypted_b64: B64.encode(encrypted),
    })
}

pub(crate) async fn prepare_preview_request(
    pool: &SqlitePool,
    runtime: &Arc<RwLock<SyncRuntimeState>>,
    peer_device_id: &str,
    since_seq: i64,
) -> Result<(PreviewAuthRequest, [u8; 32], i64), AppError> {
    let key = get_peer_secret(pool, peer_device_id)
        .await?
        .ok_or(AppError::Credential)?;
    let device = ensure_device_identity(pool, "TeamBin Device").await?;
    let local_workspaces_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM workspaces")
        .fetch_one(pool)
        .await?;

    let rt = runtime.read().await;
    let self_lan_url = match (
        detect_local_ipv4().or_else(|| rt.local_ip.clone()),
        rt.lan_port,
    ) {
        (Some(ip), Some(port)) if port > 0 => Some(format!("http://{ip}:{port}")),
        _ => None,
    };
    let self_p2p_id = rt.p2p_endpoint_id.clone().or(device.p2p_endpoint_id);
    drop(rt);
    let hello = SyncPairHello {
        device_id: device.device_id.clone(),
        device_name: device.device_name.clone(),
        platform: device.platform.clone(),
        lan_url: self_lan_url,
        p2p_endpoint_id: self_p2p_id,
    };
    let encrypted_hello_b64 = serde_json::to_vec(&hello)
        .ok()
        .and_then(|plain| encrypt_with_raw_key(&plain, &key).ok())
        .map(|enc| B64.encode(enc));

    Ok((
        PreviewAuthRequest {
            sender_device_id: device.device_id,
            since_seq,
            encrypted_hello_b64,
        },
        key,
        local_workspaces_count,
    ))
}

pub(crate) fn decode_preview_response(
    payload: EncryptedExchangeResponse,
    key: &[u8; 32],
    local_workspaces_count: i64,
) -> Result<SyncPreviewReport, AppError> {
    let resp_bytes = B64
        .decode(payload.encrypted_b64.as_bytes())
        .map_err(|_| AppError::InvalidInput("invalid base64 preview".to_string()))?;
    let plain = decrypt_with_raw_key(&resp_bytes, key)?;
    let mut report: SyncPreviewReport =
        serde_json::from_slice(&plain).map_err(|e| AppError::InvalidInput(e.to_string()))?;
    report.local_workspaces_count = local_workspaces_count;
    Ok(report)
}

pub async fn fetch_lan_sync_preview(
    http_client: &reqwest::Client,
    pool: &SqlitePool,
    runtime: &Arc<RwLock<SyncRuntimeState>>,
    peer_device_id: &str,
    peer_url: &str,
    since_seq: i64,
) -> Result<SyncPreviewReport, AppError> {
    let (req_body, key, local_workspaces_count) =
        prepare_preview_request(pool, runtime, peer_device_id, since_seq).await?;
    let url = format!("{}/sync/preview", peer_url.trim_end_matches('/'));
    let resp = http_client
        .post(&url)
        .timeout(Duration::from_secs(3))
        .json(&req_body)
        .send()
        .await
        .map_err(|e| AppError::Unavailable(e.to_string()))?;

    if !resp.status().is_success() {
        return Err(AppError::Unavailable(format!(
            "LAN preview returned status {}",
            resp.status()
        )));
    }

    let payload: EncryptedExchangeResponse = resp
        .json()
        .await
        .map_err(|e| AppError::Unavailable(e.to_string()))?;
    decode_preview_response(payload, &key, local_workspaces_count)
}

pub(crate) async fn process_encrypted_exchange(
    pool: &SqlitePool,
    req: &EncryptedExchangeRequest,
    on_remote_applied: &Arc<dyn Fn() + Send + Sync>,
) -> Result<EncryptedExchangeResponse, AppError> {
    let key = get_peer_secret(pool, &req.sender_device_id)
        .await?
        .ok_or(AppError::Credential)?;

    let encrypted_bytes = B64
        .decode(req.encrypted_b64.as_bytes())
        .map_err(|_| AppError::InvalidInput("invalid base64 payload".to_string()))?;
    let incoming_batch = decrypt_sync_batch(&encrypted_bytes, &key)?;

    let report = apply_remote_batch(pool, &incoming_batch).await?;
    if report.applied_upserts > 0 || report.applied_deletes > 0 {
        on_remote_applied();
    }
    let _ = refresh_peer_name(
        pool,
        &req.sender_device_id,
        &incoming_batch.source_device_name,
    )
    .await;

    // `since_seq` is the requester's acknowledgement of what it has applied
    // from this device; record it so this side can clear its queue too.
    record_peer_exchange(
        pool,
        &req.sender_device_id,
        incoming_batch.max_seq,
        req.since_seq,
    )
    .await?;
    let since_seq = ensure_peer_push_cursor(pool, &req.sender_device_id)
        .await?
        .max(req.since_seq);
    let outgoing_batch = collect_unsynced_batch(pool, since_seq, 250).await?;
    prune_synced_changelog(pool).await?;
    let outgoing_enc = encrypt_sync_batch(&outgoing_batch, &key)?;
    let device = ensure_device_identity(pool, "TeamBin Device").await?;

    Ok(EncryptedExchangeResponse {
        sender_device_id: device.device_id,
        encrypted_b64: B64.encode(outgoing_enc),
    })
}

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4)
        .position(|w| w == b"\r\n\r\n")
        .map(|pos| pos + 4)
}

fn parse_content_length(headers: &str) -> Option<usize> {
    for line in headers.lines() {
        let lower = line.to_ascii_lowercase();
        if let Some(rest) = lower.strip_prefix("content-length:") {
            return rest.trim().parse::<usize>().ok();
        }
    }
    None
}

pub(crate) struct PreparedExchange {
    pub req: EncryptedExchangeRequest,
    pub key: [u8; 32],
    pub outgoing_max_seq: i64,
}

pub(crate) struct ExchangeOutcome {
    pub incoming_batch: SyncBatch,
    pub outgoing_max_seq: i64,
    pub applied_total: usize,
}

pub(crate) async fn prepare_encrypted_exchange(
    pool: &SqlitePool,
    peer_device_id: &str,
    since_seq: i64,
    pushed_seq_cursor: i64,
) -> Result<PreparedExchange, AppError> {
    let key = get_peer_secret(pool, peer_device_id)
        .await?
        .ok_or(AppError::Credential)?;
    let device = ensure_device_identity(pool, "TeamBin Device").await?;
    let outgoing_batch = collect_unsynced_batch(pool, pushed_seq_cursor, 250).await?;
    let outgoing_max_seq = outgoing_batch.max_seq;
    let outgoing_enc = encrypt_sync_batch(&outgoing_batch, &key)?;

    Ok(PreparedExchange {
        req: EncryptedExchangeRequest {
            sender_device_id: device.device_id,
            since_seq,
            encrypted_b64: B64.encode(outgoing_enc),
        },
        key,
        outgoing_max_seq,
    })
}

pub(crate) async fn complete_encrypted_exchange(
    pool: &SqlitePool,
    key: &[u8; 32],
    outgoing_max_seq: i64,
    payload: EncryptedExchangeResponse,
) -> Result<ExchangeOutcome, AppError> {
    let resp_bytes = B64
        .decode(payload.encrypted_b64.as_bytes())
        .map_err(|_| AppError::InvalidInput("invalid base64 response".to_string()))?;
    let incoming_batch = decrypt_sync_batch(&resp_bytes, key)?;
    let report = apply_remote_batch(pool, &incoming_batch).await?;
    let applied_total = report.applied_upserts + report.applied_deletes;

    Ok(ExchangeOutcome {
        incoming_batch,
        outgoing_max_seq,
        applied_total,
    })
}

pub async fn exchange_with_lan_peer(
    http_client: &reqwest::Client,
    pool: &SqlitePool,
    peer_device_id: &str,
    peer_url: &str,
    since_seq: i64,
    pushed_seq_cursor: i64,
    timeout: Duration,
) -> Result<ExchangeOutcome, AppError> {
    let prepared =
        prepare_encrypted_exchange(pool, peer_device_id, since_seq, pushed_seq_cursor).await?;

    let url = format!("{}/sync/exchange", peer_url.trim_end_matches('/'));
    let resp = http_client
        .post(&url)
        .timeout(timeout)
        .json(&prepared.req)
        .send()
        .await
        .map_err(|e| AppError::Unavailable(e.to_string()))?;

    if !resp.status().is_success() {
        return Err(AppError::Unavailable(format!(
            "LAN peer returned status {}",
            resp.status()
        )));
    }

    let payload: EncryptedExchangeResponse = resp
        .json()
        .await
        .map_err(|e| AppError::Unavailable(e.to_string()))?;
    complete_encrypted_exchange(pool, &prepared.key, prepared.outgoing_max_seq, payload).await
}

#[derive(Debug, Serialize, Deserialize)]
pub struct RelayPushRequest {
    pub from_device_id: String,
    pub to_device_id: String,
    pub max_seq: i64,
    pub encrypted_b64: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct RelayPullBatchItem {
    pub from_device_id: String,
    pub max_seq: i64,
    pub encrypted_b64: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct RelayPullResponse {
    pub batches: Vec<RelayPullBatchItem>,
}

/// Pushes unsynced encrypted delta batches to the configured Internet Relay
/// for a paired peer when on different networks.
pub async fn push_to_relay(
    http_client: &reqwest::Client,
    pool: &SqlitePool,
    relay_url: &str,
    relay_token: &str,
    peer_device_id: &str,
    pushed_seq_cursor: i64,
) -> Result<i64, AppError> {
    let outgoing_batch = collect_unsynced_batch(pool, pushed_seq_cursor, 250).await?;
    if outgoing_batch.records.is_empty() {
        return Ok(pushed_seq_cursor);
    }
    let key = get_peer_secret(pool, peer_device_id)
        .await?
        .ok_or(AppError::Credential)?;
    let device = ensure_device_identity(pool, "TeamBin Device").await?;
    let max_seq = outgoing_batch.max_seq;
    let encrypted = encrypt_sync_batch(&outgoing_batch, &key)?;

    let body = RelayPushRequest {
        from_device_id: device.device_id,
        to_device_id: peer_device_id.to_string(),
        max_seq,
        encrypted_b64: B64.encode(encrypted),
    };

    let url = format!("{}/v1/sync/push", relay_url.trim_end_matches('/'));
    let resp = http_client
        .post(&url)
        .bearer_auth(relay_token)
        .timeout(Duration::from_secs(10))
        .json(&body)
        .send()
        .await
        .map_err(|e| AppError::Unavailable(format!("Relay push failed: {e}")))?;

    if !resp.status().is_success() {
        return Err(AppError::Unavailable(format!(
            "Relay push returned status {}",
            resp.status()
        )));
    }
    Ok(max_seq)
}

/// Pulls encrypted delta batches from the Internet Relay for a paired peer
/// and applies them locally with LWW conflict resolution.
pub async fn pull_from_relay(
    http_client: &reqwest::Client,
    pool: &SqlitePool,
    relay_url: &str,
    relay_token: &str,
    peer_device_id: &str,
    since_seq: i64,
) -> Result<(i64, usize), AppError> {
    let key = get_peer_secret(pool, peer_device_id)
        .await?
        .ok_or(AppError::Credential)?;
    let device = ensure_device_identity(pool, "TeamBin Device").await?;

    let url = format!(
        "{}/v1/sync/pull?device_id={}&peer_device_id={}&since_seq={}",
        relay_url.trim_end_matches('/'),
        device.device_id,
        peer_device_id,
        since_seq
    );
    let resp = http_client
        .get(&url)
        .bearer_auth(relay_token)
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .map_err(|e| AppError::Unavailable(format!("Relay pull failed: {e}")))?;

    if !resp.status().is_success() {
        return Err(AppError::Unavailable(format!(
            "Relay pull returned status {}",
            resp.status()
        )));
    }

    let pulled: RelayPullResponse = resp
        .json()
        .await
        .map_err(|e| AppError::Unavailable(format!("Invalid relay response: {e}")))?;

    let mut max_seq = since_seq;
    let mut applied_total = 0usize;
    for item in pulled.batches {
        let encrypted = B64
            .decode(item.encrypted_b64.as_bytes())
            .map_err(|_| AppError::InvalidInput("invalid base64 batch from relay".to_string()))?;
        let batch = decrypt_sync_batch(&encrypted, &key)?;
        let report = apply_remote_batch(pool, &batch).await?;
        applied_total += report.applied_upserts + report.applied_deletes;
        if item.max_seq > max_seq {
            max_seq = item.max_seq;
        }
    }

    Ok((max_seq, applied_total))
}
