import {
  dateKeyInTimezone,
  formatInWorkspaceTimezone,
  type CalendarSystem,
} from "./format";
import type { CalendarConnection, CalendarEvent } from "./tauri/calendars";
import { getTranslator } from "./i18n";
import { cachedDateTimeFormat } from "./intlCache";
import { timeStringToMinutes, type WorkingHoursConfig } from "./workingHours";

export function filterTodayEvents(
  events: CalendarEvent[],
  workspaceTimezone: string,
  todayKey: string,
): CalendarEvent[] {
  return events
    .filter((ev) => {
      const startKey = dateKeyInTimezone(ev.startsAt, workspaceTimezone);
      const endKey = dateKeyInTimezone(ev.endsAt, workspaceTimezone);
      return startKey === todayKey || (startKey <= todayKey && endKey >= todayKey);
    })
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

/** Leaves out the events of calendars that are switched off. */
export function filterActiveConnectionEvents(
  events: CalendarEvent[],
  connections: CalendarConnection[],
): CalendarEvent[] {
  const disabledIds = new Set(connections.filter((c) => c.isActive !== 1).map((c) => c.id));
  return events.filter((ev) => !disabledIds.has(ev.connectionId));
}

const DAY_MINUTES = 24 * 60;

/** Minutes since midnight of `dayKey`; a time on another day is clamped to that day's edge. */
function minutesOnDay(isoUtc: string, timezone: string, dayKey: string): number {
  const key = dateKeyInTimezone(isoUtc, timezone);
  if (key < dayKey) return 0;
  if (key > dayKey) return DAY_MINUTES;
  const time = new Date(isoUtc);
  try {
    const parts = cachedDateTimeFormat("en-US", {
      hour: "numeric",
      minute: "numeric",
      hourCycle: "h23",
      timeZone: timezone,
    }).formatToParts(time);
    const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    return part("hour") * 60 + part("minute");
  } catch {
    // Unknown time zone: use the device time, as isWithinWorkingHours does.
    return (time.getHours() || 0) * 60 + (time.getMinutes() || 0);
  }
}

export type DayRibbonMeeting = {
  event: CalendarEvent;
  /** Offsets along the ribbon, 0 to 100. */
  startPercent: number;
  widthPercent: number;
  lane: number;
};

export type DayRibbon = {
  startHour: number;
  endHour: number;
  laneCount: number;
  meetings: DayRibbonMeeting[];
  /** How much of the ribbon has passed, 0 to 100. */
  elapsedPercent: number;
  /** False before the ribbon starts and after it ends. */
  isNowInside: boolean;
};

/**
 * Lays out one day's meetings on the working hours. The ribbon grows by whole
 * hours to fit a meeting outside them, and overlapping meetings get their own
 * lanes. All-day and skipped events take no time of the day, so they are left out.
 */
export function buildDayRibbon(
  todayEvents: CalendarEvent[],
  workingHours: WorkingHoursConfig,
  timezone: string,
  todayKey: string,
  now: Date,
): DayRibbon {
  const timed = todayEvents
    .filter((ev) => !ev.allDay && ev.controlStatus !== "skipped")
    .map((event) => ({
      event,
      start: minutesOnDay(event.startsAt, timezone, todayKey),
      end: minutesOnDay(event.endsAt, timezone, todayKey),
    }))
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const workStart = timeStringToMinutes(workingHours.startHour);
  const workEnd = timeStringToMinutes(workingHours.endHour);
  // An overnight shift does not fit in one day: show the whole day.
  const [baseStart, baseEnd] = workStart < workEnd ? [workStart, workEnd] : [0, DAY_MINUTES];
  const startHour = Math.floor(Math.min(baseStart, ...timed.map((m) => m.start)) / 60);
  const endHour = Math.ceil(Math.max(baseEnd, ...timed.map((m) => m.end)) / 60);
  const origin = startHour * 60;
  const span = (endHour - startHour) * 60;
  const percent = (minutes: number) => ((minutes - origin) / span) * 100;

  const laneEnds: number[] = [];
  const meetings = timed.map(({ event, start, end }) => {
    const free = laneEnds.findIndex((laneEnd) => laneEnd <= start);
    const lane = free === -1 ? laneEnds.length : free;
    laneEnds[lane] = end;
    return { event, startPercent: percent(start), widthPercent: ((end - start) / span) * 100, lane };
  });

  const nowPercent = percent(minutesOnDay(now.toISOString(), timezone, todayKey));
  return {
    startHour,
    endHour,
    laneCount: Math.max(1, laneEnds.length),
    meetings,
    elapsedPercent: Math.min(100, Math.max(0, nowPercent)),
    isNowInside: nowPercent >= 0 && nowPercent < 100,
  };
}

export function isMeetingExcludedFromActive(status: string): boolean {
  return status === "skipped" || status === "done";
}

export function findActiveMeeting(
  events: CalendarEvent[],
  now: Date = new Date(),
): CalendarEvent | null {
  return (
    events.find((ev) => {
      if (isMeetingExcludedFromActive(ev.controlStatus)) return false;
      const start = new Date(ev.startsAt);
      const end = new Date(ev.endsAt);
      return now >= start && now <= end;
    }) ?? null
  );
}

export function findNextUpcomingMeeting(
  events: CalendarEvent[],
  now: Date = new Date(),
): CalendarEvent | null {
  return (
    events
      .filter((ev) => !isMeetingExcludedFromActive(ev.controlStatus) && new Date(ev.startsAt) > now)
      .sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime())[0] ?? null
  );
}

