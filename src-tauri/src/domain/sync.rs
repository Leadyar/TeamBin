#![allow(dead_code)]
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum SyncP2pMode {
    #[default]
    DirectWithRelayFallback,
    DirectOnly,
    Disabled,
}

impl SyncP2pMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::DirectWithRelayFallback => "direct_with_relay_fallback",
            Self::DirectOnly => "direct_only",
            Self::Disabled => "disabled",
        }
    }

    pub fn from_db_str(s: &str) -> Self {
        match s.trim() {
            "direct_only" => Self::DirectOnly,
            "disabled" => Self::Disabled,
            _ => Self::DirectWithRelayFallback,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SyncConnectionMode {
    Lan,
    P2pDirect,
    P2pRelay,
    Relay,
    Syncing,
    Offline,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SyncPeerConnectionState {
    OnlineLan,
    OnlineP2pDirect,
    OnlineP2pRelay,
    OnlineRelay,
    Offline,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SyncOperation {
    Upsert,
    Delete,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncDeviceInfo {
    pub device_id: String,
    pub device_name: String,
    pub platform: String,
    pub relay_url: Option<String>,
    pub has_relay_token: bool,
    pub lan_port: Option<u16>,
    pub p2p_endpoint_id: Option<String>,
    pub p2p_mode: SyncP2pMode,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncPeerView {
    pub peer_device_id: String,
    pub peer_name: String,
    pub platform: String,
    pub connection_state: SyncPeerConnectionState,
    pub last_lan_url: Option<String>,
    pub p2p_endpoint_id: Option<String>,
    pub last_p2p_path: Option<String>,
    pub last_pulled_seq: i64,
    pub last_pushed_seq: i64,
    pub last_synced_at: Option<String>,
    pub revoked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatusSnapshot {
    pub mode: SyncConnectionMode,
    pub pending_count: i64,
    pub last_synced_at: Option<String>,
    pub last_error: Option<String>,
    pub device: SyncDeviceInfo,
    pub peers: Vec<SyncPeerView>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncDeltaRecord {
    pub seq: i64,
    pub event_id: String,
    pub origin_device_id: String,
    pub table_name: String,
    pub row_id: String,
    pub operation: SyncOperation,
    pub payload: Option<serde_json::Value>,
    pub hlc_utc: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncBatch {
    pub source_device_id: String,
    pub source_device_name: String,
    pub source_platform: String,
    pub max_seq: i64,
    pub created_at: String,
    /// Database version of the sender (0 from builds that did not send it).
    #[serde(default)]
    pub schema_version: i64,
    pub records: Vec<SyncDeltaRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SyncApplyReport {
    pub applied_upserts: usize,
    pub applied_deletes: usize,
    pub skipped_older: usize,
    pub skipped_unknown_table: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncPairingBundle {
    pub device_id: String,
    pub device_name: String,
    pub platform: String,
    pub lan_url: Option<String>,
    #[serde(default)]
    pub lan_urls: Vec<String>,
    #[serde(default)]
    pub p2p_endpoint_id: Option<String>,
    pub relay_url: Option<String>,
    pub shared_secret_hex: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRelayConfigInput {
    pub relay_url: Option<String>,
    pub relay_token: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncP2pConfigInput {
    pub p2p_mode: SyncP2pMode,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncPairHello {
    pub device_id: String,
    pub device_name: String,
    pub platform: String,
    pub lan_url: Option<String>,
    #[serde(default)]
    pub p2p_endpoint_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncProgressEvent {
    pub stage: String,
    pub peer_name: Option<String>,
    pub processed: usize,
    pub total: usize,
    pub percent: u8,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncWorkspaceSummary {
    pub id: String,
    pub name: String,
    pub color: String,
    pub timezone: String,
    pub task_count: i64,
    pub people_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncPreviewReport {
    pub peer_device_id: String,
    pub peer_name: String,
    pub peer_platform: String,
    pub connection_mode: String,
    pub workspaces: Vec<SyncWorkspaceSummary>,
    pub incoming_records_count: i64,
    pub local_workspaces_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncPairAcceptResult {
    pub paired_peer_id: String,
    pub snapshot: SyncStatusSnapshot,
}
