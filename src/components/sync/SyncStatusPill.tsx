import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  AlertCircleIcon,
  CloudIcon,
  GlobeIcon,
  LaptopIcon,
  RefreshIcon,
  SmartphoneIcon,
  WifiIcon,
} from "../shared";
import {
  formatSyncError,
  getSyncStatus,
  syncNow,
  type SyncProgressEvent,
  type SyncStatusSnapshot,
} from "../../lib/tauri/sync";
import { useI18n } from "../../lib/i18n";
import { formatSyncAgo } from "./syncText";

type SyncStatusPillProps = {
  onOpenSettings: () => void;
};

function ModeBadgeIcon({ mode }: { mode: SyncStatusSnapshot["mode"] }) {
  switch (mode) {
    case "lan":
      return <WifiIcon size={14} />;
    case "p2p_direct":
    case "p2p_relay":
      return <GlobeIcon size={14} />;
    case "relay":
      return <CloudIcon size={14} />;
    case "syncing":
      return <RefreshIcon size={14} className="sync-spin" />;
    default:
      return <WifiIcon size={14} />;
  }
}

function PlatformIcon({ platform }: { platform: string }) {
  const lower = platform.toLowerCase();
  if (lower === "android" || lower === "ios") {
    return <SmartphoneIcon size={14} />;
  }
  return <LaptopIcon size={14} />;
}

