import type { TaskEvent, TaskInstance } from "./tauri";

/**
 * Return the timestamp that was actually recorded for an execution stage.
 * A planned deployment date is not a deployment status timestamp, so the
 * ready_for_qa or ready_for_deploy stage stays empty until a matching status event exists.
 */
export function taskExecutionStatusTimestamp(
  status: TaskInstance["executionStatus"],
  task: Pick<TaskInstance, "createdAt" | "startAt" | "completedAt">,
  events: readonly Pick<TaskEvent, "toExecutionStatus" | "occurredAt">[],
): string | null {
  if (status === "pending") return task.createdAt;
  if (status === "in_progress") return task.startAt ?? null;
  if (status === "completed") return task.completedAt ?? null;
  if (status === "ready_for_qa" || status === "ready_for_deploy") {
    return events.find((event) => event.toExecutionStatus === status)?.occurredAt ?? null;
  }
  return null;
}
