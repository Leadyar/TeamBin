import type {
  PersonalFlowMetrics,
  PersonalKpiLabelSummary,
  PersonalKpiPersonSummary,
  PersonalKpiTaskDetail,
  WorkStage,
} from "./tauri";
import { formatList, type Translate } from "./i18n";
import { durationText, percent, workDurationText } from "./oneOnOneTiming";

/**
 * Figures for one person's section of the work performance report. Every
 * duration here is a median or a share of time, never a sum of task spans:
 * tasks overlap and waits are not work, so sums overstate effort.
 */

export type HeadlineTone = "good" | "warn" | "bad" | "neutral";

export type HeadlineTile = {
  key: "delivery" | "onTime" | "speed" | "load" | "quality";
  label: string;
  value: string;
  details: string[];
  tone: HeadlineTone;
};

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

type StageMedian = { stage: WorkStage; minutes: number; overLimit: number };

/** The measured stages between start and done, with the tasks over their limit. */
function workStageMedians(flow: PersonalFlowMetrics | undefined): StageMedian[] {
  if (!flow) return [];
  if (flow.stages?.length) {
    return flow.stages.flatMap(({ stage, medianMinutes, sampleSize, withinLimitCount }) =>
      stage === "waiting" || medianMinutes === null
        ? []
        : [{ stage, minutes: medianMinutes, overLimit: sampleSize - withinLimitCount }],
    );
  }
  // Older saved reports know two stages.
  const { devTimeMedianMinutes, deployWaitMedianMinutes, deployWaitOverLimitCount } = flow;
  const stages: StageMedian[] = [];
  if (devTimeMedianMinutes != null) stages.push({ stage: "development", minutes: devTimeMedianMinutes, overLimit: 0 });
  if (deployWaitMedianMinutes != null) {
    stages.push({ stage: "release", minutes: deployWaitMedianMinutes, overLimit: deployWaitOverLimitCount ?? 0 });
  }
  return stages;
}

/** The measured stages of one task, in the order of the work. */
export function taskStageTimes(task: PersonalKpiTaskDetail): Array<{ stage: WorkStage; minutes: number }> {
  const stages: Array<[WorkStage, number | null | undefined]> = [
    ["waiting", task.waitingTimeMinutes],
    ["development", task.devTimeMinutes],
    ["testing", task.qaTimeMinutes],
    ["release", task.deployTimeMinutes],
  ];
  return stages.flatMap(([stage, minutes]) => (minutes == null ? [] : [{ stage, minutes }]));
}

/** Median lateness (calendar minutes) of completed tasks that were late. */
export function medianLateMinutes(tasks: PersonalKpiTaskDetail[]): number | null {
  return median(
    tasks
      .filter((task) => task.completedAt && task.completedInPeriod !== false && (task.slipMinutes ?? 0) > 0)
      .map((task) => task.slipMinutes ?? 0),
  );
}

/** Share of available working time with work in development, 0-1, or null. */
export function busyShare(row: PersonalKpiPersonSummary): number | null {
  const busy = row.flow?.busyMinutes;
  const available = row.flow?.availableMinutes;
  if (busy == null || !available) return null;
  return Math.min(1, busy / available);
}

/** Approvals on the first review among reviewed tasks, 0-1, or null. */
export function firstPassShare(row: PersonalKpiPersonSummary): number | null {
  const total = row.approvedCount + row.rejectedOrFollowupCount;
  return total > 0 ? row.approvedCount / total : null;
}

/**
 * The five headline tiles of a person's section, in reading order:
 * delivery, on time, speed, load and quality.
 */
