import { addDaysToDateKey, dateKeyInTimezone } from "./format";
import { cachedDateTimeFormat } from "./intlCache";
import type {
  AnalysisConfidence,
  AnalysisCoverage,
  AnalysisProgress,
  DateCheckKind,
  OneOnOneAnalysis,
} from "./tauri/meetings";

/** Days analyzed when there is no earlier 1:1 to start from. */
export const DEFAULT_ANALYSIS_DAYS = 30;

/** The default range: from the previous 1:1 (or 30 days back) to the 1:1 day. */
export function defaultAnalysisRange(
  previousHeldAt: string | null,
  heldAt: string,
  timezone: string,
): { from: string; to: string } {
  const to = dateKeyInTimezone(heldAt, timezone);
  const from = previousHeldAt
    ? dateKeyInTimezone(previousHeldAt, timezone)
    : addDaysToDateKey(to, -DEFAULT_ANALYSIS_DAYS);
  return from < to ? { from, to } : { from: addDaysToDateKey(to, -DEFAULT_ANALYSIS_DAYS), to };
}

/** Midnight at the start of `dateKey` in `timezone`, as a UTC ISO string. */
export function startOfDayIso(dateKey: string, timezone: string): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const guess = Date.UTC(year, month - 1, day);
  const offsetAt = (instant: number) => {
    const parts = cachedDateTimeFormat("en-US", {
      timeZone: timezone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).formatToParts(new Date(instant));
    const part = (type: string) => Number(parts.find((item) => item.type === type)?.value ?? 0);
    const wall = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
    return wall - instant;
  };
  // Two passes settle the offset when the day starts near a DST change.
  let instant = guess - offsetAt(guess);
  instant = guess - offsetAt(instant);
  return new Date(instant).toISOString();
}

/** Whole days `from`..`to` (both included) in the workspace timezone. */
export function analysisPeriod(
  from: string,
  to: string,
  timezone: string,
): { periodStart: string; periodEnd: string } {
  return {
    periodStart: startOfDayIso(from, timezone),
    periodEnd: startOfDayIso(addDaysToDateKey(to, 1), timezone),
  };
}

export type TaskDateIssue = {
  taskRef: string;
  taskId: string | null;
  /** Found by TeamBin's own checks on the stored dates. */
  checks: { kind: DateCheckKind; detail: string }[];
  /** Claude's explanation, when it gave one. */
  ai: { issue: string; effectOnScore: string; confidence: AnalysisConfidence }[];
};

const CONFIDENCE_ORDER: Record<AnalysisConfidence, number> = { high: 0, medium: 1, low: 2 };

/**
 * One entry per task with a suspect date: the local checks and Claude's
 * explanations together. Tasks with a local check come first, then by
 * Claude's confidence, then in ref order.
 */
export function groupDateIssues(analysis: OneOnOneAnalysis): TaskDateIssue[] {
  const byRef = new Map<string, TaskDateIssue>();
  const entry = (taskRef: string) => {
    let item = byRef.get(taskRef);
    if (!item) {
      item = { taskRef, taskId: analysis.taskRefs[taskRef] ?? null, checks: [], ai: [] };
      byRef.set(taskRef, item);
    }
    return item;
  };
  for (const check of analysis.result.dateChecks) entry(check.taskRef).checks.push({ kind: check.kind, detail: check.detail });
  for (const issue of analysis.result.dataIssues) {
    entry(issue.taskRef).ai.push({ issue: issue.issue, effectOnScore: issue.effectOnScore, confidence: issue.confidence });
  }
  // Within a task, Claude's most confident note comes first.
  for (const item of byRef.values()) item.ai.sort((a, b) => CONFIDENCE_ORDER[a.confidence] - CONFIDENCE_ORDER[b.confidence]);
  const refNumber = (ref: string) => Number(ref.slice(1)) || Number.MAX_SAFE_INTEGER;
  const bestConfidence = (item: TaskDateIssue) =>
    Math.min(3, ...item.ai.map((issue) => CONFIDENCE_ORDER[issue.confidence]));
  return [...byRef.values()].sort(
    (a, b) =>
      Number(b.checks.length > 0) - Number(a.checks.length > 0) ||
      bestConfidence(a) - bestConfidence(b) ||
      refNumber(a.taskRef) - refNumber(b.taskRef),
  );
}

export type AnalysisStepId = "read" | "check" | "ask" | "save";
export type AnalysisStepState = "done" | "current" | "pending";

const STEP_ORDER: AnalysisStepId[] = ["read", "check", "ask", "save"];
const CURRENT_STEP: Record<AnalysisProgress["step"], AnalysisStepId> = {
  reading: "read",
  asking: "ask",
  saving: "save",
};

/**
 * The four steps the editor lists while an analysis runs. Checking the dates
 * is instant, so it is done as soon as the activity has been read.
 */
export function analysisSteps(progress: AnalysisProgress | null): { id: AnalysisStepId; state: AnalysisStepState }[] {
  const current = STEP_ORDER.indexOf(progress ? CURRENT_STEP[progress.step] : "read");
  return STEP_ORDER.map((id, index) => ({
    id,
    state: index < current ? "done" : index === current ? "current" : "pending",
  }));
}

/** Elapsed time split into hours, minutes and seconds, for a localized m:ss label. */
export function formatElapsed(ms: number): { hours: number; minutes: number; seconds: number } {
  const total = Math.max(0, Math.floor(ms / 1000));
  return { hours: Math.floor(total / 3600), minutes: Math.floor((total % 3600) / 60), seconds: total % 60 };
}

export type CoverageArea = Exclude<keyof AnalysisCoverage, "tasksSent">;

/** The parts of the member's activity that were read, in display order; empty parts are left out. */
export function coverageAreas(coverage: AnalysisCoverage): { area: CoverageArea; count: number }[] {
  const order: CoverageArea[] = [
    "tasks",
    "statusChanges",
    "dueDateChanges",
    "reviews",
    "postponements",
    "leadNotes",
    "followUps",
    "previousOneOnOnes",
  ];
  return order.map((area) => ({ area, count: coverage[area] })).filter((item) => item.count > 0);
}
