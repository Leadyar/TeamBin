import type { PersonalKpiTaskDetail } from "../../lib/tauri";

export type ProfilePeriod = 30 | 90 | 365;
export const PROFILE_PERIODS: ProfilePeriod[] = [30, 90, 365];

/** Start of a "last N days" period ending at `until`. */
export function profilePeriodStart(days: ProfilePeriod, until: Date): string {
  return new Date(until.getTime() - days * 86_400_000).toISOString();
}

type TaskLike = Pick<PersonalKpiTaskDetail, "executionStatus" | "isOverdue" | "commitmentAt" | "dueAt" | "completedAt">;

/**
 * Open work (overdue first, then by commitment) and work finished in the
 * period (newest first). Cancelled tasks are left out of both lists.
 */
export function splitProfileTasks<T extends TaskLike>(tasks: T[]): { open: T[]; done: T[] } {
  const commitment = (task: T) => task.commitmentAt ?? task.dueAt;
  const open = tasks
    .filter((task) => task.executionStatus !== "completed" && task.executionStatus !== "cancelled")
    .sort((a, b) => Number(Boolean(b.isOverdue)) - Number(Boolean(a.isOverdue)) || commitment(a).localeCompare(commitment(b)));
  const done = tasks
    .filter((task) => task.executionStatus === "completed")
    .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""));
  return { open, done };
}
