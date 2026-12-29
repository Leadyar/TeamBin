import { useEffect, useMemo, useState } from "react";
import { folderPathLabel } from "../../lib/documents";
import { formatCommandError } from "../../lib/format";
import { intlLocale, useI18n } from "../../lib/i18n";
import {
  exportDocumentsForAi,
  importDocumentAiResult,
  moveItems,
  openDocumentFile,
  searchDocuments,
  updateDocument,
  type DocumentCategory,
  type DocumentFolder,
  type DocumentItem,
  type AgentMode,
  type AgentScope,
  type DocumentSource,
} from "../../lib/tauri/documents";
import { DocumentsAgentRun } from "./DocumentsAgentRun";
import { SettingsGroup, SettingsRow } from "../shared/SettingsLayout";
import { CheckIcon, DownloadIcon, FolderIcon, SparklesIcon, UploadIcon } from "../shared/Icons";
import { categoryLabel } from "./documentLabels";
import { DocumentRow } from "./DocumentRow";
import { LibraryPicker } from "./LibraryPicker";
import { FolderProposalsReview } from "./FolderProposalsReview";

type DocumentsReviewTabProps = {
  workspaceId: string;
  categories: DocumentCategory[];
  folders: DocumentFolder[];
  sources: DocumentSource[];
  libraryReady: boolean;
  revision: number;
  onOpen: (item: DocumentItem) => void;
  onChanged: () => void;
  onError: (message: string) => void;
  onFeedback: (message: string) => void;
  onOpenSettings: () => void;
  /** An AI run is placing documents; manual choices wait for it. */
  agentBusy: boolean;
  onAgentRun: (scope: AgentScope, sourceId?: string, mode?: AgentMode) => Promise<void>;
  /** Documents moved, or folder proposals were applied or dismissed. */
  onFoldersApplied: (relocationFailures: number) => void;
};

