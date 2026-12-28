import { useMemo, useState } from "react";
import type { Person, TaskInstance, TaskTemplate } from "../../lib/tauri";
import {
  addDaysToDateKey,
  dateKeyInTimezone,
  formatDayHeading,
  startOfWeekDateKey,
  startOfMonthDateKey,
} from "../../lib/format";
import { gregorianToJalali } from "../../lib/jalali";
import { taskPlannedDateKey } from "../../lib/taskDate";
import { intlLocale, useI18n } from "../../lib/i18n";
import {
  OperationalFlowMetrics,
  type FlowReportTab,
} from "./OperationalFlowMetrics";
import { OperationalFlowRhythm } from "./OperationalFlowRhythm";
import { OperationalFlowTable } from "./OperationalFlowTable";

type OperationalFlowReportProps = {
  tasks: TaskInstance[];
  taskTemplates: TaskTemplate[];
  people: Person[];
  workspaceTimezone: string;
  todayKey: string;
  onSetExecutionStatus: (
    task: TaskInstance,
    status: TaskInstance["executionStatus"],
  ) => Promise<void>;
  onPostpone?: (task: TaskInstance, newDueAtIso: string, reason: string) => Promise<void>;
  onInspectTask?: (task: TaskInstance) => void;
  className?: string;
};

