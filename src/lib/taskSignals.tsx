import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { Evidence, Observation, Review } from "./tauri";

/** What a task carries beyond its own fields, summed for the task list. */
export type TaskSignals = {
  reviewCount: number;
  /** Outcome of the newest review, or null when the task has none. */
  latestReviewOutcome: Review["outcome"] | null;
  /** Notes logged on the task: problems, recognitions and plain notes. */
  noteCount: number;
  /** Files and links on the task itself or on one of its notes. */
  attachmentCount: number;
};

/** Sent by the desktop widget so the main window opens a task on a given tab. */
export const OPEN_TASK_EVENT = "teambin://open-task";
export type OpenTaskRequest = {
  workspaceId: string;
  taskId: string;
  tab: "overview" | "quality" | "evidence" | "history";
};

const TaskSignalsContext = createContext<ReadonlyMap<string, TaskSignals> | null>(null);

export function buildTaskSignals(
  reviews: Review[],
  observations: Observation[],
  evidence: Evidence[],
): Map<string, TaskSignals> {
  const map = new Map<string, TaskSignals>();
  const entry = (taskId: string) => {
    let current = map.get(taskId);
    if (!current) {
      current = { reviewCount: 0, latestReviewOutcome: null, noteCount: 0, attachmentCount: 0 };
      map.set(taskId, current);
    }
    return current;
  };

  const newestReviewAt = new Map<string, string>();
  for (const review of reviews) {
    const signals = entry(review.taskInstanceId);
    signals.reviewCount += 1;
    const seen = newestReviewAt.get(review.taskInstanceId);
    if (seen === undefined || review.createdAt > seen) {
      newestReviewAt.set(review.taskInstanceId, review.createdAt);
      signals.latestReviewOutcome = review.outcome;
    }
  }

  const observationTask = new Map<string, string>();
  for (const observation of observations) {
    if (!observation.taskInstanceId) continue;
    observationTask.set(observation.id, observation.taskInstanceId);
    entry(observation.taskInstanceId).noteCount += 1;
  }

  for (const item of evidence) {
    const taskId =
      item.taskInstanceId ?? (item.observationId ? observationTask.get(item.observationId) : undefined);
    if (taskId) entry(taskId).attachmentCount += 1;
  }

  return map;
}

export function TaskSignalsProvider({
  reviews,
  observations,
  evidence,
  children,
}: {
  reviews: Review[];
  observations: Observation[];
  evidence: Evidence[];
  children: ReactNode;
}) {
  const value = useMemo(
    () => buildTaskSignals(reviews, observations, evidence),
    [reviews, observations, evidence],
  );
  return <TaskSignalsContext.Provider value={value}>{children}</TaskSignalsContext.Provider>;
}

/** The task's signals, or null outside a provider (the row then falls back to its own props). */
export function useTaskSignals(taskId: string): TaskSignals | null {
  const map = useContext(TaskSignalsContext);
  if (!map) return null;
  return map.get(taskId) ?? EMPTY_SIGNALS;
}

const EMPTY_SIGNALS: TaskSignals = {
  reviewCount: 0,
  latestReviewOutcome: null,
  noteCount: 0,
  attachmentCount: 0,
};
