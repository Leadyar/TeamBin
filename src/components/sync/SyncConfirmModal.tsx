import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { RefreshIcon, WifiIcon, XIcon } from "../shared";
import {
  formatSyncError,
  syncNow,
  type SyncPreviewReport,
  type SyncProgressEvent,
  type SyncStatusSnapshot,
} from "../../lib/tauri/sync";
import { useI18n } from "../../lib/i18n";
import { platformLabel } from "./syncText";
import { workspaceCssColor } from "../../lib/workspaceColor";

type SyncConfirmModalProps = {
  preview: SyncPreviewReport;
  onClose: () => void;
  onCompleted?: (snapshot: SyncStatusSnapshot) => void;
};

export function SyncConfirmModal({
  preview,
  onClose,
  onCompleted,
}: SyncConfirmModalProps) {
  const { t } = useI18n();

  const [phase, setPhase] = useState<"confirm" | "syncing" | "done" | "error">("confirm");
  const [progress, setProgress] = useState<SyncProgressEvent | null>(null);
  const [finalSnapshot, setFinalSnapshot] = useState<SyncStatusSnapshot | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen<SyncProgressEvent>("sync://progress", (event) => {
      if (active && event.payload) {
        setProgress(event.payload);
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      active = false;
      if (unlisten) unlisten();
    };
  }, []);

  async function handleConfirmSync() {
    setPhase("syncing");
    setErrorMsg(null);
    setProgress({
      stage: "connecting",
      peerName: preview.peerName,
      processed: 0,
      total: preview.incomingRecordsCount,
      percent: 12,
      message: t(($) => $.sync.connectingTo, { peerName: preview.peerName }),
    });

    try {
      const snap = await syncNow();
      setFinalSnapshot(snap);
      if (snap.lastError) {
        setPhase("error");
        setErrorMsg(formatSyncError(snap.lastError, t));
      } else {
        setPhase("done");
        setProgress({
          stage: "completed",
          peerName: preview.peerName,
          processed: preview.incomingRecordsCount,
          total: preview.incomingRecordsCount,
          percent: 100,
          message: t(($) => $.sync.syncCompletedSuccessfully),
        });
        if (onCompleted) onCompleted(snap);
      }
    } catch (err) {
      setPhase("error");
      setErrorMsg(formatSyncError(err, t));
    }
  }

  return (
    <div
      className="modal-backdrop sync-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t(($) => $.sync.confirmSync)}
    >
      <div className="sync-modal-panel">
        <div className="sync-modal-header">
          <div>
            <p className="eyebrow">
              {t(($) => $.sync.connectedSyncPreview)}
            </p>
            <h2 style={{ margin: "0.2rem 0 0", fontSize: "1.08rem" }}>
              {preview.peerName}{" "}
              <span className="muted" style={{ fontSize: "0.8rem", fontWeight: 400 }}>
                ({platformLabel(preview.peerPlatform)})
              </span>
            </h2>
          </div>
          {phase !== "syncing" && (
            <button
              type="button"
              className="secondary-btn"
              onClick={onClose}
              aria-label={t(($) => $.common.close)}
              style={{ padding: "0.35rem" }}
            >
              <XIcon size={15} />
            </button>
          )}
        </div>

        <div className="sync-modal-body">
          <div className="sync-section-card" style={{ padding: "0.85rem" }}>
            <strong style={{ fontSize: "0.86rem" }}>
              {t(($) => $.sync.workspacesAnnounced, { workspacesCount: preview.workspaces.length })}
            </strong>
            {preview.workspaces.length === 0 ? (
              <p className="muted" style={{ fontSize: "0.8rem", margin: 0 }}>
                {t(($) => $.sync.noWorkspacesOnSourceDevice)}
              </p>
            ) : (
              <div className="sync-ws-preview-list">
                {preview.workspaces.map((ws) => (
                  <div key={ws.id} className="sync-ws-preview-row">
                    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                      <span
                        className="sync-ws-swatch"
                        style={{ backgroundColor: workspaceCssColor(ws.color) }}
                      />
                      <strong style={{ fontSize: "0.84rem" }}>{ws.name}</strong>
                    </div>
                    <span className="muted" style={{ fontSize: "0.76rem", fontVariantNumeric: "tabular-nums" }}>
                      {t(($) => $.sync.tasksPeople, { taskCount: ws.taskCount, peopleCount: ws.peopleCount })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="sync-section-card" style={{ padding: "0.85rem", gap: "0.4rem" }}>
            <strong style={{ fontSize: "0.86rem" }}>
              {phase === "done"
                ? t(($) => $.sync.currentDeviceStatusAfterSync)
                : t(($) => $.sync.expectedDeviceStatusAfterSync)}
            </strong>
            <div style={{ fontSize: "0.82rem" }}>
              {t(($) => $.sync.workspacesBeforeAfter, {
                before: preview.localWorkspacesCount,
                after: Math.max(preview.localWorkspacesCount, preview.workspaces.length),
              })}
            </div>
            <div style={{ fontSize: "0.82rem" }}>
              {t(($) => $.sync.incomingDeltaRecords, { incomingRecordsCount: preview.incomingRecordsCount })}
            </div>
            {finalSnapshot && (
              <div className="muted" style={{ fontSize: "0.78rem" }}>
                {t(($) => $.sync.connectionModePending, { mode: finalSnapshot.mode, pendingCount: finalSnapshot.pendingCount })}
              </div>
            )}
          </div>

          {progress && (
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

          {errorMsg && <p className="error" style={{ margin: 0 }}>{errorMsg}</p>}
        </div>

        <div className="sync-modal-footer">
          {phase === "confirm" && (
            <>
              <button type="button" className="secondary-btn" onClick={onClose}>
                {t(($) => $.common.cancel)}
              </button>
              <button type="button" onClick={() => void handleConfirmSync()}>
                <WifiIcon size={14} />
                <span>{t(($) => $.sync.confirmStartSync)}</span>
              </button>
            </>
          )}
          {phase === "syncing" && (
            <button type="button" disabled>
              <RefreshIcon size={14} className="sync-spin" />
              <span>{t(($) => $.common.syncingEllipsis)}</span>
            </button>
          )}
          {(phase === "done" || phase === "error") && (
            <button type="button" onClick={onClose}>
              {t(($) => $.sync.done)}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
