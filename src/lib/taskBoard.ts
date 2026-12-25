import type { TaskInstance } from "./tauri";
import { taskPlannedDateKey } from "./taskDate";
import { dateKeyInTimezone } from "./format";

/**
 * View-only stages for the Today task board.
 *
 * These values intentionally stay separate from the persisted execution and
 * verification statuses. They describe where a task belongs in the board
 * without changing the domain model.
 */
export type TaskBoardStage =
  | "open"
  | "in_progress"
  | "ready_for_deploy"
  | "planned"
  | "completed"
  | "cancelled"
  | "archived";

export type TaskBoardFilter = "all" | TaskBoardStage;

export const TASK_BOARD_FILTERS: readonly TaskBoardFilter[] = [
  "all",
  "open",
  "in_progress",
  "ready_for_deploy",
  "planned",
  "completed",
  "cancelled",
  "archived",
] as const;

/**
 * Derive the board stage from persisted task state and the workspace-local
 * planned date. Tasks completed today appear in "completed"; tasks completed
 * in previous days belong to "archived".
 */
export function getTaskBoardStage(
  task: Pick<TaskInstance, "dueAt" | "executionStatus"> & { completedAt?: string | null },
  workspaceTimezone: string,
  todayKey: string,
): TaskBoardStage {
  if (task.executionStatus === "completed") {
    const completedKey = task.completedAt
      ? dateKeyInTimezone(task.completedAt, workspaceTimezone)
      : taskPlannedDateKey(task, workspaceTimezone);
    return completedKey === todayKey ? "completed" : "archived";
  }
  if (task.executionStatus === "cancelled") return "cancelled";
  // Deployment control is date-independent: future deployment tasks stay in
  // the Deployment tab so their planned deploy time can be reviewed in advance.
  if (task.executionStatus === "ready_for_deploy") return "ready_for_deploy";

  if (taskPlannedDateKey(task, workspaceTimezone) > todayKey) {
    return "planned";
  }
  return task.executionStatus === "in_progress" ? "in_progress" : "open";
}

export function isTaskInBoardFilter(
  task: Pick<TaskInstance, "dueAt" | "executionStatus"> & { completedAt?: string | null },
  filter: TaskBoardFilter,
  workspaceTimezone: string,
  todayKey: string,
): boolean {
  const stage = getTaskBoardStage(task, workspaceTimezone, todayKey);
  if (filter === "all") {
    return stage === "open" || stage === "in_progress" || stage === "ready_for_deploy";
  }
  return stage === filter;
}

export type TaskBoardFilterCounts = Record<TaskBoardFilter, number>;

export function countTaskBoardFilters(
  tasks: readonly (Pick<TaskInstance, "dueAt" | "executionStatus"> & { completedAt?: string | null })[],
  workspaceTimezone: string,
  todayKey: string,
): TaskBoardFilterCounts {
  const counts: TaskBoardFilterCounts = {
    all: 0,
    open: 0,
    in_progress: 0,
    ready_for_deploy: 0,
    planned: 0,
    completed: 0,
    cancelled: 0,
    archived: 0,
  };

  for (const task of tasks) {
    const stage = getTaskBoardStage(task, workspaceTimezone, todayKey);
    counts[stage] += 1;
    if (stage === "open" || stage === "in_progress" || stage === "ready_for_deploy") {
      counts.all += 1;
    }
  }

  return counts;
}

export type JiraBoardStage = "open" | "in_progress" | "ready_for_deploy" | "completed";

export function classifyJiraStatus(rawStatus?: string | null): JiraBoardStage {
  if (!rawStatus) return "open";
  const s = rawStatus.toLowerCase().trim();
  // Ready to Develop is the pre-work handoff state and maps to a pending
  // TeamBin task, represented by the open board stage.
  if (s === "ready to develop") return "open";
  if (
    s === "deployment" ||
    s === "deploying" ||
    s === "deployed" ||
    s.includes("deployment") ||
    s.includes("deploy")
  ) {
    return "ready_for_deploy";
  }
  if (
    s === "in progress" ||
    s.includes("progress") ||
    s.includes("dev") ||
    s.includes("review") ||
    s.includes("qa") ||
    s.includes("test") ||
    s.includes("wip") ||
    s.includes("doing") ||
    // Matches remote Jira data written in English or Persian; not UI text, so it stays out of the catalogs.
    s.includes("در حال") ||
    s.includes("جریان") ||
    s.includes("بررسی")
  ) {
    return "in_progress";
  }
  if (
    s === "done" ||
    s === "closed" ||
    s === "resolved" ||
    s === "completed" ||
    s === "released" ||
    s === "finished" ||
    s.includes("done") ||
    s.includes("close") ||
    s.includes("resolve") ||
    s.includes("complete") ||
    // Matches remote Jira data written in English or Persian; not UI text, so it stays out of the catalogs.
    s.includes("انجام شد") ||
    s.includes("انجام شده") ||
    s.includes("تکمیل") ||
    s.includes("بسته")
  ) {
    return "completed";
  }
  return "open";
}
