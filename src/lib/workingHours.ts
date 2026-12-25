import { getTranslator } from "./i18n";
import { cachedDateTimeFormat } from "./intlCache";
/**
 * Working hours & working days configuration and helpers.
 * Used to disable automated sync for Jira and Calendars outside work hours and non-working days.
 */

export const WORKING_HOURS_STORAGE_KEY = "teambin.workingHoursConfig";
export const WORKING_HOURS_CHANGED_EVENT = "teambin:working-hours-changed";

export interface WorkingHoursConfig {
  enabled: boolean; // whether to restrict auto-sync to working schedule
  startHour: string; // "HH:mm" e.g. "09:00"
  endHour: string; // "HH:mm" e.g. "18:00"
  /**
   * Days of week active: 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat
   * Default for Iran / standard Persian work week: Saturday through Wednesday [6, 0, 1, 2, 3]
   */
  workingDays: number[];
}

/**
 * Returns weekday numbers in the order used by the calendar grid.
 * Weekday numbers follow the JavaScript convention: Sunday = 0 through Saturday = 6.
 */
export function getCalendarWeekdayOrder(calendarSystem: "gregorian" | "jalali"): number[] {
  return calendarSystem === "jalali" ? [6, 0, 1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6];
}

/**
 * Returns the calendar columns that should be visible for the current schedule.
 * A disabled schedule does not restrict the calendar, so all weekday columns stay visible.
 */
export function getVisibleCalendarWeekdays(
  config: WorkingHoursConfig,
  calendarSystem: "gregorian" | "jalali",
): number[] {
  const order = getCalendarWeekdayOrder(calendarSystem);
  if (!config.enabled) return order;
  return order.filter((day) => config.workingDays.includes(day));
}

export const DEFAULT_WORKING_HOURS_CONFIG: WorkingHoursConfig = {
  enabled: true,
  startHour: "09:00",
  endHour: "18:00",
  // Saturday to Wednesday
  workingDays: [6, 0, 1, 2, 3],
};

/**
 * Length of one working day in minutes: the configured hours when the
 * schedule is on, else a full calendar day. Report durations measured in
 * working minutes divide by this to read as working days.
 */
export function workingDayMinutes(config: WorkingHoursConfig): number {
  if (!config.enabled) return 1440;
  const minutes = (value: string) => {
    const [h, m] = value.split(":").map(Number);
    return (h || 0) * 60 + (m || 0);
  };
  const length = minutes(config.endHour) - minutes(config.startHour);
  return length > 0 ? length : 1440;
}

/** The working schedule as report requests send it, so the backend counts the same hours. */
export function workingScheduleRequest(config: WorkingHoursConfig = getWorkingHoursConfig()) {
  return {
    workingDays: config.workingDays,
    workingStartHour: config.startHour,
    workingEndHour: config.endHour,
    workingHoursEnabled: config.enabled,
  };
}

export function getWorkingHoursConfig(): WorkingHoursConfig {
  try {
    const raw = localStorage.getItem(WORKING_HOURS_STORAGE_KEY);
    if (!raw) return DEFAULT_WORKING_HOURS_CONFIG;
    const parsed = JSON.parse(raw);
    return {
      enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : DEFAULT_WORKING_HOURS_CONFIG.enabled,
      startHour: typeof parsed.startHour === "string" ? parsed.startHour : DEFAULT_WORKING_HOURS_CONFIG.startHour,
      endHour: typeof parsed.endHour === "string" ? parsed.endHour : DEFAULT_WORKING_HOURS_CONFIG.endHour,
      workingDays: Array.isArray(parsed.workingDays)
        ? parsed.workingDays.filter((d: unknown): d is number => typeof d === "number" && d >= 0 && d <= 6)
        : DEFAULT_WORKING_HOURS_CONFIG.workingDays,
    };
  } catch {
    return DEFAULT_WORKING_HOURS_CONFIG;
  }
}

export function setWorkingHoursConfig(config: WorkingHoursConfig): void {
  try {
    localStorage.setItem(WORKING_HOURS_STORAGE_KEY, JSON.stringify(config));
    window.dispatchEvent(new CustomEvent(WORKING_HOURS_CHANGED_EVENT, { detail: config }));
  } catch {
    // ignore local storage errors
  }
}

