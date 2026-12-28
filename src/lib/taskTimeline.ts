import type { TaskEvent, TaskInstance } from "./tauri";

/**
 * Return the timestamp that was actually recorded for an execution stage.
 * A planned deployment date is not a deployment status timestamp, so the
 * ready_for_qa or ready_for_deploy stage stays empty until a matching status event exists.
 * A block has a time only while it holds: when the task was blocked this time.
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
  if (status === "blocked") {
    let blockedAt: string | null = null;
    for (const event of [...events].sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt))) {
      if (event.toExecutionStatus === "blocked") blockedAt ??= event.occurredAt;
      else if (event.toExecutionStatus) blockedAt = null;
    }
    return blockedAt;
  }
  return null;
}
