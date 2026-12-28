import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { primaryNavIcon, PRIMARY_NAV, secondaryNavIcon, type SecondaryNavId } from "../../app/navigation";
import { formatCommandError, formatDateInWorkspaceTimezone } from "../../lib/format";
import { intlLocale, useI18n } from "../../lib/i18n";
import {
  highlightSegments,
  isJiraIssueKey,
  jiraSearchJql,
  matchesAllWords,
  mergeJiraHits,
  type JiraSearchHit,
} from "../../lib/search";
import { openExternalUrl, type SearchResult, type TaskInstance } from "../../lib/tauri";
import { folderPathLabel, matchFolders } from "../../lib/documents";
import { listFolders, searchDocuments, type DocumentFolder, type DocumentItem } from "../../lib/tauri/documents";
import { useDocumentNavigation } from "../documents/DocumentNavigation";
import {
  searchJiraIssues,
  type JiraConnection,
  type JiraIssuePreview,
  type JiraIssueRecord,
  type TaskJiraLink,
} from "../../lib/tauri/jira";
import {
  CheckSquareIcon,
  ExternalLinkIcon,
  FileTextIcon,
  FolderIcon,
  JiraIcon,
  PlusIcon,
  SearchIcon,
  UsersIcon,
  XIcon,
  SCREEN_IDS,
  type ScreenId,
} from "../shared";

export type SearchScope = "all" | "tasks" | "jira";
const SCOPES: SearchScope[] = ["all", "tasks", "jira"];

/** Jira is asked once the query has this many characters, after a short pause in typing. */
const JIRA_MIN_CHARS = 2;
const JIRA_DEBOUNCE_MS = 350;
/** Rows per section in the All tab; the section's own tab shows the rest. */
const ALL_TAB_LIMIT = 5;

type JiraState =
  | { status: "idle" }
  | { status: "loading"; query: string }
  | {
      status: "done";
      query: string;
      batches: { connectionId: string; issues: JiraIssuePreview[] }[];
      errors: string[];
    };

type Row = { key: string; activate: () => void; render: (active: boolean) => ReactNode };
type Section = {
  id: string;
  title: string;
  icon: ReactNode;
  rows: Row[];
  total: number;
  /** Opens the tab that lists the whole section. */
  more?: SearchScope;
  status?: ReactNode;
};

export type SearchPaletteProps = {
  open: boolean;
  scope: SearchScope;
  onScopeChange: (scope: SearchScope) => void;
  workspaceId: string;
  workspaceTimezone: string;
  query: string;
  onQueryChange: (value: string) => void;
  /** Local results for the query: tasks, notes, people and checklists. */
  results: SearchResult[];
  tasks: TaskInstance[];
  taskTitles: Map<string, string>;
  taskJiraLinks: TaskJiraLink[];
  jiraConnections: JiraConnection[];
  jiraIssues: JiraIssueRecord[];
  onClose: () => void;
  onOpenTask: (taskId: string) => void;
  onSelectResult: (result: SearchResult) => void;
  onCreateTaskFromJira: (issue: JiraIssuePreview & { connectionId: string }) => void;
  onNavigate: (screen: ScreenId) => void;
  onOpenIntegrations: () => void;
  /** Opens a document-library item on the Documents screen. */
  onOpenDocument: (documentId: string) => void;
};

/**
 * One search for the whole app: workspace tasks (including tasks found through their
 * linked Jira issue), live Jira issues, notes, people and screens.
 */
export function SearchPalette(props: SearchPaletteProps) {
  if (!props.open) return null;
  return <SearchPaletteDialog {...props} />;
}