export function personHeadline(t: Translate, row: PersonalKpiPersonSummary, dayMinutes: number): HeadlineTile[] {
  const h = ($: Parameters<Parameters<Translate>[0]>[0]) => $.analytics.personalReport.headline;
  const n = (value: number) => t(($) => h($).number, { value });
  const work = (minutes: number) => workDurationText(t, minutes, dayMinutes);
  const flow = row.flow;

  const committed = row.onTimeSample ?? row.completedCount;
  const onTimeRate = committed > 0 ? row.onTimeCount / committed : null;
  const lateBy = medianLateMinutes(row.tasks);
  const share = busyShare(row);
  const firstPass = firstPassShare(row);

  const delivery: HeadlineTile = {
    key: "delivery",
    label: t(($) => h($).delivery),
    value: t(($) => h($).deliveryValue, { completed: row.completedCount, assigned: row.assignedCount }),
    details: [
      t(($) => h($).completionRate, { percent: percent(row.completionRate) }),
      t(($) => h($).points, { points: row.weightedDeliveryPoints }),
      ...(flow && flow.carriedOverCount > 0 ? [t(($) => h($).carriedOver, { count: flow.carriedOverCount })] : []),
    ],
    tone: "neutral",
  };

  const onTime: HeadlineTile = {
    key: "onTime",
    label: t(($) => h($).onTime),
    value: onTimeRate === null ? "—" : t(($) => h($).percent, { value: percent(onTimeRate) }),
    details:
      onTimeRate === null
        ? [t(($) => h($).noCommitment)]
        : [
            t(($) => h($).onTimeOf, { onTime: row.onTimeCount, total: committed }),
            ...(lateBy !== null ? [t(($) => h($).lateBy, { duration: durationText(t, lateBy) })] : []),
            ...(row.postponedCount > 0 ? [t(($) => h($).postponed, { count: row.postponedCount })] : []),
          ],
    tone: onTimeRate === null ? "neutral" : onTimeRate >= 0.8 ? "good" : onTimeRate >= 0.5 ? "warn" : "bad",
  };

  const cycle = flow?.cycleTimeMedianMinutes ?? null;
  const stages = workStageMedians(flow);
  const speed: HeadlineTile = {
    key: "speed",
    label: t(($) => h($).speed),
    value: cycle === null ? "—" : work(cycle),
    details: [
      ...(flow?.cycleTimeP85Minutes != null ? [t(($) => h($).slowOnes, { duration: work(flow.cycleTimeP85Minutes) })] : []),
      ...stages.map(({ stage, minutes, overLimit }) => {
        const values = { stage: t(($) => $.analytics.stages[stage]), duration: work(minutes) };
        return overLimit > 0
          ? t(($) => h($).stageOverLimit, { ...values, count: overLimit })
          : t(($) => h($).stage, values);
      }),
    ],
    tone: stages.some(({ overLimit }) => overLimit > 0) ? "warn" : "neutral",
  };
  if (speed.details.length === 0) speed.details.push(t(($) => h($).noFinished));

  const available = flow?.availableMinutes ?? null;
  const load: HeadlineTile = {
    key: "load",
    label: t(($) => h($).load),
    value: share === null ? "—" : t(($) => h($).percent, { value: percent(share) }),
    details: [
      ...(share !== null && available
        ? [
            t(($) => h($).busyOf, {
              busy: work(flow?.busyMinutes ?? 0),
              available: work(available),
            }),
          ]
        : [t(($) => h($).noStarted)]),
      t(($) => h($).inProgressNow, { count: flow?.wipCount ?? row.inProgressCount }),
      ...(flow && flow.overdueOpenCount > 0 ? [t(($) => h($).overdue, { count: flow.overdueOpenCount })] : []),
      ...(flow && flow.stalledCount > 0 ? [t(($) => h($).stalled, { count: flow.stalledCount })] : []),
    ],
    tone: flow && (flow.stalledCount > 0 || flow.overdueOpenCount > 0) ? "warn" : "neutral",
  };

  const quality: HeadlineTile = {
    key: "quality",
    label: t(($) => h($).quality),
    value: row.averageQualityScore === null ? "—" : t(($) => h($).rating, { value: n(Math.round(row.averageQualityScore * 10) / 10) }),
    details: [
      row.ratedReviewCount > 0 ? t(($) => h($).ratedReviews, { count: row.ratedReviewCount }) : t(($) => h($).noRatings),
      ...(firstPass !== null ? [t(($) => h($).firstPass, { percent: percent(firstPass) })] : []),
      ...(flow && flow.reopenedCount > 0 ? [t(($) => h($).reopened, { count: flow.reopenedCount })] : []),
      t(($) => h($).evidence, { count: row.evidenceCount }),
    ],
    tone:
      row.averageQualityScore === null
        ? "neutral"
        : row.averageQualityScore >= 4
          ? "good"
          : row.averageQualityScore >= 3
            ? "warn"
            : "bad",
  };

  return [delivery, onTime, speed, load, quality];
}

