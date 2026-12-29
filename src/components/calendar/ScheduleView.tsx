import { useEffect, useMemo, useState } from "react";
import { type QuickCreatedTask, type TaskInstance, type TaskTemplate } from "../../lib/tauri";
import { syncCalendarConnection, type CalendarConnection, type CalendarEvent } from "../../lib/tauri/calendars";
import { type TaskJiraLink } from "../../lib/tauri/jira";
import { listHolidays } from "../../lib/tauri/availability";
import { dateKeyInTimezone, formatCommandError } from "../../lib/format";
import { compareTasksByPriority } from "../../lib/taskOrder";
import {
  calculateTasksSyncProgress,
  getLastTasksSyncTime,
  getTasksAutoSyncMinutes,
  getTasksAutoSyncPausedError,
} from "../../lib/taskSync";
import { isWithinWorkingHours } from "../../lib/workingHours";
import {
  CalendarView,
  formatCalendarMonthHeading,
  getInitialCalendarMonth,
  stepCalendarMonth,
} from "./CalendarView";
import { CalendarEventDrawer } from "./CalendarEventDrawer";
import { taskPlannedDateKey } from "../../lib/taskDate";
import { AlertCircleIcon, CalendarCheckIcon, CheckCircleIcon, ChevronLeftIcon, ChevronRightIcon, FilterIcon, JiraIcon, RefreshIcon, XIcon } from "../shared/Icons";
import { intlLocale, useI18n } from "../../lib/i18n";

type ScheduleViewProps = {
  workspaceId: string;
  workspaceName: string;
  workspaceTimezone: string;
  workspaceColor?: string;
  todayKey: string;
  selectedDateKey: string;
  tasks: TaskInstance[];
  templates: TaskTemplate[];
  jiraLinks?: TaskJiraLink[];
  calendarConnections: CalendarConnection[];
  calendarEvents: CalendarEvent[];
  onSelectDateInToday: (dateKey: string) => void;
  initialCalendarEventId?: string | null;
  calendarEventOpenRequest?: number;
  onSelectTask: (task: TaskInstance) => void;
  onOpenTaskById: (taskId: string) => void;
  onOpenCalendarSettings: () => void;
  onOpenMeetingNotes?: (event: CalendarEvent, transcript?: boolean) => void;
  onRefreshCalendars: () => Promise<void>;
  onCalendarEventUpdated: (event: CalendarEvent) => void;
  onTaskCreated: (created: QuickCreatedTask) => void;
  onSyncLinkedJiraTasks?: () => Promise<void>;
  isSyncingLinkedJira?: boolean;
};

