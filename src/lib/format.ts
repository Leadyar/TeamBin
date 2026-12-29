import { gregorianToJalali, jalaliMonthName, jalaliToGregorian } from "./jalali";
import { getTranslator, i18n, intlLocale, translateValue } from "./i18n";
import { cachedDateTimeFormat, cachedNumberFormat } from "./intlCache";

export type CalendarSystem = "gregorian" | "jalali";

export type StructuredCommandError = {
  code: string;
  message: string;
  correlationId?: string;
};

/**
 * User-facing text for a failed command or thrown error, in the UI language.
 * Backend errors carry `code`, an English `message`, and for user-facing cases a
 * catalog `messageKey` with `params` (see src-tauri/src/error.rs).
 */
export function formatCommandError(reason: unknown, locale: string = i18n.language): string {
  if (typeof reason === "string") {
    return reason;
  }
  if (reason instanceof Error) {
    return reason.message;
  }
  if (reason && typeof reason === "object") {
    const obj = reason as Record<string, unknown>;
    const t = getTranslator(locale);
    const lookup = t as unknown as (key: string, options?: Record<string, unknown>) => string;
    if (typeof obj.messageKey === "string") {
      const params = { ...((obj.params as Record<string, string> | undefined) ?? {}) };
      if (params.entity) params.entity = translateValue(t, "errors.entities", params.entity);
      if (params.field) params.field = translateValue(t, "errors.fields", params.field);
      return lookup(obj.messageKey, { ...params, defaultValue: String(obj.message ?? "") });
    }
    if ("message" in obj && typeof obj.message === "string") {
      // Technical errors have no catalog message: English shows the detail; other
      // languages show a localized headline with the technical detail after it.
      if (locale !== "en" && typeof obj.code === "string") {
        const headline = translateValue(t, "errors.codes", obj.code, t(($) => $.errors.codes.unknown));
        return t(($) => $.errors.withDetail, { message: headline, detail: obj.message as string });
      }
      return obj.message;
    }
    if ("error" in obj && typeof obj.error === "string") {
      return obj.error;
    }
    try {
      const json = JSON.stringify(reason);
      if (json && json !== "{}") {
        return json;
      }
    } catch {
      // ignore
    }
  }
  return String(reason);
}

export function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

export function toLocalDateTimeInput(value: Date): string {
  if (!value || isNaN(value.getTime())) return "";
  const offset = value.getTimezoneOffset() * 60_000;
  return new Date(value.getTime() - offset).toISOString().slice(0, 16);
}

export function formatInWorkspaceTimezone(
  isoUtc: string,
  timezone: string,
  locale?: string,
  calendarSystem: CalendarSystem = "gregorian",
): string {
  if (!isoUtc) return "—";
  const dt = new Date(isoUtc);
  if (isNaN(dt.getTime())) return "—";
  const baseLocale = intlLocale(locale);
  const dateLocale = `${baseLocale}-u-ca-${calendarSystem === "jalali" ? "persian" : "gregory"}`;
  try {
    if (calendarSystem === "jalali") {
      // Use deterministic Jalali date conversion + Intl time in workspace timezone
      const dateKey = dateKeyInTimezone(isoUtc, timezone);
      const [gy, gm, gd] = dateKey.split("-").map(Number);
      const { jy, jm, jd } = gregorianToJalali(gy || 1970, gm || 1, gd || 1);
      const monthName = jalaliMonthName(locale, jm);
      const time = cachedDateTimeFormat(dateLocale, {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: timezone,
      }).format(dt);
      return getTranslator(locale)(($) => $.format.jalaliDateTime, { day: jd, month: monthName, year: jy, time });
    }
    return cachedDateTimeFormat(dateLocale, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: timezone,
    }).format(dt);
  } catch {
    return dt.toLocaleString(dateLocale);
  }
}

export function formatTimeInTimezone(
  isoUtc: string,
  timezone: string,
  locale?: string,
): string {
  const isFa = locale === "fa";
  const dateLocale = intlLocale(locale);
  const dt = new Date(isoUtc);
  try {
    return cachedDateTimeFormat(dateLocale, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: !isFa,
      timeZone: timezone,
    }).format(dt);
  } catch {
    return dt.toLocaleTimeString(dateLocale, { hour: "2-digit", minute: "2-digit" });
  }
}

