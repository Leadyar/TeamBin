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
  | "ready_for_qa"
  | "ready_for_deploy"
  | "blocked"
  | "planned"
  | "completed"
  | "cancelled"
  | "archived";

export type TaskBoardFilter = "all" | TaskBoardStage;

const ACTIVE_BOARD_STAGES: ReadonlySet<TaskBoardStage> = new Set([
  "open",
  "in_progress",
  "ready_for_qa",
  "ready_for_deploy",
  "blocked",
]);

export const TASK_BOARD_FILTERS: readonly TaskBoardFilter[] = [
  "all",
  "open",
  "in_progress",
  "ready_for_qa",
  "ready_for_deploy",
  "blocked",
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
  // Date-independent: a task that waits for QA or release, or that is blocked,
  // stays in that tab even when it is planned for later, so nobody overlooks it.
  if (
    task.executionStatus === "ready_for_qa" ||
    task.executionStatus === "ready_for_deploy" ||
    task.executionStatus === "blocked"
  ) {
    return task.executionStatus;
  }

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
    return ACTIVE_BOARD_STAGES.has(stage);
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
    ready_for_qa: 0,
    ready_for_deploy: 0,
    blocked: 0,
    planned: 0,
    completed: 0,
    cancelled: 0,
    archived: 0,
  };

  for (const task of tasks) {
    const stage = getTaskBoardStage(task, workspaceTimezone, todayKey);
    counts[stage] += 1;
    if (ACTIVE_BOARD_STAGES.has(stage)) {
      counts.all += 1;
    }
  }

  return counts;
}

export type JiraBoardStage =
  | "open"
  | "in_progress"
  | "ready_for_qa"
  | "ready_for_deploy"
  | "blocked"
  | "completed";

export type JiraStageFilter = "all" | JiraBoardStage;

/** How many issues are in each stage, by their Jira status name. */
export function countJiraBoardStages(
  issues: readonly { status?: string | null }[],
): Record<JiraBoardStage, number> {
  const counts = { open: 0, in_progress: 0, ready_for_qa: 0, ready_for_deploy: 0, blocked: 0, completed: 0 };
  for (const issue of issues) counts[classifyJiraStatus(issue.status)] += 1;
  return counts;
}

export function classifyJiraStatus(rawStatus?: string | null): JiraBoardStage {
  if (!rawStatus) return "open";
  const s = rawStatus.toLowerCase().trim();
  // Ready to Develop is the pre-work handoff state and maps to a pending
  // TeamBin task, represented by the open board stage.
  if (s === "ready to develop") return "open";
  // Matches remote Jira data written in English or Persian; not UI text, so it stays out of the catalogs.
  if (/\b(blocked|on hold)\b/.test(s) || s.includes("مسدود")) return "blocked";
  if (
    s === "deployment" ||
    s === "deploying" ||
    s === "deployed" ||
    s.includes("deploy") ||
    s.includes("ready to release") ||
    s.includes("ready for release")
  ) {
    return "ready_for_deploy";
  }
  if (/\b(qa|test|tests|testing)\b/.test(s)) return "ready_for_qa";
  if (
    s === "in progress" ||
    s.includes("progress") ||
    s.includes("dev") ||
    s.includes("review") ||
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
