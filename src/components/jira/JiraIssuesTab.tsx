import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  getJiraIssueLabels,
  isJiraSubtask,
  type JiraConnection,
  type JiraIssuePreview,
  type JiraIssueRecord,
  type JiraUser,
  type TaskJiraLink,
} from "../../lib/tauri/jira";
import {
  getTaskAssigneeIds,
  getTaskLabels,
  type Person,
  type TaskInstance,
  type TaskLabel,
  type TaskTemplate,
  type Team,
} from "../../lib/tauri";
import { intlLocale, useI18n } from "../../lib/i18n";
import { PlusIcon, SearchIcon, XIcon } from "../shared/Icons";
import { JiraIssueCard } from "./JiraIssueCard";
import { JiraIssuesFilterBar } from "./JiraIssuesFilterBar";
import { JiraIssuesPagination } from "./JiraIssuesPagination";

export interface JiraIssuesTabProps {
  connections: JiraConnection[];
  importedIssues: JiraIssueRecord[];
  jiraUsers?: JiraUser[];
  taskJiraLinks: TaskJiraLink[];
  tasks: TaskInstance[];
  templates: TaskTemplate[];
  people?: Person[];
  teams?: Team[];
  taskLabels?: TaskLabel[];
  workspaceTimezone: string;
  /** Filter drawer and JQL import panel are toggled from the page toolbar. */
  filtersOpen?: boolean;
  jqlOpen?: boolean;
  onSearchJql: (jql: string) => Promise<JiraIssuePreview[]>;
  onImportOrRefresh: (issueKey: string) => Promise<void>;
  onRemoveTaskLink: (linkId: string) => Promise<void>;
  onStartLinking: (issue: JiraIssueRecord) => void;
  onCreateTaskFromIssue?: (issue: JiraIssueRecord) => void;
}