export function formatMeetingTimeRange(
  startsAt: string,
  endsAt: string,
  allDay: boolean,
  timezone: string,
  locale?: string,
  calendarSystem: CalendarSystem = "gregorian",
): string {
  if (allDay) {
    return formatInWorkspaceTimezone(startsAt, timezone, locale, calendarSystem);
  }
  const startDateKey = dateKeyInTimezone(startsAt, timezone);
  const endDateKey = dateKeyInTimezone(endsAt, timezone);
  const startTime = formatTimeInTimezone(startsAt, timezone, locale);
  const endTime = formatTimeInTimezone(endsAt, timezone, locale);

  if (startDateKey === endDateKey) {
    if (calendarSystem === "jalali") {
      const [gy, gm, gd] = startDateKey.split("-").map(Number);
      const { jy, jm, jd } = gregorianToJalali(gy || 1970, gm || 1, gd || 1);
      const monthName = jalaliMonthName(locale, jm);
      const numFmt = cachedNumberFormat(intlLocale(locale), { useGrouping: false });
      const datePart = `${numFmt.format(jd)} ${monthName} ${numFmt.format(jy)}`;
      return getTranslator(locale)(($) => $.format.timeRangeOnDate, { datePart, startTime, endTime });
    }
    const dt = new Date(startsAt);
    const datePart = cachedDateTimeFormat(intlLocale(locale), {
      dateStyle: "medium",
      timeZone: timezone,
    }).format(dt);
    return getTranslator(locale)(($) => $.format.timeRangeOnDate, { datePart, startTime, endTime });
  }

  const startFormatted = formatInWorkspaceTimezone(startsAt, timezone, locale, calendarSystem);
  const endFormatted = formatInWorkspaceTimezone(endsAt, timezone, locale, calendarSystem);
  return getTranslator(locale)(($) => $.format.dateRange, { startFormatted, endFormatted });
}

export function dateKeyInTimezone(isoUtc: string, timezone: string): string {
  try {
    const parts = cachedDateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone: timezone,
    }).formatToParts(new Date(isoUtc));
    const y = parts.find((p) => p.type === "year")?.value ?? "1970";
    const m = parts.find((p) => p.type === "month")?.value ?? "01";
    const d = parts.find((p) => p.type === "day")?.value ?? "01";
    return `${y}-${m}-${d}`;
  } catch {
    return isoUtc.slice(0, 10);
  }
}

export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
}

export function modKeyLabel(): string {
  return isMacPlatform() ? "⌘" : "Ctrl+";
}

export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y || 1970, (m || 1) - 1, (d || 1) + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function startOfWeekDateKey(
  dateKey: string,
  calendarSystem: CalendarSystem = "gregorian",
): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1));
  const day = dt.getUTCDay(); // 0=Sun..6=Sat
  const diff =
    calendarSystem === "jalali"
      ? -((day + 1) % 7) // Jalali week starts Saturday
      : day === 0
        ? -6
        : 1 - day; // Gregorian week starts Monday
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

export function startOfMonthDateKey(
  dateKey: string,
  calendarSystem: CalendarSystem = "gregorian",
): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  if (calendarSystem === "jalali") {
    const { jy, jm } = gregorianToJalali(y || 1970, m || 1, d || 1);
    const { gy, gm, gd } = jalaliToGregorian(jy, jm, 1);
    return `${gy}-${String(gm).padStart(2, "0")}-${String(gd).padStart(2, "0")}`;
  }
  return `${y || 1970}-${String(m || 1).padStart(2, "0")}-01`;
}

/**
 * A calendar day without the time, in the workspace timezone: "Mar 7", or
 * the Jalali day and month name, with the year when `withYear` is set.
 */
export function formatDateInWorkspaceTimezone(
  isoUtc: string,
  timezone: string,
  locale?: string,
  calendarSystem: CalendarSystem = "gregorian",
  withYear = false,
): string {
  if (!isoUtc || isNaN(new Date(isoUtc).getTime())) return "—";
  const [y, m, d] = dateKeyInTimezone(isoUtc, timezone).split("-").map(Number);
  if (calendarSystem === "jalali") {
    const { jy, jm, jd } = gregorianToJalali(y || 1970, m || 1, d || 1);
    const numFmt = cachedNumberFormat(intlLocale(locale), { useGrouping: false });
    const day = `${numFmt.format(jd)} ${jalaliMonthName(locale, jm)}`;
    return withYear ? `${day} ${numFmt.format(jy)}` : day;
  }
  return cachedDateTimeFormat(`${intlLocale(locale)}-u-ca-gregory`, {
    month: "short",
    day: "numeric",
    ...(withYear ? { year: "numeric" as const } : {}),
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1, 12)));
}

