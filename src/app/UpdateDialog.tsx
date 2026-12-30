import { lazy, Suspense } from "react";
import { useMeetingRecording } from "../components/meetings/meetingRecorder";
import { AlertCircleIcon, DownloadIcon } from "../components/shared";
import { Modal } from "../components/shared/Modal";
import { postponeUpdate, runUpdate, useAppUpdates } from "../lib/appUpdates";
import { formatCommandError } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { openExternalUrl } from "../lib/tauri";

const MarkdownView = lazy(() =>
  import("../components/documents/MarkdownView").then((module) => ({ default: module.MarkdownView })),
);

/** Shows what is new, then downloads, installs, and restarts when the user agrees. */
export function UpdateDialog() {
  const { t } = useI18n();
  const { update, dialogOpen, phase, percent, error, current } = useAppUpdates();
  const recording = useMeetingRecording().phase !== "idle";
  if (!dialogOpen || !update) return null;
  const installing = phase === "installing";

  return (
    <Modal
      isOpen
      onClose={postponeUpdate}
      closeOnBackdropClick={false}
      closeOnEscape={!installing}
      title={t(($) => $.updates.dialogTitle, { version: update.version })}
      subtitle={current ? t(($) => $.updates.dialogCurrent, { version: current }) : undefined}
      footer={
        <div className="calendar-modal-footer">
          <button type="button" className="btn-modal-cancel" onClick={postponeUpdate} disabled={installing}>
            {t(($) => $.updates.later)}
          </button>
          <button type="button" className="btn-primary" onClick={() => void runUpdate()} disabled={installing || recording}>
            <DownloadIcon size={14} />
            <span>{t(($) => $.updates.install)}</span>
          </button>
        </div>
      }
    >
      <div className="update-notes" tabIndex={0} role="region" aria-label={t(($) => $.updates.whatsNew)}>
        {update.notes ? (
          <Suspense fallback={null}>
            <MarkdownView text={update.notes} />
          </Suspense>
        ) : (
          <p className="muted">{t(($) => $.updates.noNotes)}</p>
        )}
      </div>
      {installing ? (
        <div className="update-progress" role="status">
          <progress max={100} value={percent ?? undefined} aria-label={t(($) => $.updates.downloading)} />
          <span className="muted">
            {percent === 100 ? t(($) => $.updates.installing) : t(($) => $.updates.downloading)}
          </span>
        </div>
      ) : (
        <p className="muted">{recording ? t(($) => $.updates.recording) : t(($) => $.updates.restartHint)}</p>
      )}
      {error !== null && (
        <div className="sx-msg is-error" role="alert">
          <AlertCircleIcon size={15} />
          <span>{formatCommandError(error)}</span>
          <button type="button" className="sx-btn is-sm" onClick={() => void openExternalUrl(update.url)}>
            {t(($) => $.updates.openRelease)}
          </button>
        </div>
      )}
    </Modal>
  );
}
