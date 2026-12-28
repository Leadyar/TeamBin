import type { TaskInstance } from "./tauri";
import { toLocalDateTimeInput } from "./format";

export type ExecutionStatus = TaskInstance["executionStatus"];

export const EXECUTION_STAGE_ORDER: ExecutionStatus[] = [
  "pending",
  "in_progress",
  "ready_for_qa",
  "ready_for_deploy",
  "completed",
];

/** Whether a task with `status` has reached `stage` in the normal order of the work. */
export function hasReachedStage(status: ExecutionStatus, stage: ExecutionStatus): boolean {
  return EXECUTION_STAGE_ORDER.indexOf(status) >= EXECUTION_STAGE_ORDER.indexOf(stage);
}

export interface StageDraft {
  status: ExecutionStatus;
  /** Local date and time, or empty when the stage was skipped or its time is unknown. */
  localDateTime: string;
  /** Whether the time may stay empty. */
  optional: boolean;
}

export interface ResolvedStage extends StageDraft {
  /** The time to record, or null for a stage that is left out. */
  iso: string | null;
  orderError: boolean;
}

export interface StageResolutionResult {
  stages: ResolvedStage[];
  /** Whether a required time is missing or a stage is earlier than the one before it. */
  hasError: boolean;
}

/**
 * Returns the ordered list of execution statuses that will be recorded when
 * transitioning from `currentStatus` to `targetStatus`.
 */
export function computeTransitionStages(
  currentStatus: ExecutionStatus,
  targetStatus: ExecutionStatus,
): ExecutionStatus[] {
  if (targetStatus === "cancelled" || targetStatus === "blocked" || targetStatus === "pending") {
    return [targetStatus];
  }

  const currentIdx = EXECUTION_STAGE_ORDER.indexOf(currentStatus);
  const targetIdx = EXECUTION_STAGE_ORDER.indexOf(targetStatus);

  if (currentStatus === "cancelled" || currentIdx === -1 || targetIdx < currentIdx) {
    return [targetStatus];
  }

  // Include all active execution stages from `in_progress` up to `targetStatus`
  // so users can adjust earlier stage timestamps at any point.
  return EXECUTION_STAGE_ORDER.slice(1, targetIdx + 1);
}

/**
 * Builds the drafts for a move from `currentStatus`. Stages the task already
 * passed show their recorded time. The target happens now. A stage in between
 * stays empty, because nobody recorded when, or whether, it happened.
 */
export function buildInitialStageDrafts(
  stages: ExecutionStatus[],
  currentStatus: ExecutionStatus,
  recorded: Partial<Record<ExecutionStatus, string | null>>,
  now: Date = new Date(),
): StageDraft[] {
  const currentIdx = EXECUTION_STAGE_ORDER.indexOf(currentStatus);
  const target = stages[stages.length - 1];
  // Going back is a new entry, so the time of the first one does not apply.
  const goesBack = EXECUTION_STAGE_ORDER.indexOf(target) < currentIdx;
  return stages.map((status) => {
    const passed = !goesBack && EXECUTION_STAGE_ORDER.indexOf(status) <= currentIdx;
    const time = passed || status === currentStatus ? recorded[status] : null;
    return {
      status,
      localDateTime: time
        ? toLocalDateTimeInput(new Date(time))
        : status === target
          ? toLocalDateTimeInput(now)
          : "",
      optional: status !== target && !time,
    };
  });
}

/** Checks that required times are set and that the stages are in chronological order. */
export function resolveStageTimestamps(drafts: StageDraft[]): StageResolutionResult {
  let previousMs: number | null = null;
  let hasError = false;
  const stages = drafts.map((draft) => {
    const ms = draft.localDateTime ? new Date(draft.localDateTime).getTime() : Number.NaN;
    if (Number.isNaN(ms)) {
      hasError ||= !draft.optional;
      return { ...draft, iso: null, orderError: false };
    }
    const orderError = previousMs !== null && ms < previousMs;
    hasError ||= orderError;
    previousMs = ms;
    return { ...draft, iso: new Date(ms).toISOString(), orderError };
  });
  return { stages, hasError };
}
