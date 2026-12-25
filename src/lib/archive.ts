/**
 * The task archive: done and cancelled tasks filed by the day they were
 * closed, browsed one month at a time. Pure functions so the archive stays
 * fast and testable as the history grows to thousands of tasks.
 */
import {
  getTaskAssigneeIds,
  type ImportanceLevel,
  type TaskInstance,
  type TaskTemplate,
} from "./tauri";
import { dateKeyInTimezone, startOfMonthDateKey } from "./format";
import type { CalendarSystem } from "./i18n";

export type ArchiveStatus = "completed" | "cancelled";
export type ArchiveStage = ArchiveStatus | "all";

export type ArchiveEntry = {
  task: TaskInstance;
  /** Day the task was closed, in the workspace timezone (YYYY-MM-DD). */
  dayKey: string;
  /** First day of its month in the active calendar (YYYY-MM-DD). */
  monthKey: string;
  /** ISO time used to order tasks inside a day; newest first. */
  closedAt: string;
};

export type ArchiveIndex = {
  /** Month keys that hold at least one archived task, newest first. */
  months: string[];
  byMonth: Map<string, ArchiveEntry[]>;
  all: ArchiveEntry[];
  totals: Record<ArchiveStage, number>;
};

export type ArchiveFilters = {
  query: string;
  personIds: string[];
  minImportance: ImportanceLevel;
};

export const EMPTY_ARCHIVE_FILTERS: ArchiveFilters = { query: "", personIds: [], minImportance: "low" };

const IMPORTANCE_RANK: Record<ImportanceLevel, number> = { low: 0, medium: 1, high: 2, critical: 3 };

export function isArchived(task: TaskInstance): task is TaskInstance & { executionStatus: ArchiveStatus } {
  return task.executionStatus === "completed" || task.executionStatus === "cancelled";
}

/** Completion time when recorded, else the planned time, else creation. */
export function archiveClosedAt(task: TaskInstance): string {
  return task.completedAt || task.dueAt || task.createdAt;
}

/** Builds the month index once per task list; every view reads from it. */
export function buildArchiveIndex(
  tasks: TaskInstance[],
  timezone: string,
  calendarSystem: CalendarSystem,
): ArchiveIndex {
  const all: ArchiveEntry[] = [];
  const totals: Record<ArchiveStage, number> = { all: 0, completed: 0, cancelled: 0 };
  const monthStart = new Map<string, string>();

  for (const task of tasks) {
    if (!isArchived(task)) continue;
    const closedAt = archiveClosedAt(task);
    const dayKey = dateKeyInTimezone(closedAt, timezone);
    let monthKey = monthStart.get(dayKey);
    if (!monthKey) {
      monthKey = startOfMonthDateKey(dayKey, calendarSystem);
      monthStart.set(dayKey, monthKey);
    }
    all.push({ task, dayKey, monthKey, closedAt });
    totals.all++;
    totals[task.executionStatus]++;
  }

  all.sort((a, b) => b.closedAt.localeCompare(a.closedAt));

  const byMonth = new Map<string, ArchiveEntry[]>();
  for (const entry of all) {
    const list = byMonth.get(entry.monthKey);
    if (list) list.push(entry);
    else byMonth.set(entry.monthKey, [entry]);
  }

  return { months: Array.from(byMonth.keys()), byMonth, all, totals };
}

export function filterArchive(
  entries: ArchiveEntry[],
  filters: ArchiveFilters,
  templates: Map<string, TaskTemplate>,
): ArchiveEntry[] {
  const q = filters.query.trim().toLowerCase();
  const minRank = IMPORTANCE_RANK[filters.minImportance];
  if (!q && filters.personIds.length === 0 && minRank === 0) return entries;
  return entries.filter(({ task }) => {
    if (IMPORTANCE_RANK[task.importance] < minRank) return false;
    if (filters.personIds.length > 0) {
      const assignees = getTaskAssigneeIds(task);
      if (!filters.personIds.some((id) => assignees.includes(id))) return false;
    }
    if (q) {
      const tpl = templates.get(task.templateId);
      if (!`${tpl?.name ?? ""}\n${tpl?.description ?? ""}`.toLowerCase().includes(q)) return false;
    }
    return true;
  });
}

export function countByStage(entries: ArchiveEntry[]): Record<ArchiveStage, number> {
  const counts: Record<ArchiveStage, number> = { all: entries.length, completed: 0, cancelled: 0 };
  for (const { task } of entries) counts[task.executionStatus as ArchiveStatus]++;
  return counts;
}

export function matchesStage(entry: ArchiveEntry, stage: ArchiveStage): boolean {
  return stage === "all" || entry.task.executionStatus === stage;
}

/** Consecutive day groups of an already sorted (newest first) list. */
export function groupByDay(entries: ArchiveEntry[]): Array<{ dayKey: string; entries: ArchiveEntry[] }> {
  const groups: Array<{ dayKey: string; entries: ArchiveEntry[] }> = [];
  for (const entry of entries) {
    const last = groups[groups.length - 1];
    if (last && last.dayKey === entry.dayKey) last.entries.push(entry);
    else groups.push({ dayKey: entry.dayKey, entries: [entry] });
  }
  return groups;
}

/** Neighbouring month that holds tasks; `older` walks back in time. */
export function adjacentMonth(months: string[], current: string, older: boolean): string | null {
  const index = months.indexOf(current);
  if (index === -1) return months[0] ?? null;
  return months[index + (older ? 1 : -1)] ?? null;
}

export function hasArchiveFilters(filters: ArchiveFilters): boolean {
  return filters.query.trim() !== "" || filters.personIds.length > 0 || filters.minImportance !== "low";
}
