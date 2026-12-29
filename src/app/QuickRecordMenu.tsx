import { useEffect, useRef, useState } from "react";
import { useDocumentNavigation } from "../components/documents/DocumentNavigation";
import { LibraryPicker } from "../components/documents/LibraryPicker";
import { startRecording, stopRecording, useMeetingRecording } from "../components/meetings/meetingRecorder";
import { RecorderLanguageSelect, useRecorderOptions } from "../components/meetings/recorderOptions";
import { AlertCircleIcon, FolderIcon, MicIcon, SquareIcon } from "../components/shared";
import { formatCommandError } from "../lib/format";
import { intlLocale, useI18n } from "../lib/i18n";
import { getDocumentSettings, listFolders, setRecordingsFolder, type DocumentFolder, type DocumentSettings } from "../lib/tauri/documents";

type Props = {
  workspaceId: string;
  /** Closes the other top-bar menus. */
  onBeforeOpen: () => void;
};

/**
 * Records a talk that is not in the calendar. Its text goes to a folder of the
 * file manager, so that is set up first.
 */
export function QuickRecordMenu({ workspaceId, onBeforeOpen }: Props) {
  const { t } = useI18n();
  const recording = useMeetingRecording();
  const [open, setOpen] = useState(false);
  /** Choosing the folder, starting from the current one. */
  const [picking, setPicking] = useState<{ current: string | null } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const active = recording.phase !== "idle";
  const label = active ? t(($) => $.nav.quickRecord.active) : t(($) => $.nav.quickRecord.title);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="birthday-popover-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`search-pill quick-record-btn ${open ? "active" : ""} ${active ? "is-recording" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label}
        data-tooltip={label}
        onClick={() => {
          if (!open) onBeforeOpen();
          setOpen((value) => !value);
        }}
      >
        <MicIcon size={15} />
      </button>
      {open && (
        <div className="birthday-popover quick-record" role="dialog" aria-label={label}>
          <div className="birthday-popover-head">
            <MicIcon size={14} />
            <strong>{label}</strong>
          </div>
          {active ? (
            <>
              <p className="sx-hint" dir="auto">
                {recording.title || t(($) => $.meetingsPage.editor.untitled)}
              </p>
              <button type="button" className="sx-btn is-sm is-primary" disabled={recording.phase === "stopping"} onClick={() => void stopRecording()}>
                <SquareIcon size={12} />
                <span>{t(($) => $.meetingsPage.transcript.stopRecording)}</span>
              </button>
            </>
          ) : (
            <Setup
              workspaceId={workspaceId}
              onClose={() => setOpen(false)}
              onPickFolder={(current) => {
                setOpen(false);
                setPicking({ current });
              }}
            />
          )}
        </div>
      )}
      {picking && (
        <PickFolder
          workspaceId={workspaceId}
          current={picking.current}
          onClose={(saved) => {
            setPicking(null);
            // Back to where the user was, now ready to record.
            if (saved) setOpen(true);
          }}
        />
      )}
    </div>
  );
}