/**
 * Parses "HH:mm" into minutes since midnight (0..1439).
 */
export function timeStringToMinutes(timeStr: string): number {
  const [hStr, mStr] = (timeStr || "").split(":");
  const h = parseInt(hStr || "0", 10);
  const m = parseInt(mStr || "0", 10);
  return (isNaN(h) ? 0 : Math.max(0, Math.min(23, h))) * 60 +
    (isNaN(m) ? 0 : Math.max(0, Math.min(59, m)));
}

/**
 * Calculates the total weekly working minutes based on the configured working days and hours.
 */
export function calculateWeeklyWorkingMinutes(config: WorkingHoursConfig): number {
  if (!config.workingDays || config.workingDays.length === 0) return 0;
  const startMin = timeStringToMinutes(config.startHour);
  const endMin = timeStringToMinutes(config.endHour);
  const dailyMin = Math.max(0, endMin - startMin);
  return dailyMin * config.workingDays.length;
}

/**
 * Formats total weekly working hours for display (e.g. "50 hours", "42h 30m").
 */
export function formatWeeklyWorkingHours(config: WorkingHoursConfig, locale: "fa" | "en" = "fa"): string {
  const t = getTranslator(locale);
  const totalMinutes = calculateWeeklyWorkingMinutes(config);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return m === 0 ? t(($) => $.duration.hours, { count: h }) : t(($) => $.duration.hoursMinutes, { h, m });
}

/**
 * Checks whether the specified timestamp falls within configured working days and working hours
 * in the specified timezone.
 *
 * @param date Current date or timestamp to evaluate
 * @param timezone IANA timezone string e.g. "Asia/Tehran" or "UTC"
 * @param config Optional working hours config override (defaults to current saved config)
 * @returns true if within working hours and working days (or if restriction is disabled)
 */
export function isWithinWorkingHours(
  date: Date = new Date(),
  timezone: string = "Asia/Tehran",
  config: WorkingHoursConfig = getWorkingHoursConfig(),
): boolean {
  if (!config.enabled) {
    return true;
  }

  // Determine weekday and local time (hour, minute) in the target timezone
  try {
    const parts = cachedDateTimeFormat("en-US", {
      timeZone: timezone,
      weekday: "short", // "Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"
      hour: "numeric",
      minute: "numeric",
      hour12: false,
    }).formatToParts(date);

    const weekdayStr = parts.find((p) => p.type === "weekday")?.value ?? "Sat";
    const hourVal = parseInt(parts.find((p) => p.type === "hour")?.value ?? "0", 10);
    const minuteVal = parseInt(parts.find((p) => p.type === "minute")?.value ?? "0", 10);

    const weekdayMap: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    };
    const currentDay = weekdayMap[weekdayStr] ?? date.getDay();

    // 1. Check day of week
    if (!config.workingDays.includes(currentDay)) {
      return false;
    }

    // 2. Check time range
    const currentMinutes = hourVal * 60 + minuteVal;
    const startMinutes = timeStringToMinutes(config.startHour);
    const endMinutes = timeStringToMinutes(config.endHour);

    if (startMinutes <= endMinutes) {
      // Normal shift (e.g. 09:00 to 18:00)
      return currentMinutes >= startMinutes && currentMinutes < endMinutes;
    } else {
      // Overnight shift (e.g. 22:00 to 06:00)
      return currentMinutes >= startMinutes || currentMinutes < endMinutes;
    }
  } catch {
    // Fallback using local device time
    const currentDay = date.getDay();
    if (!config.workingDays.includes(currentDay)) return false;
    const currentMinutes = date.getHours() * 60 + date.getMinutes();
    const startMinutes = timeStringToMinutes(config.startHour);
    const endMinutes = timeStringToMinutes(config.endHour);
    return currentMinutes >= startMinutes && currentMinutes < endMinutes;
  }
}

/**
 * Checks whether a given date or timestamp falls on a configured working day in the target timezone.
 */
