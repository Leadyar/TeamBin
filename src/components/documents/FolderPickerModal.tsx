import { useMemo, useState } from "react";
import { buildFolderTree, flattenFolderTree } from "../../lib/documents";
import { useI18n } from "../../lib/i18n";
import type { DocumentFolder, FolderSection } from "../../lib/tauri/documents";
import { FolderIcon, InboxIcon, SearchIcon } from "../shared/Icons";
import { Modal } from "../shared/Modal";

type FolderPickerModalProps = {
  folders: DocumentFolder[];
  /** Folder the documents are in now (null: unfiled; undefined: several places). */
  currentFolderId?: string | null;
  title: string;
  /** "choose" only picks a folder; there is no "no folder". */
  mode?: "move" | "copy" | "choose";
  busy?: boolean;
  error?: string | null;
  onClose: () => void;
  onPick: (folderId: string | null) => void;
};

/** Choose where documents go: any folder, or no folder (back to the category layout). */
export function FolderPickerModal({ folders, currentFolderId, title, mode = "move", busy = false, error, onClose, onPick }: FolderPickerModalProps) {
  const { t } = useI18n();
  const [choice, setChoice] = useState<string | null>(currentFolderId ?? null);
  const [filter, setFilter] = useState("");

  const groups = useMemo(() => {
    const tree = buildFolderTree(folders);
    const needle = filter.trim().toLowerCase();
    const sections: FolderSection[] = ["subject", "third_party"];
    return sections.map((section) => ({
      section,
      nodes: flattenFolderTree(tree[section]).filter((node) => !needle || node.folder.title.toLowerCase().includes(needle)),
    }));
  }, [folders, filter]);

  const sectionLabel = (section: FolderSection) =>
    section === "subject" ? t(($) => $.documents.folders.sectionSubjects) : t(($) => $.documents.folders.sectionThirdParty);

  return (
    <Modal
      isOpen
      onClose={onClose}
      size="md"
      className="docs-modal"
      title={title}
      subtitle={mode === "choose" ? undefined : mode === "copy" ? t(($) => $.documents.folders.copyHint) : t(($) => $.documents.folders.moveHint)}
      closeOnBackdropClick={!busy}
      footer={
        <div className="calendar-modal-footer">
          <button type="button" className="btn-modal-cancel" onClick={onClose} disabled={busy}>
            {t(($) => $.common.cancel)}
          </button>
          <button type="button" className="btn-primary" disabled={busy || (mode === "choose" && choice === null) || (currentFolderId !== undefined && choice === currentFolderId)} onClick={() => onPick(choice)}>
            {busy ? t(($) => $.common.saving) : mode === "choose" ? t(($) => $.documents.folders.chooseHere) : mode === "copy" ? t(($) => $.documents.folders.copyHere) : t(($) => $.documents.folders.moveHere)}
          </button>
        </div>
      }
    >
      <div className="docs-picker">
        {error && (
          <div className="sx-msg is-error" role="alert">
            <span>{error}</span>
          </div>
        )}
        {folders.length > 8 && (
          <label className="tm-search">
            <SearchIcon size={15} />
            <input
              type="search"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder={t(($) => $.documents.folders.filterFolders)}
              aria-label={t(($) => $.documents.folders.filterFolders)}
            />
          </label>
        )}
        <ul className="docs-picker-list" role="listbox" aria-label={title}>
          {mode !== "choose" && (
            <li>
              <button
                type="button"
                role="option"
                aria-selected={choice === null}
                className={`docs-picker-option ${choice === null ? "is-active" : ""}`}
                onClick={() => setChoice(null)}
              >
                <InboxIcon size={14} />
                <span>{t(($) => $.documents.folders.noFolder)}</span>
              </button>
            </li>
          )}
          {groups.map((group) => (
            <li key={group.section}>
              <span className="docs-picker-heading">{sectionLabel(group.section)}</span>
              {group.nodes.length === 0 ? (
                <span className="docs-picker-empty muted">{t(($) => $.documents.folders.noFolders)}</span>
              ) : (
                <ul>
                  {group.nodes.map((node) => (
                    <li key={node.folder.id}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={choice === node.folder.id}
                        className={`docs-picker-option ${choice === node.folder.id ? "is-active" : ""}`}
                        style={{ paddingInlineStart: `${0.65 + node.depth * 1}rem` }}
                        onClick={() => setChoice(node.folder.id)}
                        onDoubleClick={() => onPick(node.folder.id)}
                      >
                        <FolderIcon size={14} />
                        <span dir="auto">{node.folder.title}</span>
                        {node.folder.id === currentFolderId && <small className="muted">{t(($) => $.documents.folders.current)}</small>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}
