import type { TaskInstance } from "./tauri";
import { dateKeyInTimezone } from "./format";

/**
 * TeamBin stores a task's planned date in the legacy `dueAt` column.
 * Keeping this interpretation in one place prevents cards and daily views
 * from treating the hard deadline as the activation date.
 */
export type TaskPlanState = "overdue" | "today" | "upcoming" | "closed";

export function taskPlannedDateKey(
  task: Pick<TaskInstance, "dueAt"> & { createdAt?: string },
  timezone: string,
): string {
  return dateKeyInTimezone(task.dueAt || task.createdAt || "", timezone);
}

export function taskOriginalPlannedDateKey(
  task: Pick<TaskInstance, "originalDueAt">,
  timezone: string,
): string {
  return dateKeyInTimezone(task.originalDueAt, timezone);
}

export function getTaskPlanState(
  task: Pick<TaskInstance, "dueAt" | "executionStatus"> & { createdAt?: string },
  timezone: string,
  todayKey: string,
): TaskPlanState {
  if (task.executionStatus === "completed" || task.executionStatus === "cancelled") {
    return "closed";
  }
  const plannedKey = taskPlannedDateKey(task, timezone);
  if (plannedKey < todayKey) return "overdue";
  if (plannedKey === todayKey) return "today";
  return "upcoming";
}

export function isInDailyCheck(
  task: Pick<TaskInstance, "dueAt" | "executionStatus"> & { createdAt?: string },
  timezone: string,
  todayKey: string,
): boolean {
  if (task.executionStatus === "completed" || task.executionStatus === "cancelled") return false;
  return taskPlannedDateKey(task, timezone) <= todayKey;
}
