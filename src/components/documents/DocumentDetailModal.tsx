import { useEffect, useMemo, useState } from "react";
import { isMarkdownFile, libraryPathSegments, parseTags } from "../../lib/documents";
import { formatBytes, formatCommandError, formatDateInWorkspaceTimezone } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import {
  deleteDocument,
  getDocument,
  openDocumentFile,
  updateDocument,
  type DecisionStatus,
  type DocumentCategory,
  type DocumentDetail,
  type DocumentUpdateInput,
} from "../../lib/tauri/documents";
import { Modal } from "../shared/Modal";
import { EditIcon, ExternalLinkIcon, FolderIcon, TrashIcon } from "../shared/Icons";
import { DECISION_STATUSES } from "./DocumentCreateModal";
import { categoryLabel, FileTypeIcon, kindLabel } from "./documentLabels";
import { DocumentPreview } from "./DocumentPreview";
import { MarkdownEditor } from "./MarkdownEditor";

type DocumentDetailModalProps = {
  workspaceId: string;
  workspaceTimezone: string;
  documentId: string;
  categories: DocumentCategory[];
  /** An AI run is placing documents; category, folder and tags are locked. */
  agentBusy: boolean;
  /** Opens the editor of a Markdown file. */
  onEditMarkdown: (id: string) => void;
  onClose: () => void;
  onChanged: () => void;
};

type Draft = {
  title: string;
  url: string;
  body: string;
  decisionContext: string;
  decisionConsequences: string;
  decisionStatus: DecisionStatus;
  decidedOn: string;
  categoryId: string;
  subfolder: string;
  tags: string;
};

function draftOf(detail: DocumentDetail): Draft {
  return {
    title: detail.title,
    url: detail.url ?? "",
    body: detail.body,
    decisionContext: detail.decisionContext,
    decisionConsequences: detail.decisionConsequences,
    decisionStatus: detail.decisionStatus ?? "proposed",
    decidedOn: detail.decidedOn ?? "",
    categoryId: detail.categoryId ?? "",
    subfolder: detail.subfolder,
    tags: detail.tags.join(", "),
  };
}

