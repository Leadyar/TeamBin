import { useCallback, useEffect, useState, type KeyboardEvent } from "react";
import { formatCommandError } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { getDocument, readMarkdown, saveMarkdown } from "../../lib/tauri/documents";
import { Modal } from "../shared/Modal";
import { useConfirm } from "../shared/useConfirm";
import { MarkdownEditor } from "./MarkdownEditor";

type MarkdownEditorModalProps = {
  workspaceId: string;
  documentId: string;
  onClose: () => void;
  onSaved: () => void;
};

/** Edits a Markdown file of the library. The original in a source folder stays as it is. */
export function MarkdownEditorModal({ workspaceId, documentId, onClose, onSaved }: MarkdownEditorModalProps) {
  const { t } = useI18n();
  const { confirm, confirmDialog } = useConfirm();
  const [names, setNames] = useState<{ title: string; fileName: string } | null>(null);
  const [text, setText] = useState("");
  /** The file as last read or written; null until it is loaded. */
  const [file, setFile] = useState<{ text: string; revision: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const dirty = file !== null && text !== file.text;

  const load = useCallback(async () => {
    setError(null);
    try {
      const [detail, loaded] = await Promise.all([getDocument(workspaceId, documentId), readMarkdown(workspaceId, documentId)]);
      setNames({ title: detail.title, fileName: detail.fileName ?? "" });
      setFile(loaded);
      setText(loaded.text);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }, [workspaceId, documentId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    if (!file || !dirty || busy) return;
    setBusy(true);
    setError(null);
    try {
      const detail = await saveMarkdown(workspaceId, documentId, text, file.revision);
      setFile({ text, revision: detail.contentSha256 ?? "" });
      setJustSaved(true);
      onSaved();
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setBusy(false);
    }
  }

  const discard = () => confirm(t(($) => $.documents.markdown.discardConfirm), t(($) => $.documents.markdown.discard));

  async function close() {
    if (busy || (dirty && !(await discard()))) return;
    onClose();
  }

  async function reload() {
    if (dirty && !(await discard())) return;
    await load();
  }

  function onKeyDown(event: KeyboardEvent) {
    if ((event.metaKey || event.ctrlKey) && event.code === "KeyS") {
      event.preventDefault();
      event.stopPropagation();
      void save();
    }
  }

  const status = dirty ? t(($) => $.documents.markdown.unsaved) : justSaved ? t(($) => $.documents.markdown.saved) : "";
  return (
    <>
      <Modal
        isOpen
        onClose={() => void close()}
        closeOnEscape={!confirmDialog}
        className="docs-modal docs-md-modal"
        title={names?.title ?? t(($) => $.documents.loading)}
        subtitle={names?.fileName}
        footer={
          <div className="calendar-modal-footer">
            <span className="muted docs-md-status" role="status">
              {status}
            </span>
            <button type="button" className="btn-modal-cancel" onClick={() => void close()} disabled={busy}>
              {t(($) => $.common.close)}
            </button>
            <button type="button" className="btn-primary" onClick={() => void save()} disabled={busy || !dirty}>
              {busy ? t(($) => $.common.saving) : t(($) => $.documents.save)}
            </button>
          </div>
        }
      >
        <div className="docs-md-body" onKeyDown={onKeyDown}>
          {error && (
            <div className="sx-msg is-error" role="alert">
              <span>{error}</span>
              {file && (
                <button type="button" className="sx-btn is-sm" onClick={() => void reload()}>
                  {t(($) => $.documents.markdown.reload)}
                </button>
              )}
            </div>
          )}
          {file && <MarkdownEditor value={text} onChange={setText} label={names?.title ?? ""} initialMode="split" autoFocus />}
        </div>
      </Modal>
      {confirmDialog}
    </>
  );
}