/** A short written summary of the period built from the same figures as the tiles. */
export function personNarrative(
  t: Translate,
  locale: string,
  name: string,
  row: PersonalKpiPersonSummary,
  dayMinutes: number,
): string {
  const work = (minutes: number) => workDurationText(t, minutes, dayMinutes);
  const committed = row.onTimeSample ?? row.completedCount;
  const parts: string[] = [
    t(($) => $.analytics.narrative.delivered, {
      name,
      completed: row.completedCount,
      assigned: row.assignedCount,
    }),
  ];
  if (committed > 0) {
    parts.push(
      t(($) => $.analytics.narrative.onTime, {
        onTime: row.onTimeCount,
        total: committed,
        percent: percent(row.onTimeCount / committed),
      }),
    );
  }
  const cycle = row.flow?.cycleTimeMedianMinutes;
  if (cycle != null) {
    const wait = row.flow?.deployWaitMedianMinutes;
    parts.push(
      wait != null
        ? t(($) => $.analytics.narrative.speedWithWait, { cycle: work(cycle), wait: work(wait) })
        : t(($) => $.analytics.narrative.speed, { cycle: work(cycle) }),
    );
  }
  const share = busyShare(row);
  if (share !== null) parts.push(t(($) => $.analytics.narrative.load, { percent: percent(share) }));

  const offDetails: string[] = [];
  if ((row.offDayTaskCount ?? 0) > 0) {
    offDetails.push(t(($) => $.analytics.narrative.offDayTasks, { count: row.offDayTaskCount ?? 0 }));
  }
  if ((row.offHoursTaskCount ?? 0) > 0) {
    offDetails.push(t(($) => $.analytics.narrative.offHoursTasks, { count: row.offHoursTaskCount ?? 0 }));
  }
  if (offDetails.length > 0) {
    parts.push(t(($) => $.analytics.narrative.offSummary, { details: formatList(locale, offDetails, "conjunction") }));
  }
  if (row.reviewCount > 0) {
    parts.push(
      row.averageQualityScore !== null
        ? t(($) => $.analytics.narrative.reviewsWithScore, {
            count: row.reviewCount,
            score: t(($) => $.analytics.personalReport.headline.number, { value: Math.round(row.averageQualityScore * 10) / 10 }),
          })
        : t(($) => $.analytics.narrative.reviews, { count: row.reviewCount }),
    );
  }
  const blockers = row.blockers?.length ?? 0;
  if (blockers > 0) parts.push(t(($) => $.analytics.narrative.blockers, { count: blockers }));
  if (row.unresolvedProblemCount > 0) {
    parts.push(t(($) => $.analytics.narrative.unresolvedProblems, { count: row.unresolvedProblemCount }));
  }
  if (row.unlinkedJiraTaskCount > 0) {
    parts.push(t(($) => $.analytics.narrative.unlinkedJira, { count: row.unlinkedJiraTaskCount }));
  }
  return parts.join(" ");
}

export type DayActivity = {
  /** Tasks in development on the day. */
  inDevelopment: number;
  /** Tasks in testing on the day. */
  inTesting: number;
  /** Tasks waiting for release on the day. */
  waitingRelease: number;
  /** Tasks completed on the day. */
  completed: number;
};

type StageSpan = { stage: WorkStage; startAt: string; endAt: string };

/** The stages between a task's dates, for reports saved without stage spans. */
function spansFromDates(task: PersonalKpiTaskDetail, asOf: string): StageSpan[] {
  const end = task.completedAt ?? asOf;
  const spans: StageSpan[] = [];
  if (task.startAt) spans.push({ stage: "development", startAt: task.startAt, endAt: task.readyForDeployAt ?? end });
  if (task.readyForDeployAt) spans.push({ stage: "release", startAt: task.readyForDeployAt, endAt: end });
  return spans;
}

/**
 * Per-day activity by workspace date key (YYYY-MM-DD). A task counts on every
 * day it was in a stage, so the chart shows how much work was in flight, not
 * hours worked.
 */
export function dayActivity(
  tasks: PersonalKpiTaskDetail[],
  dateKey: (iso: string) => string,
  asOf: string,
): (key: string) => DayActivity {
  const days = tasks.map((task) => ({
    done: task.completedAt ? dateKey(task.completedAt) : null,
    spans: (task.stageSpans?.length ? task.stageSpans : spansFromDates(task, asOf)).map((span) => ({
      stage: span.stage,
      start: dateKey(span.startAt),
      end: dateKey(span.endAt),
    })),
  }));
  return (key) => {
    // The day a stage ends belongs to the next stage; a stage that started and
    // ended on one day counts on that day.
    const count = (stage: WorkStage) =>
      days.filter(({ spans }) =>
        spans.some(
          (span) =>
            span.stage === stage && (span.start === span.end ? key === span.start : span.start <= key && key < span.end),
        ),
      ).length;
    return {
      inDevelopment: count("development"),
      inTesting: count("testing"),
      waitingRelease: count("release"),
      completed: days.filter(({ done }) => done === key).length,
    };
  };
}

export type LabelRow = {
  label: string;
  taskCount: number;
  completedCount: number;
  onTimeCount: number;
  points: number;
  /** Mean working minutes per completed task that measured the stage. */
  devPerTask: number | null;
  qaPerTask: number | null;
  deployPerTask: number | null;
};

/** Label breakdown with per-task means instead of summed spans. */
export function labelRows(labels: PersonalKpiLabelSummary[]): LabelRow[] {
  return labels.map((item) => {
    // Older saved reports have no count per stage; they averaged over all
    // completed tasks.
    const mean = (minutes = 0, measured = 0) => {
      const sample = measured || item.completedCount;
      return sample > 0 && (measured > 0 || minutes > 0) ? minutes / sample : null;
    };
    return {
      label: item.label,
      taskCount: item.taskCount,
      completedCount: item.completedCount,
      onTimeCount: item.onTimeCount,
      points: item.weightedDeliveryPoints,
      devPerTask: mean(item.devTimeMinutes, item.devTaskCount),
      qaPerTask: mean(item.qaTimeMinutes, item.qaTaskCount),
      deployPerTask: mean(item.deployTimeMinutes, item.deployTaskCount),
    };
  });
}