/** One document: preview, text, where it came from, and its properties. */
export function DocumentDetailModal({
  workspaceId,
  workspaceTimezone,
  documentId,
  categories,
  agentBusy,
  onEditMarkdown,
  onClose,
  onChanged,
}: DocumentDetailModalProps) {
  const { locale, calendarSystem, t } = useI18n();
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setDetail(null);
    getDocument(workspaceId, documentId)
      .then((loaded) => {
        if (cancelled) return;
        setDetail(loaded);
        setDraft(draftOf(loaded));
      })
      .catch((reason) => !cancelled && setError(formatCommandError(reason)));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, documentId]);

  const dirty = useMemo(() => {
    if (!detail || !draft) return false;
    return JSON.stringify(draftOf(detail)) !== JSON.stringify(draft);
  }, [detail, draft]);

  const formatDate = (iso: string) => formatDateInWorkspaceTimezone(iso, workspaceTimezone, locale, calendarSystem, true);

  async function save() {
    if (!detail || !draft) return;
    const original = draftOf(detail);
    const changes: DocumentUpdateInput = { id: detail.id };
    if (draft.title !== original.title) changes.title = draft.title;
    if (draft.url !== original.url) changes.url = draft.url;
    if (draft.body !== original.body) changes.body = draft.body;
    if (draft.decisionContext !== original.decisionContext) changes.decisionContext = draft.decisionContext;
    if (draft.decisionConsequences !== original.decisionConsequences) changes.decisionConsequences = draft.decisionConsequences;
    if (draft.decisionStatus !== original.decisionStatus) changes.decisionStatus = draft.decisionStatus;
    if (draft.decidedOn !== original.decidedOn) changes.decidedOn = draft.decidedOn;
    if (draft.categoryId !== original.categoryId) changes.categoryId = draft.categoryId;
    if (draft.subfolder !== original.subfolder) changes.subfolder = draft.subfolder;
    if (draft.tags !== original.tags) changes.tags = parseTags(draft.tags);
    setBusy(true);
    setError(null);
    try {
      const updated = await updateDocument(workspaceId, changes);
      setDetail(updated);
      setDraft(draftOf(updated));
      setEditing(false);
      onChanged();
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setBusy(false);
    }
  }

  async function confirmReview() {
    if (!detail) return;
    setBusy(true);
    try {
      const updated = await updateDocument(workspaceId, { id: detail.id, needsReview: false });
      setDetail(updated);
      setDraft(draftOf(updated));
      onChanged();
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!detail) return;
    setBusy(true);
    try {
      await deleteDocument(workspaceId, detail.id);
      onChanged();
      onClose();
    } catch (reason) {
      setError(formatCommandError(reason));
      setBusy(false);
    }
  }

  async function open(reveal: boolean) {
    if (!detail) return;
    try {
      await openDocumentFile(workspaceId, detail.id, reveal);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((current) => (current ? { ...current, [key]: value } : current));
  const isText = detail ? detail.kind !== "file" : false;

  return (
    <Modal
      isOpen
      onClose={onClose}
      size="xl"
      className="docs-modal docs-detail-modal"
      closeOnBackdropClick={!dirty && !busy}
      title={
        detail ? (
          <div className="docs-detail-title">
            <FileTypeIcon item={detail} size={18} className="docs-row-icon" />
            <div>
              <h3 className="modal-title">
                {detail.decisionNumber != null && (
                  <span className="docs-adr">{t(($) => $.documents.decisionNumber, { number: String(detail.decisionNumber).padStart(4, "0") })} </span>
                )}
                {detail.title}
              </h3>
              <p className="modal-subtitle">{libraryPathSegments(detail.libraryPath).join(" / ") || kindLabel(t, detail.kind)}</p>
            </div>
          </div>
        ) : (
          t(($) => $.documents.loading)
        )
      }
      ariaLabel={detail?.title}
    >
      {error && (
        <div className="sx-msg is-error docs-detail-error" role="alert">
          <span>{error}</span>
        </div>
      )}
      {detail && draft && (
        <div className="docs-detail">
          <div className="docs-detail-main">
            {detail.needsReview && (
              <div className="docs-review-banner">
                <span>{t(($) => $.documents.detail.reviewBanner)}</span>
                <button type="button" className="sx-btn is-sm" disabled={busy || dirty || agentBusy} onClick={() => void confirmReview()}>
                  {t(($) => $.documents.review.keep)}
                </button>
              </div>
            )}

            {isText && editing ? (
              <div className="docs-form">
                <label className="field-stack">
                  <span>{t(($) => $.documents.create.fieldTitle)}</span>
                  <input value={draft.title} onChange={(event) => set("title", event.target.value)} />
                </label>
                {detail.kind === "link" && (
                  <label className="field-stack">
                    <span>{t(($) => $.documents.create.fieldUrl)}</span>
                    <input type="url" dir="ltr" value={draft.url} onChange={(event) => set("url", event.target.value)} />
                  </label>
                )}
                {detail.kind === "decision" && (
                  <label className="field-stack">
                    <span>{t(($) => $.documents.detail.context)}</span>
                    <textarea rows={4} value={draft.decisionContext} onChange={(event) => set("decisionContext", event.target.value)} />
                  </label>
                )}
                <div className="field-stack">
                  <span>{detail.kind === "decision" ? t(($) => $.documents.detail.decision) : t(($) => $.documents.detail.body)}</span>
                  <MarkdownEditor
                    label={detail.kind === "decision" ? t(($) => $.documents.detail.decision) : t(($) => $.documents.detail.body)}
                    value={draft.body}
                    onChange={(value) => set("body", value)}
                    breaks
                  />
                </div>
                {detail.kind === "decision" && (
                  <label className="field-stack">
                    <span>{t(($) => $.documents.detail.consequences)}</span>
                    <textarea rows={4} value={draft.decisionConsequences} onChange={(event) => set("decisionConsequences", event.target.value)} />
                  </label>
                )}
              </div>
            ) : (
              <DocumentPreview workspaceId={workspaceId} detail={detail} />
            )}
          </div>

          <aside className="docs-detail-side">
            <div className="docs-side-actions">
              {detail.kind === "link" && detail.url && (
                <a className="sx-btn is-sm is-primary" href={detail.url} target="_blank" rel="noreferrer">
                  <ExternalLinkIcon size={13} />
                  <span>{t(($) => $.common.openInBrowser)}</span>
                </a>
              )}
              {detail.absolutePath && detail.kind === "file" && (
                <button type="button" className="sx-btn is-sm is-primary" onClick={() => void open(false)}>
                  <ExternalLinkIcon size={13} />
                  <span>{t(($) => $.documents.detail.open)}</span>
                </button>
              )}
              {detail.absolutePath && (
                <button type="button" className="sx-btn is-sm" onClick={() => void open(true)}>
                  <FolderIcon size={13} />
                  <span>{t(($) => $.documents.detail.reveal)}</span>
                </button>
              )}
              {isMarkdownFile(detail) && detail.absolutePath && (
                <button type="button" className="sx-btn is-sm" disabled={busy || dirty} onClick={() => onEditMarkdown(detail.id)}>
                  <EditIcon size={13} />
                  <span>{t(($) => $.common.edit)}</span>
                </button>
              )}
              {isText && !editing && (
                <button type="button" className="sx-btn is-sm" onClick={() => setEditing(true)}>
                  <EditIcon size={13} />
                  <span>{t(($) => $.common.edit)}</span>
                </button>
              )}
            </div>

            {agentBusy && <p className="docs-frozen-note">{t(($) => $.documents.agent.frozenField)}</p>}
            <label className="field-stack">
              <span>{t(($) => $.documents.detail.category)}</span>
              <select value={draft.categoryId} disabled={agentBusy} onChange={(event) => set("categoryId", event.target.value)}>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {categoryLabel(t, category)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field-stack">
              <span>{t(($) => $.documents.detail.subfolder)}</span>
              <input value={draft.subfolder} disabled={agentBusy} onChange={(event) => set("subfolder", event.target.value)} placeholder={t(($) => $.documents.detail.subfolderHint)} />
            </label>
            <label className="field-stack">
              <span>{t(($) => $.documents.detail.tags)}</span>
              <input value={draft.tags} disabled={agentBusy} onChange={(event) => set("tags", event.target.value)} placeholder={t(($) => $.documents.detail.tagsHint)} />
            </label>
            {detail.kind === "decision" && (
              <div className="docs-form-row">
                <label className="field-stack">
                  <span>{t(($) => $.documents.detail.status)}</span>
                  <select value={draft.decisionStatus} onChange={(event) => set("decisionStatus", event.target.value as DecisionStatus)}>
                    {DECISION_STATUSES.map((value) => (
                      <option key={value} value={value}>
                        {t(($) => $.documents.decisionStatuses[value])}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field-stack">
                  <span>{t(($) => $.documents.detail.decidedOn)}</span>
                  <input type="date" value={draft.decidedOn} onChange={(event) => set("decidedOn", event.target.value)} />
                </label>
              </div>
            )}

            {(dirty || editing) && (
              <div className="docs-editor-actions">
                <span className="docs-spacer" />
                <button
                  type="button"
                  className="sx-btn is-sm"
                  disabled={busy}
                  onClick={() => {
                    setDraft(draftOf(detail));
                    setEditing(false);
                  }}
                >
                  {t(($) => $.common.cancel)}
                </button>
                <button type="button" className="sx-btn is-sm is-primary" disabled={busy || !dirty || !draft.title.trim()} onClick={() => void save()}>
                  {busy ? t(($) => $.common.saving) : t(($) => $.documents.save)}
                </button>
              </div>
            )}

            <dl className="docs-facts">
              <div>
                <dt>{t(($) => $.documents.detail.type)}</dt>
                <dd>{kindLabel(t, detail.kind)}</dd>
              </div>
              <div>
                <dt>{t(($) => $.documents.detail.placedBy)}</dt>
                <dd>{t(($) => $.documents.categorySources[detail.categorySource])}</dd>
              </div>
              {detail.sizeBytes != null && detail.kind === "file" && (
                <div>
                  <dt>{t(($) => $.documents.detail.size)}</dt>
                  <dd>{formatBytes(detail.sizeBytes)}</dd>
                </div>
              )}
              {detail.kind === "file" && detail.extractionStatus !== "none" && (
                <div>
                  <dt>{t(($) => $.documents.detail.textIndex)}</dt>
                  <dd>{t(($) => $.documents.extraction[detail.extractionStatus as Exclude<typeof detail.extractionStatus, "none">])}</dd>
                </div>
              )}
              <div>
                <dt>{t(($) => $.documents.detail.added)}</dt>
                <dd>{formatDate(detail.createdAt)}</dd>
              </div>
              <div>
                <dt>{t(($) => $.documents.detail.updated)}</dt>
                <dd>{formatDate(detail.updatedAt)}</dd>
              </div>
            </dl>

            {detail.kind === "file" && (
              <section className="docs-origins">
                <h4>{t(($) => $.documents.detail.origins)}</h4>
                {detail.origins.length === 0 ? (
                  <p className="muted">{t(($) => $.documents.detail.originsEmpty)}</p>
                ) : (
                  <ul>
                    {detail.origins.map((origin) => (
                      <li key={`${origin.sourceId}/${origin.relativePath}`}>
                        <strong>{origin.sourceName}</strong>
                        <span dir="auto">{origin.relativePath}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            <div className="docs-delete">
              {confirmDelete ? (
                <span className="docs-confirm" role="group" aria-label={t(($) => $.documents.detail.deleteConfirm)}>
                  <span>{detail.kind === "file" ? t(($) => $.documents.detail.deleteFileConfirm) : t(($) => $.documents.detail.deleteConfirm)}</span>
                  <button type="button" className="sx-btn is-sm is-danger" disabled={busy} onClick={() => void remove()}>
                    {t(($) => $.common.delete)}
                  </button>
                  <button type="button" className="sx-btn is-sm" onClick={() => setConfirmDelete(false)}>
                    {t(($) => $.common.cancel)}
                  </button>
                </span>
              ) : (
                <button type="button" className="sx-btn is-sm is-ghost is-danger" onClick={() => setConfirmDelete(true)}>
                  <TrashIcon size={13} />
                  <span>{t(($) => $.common.delete)}</span>
                </button>
              )}
            </div>
          </aside>
        </div>
      )}
    </Modal>
  );
}
