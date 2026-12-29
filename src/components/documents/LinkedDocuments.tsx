import { useCallback, useEffect, useState } from "react";
import { formatCommandError } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import {
  documentsForTarget,
  linkDocument,
  unlinkDocument,
  type DocumentFolder,
  type DocumentItem,
  type DocumentLinkTarget,
  type DocumentsForTarget,
} from "../../lib/tauri/documents";
import { FolderIcon, PaperclipIcon, XIcon } from "../shared/Icons";
import { useDocumentNavigation } from "./DocumentNavigation";
import { LibraryPicker, type DocumentPick } from "./LibraryPicker";
import { FileTypeIcon } from "./documentLabels";

type LinkedDocumentsProps = {
  workspaceId: string;
  targetType: DocumentLinkTarget;
  targetId: string;
  /** Section heading; defaults to "Documents". */
  title?: string;
  /** Opens a document; defaults to the app's Documents screen navigation. */
  onOpenDocument?: (documentId: string) => void;
  /** Opens a folder; defaults to the app's Documents screen navigation. */
  onOpenFolder?: (folderId: string) => void;
  /**
   * Runs before navigating away (for example to save a draft first). Return
   * false to stay.
   */
  beforeNavigate?: () => boolean | Promise<boolean>;
};

/** Documents and folders linked to one record (a task, a meeting), with attach and unlink. */
export function LinkedDocuments({ workspaceId, targetType, targetId, title, onOpenDocument, onOpenFolder, beforeNavigate }: LinkedDocumentsProps) {
  const { t } = useI18n();
  const navigation = useDocumentNavigation();
  const [data, setData] = useState<DocumentsForTarget | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await documentsForTarget(workspaceId, targetType, targetId));
    } catch (reason) {
      setData({ items: [], folders: [] });
      setError(formatCommandError(reason));
    }
  }, [workspaceId, targetType, targetId]);

  useEffect(() => {
    setData(null);
    setPicking(false);
    setError(null);
    void load();
  }, [load]);

  async function mutate(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      // Also after an error: some of several documents may be linked by then.
      await load();
      setBusy(false);
    }
  }

  function attach(picks: DocumentPick[]) {
    setPicking(false);
    void mutate(async () => {
      for (const pick of picks) {
        await linkDocument(workspaceId, pick.type === "item" ? pick.item.id : { folderId: pick.folder.id }, targetType, targetId);
      }
    });
  }

  const closePicker = useCallback(() => setPicking(false), []);

  const openDocument = onOpenDocument ?? navigation?.openDocument;
  const openFolder = onOpenFolder ?? navigation?.openFolder;

  async function go(open: (() => void) | undefined) {
    if (!open) return;
    if (beforeNavigate && !(await beforeNavigate())) return;
    open();
  }

  return (
    <section className="docs-linked" aria-label={title ?? t(($) => $.documents.linked.title)}>
      <div className="docs-linked-head">
        <h4>{title ?? t(($) => $.documents.linked.title)}</h4>
        <button type="button" className="sx-btn is-sm is-ghost" aria-haspopup="dialog" disabled={busy || data === null} onClick={() => setPicking(true)}>
          <PaperclipIcon size={13} />
          <span>{t(($) => $.documents.linked.attach)}</span>
        </button>
      </div>
      {error && <p className="docs-linked-error">{error}</p>}
      <LinkedDocumentsList
        items={data?.items ?? []}
        folders={data?.folders ?? []}
        loading={data === null}
        busy={busy}
        onOpenItem={openDocument ? (id) => void go(() => openDocument(id)) : undefined}
        onOpenFolder={openFolder ? (id) => void go(() => openFolder(id)) : undefined}
        onUnlinkItem={(id) => void mutate(() => unlinkDocument(workspaceId, id, targetType, targetId))}
        onUnlinkFolder={(id) => void mutate(() => unlinkDocument(workspaceId, { folderId: id }, targetType, targetId))}
      />
      {picking && (
        <LibraryPicker
          select="documents"
          workspaceId={workspaceId}
          excludeItemIds={(data?.items ?? []).map((item) => item.id)}
          excludeFolderIds={(data?.folders ?? []).map((folder) => folder.id)}
          onAttach={attach}
          onClose={closePicker}
        />
      )}
    </section>
  );
}

type LinkedDocumentsListProps = {
  items: DocumentItem[];
  folders: DocumentFolder[];
  loading?: boolean;
  busy?: boolean;
  onOpenItem?: (id: string) => void;
  onOpenFolder?: (id: string) => void;
  onUnlinkItem: (id: string) => void;
  onUnlinkFolder: (id: string) => void;
};

/** Compact rows for linked folders and documents. */
export function LinkedDocumentsList({ items, folders, loading = false, busy = false, onOpenItem, onOpenFolder, onUnlinkItem, onUnlinkFolder }: LinkedDocumentsListProps) {
  const { t } = useI18n();
  if (loading) return <p className="docs-linked-empty muted">{t(($) => $.documents.loading)}</p>;
  if (items.length === 0 && folders.length === 0) return <p className="docs-linked-empty muted">{t(($) => $.documents.linked.empty)}</p>;
  const unlinkLabel = t(($) => $.documents.linked.unlink);
  return (
    <ul className="docs-linked-list">
      {folders.map((folder) => (
        <li key={`folder-${folder.id}`} className="docs-linked-item">
          <button type="button" className="docs-linked-row" disabled={!onOpenFolder} onClick={() => onOpenFolder?.(folder.id)}>
            <span className="docs-type-icon docs-linked-icon docs-folder-glyph" aria-hidden="true">
              <FolderIcon size={14} />
            </span>
            <span className="docs-linked-copy">
              <span className="docs-linked-title" dir="auto">
                {folder.title}
              </span>
              <span className="docs-linked-meta">{t(($) => $.documents.folders.itemCount, { count: folder.totalCount })}</span>
            </span>
          </button>
          <button type="button" className="tm-icon-btn" disabled={busy} onClick={() => onUnlinkFolder(folder.id)} aria-label={unlinkLabel} title={unlinkLabel}>
            <XIcon size={13} />
          </button>
        </li>
      ))}
      {items.map((item) => (
        <li key={item.id} className="docs-linked-item">
          <button type="button" className="docs-linked-row" disabled={!onOpenItem} onClick={() => onOpenItem?.(item.id)}>
            <FileTypeIcon item={item} size={14} className="docs-linked-icon" />
            <span className="docs-linked-copy">
              <span className="docs-linked-title" dir="auto">
                {item.title}
              </span>
              {item.fileName && item.fileName !== item.title && (
                <span className="docs-linked-meta" dir="auto">
                  {item.fileName}
                </span>
              )}
            </span>
          </button>
          <button type="button" className="tm-icon-btn" disabled={busy} onClick={() => onUnlinkItem(item.id)} aria-label={unlinkLabel} title={unlinkLabel}>
            <XIcon size={13} />
          </button>
        </li>
      ))}
    </ul>
  );
}
