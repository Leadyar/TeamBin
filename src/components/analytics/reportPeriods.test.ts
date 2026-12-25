import { describe, expect, it } from "vitest";
import { calendarWeekRange } from "./reportPeriods";

/** Compares a Date to local calendar parts, so the assertions do not depend on the machine's timezone. */
function expectLocal(date: Date, year: number, month: number, day: number, hours = 0) {
  expect([date.getFullYear(), date.getMonth(), date.getDate(), date.getHours()]).toEqual([
    year,
    month,
    day,
    hours,
  ]);
}

describe("calendarWeekRange", () => {
  it("starts a Jalali week on Saturday", () => {
    const { start, end } = calendarWeekRange(new Date(2026, 11, 9, 15), "jalali");
    expectLocal(start, 2026, 11, 5);
    expectLocal(end, 2026, 11, 12);
  });

  it("starts a Gregorian week on Sunday", () => {
    const { start, end } = calendarWeekRange(new Date(2026, 11, 9, 15), "gregorian");
    expectLocal(start, 2026, 11, 6);
    expectLocal(end, 2026, 11, 13);
  });

  it("keeps a Saturday in its own Jalali week", () => {
    const { start } = calendarWeekRange(new Date(2026, 11, 12, 10), "jalali");
    expectLocal(start, 2026, 11, 12);
  });

  it("shifts back one week with offsetWeeks = -1", () => {
    const { start, end } = calendarWeekRange(new Date(2026, 11, 9, 15), "jalali", -1);
    expectLocal(start, 2026, 10, 28);
    expectLocal(end, 2026, 11, 5);
  });

  it("crosses the year boundary for a Gregorian week", () => {
    const { start, end } = calendarWeekRange(new Date(2027, 0, 1, 9), "gregorian");
    expectLocal(start, 2026, 11, 27);
    expectLocal(end, 2027, 0, 3);
  });
});
