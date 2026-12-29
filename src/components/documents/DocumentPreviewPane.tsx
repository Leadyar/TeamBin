import { useEffect, useState, type ComponentProps, type MouseEvent } from "react";
import { factLine, folderPathLabel, isMarkdownFile, type LibraryLocation } from "../../lib/documents";
import { formatBytes, formatCommandError, formatDateInWorkspaceTimezone } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { getDocument, openDocumentFile, type DocumentDetail, type DocumentFolder } from "../../lib/tauri/documents";
import { EditIcon, ExternalLinkIcon, FolderIcon, InboxIcon, Maximize2Icon, MoreVerticalIcon, XIcon } from "../shared/Icons";
import { FileTypeIcon, kindLabel } from "./documentLabels";
import { DocumentPreview } from "./DocumentPreview";
import { DocumentUsage, type OpenableTarget } from "./DocumentUsage";
import { OrganizeFields } from "./OrganizeFields";
import { ReferenceChip } from "./ReferenceChip";

type DocumentPreviewPaneProps = {
  workspaceId: string;
  workspaceTimezone: string;
  documentId: string;
  folders: DocumentFolder[];
  /** Bumped after a change so the pane reloads. */
  revision: number;
  organize: Omit<ComponentProps<typeof OrganizeFields>, "items" | "workspaceId">;
  onNavigate: (location: LibraryLocation) => void;
  onOpenDetails: (id: string) => void;
  onEditMarkdown: (id: string) => void;
  /** The same menu as a right-click on the document. */
  onMenu: (event: MouseEvent, detail: DocumentDetail) => void;
  onOpenTarget?: (type: OpenableTarget, id: string) => void;
  onClose: () => void;
};

/** End-side pane of the selected document: what it is, where it belongs, and its content. */
export function DocumentPreviewPane({
  workspaceId,
  workspaceTimezone,
  documentId,
  folders,
  revision,
  organize,
  onNavigate,
  onOpenDetails,
  onEditMarkdown,
  onMenu,
  onOpenTarget,
  onClose,
}: DocumentPreviewPaneProps) {
  const { locale, calendarSystem, t } = useI18n();
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    getDocument(workspaceId, documentId)
      .then((loaded) => !cancelled && setDetail(loaded))
      .catch((reason) => !cancelled && setError(formatCommandError(reason)));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, documentId, revision]);

  async function open() {
    try {
      await openDocumentFile(workspaceId, documentId, false);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  const shown = detail?.id === documentId ? detail : null;
  const facts = shown
    ? factLine([
        shown.kind === "file" && shown.extension ? shown.extension.toUpperCase() : kindLabel(t, shown.kind),
        shown.sizeBytes != null && shown.kind === "file" && formatBytes(shown.sizeBytes),
        formatDateInWorkspaceTimezone(shown.updatedAt, workspaceTimezone, locale, calendarSystem, false),
      ])
    : "";

  return (
    <aside className="docs-pane" aria-label={t(($) => $.documents.folders.previewLabel)}>
      <div className="docs-pane-head">
        {shown ? <FileTypeIcon item={shown} size={22} className="docs-pane-icon" /> : <span className="docs-pane-icon docs-type-icon" />}
        <div className="docs-pane-heading">
          <h3 dir="auto" title={shown?.fileName ?? undefined}>
            {shown?.title ?? t(($) => $.documents.loading)}
          </h3>
          <p className="docs-pane-file">{facts}</p>
        </div>
        <button type="button" className="tm-icon-btn" onClick={onClose} aria-label={t(($) => $.common.close)} title={t(($) => $.common.close)}>
          <XIcon size={15} />
        </button>
      </div>

      {error && (
        <div className="sx-msg is-error" role="alert">
          <span>{error}</span>
        </div>
      )}

      {shown && (
        <>
          <div className="docs-pane-actions">
            {shown.kind === "link" && shown.url ? (
              <a className="sx-btn is-sm is-primary" href={shown.url} target="_blank" rel="noreferrer">
                <ExternalLinkIcon size={13} />
                <span>{t(($) => $.common.openInBrowser)}</span>
              </a>
            ) : (
              shown.absolutePath &&
              shown.kind === "file" && (
                <button type="button" className="sx-btn is-sm is-primary" onClick={() => void open()}>
                  <ExternalLinkIcon size={13} />
                  <span>{t(($) => $.documents.detail.open)}</span>
                </button>
              )
            )}
            {isMarkdownFile(shown) && shown.absolutePath && (
              <button type="button" className="sx-btn is-sm" onClick={() => onEditMarkdown(shown.id)}>
                <EditIcon size={13} />
                <span>{t(($) => $.common.edit)}</span>
              </button>
            )}
            <button type="button" className="sx-btn is-sm" onClick={() => onOpenDetails(shown.id)}>
              <Maximize2Icon size={13} />
              <span>{t(($) => $.documents.folders.details)}</span>
            </button>
            <button
              type="button"
              className="tm-icon-btn"
              aria-haspopup="menu"
              aria-label={t(($) => $.documents.folders.actions, { name: shown.title })}
              title={t(($) => $.documents.folders.actions, { name: shown.title })}
              onClick={(event) => onMenu(event, shown)}
            >
              <MoreVerticalIcon size={15} />
            </button>
            <ReferenceChip refNo={shown.refNo} />
          </div>

          <div className="docs-pane-place">
            <button
              type="button"
              className="docs-usage-link"
              onClick={() => onNavigate(shown.folderId ? { type: "folder", folderId: shown.folderId } : { type: "unfiled" })}
            >
              {shown.folderId ? <FolderIcon size={14} /> : <InboxIcon size={14} />}
              <span dir="auto">{folderPathLabel(shown.folderId, folders) || t(($) => $.documents.folders.unfiled)}</span>
            </button>
            <OrganizeFields key={shown.id} workspaceId={workspaceId} items={[shown]} {...organize} />
          </div>

          <DocumentUsage
            workspaceId={workspaceId}
            owner={{ id: shown.id }}
            links={shown.links}
            onLinksChanged={(links) => setDetail({ ...shown, links })}
            onOpenTarget={onOpenTarget}
          />

          <div className="docs-pane-body">
            <DocumentPreview workspaceId={workspaceId} detail={shown} compact />
          </div>
        </>
      )}
    </aside>
  );
}
