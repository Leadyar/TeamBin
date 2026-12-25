import type { Translate } from "../../lib/i18n";

/** Weekdays in display order (Saturday first for the Jalali calendar), Sunday = 0. */
export function weekdayOptions(t: Translate, calendarSystem: "gregorian" | "jalali"): Array<{ day: number; label: string }> {
  if (calendarSystem === "jalali") {
    const labels = t(($) => $.calendar.weekdaysJalali, { returnObjects: true });
    return [6, 0, 1, 2, 3, 4, 5].map((day, index) => ({ day, label: labels[index] }));
  }
  const labels = t(($) => $.calendar.weekdays, { returnObjects: true });
  return [1, 2, 3, 4, 5, 6, 0].map((day) => ({ day, label: labels[day] }));
}

/** Weekday names for a schedule, in display order, e.g. "Sat, Sun". */
export function describeWorkingDays(days: number[], options: Array<{ day: number; label: string }>): string {
  return options
    .filter((option) => days.includes(option.day))
    .map((option) => option.label)
    .join(", ");
}

/** Every date key from `start` to `end`, both included; empty if reversed. At most 366 days. */
export function dateKeysBetween(start: string, end: string): string[] {
  const keys: string[] = [];
  const cursor = new Date(`${start}T12:00:00Z`);
  const last = new Date(`${end}T12:00:00Z`);
  if (Number.isNaN(cursor.getTime()) || Number.isNaN(last.getTime())) return keys;
  while (cursor <= last && keys.length < 366) {
    keys.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return keys;
}

/** Toggles a weekday, keeping the list sorted. */
export function toggleDay(days: number[], day: number): number[] {
  return days.includes(day) ? days.filter((d) => d !== day) : [...days, day].sort((a, b) => a - b);
}
