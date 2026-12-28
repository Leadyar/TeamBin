import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { openExternalUrl, type TaskInstance, type TaskTemplate } from "../../lib/tauri";
import type { CalendarEvent } from "../../lib/tauri/calendars";
import type { TaskJiraLink } from "../../lib/tauri/jira";
import {
  formatDayHeading,
  formatInWorkspaceTimezone,
  formatTimeInTimezone,
} from "../../lib/format";
import { analyzeCompletedDeadlinePerformance, analyzeTaskDeadline } from "../../lib/deadline";
import { getTaskPlanState } from "../../lib/taskDate";
import { useI18n, type AppLocale, type CalendarSystem } from "../../lib/i18n";
import type { WorkingHoursConfig } from "../../lib/workingHours";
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
  VideoIcon,
  XIcon,
} from "../shared/Icons";
import type { DayCellData } from "./CalendarCell";

export interface CalendarMobileViewProps {
  visibleGridCells: Array<DayCellData | null>;
  cells: DayCellData[];
  visibleShortWeekdayLabels: string[];
  calendarGridStyle: CSSProperties;
  todayKey: string;
  workingHoursConfig: WorkingHoursConfig;
  /** Input: tasks created on each day. */
  createdByDate: Map<string, TaskInstance[]>;
  /** Output: tasks completed on each day. */
  doneByDate: Map<string, TaskInstance[]>;
  deadlinesByDate: Map<string, TaskInstance[]>;
  /** Live meetings; cancelled ones are in `cancelledByDate`. */
  eventsByDate: Map<string, CalendarEvent[]>;
  cancelledByDate: Map<string, CalendarEvent[]>;
  /** Saved workspace holidays: day key to holiday name. */
  holidaysByDate?: Map<string, string>;
  templateMap: Map<string, TaskTemplate>;
  connectionColorMap: Map<string, string>;
  primaryMeetingColor: string;
  jiraLinks: TaskJiraLink[];
  workspaceTimezone: string;
  locale: AppLocale;
  calendarSystem: CalendarSystem;
  numFmt: Intl.NumberFormat;
  onJumpToToday: () => void;
  onSelectDate?: (dateKey: string) => void;
  onSelectTask: (task: TaskInstance) => void;
  onSelectCalendarEvent?: (event: CalendarEvent) => void;
}

/**
 * Resolve the best initial selected date for the current visible calendar month.
 * Prefers `todayKey` when in the visible month, otherwise picks the first day
 * containing events/tasks/deadlines, falling back to the first day of the month.
 */
export function resolveInitialSelectedCalendarDay(input: {
  cells: DayCellData[];
  todayKey: string;
  createdByDate: Map<string, TaskInstance[]>;
  doneByDate: Map<string, TaskInstance[]>;
  deadlinesByDate: Map<string, TaskInstance[]>;
  eventsByDate: Map<string, CalendarEvent[]>;
}): string {
  const { cells, todayKey, createdByDate, doneByDate, deadlinesByDate, eventsByDate } = input;
  if (cells.some((c) => c.dateKey === todayKey)) {
    return todayKey;
  }
  const firstActiveCell = cells.find(
    (c) =>
      (eventsByDate.get(c.dateKey)?.length ?? 0) > 0 ||
      (createdByDate.get(c.dateKey)?.length ?? 0) > 0 ||
      (doneByDate.get(c.dateKey)?.length ?? 0) > 0 ||
      (deadlinesByDate.get(c.dateKey)?.length ?? 0) > 0,
  );
  return firstActiveCell?.dateKey ?? cells[0]?.dateKey ?? todayKey;
}