/** Everything waiting for a decision: uncertain categories, then documents in no folder; AI help comes after. */
export function DocumentsReviewTab({
  workspaceId,
  categories,
  folders,
  sources,
  libraryReady,
  revision,
  onOpen,
  onChanged,
  onError,
  onFeedback,
  onOpenSettings,
  agentBusy,
  onAgentRun,
  onFoldersApplied,
}: DocumentsReviewTabProps) {
  const { locale, t } = useI18n();
  const numFmt = useMemo(() => new Intl.NumberFormat(intlLocale(locale)), [locale]);
  const [items, setItems] = useState<DocumentItem[]>([]);
  const [total, setTotal] = useState(0);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [unfiled, setUnfiled] = useState<DocumentItem[]>([]);
  const [unfiledTotal, setUnfiledTotal] = useState(0);
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const [placing, setPlacing] = useState<string[] | null>(null);
  const [moveBusy, setMoveBusy] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      searchDocuments(workspaceId, { needsReview: true, limit: 200 }),
      searchDocuments(workspaceId, { unfiled: true, needsReview: false, limit: 200 }),
    ])
      .then(([review, loose]) => {
        if (cancelled) return;
        setItems(review.items);
        setTotal(review.total);
        setUnfiled(loose.items);
        setUnfiledTotal(loose.total);
        // A document that left the list must not be moved by a later bulk move.
        const listed = new Set(loose.items.map((item) => item.id));
        setChecked((current) => new Set([...current].filter((id) => listed.has(id))));
      })
      .catch((reason) => !cancelled && onError(formatCommandError(reason)));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, revision, onError]);

  const byId = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  async function settle(item: DocumentItem) {
    const chosen = choices[item.id] ?? item.categoryId ?? "";
    setBusyId(item.id);
    try {
      await updateDocument(
        workspaceId,
        chosen && chosen !== item.categoryId ? { id: item.id, categoryId: chosen } : { id: item.id, needsReview: false },
      );
      setItems((current) => current.filter((entry) => entry.id !== item.id));
      setTotal((value) => Math.max(0, value - 1));
      onChanged();
    } catch (reason) {
      onError(formatCommandError(reason));
    } finally {
      setBusyId(null);
    }
  }

  /** Accepts every suggestion that was not changed in its row. */
  async function keepAll() {
    setBusyId("all");
    try {
      for (const item of items) {
        if ((choices[item.id] ?? item.categoryId) === item.categoryId) await updateDocument(workspaceId, { id: item.id, needsReview: false });
      }
    } catch (reason) {
      onError(formatCommandError(reason));
    } finally {
      setBusyId(null);
      onChanged();
    }
  }

  async function place(folderId: string | null) {
    if (!placing) return;
    setMoveBusy(true);
    setMoveError(null);
    try {
      const { relocationFailures } = await moveItems(workspaceId, placing, folderId);
      onFeedback(t(($) => $.documents.copyResult.moved, { count: placing.length }));
      setPlacing(null);
      setChecked(new Set());
      onFoldersApplied(relocationFailures);
    } catch (reason) {
      setMoveError(formatCommandError(reason));
    } finally {
      setMoveBusy(false);
    }
  }

  function toggle(id: string) {
    setChecked((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  async function exportForAi(onlyNeedsReview: boolean) {
    setAiBusy(true);
    try {
      const result = await exportDocumentsForAi(workspaceId, onlyNeedsReview);
      onFeedback(t(($) => $.documents.review.aiExported, { count: result.itemCount, path: result.path }));
      void openDocumentFile(workspaceId, null, true).catch(() => {});
    } catch (reason) {
      onError(formatCommandError(reason));
    } finally {
      setAiBusy(false);
    }
  }

  async function importFromAi() {
    setAiBusy(true);
    try {
      const result = await importDocumentAiResult(workspaceId);
      onFeedback(
        t(($) => $.documents.review.aiImported, {
          applied: numFmt.format(result.applied),
          kept: numFmt.format(result.keptManual),
          ignored: numFmt.format(result.ignored),
        }),
      );
      onChanged();
    } catch (reason) {
      onError(formatCommandError(reason));
    } finally {
      setAiBusy(false);
    }
  }

  return (
    <div className="docs-review">
      <FolderProposalsReview
        workspaceId={workspaceId}
        revision={revision}
        agentBusy={agentBusy}
        onAgentRun={onAgentRun}
        onApplied={onFoldersApplied}
        onError={onError}
      />
      <SettingsGroup
        title={t(($) => $.documents.review.title)}
        description={total > 0 ? t(($) => $.documents.review.desc, { count: total }) : undefined}
      >
        {items.length === 0 ? (
          <div className="sx-empty docs-list-empty">
            <p>{t(($) => $.documents.review.empty)}</p>
          </div>
        ) : (
          <>
            {items.length > 1 && (
              <div className="docs-queue-head">
                <button type="button" className="sx-btn is-sm is-ghost" disabled={agentBusy || busyId !== null} onClick={() => void keepAll()}>
                  <CheckIcon size={13} />
                  <span>{t(($) => $.documents.review.keepAll)}</span>
                </button>
              </div>
            )}
            <ul className="sx-card docs-list">
              {items.map((item) => {
                const value = choices[item.id] ?? item.categoryId ?? "";
                const changed = value !== (item.categoryId ?? "");
                return (
                  <DocumentRow
                    key={item.id}
                    item={item}
                    category={item.categoryId ? byId.get(item.categoryId) : undefined}
                    query=""
                    location={folderPathLabel(item.folderId, folders) || t(($) => $.documents.folders.unfiled)}
                    onOpen={onOpen}
                    actions={
                      <>
                        <select
                          className="sx-input docs-review-select"
                          value={value}
                          disabled={agentBusy}
                          onChange={(event) => setChoices((current) => ({ ...current, [item.id]: event.target.value }))}
                          aria-label={t(($) => $.documents.detail.category)}
                        >
                          {categories.map((category) => (
                            <option key={category.id} value={category.id}>
                              {categoryLabel(t, category)}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className={`sx-btn is-sm ${changed ? "is-primary" : ""}`}
                          disabled={agentBusy || busyId !== null}
                          onClick={() => void settle(item)}
                        >
                          <CheckIcon size={13} />
                          <span>{changed ? t(($) => $.documents.review.move) : t(($) => $.documents.review.keep)}</span>
                        </button>
                      </>
                    }
                  />
                );
              })}
            </ul>
          </>
        )}
      </SettingsGroup>

      {unfiled.length > 0 && (
        <SettingsGroup title={t(($) => $.documents.folders.unfiled)} description={t(($) => $.documents.review.unfiledDesc, { count: unfiledTotal })}>
          <div className="docs-queue-head">
            <button
              type="button"
              className={`sx-btn is-sm ${checked.size > 0 ? "is-primary" : ""}`}
              disabled={agentBusy || checked.size === 0}
              onClick={() => setPlacing([...checked])}
            >
              <FolderIcon size={13} />
              <span>{t(($) => $.documents.folders.move)}</span>
            </button>
            <label>
              <span>
                {checked.size > 0 ? t(($) => $.documents.review.selected, { count: checked.size }) : t(($) => $.documents.review.selectAll)}
              </span>
              <input
                type="checkbox"
                checked={checked.size === unfiled.length}
                disabled={agentBusy}
                onChange={(event) => setChecked(new Set(event.target.checked ? unfiled.map((item) => item.id) : []))}
              />
            </label>
          </div>
          <ul className="sx-card docs-list docs-queue">
            {unfiled.map((item) => (
              <DocumentRow
                key={item.id}
                item={item}
                category={item.categoryId ? byId.get(item.categoryId) : undefined}
                query=""
                onOpen={onOpen}
                selected={checked.has(item.id)}
                actions={
                  <>
                    <button
                      type="button"
                      className="tm-icon-btn"
                      disabled={agentBusy}
                      onClick={() => setPlacing([item.id])}
                      aria-label={`${t(($) => $.documents.folders.move)}: ${item.title}`}
                      title={t(($) => $.documents.folders.move)}
                    >
                      <FolderIcon size={15} />
                    </button>
                    <input
                      type="checkbox"
                      checked={checked.has(item.id)}
                      disabled={agentBusy}
                      onChange={() => toggle(item.id)}
                      aria-label={item.title}
                    />
                  </>
                }
              />
            ))}
          </ul>
        </SettingsGroup>
      )}

      <DocumentsAgentRun
        workspaceId={workspaceId}
        sources={sources}
        libraryReady={libraryReady}
        revision={revision}
        running={agentBusy}
        onOpenSettings={onOpenSettings}
        onRun={onAgentRun}
        onError={onError}
      />

      <SettingsGroup
        title={t(($) => $.documents.review.aiTitle)}
        description={t(($) => $.documents.review.aiDesc)}
        aside={<SparklesIcon size={15} className="muted" />}
      >
        <details className="sx-card docs-ai-files">
          <summary>{t(($) => $.documents.review.aiOpen)}</summary>
          <SettingsRow label={t(($) => $.documents.review.aiExportLabel)} hint={t(($) => $.documents.review.aiExportHint)}>
            <button type="button" className="sx-btn is-sm" disabled={!libraryReady || aiBusy} onClick={() => void exportForAi(true)}>
              <DownloadIcon size={13} />
              <span>{t(($) => $.documents.review.aiExportReview)}</span>
            </button>
            <button type="button" className="sx-btn is-sm is-ghost" disabled={!libraryReady || aiBusy} onClick={() => void exportForAi(false)}>
              <span>{t(($) => $.documents.review.aiExportAll)}</span>
            </button>
          </SettingsRow>
          <SettingsRow label={t(($) => $.documents.review.aiImportLabel)} hint={t(($) => $.documents.review.aiImportHint)}>
            <button type="button" className="sx-btn is-sm" disabled={!libraryReady || aiBusy || agentBusy} onClick={() => void importFromAi()}>
              <UploadIcon size={13} />
              <span>{t(($) => $.documents.review.aiImport)}</span>
            </button>
          </SettingsRow>
        </details>
      </SettingsGroup>

      {placing && (
        <LibraryPicker
          select="folder"
          workspaceId={workspaceId}
          current={{ type: "unfiled" }}
          noFolderLabel={t(($) => $.documents.folders.noFolder)}
          hint={t(($) => $.documents.folders.moveHint)}
          confirmLabel={t(($) => $.documents.folders.moveHere)}
          onFoldersChanged={() => onFoldersApplied(0)}
          title={t(($) => $.documents.folders.moveTitle, { count: placing.length })}
          busy={moveBusy}
          error={moveError}
          onClose={() => {
            setPlacing(null);
            setMoveError(null);
          }}
          onPick={(target) => void place(target.type === "folder" ? target.folderId : null)}
        />
      )}
    </div>
  );
}