export function formatMeetingDuration(
  startsAt: string,
  endsAt: string,
  locale: string,
): string {
  const start = new Date(startsAt).getTime();
  const end = new Date(endsAt).getTime();
  const diffMinutes = Math.max(0, Math.round((end - start) / (1000 * 60)));
  if (diffMinutes < 60) {
    return getTranslator(locale)(($) => $.format.minutesShort, { minutes: diffMinutes });
  }
  const hours = Math.floor(diffMinutes / 60);
  const minutes = diffMinutes % 60;
  if (minutes === 0) {
    return getTranslator(locale)(($) => $.format.hoursShort, { hours });
  }
  return getTranslator(locale)(($) => $.format.hM, { hours, minutes });
}

export function formatTimeToMeeting(
  targetTime: string | Date,
  now: Date = new Date(),
  locale: string = "fa",
): string {
  const target = new Date(targetTime).getTime();
  const current = now.getTime();
  const diffMs = target - current;

  if (diffMs <= 0) {
    return getTranslator(locale)(($) => $.format.now);
  }

  const diffMinutes = Math.round(diffMs / (1000 * 60));

  if (diffMinutes < 1) {
    return getTranslator(locale)(($) => $.format.in1m);
  }

  if (diffMinutes < 60) {
    return getTranslator(locale)(($) => $.format.inM, { diffMinutes });
  }

  const hours = Math.floor(diffMinutes / 60);
  const minutes = diffMinutes % 60;

  if (minutes === 0) {
    return getTranslator(locale)(($) => $.format.inH, { hours });
  }

  return getTranslator(locale)(($) => $.format.inHM, { hours, minutes });
}

export function formatMeetingTimeRemaining(
  endsAt: string | Date,
  now: Date = new Date(),
  locale: string = "fa",
): string {
  const target = new Date(endsAt).getTime();
  const current = now.getTime();
  const diffMs = target - current;

  if (diffMs <= 0) {
    return getTranslator(locale)(($) => $.format.ended);
  }

  const diffMinutes = Math.round(diffMs / (1000 * 60));

  if (diffMinutes < 1) {
    return getTranslator(locale)(($) => $.format.n1mLeft);
  }

  if (diffMinutes < 60) {
    return getTranslator(locale)(($) => $.format.mLeft, { diffMinutes });
  }

  const hours = Math.floor(diffMinutes / 60);
  const minutes = diffMinutes % 60;

  if (minutes === 0) {
    return getTranslator(locale)(($) => $.format.hLeft, { hours });
  }

  return getTranslator(locale)(($) => $.format.hMLeft, { hours, minutes });
}

export function getLatestSyncConnection(
  connections: CalendarConnection[],
): CalendarConnection | null {
  const synced = connections.filter((c) => Boolean(c.lastSyncedAt));
  if (synced.length === 0) return null;
  return synced.reduce((latest, current) => {
    const latestTime = new Date(latest.lastSyncedAt!).getTime();
    const currentTime = new Date(current.lastSyncedAt!).getTime();
    return currentTime > latestTime ? current : latest;
  }, synced[0]);
}

export function isCalendarConnectionOverdue(
  conn: CalendarConnection,
  autoSyncMinutes: number,
  nowMs: number = Date.now(),
): boolean {
  if (autoSyncMinutes <= 0 || conn.isActive !== 1 || conn.calendarUrl === "local://ics") {
    return false;
  }
  if (!conn.lastSyncedAt) return true;
  const lastSyncMs = new Date(conn.lastSyncedAt).getTime();
  if (isNaN(lastSyncMs)) return true;
  return nowMs - lastSyncMs > autoSyncMinutes * 60 * 1000;
}

export function buildCalendarSyncTooltip(
  connections: CalendarConnection[],
  workspaceTimezone: string,
  locale?: string,
  calendarSystem: CalendarSystem = "gregorian",
  neverSyncedText: string = "Never synced",
  autoSyncMinutes?: number,
): string {
  if (connections.length === 0) return "";
  const lines: string[] = [];
  if (connections.length > 1) {
    lines.push(getTranslator(locale)(($) => $.format.calendarsLastSyncStatus));
  }
  const nowMs = Date.now();
  for (const conn of connections) {
    const isOverdue = autoSyncMinutes && autoSyncMinutes > 0
      ? isCalendarConnectionOverdue(conn, autoSyncMinutes, nowMs)
      : false;
    const syncStr = conn.lastSyncedAt
      ? formatInWorkspaceTimezone(conn.lastSyncedAt, workspaceTimezone, locale, calendarSystem)
      : neverSyncedText;
    const overdueSuffix = isOverdue
      ? (getTranslator(locale)(($) => $.format.outOfPeriodicSync))
      : "";
    lines.push(
      connections.length > 1
        ? `• ${conn.name}: ${syncStr}${overdueSuffix}`
        : `${conn.name}: ${syncStr}${overdueSuffix}`,
    );
  }
  return lines.join("\n");
}

export function parseAttendees(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed
        .map((item) => (typeof item === "string" ? item.trim() : ""))
        .filter(Boolean);
    }
  } catch {
    return raw
      .split(/[,;\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}


