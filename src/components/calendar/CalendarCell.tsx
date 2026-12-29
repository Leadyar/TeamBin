import { useCallback, useState, type CSSProperties, type ReactNode } from "react";
import { openExternalUrl, type TaskInstance, type TaskTemplate } from "../../lib/tauri";
import type { CalendarEvent } from "../../lib/tauri/calendars";
import type { TaskJiraLink } from "../../lib/tauri/jira";
import { formatDayHeading, formatInWorkspaceTimezone, formatTimeInTimezone } from "../../lib/format";
import { analyzeCompletedDeadlinePerformance, analyzeTaskDeadline } from "../../lib/deadline";
import { getTaskPlanState } from "../../lib/taskDate";
import { useI18n, type AppLocale, type CalendarSystem } from "../../lib/i18n";
import {
  CheckIcon,
  CircleDotIcon,
  ClockIcon,
  FlagIcon,
  JiraIcon,
  BanIcon,
  ClipboardCheckIcon,
  RocketIcon,
  SkipForwardIcon,
  PlusIcon,
  VideoIcon,
  XIcon,
} from "../shared/Icons";
import { CalendarGroupPopover } from "./CalendarGroupPopover";

type GroupKind = "meetings" | "cancelled" | "input" | "output" | "deadlines";

export interface DayCellData {
  day: number;
  dateKey: string;
}

export interface CalendarCellProps {
  cell: DayCellData;
  todayKey: string;
  isNonWorkingDay: boolean;
  /** Name of the saved workspace holiday on this day, if any. */
  holidayName?: string;
  /** Input: tasks created on this day. */
  dayCreated: TaskInstance[];
  /** Output: tasks completed on this day. */
  dayDone: TaskInstance[];
  dayDeadlines: TaskInstance[];
  /** Live meetings; cancelled ones are in `dayCancelled`. */
  dayEvents: CalendarEvent[];
  dayCancelled: CalendarEvent[];
  templateMap: Map<string, TaskTemplate>;
  connectionColorMap: Map<string, string>;
  jiraLinks: TaskJiraLink[];
  workspaceTimezone: string;
  locale: AppLocale;
  calendarSystem: CalendarSystem;
  numFmt: Intl.NumberFormat;
  onSelectDate?: (dateKey: string) => void;
  onSelectTask: (task: TaskInstance) => void;
  onSelectCalendarEvent?: (event: CalendarEvent) => void;
}