export function isWorkingDay(
  date: Date | string = new Date(),
  timezone: string = "Asia/Tehran",
  config: WorkingHoursConfig = getWorkingHoursConfig(),
): boolean {
  if (!config.enabled) return true;
  const d = typeof date === "string" ? new Date(date) : date;
  if (isNaN(d.getTime())) return true;
  try {
    const parts = cachedDateTimeFormat("en-US", {
      timeZone: timezone,
      weekday: "short",
    }).formatToParts(d);
    const weekdayStr = parts.find((p) => p.type === "weekday")?.value ?? "Sat";
    const weekdayMap: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    };
    const currentDay = weekdayMap[weekdayStr] ?? d.getDay();
    return config.workingDays.includes(currentDay);
  } catch {
    return config.workingDays.includes(d.getDay());
  }
}

/**
 * Checks whether a given date or timestamp falls within working hours in the target timezone.
 */
export function isWorkingTime(
  date: Date | string = new Date(),
  timezone: string = "Asia/Tehran",
  config: WorkingHoursConfig = getWorkingHoursConfig(),
): boolean {
  if (!config.enabled) return true;
  const d = typeof date === "string" ? new Date(date) : date;
  if (isNaN(d.getTime())) return true;
  try {
    const parts = cachedDateTimeFormat("en-US", {
      timeZone: timezone,
      hour: "numeric",
      minute: "numeric",
      hour12: false,
    }).formatToParts(d);
    const hourVal = parseInt(parts.find((p) => p.type === "hour")?.value ?? "0", 10);
    const minuteVal = parseInt(parts.find((p) => p.type === "minute")?.value ?? "0", 10);
    const currentMinutes = hourVal * 60 + minuteVal;
    const startMinutes = timeStringToMinutes(config.startHour);
    const endMinutes = timeStringToMinutes(config.endHour);

    if (startMinutes <= endMinutes) {
      return currentMinutes >= startMinutes && currentMinutes < endMinutes;
    } else {
      return currentMinutes >= startMinutes || currentMinutes < endMinutes;
    }
  } catch {
    const currentMinutes = d.getHours() * 60 + d.getMinutes();
    const startMinutes = timeStringToMinutes(config.startHour);
    const endMinutes = timeStringToMinutes(config.endHour);
    return currentMinutes >= startMinutes && currentMinutes < endMinutes;
  }
}

export type TaskWorkScheduleStatus = "standard" | "off_day" | "off_hours" | "off_day_and_hours";

/**
 * Returns the work schedule status for a task based on its completedAt (or startAt/dueAt) timestamp.
 */
export function getTaskWorkScheduleStatus(
  task: { completedAt?: string | null; startAt?: string | null; dueAt?: string | null },
  timezone: string = "Asia/Tehran",
  config: WorkingHoursConfig = getWorkingHoursConfig(),
): {
  isOffDay: boolean;
  isOffHours: boolean;
  scheduleStatus: TaskWorkScheduleStatus;
} {
  if (!config.enabled) {
    return { isOffDay: false, isOffHours: false, scheduleStatus: "standard" };
  }
  const targetTs = task.completedAt || task.startAt || task.dueAt;
  if (!targetTs) {
    return { isOffDay: false, isOffHours: false, scheduleStatus: "standard" };
  }
  const isWorkDay = isWorkingDay(targetTs, timezone, config);
  const isWorkHour = isWorkingTime(targetTs, timezone, config);

  const isOffDay = !isWorkDay;
  const isOffHours = !isWorkHour;

  let scheduleStatus: TaskWorkScheduleStatus = "standard";
  if (isOffDay && isOffHours) {
    scheduleStatus = "off_day_and_hours";
  } else if (isOffDay) {
    scheduleStatus = "off_day";
  } else if (isOffHours) {
    scheduleStatus = "off_hours";
  }

  return { isOffDay, isOffHours, scheduleStatus };
}

/**
 * Calculates working duration in hours between two ISO timestamps,
 * taking into account working hours (startHour/endHour) and working days (workingDays) in the given timezone.
 */