export function JiraIssuesTab({
  connections,
  importedIssues,
  jiraUsers = [],
  taskJiraLinks,
  tasks,
  templates,
  people = [],
  teams = [],
  taskLabels = [],
  workspaceTimezone,
  filtersOpen = false,
  jqlOpen = false,
  onSearchJql,
  onImportOrRefresh,
  onRemoveTaskLink,
  onStartLinking,
  onCreateTaskFromIssue,
}: JiraIssuesTabProps) {
  const { t, locale } = useI18n();

  // Search & Filters
  const [jql, setJql] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<JiraIssuePreview[]>([]);
  const [issueSearchQuery, setIssueSearchQuery] = useState("");
  const [issueStatusFilter, setIssueStatusFilter] = useState<
    "all" | "open" | "in_progress" | "ready_for_deploy" | "done"
  >("all");
  const [issueLinkFilter, setIssueLinkFilter] = useState<"all" | "linked" | "unlinked">("all");
  const [issueAssigneeFilter, setIssueAssigneeFilter] = useState<"all" | "assigned" | "unassigned">("all");
  const [issueKindFilter, setIssueKindFilter] = useState<"all" | "standard" | "subtask">("all");
  const [issueLabelFilter, setIssueLabelFilter] = useState<string>("all");

  // Pagination
  const [issuePage, setIssuePage] = useState(1);
  const [issuePageSize, setIssuePageSize] = useState(15);

  useEffect(() => {
    setIssuePage(1);
  }, [
    issueSearchQuery,
    issueStatusFilter,
    issueLinkFilter,
    issueAssigneeFilter,
    issueKindFilter,
    issueLabelFilter,
  ]);

  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );

  const jiraUserMap = useMemo(
    () => new Map(jiraUsers.map((u) => [u.id, u])),
    [jiraUsers],
  );

  const templateMap = useMemo(() => {
    const map = new Map<string, TaskTemplate>();
    for (const tmpl of templates) {
      map.set(tmpl.id, tmpl);
    }
    return map;
  }, [templates]);

  const linksByIssueKey = useMemo(() => {
    const map = new Map<string, TaskJiraLink[]>();
    for (const link of taskJiraLinks) {
      const keys = new Set<string>();
      if (link.issueKey) {
        const raw = link.issueKey.trim();
        keys.add(link.issueKey);
        keys.add(raw);
        keys.add(raw.toUpperCase());
        keys.add(raw.toLowerCase());
      }
      if (link.jiraIssueId) {
        keys.add(link.jiraIssueId);
        keys.add(link.jiraIssueId.trim());
      }
      for (const k of keys) {
        const arr = map.get(k) ?? [];
        arr.push(link);
        map.set(k, arr);
      }
    }
    return map;
  }, [taskJiraLinks]);

  const getIssueLinkedTasks = (issue: JiraIssueRecord): TaskJiraLink[] => {
    const seen = new Set<string>();
    const result: TaskJiraLink[] = [];
    const rawKey = issue.issueKey ? issue.issueKey.trim() : "";
    const candidates = [
      issue.issueKey,
      rawKey,
      rawKey ? rawKey.toUpperCase() : "",
      rawKey ? rawKey.toLowerCase() : "",
      issue.id,
      issue.id ? issue.id.trim() : "",
      issue.jiraIssueId,
      issue.jiraIssueId ? issue.jiraIssueId.trim() : "",
    ].filter(Boolean);

    for (const cand of candidates) {
      const links = linksByIssueKey.get(cand);
      if (links) {
        for (const l of links) {
          if (!seen.has(l.id)) {
            seen.add(l.id);
            result.push(l);
          }
        }
      }
    }
    return result;
  };

  const issueCounts = useMemo(() => {
    let open = 0;
    let inProgress = 0;
    let ready_for_deploy = 0;
    let done = 0;
    let linked = 0;
    let unlinked = 0;
    let assigned = 0;
    let unassigned = 0;
    let standard = 0;
    let subtask = 0;

    for (const iss of importedIssues) {
      const isLinked = getIssueLinkedTasks(iss).length > 0;
      if (isLinked) linked++;
      else unlinked++;

      if (iss.assigneeJiraUserId) {
        assigned++;
      } else {
        unassigned++;
      }

      const isSub = isJiraSubtask(iss);
      if (isSub) subtask++;
      else standard++;

      const s = (iss.status ?? "").toLowerCase();
      if (s.includes("done") || s.includes("close") || s.includes("resolved")) {
        done++;
      } else if (s.includes("deploy") || s.includes("release") || s.includes("test")) {
        ready_for_deploy++;
      } else if (s.includes("progress") || s.includes("doing") || s.includes("review")) {
        inProgress++;
      } else {
        open++;
      }
    }
    return {
      open,
      inProgress,
      ready_for_deploy,
      done,
      linked,
      unlinked,
      assigned,
      unassigned,
      standard,
      subtask,
    };
  }, [importedIssues, linksByIssueKey, tasks]);

  const labelCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const lbl of taskLabels) {
      counts.set(lbl.name, 0);
    }
    for (const iss of importedIssues) {
      const linked = getIssueLinkedTasks(iss);
      const seenLabelsForIssue = new Set<string>();
      for (const l of linked) {
        const tk = tasks.find((t) => t.id === l.taskInstanceId);
        if (tk) {
          for (const name of getTaskLabels(tk)) {
            seenLabelsForIssue.add(name);
          }
        }
      }
      for (const name of seenLabelsForIssue) {
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
    }
    return counts;
  }, [importedIssues, tasks, taskLabels, linksByIssueKey]);

  const filteredImportedIssues = useMemo(() => {
    return importedIssues.filter((iss) => {
      if (issueSearchQuery.trim()) {
        const q = issueSearchQuery.trim().toLowerCase();
        const key = iss.issueKey.toLowerCase();
        const sum = (iss.summary ?? "").toLowerCase();
        const stat = (iss.status ?? "").toLowerCase();
        const type = (iss.issueType ?? "").toLowerCase();
        const jlabels = getJiraIssueLabels(iss);
        const matchesLabel = jlabels.some((l) => l.toLowerCase().includes(q));
        const jiraUser = iss.assigneeJiraUserId ? jiraUserMap.get(iss.assigneeJiraUserId) : null;
        const matchesAssignee = jiraUser
          ? (jiraUser.displayName || "").toLowerCase().includes(q) ||
            (jiraUser.email || "").toLowerCase().includes(q) ||
            (jiraUser.jiraUsername || "").toLowerCase().includes(q)
          : false;
        if (
          !key.includes(q) &&
          !sum.includes(q) &&
          !stat.includes(q) &&
          !type.includes(q) &&
          !matchesLabel &&
          !matchesAssignee
        ) {
          return false;
        }
      }

      if (issueStatusFilter !== "all") {
        const s = (iss.status ?? "").toLowerCase();
        if (issueStatusFilter === "done") {
          if (!s.includes("done") && !s.includes("close") && !s.includes("resolved")) return false;
        } else if (issueStatusFilter === "ready_for_deploy") {
          if (!s.includes("deploy") && !s.includes("release") && !s.includes("test")) return false;
        } else if (issueStatusFilter === "in_progress") {
          if (!s.includes("progress") && !s.includes("doing") && !s.includes("review")) return false;
        } else if (issueStatusFilter === "open") {
          if (
            s.includes("done") ||
            s.includes("close") ||
            s.includes("resolved") ||
            s.includes("deploy") ||
            s.includes("release") ||
            s.includes("test") ||
            s.includes("progress") ||
            s.includes("doing") ||
            s.includes("review")
          ) {
            return false;
          }
        }
      }

      if (issueLinkFilter !== "all") {
        const isLinked = getIssueLinkedTasks(iss).length > 0;
        if (issueLinkFilter === "linked" && !isLinked) return false;
        if (issueLinkFilter === "unlinked" && isLinked) return false;
      }

      if (issueAssigneeFilter !== "all") {
        const isAssigned = Boolean(iss.assigneeJiraUserId);
        if (issueAssigneeFilter === "assigned" && !isAssigned) return false;
        if (issueAssigneeFilter === "unassigned" && isAssigned) return false;
      }

      if (issueKindFilter !== "all") {
        const isSub = isJiraSubtask(iss);
        if (issueKindFilter === "subtask" && !isSub) return false;
        if (issueKindFilter === "standard" && isSub) return false;
      }

      if (issueLabelFilter !== "all") {
        const linked = getIssueLinkedTasks(iss);
        const hasLabel = linked.some((l) => {
          const tk = tasks.find((t) => t.id === l.taskInstanceId);
          return tk ? getTaskLabels(tk).includes(issueLabelFilter) : false;
        });
        if (!hasLabel) return false;
      }

      return true;
    });
  }, [
    importedIssues,
    issueSearchQuery,
    issueStatusFilter,
    issueLinkFilter,
    issueAssigneeFilter,
    issueKindFilter,
    issueLabelFilter,
    linksByIssueKey,
    tasks,
    jiraUserMap,
  ]);

  const totalIssuePages = Math.max(1, Math.ceil(filteredImportedIssues.length / issuePageSize));
  const validIssuePage = Math.min(issuePage, totalIssuePages);

  const paginatedImportedIssues = useMemo(() => {
    const start = (validIssuePage - 1) * issuePageSize;
    return filteredImportedIssues.slice(start, start + issuePageSize);
  }, [filteredImportedIssues, validIssuePage, issuePageSize]);

  async function handleSearch(e: FormEvent) {
    e.preventDefault();
    if (!jql.trim()) return;
    setIsSearching(true);
    try {
      const res = await onSearchJql(jql);
      setSearchResults(res);
    } finally {
      setIsSearching(false);
    }
  }

  return (
    <div className="jira-issues">
      {/* JQL import: on demand once issues are cached, open when there are none */}
      {(jqlOpen || importedIssues.length === 0) && (
        <div className="jira-jql-panel">
          <form className="jira-issues-toolbar" onSubmit={(e) => void handleSearch(e)}>
            <div className="jira-search-bar">
              <SearchIcon size={15} />
              <input
                className="jira-search-input"
                dir="ltr"
                value={jql}
                onChange={(e) => setJql(e.target.value)}
                placeholder={t(($) => $.integrations.jqlPlaceholder)}
                aria-label={t(($) => $.integrations.jqlQueryLabel)}
              />
              {jql && (
                <button
                  type="button"
                  className="calendar-tool-btn"
                  onClick={() => {
                    setJql("");
                    setSearchResults([]);
                  }}
                  title={t(($) => $.common.clear)}
                  aria-label={t(($) => $.common.clear)}
                >
                  <XIcon size={14} />
                </button>
              )}
            </div>

            <button
              type="submit"
              className="calendar-btn-primary"
              disabled={isSearching || !jql.trim()}
            >
              <SearchIcon size={14} />
              <span>{isSearching ? t(($) => $.integrations.searching) : t(($) => $.integrations.searchBtn)}</span>
            </button>
          </form>
          <p className="jira-jql-hint">{t(($) => $.integrations.jqlHint)}</p>

          {searchResults.length > 0 && (
            <div className="jira-jql-results">
              <h4 className="jira-jql-results-title">
                {t(($) => $.integrations.foundIssuesCount, { count: searchResults.length })}
              </h4>
              <div className="jira-issues-card-list">
                {searchResults.map((issue) => (
                  <div key={issue.jiraIssueId} className="jira-issue-row">
                    <span className="task-jira-chip">
                      <span className="jira-chip-key">{issue.issueKey}</span>
                    </span>
                    <bdi className="jira-issue-summary" dir="auto">{issue.summary}</bdi>
                    <div className="jira-issue-meta">
                      {issue.issueType && <span className="jira-type-tag">{issue.issueType}</span>}
                      {issue.labels?.map((lbl) => (
                        <span key={lbl} className="jira-issue-label-badge" title={`Jira: ${lbl}`}>
                          {lbl}
                        </span>
                      ))}
                      {issue.status && <span className="jira-issue-status-badge">{issue.status}</span>}
                      <button
                        type="button"
                        className="calendar-btn-action"
                        onClick={() => void onImportOrRefresh(issue.issueKey)}
                      >
                        <PlusIcon size={13} />
                        <span>{t(($) => $.integrations.importIssueBtn)}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Cached Issues Toolbar & Local Search */}
      {importedIssues.length > 0 && (
        <JiraIssuesFilterBar
          importedCount={importedIssues.length}
          filteredCount={filteredImportedIssues.length}
          issueSearchQuery={issueSearchQuery}
          onIssueSearchQueryChange={setIssueSearchQuery}
          issueStatusFilter={issueStatusFilter}
          onIssueStatusFilterChange={setIssueStatusFilter}
          issueLinkFilter={issueLinkFilter}
          onIssueLinkFilterChange={setIssueLinkFilter}
          issueAssigneeFilter={issueAssigneeFilter}
          onIssueAssigneeFilterChange={setIssueAssigneeFilter}
          issueKindFilter={issueKindFilter}
          onIssueKindFilterChange={setIssueKindFilter}
          taskLabels={taskLabels}
          issueLabelFilter={issueLabelFilter}
          onIssueLabelFilterChange={setIssueLabelFilter}
          labelCounts={labelCounts}
          issueCounts={issueCounts}
          open={filtersOpen}
          numFmt={numFmt}
        />
      )}

      {/* Cached Issues List */}
      <div className="jira-issues-card-list">
        {importedIssues.length === 0 ? (
          <p className="jira-empty-line">
            {t(($) => $.integrations.noImportedIssues)}
          </p>
        ) : filteredImportedIssues.length === 0 ? (
          <p className="jira-empty-line">
            {t(($) => $.drawer.noIssuesMatchSearch)}
          </p>
        ) : (
          paginatedImportedIssues.map((issue) => {
            const linkedTasks = getIssueLinkedTasks(issue);

            return (
              <JiraIssueCard
                key={issue.id}
                issue={issue}
                connections={connections}
                linkedTasks={linkedTasks}
                tasks={tasks}
                templateMap={templateMap}
                workspaceTimezone={workspaceTimezone}
                jiraUsers={jiraUsers}
                people={people}
                teams={teams}
                taskLabels={taskLabels}
                onRemoveTaskLink={onRemoveTaskLink}
                onStartLinking={onStartLinking}
                onImportOrRefresh={onImportOrRefresh}
                onCreateTaskFromIssue={onCreateTaskFromIssue}
              />
            );
          })
        )}
      </div>

      {/* Pagination Controls */}
      {filteredImportedIssues.length > 0 && (
        <JiraIssuesPagination
          currentPage={validIssuePage}
          totalCount={filteredImportedIssues.length}
          pageSize={issuePageSize}
          numFmt={numFmt}
          onPageChange={setIssuePage}
          onPageSizeChange={setIssuePageSize}
        />
      )}
    </div>
  );
}
