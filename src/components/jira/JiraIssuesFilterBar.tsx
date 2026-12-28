import type { TaskLabel } from "../../lib/tauri";
import type { JiraBoardStage, JiraStageFilter } from "../../lib/taskBoard";
import { useI18n } from "../../lib/i18n";
import { SearchIcon, XIcon } from "../shared/Icons";

type LinkFilter = "all" | "linked" | "unlinked";
type AssigneeFilter = "all" | "assigned" | "unassigned";
type KindFilter = "all" | "standard" | "subtask";

export interface JiraIssuesFilterBarProps {
  importedCount: number;
  filteredCount: number;
  issueSearchQuery: string;
  onIssueSearchQueryChange: (query: string) => void;
  issueStatusFilter: JiraStageFilter;
  onIssueStatusFilterChange: (filter: JiraStageFilter) => void;
  issueLinkFilter: LinkFilter;
  onIssueLinkFilterChange: (filter: LinkFilter) => void;
  issueAssigneeFilter: AssigneeFilter;
  onIssueAssigneeFilterChange: (filter: AssigneeFilter) => void;
  issueKindFilter: KindFilter;
  onIssueKindFilterChange: (filter: KindFilter) => void;
  taskLabels?: TaskLabel[];
  issueLabelFilter?: string;
  onIssueLabelFilterChange?: (label: string) => void;
  labelCounts?: Map<string, number>;
  issueCounts: {
    stages: Record<JiraBoardStage, number>;
    linked: number;
    unlinked: number;
    assigned: number;
    unassigned: number;
    standard: number;
    subtask: number;
  };
  numFmt: Intl.NumberFormat;
  /** Opened from the page toolbar's filter button. */
  open: boolean;
}

/**
 * Cached-issue filter drawer in the Home board style: search plus quiet
 * selects for status, link, assignee, type and label. It stays open while
 * anything narrows the list, so active filters are never hidden.
 */
