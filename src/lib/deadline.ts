import { dateKeyInTimezone } from "./format";
import type { TaskInstance } from "./tauri";

export type DeadlineUrgency =
  | "overdue"
  | "today"
  | "tomorrow"
  | "soon"
  | "scheduled"
  | "settled";

export type TaskDeadlineInfo = {
  urgency: DeadlineUrgency;
  deadlineKey: string;
  diffDays: number;
};

/** Compute whole calendar day delta `toKey - fromKey` using UTC midnight dates. */
export function diffCalendarDays(fromKey: string, toKey: string): number {
  const [fy, fm, fd] = fromKey.split("-").map(Number);
  const [ty, tm, td] = toKey.split("-").map(Number);
  const fromUtc = Date.UTC(fy || 1970, (fm || 1) - 1, fd || 1);
  const toUtc = Date.UTC(ty || 1970, (tm || 1) - 1, td || 1);
  return Math.round((toUtc - fromUtc) / 86_400_000);
}

/** Determine deadline urgency state for a task in the active workspace timezone. */
export function analyzeTaskDeadline(
  task: Pick<TaskInstance, "deadlineAt" | "executionStatus">,
  workspaceTimezone: string,
  todayKey: string,
): TaskDeadlineInfo | null {
  if (!task.deadlineAt) return null;
  const deadlineKey = dateKeyInTimezone(task.deadlineAt, workspaceTimezone);
  const diffDays = diffCalendarDays(todayKey, deadlineKey);

  if (task.executionStatus === "completed" || task.executionStatus === "cancelled") {
    return { urgency: "settled", deadlineKey, diffDays };
  }
  if (diffDays < 0) return { urgency: "overdue", deadlineKey, diffDays };
  if (diffDays === 0) return { urgency: "today", deadlineKey, diffDays };
  if (diffDays === 1) return { urgency: "tomorrow", deadlineKey, diffDays };
  if (diffDays <= 3) return { urgency: "soon", deadlineKey, diffDays };
  return { urgency: "scheduled", deadlineKey, diffDays };
}

/** Return true when an open task has a high-sensitivity deadline (overdue, today, or tomorrow). */
export function isUrgentDeadline(info: TaskDeadlineInfo | null): boolean {
  return (
    info !== null &&
    (info.urgency === "overdue" || info.urgency === "today" || info.urgency === "tomorrow")
  );
}

/** Numeric sensitivity score (higher = more urgent) for deadline-aware sorting or filtering. */
export function deadlineSensitivityRank(info: TaskDeadlineInfo | null): number {
  if (!info) return 0;
  switch (info.urgency) {
    case "overdue":
      return 5;
    case "today":
      return 4;
    case "tomorrow":
      return 3;
    case "soon":
      return 2;
    case "scheduled":
      return 1;
    case "settled":
      return 0;
  }
}

export type CompletedDeadlinePerformance = {
  status: "early" | "on_time" | "late";
  diffDays: number;
  completedKey: string;
  deadlineKey: string;
};

/** Differentiates completed tasks with hard deadlines: early, on-time, or late. */
export function analyzeCompletedDeadlinePerformance(
  task: Pick<TaskInstance, "deadlineAt" | "completedAt" | "createdAt" | "executionStatus">,
  workspaceTimezone: string,
): CompletedDeadlinePerformance | null {
  if (!task.deadlineAt || task.executionStatus !== "completed") return null;
  const deadlineKey = dateKeyInTimezone(task.deadlineAt, workspaceTimezone);
  const completedKey = dateKeyInTimezone(task.completedAt ?? task.createdAt, workspaceTimezone);
  const diff = diffCalendarDays(completedKey, deadlineKey);
  if (diff > 0) {
    return { status: "early", diffDays: diff, completedKey, deadlineKey };
  } else if (diff === 0) {
    return { status: "on_time", diffDays: 0, completedKey, deadlineKey };
  } else {
    return { status: "late", diffDays: Math.abs(diff), completedKey, deadlineKey };
  }
}

