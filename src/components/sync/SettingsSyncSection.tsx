import { useEffect, useRef, useState, type FormEvent } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  EditIcon,
  LaptopIcon,
  QrCodeIcon,
  RefreshIcon,
  SmartphoneIcon,
  TrashIcon,
  XIcon,
} from "../shared";
import {
  acceptSyncPairingCode,
  createSyncPairingCode,
  formatSyncError,
  getSyncStatus,
  previewSyncPeer,
  renameSyncDevice,
  revokeSyncPeer,
  saveSyncP2pConfig,
  saveSyncRelayConfig,
  syncNow,
  type SyncP2pMode,
  type SyncPeerView,
  type SyncPreviewReport,
  type SyncProgressEvent,
  type SyncStatusSnapshot,
} from "../../lib/tauri/sync";
import { useI18n, type Translate } from "../../lib/i18n";
import { SyncConfirmModal } from "./SyncConfirmModal";
import { SyncQrCode } from "./SyncQrCode";
import { SyncQrScannerModal } from "./SyncQrScannerModal";
import { formatSyncAgo, isPhonePlatform, peerStatusLabel, platformLabel } from "./syncText";

/** Pairing codes are accepted for this long (see PENDING_PAIRING_TTL_MINUTES). */
const PAIRING_CODE_TTL_MS = 15 * 60 * 1000;

function DeviceIcon({ platform, size = 18 }: { platform: string; size?: number }) {
  return isPhonePlatform(platform) ? <SmartphoneIcon size={size} /> : <LaptopIcon size={size} />;
}

function isPhoneShell(): boolean {
  return typeof navigator !== "undefined" && /Android|iPhone|iPad/i.test(navigator.userAgent);
}

