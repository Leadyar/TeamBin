import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { scanSummaryParts, type LibraryLocation } from "../../lib/documents";
import { formatCommandError } from "../../lib/format";
import { intlLocale, useI18n } from "../../lib/i18n";
import {
  getDocumentSettings,
  importDocumentPaths,
  onDocumentScanProgress,
  scanDocumentSources,
  syncDocumentLibrary,
  listFolders,
  type DocumentFolder,
  type DocumentKind,
  type DocumentSettings,
  type FolderSection,
  type ImportSummary,
  type ScanProgress,
} from "../../lib/tauri/documents";
import { AlertIcon, AlignLeftIcon, CheckCircleIcon, LightbulbIcon, LinkIcon, PlusIcon, RefreshIcon, XIcon } from "../shared/Icons";
import { AgentProgressBand } from "./AgentProgressBand";
import { DocumentCreateModal } from "./DocumentCreateModal";
import { DocumentDetailModal } from "./DocumentDetailModal";
import { DocumentsLibraryTab } from "./DocumentsLibraryTab";
import { MarkdownEditorModal } from "./MarkdownEditorModal";
import { DocumentsReviewTab } from "./DocumentsReviewTab";
import { DocumentsCategoriesTab } from "./DocumentsCategoriesTab";
import { DocumentsSettingsTab } from "./DocumentsSettingsTab";
import { LooseEntriesBand } from "./LooseEntriesBand";
import { useAgentRun } from "./useAgentRun";

import type { OpenableTarget } from "./DocumentUsage";

type TabId = "library" | "review" | "categories" | "settings";

const SETTLE_RETRY_MS = 4000;

export type DocumentsViewProps = {
  workspaceId: string;
  workspaceName: string;
  workspaceTimezone: string;
  /** Document to open on arrival (from global search). */
  openDocumentId?: string | null;
  onOpenDocumentHandled?: () => void;
  /** Folder to open on arrival (from a linked folder elsewhere in the app). */
  openFolderId?: string | null;
  onOpenFolderHandled?: () => void;
  /** Show the settings on arrival. */
  openSettings?: boolean;
  onOpenSettingsHandled?: () => void;
  /** Opens Settings › AI assistant (the shared Claude connection). */
  onOpenAiSettings?: () => void;
  onOpenTarget?: (type: OpenableTarget, id: string) => void;
};

