import { useEffect, useMemo, useState } from "react";
import { type TaskInstance, type TaskTemplate } from "../../lib/tauri";
import { type CalendarConnection, type CalendarEvent } from "../../lib/tauri/calendars";
import { type TaskJiraLink } from "../../lib/tauri/jira";
import { dateKeyInTimezone } from "../../lib/format";
import {
  dateKeyToJalali,
  gregorianMonthName,
  jalaliMonthLength,
  jalaliMonthName,
  jalaliToDateKey,
} from "../../lib/jalali";
import { intlLocale, useI18n, type AppLocale, type CalendarSystem } from "../../lib/i18n";
import {
  getCalendarWeekdayOrder,
  getVisibleCalendarWeekdays,
  getWorkingHoursConfig,
  WORKING_HOURS_CHANGED_EVENT,
  type WorkingHoursConfig,
} from "../../lib/workingHours";
import { ChevronLeftIcon, ChevronRightIcon } from "../shared/Icons";
import { CalendarLegend } from "./CalendarLegend";
import { CalendarCell, type DayCellData } from "./CalendarCell";
import { CalendarMobileView } from "./CalendarMobileView";

function useIsMobileViewport(maxWidthPx = 768): boolean {
  const [matches, setMatches] = useState<boolean>(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    return window.matchMedia(`(max-width: ${maxWidthPx}px)`).matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(`(max-width: ${maxWidthPx}px)`);
    setMatches(mq.matches);
    const onChange = (event: MediaQueryListEvent) => setMatches(event.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [maxWidthPx]);

  return matches;
}

/** Bucket tasks by the workspace-local day of one of their timestamps. */
export function groupTasksByDay(
  tasks: TaskInstance[],
  pickTimestamp: (task: TaskInstance) => string | null | undefined,
  timezone: string,
): Map<string, TaskInstance[]> {
  const map = new Map<string, TaskInstance[]>();
  for (const task of tasks) {
    const timestamp = pickTimestamp(task);
    if (!timestamp) continue;
    const key = dateKeyInTimezone(timestamp, timezone);
    const list = map.get(key) ?? [];
    list.push(task);
    map.set(key, list);
  }
  return map;
}

export function getInitialCalendarMonth(
  dateKey: string,
  calendarSystem: CalendarSystem,
): { year: number; month: number } {
  if (calendarSystem === "jalali") {
    const j = dateKeyToJalali(dateKey);
    return { year: j.jy, month: j.jm };
  }
  const [gy, gm] = dateKey.split("-").map(Number);
  return {
    year: gy || new Date().getUTCFullYear(),
    month: gm || new Date().getUTCMonth() + 1,
  };
}

export function stepCalendarMonth(
  year: number,
  month: number,
  delta: -1 | 1,
): { year: number; month: number } {
  const next = month + delta;
  if (next < 1) return { year: year - 1, month: 12 };
  if (next > 12) return { year: year + 1, month: 1 };
  return { year, month: next };
}

export function formatCalendarMonthHeading(
  year: number,
  month: number,
  calendarSystem: CalendarSystem,
  locale: AppLocale,
): string {
  const numFmt = new Intl.NumberFormat(intlLocale(locale), {
    useGrouping: false,
  });
  const mName = calendarSystem === "jalali" ? jalaliMonthName(locale, month) : gregorianMonthName(locale, month);
  return `${mName} ${numFmt.format(year)}`;
}

type CalendarViewProps = {
  workspaceTimezone: string;
  workspaceColor?: string;
  tasks: TaskInstance[];
  templates: TaskTemplate[];
  jiraLinks?: TaskJiraLink[];
  calendarEvents?: CalendarEvent[];
  calendarConnections?: CalendarConnection[];
  onSelectTask: (task: TaskInstance) => void;
  onSelectCalendarEvent?: (event: CalendarEvent) => void;
  onSelectDate?: (dateKey: string) => void;
  year?: number;
  month?: number;
  onYearMonthChange?: (year: number, month: number) => void;
  /** Keep weekends/non-working days in the grid when the user opts in. */
  showNonWorkingDays?: boolean;
  /** Saved workspace holidays: day key (YYYY-MM-DD) to holiday name. */
  holidaysByDate?: Map<string, string>;
  embedded?: boolean;
};

export function isPurpleOrSimilar(hex?: string): boolean {
  if (!hex || !hex.startsWith("#") || hex.length !== 7) return false;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  if (isNaN(r) || isNaN(g) || isNaN(b)) return false;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return false;
  let h = 0;
  const d = max - min;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return h >= 238 && h <= 315;
}

export function resolveMeetingColor(raw?: string, workspaceColor?: string): string {
  const fallback = "#0d9488";
  if (!raw || !raw.trim()) return fallback;
  const trimmed = raw.trim();
  const wsCol = (workspaceColor || "").toLowerCase().trim();
  if (wsCol && trimmed.toLowerCase() === wsCol) return fallback;
  if (isPurpleOrSimilar(trimmed)) return fallback;
  return trimmed;
}

const NO_HOLIDAYS = new Map<string, string>();

export function CalendarView({
  workspaceTimezone,
  workspaceColor = "#2563eb",
  tasks,
  templates,
  jiraLinks = [],
  calendarEvents = [],
  calendarConnections = [],
  onSelectTask,
  onSelectCalendarEvent,
  onSelectDate,
  year: controlledYear,
  month: controlledMonth,
  onYearMonthChange,
  showNonWorkingDays = false,
  holidaysByDate = NO_HOLIDAYS,
  embedded = false,
}: CalendarViewProps) {
  const { locale, dir, calendarSystem, t } = useI18n();
  const isMobile = useIsMobileViewport(768);
  const todayKey = useMemo(
    () => dateKeyInTimezone(new Date().toISOString(), workspaceTimezone),
    [workspaceTimezone],
  );

  const initial = useMemo(
    () => getInitialCalendarMonth(todayKey, calendarSystem),
    [todayKey, calendarSystem],
  );

  const [internalYear, setInternalYear] = useState<number>(initial.year);
  const [internalMonth, setInternalMonth] = useState<number>(initial.month);
  const [workingHoursConfig, setWorkingHoursConfig] = useState<WorkingHoursConfig>(() =>
    getWorkingHoursConfig(),
  );

  useEffect(() => {
    const handleWorkingHoursChanged = (event: Event) => {
      const customEvent = event as CustomEvent<WorkingHoursConfig>;
      if (customEvent.detail) {
        setWorkingHoursConfig(customEvent.detail);
      }
    };
    window.addEventListener(WORKING_HOURS_CHANGED_EVENT, handleWorkingHoursChanged);
    return () => {
      window.removeEventListener(WORKING_HOURS_CHANGED_EVENT, handleWorkingHoursChanged);
    };
  }, []);

  const isControlled = controlledYear !== undefined && controlledMonth !== undefined;
  const year = isControlled ? controlledYear : internalYear;
  const month = isControlled ? controlledMonth : internalMonth;

  function applyYearMonth(nextY: number, nextM: number) {
    if (isControlled && onYearMonthChange) {
      onYearMonthChange(nextY, nextM);
    } else {
      setInternalYear(nextY);
      setInternalMonth(nextM);
    }
  }

  const templateMap = useMemo(() => {
    const map = new Map<string, TaskTemplate>();
    templates.forEach((tpl) => map.set(tpl.id, tpl));
    return map;
  }, [templates]);

  const connectionColorMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of calendarConnections) {
      if (c.isActive === 1 && c.color) map.set(c.id, c.color);
    }
    return map;
  }, [calendarConnections]);

  const disabledConnectionIds = useMemo(() => {
    const ids = new Set<string>();
    for (const c of calendarConnections) {
      if (c.isActive !== 1) ids.add(c.id);
    }
    return ids;
  }, [calendarConnections]);

  const activeCalendarColors = useMemo(() => {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const c of calendarConnections) {
      if (c.isActive !== 1) continue;
      const col = c.color || "#0d9488";
      if (!seen.has(col)) {
        seen.add(col);
        result.push(col);
      }
    }
    return result;
  }, [calendarConnections]);

  const primaryMeetingColor = activeCalendarColors[0] ?? "#0d9488";

  // Input: a task enters the calendar on the day it was created.
  const createdByDate = useMemo(
    () => groupTasksByDay(tasks, (task) => task.createdAt, workspaceTimezone),
    [tasks, workspaceTimezone],
  );

  // Output: a task leaves on the day it was completed.
  const doneByDate = useMemo(
    () =>
      groupTasksByDay(
        tasks.filter((task) => task.executionStatus === "completed"),
        (task) => task.completedAt ?? task.dueAt,
        workspaceTimezone,
      ),
    [tasks, workspaceTimezone],
  );

  const deadlinesByDate = useMemo(
    () =>
      groupTasksByDay(
        tasks.filter((task) => Boolean(task.deadlineAt)),
        (task) => task.deadlineAt,
        workspaceTimezone,
      ),
    [tasks, workspaceTimezone],
  );

  // Cancelled ("skipped") meetings are grouped apart, so they never count as live ones.
  const { eventsByDate, cancelledByDate } = useMemo(() => {
    const live = new Map<string, CalendarEvent[]>();
    const cancelled = new Map<string, CalendarEvent[]>();
    for (const ev of calendarEvents) {
      if (disabledConnectionIds.has(ev.connectionId)) continue;
      const map = ev.controlStatus === "skipped" ? cancelled : live;
      const key = dateKeyInTimezone(ev.startsAt, workspaceTimezone);
      const list = map.get(key) ?? [];
      list.push(ev);
      map.set(key, list);
    }
    return { eventsByDate: live, cancelledByDate: cancelled };
  }, [calendarEvents, disabledConnectionIds, workspaceTimezone]);

  const { cells, startWeekday, monthLabel } = useMemo(() => {
    if (calendarSystem === "jalali") {
      const daysInMonth = jalaliMonthLength(year, month);
      const firstDayDateKey = jalaliToDateKey(year, month, 1);
      const firstGDate = new Date(`${firstDayDateKey}T12:00:00Z`);
      const gDay = firstGDate.getUTCDay();
      const blanks = (gDay + 1) % 7;
      const nextCells: DayCellData[] = [];
      for (let d = 1; d <= daysInMonth; d++) {
        nextCells.push({
          day: d,
          dateKey: jalaliToDateKey(year, month, d),
        });
      }
      return {
        cells: nextCells,
        startWeekday: blanks,
        monthLabel: formatCalendarMonthHeading(year, month, calendarSystem, locale),
      };
    }

    const firstOfMonth = new Date(Date.UTC(year, month - 1, 1, 12, 0, 0));
    const blanks = firstOfMonth.getUTCDay();
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const nextCells: DayCellData[] = [];
    for (let d = 1; d <= daysInMonth; d++) {
      nextCells.push({
        day: d,
        dateKey: `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
      });
    }
    return {
      cells: nextCells,
      startWeekday: blanks,
      monthLabel: formatCalendarMonthHeading(year, month, calendarSystem, locale),
    };
  }, [calendarSystem, locale, month, year]);

  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );
  const weekdays = calendarSystem === "jalali" ? t(($) => $.calendar.weekdaysJalali, { returnObjects: true }) : t(($) => $.calendar.weekdays, { returnObjects: true });
  const shortWeekdays =
    calendarSystem === "jalali" ? t(($) => $.calendar.weekdaysShortJalali, { returnObjects: true }) : t(($) => $.calendar.weekdaysShort, { returnObjects: true });
  const calendarWeekdayOrder = useMemo(
    () => getCalendarWeekdayOrder(calendarSystem),
    [calendarSystem],
  );
  const visibleWeekdays = useMemo(
    () =>
      showNonWorkingDays
        ? getCalendarWeekdayOrder(calendarSystem)
        : getVisibleCalendarWeekdays(workingHoursConfig, calendarSystem),
    [calendarSystem, showNonWorkingDays, workingHoursConfig],
  );
  const visibleWeekdaySet = useMemo(() => new Set(visibleWeekdays), [visibleWeekdays]);
  const visibleWeekdayLabels = useMemo(
    () => visibleWeekdays.map((day) => weekdays[calendarWeekdayOrder.indexOf(day)]),
    [calendarWeekdayOrder, visibleWeekdays, weekdays],
  );
  const visibleShortWeekdayLabels = useMemo(
    () => visibleWeekdays.map((day) => shortWeekdays[calendarWeekdayOrder.indexOf(day)]),
    [calendarWeekdayOrder, shortWeekdays, visibleWeekdays],
  );
  const calendarGridStyle = useMemo(
    () => ({ gridTemplateColumns: `repeat(${Math.max(visibleWeekdays.length, 1)}, minmax(0, 1fr))` }),
    [visibleWeekdays.length],
  );
  const visibleGridCells = useMemo(() => {
    const slots: Array<DayCellData | null> = [];
    const totalSlots = startWeekday + cells.length;
    for (let index = 0; index < totalSlots; index += 1) {
      const weekday = calendarWeekdayOrder[index % calendarWeekdayOrder.length];
      if (!visibleWeekdaySet.has(weekday)) continue;
      slots.push(index < startWeekday ? null : cells[index - startWeekday]);
    }
    return slots;
  }, [calendarWeekdayOrder, cells, startWeekday, visibleWeekdaySet]);

  function prevMonth() {
    const next = stepCalendarMonth(year, month, -1);
    applyYearMonth(next.year, next.month);
  }

  function nextMonth() {
    const next = stepCalendarMonth(year, month, 1);
    applyYearMonth(next.year, next.month);
  }

  function jumpToToday() {
    const todayMonth = getInitialCalendarMonth(todayKey, calendarSystem);
    applyYearMonth(todayMonth.year, todayMonth.month);
  }

  const gridBody = (
    <>
      {isMobile ? (
        <CalendarMobileView
          visibleGridCells={visibleGridCells}
          cells={cells}
          visibleShortWeekdayLabels={visibleShortWeekdayLabels}
          calendarGridStyle={calendarGridStyle}
          todayKey={todayKey}
          workingHoursConfig={workingHoursConfig}
          createdByDate={createdByDate}
          doneByDate={doneByDate}
          deadlinesByDate={deadlinesByDate}
          eventsByDate={eventsByDate}
          cancelledByDate={cancelledByDate}
          holidaysByDate={holidaysByDate}
          templateMap={templateMap}
          connectionColorMap={connectionColorMap}
          primaryMeetingColor={primaryMeetingColor}
          jiraLinks={jiraLinks}
          workspaceTimezone={workspaceTimezone}
          locale={locale}
          calendarSystem={calendarSystem}
          numFmt={numFmt}
          onJumpToToday={jumpToToday}
          onSelectDate={onSelectDate}
          onSelectTask={onSelectTask}
          onSelectCalendarEvent={onSelectCalendarEvent}
        />
      ) : (
        <>
          <div className="calendar-grid calendar-weekdays" style={calendarGridStyle}>
            {visibleWeekdayLabels.map((label) => (
              <div key={label} className="calendar-weekday">
                {label}
              </div>
            ))}
          </div>

          <div className="calendar-grid" style={calendarGridStyle}>
            {visibleGridCells.map((cell, index) => {
              if (!cell) {
                return <div key={`empty-${index}`} className="calendar-cell calendar-cell-empty" />;
              }
              const dayCreated = createdByDate.get(cell.dateKey) ?? [];
              const dayDone = doneByDate.get(cell.dateKey) ?? [];
              const dayDeadlines = deadlinesByDate.get(cell.dateKey) ?? [];
              const dayEvents = eventsByDate.get(cell.dateKey) ?? [];
              const dayCancelled = cancelledByDate.get(cell.dateKey) ?? [];
              const cellWeekday = new Date(`${cell.dateKey}T12:00:00Z`).getUTCDay();
              const isNonWorkingDay =
                workingHoursConfig.enabled && !workingHoursConfig.workingDays.includes(cellWeekday);

              return (
                <CalendarCell
                  key={cell.dateKey}
                  cell={cell}
                  todayKey={todayKey}
                  isNonWorkingDay={isNonWorkingDay}
                  holidayName={holidaysByDate.get(cell.dateKey)}
                  dayCreated={dayCreated}
                  dayDone={dayDone}
                  dayDeadlines={dayDeadlines}
                  dayEvents={dayEvents}
                  dayCancelled={dayCancelled}
                  templateMap={templateMap}
                  connectionColorMap={connectionColorMap}
                  jiraLinks={jiraLinks}
                  workspaceTimezone={workspaceTimezone}
                  locale={locale}
                  calendarSystem={calendarSystem}
                  numFmt={numFmt}
                  onSelectDate={onSelectDate}
                  onSelectTask={onSelectTask}
                  onSelectCalendarEvent={onSelectCalendarEvent}
                />
              );
            })}
          </div>
        </>
      )}

      {/* The chips of the wide grid say what they are; the dots of the narrow one do not. */}
      {(isMobile || !embedded) && (
        <CalendarLegend
          primaryMeetingColor={primaryMeetingColor}
          activeCalendarColors={activeCalendarColors}
        />
      )}
    </>
  );

  if (embedded) {
    return gridBody;
  }

  return (
    <section className="panel-card" aria-labelledby="calendar-title">
      <div className="operations-heading">
        <div>
          <p className="eyebrow">
            {t(($) => $.calendar.eyebrowPrefix)}
          </p>
          <h2 id="calendar-title">{monthLabel}</h2>
        </div>
        <div className="task-actions">
          <div className="schedule-nav-group">
            <button
              type="button"
              className="icon-btn"
              aria-label={t(($) => $.calendar.prevAria)}
              title={t(($) => $.calendar.prevAria)}
              onClick={prevMonth}
            >
              {dir === "rtl" ? <ChevronRightIcon size={16} /> : <ChevronLeftIcon size={16} />}
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label={t(($) => $.calendar.nextAria)}
              title={t(($) => $.calendar.nextAria)}
              onClick={nextMonth}
            >
              {dir === "rtl" ? <ChevronLeftIcon size={16} /> : <ChevronRightIcon size={16} />}
            </button>
          </div>
        </div>
      </div>
      {gridBody}
    </section>
  );
}
