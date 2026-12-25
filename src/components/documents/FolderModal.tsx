import { useMemo, useState, type FormEvent } from "react";
import { buildFolderTree, flattenFolderTree, folderPathLabel, folderSubtreeIds } from "../../lib/documents";
import { formatCommandError } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import {
  deleteFolder,
  saveFolder,
  type DocumentFolder,
  type FolderSaveInput,
  type FolderSection,
} from "../../lib/tauri/documents";
import { TrashIcon } from "../shared/Icons";
import { Modal } from "../shared/Modal";

/** What the modal edits: a new folder under a parent or at a section's top, or an existing one. */
export type FolderModalTarget =
  | { mode: "create"; parentId: string | null; section: FolderSection }
  | { mode: "edit"; folder: DocumentFolder; confirmDelete?: boolean };

type FolderModalProps = {
  workspaceId: string;
  folders: DocumentFolder[];
  target: FolderModalTarget;
  onClose: () => void;
  /** New folder list after a change, the saved folder (null after delete), and failed relocations. */
  onSaved: (folders: DocumentFolder[], folder: DocumentFolder | null, relocationFailures: number) => void;
};

const ROOT_PREFIX = "root:";

/** Create, rename, move, or delete a document folder. Files are never deleted. */
export function FolderModal({ workspaceId, folders, target, onClose, onSaved }: FolderModalProps) {
  const { t } = useI18n();
  const editing = target.mode === "edit" ? target.folder : null;
  const [title, setTitle] = useState(editing?.title ?? "");
  const [description, setDescription] = useState(editing?.description ?? "");
  const initialPlace = editing ? (editing.parentId ?? `${ROOT_PREFIX}${editing.section}`) : "";
  const [place, setPlace] = useState(initialPlace);
  const [confirmDelete, setConfirmDelete] = useState(target.mode === "edit" && Boolean(target.confirmDelete));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sectionLabel = (section: FolderSection) =>
    section === "subject" ? t(($) => $.documents.folders.sectionSubjects) : t(($) => $.documents.folders.sectionThirdParty);

  const placeOptions = useMemo(() => {
    if (!editing) return [];
    const blocked = folderSubtreeIds(editing.id, folders);
    const tree = buildFolderTree(folders);
    const sections: FolderSection[] = ["subject", "third_party"];
    return sections.map((section) => ({
      section,
      folders: flattenFolderTree(tree[section]).filter((node) => !blocked.has(node.folder.id)),
    }));
  }, [editing, folders]);

  const parentLabel =
    target.mode === "create"
      ? target.parentId
        ? folderPathLabel(target.parentId, folders)
        : sectionLabel(target.section)
      : null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const input: FolderSaveInput = { title: title.trim(), description: description.trim() };
      if (target.mode === "create") {
        if (target.parentId) input.parentId = target.parentId;
        else input.section = target.section;
      } else {
        input.id = target.folder.id;
        if (place !== initialPlace) {
          if (place.startsWith(ROOT_PREFIX)) input.section = place.slice(ROOT_PREFIX.length) as FolderSection;
          else input.parentId = place;
        }
      }
      const result = await saveFolder(workspaceId, input);
      onSaved(result.folders, result.folder, result.relocationFailures);
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!editing) return;
    setBusy(true);
    setError(null);
    try {
      const result = await deleteFolder(workspaceId, editing.id);
      onSaved(result.folders, null, result.relocationFailures);
    } catch (reason) {
      setError(formatCommandError(reason));
      setBusy(false);
    }
  }

  const formId = "docs-folder-form";
  return (
    <Modal
      isOpen
      onClose={onClose}
      size="md"
      className="docs-modal"
      title={editing ? t(($) => $.documents.folders.editTitle) : t(($) => $.documents.folders.createTitle)}
      subtitle={parentLabel ? t(($) => $.documents.folders.createIn, { place: parentLabel }) : t(($) => $.documents.folders.editHint)}
      closeOnBackdropClick={!busy}
      footer={
        <div className="calendar-modal-footer docs-folder-footer">
          {editing &&
            (confirmDelete ? (
              <div className="docs-confirm-inline" role="alert">
                <span>{t(($) => $.documents.folders.deleteConfirm)}</span>
                <button type="button" className="sx-btn is-sm is-danger" disabled={busy} onClick={() => void remove()}>
                  {t(($) => $.common.delete)}
                </button>
                <button type="button" className="sx-btn is-sm" disabled={busy} onClick={() => setConfirmDelete(false)}>
                  {t(($) => $.common.cancel)}
                </button>
              </div>
            ) : (
              <button type="button" className="sx-btn is-sm is-ghost is-danger docs-folder-delete" disabled={busy} onClick={() => setConfirmDelete(true)}>
                <TrashIcon size={13} />
                <span>{t(($) => $.documents.folders.delete)}</span>
              </button>
            ))}
          <button type="button" className="btn-modal-cancel" onClick={onClose} disabled={busy}>
            {t(($) => $.common.cancel)}
          </button>
          <button type="submit" form={formId} className="btn-primary" disabled={busy || !title.trim() || confirmDelete}>
            {busy ? t(($) => $.common.saving) : t(($) => $.documents.save)}
          </button>
        </div>
      }
    >
      <form id={formId} className="docs-form" onSubmit={submit}>
        {error && (
          <div className="sx-msg is-error" role="alert">
            <span>{error}</span>
          </div>
        )}
        <label className="field-stack">
          <span>{t(($) => $.documents.folders.fieldTitle)}</span>
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={t(($) => $.documents.folders.titleHint)}
            required
            autoFocus
            dir="auto"
          />
        </label>
        <label className="field-stack">
          <span>{t(($) => $.documents.folders.fieldDescription)}</span>
          <textarea rows={3} value={description} onChange={(event) => setDescription(event.target.value)} dir="auto" />
        </label>
        {editing && (
          <label className="field-stack">
            <span>{t(($) => $.documents.folders.fieldPlace)}</span>
            <select value={place} onChange={(event) => setPlace(event.target.value)}>
              {placeOptions.map((group) => (
                <optgroup key={group.section} label={sectionLabel(group.section)}>
                  <option value={`${ROOT_PREFIX}${group.section}`}>{t(($) => $.documents.folders.topLevel, { section: sectionLabel(group.section) })}</option>
                  {group.folders.map((node) => (
                    <option key={node.folder.id} value={node.folder.id}>
                      {`${" ".repeat(node.depth + 1)}${node.folder.title}`}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
        )}
        <p className="muted docs-folder-note">{t(($) => $.documents.folders.diskNote)}</p>
      </form>
    </Modal>
  );
}