export function formatDayHeading(
  dateKey: string,
  locale?: string,
  calendarSystem: CalendarSystem = "gregorian",
): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1, 12, 0, 0));

  if (calendarSystem === "jalali") {
    const { jm, jd } = gregorianToJalali(y || 1970, m || 1, d || 1);
    const weekday = cachedDateTimeFormat(intlLocale(locale), {
      weekday: "short",
      timeZone: "UTC",
    }).format(dt);
    const monthName = jalaliMonthName(locale, jm);
    const numFmt = cachedNumberFormat(intlLocale(locale), { useGrouping: false });
    return `${weekday} ${numFmt.format(jd)} ${monthName}`;
  }

  const dateLocale = `${intlLocale(locale)}-u-ca-gregory`;
  return cachedDateTimeFormat(dateLocale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(dt);
}

/** The day as a title, without the year. `formatTodayHeaderDate` has it in full. */
export function formatTodayTitle(
  dateKey: string,
  locale?: string,
  calendarSystem: CalendarSystem = "gregorian",
): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1, 12, 0, 0));
  if (calendarSystem === "jalali") {
    const { jm, jd } = gregorianToJalali(y || 1970, m || 1, d || 1);
    const weekday = cachedDateTimeFormat(intlLocale(locale), { weekday: "long", timeZone: "UTC" }).format(dt);
    return `${weekday} ${cachedNumberFormat(intlLocale(locale)).format(jd)} ${jalaliMonthName(locale, jm)}`;
  }
  return cachedDateTimeFormat(`${intlLocale(locale)}-u-ca-gregory`, {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(dt);
}

export function formatTodayHeaderDate(
  dateKey: string,
  locale?: string,
  calendarSystem: CalendarSystem = "gregorian",
): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1, 12, 0, 0));

  if (calendarSystem === "jalali") {
    const { jy, jm, jd } = gregorianToJalali(y || 1970, m || 1, d || 1);
    const weekday = cachedDateTimeFormat(intlLocale(locale), {
      weekday: "short",
      timeZone: "UTC",
    }).format(dt);
    const monthName = jalaliMonthName(locale, jm);
    const numFmt = cachedNumberFormat(intlLocale(locale), { useGrouping: false });
    const jalaliPart = `${weekday} ${numFmt.format(jd)} ${monthName} ${numFmt.format(jy)}`;
    const gregorianPart = cachedDateTimeFormat("en-US-u-ca-gregory", {
      year: "numeric",
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    }).format(dt);
    return `${jalaliPart} (${gregorianPart})`;
  }

  const dateLocale = `${intlLocale(locale)}-u-ca-gregory`;
  return cachedDateTimeFormat(dateLocale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(dt);
}

export function dateKeyToDueIso(dateKey: string, hour = 17, minute = 0): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const local = new Date(y || 1970, (m || 1) - 1, d || 1, hour, minute, 0, 0);
  return local.toISOString();
}

export function nextMondayDateKey(fromDateKey: string): string {
  const [y, m, d] = fromDateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1));
  const day = dt.getUTCDay();
  const offset = day === 0 ? 1 : 8 - day;
  dt.setUTCDate(dt.getUTCDate() + offset);
  return dt.toISOString().slice(0, 10);
}

export function localDateTimeToIso(localStr: string): string {
  if (!localStr) return new Date().toISOString();
  const d = new Date(localStr);
  if (isNaN(d.getTime())) return new Date().toISOString();
  return d.toISOString();
}

export function formatDurationHuman(
  startIso?: string | null,
  endIso?: string | null,
  locale?: string,
): string {
  if (!startIso || !endIso) return "";
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  if (isNaN(start) || isNaN(end) || end < start) return "";

  const diffMs = end - start;
  const diffSec = Math.floor(diffMs / 1000);
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const minutes = Math.floor((diffSec % 3600) / 60);

  const t = getTranslator(locale);
  const parts: string[] = [];
  if (days > 0) {
    parts.push(t(($) => $.format.daysShort, { days }));
  }
  if (hours > 0) {
    parts.push(t(($) => $.format.hoursShort, { hours }));
  }
  if (minutes > 0 || parts.length === 0) {
    parts.push(t(($) => $.format.minutesShort, { minutes }));
  }

  return parts.join(t(($) => $.format.durationPartSeparator));
}