export function SettingsSyncSection() {
  const { t, locale } = useI18n();

  const [status, setStatus] = useState<SyncStatusSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [progress, setProgress] = useState<SyncProgressEvent | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // This device
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState("");

  // Paired devices
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  // Add a device
  const [addTab, setAddTab] = useState<"show" | "enter">(() => (isPhoneShell() ? "enter" : "show"));
  const [pairingCode, setPairingCode] = useState("");
  const [codeCreatedAt, setCodeCreatedAt] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [codeInput, setCodeInput] = useState("");
  const [pairing, setPairing] = useState(false);
  const [pairError, setPairError] = useState<string | null>(null);
  const [pairNotice, setPairNotice] = useState<string | null>(null);
  const [showScanner, setShowScanner] = useState(false);
  const [preview, setPreview] = useState<SyncPreviewReport | null>(null);
  const knownPeers = useRef<Set<string> | null>(null);

  // Advanced
  const [relayUrl, setRelayUrl] = useState("");
  const [relayToken, setRelayToken] = useState("");
  const [advancedMsg, setAdvancedMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getSyncStatus()
      .then((snap) => {
        if (!active) return;
        setStatus(snap);
        setRelayUrl(snap.device.relayUrl ?? "");
      })
      .catch((err) => active && setError(formatSyncError(err, t)));

    let unlistenStatus: (() => void) | undefined;
    let unlistenProgress: (() => void) | undefined;
    void listen<SyncStatusSnapshot>("sync://status-changed", (event) => {
      if (active && event.payload) setStatus(event.payload);
    }).then((fn) => {
      unlistenStatus = fn;
    });
    void listen<SyncProgressEvent>("sync://progress", (event) => {
      if (active && event.payload) setProgress(event.payload);
    }).then((fn) => {
      unlistenProgress = fn;
    });
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      active = false;
      window.clearInterval(tick);
      if (unlistenStatus) unlistenStatus();
      if (unlistenProgress) unlistenProgress();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The device that scanned this device's code shows up here: close the code.
  useEffect(() => {
    if (!status) return;
    const ids = new Set(status.peers.map((p) => p.peerDeviceId));
    const before = knownPeers.current;
    knownPeers.current = ids;
    if (!before || !pairingCode) return;
    const added = status.peers.find((p) => !before.has(p.peerDeviceId));
    if (added) {
      setPairingCode("");
      setCodeCreatedAt(null);
      setPairNotice(t(($) => $.sync.hub.paired, { name: added.peerName }));
    }
  }, [status, pairingCode, t]);

  const codeRemainingMs = codeCreatedAt ? codeCreatedAt + PAIRING_CODE_TTL_MS - now : 0;
  const codeExpired = Boolean(pairingCode) && codeRemainingMs <= 0;

  async function handleSyncNow() {
    setSyncing(true);
    setError(null);
    setNotice(null);
    setProgress(null);
    try {
      const next = await syncNow();
      setStatus(next);
      if (next.lastError) {
        setError(formatSyncError(next.lastError, t));
      } else if (next.peers.length > 0) {
        const reachable = next.peers.some((p) => p.connectionState !== "offline");
        setNotice(reachable ? t(($) => $.sync.hub.syncDone) : t(($) => $.sync.hub.syncNobody));
      }
    } catch (err) {
      setError(formatSyncError(err, t));
    } finally {
      setSyncing(false);
      setProgress(null);
    }
  }

  async function handleRename(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      const next = await renameSyncDevice(nameDraft);
      setStatus(next);
      setRenaming(false);
    } catch (err) {
      setError(formatSyncError(err, t));
    }
  }

  async function handleRemove(peerDeviceId: string) {
    setError(null);
    try {
      const next = await revokeSyncPeer(peerDeviceId);
      setStatus(next);
      setConfirmRemove(null);
    } catch (err) {
      setError(formatSyncError(err, t));
    }
  }

  async function handleCreateCode() {
    setPairError(null);
    setPairNotice(null);
    setCopied(false);
    try {
      const code = await createSyncPairingCode();
      setPairingCode(code);
      setCodeCreatedAt(Date.now());
      setNow(Date.now());
    } catch (err) {
      setPairError(formatSyncError(err, t));
    }
  }

  async function handleCopyCode() {
    if (!pairingCode || !navigator.clipboard) return;
    await navigator.clipboard.writeText(pairingCode).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  async function pairWithCode(rawCode: string) {
    const code = rawCode.trim();
    if (!code) return;
    setPairing(true);
    setPairError(null);
    setPairNotice(null);
    try {
      const result = await acceptSyncPairingCode(code);
      setStatus(result.snapshot);
      setCodeInput("");
      const peer = result.snapshot.peers.find((p) => p.peerDeviceId === result.pairedPeerId);
      setPairNotice(t(($) => $.sync.hub.paired, { name: peer?.peerName ?? "" }));
      // Show what the other device has; sync itself already started.
      void previewSyncPeer(result.pairedPeerId)
        .then(setPreview)
        .catch(() => {});
    } catch (err) {
      setPairError(formatSyncError(err, t));
    } finally {
      setPairing(false);
    }
  }

  async function handleChangeP2pMode(nextMode: SyncP2pMode) {
    setAdvancedMsg(null);
    try {
      setStatus(await saveSyncP2pConfig({ p2pMode: nextMode }));
      setAdvancedMsg(t(($) => $.sync.directInternetP2pConfigurationSaved));
    } catch (err) {
      setAdvancedMsg(formatSyncError(err, t));
    }
  }

  async function handleSaveRelay(event: FormEvent) {
    event.preventDefault();
    setAdvancedMsg(null);
    try {
      const next = await saveSyncRelayConfig({
        relayUrl: relayUrl.trim() || null,
        relayToken: relayToken.trim() || null,
      });
      setStatus(next);
      setRelayToken("");
      setAdvancedMsg(t(($) => $.sync.relayConfigurationSaved));
    } catch (err) {
      setAdvancedMsg(formatSyncError(err, t));
    }
  }

  if (!status) {
    return error ? <p className="error">{error}</p> : null;
  }

  const peers = status.peers;
  const onlineCount = peers.filter((p) => p.connectionState !== "offline").length;
  const summary =
    peers.length === 0
      ? t(($) => $.sync.hub.summaryNone)
      : t(($) => $.sync.hub.summaryOnline, { online: onlineCount, total: peers.length });
  const lastSynced = status.lastSyncedAt
    ? t(($) => $.sync.hub.lastSynced, { when: formatSyncAgo(status.lastSyncedAt, locale, now) })
    : peers.length > 0
      ? t(($) => $.sync.hub.neverSynced)
      : null;
  const minutesLeft = Math.max(0, Math.floor(codeRemainingMs / 60000));
  const secondsLeft = Math.max(0, Math.floor((codeRemainingMs % 60000) / 1000));
  const countdown = `${minutesLeft}:${String(secondsLeft).padStart(2, "0")}`;

  return (
    <div className="sh">
      {/* ---------------- This device ---------------- */}
      <section className="sh-card sh-device" aria-labelledby="sh-device-title">
        <div className="sh-device-main">
          <span className="sh-device-icon" aria-hidden="true">
            <DeviceIcon platform={status.device.platform} size={20} />
          </span>
          <div className="sh-device-copy">
            <p className="sh-kicker" id="sh-device-title">
              {t(($) => $.sync.hub.thisDevice)} · {platformLabel(status.device.platform)}
            </p>
            {renaming ? (
              <form className="sh-rename" onSubmit={(e) => void handleRename(e)}>
                <input
                  autoFocus
                  value={nameDraft}
                  maxLength={60}
                  aria-label={t(($) => $.sync.hub.renameLabel)}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onKeyDown={(e) => e.key === "Escape" && setRenaming(false)}
                />
                <button type="submit" className="sh-btn is-primary" disabled={!nameDraft.trim()}>
                  {t(($) => $.sync.hub.save)}
                </button>
                <button type="button" className="sh-btn" onClick={() => setRenaming(false)}>
                  {t(($) => $.common.cancel)}
                </button>
              </form>
            ) : (
              <h3 className="sh-device-name">
                <span dir="auto">{status.device.deviceName}</span>
                <button
                  type="button"
                  className="sh-icon-btn"
                  title={t(($) => $.sync.hub.rename)}
                  aria-label={t(($) => $.sync.hub.rename)}
                  onClick={() => {
                    setNameDraft(status.device.deviceName);
                    setRenaming(true);
                  }}
                >
                  <EditIcon size={14} />
                </button>
              </h3>
            )}
            <p className="sh-device-meta">
              <span className={`sh-dot ${onlineCount > 0 ? "is-on" : ""}`} aria-hidden="true" />
              <span>{summary}</span>
            </p>
            {(lastSynced || status.pendingCount > 0) && (
              <p className="sh-device-sub">
                {[
                  lastSynced,
                  status.pendingCount > 0
                    ? t(($) => $.sync.hub.pending, { count: status.pendingCount })
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            )}
          </div>
          {peers.length > 0 && (
            <button
              type="button"
              className="sh-btn is-primary sh-sync-btn"
              disabled={syncing}
              onClick={() => void handleSyncNow()}
            >
              <RefreshIcon size={15} className={syncing ? "sync-spin" : undefined} />
              <span>{syncing ? t(($) => $.common.syncingEllipsis) : t(($) => $.sync.syncNow)}</span>
            </button>
          )}
        </div>
        {syncing && (
          <div className="sh-progress" role="status">
            <div className="sh-progress-track">
              <div className="sh-progress-fill" style={{ width: `${progress?.percent ?? 10}%` }} />
            </div>
            {progress?.peerName && (
              <span className="sh-progress-label">
                {t(($) => $.sync.hub.syncingWith, { name: progress.peerName })}
              </span>
            )}
          </div>
        )}
        {error && <p className="sh-msg is-error">{error}</p>}
        {!error && notice && <p className="sh-msg">{notice}</p>}
      </section>

      {/* ---------------- Paired devices ---------------- */}
      {peers.length > 0 && (
        <section className="sh-card" aria-labelledby="sh-peers-title">
          <h3 className="sh-title" id="sh-peers-title">
            {t(($) => $.sync.hub.devicesTitle)}
          </h3>
          <ul className="sh-peers">
            {peers.map((peer) => (
              <PeerRow
                key={peer.peerDeviceId}
                peer={peer}
                t={t}
                locale={locale}
                now={now}
                confirming={confirmRemove === peer.peerDeviceId}
                onAskRemove={() => setConfirmRemove(peer.peerDeviceId)}
                onCancelRemove={() => setConfirmRemove(null)}
                onRemove={() => void handleRemove(peer.peerDeviceId)}
              />
            ))}
          </ul>
        </section>
      )}

      {/* ---------------- Add a device ---------------- */}
      <section className="sh-card" aria-labelledby="sh-add-title">
        <div className="sh-add-head">
          <h3 className="sh-title" id="sh-add-title">
            {t(($) => $.sync.hub.addTitle)}
          </h3>
          <div className="sh-seg" role="tablist" aria-label={t(($) => $.sync.hub.addTitle)}>
            <button
              type="button"
              role="tab"
              aria-selected={addTab === "show"}
              className={addTab === "show" ? "is-active" : ""}
              onClick={() => setAddTab("show")}
            >
              {t(($) => $.sync.hub.tabShow)}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={addTab === "enter"}
              className={addTab === "enter" ? "is-active" : ""}
              onClick={() => setAddTab("enter")}
            >
              {t(($) => $.sync.hub.tabEnter)}
            </button>
          </div>
        </div>

        {addTab === "show" ? (
          <div className="sh-add-body" role="tabpanel">
            <p className="sh-hint">{t(($) => $.sync.hub.showHint)}</p>
            {pairingCode && !codeExpired ? (
              <div className="sh-code">
                <SyncQrCode value={pairingCode} size={220} caption={t(($) => $.sync.hub.scanHint)} />
                <p className="sh-code-expiry">
                  {t(($) => $.sync.hub.codeExpiresIn, { time: countdown })}
                </p>
                <div className="sh-code-actions">
                  <button type="button" className="sh-btn" onClick={() => void handleCopyCode()}>
                    {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                    <span>{copied ? t(($) => $.sync.hub.copied) : t(($) => $.sync.copyCode)}</span>
                  </button>
                  <button type="button" className="sh-btn" onClick={() => void handleCreateCode()}>
                    <RefreshIcon size={14} />
                    <span>{t(($) => $.sync.hub.newCode)}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="sh-code-empty">
                {codeExpired && <p className="sh-msg">{t(($) => $.sync.hub.codeExpired)}</p>}
                <button type="button" className="sh-btn is-primary" onClick={() => void handleCreateCode()}>
                  <QrCodeIcon size={15} />
                  <span>{t(($) => $.sync.hub.createCode)}</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="sh-add-body" role="tabpanel">
            <p className="sh-hint">{t(($) => $.sync.hub.enterHint)}</p>
            <button
              type="button"
              className="sh-btn is-primary sh-scan-btn"
              disabled={pairing}
              onClick={() => setShowScanner(true)}
            >
              <QrCodeIcon size={16} />
              <span>{t(($) => $.sync.hub.scan)}</span>
            </button>
            <form className="sh-enter" onSubmit={(e) => { e.preventDefault(); void pairWithCode(codeInput); }}>
              <input
                value={codeInput}
                dir="ltr"
                spellCheck={false}
                autoComplete="off"
                aria-label={t(($) => $.sync.pairingCode)}
                placeholder={t(($) => $.sync.hub.codePlaceholder)}
                onChange={(e) => setCodeInput(e.target.value)}
              />
              <button type="submit" className="sh-btn" disabled={pairing || !codeInput.trim()}>
                {pairing ? t(($) => $.sync.hub.connecting) : t(($) => $.sync.hub.connect)}
              </button>
            </form>
          </div>
        )}
        {pairError && <p className="sh-msg is-error">{pairError}</p>}
        {pairNotice && (
          <p className="sh-msg is-success">
            <CheckIcon size={14} /> {pairNotice}
          </p>
        )}
        <p className="sh-footnote">{t(($) => $.sync.hub.safetyNote)}</p>
      </section>

      {/* ---------------- Advanced ---------------- */}
      <details className="sh-card sh-advanced">
        <summary>
          <span>{t(($) => $.sync.hub.advanced)}</span>
          <ChevronDownIcon size={16} />
        </summary>
        <div className="sh-advanced-body">
          <label className="sh-field">
            <span>{t(($) => $.sync.hub.internetMode)}</span>
            <select
              value={status.device.p2pMode}
              onChange={(e) => void handleChangeP2pMode(e.target.value as SyncP2pMode)}
            >
              <option value="direct_with_relay_fallback">{t(($) => $.sync.directP2pFreeRelayFallback)}</option>
              <option value="direct_only">{t(($) => $.sync.strictDirectP2pOnlyNo)}</option>
              <option value="disabled">{t(($) => $.sync.disabledLanCustomRelayOnly)}</option>
            </select>
          </label>

          <form className="sh-relay" onSubmit={(e) => void handleSaveRelay(e)}>
            <p className="sh-field-title">{t(($) => $.sync.hub.relayTitle)}</p>
            <label className="sh-field">
              <span>{t(($) => $.sync.relayUrl)}</span>
              <input
                type="url"
                dir="ltr"
                value={relayUrl}
                onChange={(e) => setRelayUrl(e.target.value)}
                placeholder="https://relay.example.com"
              />
            </label>
            <label className="sh-field">
              <span>{t(($) => $.sync.bearerAccessToken)}</span>
              <input
                type="password"
                dir="ltr"
                value={relayToken}
                onChange={(e) => setRelayToken(e.target.value)}
                placeholder={
                  status.device.hasRelayToken
                    ? t(($) => $.sync.tokenSavedEnterToReplace)
                    : t(($) => $.sync.relayBearerToken)
                }
              />
            </label>
            <button type="submit" className="sh-btn">
              {t(($) => $.sync.saveRelaySettings)}
            </button>
          </form>
          {advancedMsg && <p className="sh-msg">{advancedMsg}</p>}

          <dl className="sh-tech">
            <dt>{t(($) => $.sync.hub.deviceId)}</dt>
            <dd dir="ltr">{status.device.deviceId}</dd>
            <dt>{t(($) => $.sync.hub.localPort)}</dt>
            <dd dir="ltr">{status.device.lanPort ?? "—"}</dd>
            <dt>{t(($) => $.sync.hub.p2pId)}</dt>
            <dd dir="ltr">{status.device.p2pEndpointId ?? "—"}</dd>
            <dt>{t(($) => $.sync.pendingDeltas)}</dt>
            <dd>{status.pendingCount}</dd>
          </dl>
        </div>
      </details>

      {showScanner && (
        <SyncQrScannerModal
          onClose={() => setShowScanner(false)}
          onScan={(code) => {
            setShowScanner(false);
            setCodeInput(code);
            void pairWithCode(code);
          }}
        />
      )}
      {preview && (
        <SyncConfirmModal
          preview={preview}
          onClose={() => setPreview(null)}
          onCompleted={(snap) => setStatus(snap)}
        />
      )}
    </div>
  );
}

type PeerRowProps = {
  peer: SyncPeerView;
  t: Translate;
  locale: string;
  now: number;
  confirming: boolean;
  onAskRemove: () => void;
  onCancelRemove: () => void;
  onRemove: () => void;
};

function PeerRow({ peer, t, locale, now, confirming, onAskRemove, onCancelRemove, onRemove }: PeerRowProps) {
  const online = peer.connectionState !== "offline";
  const synced = peer.lastSyncedAt
    ? t(($) => $.sync.hub.peerSynced, { when: formatSyncAgo(peer.lastSyncedAt, locale, now) })
    : t(($) => $.sync.hub.neverSynced);
  return (
    <li className={`sh-peer ${confirming ? "is-confirming" : ""}`}>
      <div className="sh-peer-main">
        <span className={`sh-peer-icon ${online ? "is-on" : ""}`} aria-hidden="true">
          <DeviceIcon platform={peer.platform} size={17} />
        </span>
        <div className="sh-peer-copy">
          <strong dir="auto">{peer.peerName}</strong>
          <span className="sh-peer-meta">
            <span className={`sh-dot ${online ? "is-on" : ""}`} aria-hidden="true" />
            {peerStatusLabel(peer.connectionState, t)}
          </span>
          <span className="sh-peer-when">{synced}</span>
        </div>
        {!confirming && (
          <button
            type="button"
            className="sh-icon-btn is-danger"
            title={t(($) => $.sync.hub.remove)}
            aria-label={`${t(($) => $.sync.hub.remove)} ${peer.peerName}`}
            onClick={onAskRemove}
          >
            <TrashIcon size={15} />
          </button>
        )}
      </div>
      {confirming && (
        <div className="sh-confirm" role="alertdialog" aria-label={t(($) => $.sync.hub.remove)}>
          <p>{t(($) => $.sync.hub.removeConfirm, { name: peer.peerName })}</p>
          <div className="sh-confirm-actions">
            <button type="button" className="sh-btn" onClick={onCancelRemove}>
              <XIcon size={14} />
              <span>{t(($) => $.common.cancel)}</span>
            </button>
            <button type="button" className="sh-btn is-danger" onClick={onRemove}>
              <TrashIcon size={14} />
              <span>{t(($) => $.sync.hub.removeYes)}</span>
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
