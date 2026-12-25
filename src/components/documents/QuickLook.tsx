import { useEffect, useRef, useState, type ReactNode } from "react";
import { formatCommandError } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { getDocument, type ArchiveEntry, type DocumentDetail } from "../../lib/tauri/documents";
import { ChevronRightIcon, Maximize2Icon, XIcon } from "../shared/Icons";
import { ArchivePreview, archiveItemShape } from "./ArchivePreview";
import { FileTypeIcon } from "./documentLabels";
import { DocumentPreview } from "./DocumentPreview";
import { ReferenceChip } from "./ReferenceChip";

export type QuickLookTarget = { type: "document"; id: string } | { type: "archive"; entry: ArchiveEntry };

type QuickLookProps = {
  workspaceId: string;
  target: QuickLookTarget;
  position: string;
  /** Moves to the previous (-1) or next (1) entry of the list; absent at the ends. */
  onPrevious?: () => void;
  onNext?: () => void;
  onOpenDetails: (id: string) => void;
  onClose: () => void;
};

/** Large preview over the file manager. Arrows step through the list; Space or Escape closes. */
export function QuickLook({ workspaceId, target, position, onPrevious, onNext, onOpenDetails, onClose }: QuickLookProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const documentId = target.type === "document" ? target.id : null;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    return () => previous?.focus?.();
  }, []);

  useEffect(() => {
    if (!documentId) return;
    let cancelled = false;
    setError(null);
    getDocument(workspaceId, documentId)
      .then((loaded) => !cancelled && setDetail(loaded))
      .catch((reason) => !cancelled && setError(formatCommandError(reason)));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, documentId]);

  useEffect(() => {
    // Capture, so the keys act here and not on the list or screen behind.
    function onKeyDown(event: KeyboardEvent) {
      const rtl = document.documentElement.dir === "rtl";
      const back = rtl ? "ArrowRight" : "ArrowLeft";
      const forward = rtl ? "ArrowLeft" : "ArrowRight";
      const onControl = (event.target as HTMLElement | null)?.closest?.("button, select, input, video, a");
      if (event.key === "Escape" || (event.key === " " && !onControl)) onClose();
      else if (event.key === back || event.key === "ArrowUp") onPrevious?.();
      else if (event.key === forward || event.key === "ArrowDown") onNext?.();
      else return;
      event.preventDefault();
      event.stopPropagation();
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose, onNext, onPrevious]);

  const shown = documentId && detail?.id === documentId ? detail : null;
  const title = target.type === "archive" ? target.entry.title : (shown?.title ?? t(($) => $.documents.loading));
  let body: ReactNode = null;
  if (error) body = <p role="alert">{error}</p>;
  else if (target.type === "archive") body = <ArchivePreview workspaceId={workspaceId} entry={target.entry} />;
  else if (shown) body = <DocumentPreview workspaceId={workspaceId} detail={shown} />;

  return (
    <div className="docs-quicklook-backdrop" onClick={onClose} role="presentation">
      <div ref={dialogRef} className="docs-quicklook" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} onClick={(event) => event.stopPropagation()}>
        <header>
          {target.type === "archive" ? <FileTypeIcon item={archiveItemShape(target.entry)} size={18} /> : shown && <FileTypeIcon item={shown} size={18} />}
          <h3 dir="auto">{title}</h3>
          {shown && <ReferenceChip refNo={shown.refNo} />}
          {shown && (
            <button type="button" className="sx-btn is-sm" onClick={() => onOpenDetails(shown.id)}>
              <Maximize2Icon size={13} />
              <span>{t(($) => $.documents.folders.details)}</span>
            </button>
          )}
          <button type="button" className="tm-icon-btn" onClick={onClose} aria-label={t(($) => $.common.close)} title={t(($) => $.common.close)}>
            <XIcon size={16} />
          </button>
        </header>
        <div className="docs-quicklook-body">{body}</div>
        <footer>
          <button type="button" className="tm-icon-btn is-previous" disabled={!onPrevious} onClick={onPrevious} aria-label={t(($) => $.documents.quickLook.previous)}>
            <ChevronRightIcon size={16} />
          </button>
          <span className="muted">{position}</span>
          <button type="button" className="tm-icon-btn is-next" disabled={!onNext} onClick={onNext} aria-label={t(($) => $.documents.quickLook.next)}>
            <ChevronRightIcon size={16} />
          </button>
        </footer>
      </div>
    </div>
  );
}
