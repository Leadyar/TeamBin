import { useEffect, useState } from "react";
import { documentRef, factLine } from "../../lib/documents";
import { formatBytes, formatCommandError, formatDateInWorkspaceTimezone } from "../../lib/format";
import { useI18n, type Translate } from "../../lib/i18n";
import { readEvidence } from "../../lib/tauri";
import type { ArchiveEntry, ArchiveSource, DocumentItem } from "../../lib/tauri/documents";
import { readMeetingAttachment } from "../../lib/tauri/meetingAttachments";
import { CopyIcon, ExternalLinkIcon, FileTextIcon, XIcon } from "../shared/Icons";
import { FormattedDescriptionView } from "../shared/RichDescription";
import { FileTypeIcon } from "./documentLabels";
import type { OpenableTarget } from "./DocumentUsage";
import { PdfFrame } from "./PdfFrame";

export const ARCHIVE_SOURCES: ArchiveSource[] = ["evidence", "meeting_image", "post_mortem", "meeting_note"];

export function archiveSourceLabel(t: Translate, source: ArchiveSource): string {
  return t(($) => $.documents.archive.sources[source]);
}

/** The parts of a library item that icons and artwork need. */
export function archiveItemShape(entry: ArchiveEntry): Pick<DocumentItem, "kind" | "extension" | "mimeType"> {
  return {
    kind: entry.kind === "file" ? "file" : entry.kind === "link" ? "link" : "note",
    extension: entry.extension,
    mimeType: entry.mimeType,
  };
}

/** Content of an archive record: image, PDF, text, or link. */
export function ArchivePreview({ workspaceId, entry }: { workspaceId: string; entry: ArchiveEntry }) {
  const { t } = useI18n();
  const [content, setContent] = useState<{ mimeType: string; base64: string; text: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { id, source, kind } = entry;

  useEffect(() => {
    setContent(null);
    setError(null);
    if (kind !== "file") return;
    let cancelled = false;
    const load =
      source === "meeting_image"
        ? readMeetingAttachment(workspaceId, id).then((file) => ({ mimeType: file.mimeType, base64: file.contentBase64, text: null }))
        : readEvidence(workspaceId, id).then((file) => ({ mimeType: file.mimeType, base64: file.contentBase64, text: file.textPreview }));
    load.then((loaded) => !cancelled && setContent(loaded)).catch((reason) => !cancelled && setError(formatCommandError(reason)));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, id, source, kind]);

  if (error) return <p role="alert">{error}</p>;
  if (kind === "link") {
    return (
      <a className="docs-usage-link" href={entry.url ?? undefined} target="_blank" rel="noreferrer" dir="ltr">
        <ExternalLinkIcon size={14} />
        <span>{entry.url}</span>
      </a>
    );
  }
  if (kind === "text") return <FormattedDescriptionView className="docs-markdown" content={entry.text} />;
  if (!content) return <p className="muted docs-preview-loading">{t(($) => $.documents.loading)}</p>;
  if (content.mimeType.startsWith("image/")) {
    return <img className="docs-preview-image" alt={entry.title} src={`data:${content.mimeType};base64,${content.base64}`} />;
  }
  if (content.mimeType === "application/pdf") {
    return <PdfFrame title={entry.title} base64={content.base64} />;
  }
  if (content.text) {
    return (
      <pre className="docs-extracted" dir="auto">
        {content.text}
      </pre>
    );
  }
  return (
    <div className="sx-empty docs-no-preview">
      <p>{t(($) => $.documents.archive.noPreview)}</p>
    </div>
  );
}

type ArchivePaneProps = {
  workspaceId: string;
  workspaceTimezone: string;
  entry: ArchiveEntry;
  locked: boolean;
  onCopy: () => void;
  onOpenDocument: (id: string) => void;
  onOpenTarget?: (type: OpenableTarget, id: string) => void;
  onClose: () => void;
};

/** End-side pane for an archive record: where it belongs and how to keep a copy. */
export function ArchivePane({ workspaceId, workspaceTimezone, entry, locked, onCopy, onOpenDocument, onOpenTarget, onClose }: ArchivePaneProps) {
  const { t, locale, calendarSystem } = useI18n();
  const facts = factLine([archiveSourceLabel(t, entry.source), entry.sizeBytes ? formatBytes(entry.sizeBytes) : null]);
  const { itemId, targetId, targetType } = entry;
  return (
    <aside className="docs-pane" aria-label={t(($) => $.documents.folders.previewLabel)}>
      <div className="docs-pane-head">
        <FileTypeIcon item={archiveItemShape(entry)} size={22} className="docs-pane-icon" />
        <div className="docs-pane-heading">
          <h3 dir="auto">{entry.title}</h3>
          <p className="docs-pane-file">{facts}</p>
        </div>
        <button type="button" className="tm-icon-btn" onClick={onClose} aria-label={t(($) => $.common.close)} title={t(($) => $.common.close)}>
          <XIcon size={15} />
        </button>
      </div>
      <dl className="docs-pane-facts">
        {entry.context && (
          <div>
            <dt>{t(($) => $.documents.archive.belongsTo)}</dt>
            <dd dir="auto">{entry.context}</dd>
          </div>
        )}
        <div>
          <dt>{t(($) => $.documents.detail.added)}</dt>
          <dd>{formatDateInWorkspaceTimezone(entry.createdAt, workspaceTimezone, locale, calendarSystem)}</dd>
        </div>
      </dl>
      <div className="docs-pane-actions">
        {itemId ? (
          <button type="button" className="sx-btn is-sm is-primary" onClick={() => onOpenDocument(itemId)}>
            <FileTextIcon size={13} />
            <span>{t(($) => $.documents.archive.inLibrary, { reference: documentRef(entry.itemRefNo ?? 0) })}</span>
          </button>
        ) : (
          <button type="button" className="sx-btn is-sm is-primary" disabled={locked} onClick={onCopy}>
            <CopyIcon size={13} />
            <span>{t(($) => $.documents.archive.copy)}</span>
          </button>
        )}
        {onOpenTarget && targetId && (targetType === "task" || targetType === "meeting") && (
          <button type="button" className="sx-btn is-sm" onClick={() => onOpenTarget(targetType, targetId)}>
            <ExternalLinkIcon size={13} />
            <span>{targetType === "task" ? t(($) => $.documents.archive.openTask) : t(($) => $.documents.archive.openMeeting)}</span>
          </button>
        )}
      </div>
      <div className="docs-pane-body">
        <ArchivePreview workspaceId={workspaceId} entry={entry} />
      </div>
    </aside>
  );
}