export function calculateWorkingDurationHours(
  startIso?: string | null,
  endIso?: string | null,
  timezone: string = "Asia/Tehran",
  config: WorkingHoursConfig = getWorkingHoursConfig(),
): number | null {
  if (!startIso || !endIso) return null;
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return null;
  if (end.getTime() <= start.getTime()) return 0;

  if (!config.enabled) {
    const hours = (end.getTime() - start.getTime()) / (1000 * 60 * 60);
    return Math.round(hours * 10) / 10;
  }

  const startMinutesLimit = timeStringToMinutes(config.startHour);
  const endMinutesLimit = timeStringToMinutes(config.endHour);

  const getLocalInfo = (date: Date) => {
    try {
      const parts = cachedDateTimeFormat("en-US", {
        timeZone: timezone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        weekday: "short",
        hour: "numeric",
        minute: "numeric",
        hour12: false,
      }).formatToParts(date);

      const y = parseInt(parts.find((p) => p.type === "year")?.value ?? "1970", 10);
      const m = parseInt(parts.find((p) => p.type === "month")?.value ?? "1", 10);
      const d = parseInt(parts.find((p) => p.type === "day")?.value ?? "1", 10);
      const h = parseInt(parts.find((p) => p.type === "hour")?.value ?? "0", 10);
      const min = parseInt(parts.find((p) => p.type === "minute")?.value ?? "0", 10);
      const weekdayStr = parts.find((p) => p.type === "weekday")?.value ?? "Sat";
      const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
      return {
        year: y,
        month: m,
        day: d,
        minuteOfDay: h * 60 + min,
        weekday: weekdayMap[weekdayStr] ?? date.getDay(),
      };
    } catch {
      return {
        year: date.getFullYear(),
        month: date.getMonth() + 1,
        day: date.getDate(),
        minuteOfDay: date.getHours() * 60 + date.getMinutes(),
        weekday: date.getDay(),
      };
    }
  };

  const localStart = getLocalInfo(start);
  const localEnd = getLocalInfo(end);

  let workingMinutes = 0;
  const current = new Date(Date.UTC(localStart.year, localStart.month - 1, localStart.day));
  const endLimit = new Date(Date.UTC(localEnd.year, localEnd.month - 1, localEnd.day));
  let guard = 0;

  while (current.getTime() <= endLimit.getTime() && guard < 366) {
    guard++;
    const isFirstDay = current.getTime() === Date.UTC(localStart.year, localStart.month - 1, localStart.day);
    const isLastDay = current.getTime() === endLimit.getTime();

    const weekday = current.getUTCDay();

    if (config.workingDays.includes(weekday)) {
      const dayStartMin = isFirstDay ? localStart.minuteOfDay : 0;
      const dayEndMin = isLastDay ? localEnd.minuteOfDay : 1440;

      const overlapStart = Math.max(dayStartMin, startMinutesLimit);
      const overlapEnd = Math.min(dayEndMin, endMinutesLimit);

      if (overlapEnd > overlapStart) {
        workingMinutes += overlapEnd - overlapStart;
      }
    }

    current.setUTCDate(current.getUTCDate() + 1);
  }

  const hours = workingMinutes / 60;
  return Math.round(hours * 10) / 10;
}

export function getTaskTransitionDurations(
  task: {
    createdAt: string;
    startAt?: string | null;
    readyAt?: string | null;
    completedAt?: string | null;
    executionStatus: string;
  },
  timezone: string = "Asia/Tehran",
  config: WorkingHoursConfig = getWorkingHoursConfig(),
): {
  leadToDevHours: number | null;
  devTimeHours: number | null;
  deployTimeHours: number | null;
} {
  // 1. Lead to dev (Open -> In Progress)
  const leadToDevHours = task.startAt
    ? calculateWorkingDurationHours(task.createdAt, task.startAt, timezone, config)
    : null;

  // 2. Dev time (In Progress -> Ready for deploy)
  const devTarget = task.readyAt || (task.executionStatus === "completed" ? task.completedAt : null);
  const devTimeHours = task.startAt && devTarget
    ? calculateWorkingDurationHours(task.startAt, devTarget, timezone, config)
    : null;

  // 3. Deploy time (Ready for deploy -> Done)
  const deployTimeHours = task.readyAt && task.completedAt
    ? calculateWorkingDurationHours(task.readyAt, task.completedAt, timezone, config)
    : null;

  return { leadToDevHours, devTimeHours, deployTimeHours };
}


