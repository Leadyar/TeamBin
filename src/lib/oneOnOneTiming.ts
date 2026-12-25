import type { PersonalKpiPersonSummary } from "./tauri";
import type { Translate } from "./i18n";
import type { CompetencyEvidence } from "./competencies";

/**
 * Timing and estimation of one person over a 1:1 period, from the personal
 * report. TeamBin has no effort estimates, so "estimation" means the
 * committed date (deadline, else the first planned date) against the day the
 * work was done, plus how often dates were moved.
 */
export type OneOnOneTiming = {
  completed: number;
  /** Completed tasks that had a committed date. */
  committed: number;
  onTime: number;
  /** 0-1, or null without committed tasks. */
  onTimeRate: number | null;
  late: number;
  /** Median lateness of late tasks, in minutes. */
  medianLateMinutes: number | null;
  /** The latest tasks, most late first (at most 3). */
  worstSlips: Array<{ taskId: string; title: string; slipMinutes: number }>;
  postponedTasks: number;
  postponements: number;
  reopened: number;
  overdueOpen: number;
  cycleMedianMinutes: number | null;
  cycleP85Minutes: number | null;
  approved: number;
  sentBack: number;
};

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export function oneOnOneTiming(summary: PersonalKpiPersonSummary): OneOnOneTiming {
  const done = summary.tasks.filter((task) => task.completedAt && task.completedInPeriod !== false);
  const committed = done.filter((task) => task.isOnTime !== null);
  const late = done.filter((task) => (task.slipMinutes ?? 0) > 0);
  return {
    completed: done.length,
    committed: committed.length,
    onTime: committed.filter((task) => task.isOnTime).length,
    onTimeRate: committed.length ? committed.filter((task) => task.isOnTime).length / committed.length : null,
    late: late.length,
    medianLateMinutes: median(late.map((task) => task.slipMinutes ?? 0)),
    worstSlips: [...late]
      .sort((a, b) => (b.slipMinutes ?? 0) - (a.slipMinutes ?? 0))
      .slice(0, 3)
      .map((task) => ({ taskId: task.taskId, title: task.templateName, slipMinutes: task.slipMinutes ?? 0 })),
    postponedTasks: summary.postponedCount,
    postponements: summary.postponedOccurrenceTotal,
    reopened: summary.flow.reopenedCount,
    overdueOpen: summary.flow.overdueOpenCount,
    cycleMedianMinutes: summary.flow.cycleTimeMedianMinutes,
    cycleP85Minutes: summary.flow.cycleTimeP85Minutes,
    approved: summary.approvedCount,
    sentBack: summary.rejectedOrFollowupCount,
  };
}

/** A duration in the largest whole unit that reads naturally: days, hours or minutes. */
export function durationText(t: Translate, minutes: number): string {
  if (minutes >= 1440) {
    const days = Math.round((minutes / 1440) * 10) / 10;
    return t(($) => $.meetingsPage.timing.days, { count: days });
  }
  if (minutes >= 60) {
    // One decimal under ten hours: 90 minutes reads 1.5 hours, not 2.
    const hours = minutes < 600 ? Math.round((minutes / 60) * 10) / 10 : Math.round(minutes / 60);
    return t(($) => $.meetingsPage.timing.hours, { count: hours });
  }
  return t(($) => $.meetingsPage.timing.minutes, { count: Math.max(1, Math.round(minutes)) });
}

/**
 * A duration measured in working minutes (cycle, development, deploy wait):
 * whole working days of `dayMinutes` each, else hours or minutes. With no
 * working schedule (`dayMinutes` 1440) it reads like `durationText`.
 */
export function workDurationText(t: Translate, minutes: number, dayMinutes: number): string {
  if (dayMinutes >= 1440) return durationText(t, minutes);
  if (minutes >= dayMinutes) {
    const days = Math.round((minutes / dayMinutes) * 10) / 10;
    return t(($) => $.meetingsPage.timing.workDays, { count: days });
  }
  return durationText(t, minutes);
}

export function percent(rate: number): number {
  return Math.round(rate * 100);
}

/** One line of app data for the competencies the data can speak to. */
export function timingEvidence(t: Translate, timing: OneOnOneTiming): Partial<Record<CompetencyEvidence, string>> {
  const evidence: Partial<Record<CompetencyEvidence, string>> = {};
  if (timing.committed > 0 && timing.onTimeRate !== null) {
    evidence.reliability = t(($) => $.meetingsPage.timing.evidenceReliability, {
      onTime: timing.onTime,
      total: timing.committed,
      percent: percent(timing.onTimeRate),
      reopened: timing.reopened,
    });
  }
  if (timing.committed > 0 || timing.postponements > 0) {
    evidence.estimation = t(($) => $.meetingsPage.timing.evidenceEstimation, {
      late: timing.late,
      total: timing.committed,
      lateBy: timing.medianLateMinutes !== null ? durationText(t, timing.medianLateMinutes) : "—",
      postponements: timing.postponements,
    });
  }
  if (timing.approved + timing.sentBack > 0) {
    evidence.quality = t(($) => $.meetingsPage.timing.evidenceQuality, {
      approved: timing.approved,
      sentBack: timing.sentBack,
    });
  }
  return evidence;
}

/** Label and value of each timing figure worth showing (empty ones are left out). */
export function timingRows(t: Translate, timing: OneOnOneTiming, dayMinutes = 1440): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  if (timing.committed > 0 && timing.onTimeRate !== null) {
    rows.push([
      t(($) => $.meetingsPage.timing.onTime),
      t(($) => $.meetingsPage.timing.onTimeValue, { onTime: timing.onTime, total: timing.committed, percent: percent(timing.onTimeRate) }),
    ]);
  }
  if (timing.late > 0 && timing.medianLateMinutes !== null) {
    rows.push([
      t(($) => $.meetingsPage.timing.late),
      t(($) => $.meetingsPage.timing.lateValue, { count: timing.late, lateBy: durationText(t, timing.medianLateMinutes) }),
    ]);
  }
  if (timing.postponements > 0) {
    rows.push([
      t(($) => $.meetingsPage.timing.postponed),
      t(($) => $.meetingsPage.timing.postponedValue, { count: timing.postponements, tasks: timing.postponedTasks }),
    ]);
  }
  if (timing.cycleMedianMinutes !== null) {
    rows.push([
      t(($) => $.meetingsPage.timing.cycle),
      t(($) => $.meetingsPage.timing.cycleValue, {
        median: workDurationText(t, timing.cycleMedianMinutes, dayMinutes),
        p85: timing.cycleP85Minutes !== null ? workDurationText(t, timing.cycleP85Minutes, dayMinutes) : "—",
      }),
    ]);
  }
  const count = (value: number) => t(($) => $.meetingsPage.scores.number, { value });
  if (timing.reopened > 0) rows.push([t(($) => $.meetingsPage.timing.reopened), count(timing.reopened)]);
  if (timing.overdueOpen > 0) rows.push([t(($) => $.meetingsPage.timing.overdueOpen), count(timing.overdueOpen)]);
  return rows;
}

/** "Title: N days late" for the latest deliveries; the title is bidi-isolated. */
export function slipLines(t: Translate, timing: OneOnOneTiming): string[] {
  return timing.worstSlips.map((slip) =>
    t(($) => $.meetingsPage.timing.worstLine, { title: `\u2068${slip.title}\u2069`, lateBy: durationText(t, slip.slipMinutes) }),
  );
}