export function CalendarCell({
  cell,
  todayKey,
  isNonWorkingDay,
  holidayName,
  dayCreated,
  dayDone,
  dayDeadlines,
  dayEvents,
  dayCancelled,
  templateMap,
  connectionColorMap,
  jiraLinks,
  workspaceTimezone,
  locale,
  calendarSystem,
  numFmt,
  onSelectDate,
  onSelectTask,
  onSelectCalendarEvent,
}: CalendarCellProps) {
  const { t } = useI18n();

  const isToday = cell.dateKey === todayKey;
  const [openGroup, setOpenGroup] = useState<{ kind: GroupKind; anchor: HTMLElement } | null>(
    null,
  );
  const closeGroup = useCallback(() => setOpenGroup(null), []);

  const firstMeetingAccent =
    dayEvents.length > 0 ? connectionColorMap.get(dayEvents[0].connectionId) ?? "#0d9488" : undefined;

  const groups: Array<{
    kind: GroupKind;
    label: string;
    tone: string;
    title: string;
    icon: ReactNode;
    style?: CSSProperties;
  }> = [];
  if (dayEvents.length > 0) {
    const label = t(($) => $.schedule.agendaMeetings, { count: dayEvents.length });
    groups.push({
      kind: "meetings",
      label,
      tone: "",
      title: label,
      icon: <VideoIcon size={11} />,
      style: { "--meeting-accent": firstMeetingAccent } as CSSProperties,
    });
  }
  if (dayCancelled.length > 0) {
    const label = t(($) => $.today.cancelledMeetings, { count: dayCancelled.length });
    groups.push({ kind: "cancelled", label, tone: "", title: label, icon: <XIcon size={11} /> });
  }
  if (dayCreated.length > 0) {
    const label = t(($) => $.schedule.agendaInput, { count: dayCreated.length });
    groups.push({
      kind: "input",
      label,
      tone: "",
      title: `${t(($) => $.schedule.inputHint)} · ${label}`,
      icon: <PlusIcon size={11} />,
    });
  }
  if (dayDone.length > 0) {
    const label = t(($) => $.schedule.agendaOutput, { count: dayDone.length });
    groups.push({
      kind: "output",
      label,
      tone: "",
      title: `${t(($) => $.schedule.outputHint)} · ${label}`,
      icon: <CheckIcon size={11} />,
    });
  }
  if (dayDeadlines.length > 0) {
    const label = t(($) => $.schedule.agendaDeadlines, { count: dayDeadlines.length });
    groups.push({ kind: "deadlines", label, tone: "", title: label, icon: <FlagIcon size={11} /> });
  }

  const pick = (action: () => void) => {
    setOpenGroup(null);
    action();
  };

  const renderGroupItems = (kind: GroupKind) => {
    if (kind === "meetings" || kind === "cancelled") return (kind === "meetings" ? dayEvents : dayCancelled).map((ev) => {
          const accent = connectionColorMap.get(ev.connectionId) ?? "#0d9488";
          const timeLabel = Boolean(ev.allDay)
            ? t(($) => $.common.allDay)
            : formatTimeInTimezone(ev.startsAt, workspaceTimezone, locale);

          return (
            <button
              key={ev.id}
              type="button"
              className={`calendar-task-pill calendar-meeting-pill control-${ev.controlStatus}`}
              style={
                {
                  "--meeting-accent": accent,
                  borderInlineStartColor: accent,
                } as CSSProperties
              }
              title={`${ev.title} · ${timeLabel} · ${formatInWorkspaceTimezone(ev.startsAt, workspaceTimezone, locale, calendarSystem)}`}
              onClick={() => pick(() => onSelectCalendarEvent?.(ev))}
            >
              <span className="calendar-meeting-leading">
                <span className="calendar-meeting-icon" aria-hidden="true">
                  {ev.meetingUrl ? <VideoIcon size={11} /> : <ClockIcon size={11} />}
                </span>
                <span className="calendar-meeting-time" dir={ev.allDay ? undefined : "ltr"}>{timeLabel}</span>
              </span>
              <bdi className="calendar-pill-title calendar-meeting-title" dir="auto">
                {ev.title}
              </bdi>
            </button>
          );
        });
    if (kind === "input" || kind === "output") return (kind === "input" ? dayCreated : dayDone).map((task) => {
          const postponed = Boolean(task.dueAt && task.dueAt !== task.originalDueAt);
          const deadlineInfo = analyzeTaskDeadline(task, workspaceTimezone, todayKey);
          const title = templateMap.get(task.templateId)?.name ?? t(($) => $.taskRow.fallbackTask);
          const planState = getTaskPlanState(task, workspaceTimezone, todayKey);
          const isDone = task.executionStatus === "completed";
          const perf = isDone ? analyzeCompletedDeadlinePerformance(task, workspaceTimezone) : null;
          const linkedJira = jiraLinks.find((l) => l.taskInstanceId === task.id);

          return (
            <button
              key={task.id}
              type="button"
              className={`calendar-task-pill calendar-task-card status-${task.executionStatus} ${
                deadlineInfo && deadlineInfo.urgency !== "settled"
                  ? `deadline-${deadlineInfo.urgency}`
                  : ""
              } ${perf ? `completed-perf-${perf.status}` : ""} calendar-plan-${planState}`}
              title={
                task.dueAt
                  ? `${title} · ${t(($) => $.common.plannedDate)}: ${formatInWorkspaceTimezone(task.dueAt, workspaceTimezone, locale, calendarSystem)}`
                  : `${title} · ${t(($) => $.drawer.createdAt)}: ${formatInWorkspaceTimezone(task.createdAt, workspaceTimezone, locale, calendarSystem)}`
              }
              onClick={() => pick(() => onSelectTask(task))}
            >
              <div className="calendar-task-main">
                <span className={`calendar-task-indicator is-${task.executionStatus}`} aria-hidden="true">
                  {isDone ? (
                    <CheckIcon size={10} />
                  ) : task.executionStatus === "in_progress" ? (
                    <span className="calendar-task-active-dot" />
                  ) : task.executionStatus === "ready_for_qa" ? (
                    <ClipboardCheckIcon size={10} />
                  ) : task.executionStatus === "ready_for_deploy" ? (
                    <RocketIcon size={10} />
                  ) : task.executionStatus === "blocked" ? (
                    <BanIcon size={10} />
                  ) : task.executionStatus === "cancelled" ? (
                    <XIcon size={10} />
                  ) : (
                    <CircleDotIcon size={10} />
                  )}
                </span>
                <bdi className="calendar-pill-title" dir="auto">
                  {title}
                </bdi>
              </div>
              <div className="calendar-task-tags">
                {perf && (
                  <small
                    className={`calendar-perf-tag perf-${perf.status}`}
                    title={
                      perf.status === "early"
                        ? t(($) => $.deadline.earlyCompleted, { days: perf.diffDays })
                        : perf.status === "on_time"
                          ? t(($) => $.deadline.onTimeCompleted)
                          : t(($) => $.deadline.lateCompleted, { days: perf.diffDays })
                    }
                  >
                    {perf.status === "late" ? <FlagIcon size={10} /> : <CheckIcon size={10} />}
                  </small>
                )}
                {!perf && deadlineInfo && deadlineInfo.urgency !== "settled" && (
                  <small className="calendar-pill-flag" title={t(($) => $.common.hardDeadline)}>
                    <FlagIcon size={10} />
                  </small>
                )}
                {postponed && !isDone && (
                  <small
                    className="calendar-postponed-flag"
                    title={t(($) => $.drawer.postponeHeading)}
                    aria-label={t(($) => $.drawer.postponeHeading)}
                  >
                    <SkipForwardIcon size={10} className="rtl-flip" />
                  </small>
                )}
                {linkedJira && (
                  <span
                    className="calendar-jira-chip"
                    title={t(($) => $.taskRow.jiraOpenBrowser, { key: linkedJira.issueKey })}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (linkedJira.issueUrl) {
                        void openExternalUrl(linkedJira.issueUrl);
                      }
                    }}
                  >
                    <JiraIcon size={9} />
                  </span>
                )}
              </div>
            </button>
          );
        });
    return dayDeadlines.map((task) => {
          const deadlineInfo = analyzeTaskDeadline(task, workspaceTimezone, todayKey);
          const title = templateMap.get(task.templateId)?.name ?? t(($) => $.taskRow.fallbackTask);
          return (
            <button
              key={`dl-${task.id}`}
              type="button"
              className={`calendar-task-pill calendar-deadline-pill deadline-${deadlineInfo?.urgency ?? "scheduled"}`}
              title={`${t(($) => $.common.hardDeadline)}: ${title}`}
              onClick={() => pick(() => onSelectTask(task))}
            >
              <div className="calendar-task-main">
                <FlagIcon size={10} />
                <bdi className="calendar-pill-title" dir="auto">
                  {title}
                </bdi>
              </div>
            </button>
          );
        });
  };

  const openGroupMeta = openGroup ? groups.find((group) => group.kind === openGroup.kind) : undefined;

  return (
    <div
      className={`calendar-cell ${isToday ? "calendar-cell-today" : ""} ${
        isNonWorkingDay ? "calendar-cell-non-working" : ""
      } ${holidayName ? "calendar-cell-holiday" : ""}`}
    >
      <div className="calendar-cell-head">
        {onSelectDate ? (
          <button
            type="button"
            className="calendar-day-btn"
            onClick={() => onSelectDate(cell.dateKey)}
            title={t(($) => $.schedule.openDay)}
          >
            {numFmt.format(cell.day)}
          </button>
        ) : (
          <span className="calendar-day-number">{numFmt.format(cell.day)}</span>
        )}
        {holidayName && (
          <bdi className="calendar-holiday-label" dir="auto" title={holidayName}>
            {holidayName}
          </bdi>
        )}
      </div>

      {groups.length > 0 && (
        <div className="calendar-day-groups">
          {groups.map((group) => {
            const isOpen = openGroup?.kind === group.kind;
            return (
              <button
                key={group.kind}
                type="button"
                className={`calendar-group-chip is-${group.kind} ${group.tone} ${
                  isOpen ? "is-open" : ""
                }`}
                style={group.style}
                title={group.title}
                aria-haspopup="dialog"
                aria-expanded={isOpen}
                onClick={(event) => {
                  const anchor = event.currentTarget;
                  setOpenGroup((current) =>
                    current?.kind === group.kind ? null : { kind: group.kind, anchor },
                  );
                }}
              >
                <span className="calendar-group-icon" aria-hidden="true">
                  {group.icon}
                </span>
                <span className="calendar-group-label">{group.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {openGroup && openGroupMeta && (
        <CalendarGroupPopover
          anchor={openGroup.anchor}
          kind={openGroup.kind}
          title={openGroupMeta.label}
          dateLabel={formatDayHeading(cell.dateKey, locale, calendarSystem)}
          onClose={closeGroup}
        >
          {renderGroupItems(openGroup.kind)}
        </CalendarGroupPopover>
      )}
    </div>
  );
}