export function OperationalFlowReport({
  tasks,
  taskTemplates,
  people,
  workspaceTimezone,
  todayKey,
  onSetExecutionStatus,
  onPostpone: _onPostpone,
  onInspectTask,
  className = "",
}: OperationalFlowReportProps) {
  const { locale, calendarSystem, t } = useI18n();
  const [activeTab, setActiveTab] = useState<FlowReportTab>("active");

  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );

  const templateMap = useMemo(() => {
    const map = new Map<string, TaskTemplate>();
    taskTemplates.forEach((tpl) => map.set(tpl.id, tpl));
    return map;
  }, [taskTemplates]);

  const peopleMap = useMemo(() => {
    const map = new Map<string, Person>();
    people.forEach((p) => map.set(p.id, p));
    return map;
  }, [people]);

  // Boundaries for current week and current month
  const weekStartKey = useMemo(
    () => startOfWeekDateKey(todayKey, calendarSystem),
    [todayKey, calendarSystem],
  );
  const weekEndKey = useMemo(() => addDaysToDateKey(weekStartKey, 6), [weekStartKey]);
  const monthStartKey = useMemo(
    () => startOfMonthDateKey(todayKey, calendarSystem),
    [todayKey, calendarSystem],
  );

  // Compute operational lifecycle metrics
  const {
    inboundWeekTasks,
    inboundMonthTasks,
    activeTasks,
    postponedTasks,
    completedWeekTasks,
    cancelledTasks,
    avgCompletionDays,
    cancellationRate,
    weeklyRhythmDays,
  } = useMemo(() => {
    const inboundWeek: TaskInstance[] = [];
    const inboundMonth: TaskInstance[] = [];
    const active: TaskInstance[] = [];
    const postponed: TaskInstance[] = [];
    const completedWeek: TaskInstance[] = [];
    const cancelled: TaskInstance[] = [];

    const completionDays: number[] = [];

    // Each task's day keys, worked out once: the weekly rhythm below needs
    // them again for every day of the week.
    const taskKeys = tasks.map((task) => ({
      task,
      createdKey: dateKeyInTimezone(task.createdAt, workspaceTimezone),
      dueKey: taskPlannedDateKey(task, workspaceTimezone),
      origKey: dateKeyInTimezone(task.originalDueAt, workspaceTimezone),
    }));

    for (const { task, createdKey, dueKey, origKey } of taskKeys) {

      if (createdKey >= weekStartKey && createdKey <= weekEndKey) {
        inboundWeek.push(task);
      }
      if (createdKey >= monthStartKey && createdKey <= todayKey) {
        inboundMonth.push(task);
      }

      if (task.executionStatus === "cancelled") {
        cancelled.push(task);
      } else if (task.executionStatus === "completed") {
        const completedKey = task.completedAt
          ? dateKeyInTimezone(task.completedAt, workspaceTimezone)
          : dueKey;
        if (completedKey >= weekStartKey && completedKey <= weekEndKey) {
          completedWeek.push(task);
          if (task.completedAt) {
            // From creation, or from the start of work that began before the
            // task was added.
            const starts = [task.createdAt, task.startAt].flatMap((at) => (at ? [Date.parse(at)] : []));
            const elapsed = Date.parse(task.completedAt) - Math.min(...starts);
            if (elapsed >= 0) completionDays.push(elapsed / 86_400_000);
          }
        }
      } else {
        // Pending or In Progress
        active.push(task);
        if (dueKey > origKey || task.dueAt !== task.originalDueAt) {
          postponed.push(task);
        }
      }
    }

    const avgDays =
      completionDays.length > 0
        ? Math.round((completionDays.reduce((sum, days) => sum + days, 0) / completionDays.length) * 10) / 10
        : 0;

    const totalTracked = active.length + completedWeek.length + cancelled.length;
    const cancelRate = totalTracked > 0 ? Math.round((cancelled.length / totalTracked) * 100) : 0;

    // 7-day Weekly Rhythm breakdown
    const weekdayFmt = new Intl.DateTimeFormat(intlLocale(locale), {
      weekday: "short",
      timeZone: "UTC",
    });

    const rhythmDays = Array.from({ length: 7 }, (_, i) => {
      const dateKey = addDaysToDateKey(weekStartKey, i);
      const [gy, gm, gd] = dateKey.split("-").map(Number);
      const dt = new Date(Date.UTC(gy || 1970, (gm || 1) - 1, gd || 1, 12, 0, 0));
      const dayNum =
        calendarSystem === "jalali"
          ? gregorianToJalali(gy || 1970, gm || 1, gd || 1).jd
          : gd || 1;

      let inboundCount = 0;
      let completedCount = 0;
      let postponedCount = 0;
      let cancelledCount = 0;

      for (const { task: t, createdKey: cKey, dueKey: dKey, origKey: oKey } of taskKeys) {

        if (cKey === dateKey) inboundCount++;
        if (t.executionStatus === "completed" && dKey === dateKey) completedCount++;
        if (t.executionStatus === "cancelled" && dKey === dateKey) cancelledCount++;
        if (
          t.executionStatus !== "cancelled" &&
          (dKey > oKey || t.dueAt !== t.originalDueAt) &&
          dKey === dateKey
        ) {
          postponedCount++;
        }
      }

      const totalDayVolume = inboundCount + completedCount + postponedCount + cancelledCount;

      return {
        dateKey,
        dayNumberLabel: numFmt.format(dayNum),
        weekdayLabel: weekdayFmt.format(dt),
        isToday: dateKey === todayKey,
        inboundCount,
        completedCount,
        postponedCount,
        cancelledCount,
        totalDayVolume,
      };
    });

    return {
      inboundWeekTasks: inboundWeek,
      inboundMonthTasks: inboundMonth,
      activeTasks: active,
      postponedTasks: postponed,
      completedWeekTasks: completedWeek,
      cancelledTasks: cancelled,
      avgCompletionDays: avgDays,
      cancellationRate: cancelRate,
      weeklyRhythmDays: rhythmDays,
    };
  }, [
    tasks,
    workspaceTimezone,
    weekStartKey,
    weekEndKey,
    monthStartKey,
    todayKey,
    calendarSystem,
    locale,
    numFmt,
  ]);

  return (
    <div className={`operational-flow-card ${className}`}>
      {/* Header */}
      <div className="flow-card-header">
        <div className="flow-header-text">
          <h3 className="flow-title">{t(($) => $.analytics.operationalFlowTitle)}</h3>
          <p className="flow-subtitle">
            {formatDayHeading(weekStartKey, locale, calendarSystem)} —{" "}
            {formatDayHeading(weekEndKey, locale, calendarSystem)}
          </p>
        </div>
      </div>

      {/* 5 Core Metric Cards */}
      <OperationalFlowMetrics
        inboundWeekCount={inboundWeekTasks.length}
        inboundMonthCount={inboundMonthTasks.length}
        activeCount={activeTasks.length}
        inProgressCount={activeTasks.filter((t) => t.executionStatus === "in_progress").length}
        readyForQaCount={activeTasks.filter((t) => t.executionStatus === "ready_for_qa").length}
        readyForDeployCount={
          activeTasks.filter((t) => t.executionStatus === "ready_for_deploy").length
        }
        blockedCount={activeTasks.filter((t) => t.executionStatus === "blocked").length}
        postponedCount={postponedTasks.length}
        postponedPercent={
          activeTasks.length > 0
            ? Math.round((postponedTasks.length / activeTasks.length) * 100)
            : 0
        }
        completedWeekCount={completedWeekTasks.length}
        avgCompletionDays={avgCompletionDays}
        cancelledCount={cancelledTasks.length}
        cancellationRate={cancellationRate}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        numFmt={numFmt}
      />

      {/* Simple, Understandable Weekly Rhythm Flow Chart */}
      <OperationalFlowRhythm weeklyRhythmDays={weeklyRhythmDays} />

      {/* Interactive Tabs for the 4 Dedicated Lists */}
      <OperationalFlowTable
        activeTab={activeTab}
        onTabChange={setActiveTab}
        activeTasks={activeTasks}
        postponedTasks={postponedTasks}
        cancelledTasks={cancelledTasks}
        inboundMonthTasks={inboundMonthTasks}
        templateMap={templateMap}
        peopleMap={peopleMap}
        workspaceTimezone={workspaceTimezone}
        numFmt={numFmt}
        onInspectTask={onInspectTask}
        onSetExecutionStatus={onSetExecutionStatus}
      />
    </div>
  );
}
