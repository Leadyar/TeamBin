import type { TaskInstance } from "./tauri";
import { localDateTimeToIso, toLocalDateTimeInput } from "./format";

export type ExecutionStatus = TaskInstance["executionStatus"];

export const EXECUTION_STAGE_ORDER: ExecutionStatus[] = [
  "pending",
  "in_progress",
  "ready_for_deploy",
  "completed",
];

export const MIN_STAGE_GAP_MS = 5 * 60 * 1000;

export interface StageDraft {
  status: ExecutionStatus;
  localDateTime: string;
}

export interface ResolvedStage extends StageDraft {
  resolvedIso: string;
  resolvedLocal: string;
  autoAdjusted: boolean;
  orderError: boolean;
}

export interface StageResolutionResult {
  stages: ResolvedStage[];
  hasOrderError: boolean;
}

/**
 * Returns the ordered list of execution statuses that will be recorded when
 * transitioning from `currentStatus` to `targetStatus`.
 */
export function computeTransitionStages(
  currentStatus: ExecutionStatus,
  targetStatus: ExecutionStatus,
): ExecutionStatus[] {
  if (targetStatus === "cancelled") return ["cancelled"];
  if (targetStatus === "pending") return ["pending"];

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
 * Builds initial local datetime drafts for each stage, pre-filling any
 * already-recorded timestamps and spacing unrecorded stages by 5 minutes.
 */
export function buildInitialStageDrafts(
  stages: ExecutionStatus[],
  now: Date = new Date(),
  existingTimestamps?: Partial<Record<ExecutionStatus, string | null>>,
): StageDraft[] {
  let lastMs: number | null = null;
  return stages.map((status, idx) => {
    const existing = existingTimestamps?.[status];
    if (existing) {
      const parsed = new Date(existing);
      if (!Number.isNaN(parsed.getTime())) {
        lastMs = parsed.getTime();
        return {
          status,
          localDateTime: toLocalDateTimeInput(parsed),
        };
      }
    }
    const fallbackMs =
      lastMs !== null ? lastMs + MIN_STAGE_GAP_MS : now.getTime() + idx * MIN_STAGE_GAP_MS;
    lastMs = fallbackMs;
    return {
      status,
      localDateTime: toLocalDateTimeInput(new Date(fallbackMs)),
    };
  });
}

/**
 * Validates chronological order and automatically enforces a minimum 5-minute
 * gap between consecutive stages when dates/times are equal or closer than 5m.
 */
export function resolveStageTimestamps(drafts: StageDraft[]): StageResolutionResult {
  const resolved: ResolvedStage[] = [];
  let hasOrderError = false;
  let prevRawMs: number | null = null;
  let prevResolvedMs: number | null = null;

  for (const draft of drafts) {
    const rawIso = localDateTimeToIso(draft.localDateTime);
    const rawMs = new Date(rawIso).getTime();

    if (Number.isNaN(rawMs)) {
      hasOrderError = true;
      resolved.push({
        ...draft,
        resolvedIso: rawIso,
        resolvedLocal: draft.localDateTime,
        autoAdjusted: false,
        orderError: true,
      });
      continue;
    }

    let resolvedMs = rawMs;
    let autoAdjusted = false;
    let orderError = false;

    if (prevRawMs !== null && prevResolvedMs !== null) {
      if (rawMs < prevRawMs) {
        orderError = true;
        hasOrderError = true;
      } else if (rawMs < prevResolvedMs + MIN_STAGE_GAP_MS) {
        resolvedMs = prevResolvedMs + MIN_STAGE_GAP_MS;
        autoAdjusted = true;
      }
    }

    prevRawMs = rawMs;
    prevResolvedMs = resolvedMs;
    const resolvedDate = new Date(resolvedMs);

    resolved.push({
      ...draft,
      resolvedIso: resolvedDate.toISOString(),
      resolvedLocal: toLocalDateTimeInput(resolvedDate),
      autoAdjusted,
      orderError,
    });
  }

  return { stages: resolved, hasOrderError };
}
