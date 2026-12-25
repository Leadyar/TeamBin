import {
  analyzeCompletedDeadlinePerformance,
  analyzeTaskDeadline,
  type TaskDeadlineInfo,
} from "../../lib/deadline";
import { formatDayHeading } from "../../lib/format";
import { intlLocale, useI18n } from "../../lib/i18n";
import type { TaskInstance } from "../../lib/tauri";
import { CheckIcon, FlagIcon } from "./Icons";

type DeadlineChipProps = {
  task: Pick<TaskInstance, "deadlineAt" | "completedAt" | "createdAt" | "executionStatus">;
  workspaceTimezone: string;
  todayKey: string;
  compact?: boolean;
};

export function formatDeadlineLabel(
  info: TaskDeadlineInfo,
  locale: "en" | "fa",
  calendarSystem: "gregorian" | "jalali",
  t: ReturnType<typeof useI18n>["t"],
  compact = false,
): string {
  const numFmt = new Intl.NumberFormat(intlLocale(locale), { useGrouping: false });
  if (info.urgency === "overdue") {
    const overdueDays = Math.abs(info.diffDays);
    return compact || overdueDays === 0
      ? t(($) => $.deadline.overdueShort)
      : t(($) => $.deadline.overdueDays).replace("{days}", numFmt.format(overdueDays));
  }
  if (info.urgency === "today") return t(($) => $.deadline.dueToday);
  if (info.urgency === "tomorrow") return t(($) => $.deadline.dueTomorrow);
  if (info.urgency === "soon") {
    return t(($) => $.deadline.dueInDays).replace("{days}", numFmt.format(info.diffDays));
  }
  const dateLabel = formatDayHeading(info.deadlineKey, locale, calendarSystem);
  return compact ? dateLabel : `${t(($) => $.deadline.label)}: ${dateLabel}`;
}

export function DeadlineChip({
  task,
  workspaceTimezone,
  todayKey,
  compact = false,
}: DeadlineChipProps) {
  const { locale, calendarSystem, t } = useI18n();
  const numFmt = new Intl.NumberFormat(intlLocale(locale), { useGrouping: false });

  if (task.executionStatus === "completed") {
    const perf = analyzeCompletedDeadlinePerformance(task, workspaceTimezone);
    if (!perf) return null;
    let perfLabel = "";
    if (perf.status === "early") {
      perfLabel = compact ? `${numFmt.format(perf.diffDays)}d early` : t(($) => $.deadline.earlyCompleted, { days: perf.diffDays });
    } else if (perf.status === "on_time") {
      perfLabel = t(($) => $.deadline.onTimeCompleted);
    } else {
      perfLabel = compact ? `+${numFmt.format(perf.diffDays)}d late` : t(($) => $.deadline.lateCompleted, { days: perf.diffDays });
    }
    return (
      <span
        className={`deadline-chip completed-perf-${perf.status} ${compact ? "is-compact" : ""}`}
        title={`${t(($) => $.common.hardDeadline)}: ${formatDayHeading(perf.deadlineKey, locale, calendarSystem)} · ${t(($) => $.deadline.completedAtTitle)}: ${formatDayHeading(perf.completedKey, locale, calendarSystem)}`}
      >
        {perf.status === "late" ? <FlagIcon size={compact ? 10 : 11} /> : <CheckIcon size={compact ? 10 : 11} />}
        <span>{perfLabel}</span>
      </span>
    );
  }

  const info = analyzeTaskDeadline(task, workspaceTimezone, todayKey);
  if (!info) return null;

  const label = formatDeadlineLabel(info, locale, calendarSystem, t, compact);
  const fullDate = formatDayHeading(info.deadlineKey, locale, calendarSystem);

  return (
    <span
      className={`deadline-chip urgency-${info.urgency} ${compact ? "is-compact" : ""}`}
      title={`${t(($) => $.common.hardDeadline)}: ${fullDate}`}
    >
      <FlagIcon size={compact ? 10 : 11} />
      <span>{label}</span>
    </span>
  );
}