export function SyncStatusPill({ onOpenSettings }: SyncStatusPillProps) {
  const { t, locale } = useI18n();
  const [status, setStatus] = useState<SyncStatusSnapshot | null>(null);
  const [progress, setProgress] = useState<SyncProgressEvent | null>(null);
  const [open, setOpen] = useState(false);
  const [mobileTop, setMobileTop] = useState<number | null>(null);
  const [syncingNow, setSyncingNow] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let active = true;
    void getSyncStatus()
      .then((snap) => {
        if (active) setStatus(snap);
      })
      .catch(() => {});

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

    return () => {
      active = false;
      if (unlistenStatus) unlistenStatus();
      if (unlistenProgress) unlistenProgress();
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!status) return null;

  const modeClass = `is-${status.mode}`;
  const modeLabel =
    status.mode === "syncing"
      ? t(($) => $.sync.syncing)
      : status.mode === "error"
        ? t(($) => $.sync.syncError)
        : status.mode === "offline"
          ? t(($) => $.sync.hub.stateOffline)
          : t(($) => $.sync.hub.connected);

  const onlinePeers = status.peers.filter((p) => p.connectionState !== "offline").length;
  const syncActionError = actionError ?? (status.lastError ? formatSyncError(status.lastError, t) : null);

  async function handleSyncNow() {
    setSyncingNow(true);
    setActionError(null);
    try {
      const next = await syncNow();
      setStatus(next);
      if (next.lastError) {
        setActionError(formatSyncError(next.lastError, t));
      }
    } catch (err) {
      setActionError(formatSyncError(err, t));
    } finally {
      setSyncingNow(false);
    }
  }

  return (
    <div className="sync-menu-wrap" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`sync-pill-trigger ${modeClass} ${open ? "active" : ""}`}
        onClick={() => {
          setOpen((prev) => {
            const next = !prev;
            if (next && triggerRef.current && window.innerWidth <= 768) {
              const rect = triggerRef.current.getBoundingClientRect();
              setMobileTop(Math.round(rect.bottom + 8));
            } else if (!next) {
              setMobileTop(null);
            }
            return next;
          });
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        title={`${t(($) => $.sync.networkSync)}: ${modeLabel}`}
        aria-label={`${t(($) => $.sync.networkSyncMenu)} (${modeLabel})`}
      >
        <span className={`sync-status-dot ${modeClass}`} aria-hidden="true" />
        <ModeBadgeIcon mode={status.mode} />
      </button>

      {open && (
        <div
          className="sync-menu-popover"
          role="menu"
          aria-label={t(($) => $.sync.networkSyncStatus)}
          style={mobileTop !== null ? { top: `${mobileTop}px` } : undefined}
        >
          <div className="sync-menu-head">
            <div className="sync-menu-head-title">
              <WifiIcon size={15} />
              <span>{t(($) => $.sync.hub.title)}</span>
            </div>
            <span className={`sync-badge ${modeClass}`}>
              <span className={`sync-status-dot ${modeClass}`} aria-hidden="true" />
              {modeLabel}
            </span>
          </div>

          <p className="sync-menu-summary">
            {[
              status.peers.length === 0
                ? t(($) => $.sync.hub.summaryNone)
                : t(($) => $.sync.hub.summaryOnline, { online: onlinePeers, total: status.peers.length }),
              status.lastSyncedAt
                ? t(($) => $.sync.hub.lastSynced, { when: formatSyncAgo(status.lastSyncedAt, locale) })
                : null,
              status.pendingCount > 0 ? t(($) => $.sync.hub.pending, { count: status.pendingCount }) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {progress && syncingNow && (
            <div className="sync-progress-banner">
              <div className="sync-progress-header">
                <span>{progress.message}</span>
                <span>{progress.percent}%</span>
              </div>
              <div className="sync-progress-track">
                <div className="sync-progress-fill" style={{ width: `${progress.percent}%` }} />
              </div>
            </div>
          )}

          {status.peers.length > 0 ? (
            <div className="sync-menu-devices">
              {status.peers.map((peer) => {
                const peerBadgeClass =
                  peer.connectionState === "online_lan"
                    ? "is-lan"
                    : peer.connectionState === "online_p2p_direct"
                      ? "is-p2p_direct"
                      : peer.connectionState === "online_p2p_relay"
                        ? "is-p2p_relay"
                        : peer.connectionState === "online_relay"
                          ? "is-relay"
                          : "is-offline";
                // Short state here; the Sync screen spells out how it is connected.
                const peerLabel =
                  peer.connectionState === "offline"
                    ? t(($) => $.sync.hub.stateOffline)
                    : t(($) => $.sync.hub.connected);
                return (
                  <div key={peer.peerDeviceId} className="sync-menu-device-row">
                    <div className="sync-menu-device-main">
                      <span className="sync-menu-device-icon">
                        <PlatformIcon platform={peer.platform} />
                      </span>
                      <div className="sync-menu-device-copy">
                        <strong dir="auto">{peer.peerName}</strong>
                        <small>
                          {peer.lastSyncedAt
                            ? t(($) => $.sync.hub.peerSynced, { when: formatSyncAgo(peer.lastSyncedAt, locale) })
                            : t(($) => $.sync.hub.neverSynced)}
                        </small>
                      </div>
                    </div>
                    <span className={`sync-badge ${peerBadgeClass}`}>{peerLabel}</span>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="muted" style={{ fontSize: "0.78rem", margin: 0 }}>
              {t(($) => $.sync.noDevicesPairedYet)}
            </p>
          )}

          <div className="sync-menu-actions">
            {status.peers.length > 0 && (
            <div className="sync-action-wrap">
              <button
                type="button"
                role="menuitem"
                className={syncActionError ? "has-error" : undefined}
                disabled={syncingNow}
                aria-describedby={syncActionError ? "sync-action-error-tooltip" : undefined}
                onClick={() => void handleSyncNow()}
              >
                <RefreshIcon size={14} className={syncingNow ? "sync-spin" : undefined} />
                <span>
                  {syncingNow
                    ? t(($) => $.common.syncingEllipsis)
                    : t(($) => $.sync.syncNow)}
                </span>
                {syncActionError && <AlertCircleIcon size={14} aria-hidden="true" />}
              </button>
              {syncActionError && (
                <span
                  id="sync-action-error-tooltip"
                  className="sync-action-error-tooltip"
                  role="tooltip"
                >
                  {syncActionError}
                </span>
              )}
            </div>
            )}
            <button
              type="button"
              role="menuitem"
              className="secondary-btn"
              onClick={() => {
                setOpen(false);
                onOpenSettings();
              }}
            >
              <span>{t(($) => $.sync.manageSync)}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