export function JiraIssuesFilterBar({
  importedCount,
  filteredCount,
  issueSearchQuery,
  onIssueSearchQueryChange,
  issueStatusFilter,
  onIssueStatusFilterChange,
  issueLinkFilter,
  onIssueLinkFilterChange,
  issueAssigneeFilter,
  onIssueAssigneeFilterChange,
  issueKindFilter,
  onIssueKindFilterChange,
  taskLabels = [],
  issueLabelFilter = "all",
  onIssueLabelFilterChange,
  labelCounts,
  issueCounts,
  numFmt,
  open,
}: JiraIssuesFilterBarProps) {
  const { t } = useI18n();
  const narrowed =
    issueStatusFilter !== "all" ||
    issueLinkFilter !== "all" ||
    issueAssigneeFilter !== "all" ||
    issueKindFilter !== "all" ||
    issueLabelFilter !== "all" ||
    issueSearchQuery.trim() !== "";

  if (!open && !narrowed) return null;

  const withCount = (label: string, count: number) => `${label} (${numFmt.format(count)})`;

  function clearFilters() {
    onIssueSearchQueryChange("");
    onIssueStatusFilterChange("all");
    onIssueLinkFilterChange("all");
    onIssueAssigneeFilterChange("all");
    onIssueKindFilterChange("all");
    onIssueLabelFilterChange?.("all");
  }

  return (
    <div
      id="jira-filter-drawer"
      className="task-board-filter-drawer jira-filters"
      role="region"
      aria-label={t(($) => $.common.filters)}
    >
      <label className="jira-filter-search">
        <SearchIcon size={14} aria-hidden="true" />
        <input
          type="search"
          value={issueSearchQuery}
          onChange={(e) => onIssueSearchQueryChange(e.target.value)}
          placeholder={t(($) => $.integrations.searchImportedIssuesPlaceholder)}
          aria-label={t(($) => $.integrations.searchImportedIssuesPlaceholder)}
        />
      </label>

      <select
        className="quiet-select"
        aria-label={t(($) => $.integrations.filterStatusLabel)}
        value={issueStatusFilter}
        onChange={(e) => onIssueStatusFilterChange(e.target.value as JiraStageFilter)}
      >
        <option value="all">{withCount(t(($) => $.integrations.filterStatusAll), importedCount)}</option>
        <option value="open">{withCount(t(($) => $.integrations.filterOpenIssues), issueCounts.stages.open)}</option>
        <option value="in_progress">{withCount(t(($) => $.integrations.filterInProgressIssues), issueCounts.stages.in_progress)}</option>
        <option value="ready_for_qa">
          {withCount(t(($) => $.badges.execution.ready_for_qa), issueCounts.stages.ready_for_qa)}
        </option>
        <option value="ready_for_deploy">
          {withCount(t(($) => $.integrations.filterDeploymentIssues), issueCounts.stages.ready_for_deploy)}
        </option>
        <option value="blocked">{withCount(t(($) => $.badges.execution.blocked), issueCounts.stages.blocked)}</option>
        <option value="completed">{withCount(t(($) => $.integrations.filterDoneIssues), issueCounts.stages.completed)}</option>
      </select>

      <select
        className="quiet-select"
        aria-label={t(($) => $.integrations.filterLinkStatusLabel)}
        value={issueLinkFilter}
        onChange={(e) => onIssueLinkFilterChange(e.target.value as LinkFilter)}
      >
        <option value="all">{t(($) => $.integrations.filterLinkAll)}</option>
        <option value="unlinked">{withCount(t(($) => $.integrations.filterUnlinkedOnly), issueCounts.unlinked)}</option>
        <option value="linked">{withCount(t(($) => $.integrations.filterLinkedOnly), issueCounts.linked)}</option>
      </select>

      <select
        className="quiet-select"
        aria-label={t(($) => $.integrations.filterAssigneeStatusLabel)}
        value={issueAssigneeFilter}
        onChange={(e) => onIssueAssigneeFilterChange(e.target.value as AssigneeFilter)}
      >
        <option value="all">{t(($) => $.integrations.filterAssigneeAll)}</option>
        <option value="assigned">{withCount(t(($) => $.integrations.filterAssignedOnly), issueCounts.assigned)}</option>
        <option value="unassigned">{withCount(t(($) => $.integrations.filterUnassignedOnly), issueCounts.unassigned)}</option>
      </select>

      <select
        className="quiet-select"
        aria-label={t(($) => $.integrations.filterKindLabel)}
        value={issueKindFilter}
        onChange={(e) => onIssueKindFilterChange(e.target.value as KindFilter)}
      >
        <option value="all">{t(($) => $.integrations.filterKindAll)}</option>
        <option value="standard">{withCount(t(($) => $.integrations.filterStandardTasksOnly), issueCounts.standard)}</option>
        <option value="subtask">{withCount(t(($) => $.integrations.filterSubtasksOnly), issueCounts.subtask)}</option>
      </select>

      {taskLabels.length > 0 && onIssueLabelFilterChange && (
        <select
          className="quiet-select"
          aria-label={t(($) => $.integrations.filterLabelLabel)}
          value={issueLabelFilter}
          onChange={(e) => onIssueLabelFilterChange(e.target.value)}
        >
          <option value="all">{t(($) => $.integrations.filterAllLabels)}</option>
          {taskLabels.map((lbl) => (
            <option key={lbl.id} value={lbl.name}>
              {withCount(lbl.name, labelCounts?.get(lbl.name) ?? 0)}
            </option>
          ))}
        </select>
      )}

      {narrowed && (
        <>
          <span className="jira-filter-count">
            {t(($) => $.integrations.showingImportedCount, {
              shown: numFmt.format(filteredCount),
              total: numFmt.format(importedCount),
            })}
          </span>
          <button type="button" className="chip-btn" onClick={clearFilters}>
            <XIcon size={12} />
            <span>{t(($) => $.common.clearFilters)}</span>
          </button>
        </>
      )}
    </div>
  );
}