export function ScheduleView({
  workspaceId,
  workspaceName,
  workspaceTimezone,
  workspaceColor,
  todayKey,
  selectedDateKey,
  tasks,
  templates,
  jiraLinks = [],
  calendarConnections,
  calendarEvents,
  onSelectDateInToday,
  initialCalendarEventId = null,
  calendarEventOpenRequest = 0,
  onSelectTask,
  onOpenTaskById,
  onOpenCalendarSettings,
  onOpenMeetingNotes,
  onRefreshCalendars,
  onCalendarEventUpdated,
  onTaskCreated,
  onSyncLinkedJiraTasks,
  isSyncingLinkedJira = false,
}: ScheduleViewProps) {
  const { locale, dir, calendarSystem, t } = useI18n();
  const [showMeetings, setShowMeetings] = useState(true);
  const [showNonWorkingDays, setShowNonWorkingDays] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const hasActiveOptions = showNonWorkingDays || !showMeetings;
  const [monthCursor, setMonthCursor] = useState(() =>
    getInitialCalendarMonth(selectedDateKey, calendarSystem),
  );
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncNotice, setSyncNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  // Saved workspace holidays, keyed by day. One holiday per date, so a plain map is enough.
  const [holidaysByDate, setHolidaysByDate] = useState<Map<string, string>>(() => new Map());
  useEffect(() => {
    let cancelled = false;
    setHolidaysByDate(new Map());
    listHolidays(workspaceId)
      .then((holidays) => {
        if (!cancelled) setHolidaysByDate(new Map(holidays.map((h) => [h.date, h.name])));
      })
      .catch(() => {
        // The calendar still works without holidays.
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  useEffect(() => {
    setMonthCursor(getInitialCalendarMonth(selectedDateKey, calendarSystem));
  }, [calendarSystem, selectedDateKey]);

  useEffect(() => {
    if (initialCalendarEventId) setSelectedEventId(initialCalendarEventId);
  }, [calendarEventOpenRequest, initialCalendarEventId]);

  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );

  const filteredTasks = useMemo(() => [...tasks].sort(compareTasksByPriority), [tasks]);

  const selectedEvent = useMemo(
    () => calendarEvents.find((event) => event.id === selectedEventId) ?? null,
    [calendarEvents, selectedEventId],
  );

  const activeConnections = useMemo(
    () => calendarConnections.filter((connection) => connection.isActive === 1),
    [calendarConnections],
  );
  const activeCalendarEvents = useMemo(() => {
    const activeIds = new Set(activeConnections.map((c) => c.id));
    return calendarEvents.filter((ev) => activeIds.has(ev.connectionId));
  }, [activeConnections, calendarEvents]);
  const hasRemoteConnections = activeConnections.some(
    (connection) => connection.calendarUrl !== "local://ics",
  );
  const isWorkTime = useMemo(
    () => isWithinWorkingHours(new Date(), workspaceTimezone),
    [workspaceTimezone],
  );

  const isAnyConnectionOverdue = useMemo(() => {
    let autoSyncMinutes = 15;
    try {
      const saved = localStorage.getItem("teambin.calendarAutoSyncMinutes");
      if (saved !== null) autoSyncMinutes = Number(saved);
    } catch {}
    if (autoSyncMinutes <= 0 || !isWorkTime) return false;
    const thresholdMs = autoSyncMinutes * 60 * 1000;
    const now = Date.now();
    return calendarConnections.some((c) => {
      if (c.isActive !== 1 || c.calendarUrl === "local://ics") return false;
      if (!c.lastSyncedAt) return true;
      const lastMs = new Date(c.lastSyncedAt).getTime();
      return isNaN(lastMs) || now - lastMs > thresholdMs;
    });
  }, [calendarConnections, isWorkTime]);

  const isTasksSyncOverdue = useMemo(() => {
    if (jiraLinks.length === 0 || !isWorkTime || getTasksAutoSyncPausedError()) return false;
    const minutes = getTasksAutoSyncMinutes();
    if (minutes <= 0) return false;
    const lastSync = getLastTasksSyncTime();
    return calculateTasksSyncProgress(lastSync, minutes).isOverdue;
  }, [jiraLinks.length, isWorkTime]);
  const todayMeetings = useMemo(
    () =>
      activeCalendarEvents.filter(
        (event) =>
          event.controlStatus !== "skipped" &&
          dateKeyInTimezone(event.startsAt, workspaceTimezone) === todayKey,
      ).length,
    [activeCalendarEvents, todayKey, workspaceTimezone],
  );
  const todayTasks = useMemo(
    () =>
      tasks.filter(
        (task) =>
          task.executionStatus !== "completed" &&
          task.executionStatus !== "cancelled" &&
          taskPlannedDateKey(task, workspaceTimezone) === todayKey,
      ).length,
    [tasks, todayKey, workspaceTimezone],
  );
  const todayMonth = getInitialCalendarMonth(todayKey, calendarSystem);
  const isViewingTodayMonth =
    monthCursor.year === todayMonth.year && monthCursor.month === todayMonth.month;

  function handlePrevNav() {
    setMonthCursor((current) => stepCalendarMonth(current.year, current.month, -1));
  }

  function handleNextNav() {
    setMonthCursor((current) => stepCalendarMonth(current.year, current.month, 1));
  }

  async function handleSyncAll() {
    const remote = calendarConnections.filter(
      (connection) =>
        connection.isActive === 1 &&
        connection.calendarUrl !== "local://ics",
    );
    if (remote.length === 0 || syncingAll) return;
    setSyncingAll(true);
    setSyncNotice(null);
    let imported = 0;
    let updated = 0;
    let firstErr: string | null = null;
    try {
      for (const connection of remote) {
        try {
          const result = await syncCalendarConnection(workspaceId, connection.id);
          imported += result.importedCount;
          updated += result.updatedCount;
        } catch (reason) {
          if (!firstErr) firstErr = formatCommandError(reason);
        }
      }
      await onRefreshCalendars();
      setSyncNotice(
        firstErr
          ? { kind: "err", text: firstErr }
          : {
              kind: "ok",
              text: t(($) => $.schedule.syncResultSummary)
                .replace("{imported}", numFmt.format(imported))
                .replace("{updated}", numFmt.format(updated)),
            },
      );
    } finally {
      setSyncingAll(false);
    }
  }

  return (
    <section className="daily-stage task-board-stage schedule-stage" aria-labelledby="schedule-view-title">
      <header className="task-board-header">
        <div className="task-board-heading">
          <p className="task-board-eyebrow">
            <span className="task-board-workspace-dot" aria-hidden="true" />
            <span>{t(($) => $.nav.workspaceEyebrow)}</span>
            <span className="task-board-eyebrow-sep" aria-hidden="true">·</span>
            <span className="task-board-workspace-name">{workspaceName}</span>
          </p>
          <div className="task-board-title-row">
            <h1 id="schedule-view-title">
              {formatCalendarMonthHeading(monthCursor.year, monthCursor.month, calendarSystem, locale)}
            </h1>
          </div>
          <p className="task-board-subtitle">
            {[
              t(($) => $.common.today),
              t(($) => $.schedule.todayMeetings, { count: todayMeetings }),
              t(($) => $.schedule.todayOpenTasks, { count: todayTasks }),
            ].join(" · ")}
          </p>
        </div>

        <div className="schedule-month-nav" role="group" aria-label={t(($) => $.schedule.monthNavLabel)}>
          <button
            type="button"
            className="task-board-icon-btn"
            aria-label={t(($) => $.calendar.prevAria)}
            title={t(($) => $.calendar.prevAria)}
            onClick={handlePrevNav}
          >
            {dir === "rtl" ? <ChevronRightIcon size={16} /> : <ChevronLeftIcon size={16} />}
          </button>
          <button
            type="button"
            className="schedule-today-btn"
            disabled={isViewingTodayMonth}
            onClick={() => setMonthCursor(todayMonth)}
          >
            {t(($) => $.common.today)}
          </button>
          <button
            type="button"
            className="task-board-icon-btn"
            aria-label={t(($) => $.calendar.nextAria)}
            title={t(($) => $.calendar.nextAria)}
            onClick={handleNextNav}
          >
            {dir === "rtl" ? <ChevronLeftIcon size={16} /> : <ChevronRightIcon size={16} />}
          </button>
        </div>
      </header>

      <div className="today-board-card has-notch schedule-card">
        <div className="task-board-toolbar">
          <div className="task-board-list-actions">
            {hasRemoteConnections && (
              <button
                type="button"
                className="task-board-icon-btn"
                disabled={syncingAll}
                onClick={() => void handleSyncAll()}
                aria-label={t(($) => $.schedule.refreshEventsBtn)}
                title={isAnyConnectionOverdue ? t(($) => $.schedule.syncOverdueBtnTooltip) : t(($) => $.schedule.refreshEventsBtn)}
              >
                <RefreshIcon size={16} className={syncingAll ? "spin" : ""} />
                {isAnyConnectionOverdue && !syncingAll && <span className="filter-dot is-warning" aria-hidden="true" />}
              </button>
            )}
            {jiraLinks.length > 0 && onSyncLinkedJiraTasks && (
              <button
                type="button"
                className="task-board-icon-btn"
                disabled={isSyncingLinkedJira}
                onClick={() => void onSyncLinkedJiraTasks()}
                aria-label={t(($) => $.integrations.syncLinkedTasksShortBtn)}
                title={t(($) => $.integrations.syncLinkedTasksTooltip)}
              >
                <JiraIcon size={16} className={isSyncingLinkedJira ? "spin" : ""} />
                {isTasksSyncOverdue && !isSyncingLinkedJira && (
                  <span className="filter-dot is-warning" aria-hidden="true" />
                )}
              </button>
            )}
            <button
              type="button"
              className={`task-board-icon-btn ${filtersOpen || hasActiveOptions ? "active" : ""}`}
              aria-expanded={filtersOpen}
              aria-controls="schedule-options"
              aria-label={t(($) => $.schedule.calendarOptionsLabel)}
              title={t(($) => $.schedule.calendarOptionsLabel)}
              onClick={() => setFiltersOpen((value) => !value)}
            >
              <FilterIcon size={16} />
              {hasActiveOptions && <span className="filter-dot" aria-hidden="true" />}
            </button>
            <button
              type="button"
              className="task-board-icon-btn"
              onClick={onOpenCalendarSettings}
              aria-label={t(($) => $.schedule.manageCalendarsBtn)}
              title={t(($) => $.schedule.manageCalendarsBtn)}
            >
              <CalendarCheckIcon size={16} />
            </button>
          </div>
        </div>

        {(filtersOpen || hasActiveOptions) && (
          <div id="schedule-options" className="task-board-filter-drawer schedule-options">
            <label className="schedule-option" title={t(($) => $.schedule.showNonWorkingDaysHint)}>
              <input
                type="checkbox"
                checked={showNonWorkingDays}
                onChange={(e) => setShowNonWorkingDays(e.target.checked)}
              />
              <span>{t(($) => $.schedule.showNonWorkingDays)}</span>
            </label>
            <label className="schedule-option">
              <input
                type="checkbox"
                checked={showMeetings}
                onChange={(e) => setShowMeetings(e.target.checked)}
              />
              <span>{t(($) => $.schedule.showMeetingsOption)}</span>
              {activeCalendarEvents.length > 0 && (
                <span className="schedule-option-count">{numFmt.format(activeCalendarEvents.length)}</span>
              )}
            </label>
          </div>
        )}

        {syncNotice && (
          <div
            className={`deadline-attention-bar schedule-band ${syncNotice.kind === "err" ? "is-error" : "is-success"}`}
            role={syncNotice.kind === "err" ? "alert" : "status"}
          >
            <span className="deadline-attention-text">
              {syncNotice.kind === "err" ? <AlertCircleIcon size={14} /> : <CheckCircleIcon size={14} />}
              <span>{syncNotice.text}</span>
            </span>
            <button
              type="button"
              className="task-board-icon-btn"
              aria-label={t(($) => $.common.close)}
              onClick={() => setSyncNotice(null)}
            >
              <XIcon size={14} />
            </button>
          </div>
        )}

        <div className="schedule-body">
          <CalendarView
            embedded
            workspaceTimezone={workspaceTimezone}
            workspaceColor={workspaceColor}
            tasks={filteredTasks}
            templates={templates}
            jiraLinks={jiraLinks}
            calendarEvents={showMeetings ? activeCalendarEvents : []}
            calendarConnections={activeConnections}
            year={monthCursor.year}
            month={monthCursor.month}
            showNonWorkingDays={showNonWorkingDays}
            holidaysByDate={holidaysByDate}
            onYearMonthChange={(year, month) => setMonthCursor({ year, month })}
            onSelectTask={onSelectTask}
            onSelectCalendarEvent={(event) => setSelectedEventId(event.id)}
            onSelectDate={onSelectDateInToday}
          />
        </div>
      </div>

      {selectedEvent && (
        <CalendarEventDrawer
          workspaceId={workspaceId}
          workspaceTimezone={workspaceTimezone}
          event={selectedEvent}
          connection={calendarConnections.find((connection) => connection.id === selectedEvent.connectionId)}
          onClose={() => setSelectedEventId(null)}
          onEventUpdated={onCalendarEventUpdated}
          onTaskCreated={onTaskCreated}
          onOpenLinkedTask={(taskId) => {
            setSelectedEventId(null);
            onOpenTaskById(taskId);
          }}
          onOpenMeetingNotes={
            onOpenMeetingNotes
              ? (event, transcript) => {
                  setSelectedEventId(null);
                  onOpenMeetingNotes(event, transcript);
                }
              : undefined
          }
        />
      )}
    </section>
  );
}
