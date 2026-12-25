import { getCalendarWeekdayOrder } from "../../lib/workingHours";

/**
 * The calendar week containing `now`, shifted by `offsetWeeks`, in local time.
 * Weeks start on the calendar grid's first weekday: Saturday for Jalali,
 * Sunday for Gregorian. The end is exclusive (midnight after the last day).
 */
export function calendarWeekRange(
  now: Date,
  calendarSystem: "gregorian" | "jalali",
  offsetWeeks = 0,
): { start: Date; end: Date } {
  const firstWeekday = getCalendarWeekdayOrder(calendarSystem)[0];
  const daysSinceStart = (now.getDay() - firstWeekday + 7) % 7;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysSinceStart + offsetWeeks * 7);
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
  return { start, end };
}