/** What is missing before the first recording, or the options and the start button. */
function Setup({ workspaceId, onClose, onPickFolder }: { workspaceId: string; onClose: () => void; onPickFolder: (current: string | null) => void }) {
  const { t, locale, calendarSystem } = useI18n();
  const navigation = useDocumentNavigation();
  const [center, setCenter] = useState<{ settings: DocumentSettings; folders: DocumentFolder[] } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const recorder = useRecorderOptions(null, setError);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getDocumentSettings(workspaceId), listFolders(workspaceId)])
      .then(([settings, folders]) => !cancelled && setCenter({ settings, folders }))
      .catch((reason) => !cancelled && setError(reason));
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  const step = (title: string, text: string, action: string, onClick: () => void) => (
    <div className="quick-record-step">
      <p role="status">
        <AlertCircleIcon size={15} />
        <strong>{title}</strong>
      </p>
      <p className="sx-hint">{text}</p>
      <button type="button" className="sx-btn is-sm is-primary" onClick={onClick}>
        <FolderIcon size={13} />
        <span>{action}</span>
      </button>
    </div>
  );
  const goTo = (action?: () => void) => () => {
    onClose();
    action?.();
  };

  if (error) {
    return (
      <p className="sx-msg is-error" role="alert">
        {formatCommandError(error)}
      </p>
    );
  }
  if (!center) return null;

  const { settings, folders } = center;
  if (!settings.libraryPath) {
    return step(
      t(($) => $.nav.quickRecord.setupTitle),
      t(($) => $.nav.quickRecord.setupText),
      t(($) => $.nav.quickRecord.setupAction),
      goTo(navigation?.openSettings),
    );
  }
  if (!settings.libraryAvailable) {
    return step(
      t(($) => $.errors.invalid.documentLibraryUnavailable),
      t(($) => $.nav.quickRecord.unavailableText, { path: settings.libraryPath }),
      t(($) => $.nav.quickRecord.setupAction),
      goTo(navigation?.openSettings),
    );
  }
  const folder = folders.find((item) => item.id === settings.recordingsFolderId);
  if (!folder) {
    return step(
      t(($) => $.nav.quickRecord.folderTitle),
      t(($) => $.nav.quickRecord.folderText),
      t(($) => $.nav.quickRecord.folderAction),
      () => onPickFolder(null),
    );
  }

  const { selected } = recorder;
  function start() {
    const now = new Intl.DateTimeFormat(`${intlLocale(locale)}-u-ca-${calendarSystem === "jalali" ? "persian" : "gregory"}`, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date());
    const title = t(($) => $.nav.quickRecord.documentTitle, { time: now });
    void startRecording({
      workspaceId,
      title,
      folderTitle: folder!.title,
      language: recorder.language,
      separateVoices: recorder.canSeparate && recorder.separate,
      destination: {
        type: "document",
        title,
        microphoneLabel: t(($) => $.meetingsPage.transcript.speaker.me),
        computerLabel: t(($) => $.meetingsPage.transcript.speaker.others),
      },
    });
    onClose();
  }

  return (
    <>
      <p className="sx-hint">{t(($) => $.nav.quickRecord.hint)}</p>
      <div className="quick-record-row">
        <FolderIcon size={14} />
        <span dir="auto">{folder.title}</span>
        <button type="button" className="sx-btn is-sm is-ghost" onClick={() => onPickFolder(folder.id)}>
          {t(($) => $.nav.quickRecord.change)}
        </button>
      </div>
      <RecorderLanguageSelect {...recorder} className="quiet-select" />
      {recorder.canSeparate && (
        <label className="quick-record-row">
          <span>{t(($) => $.nav.quickRecord.computerSound)}</span>
          <span className="sx-switch">
            <input type="checkbox" role="switch" checked={recorder.separate} onChange={(event) => recorder.chooseSeparate(event.target.checked)} />
            <span className="sx-switch-track" aria-hidden="true" />
          </span>
        </label>
      )}
      {selected && !selected.downloaded && (
        <p className="sx-hint">{t(($) => $.meetingsPage.transcript.downloadOnce, { size: Math.round(selected.downloadBytes / 1_000_000) })}</p>
      )}
      <button type="button" className="sx-btn is-sm is-primary" disabled={!selected} onClick={start}>
        <MicIcon size={13} />
        <span>{t(($) => $.nav.quickRecord.start)}</span>
      </button>
    </>
  );
}

function PickFolder({ workspaceId, current, onClose }: { workspaceId: string; current: string | null; onClose: (saved: boolean) => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <LibraryPicker
      select="folder"
      workspaceId={workspaceId}
      title={t(($) => $.nav.quickRecord.folderTitle)}
      hint={t(($) => $.nav.quickRecord.folderText)}
      confirmLabel={t(($) => $.documents.folders.chooseHere)}
      current={current ? { type: "folder", folderId: current } : null}
      busy={busy}
      error={error}
      onClose={() => onClose(false)}
      onPick={async (place) => {
        if (place.type !== "folder") return;
        setBusy(true);
        try {
          await setRecordingsFolder(workspaceId, place.folderId);
          onClose(true);
        } catch (reason) {
          setError(formatCommandError(reason));
          setBusy(false);
        }
      }}
    />
  );
}
