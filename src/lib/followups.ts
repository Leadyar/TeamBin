import type {
  FlaggedBlockerItem,
  FollowUpAction,
  FollowUpActionItem,
  FollowUpsOverview,
  ImportanceLevel,
} from "./tauri";
import { dateKeyInTimezone } from "./format";

export type FollowUpTab = "all" | "actions" | "blockers" | "archive";
export type FollowUpViewMode = "list" | "board";
export type FollowUpSortBy = "smart" | "due_asc" | "priority_desc" | "newest";

export interface FollowUpFilterState {
  searchQuery: string;
  statusFilter: string;
  priorityFilter: string;
  ownerFilter: string;
  assigneeIds: string[];
  dueFilter: string;
  linkFilter: string;
  taskFilterId: string | null;
  sortBy: FollowUpSortBy;
}

export const DEFAULT_FOLLOWUP_FILTERS: FollowUpFilterState = {
  searchQuery: "",
  statusFilter: "all",
  priorityFilter: "all",
  ownerFilter: "all",
  assigneeIds: [],
  dueFilter: "all",
  linkFilter: "all",
  taskFilterId: null,
  sortBy: "smart",
};

const PRIORITY_WEIGHT: Record<FollowUpAction["priority"], number> = {
  urgent: 4,
  high: 3,
  medium: 2,
  low: 1,
};

/**
 * Checks whether an active follow-up action has passed its due timestamp.
 */
export function isFollowUpOverdue(
  item: Pick<FollowUpAction, "status" | "dueAt">,
  nowIso: string = new Date().toISOString(),
): boolean {
  return (item.status === "open" || item.status === "in_progress") && Boolean(item.dueAt) && item.dueAt < nowIso;
}

/**
 * Maps follow-up action priority values (`urgent`..`low`) to task importance levels.
 */
export function followUpPriorityToImportance(priority?: string | null): ImportanceLevel {
  switch (priority) {
    case "urgent":
    case "critical":
      return "critical";
    case "high":
      return "high";
    case "low":
      return "low";
    case "medium":
    default:
      return "medium";
  }
}

export interface FollowUpStats {
  activeTotal: number;
  activeActions: number;
  openBlockers: number;
  openActions: number;
  inProgressActions: number;
  overdueActions: number;
  resolvedCount: number;
}

/**
 * Computes summary counts for the follow-ups workspace overview.
 */
export function computeFollowUpStats(
  overview: Pick<FollowUpsOverview, "followUpActions" | "flaggedBlockers">,
  nowIso: string = new Date().toISOString(),
): FollowUpStats {
  const openBlockers = overview.flaggedBlockers.filter((b) => !b.resolvedAt).length;
  const openActions = overview.followUpActions.filter((a) => a.status === "open").length;
  const inProgressActions = overview.followUpActions.filter((a) => a.status === "in_progress").length;
  const activeActions = openActions + inProgressActions;
  const overdueActions = overview.followUpActions.filter((a) => isFollowUpOverdue(a, nowIso)).length;
  const resolvedActions = overview.followUpActions.filter(
    (a) => a.status === "completed" || a.status === "cancelled",
  ).length;
  const resolvedBlockers = overview.flaggedBlockers.filter((b) => Boolean(b.resolvedAt)).length;

  return {
    activeTotal: openBlockers + activeActions,
    activeActions,
    openBlockers,
    openActions,
    inProgressActions,
    overdueActions,
    resolvedCount: resolvedActions + resolvedBlockers,
  };
}

/**
 * The filters that the drawer offers in this tab and view. The others keep their value for
 * when the user comes back, but a filter that cannot be seen must not hide anything.
 */
export function applicableFilters(
  filters: FollowUpFilterState,
  opts: { tab: FollowUpTab; viewMode: FollowUpViewMode },
): FollowUpFilterState {
  const isActiveList = opts.tab === "all" || opts.tab === "actions";
  const hasOwners = opts.tab !== "blockers";
  return {
    ...filters,
    statusFilter: isActiveList && opts.viewMode !== "board" ? filters.statusFilter : "all",
    dueFilter: isActiveList ? filters.dueFilter : "all",
    linkFilter: isActiveList ? filters.linkFilter : "all",
    ownerFilter: hasOwners ? filters.ownerFilter : "all",
    assigneeIds: hasOwners ? filters.assigneeIds : [],
  };
}

/**
 * Counts how many secondary filters inside the filter drawer are active, with a changed sort order.
 */
export function countDrawerFilters(
  filters: FollowUpFilterState,
  opts: { tab: FollowUpTab; viewMode: FollowUpViewMode },
): number {
  const applied = applicableFilters(filters, opts);
  return [
    applied.statusFilter !== "all",
    applied.priorityFilter !== "all",
    applied.ownerFilter !== "all",
    applied.assigneeIds.length > 0,
    applied.dueFilter !== "all",
    applied.linkFilter !== "all",
    applied.sortBy !== "smart",
  ].filter(Boolean).length;
}