function SearchPaletteDialog({
  scope,
  onScopeChange,
  workspaceId,
  workspaceTimezone,
  query,
  onQueryChange,
  results,
  tasks,
  taskTitles,
  taskJiraLinks,
  jiraConnections,
  jiraIssues,
  onClose,
  onOpenTask,
  onSelectResult,
  onCreateTaskFromJira,
  onNavigate,
  onOpenIntegrations,
  onOpenDocument,
}: SearchPaletteProps) {
  const { t, locale, calendarSystem } = useI18n();
  const numFmt = useMemo(() => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }), [locale]);
  const inputRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [jira, setJira] = useState<JiraState>({ status: "idle" });
  const jiraRequest = useRef(0);
  const trimmed = query.trim();

  const connections = useMemo(
    () => jiraConnections.filter((c) => c.workspaceId === workspaceId && Boolean(c.enabled)),
    [jiraConnections, workspaceId],
  );
  const connectionName = (id: string) => connections.find((c) => c.id === id)?.name ?? "";

  useEffect(() => {
    const before = document.activeElement;
    inputRef.current?.focus();
    inputRef.current?.select();
    return () => {
      // Unless what was chosen has taken the focus already.
      if (document.activeElement === document.body && before instanceof HTMLElement) before.focus();
    };
  }, []);

  // Live Jira search, shortly after typing stops.
  const wantsJira = scope !== "tasks" && connections.length > 0 && trimmed.length >= JIRA_MIN_CHARS;
  useEffect(() => {
    const request = ++jiraRequest.current;
    const jql = wantsJira ? jiraSearchJql(trimmed) : null;
    if (!jql) {
      setJira({ status: "idle" });
      return;
    }
    setJira({ status: "loading", query: trimmed });
    const timer = window.setTimeout(() => {
      void Promise.allSettled(
        connections.map((c) =>
          searchJiraIssues(workspaceId, c.id, jql, 0, 25).then((issues) => ({ connectionId: c.id, issues })),
        ),
      ).then((settled) => {
        if (request !== jiraRequest.current) return;
        const batches = settled.flatMap((s) => (s.status === "fulfilled" ? [s.value] : []));
        const errors = settled.flatMap((s) => (s.status === "rejected" ? [formatCommandError(s.reason, locale)] : []));
        setJira({ status: "done", query: trimmed, batches, errors });
      });
    }, JIRA_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [wantsJira, trimmed, connections, workspaceId, locale]);

  // Document library: full-text search, shortly after typing stops.
  const documentNavigation = useDocumentNavigation();
  const [folders, setFolders] = useState<DocumentFolder[]>([]);
  useEffect(() => {
    let cancelled = false;
    listFolders(workspaceId)
      .then((list) => !cancelled && setFolders(list))
      .catch(() => !cancelled && setFolders([]));
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);
  const [documentHits, setDocumentHits] = useState<{ query: string; items: DocumentItem[]; total: number }>({
    query: "",
    items: [],
    total: 0,
  });
  useEffect(() => {
    if (scope !== "all" || !trimmed) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      searchDocuments(workspaceId, { query: trimmed, limit: 4 })
        .then((result) => !cancelled && setDocumentHits({ query: trimmed, items: result.items, total: result.total }))
        .catch(() => !cancelled && setDocumentHits({ query: trimmed, items: [], total: 0 }));
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [scope, trimmed, workspaceId]);

  const taskById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);
  const keysByTask = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const link of taskJiraLinks)
      map.set(link.taskInstanceId, [...(map.get(link.taskInstanceId) ?? []), link.issueKey]);
    return map;
  }, [taskJiraLinks]);

  // Tasks by name, plus tasks whose linked Jira issue matches (e.g. typing its key).
  const taskHits = useMemo(() => {
    if (!trimmed) return [] as { id: string; title: string; status: string | null }[];
    const hits = new Map<string, { id: string; title: string; status: string | null }>();
    for (const result of results) {
      if (result.kind === "task") hits.set(result.id, { id: result.id, title: result.title, status: result.detail });
    }
    for (const link of taskJiraLinks) {
      if (hits.has(link.taskInstanceId) || !matchesAllWords(trimmed, link.issueKey, link.issueSummary)) continue;
      const task = taskById.get(link.taskInstanceId);
      const title = task ? taskTitles.get(task.templateId) : null;
      hits.set(link.taskInstanceId, {
        id: link.taskInstanceId,
        title: title ?? link.issueSummary,
        status: task?.executionStatus ?? null,
      });
    }
    // Open work before finished work.
    const done = (status: string | null) => (status === "completed" || status === "cancelled" ? 1 : 0);
    return Array.from(hits.values()).sort((a, b) => done(a.status) - done(b.status));
  }, [trimmed, results, taskJiraLinks, taskById, taskTitles]);

  const jiraHits: JiraSearchHit[] = useMemo(
    () =>
      mergeJiraHits(
        jira.status === "done" && jira.query === trimmed ? jira.batches : [],
        connections.length > 0 ? jiraIssues : [],
        taskJiraLinks,
        trimmed,
      ),
    [jira, trimmed, connections.length, jiraIssues, taskJiraLinks],
  );

  const screens = useMemo(() => {
    const all = SCREEN_IDS.map((id) => ({ id, label: screenLabel(id, t), hint: screenHint(id, t) }));
    return trimmed ? all.filter((s) => matchesAllWords(trimmed, s.label, s.hint)) : all;
  }, [trimmed, t]);

  const highlight = (text: string) =>
    highlightSegments(text, trimmed).map((part, i) =>
      part.match ? <mark key={i}>{part.text}</mark> : <span key={i}>{part.text}</span>,
    );

  const statusLabel = (status: string | null) =>
    status && isExecutionStatus(status) ? t(($) => $.badges.execution[status]) : null;

  // ---------------------------------------------------------------- sections
  const sections: Section[] = [];
  const limit = (n: number) => (scope === "all" ? Math.min(n, ALL_TAB_LIMIT) : n);

  if (trimmed && scope !== "jira") {
    sections.push({
      id: "tasks",
      title: t(($) => $.palette.sectionTasks),
      icon: <CheckSquareIcon size={14} />,
      total: taskHits.length,
      more: scope === "all" && taskHits.length > ALL_TAB_LIMIT ? "tasks" : undefined,
      status:
        taskHits.length === 0 ? <span className="palette-section-empty">{t(($) => $.palette.noTasks)}</span> : null,
      rows: taskHits.slice(0, limit(taskHits.length)).map((hit) => {
        const task = taskById.get(hit.id);
        const status = task?.executionStatus ?? hit.status;
        const keys = keysByTask.get(hit.id) ?? [];
        const isDone = status === "completed" || status === "cancelled";
        return {
          key: `task:${hit.id}`,
          activate: () => onOpenTask(hit.id),
          render: () => (
            <>
              <span className={`palette-row-icon ${isDone ? "is-done" : ""}`} aria-hidden="true">
                <CheckSquareIcon size={15} />
              </span>
              <span className="palette-row-main">
                <span className="palette-row-title" dir="auto">
                  {highlight(hit.title)}
                </span>
                <span className="palette-row-meta">
                  {statusLabel(status) && <span className={`palette-status is-${status}`}>{statusLabel(status)}</span>}
                  {task?.dueAt && (
                    <span>
                      {t(($) => $.palette.due, {
                        date: formatDateInWorkspaceTimezone(task.dueAt, workspaceTimezone, locale, calendarSystem),
                      })}
                    </span>
                  )}
                  {keys.map((key) => (
                    <span key={key} className="palette-jira-key" dir="ltr">
                      <JiraIcon size={11} />
                      {highlight(key)}
                    </span>
                  ))}
                </span>
              </span>
              <span className="palette-row-action">{t(($) => $.palette.openTask)}</span>
            </>
          ),
        };
      }),
    });
  }

  if (scope !== "tasks" && (trimmed || scope === "jira")) {
    const loading = jira.status === "loading";
    const errors = jira.status === "done" && jira.query === trimmed ? jira.errors : [];
    let status: ReactNode = null;
    if (connections.length === 0) {
      status = (
        <span className="palette-section-empty">
          {t(($) => $.palette.jiraNoConnection)}{" "}
          <button type="button" className="palette-inline-link" onClick={onOpenIntegrations}>
            {t(($) => $.palette.connectJira)}
          </button>
        </span>
      );
    } else if (trimmed.length < JIRA_MIN_CHARS) {
      status = <span className="palette-section-empty">{t(($) => $.palette.jiraTypeMore)}</span>;
    } else if (errors.length > 0 && jiraHits.length === 0) {
      status = (
        <span className="palette-section-empty is-error" role="alert">
          {t(($) => $.palette.jiraError, { message: errors[0] })}
        </span>
      );
    } else if (!loading && jiraHits.length === 0) {
      status = <span className="palette-section-empty">{t(($) => $.palette.jiraNoResults)}</span>;
    }
    sections.push({
      id: "jira",
      title: t(($) => $.palette.sectionJira),
      icon: <JiraIcon size={14} className="icon-jira" />,
      total: jiraHits.length,
      more: scope === "all" && jiraHits.length > ALL_TAB_LIMIT ? "jira" : undefined,
      status: (
        <>
          {loading && (
            <span className="palette-section-loading" role="status">
              <span className="palette-spinner" aria-hidden="true" />
              {t(($) => $.palette.jiraSearching)}
            </span>
          )}
          {status}
        </>
      ),
      rows: jiraHits.slice(0, limit(jiraHits.length)).map((hit) => {
        const { issue } = hit;
        const create = () => onCreateTaskFromJira({ ...issue, connectionId: hit.connectionId });
        const meta = [
          issue.issueType,
          issue.assigneeDisplayName,
          connections.length > 1 ? connectionName(hit.connectionId) : null,
        ]
          .filter(Boolean)
          .join(" · ");
        return {
          key: `jira:${issue.issueKey}`,
          activate: () => (hit.taskId ? onOpenTask(hit.taskId) : create()),
          render: () => (
            <>
              <span className="palette-row-icon is-jira" aria-hidden="true">
                <JiraIcon size={15} className="icon-jira" />
              </span>
              <span className="palette-row-main">
                <span className="palette-row-title" dir="auto">
                  <span className="palette-issue-key" dir="ltr">
                    {highlight(issue.issueKey)}
                  </span>
                  {highlight(issue.summary)}
                </span>
                <span className="palette-row-meta">
                  {issue.status && (
                    <span className="palette-status is-jira" dir="auto">
                      {issue.status}
                    </span>
                  )}
                  {meta && <span dir="auto">{meta}</span>}
                  {hit.taskId && <span className="palette-linked">{t(($) => $.palette.linkedTask)}</span>}
                </span>
              </span>
              <span className={`palette-row-action ${hit.taskId ? "" : "is-create"}`}>
                {!hit.taskId && <PlusIcon size={12} />}
                {hit.taskId ? t(($) => $.palette.openTask) : t(($) => $.palette.createTask)}
              </span>
            </>
          ),
        };
      }),
    });
  }

  const folderHits = trimmed && scope === "all" && documentNavigation ? matchFolders(trimmed, folders) : [];
  if (folderHits.length > 0) {
    sections.push({
      id: "document-folders",
      title: t(($) => $.palette.foldersGroup),
      icon: <FolderIcon size={14} />,
      total: folderHits.length,
      rows: folderHits.slice(0, 3).map((folder) => ({
        key: `folder:${folder.id}`,
        activate: () => {
          documentNavigation?.openFolder(folder.id);
          onClose();
        },
        render: () => (
          <>
            <span className="palette-row-icon" aria-hidden="true">
              <FolderIcon size={14} />
            </span>
            <span className="palette-row-main">
              <span className="palette-row-title" dir="auto">
                {highlight(folder.title)}
              </span>
              {folder.parentId && (
                <span className="palette-row-meta" dir="auto">
                  {folderPathLabel(folder.parentId, folders)}
                </span>
              )}
            </span>
          </>
        ),
      })),
    });
  }

  if (trimmed && scope === "all" && documentHits.query === trimmed && documentHits.items.length > 0) {
    sections.push({
      id: "documents",
      title: t(($) => $.palette.documentsGroup),
      icon: <FolderIcon size={14} />,
      total: documentHits.total,
      rows: documentHits.items.map((item) => ({
        key: `document:${item.id}`,
        activate: () => {
          onOpenDocument(item.id);
          onClose();
        },
        render: () => (
          <>
            <span className="palette-row-icon" aria-hidden="true">
              <FileTextIcon size={14} />
            </span>
            <span className="palette-row-main">
              <span className="palette-row-title" dir="auto">
                {highlight(item.title)}
              </span>
              {(item.snippet || item.libraryPath) && (
                <span className="palette-row-meta">
                  <span dir="auto">{highlight(item.snippet ?? item.libraryPath ?? "")}</span>
                </span>
              )}
            </span>
          </>
        ),
      })),
    });
  }

  if (trimmed && scope === "all") {
    const others: [SearchResult["kind"], string, ReactNode][] = [
      ["observation", t(($) => $.palette.sectionNotes), <FileTextIcon key="n" size={14} />],
      ["person", t(($) => $.palette.sectionPeople), <UsersIcon key="p" size={14} />],
      ["checklist", t(($) => $.palette.sectionChecklists), <CheckSquareIcon key="c" size={14} />],
    ];
    for (const [kind, title, icon] of others) {
      const list = results.filter((r) => r.kind === kind);
      if (list.length === 0) continue;
      sections.push({
        id: kind,
        title,
        icon,
        total: list.length,
        rows: list.slice(0, 4).map((result) => ({
          key: `${kind}:${result.id}`,
          activate: () => onSelectResult(result),
          render: () => (
            <>
              <span className="palette-row-icon" aria-hidden="true">
                {icon}
              </span>
              <span className="palette-row-main">
                <span className="palette-row-title" dir="auto">
                  {highlight(result.title)}
                </span>
                {result.detail && (
                  <span className="palette-row-meta">
                    <span dir="auto">{kind === "checklist" ? null : highlight(result.detail)}</span>
                  </span>
                )}
              </span>
            </>
          ),
        })),
      });
    }
  }

  if (scope === "all" && screens.length > 0) {
    sections.push({
      id: "screens",
      title: t(($) => $.palette.sectionScreens),
      icon: null,
      total: screens.length,
      rows: screens.slice(0, trimmed ? 4 : SCREEN_IDS.length).map((screen) => ({
        key: `screen:${screen.id}`,
        activate: () => {
          onNavigate(screen.id);
          onClose();
        },
        render: () => (
          <>
            <span className="palette-row-icon" aria-hidden="true">
              {screenIcon(screen.id)}
            </span>
            <span className="palette-row-main">
              <span className="palette-row-title">{highlight(screen.label)}</span>
              {screen.hint && (
                <span className="palette-row-meta">
                  <span>{screen.hint}</span>
                </span>
              )}
            </span>
          </>
        ),
      })),
    });
  }

  const rows = sections.flatMap((section) => section.rows);
  const active = Math.min(activeIndex, Math.max(0, rows.length - 1));

  // A new query starts at the top again.
  useEffect(() => setActiveIndex(0), [trimmed, scope]);

  useEffect(() => {
    bodyRef.current?.querySelector<HTMLElement>(`[data-row-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (rows.length === 0) return;
      const delta = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((current) => (Math.min(current, rows.length - 1) + delta + rows.length) % rows.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      rows[active]?.activate();
    } else if (event.key === "Tab") {
      event.preventDefault();
      const next = (SCOPES.indexOf(scope) + (event.shiftKey ? -1 : 1) + SCOPES.length) % SCOPES.length;
      onScopeChange(SCOPES[next]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  }

  const scopeCount = (s: SearchScope) => {
    if (!trimmed) return null;
    if (s === "tasks") return taskHits.length;
    if (s === "jira") return jiraHits.length;
    return null;
  };

  const hasRows = rows.length > 0;
  const hasStatus = sections.some((s) => s.status);
  let rowIndex = 0;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="palette-card search-palette"
        role="dialog"
        aria-modal="true"
        aria-label={t(($) => $.palette.dialogAria)}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="search-palette-field">
          <SearchIcon size={18} />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="search-palette-results"
            aria-activedescendant={hasRows ? `search-row-${active}` : undefined}
            aria-label={t(($) => $.palette.dialogAria)}
            placeholder={scope === "jira" ? t(($) => $.palette.jiraPlaceholder) : t(($) => $.palette.inputPlaceholder)}
            dir="auto"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={handleKeyDown}
          />
          {query && (
            <button
              type="button"
              className="icon-btn search-palette-clear"
              aria-label={t(($) => $.palette.clear)}
              onClick={() => {
                onQueryChange("");
                inputRef.current?.focus();
              }}
            >
              <XIcon size={14} />
            </button>
          )}
          <kbd className="search-palette-esc">Esc</kbd>
        </div>

        <div className="search-palette-tabs" role="tablist" aria-label={t(($) => $.palette.scopeAria)}>
          {SCOPES.map((s) => {
            const count = scopeCount(s);
            return (
              <button
                key={s}
                type="button"
                role="tab"
                aria-selected={scope === s}
                className={`search-palette-tab ${scope === s ? "is-active" : ""}`}
                onClick={() => {
                  onScopeChange(s);
                  inputRef.current?.focus();
                }}
              >
                {s === "jira" && <JiraIcon size={13} className="icon-jira" />}
                {s === "all"
                  ? t(($) => $.palette.scopeAll)
                  : s === "tasks"
                    ? t(($) => $.palette.scopeTasks)
                    : t(($) => $.palette.scopeJira)}
                {count != null && count > 0 && (
                  <span className="search-palette-count tabular-nums">{numFmt.format(count)}</span>
                )}
              </button>
            );
          })}
        </div>

        <div className="search-palette-body" id="search-palette-results" role="listbox" ref={bodyRef}>
          {!trimmed && scope !== "jira" && <p className="search-palette-intro">{t(($) => $.palette.emptyHint)}</p>}

          {sections.map((section) => {
            if (section.rows.length === 0 && !section.status) return null;
            return (
              <section key={section.id} className="search-palette-section" aria-label={section.title}>
                <header className="search-palette-section-head">
                  {section.icon}
                  <span>{section.title}</span>
                  {section.total > 0 && trimmed && (
                    <span className="search-palette-section-count tabular-nums">{numFmt.format(section.total)}</span>
                  )}
                  {section.more && (
                    <button
                      type="button"
                      className="palette-inline-link search-palette-more"
                      onClick={() => {
                        onScopeChange(section.more!);
                        inputRef.current?.focus();
                      }}
                    >
                      {t(($) => $.palette.seeAll, { total: numFmt.format(section.total) })}
                    </button>
                  )}
                </header>
                {section.status}
                {section.rows.length > 0 && (
                  <ul className="search-palette-list">
                    {section.rows.map((row) => {
                      const index = rowIndex++;
                      const isActive = index === active;
                      const jiraHit = row.key.startsWith("jira:")
                        ? jiraHits.find((h) => `jira:${h.issue.issueKey}` === row.key)
                        : null;
                      const baseUrl = jiraHit ? connections.find((c) => c.id === jiraHit.connectionId)?.baseUrl : null;
                      return (
                        <li key={row.key} className="search-palette-item">
                          <button
                            type="button"
                            id={`search-row-${index}`}
                            role="option"
                            aria-selected={isActive}
                            data-row-index={index}
                            className={`search-palette-row ${isActive ? "is-active" : ""} ${jiraHit ? "has-side" : ""}`}
                            onMouseMove={() => index !== active && setActiveIndex(index)}
                            onClick={row.activate}
                            tabIndex={-1}
                          >
                            {row.render(isActive)}
                          </button>
                          {jiraHit && baseUrl && (
                            <button
                              type="button"
                              className="icon-btn search-palette-side"
                              aria-label={t(($) => $.palette.openInJira)}
                              title={t(($) => $.palette.openInJira)}
                              tabIndex={-1}
                              onClick={() =>
                                void openExternalUrl(
                                  `${baseUrl.replace(/\/+$/, "")}/browse/${encodeURIComponent(jiraHit.issue.issueKey)}`,
                                )
                              }
                            >
                              <ExternalLinkIcon size={13} />
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}

          {trimmed && !hasRows && !hasStatus && (
            <p className="search-palette-intro">{t(($) => $.palette.noMatches, { q: trimmed })}</p>
          )}
          {trimmed && scope !== "tasks" && isJiraIssueKey(trimmed) && connections.length > 0 && (
            <p className="search-palette-tip">{t(($) => $.palette.keyTip)}</p>
          )}
        </div>

        <footer className="search-palette-footer">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> {t(($) => $.palette.hintNavigate)}
          </span>
          <span>
            <kbd>↵</kbd> {t(($) => $.palette.hintOpen)}
          </span>
          <span>
            <kbd>Tab</kbd> {t(($) => $.palette.hintScope)}
          </span>
          <span className="search-palette-footer-end">
            <kbd>Esc</kbd> {t(($) => $.palette.hintClose)}
          </span>
        </footer>
      </div>
    </div>
  );
}

type Translate = ReturnType<typeof useI18n>["t"];

const PRIMARY_IDS = new Set<ScreenId>(PRIMARY_NAV.map((item) => item.id));

function screenIcon(id: ScreenId): ReactNode {
  return PRIMARY_IDS.has(id)
    ? primaryNavIcon(id as (typeof PRIMARY_NAV)[number]["id"])
    : secondaryNavIcon(id as SecondaryNavId);
}

function screenLabel(id: ScreenId, t: Translate): string {
  return t(($) => $.nav[id]);
}

function screenHint(id: ScreenId, t: Translate): string | null {
  return PRIMARY_IDS.has(id) ? null : t(($) => $.nav.moreDesc[id as SecondaryNavId]);
}

function isExecutionStatus(value: string): value is TaskInstance["executionStatus"] {
  return ["pending", "in_progress", "ready_for_qa", "ready_for_deploy", "blocked", "completed", "cancelled"].includes(value);
}