export function CalendarMobileView({
  visibleGridCells,
  cells,
  visibleShortWeekdayLabels,
  calendarGridStyle,
  todayKey,
  workingHoursConfig,
  createdByDate,
  doneByDate,
  deadlinesByDate,
  eventsByDate,
  cancelledByDate,
  holidaysByDate,
  templateMap,
  connectionColorMap,
  primaryMeetingColor,
  jiraLinks,
  workspaceTimezone,
  locale,
  calendarSystem,
  numFmt,
  onJumpToToday,
  onSelectDate,
  onSelectTask,
  onSelectCalendarEvent,
}: CalendarMobileViewProps) {
  const { t } = useI18n();

  const [selectedDayKey, setSelectedDayKey] = useState<string>(() =>
    resolveInitialSelectedCalendarDay({
      cells,
      todayKey,
      createdByDate,
      doneByDate,
      deadlinesByDate,
      eventsByDate,
    }),
  );

  // Sync default selection cleanly whenever the user navigates to another month.
  const firstMonthKey = cells[0]?.dateKey ?? "";
  useEffect(() => {
    const stillInMonth = cells.some((c) => c.dateKey === selectedDayKey);
    if (!stillInMonth) {
      setSelectedDayKey(
        resolveInitialSelectedCalendarDay({
          cells,
          todayKey,
          createdByDate,
          doneByDate,
          deadlinesByDate,
          eventsByDate,
        }),
      );
    }
  }, [firstMonthKey, todayKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const jiraByTaskId = useMemo(() => {
    const map = new Map<string, TaskJiraLink>();
    for (const link of jiraLinks) {
      map.set(link.taskInstanceId, link);
    }
    return map;
  }, [jiraLinks]);

  const selectedEvents = eventsByDate.get(selectedDayKey) ?? [];
  const selectedCancelled = cancelledByDate.get(selectedDayKey) ?? [];
  const selectedCreated = createdByDate.get(selectedDayKey) ?? [];
  const selectedDone = doneByDate.get(selectedDayKey) ?? [];
  const selectedDeadlines = deadlinesByDate.get(selectedDayKey) ?? [];
  const agendaSummary = [
    selectedEvents.length > 0 && t(($) => $.schedule.agendaMeetings, { count: selectedEvents.length }),
    selectedCancelled.length > 0 &&
      t(($) => $.today.cancelledMeetings, { count: selectedCancelled.length }),
    selectedCreated.length > 0 && t(($) => $.schedule.agendaInput, { count: selectedCreated.length }),
    selectedDone.length > 0 && t(($) => $.schedule.agendaOutput, { count: selectedDone.length }),
    selectedDeadlines.length > 0 &&
      t(($) => $.schedule.agendaDeadlines, { count: selectedDeadlines.length }),
  ].filter(Boolean) as string[];
  const hasAnyAgendaItem = agendaSummary.length > 0;

  const renderMeetingItem = (ev: CalendarEvent) => {
    const accent = connectionColorMap.get(ev.connectionId) ?? primaryMeetingColor;
    const timeLabel = Boolean(ev.allDay)
      ? t(($) => $.common.allDay)
      : formatTimeInTimezone(ev.startsAt, workspaceTimezone, locale);

    return (
      <button
        key={ev.id}
        type="button"
        className={`mobile-cal-agenda-item is-meeting control-${ev.controlStatus}`}
        style={{ borderInlineStartColor: accent }}
        onClick={() => onSelectCalendarEvent?.(ev)}
      >
        <span className="mobile-cal-item-leading" style={{ color: accent }}>
          {ev.meetingUrl ? <VideoIcon size={14} /> : <ClockIcon size={14} />}
        </span>
        <span className="mobile-cal-item-body">
          <bdi className="mobile-cal-item-title" dir="auto">
            {ev.title}
          </bdi>
          <small className="mobile-cal-item-meta">
            {timeLabel}
            {ev.location ? ` · ${ev.location}` : ""}
          </small>
        </span>
      </button>
    );
  };

  const renderTaskItem = (task: TaskInstance, section: "in" | "out") => {
              const title = templateMap.get(task.templateId)?.name ?? t(($) => $.taskRow.fallbackTask);
              const isDone = task.executionStatus === "completed";
              const postponed = Boolean(task.dueAt && task.dueAt !== task.originalDueAt);
              const deadlineInfo = analyzeTaskDeadline(task, workspaceTimezone, todayKey);
              const planState = getTaskPlanState(task, workspaceTimezone, todayKey);
              const perf = isDone
                ? analyzeCompletedDeadlinePerformance(task, workspaceTimezone)
                : null;
              const linkedJira = jiraByTaskId.get(task.id);

              return (
                <button
                  key={`${section}-${task.id}`}
                  type="button"
                  className={`mobile-cal-agenda-item is-task status-${task.executionStatus} calendar-plan-${planState}`}
                  onClick={() => onSelectTask(task)}
                >
                  <span className={`calendar-task-indicator is-${task.executionStatus}`}>
                    {isDone ? (
                      <CheckIcon size={13} />
                    ) : task.executionStatus === "in_progress" ? (
                      <span className="calendar-task-active-dot" />
                    ) : task.executionStatus === "ready_for_qa" ? (
                      <ClipboardCheckIcon size={13} />
                    ) : task.executionStatus === "ready_for_deploy" ? (
                      <RocketIcon size={13} />
                    ) : task.executionStatus === "blocked" ? (
                      <BanIcon size={13} />
                    ) : task.executionStatus === "cancelled" ? (
                      <XIcon size={13} />
                    ) : (
                      <CircleDotIcon size={13} />
                    )}
                  </span>
                  <span className="mobile-cal-item-body">
                    <bdi className="mobile-cal-item-title" dir="auto">
                      {title}
                    </bdi>
                    <span className="mobile-cal-item-tags">
                      {perf && (
                        <span className={`calendar-perf-tag perf-${perf.status}`}>
                          {perf.status === "late" ? <FlagIcon size={11} /> : <CheckIcon size={11} />}
                        </span>
                      )}
                      {!perf && deadlineInfo && deadlineInfo.urgency !== "settled" && (
                        <span className="calendar-pill-flag" title={t(($) => $.common.hardDeadline)}>
                          <FlagIcon size={11} />
                        </span>
                      )}
                      {postponed && !isDone && (
                        <span className="calendar-postponed-flag" title={t(($) => $.drawer.postponeHeading)}>
                          <SkipForwardIcon size={11} className="rtl-flip" />
                        </span>
                      )}
                      {linkedJira && (
                        <span
                          className="calendar-jira-chip mobile-cal-jira-chip"
                          title={t(($) => $.taskRow.jiraOpenBrowser, { key: linkedJira.issueKey })}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (linkedJira.issueUrl) {
                              void openExternalUrl(linkedJira.issueUrl);
                            }
                          }}
                        >
                          <JiraIcon size={10} />
                          <span>{linkedJira.issueKey}</span>
                        </span>
                      )}
                    </span>
                  </span>
                </button>
              );
              };

  const selectedHolidayName = holidaysByDate?.get(selectedDayKey);

  return (
    <div className="mobile-cal-shell">
      <div className="mobile-cal-matrix-card">
        <div className="mobile-cal-weekdays" style={calendarGridStyle}>
          {visibleShortWeekdayLabels.map((label, idx) => (
            <div key={`${label}-${idx}`} className="mobile-cal-weekday">
              {label}
            </div>
          ))}
        </div>

        <div className="mobile-cal-grid" style={calendarGridStyle}>
          {visibleGridCells.map((cell, index) => {
            if (!cell) {
              return <div key={`m-empty-${index}`} className="mobile-cal-day is-empty" aria-hidden="true" />;
            }

            const dayCreated = createdByDate.get(cell.dateKey) ?? [];
            const dayDone = doneByDate.get(cell.dateKey) ?? [];
            const dayDeadlines = deadlinesByDate.get(cell.dateKey) ?? [];
            const dayEvents = eventsByDate.get(cell.dateKey) ?? [];
            const dayCancelled = cancelledByDate.get(cell.dateKey) ?? [];
            const cellWeekday = new Date(`${cell.dateKey}T12:00:00Z`).getUTCDay();
            const isNonWorking =
              workingHoursConfig.enabled && !workingHoursConfig.workingDays.includes(cellWeekday);
            const holidayName = holidaysByDate?.get(cell.dateKey);
            const isToday = cell.dateKey === todayKey;
            const isSelected = cell.dateKey === selectedDayKey;
            const eventAccent =
              dayEvents.length > 0
                ? connectionColorMap.get(dayEvents[0].connectionId) ?? primaryMeetingColor
                : primaryMeetingColor;

            return (
              <button
                key={cell.dateKey}
                type="button"
                className={[
                  "mobile-cal-day",
                  isToday && "is-today",
                  isSelected && "is-selected",
                  isNonWorking && "is-non-working",
                  holidayName && "is-holiday",
                ]
                  .filter(Boolean)
                  .join(" ")}
                aria-pressed={isSelected}
                aria-label={
                  holidayName
                    ? `${formatDayHeading(cell.dateKey, locale, calendarSystem)} · ${holidayName}`
                    : formatDayHeading(cell.dateKey, locale, calendarSystem)
                }
                title={holidayName}
                onClick={() => setSelectedDayKey(cell.dateKey)}
              >
                <span className="mobile-cal-day-num">{numFmt.format(cell.day)}</span>
                <span className="mobile-cal-dots" aria-hidden="true">
                  {dayEvents.length > 0 && (
                    <span
                      className="mobile-cal-dot is-meeting"
                      style={{ backgroundColor: eventAccent }}
                    />
                  )}
                  {dayCancelled.length > 0 && <span className="mobile-cal-dot is-cancelled" />}
                  {dayCreated.length > 0 && <span className="mobile-cal-dot is-input" />}
                  {dayDone.length > 0 && <span className="mobile-cal-dot is-done" />}
                  {dayDeadlines.length > 0 && <span className="mobile-cal-dot is-deadline" />}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <section className="mobile-cal-agenda" aria-live="polite">
        <div className="mobile-cal-agenda-header">
          <div className="mobile-cal-agenda-heading">
            <h3>{formatDayHeading(selectedDayKey, locale, calendarSystem)}</h3>
            {selectedHolidayName && (
              <bdi className="mobile-cal-holiday" dir="auto">
                {selectedHolidayName}
              </bdi>
            )}
            <p className="mobile-cal-agenda-summary">
              {agendaSummary.length > 0 && <span>{agendaSummary.join(" · ")}</span>}
              {!hasAnyAgendaItem && <span>{t(($) => $.schedule.noTasks)}</span>}
            </p>
          </div>

          <div className="mobile-cal-agenda-actions">
            {selectedDayKey !== todayKey && (
              <button
                type="button"
                className="chip-btn mobile-cal-today-btn"
                onClick={() => {
                  setSelectedDayKey(todayKey);
                  onJumpToToday();
                }}
              >
                {t(($) => $.common.today)}
              </button>
            )}
            {onSelectDate && (
              <button
                type="button"
                className="chip-btn mobile-cal-open-day-btn"
                onClick={() => onSelectDate(selectedDayKey)}
              >
                {t(($) => $.schedule.openDay)}
              </button>
            )}
          </div>
        </div>

        {hasAnyAgendaItem ? (
          <div className="mobile-cal-agenda-list">
            {selectedEvents.map(renderMeetingItem)}

            {selectedCancelled.length > 0 && (
              <p className="mobile-cal-agenda-section">
                {t(($) => $.today.cancelledMeetings, { count: selectedCancelled.length })}
              </p>
            )}
            {selectedCancelled.map(renderMeetingItem)}

            {selectedCreated.length > 0 && (
              <p className="mobile-cal-agenda-section">{t(($) => $.schedule.inputHint)}</p>
            )}
            {selectedCreated.map((task) => renderTaskItem(task, "in"))}

            {selectedDone.length > 0 && (
              <p className="mobile-cal-agenda-section">{t(($) => $.schedule.outputHint)}</p>
            )}
            {selectedDone.map((task) => renderTaskItem(task, "out"))}

            {selectedDeadlines.map((task) => {
              const title = templateMap.get(task.templateId)?.name ?? t(($) => $.taskRow.fallbackTask);
              const deadlineInfo = analyzeTaskDeadline(task, workspaceTimezone, todayKey);
              return (
                <button
                  key={`dl-${task.id}`}
                  type="button"
                  className={`mobile-cal-agenda-item is-deadline deadline-${deadlineInfo?.urgency ?? "scheduled"}`}
                  onClick={() => onSelectTask(task)}
                >
                  <span className="mobile-cal-item-leading is-deadline">
                    <FlagIcon size={13} />
                  </span>
                  <span className="mobile-cal-item-body">
                    <bdi className="mobile-cal-item-title" dir="auto">
                      {title}
                    </bdi>
                    <small className="mobile-cal-item-meta">
                      {t(($) => $.common.hardDeadline)} ·{" "}
                      {task.dueAt
                        ? formatInWorkspaceTimezone(task.dueAt, workspaceTimezone, locale, calendarSystem)
                        : t(($) => $.common.plannedDate)}
                    </small>
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="mobile-cal-empty-state">
            <p className="muted">
              {t(($) => $.schedule.noMeetingsOrTasksScheduled)}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