/** True when something narrows the list. The sort order does not. */
export function hasAnyActiveFilters(
  filters: FollowUpFilterState,
  opts: { tab: FollowUpTab; viewMode: FollowUpViewMode },
): boolean {
  return (
    filters.searchQuery.trim() !== "" ||
    Boolean(filters.taskFilterId) ||
    countDrawerFilters({ ...filters, sortBy: "smart" }, opts) > 0
  );
}

function matchesActionCommonFilters(
  item: FollowUpActionItem,
  filters: FollowUpFilterState,
  nowIso: string,
  workspaceTimezone: string,
): boolean {
  if (filters.taskFilterId && item.taskInstanceId !== filters.taskFilterId) {
    return false;
  }

  if (filters.priorityFilter !== "all" && item.priority !== filters.priorityFilter) {
    return false;
  }

  if (filters.ownerFilter !== "all" && item.ownerType !== filters.ownerFilter) {
    return false;
  }

  if (filters.assigneeIds.length > 0) {
    if (item.ownerType !== "person" || !item.assigneePersonId || !filters.assigneeIds.includes(item.assigneePersonId)) {
      return false;
    }
  }

  if (filters.linkFilter === "linked" && !item.taskInstanceId) return false;
  if (filters.linkFilter === "standalone" && Boolean(item.taskInstanceId)) return false;

  if (filters.dueFilter === "overdue" && !isFollowUpOverdue(item, nowIso)) {
    return false;
  }
  if (filters.dueFilter === "today") {
    const todayKey = dateKeyInTimezone(nowIso, workspaceTimezone);
    const dueKey = item.dueAt ? dateKeyInTimezone(item.dueAt, workspaceTimezone) : "";
    if (dueKey !== todayKey) return false;
  }
  if (filters.dueFilter === "upcoming") {
    if (!item.dueAt || item.dueAt <= nowIso) return false;
  }

  if (filters.searchQuery.trim()) {
    const q = filters.searchQuery.trim().toLowerCase();
    const matchTitle = item.title.toLowerCase().includes(q);
    const matchDesc = item.description.toLowerCase().includes(q);
    const matchTask = item.taskTitle?.toLowerCase().includes(q) ?? false;
    const matchResultingTask = item.resultingTaskTitle?.toLowerCase().includes(q) ?? false;
    const matchAssignee = item.assigneeName?.toLowerCase().includes(q) ?? false;
    if (!matchTitle && !matchDesc && !matchTask && !matchResultingTask && !matchAssignee) {
      return false;
    }
  }

  return true;
}

/**
 * Filters follow-up actions for the list view (separates active vs archived items by tab).
 */
export function filterFollowUpActions(
  actions: FollowUpActionItem[],
  tab: FollowUpTab,
  filters: FollowUpFilterState,
  context: { nowIso?: string; workspaceTimezone?: string } = {},
): FollowUpActionItem[] {
  if (tab === "blockers") return [];
  const nowIso = context.nowIso ?? new Date().toISOString();
  const workspaceTimezone = context.workspaceTimezone ?? "UTC";

  return actions.filter((item) => {
    if (tab === "archive") {
      if (item.status !== "completed" && item.status !== "cancelled") return false;
    } else {
      if (item.status === "completed" || item.status === "cancelled") return false;
    }

    if (tab !== "archive" && filters.statusFilter !== "all" && item.status !== filters.statusFilter) {
      return false;
    }

    return matchesActionCommonFilters(item, filters, nowIso, workspaceTimezone);
  });
}

/**
 * Filters follow-up actions for the Kanban board view so open, in-progress, and completed
 * columns all reflect matching workspace items without leaving the completed column permanently empty.
 */
export function filterFollowUpActionsForBoard(
  actions: FollowUpActionItem[],
  filters: FollowUpFilterState,
  context: { nowIso?: string; workspaceTimezone?: string } = {},
): FollowUpActionItem[] {
  const nowIso = context.nowIso ?? new Date().toISOString();
  const workspaceTimezone = context.workspaceTimezone ?? "UTC";

  return actions.filter((item) => {
    if (item.status === "cancelled") return false;
    // Completed items should still show in the Completed column unless explicitly filtering to overdue/today/upcoming
    if (item.status === "completed") {
      const boardCompatibleFilters: FollowUpFilterState = {
        ...filters,
        statusFilter: "all",
        dueFilter: "all",
      };
      return matchesActionCommonFilters(item, boardCompatibleFilters, nowIso, workspaceTimezone);
    }
    return matchesActionCommonFilters(item, filters, nowIso, workspaceTimezone);
  });
}

/**
 * Sorts follow-up actions deterministically according to the selected sort strategy.
 */
