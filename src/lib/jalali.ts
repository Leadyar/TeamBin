import { intlLocale, getTranslator } from "./i18n";
import { cachedDateTimeFormat, cachedNumberFormat } from "./intlCache";
/**
 * Deterministic Solar Hijri (Jalali) calendar conversion utilities.
 * Uses integer arithmetic without external dependencies or browser ICU quirks.
 */

export type JalaliDate = {
  jy: number;
  jm: number; // 1..12
  jd: number; // 1..31
};

export type GregorianDate = {
  gy: number;
  gm: number; // 1..12
  gd: number; // 1..31
};

/** Month name (1-12) of the Solar Hijri calendar, from the active catalog. */
export function jalaliMonthName(locale: string | undefined, month: number): string {
  return getTranslator(locale)(($) => $.calendar.jalaliMonths, { returnObjects: true })[month - 1] ?? "";
}

/** Month name (1-12) of the Gregorian calendar, from the active catalog. */
export function gregorianMonthName(locale: string | undefined, month: number): string {
  return getTranslator(locale)(($) => $.calendar.gregorianMonths, { returnObjects: true })[month - 1] ?? "";
}

const GREGORIAN_MONTH_DAYS_CUMULATIVE = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];

/** Convert a Gregorian calendar date (year, month 1..12, day 1..31) to Solar Hijri (Jalali). */
export function gregorianToJalali(gyInput: number, gmInput: number, gdInput: number): JalaliDate {
  let gy = gyInput;
  const gm = gmInput;
  const gd = gdInput;

  const gy2 = gm > 2 ? gy + 1 : gy;
  let days =
    355666 +
    365 * gy +
    Math.floor((gy2 + 3) / 4) -
    Math.floor((gy2 + 99) / 100) +
    Math.floor((gy2 + 399) / 400) +
    gd +
    GREGORIAN_MONTH_DAYS_CUMULATIVE[gm - 1];

  let jy = -1595 + 33 * Math.floor(days / 12053);
  days %= 12053;
  jy += 4 * Math.floor(days / 1461);
  days %= 1461;

  if (days > 365) {
    jy += Math.floor((days - 1) / 365);
    days = (days - 1) % 365;
  }

  let jm: number;
  let jd: number;
  if (days < 186) {
    jm = 1 + Math.floor(days / 31);
    jd = 1 + (days % 31);
  } else {
    jm = 7 + Math.floor((days - 186) / 30);
    jd = 1 + ((days - 186) % 30);
  }

  return { jy, jm, jd };
}

/** Convert a Solar Hijri (Jalali) date (year, month 1..12, day 1..31) to Gregorian. */
export function jalaliToGregorian(jyInput: number, jmInput: number, jdInput: number): GregorianDate {
  const jy = jyInput + 1595;
  let days =
    -355668 +
    365 * jy +
    Math.floor(jy / 33) * 8 +
    Math.floor(((jy % 33) + 3) / 4) +
    jdInput +
    (jmInput < 7 ? (jmInput - 1) * 31 : (jmInput - 7) * 30 + 186);

  let gy = 400 * Math.floor(days / 146097);
  days %= 146097;

  if (days > 36524) {
    gy += 100 * Math.floor(--days / 36524);
    days %= 36524;
    if (days >= 365) days++;
  }

  gy += 4 * Math.floor(days / 1461);
  days %= 1461;

  if (days > 365) {
    gy += Math.floor((days - 1) / 365);
    days = (days - 1) % 365;
  }

  let gd = days + 1;
  const salA = [0, 31, (gy % 4 === 0 && gy % 100 !== 0) || gy % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  let gm = 1;
  while (gm <= 12 && gd > salA[gm]) {
    gd -= salA[gm];
    gm++;
  }

  return { gy, gm, gd };
}

/** Return true if the given Jalali year is a leap year. */
export function isJalaliLeapYear(jy: number): boolean {
  const nextStart = jalaliToGregorian(jy + 1, 1, 1);
  const start = jalaliToGregorian(jy, 1, 1);
  const ms =
    Date.UTC(nextStart.gy, nextStart.gm - 1, nextStart.gd) -
    Date.UTC(start.gy, start.gm - 1, start.gd);
  return Math.round(ms / 86_400_000) === 366;
}

/** Number of days in a Jalali month (1..12). */
export function jalaliMonthLength(jy: number, jm: number): number {
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  return isJalaliLeapYear(jy) ? 30 : 29;
}

/** Parse a canonical YYYY-MM-DD date key to its Jalali components. */
export function dateKeyToJalali(dateKey: string): JalaliDate {
  const [y, m, d] = dateKey.split("-").map(Number);
  return gregorianToJalali(y || 1970, m || 1, d || 1);
}

/** Convert Jalali year/month/day back to canonical ISO YYYY-MM-DD key. */
export function jalaliToDateKey(jy: number, jm: number, jd: number): string {
  const { gy, gm, gd } = jalaliToGregorian(jy, jm, jd);
  return `${gy}-${String(gm).padStart(2, "0")}-${String(gd).padStart(2, "0")}`;
}

/** Format a YYYY-MM-DD date key as localized human text in Gregorian or Jalali. */
export function formatDateKeyShort(
  dateKey: string,
  locale: "en" | "fa",
  calendarSystem: "gregorian" | "jalali",
): string {
  const [gy, gm, gd] = dateKey.split("-").map(Number);
  if (!gy || !gm || !gd) return dateKey;

  if (calendarSystem === "jalali") {
    const { jy, jm, jd } = gregorianToJalali(gy, gm, gd);
    const monthName = jalaliMonthName(locale, jm);
    const numFmt = cachedNumberFormat(intlLocale(locale), {
      useGrouping: false,
    });
    return `${numFmt.format(jd)} ${monthName} ${numFmt.format(jy)}`;
  }

  const dt = new Date(Date.UTC(gy, gm - 1, gd, 12, 0, 0));
  return cachedDateTimeFormat(`${intlLocale(locale)}-u-ca-gregory`, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(dt);
}

