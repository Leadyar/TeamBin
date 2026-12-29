import { useState, type FormEvent } from "react";
import { parseTags } from "../../lib/documents";
import { formatCommandError } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import {
  createDocument,
  type DecisionStatus,
  type DocumentCategory,
  type DocumentDetail,
  type DocumentKind,
} from "../../lib/tauri/documents";
import { Modal } from "../shared/Modal";
import { categoryLabel } from "./documentLabels";
import { MarkdownEditor } from "./MarkdownEditor";

export const DECISION_STATUSES: DecisionStatus[] = ["proposed", "accepted", "rejected", "superseded", "deprecated"];

type DocumentCreateModalProps = {
  workspaceId: string;
  kind: Exclude<DocumentKind, "file">;
  categories: DocumentCategory[];
  /** Folder open in the library when the form was started; the new item is placed there. */
  folderId?: string | null;
  onClose: () => void;
  onCreated: (detail: DocumentDetail) => void;
};

/** Form for a link, a note, or a technical decision (ADR). */
export function DocumentCreateModal({ workspaceId, kind, categories, folderId, onClose, onCreated }: DocumentCreateModalProps) {
  const { t } = useI18n();
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [body, setBody] = useState("");
  const [context, setContext] = useState("");
  const [consequences, setConsequences] = useState("");
  const [status, setStatus] = useState<DecisionStatus>("proposed");
  const [decidedOn, setDecidedOn] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [tags, setTags] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const detail = await createDocument(workspaceId, {
        kind,
        title,
        url: kind === "link" ? url : undefined,
        body,
        categoryId: categoryId || undefined,
        folderId: folderId ?? undefined,
        tags: parseTags(tags),
        ...(kind === "decision"
          ? { decisionStatus: status, decisionContext: context, decisionConsequences: consequences, decidedOn: decidedOn || undefined }
          : {}),
      });
      onCreated(detail);
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setBusy(false);
    }
  }

  const formId = "docs-create-form";
  return (
    <Modal
      isOpen
      onClose={onClose}
      size={kind === "decision" ? "lg" : "md"}
      className={`docs-modal ${kind === "decision" ? "is-wide" : ""}`}
      title={t(($) => $.documents.create.title[kind])}
      subtitle={t(($) => $.documents.addHints[kind])}
      closeOnBackdropClick={!busy}
      footer={
        <div className="calendar-modal-footer">
          <button type="button" className="btn-modal-cancel" onClick={onClose} disabled={busy}>
            {t(($) => $.common.cancel)}
          </button>
          <button type="submit" form={formId} className="btn-primary" disabled={busy || !title.trim()}>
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
          <span>{t(($) => $.documents.create.fieldTitle)}</span>
          <input value={title} onChange={(event) => setTitle(event.target.value)} required autoFocus />
        </label>
        {kind === "link" && (
          <label className="field-stack">
            <span>{t(($) => $.documents.create.fieldUrl)}</span>
            <input type="url" dir="ltr" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://" required />
          </label>
        )}
        {kind === "decision" && (
          <>
            <div className="docs-form-row">
              <label className="field-stack">
                <span>{t(($) => $.documents.detail.status)}</span>
                <select value={status} onChange={(event) => setStatus(event.target.value as DecisionStatus)}>
                  {DECISION_STATUSES.map((value) => (
                    <option key={value} value={value}>
                      {t(($) => $.documents.decisionStatuses[value])}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field-stack">
                <span>{t(($) => $.documents.detail.decidedOn)}</span>
                <input type="date" value={decidedOn} onChange={(event) => setDecidedOn(event.target.value)} />
              </label>
            </div>
            <label className="field-stack">
              <span>{t(($) => $.documents.detail.context)}</span>
              <textarea rows={3} value={context} onChange={(event) => setContext(event.target.value)} placeholder={t(($) => $.documents.create.contextHint)} />
            </label>
          </>
        )}
        <div className="field-stack">
          <span>{kind === "decision" ? t(($) => $.documents.detail.decision) : t(($) => $.documents.detail.body)}</span>
          <MarkdownEditor
            label={kind === "decision" ? t(($) => $.documents.detail.decision) : t(($) => $.documents.detail.body)}
            value={body}
            onChange={setBody}
            placeholder={kind === "decision" ? t(($) => $.documents.create.decisionHint) : undefined}
            breaks
          />
        </div>
        {kind === "decision" && (
          <label className="field-stack">
            <span>{t(($) => $.documents.detail.consequences)}</span>
            <textarea rows={3} value={consequences} onChange={(event) => setConsequences(event.target.value)} placeholder={t(($) => $.documents.create.consequencesHint)} />
          </label>
        )}
        <div className="docs-form-row">
          <label className="field-stack">
            <span>{t(($) => $.documents.detail.category)}</span>
            <select value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
              <option value="">{t(($) => $.documents.create.categoryAuto)}</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {categoryLabel(t, category)}
                </option>
              ))}
            </select>
          </label>
          <label className="field-stack">
            <span>{t(($) => $.documents.detail.tags)}</span>
            <input value={tags} onChange={(event) => setTags(event.target.value)} placeholder={t(($) => $.documents.detail.tagsHint)} />
          </label>
        </div>
      </form>
    </Modal>
  );
}