export function sortFollowUpActions(
  actions: FollowUpActionItem[],
  sortBy: FollowUpSortBy,
  nowIso: string = new Date().toISOString(),
): FollowUpActionItem[] {
  return [...actions].sort((a, b) => {
    if (sortBy === "newest") {
      return (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt);
    }
    if (sortBy === "due_asc") {
      const dueDiff = (a.dueAt || "").localeCompare(b.dueAt || "");
      if (dueDiff !== 0) return dueDiff;
      return (PRIORITY_WEIGHT[b.priority] ?? 2) - (PRIORITY_WEIGHT[a.priority] ?? 2);
    }
    if (sortBy === "priority_desc") {
      const pDiff = (PRIORITY_WEIGHT[b.priority] ?? 2) - (PRIORITY_WEIGHT[a.priority] ?? 2);
      if (pDiff !== 0) return pDiff;
      return (a.dueAt || "").localeCompare(b.dueAt || "");
    }

    // "smart": overdue active items first, then priority, then earliest due date
    const aOverdue = isFollowUpOverdue(a, nowIso) ? 0 : 1;
    const bOverdue = isFollowUpOverdue(b, nowIso) ? 0 : 1;
    if (aOverdue !== bOverdue) return aOverdue - bOverdue;

    const pDiff = (PRIORITY_WEIGHT[b.priority] ?? 2) - (PRIORITY_WEIGHT[a.priority] ?? 2);
    if (pDiff !== 0) return pDiff;

    return (a.dueAt || "").localeCompare(b.dueAt || "");
  });
}

/**
 * Filters flagged blockers and hides them when action-exclusive filters (e.g. overdue, owner, standalone)
 * are actively narrowing a tab with both.
 */
export function filterFlaggedBlockers(
  blockers: FlaggedBlockerItem[],
  tab: FollowUpTab,
  filters: FollowUpFilterState,
): FlaggedBlockerItem[] {
  if (tab === "actions") return [];

  if (tab !== "blockers") {
    const hasActionOnlyFilters =
      filters.statusFilter !== "all" ||
      filters.ownerFilter !== "all" ||
      filters.assigneeIds.length > 0 ||
      filters.dueFilter !== "all" ||
      filters.linkFilter === "standalone";
    if (hasActionOnlyFilters) return [];
  }

  return blockers.filter((item) => {
    if (tab === "archive") {
      if (!item.resolvedAt) return false;
    } else {
      if (item.resolvedAt) return false;
    }

    if (filters.taskFilterId && item.taskInstanceId !== filters.taskFilterId) {
      return false;
    }

    if (filters.priorityFilter !== "all") {
      const effectiveImportance = item.importance || item.taskImportance;
      const normalizedFilter = filters.priorityFilter === "urgent" ? "critical" : filters.priorityFilter;
      if (effectiveImportance !== filters.priorityFilter && effectiveImportance !== normalizedFilter) {
        return false;
      }
    }

    if (filters.searchQuery.trim()) {
      const q = filters.searchQuery.trim().toLowerCase();
      const matchTask = item.taskTitle.toLowerCase().includes(q);
      const matchNotes = item.notes.toLowerCase().includes(q);
      const matchReporter = item.reporterName?.toLowerCase().includes(q) ?? false;
      if (!matchTask && !matchNotes && !matchReporter) return false;
    }

    return true;
  });
}

export type FollowUpDueBucket = "overdue" | "today" | "week" | "later";

/**
 * Splits active follow-ups into due buckets (overdue, today, next 7 days,
 * later), keeping the incoming order inside each bucket. Empty buckets are
 * left out.
 */
export function groupFollowUpsByDue(
  actions: FollowUpActionItem[],
  context: { nowIso?: string; workspaceTimezone?: string } = {},
): Array<{ bucket: FollowUpDueBucket; items: FollowUpActionItem[] }> {
  const nowIso = context.nowIso ?? new Date().toISOString();
  const timezone = context.workspaceTimezone ?? "UTC";
  const todayKey = dateKeyInTimezone(nowIso, timezone);
  const weekEndIso = new Date(Date.parse(nowIso) + 7 * 24 * 60 * 60 * 1000).toISOString();
  const buckets: Record<FollowUpDueBucket, FollowUpActionItem[]> = { overdue: [], today: [], week: [], later: [] };

  for (const item of actions) {
    if (isFollowUpOverdue(item, nowIso)) buckets.overdue.push(item);
    else if (item.dueAt && dateKeyInTimezone(item.dueAt, timezone) === todayKey) buckets.today.push(item);
    else if (item.dueAt && item.dueAt <= weekEndIso) buckets.week.push(item);
    else buckets.later.push(item);
  }

  return (["overdue", "today", "week", "later"] as const)
    .filter((bucket) => buckets[bucket].length > 0)
    .map((bucket) => ({ bucket, items: buckets[bucket] }));
}