/** Document collector: a searchable library of team files, links, notes, and decisions. */
export function DocumentsView({
  workspaceId,
  workspaceName,
  workspaceTimezone,
  openDocumentId,
  onOpenDocumentHandled,
  openFolderId,
  onOpenFolderHandled,
  openSettings = false,
  onOpenSettingsHandled,
  onOpenAiSettings,
  onOpenTarget,
}: DocumentsViewProps) {
  const { locale, t } = useI18n();
  const numFmt = useMemo(() => new Intl.NumberFormat(intlLocale(locale)), [locale]);
  const [settings, setSettings] = useState<DocumentSettings | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>("library");
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [createKind, setCreateKind] = useState<Exclude<DocumentKind, "file"> | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editingFile, setEditingFile] = useState<{ id: string; fromDetails: boolean } | null>(null);
  const [folders, setFolders] = useState<DocumentFolder[]>([]);
  const [location, setLocation] = useState<LibraryLocation>({ type: "all" });
  // Opening a folder from elsewhere starts without the search left in the library.
  const [visit, setVisit] = useState(0);
  /** Category the library opens with; only for the visit that asked for it. */
  const [shownCategory, setShownCategory] = useState("");
  const [warning, setWarning] = useState<string | null>(null);
  /** Entries of the library folder that need a section from the user. */
  const [loose, setLoose] = useState<string[]>([]);
  /** Counts up while files are still being copied into the library folder. */
  const [settling, setSettling] = useState(0);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const working = useRef(false);
  // Bumped after any change so lists reload.
  const [revision, setRevision] = useState(0);
  const addMenuRef = useRef<HTMLDivElement | null>(null);

  const reload = useCallback(async () => {
    try {
      const [nextSettings, nextFolders] = await Promise.all([getDocumentSettings(workspaceId), listFolders(workspaceId)]);
      setSettings(nextSettings);
      setFolders(nextFolders);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }, [workspaceId]);

  const foldersChanged = useCallback(
    (next: DocumentFolder[] | null, relocationFailures: number) => {
      if (next) setFolders(next);
      setWarning(relocationFailures > 0 ? t(($) => $.documents.folders.relocationWarning, { count: relocationFailures }) : null);
      setRevision((value) => value + 1);
      void reload();
    },
    [reload, t],
  );

  const changed = useCallback(() => {
    setRevision((value) => value + 1);
    void reload();
  }, [reload]);

  const agent = useAgentRun(workspaceId, { onFeedback: setFeedback, onError: setError, onChanged: changed });
  // Manual categorization is paused while Claude is placing documents.
  const agentBusy = agent.run !== null;

  useEffect(() => {
    setSettings(null);
    setFolders([]);
    setLocation({ type: "all" });
    setLoose([]);
    setSettling(0);
    void reload();
  }, [reload]);

  useEffect(() => {
    if (openFolderId) {
      setLocation({ type: "folder", folderId: openFolderId });
      setShownCategory("");
      setVisit((value) => value + 1);
      setActiveTab("library");
      onOpenFolderHandled?.();
    }
  }, [openFolderId, onOpenFolderHandled]);

  useEffect(() => {
    if (openDocumentId) {
      setOpenId(openDocumentId);
      setActiveTab("library");
      onOpenDocumentHandled?.();
    }
  }, [openDocumentId, onOpenDocumentHandled]);

  useEffect(() => {
    if (openSettings) {
      setActiveTab("settings");
      onOpenSettingsHandled?.();
    }
  }, [openSettings, onOpenSettingsHandled]);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void onDocumentScanProgress((next) => {
      // Events reach every open Documents view; a quiet job with work to do shows it.
      if (!working.current) return;
      setScanning(true);
      setProgress(next);
    }).then((stop) => {
      if (cancelled) stop();
      else unlisten = stop;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!addOpen) return;
    function close(event: MouseEvent) {
      if (!addMenuRef.current?.contains(event.target as Node)) setAddOpen(false);
    }
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [addOpen]);

  // A finished job's message goes away once the user moves on, not only by its close button.
  useEffect(() => setFeedback(null), [activeTab, location]);

  useEffect(() => {
    if (activeTab !== "library") setShownCategory("");
  }, [activeTab]);

  /**
   * Runs one scan, import, or sync at a time; the backend refuses a second one.
   * A quiet job shows nothing unless it changed something.
   */
  const runJob = useCallback(
    (job: () => Promise<string | null>, quiet = false) => {
      if (quiet && working.current) return;
      queue.current = queue.current.then(async () => {
        working.current = true;
        setProgress(null);
        if (!quiet) {
          setScanning(true);
          setError(null);
          setFeedback(null);
        }
        let message: string | null = null;
        try {
          message = await job();
          if (message) setFeedback(message);
        } catch (reason) {
          // A quiet job runs again on the next focus, and the button shows what is wrong.
          if (!quiet) setError(formatCommandError(reason));
        } finally {
          working.current = false;
          setScanning(false);
          setProgress(null);
          if (message || !quiet) changed();
        }
      });
    },
    [changed],
  );

  const describeScan = useCallback(
    (...summaries: Parameters<typeof scanSummaryParts>) =>
      scanSummaryParts(...summaries)
        .map(({ key, count }) => t(($) => $.documents.scanResult[key], { count }))
        .join(" · "),
    [t],
  );

  function runScan(sourceId: string) {
    runJob(async () => describeScan(await scanDocumentSources(workspaceId, sourceId)) || t(($) => $.documents.scanNothing));
  }

  /** The button: the library folder, the source folders, and what is wrong with either. */
  function runSync(filing?: Parameters<typeof syncDocumentLibrary>[1]) {
    runJob(async () => {
      const library = await syncDocumentLibrary(workspaceId, filing);
      setLoose(library.loose);
      setSettling((value) => (library.settling ? value + 1 : 0));
      const sources = !filing && activeSources > 0 ? [await scanDocumentSources(workspaceId)] : [];
      const found = describeScan(library, ...sources);
      const waiting = library.settling ? t(($) => $.documents.sync.settling) : "";
      return [found, waiting].filter(Boolean).join(" · ") || t(($) => $.documents.scanNothing);
    });
  }

  const syncQuietly = useCallback(() => {
    runJob(async () => {
      const library = await syncDocumentLibrary(workspaceId);
      setLoose(library.loose);
      setSettling((value) => (library.settling ? value + 1 : 0));
      const news = library.folders + library.added + library.updated + library.moved > 0;
      return news ? describeScan({ ...library, missing: 0 }) : null;
    }, true);
  }, [workspaceId, runJob, describeScan]);

  // The library folder is checked on arrival and whenever the user comes back
  // to the app, typically from Finder. Only new and changed files are read.
  const syncable = Boolean(settings?.libraryAvailable) && !agentBusy;
  useEffect(() => {
    if (!syncable) return;
    syncQuietly();
    window.addEventListener("focus", syncQuietly);
    return () => window.removeEventListener("focus", syncQuietly);
  }, [syncable, syncQuietly]);

  // Files still on their way in are looked at again until they have settled.
  useEffect(() => {
    if (!syncable || settling === 0) return;
    const timer = window.setTimeout(syncQuietly, SETTLE_RETRY_MS);
    return () => window.clearTimeout(timer);
  }, [syncable, settling, syncQuietly]);

  function describeImport(summary: ImportSummary): string {
    const parts = (["imported", "duplicates", "skipped", "failed"] as const)
      .filter((key) => summary[key] > 0)
      .map((key) => t(($) => $.documents.importResult[key], { count: summary[key] }));
    return parts.length > 0 ? parts.join(" · ") : t(($) => $.documents.importResult.nothing);
  }

  function runImport(paths: string[], destination: { folderId: string | null; section: FolderSection | null }) {
    if (paths.length === 0) return;
    if (scanning) {
      setError(t(($) => $.errors.invalid.documentScanRunning));
      return;
    }
    runJob(async () => describeImport(await importDocumentPaths(workspaceId, paths, destination)));
  }

  const libraryReady = Boolean(settings?.libraryPath);
  const activeSources = settings?.sources.filter((source) => source.isActive).length ?? 0;
  const tabs: { id: TabId; label: string; count?: number }[] = [
    { id: "library", label: t(($) => $.documents.tabLibrary) },
    { id: "review", label: t(($) => $.documents.tabReview), count: settings?.reviewCount },
    { id: "categories", label: t(($) => $.documents.settings.categoriesTitle) },
    { id: "settings", label: t(($) => $.documents.tabSettings) },
  ];

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    const step = event.key === "ArrowRight" ? 1 : -1;
    const next = (index + step + tabs.length) % tabs.length;
    event.preventDefault();
    setActiveTab(tabs[next].id);
    document.getElementById(`docs-tab-${tabs[next].id}`)?.focus();
  }

  const summary = settings
    ? [
        t(($) => $.documents.itemCount, { count: settings.itemCount }),
        t(($) => $.documents.sourceCount, { count: settings.sources.length }),
        ...(settings.reviewCount > 0
          ? [t(($) => $.documents.reviewSummary, { count: settings.reviewCount })]
          : []),
      ].join(" · ")
    : t(($) => $.documents.subtitle);

  const scanLabel = scanning
    ? progress && progress.total > 0
      ? t(($) => $.documents.scanProgress, {
          processed: numFmt.format(progress.processed),
          total: numFmt.format(progress.total),
        })
      : t(($) => $.documents.scanning)
    : t(($) => $.documents.sync.label);

  return (
    <section className="daily-stage task-board-stage docs-stage" aria-labelledby="docs-heading">
      <header className="task-board-header">
        <div className="task-board-heading">
          <div className="task-board-eyebrow">
            <span className="task-board-workspace-dot" aria-hidden="true" />
            <span>{t(($) => $.nav.workspaceEyebrow)}</span>
            <span className="task-board-eyebrow-separator" aria-hidden="true">
              ·
            </span>
            <span className="task-board-workspace-name">{workspaceName}</span>
          </div>
          <div className="task-board-title-row">
            <h1 id="docs-heading">{t(($) => $.documents.pageTitle)}</h1>
          </div>
          <p className="task-board-subtitle">{summary}</p>
        </div>
      </header>

      <div className="today-board-card has-notch">
        <div className="task-board-toolbar">
          <div className="task-board-rail" role="tablist" aria-label={t(($) => $.documents.tabsAria)}>
            {tabs.map((tab, index) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  id={`docs-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls="docs-main-panel"
                  tabIndex={selected ? 0 : -1}
                  className={`task-board-stage-tab ${selected ? "active" : ""}`}
                  onClick={() => setActiveTab(tab.id)}
                  onKeyDown={(event) => handleTabKeyDown(event, index)}
                >
                  <span className="task-board-stage-label">{tab.label}</span>
                  {tab.count !== undefined && tab.count > 0 && (
                    <span className="task-board-stage-count">{numFmt.format(tab.count)}</span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="task-board-list-actions">
            <div className="docs-add" ref={addMenuRef}>
              <button
                type="button"
                className="btn-cta"
                aria-label={t(($) => $.documents.add)}
                aria-haspopup="menu"
                aria-expanded={addOpen}
                onClick={() => setAddOpen((open) => !open)}
              >
                <span className="btn-cta-icon" aria-hidden="true"><PlusIcon size={16} /></span>
                <span className="btn-cta-label">{t(($) => $.documents.add)}</span>
              </button>
              {addOpen && (
                <div className="docs-add-menu" role="menu" aria-label={t(($) => $.documents.addMenuAria)}>
                  {(
                    [
                      ["decision", <LightbulbIcon key="d" size={15} />],
                      ["note", <AlignLeftIcon key="n" size={15} />],
                      ["link", <LinkIcon key="l" size={15} />],
                    ] as const
                  ).map(([kind, icon]) => (
                    <button
                      key={kind}
                      type="button"
                      role="menuitem"
                      className="docs-add-item"
                      onClick={() => {
                        setAddOpen(false);
                        setCreateKind(kind);
                      }}
                    >
                      {icon}
                      <span>
                        <strong>{t(($) => $.documents.kinds[kind])}</strong>
                        <small>{t(($) => $.documents.addHints[kind])}</small>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              className="task-board-icon-btn docs-scan-btn"
              onClick={() => runSync()}
              disabled={scanning || !libraryReady}
              aria-label={scanLabel}
              title={libraryReady ? scanLabel : t(($) => $.documents.sync.needsSetup)}
            >
              <RefreshIcon size={16} className={scanning ? "spin" : ""} />
              {scanning && progress && progress.total > 0 && (
                <span className="docs-scan-progress">
                  {numFmt.format(Math.min(100, Math.round((progress.processed / progress.total) * 100)))}%
                </span>
              )}
            </button>
          </div>
        </div>

        {agent.run && <AgentProgressBand run={agent.run} onStop={agent.stop} />}
        {feedback && (
          <div className="deadline-attention-bar docs-band is-success" role="status">
            <span className="deadline-attention-text">
              <CheckCircleIcon size={13} />
              <span>{feedback}</span>
            </span>
            <button
              type="button"
              className="task-board-icon-btn"
              onClick={() => setFeedback(null)}
              aria-label={t(($) => $.common.dismissFeedback)}
            >
              <XIcon size={14} />
            </button>
          </div>
        )}
        {warning && (
          <div className="deadline-attention-bar docs-band is-warning" role="status">
            <span className="deadline-attention-text">
              <AlertIcon size={13} />
              <span>{warning}</span>
            </span>
            <button type="button" className="task-board-icon-btn" onClick={() => setWarning(null)} aria-label={t(($) => $.common.dismissFeedback)}>
              <XIcon size={14} />
            </button>
          </div>
        )}
        {error && (
          <div className="deadline-attention-bar docs-band is-error" role="alert">
            <span className="deadline-attention-text">{error}</span>
            <button
              type="button"
              className="task-board-icon-btn"
              onClick={() => setError(null)}
              aria-label={t(($) => $.common.dismissError)}
            >
              <XIcon size={14} />
            </button>
          </div>
        )}

        {activeTab === "library" && (
          <LooseEntriesBand key={workspaceId} workspaceId={workspaceId} names={loose} disabled={scanning || agentBusy} onFile={runSync} />
        )}
        <section
          id="docs-main-panel"
          role="tabpanel"
          aria-labelledby={`docs-tab-${activeTab}`}
          className="task-board-list-section docs-panel"
        >
          {!settings ? null : activeTab === "library" ? (
            settings.itemCount === 0 && !libraryReady ? (
              <div className="task-board-empty empty-calm docs-empty">
                <p>{t(($) => $.documents.emptyTitle)}</p>
                <p className="muted">{t(($) => $.documents.emptyDesc)}</p>
                <button type="button" className="btn-primary task-board-create-btn" onClick={() => setActiveTab("settings")}>
                  <span>{t(($) => $.documents.emptyAction)}</span>
                </button>
              </div>
            ) : (
              <DocumentsLibraryTab
                key={visit}
                workspaceId={workspaceId}
                workspaceTimezone={workspaceTimezone}
                categories={settings.categories}
                folders={folders}
                totalCount={settings.itemCount}
                revision={revision}
                locked={agentBusy}
                location={location}
                initialCategoryId={shownCategory}
                onLocationChange={setLocation}
                onOpen={setOpenId}
                onEditMarkdown={(id) => setEditingFile({ id, fromDetails: false })}
                onError={setError}
                onNotice={setFeedback}
                onOpenTarget={onOpenTarget}
                onFoldersChanged={foldersChanged}
                onImport={runImport}
                onChanged={changed}
              />
            )
          ) : activeTab === "review" ? (
            <DocumentsReviewTab
              workspaceId={workspaceId}
              categories={settings.categories}
              folders={folders}
              sources={settings.sources}
              libraryReady={libraryReady}
              revision={revision}
              onOpenSettings={() => setActiveTab("settings")}
              agentBusy={agentBusy}
              onAgentRun={agent.start}
              onFoldersApplied={(failures) => foldersChanged(null, failures)}
              onOpen={(item) => setOpenId(item.id)}
              onChanged={changed}
              onError={setError}
              onFeedback={setFeedback}
            />
          ) : activeTab === "categories" ? (
            <DocumentsCategoriesTab
              workspaceId={workspaceId}
              categories={settings.categories}
              agentBusy={agentBusy}
              onShow={(categoryId) => {
                setLocation({ type: "all" });
                setShownCategory(categoryId);
                setActiveTab("library");
              }}
              onChanged={changed}
              onError={setError}
            />
          ) : (
            <DocumentsSettingsTab
              workspaceId={workspaceId}
              workspaceTimezone={workspaceTimezone}
              settings={settings}
              folders={folders}
              scanning={scanning}
              onSettings={(next) => {
                setSettings(next);
                setRevision((value) => value + 1);
              }}
              onChanged={changed}
              onScan={runScan}
              agentBusy={agentBusy}
              onOpenAiSettings={onOpenAiSettings}
              onError={setError}
            />
          )}
        </section>
      </div>

      {createKind && settings && (
        <DocumentCreateModal
          workspaceId={workspaceId}
          kind={createKind}
          categories={settings.categories}
          folderId={activeTab === "library" && location.type === "folder" ? location.folderId : null}
          onClose={() => setCreateKind(null)}
          onCreated={(detail) => {
            setCreateKind(null);
            changed();
            setOpenId(detail.id);
          }}
        />
      )}

      {openId && settings && (
        <DocumentDetailModal
          workspaceId={workspaceId}
          workspaceTimezone={workspaceTimezone}
          documentId={openId}
          categories={settings.categories}
          agentBusy={agentBusy}
          onEditMarkdown={(id) => {
            setOpenId(null);
            setEditingFile({ id, fromDetails: true });
          }}
          onClose={() => setOpenId(null)}
          onChanged={changed}
        />
      )}

      {editingFile && (
        <MarkdownEditorModal
          workspaceId={workspaceId}
          documentId={editingFile.id}
          onClose={() => {
            if (editingFile.fromDetails) setOpenId(editingFile.id);
            setEditingFile(null);
          }}
          onSaved={changed}
        />
      )}
    </section>
  );
}
