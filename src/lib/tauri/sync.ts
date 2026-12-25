import { invoke } from "@tauri-apps/api/core";
import type { Translate } from "../i18n";
import { formatCommandError } from "../format";

export type SyncP2pMode = "direct_with_relay_fallback" | "direct_only" | "disabled";

export type SyncConnectionMode =
  | "lan"
  | "p2p_direct"
  | "p2p_relay"
  | "relay"
  | "syncing"
  | "offline"
  | "error";

export type SyncPeerConnectionState =
  | "online_lan"
  | "online_p2p_direct"
  | "online_p2p_relay"
  | "online_relay"
  | "offline";

export type SyncDeviceInfo = {
  deviceId: string;
  deviceName: string;
  platform: string;
  relayUrl: string | null;
  hasRelayToken: boolean;
  lanPort: number | null;
  p2pEndpointId: string | null;
  p2pMode: SyncP2pMode;
};

export type SyncPeerView = {
  peerDeviceId: string;
  peerName: string;
  platform: string;
  connectionState: SyncPeerConnectionState;
  lastLanUrl: string | null;
  p2pEndpointId: string | null;
  lastP2pPath: string | null;
  lastPulledSeq: number;
  lastPushedSeq: number;
  lastSyncedAt: string | null;
  revoked: boolean;
};

export type SyncStatusSnapshot = {
  mode: SyncConnectionMode;
  pendingCount: number;
  lastSyncedAt: string | null;
  lastError: string | null;
  device: SyncDeviceInfo;
  peers: SyncPeerView[];
};

export type SyncRelayConfigInput = {
  relayUrl: string | null;
  relayToken: string | null;
};

export type SyncP2pConfigInput = {
  p2pMode: SyncP2pMode;
};

export type SyncProgressEvent = {
  stage: string;
  peerName: string | null;
  processed: number;
  total: number;
  percent: number;
  message: string;
};

export type SyncWorkspaceSummary = {
  id: string;
  name: string;
  color: string;
  timezone: string;
  taskCount: number;
  peopleCount: number;
};

export type SyncPreviewReport = {
  peerDeviceId: string;
  peerName: string;
  peerPlatform: string;
  connectionMode: string;
  workspaces: SyncWorkspaceSummary[];
  incomingRecordsCount: number;
  localWorkspacesCount: number;
};

export type SyncPairAcceptResult = {
  pairedPeerId: string;
  snapshot: SyncStatusSnapshot;
};

export function getSyncStatus(): Promise<SyncStatusSnapshot> {
  return invoke("sync_status_get");
}

export function listSyncPeers(): Promise<SyncPeerView[]> {
  return invoke("sync_peers_list");
}

export function syncNow(): Promise<SyncStatusSnapshot> {
  return invoke("sync_now");
}

export function createSyncPairingCode(): Promise<string> {
  return invoke("sync_pair_create");
}

export function acceptSyncPairingCode(code: string): Promise<SyncPairAcceptResult> {
  return invoke("sync_pair_accept", { code });
}

export function renameSyncDevice(name: string): Promise<SyncStatusSnapshot> {
  return invoke("sync_device_rename", { name });
}

export function previewSyncPeer(peerDeviceId: string): Promise<SyncPreviewReport> {
  return invoke("sync_preview_peer", { peerDeviceId });
}

export function revokeSyncPeer(peerDeviceId: string): Promise<SyncStatusSnapshot> {
  return invoke("sync_peer_revoke", { peerDeviceId });
}

export function saveSyncRelayConfig(input: SyncRelayConfigInput): Promise<SyncStatusSnapshot> {
  return invoke("sync_relay_config_save", { input });
}

export function saveSyncP2pConfig(input: SyncP2pConfigInput): Promise<SyncStatusSnapshot> {
  return invoke("sync_p2p_config_save", { input });
}

export function formatSyncError(err: unknown, t: Translate): string {
  // Errors the backend already words for people (catalog keys) come first.
  if (err && typeof err === "object" && typeof (err as { messageKey?: unknown }).messageKey === "string") {
    return formatCommandError(err);
  }
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : JSON.stringify(err);
  const lower = raw.toLowerCase();

  if (
    (lower.includes("not found") && lower.includes("command")) ||
    lower.includes("missing required key")
  ) {
    return t(($) => $.sync.theAppSNativeBackend);
  }
  if (
    lower.includes("invalid pairing") ||
    lower.includes("invalid base64") ||
    lower.includes("eof while parsing")
  ) {
    return t(($) => $.sync.invalidOrIncompletePairingCode);
  }
  if (lower.includes("pair a device with itself")) {
    return t(($) => $.sync.cannotPairADeviceWith);
  }
  if (lower.includes("403") || lower.includes("credential")) {
    return t(($) => $.sync.authenticationWithThePeerFailed);
  }
  if (
    lower.includes("p2p") ||
    lower.includes("not reachable over lan or p2p") ||
    lower.includes("lan or p2p endpoint is not available")
  ) {
    return t(($) => $.sync.peerIsNotReachableOver);
  }
  if (
    lower.includes("lan url is not available") ||
    lower.includes("connection refused") ||
    lower.includes("timed out") ||
    lower.includes("error sending request") ||
    lower.includes("unavailable")
  ) {
    return t(($) => $.sync.couldNotReachThePeer);
  }
  if (lower.includes("paired peer not found")) {
    return t(($) => $.sync.pairedPeerWasNotFound);
  }
  return raw;
}
