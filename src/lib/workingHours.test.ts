import { describe, expect, it } from "vitest";
import {
  getCalendarWeekdayOrder,
  getVisibleCalendarWeekdays,
  isWithinWorkingHours,
  timeStringToMinutes,
  calculateWorkingDurationHours,
  getTaskTransitionDurations,
  calculateWeeklyWorkingMinutes,
  formatWeeklyWorkingHours,
  type WorkingHoursConfig,
} from "./workingHours";

describe("calendar weekday visibility", () => {
  const config: WorkingHoursConfig = {
    enabled: true,
    startHour: "09:00",
    endHour: "18:00",
    workingDays: [6, 0, 1, 2, 3],
  };

  it("keeps configured days in the calendar's week order", () => {
    expect(getCalendarWeekdayOrder("gregorian")).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(getVisibleCalendarWeekdays(config, "gregorian")).toEqual([0, 1, 2, 3, 6]);
    expect(getVisibleCalendarWeekdays(config, "jalali")).toEqual([6, 0, 1, 2, 3]);
  });

  it("shows every weekday when schedule restrictions are disabled", () => {
    expect(getVisibleCalendarWeekdays({ ...config, enabled: false }, "jalali")).toEqual(
      [6, 0, 1, 2, 3, 4, 5],
    );
  });
});

describe("timeStringToMinutes", () => {
  it("converts HH:mm correctly", () => {
    expect(timeStringToMinutes("09:00")).toBe(540);
    expect(timeStringToMinutes("18:30")).toBe(1110);
    expect(timeStringToMinutes("00:00")).toBe(0);
    expect(timeStringToMinutes("23:59")).toBe(1439);
  });
});

describe("isWithinWorkingHours", () => {
  const config: WorkingHoursConfig = {
    enabled: true,
    startHour: "09:00",
    endHour: "18:00",
    // Saturday (6) through Wednesday (3)
    workingDays: [6, 0, 1, 2, 3],
  };

  it("always returns true if config.enabled is false", () => {
    const disabledConfig = { ...config, enabled: false };
    // Friday at midnight
    const fridayNight = new Date("2026-11-13T23:00:00Z");
    expect(isWithinWorkingHours(fridayNight, "Asia/Tehran", disabledConfig)).toBe(true);
  });

  it("returns true on working day during work hours", () => {
    // 2026-11-14 is Saturday in Tehran (+03:30).
    // 07:00 UTC = 10:30 Tehran time -> should be inside 09:00 - 18:00
    const saturdayMorning = new Date("2026-11-14T07:00:00Z");
    expect(isWithinWorkingHours(saturdayMorning, "Asia/Tehran", config)).toBe(true);
  });

  it("returns false on working day before start hour", () => {
    // 04:00 UTC = 07:30 Tehran time -> before 09:00
    const saturdayEarly = new Date("2026-11-14T04:00:00Z");
    expect(isWithinWorkingHours(saturdayEarly, "Asia/Tehran", config)).toBe(false);
  });

  it("returns false on working day after end hour", () => {
    // 16:00 UTC = 19:30 Tehran time -> after 18:00
    const saturdayEvening = new Date("2026-11-14T16:00:00Z");
    expect(isWithinWorkingHours(saturdayEvening, "Asia/Tehran", config)).toBe(false);
  });

  it("returns false on non-working day (e.g. Friday in Tehran)", () => {
    // 2026-11-13 is Friday in Tehran
    // 07:00 UTC = 10:30 Tehran time
    const fridayMidday = new Date("2026-11-13T07:00:00Z");
    expect(isWithinWorkingHours(fridayMidday, "Asia/Tehran", config)).toBe(false);
  });

  it("returns false on Thursday (day 4) if not in workingDays", () => {
    // 2026-11-12 is Thursday in Tehran
    // 07:00 UTC = 10:30 Tehran time
    const thursdayMidday = new Date("2026-11-12T07:00:00Z");
    expect(isWithinWorkingHours(thursdayMidday, "Asia/Tehran", config)).toBe(false);
  });

  it("supports overnight shift config (e.g. 22:00 to 06:00)", () => {
    const nightShiftConfig: WorkingHoursConfig = {
      enabled: true,
      startHour: "22:00",
      endHour: "06:00",
      workingDays: [6, 0, 1, 2, 3],
    };
    // 2026-11-14 (Sat) 20:00 UTC = 23:30 Tehran -> inside night shift
    const satLate = new Date("2026-11-14T20:00:00Z");
    expect(isWithinWorkingHours(satLate, "Asia/Tehran", nightShiftConfig)).toBe(true);

    // 2026-11-14 (Sat) 08:00 UTC = 11:30 Tehran -> outside night shift
    const satMidday = new Date("2026-11-14T08:00:00Z");
    expect(isWithinWorkingHours(satMidday, "Asia/Tehran", nightShiftConfig)).toBe(false);
  });
});

describe("calculateWorkingDurationHours", () => {
  const config: WorkingHoursConfig = {
    enabled: true,
    startHour: "09:00",
    endHour: "18:00",
    workingDays: [6, 0, 1, 2, 3], // Sat, Sun, Mon, Tue, Wed
  };

  it("calculates working hours within the same working day", () => {
    // 2026-11-14 is Saturday in Tehran (+03:30)
    // 06:30 UTC = 10:00 Tehran. 08:30 UTC = 12:00 Tehran -> 2 hours
    const start = "2026-11-14T06:30:00Z";
    const end = "2026-11-14T08:30:00Z";
    expect(calculateWorkingDurationHours(start, end, "Asia/Tehran", config)).toBe(2);
  });

  it("clips duration to work start and end hours", () => {
    // 04:30 UTC = 08:00 Tehran (before 09:00 start). 15:30 UTC = 19:00 Tehran (after 18:00 end)
    // Total working hours on that day should be 9 hours (09:00 to 18:00)
    const start = "2026-11-14T04:30:00Z";
    const end = "2026-11-14T15:30:00Z";
    expect(calculateWorkingDurationHours(start, end, "Asia/Tehran", config)).toBe(9);
  });

  it("skips non-working days (Thursday and Friday)", () => {
    // 2026-11-11 is Wednesday. 13:30 UTC = 17:00 Tehran (1 hr left in workday: 17:00-18:00)
    // 2026-11-12 is Thursday (off-day)
    // 2026-11-13 is Friday (off-day)
    // 2026-11-14 is Saturday. 07:30 UTC = 11:00 Tehran (2 hrs: 09:00-11:00)
    // Total working hours = 1 + 2 = 3 hours!
    const wednesdayEvening = "2026-11-11T13:30:00Z";
    const saturdayMorning = "2026-11-14T07:30:00Z";
    expect(calculateWorkingDurationHours(wednesdayEvening, saturdayMorning, "Asia/Tehran", config)).toBe(3);
  });

  it("returns null when start or end is missing", () => {
    expect(calculateWorkingDurationHours(null, "2026-11-14T10:00:00Z")).toBeNull();
    expect(calculateWorkingDurationHours("2026-11-14T10:00:00Z", null)).toBeNull();
  });
});

describe("getTaskTransitionDurations", () => {
  const config: WorkingHoursConfig = {
    enabled: true,
    startHour: "09:00",
    endHour: "18:00",
    workingDays: [6, 0, 1, 2, 3],
  };

  it("extracts all three durations correctly", () => {
    const task = {
      createdAt: "2026-11-14T05:30:00Z", // 09:00 Tehran
      startAt: "2026-11-14T07:30:00Z",   // 11:00 Tehran (2h lead to dev)
      readyAt: "2026-11-14T11:30:00Z",   // 15:00 Tehran (4h dev time)
      completedAt: "2026-11-14T12:30:00Z", // 16:00 Tehran (1h deploy time)
      executionStatus: "completed",
    };

    const durations = getTaskTransitionDurations(task, "Asia/Tehran", config);
    expect(durations.leadToDevHours).toBe(2);
    expect(durations.devTimeHours).toBe(4);
    expect(durations.deployTimeHours).toBe(1);
  });
});

describe("weekly working hours calculation and formatting", () => {
  it("calculates weekly working minutes for 5 days of 10 hours", () => {
    const config: WorkingHoursConfig = {
      enabled: true,
      startHour: "09:00",
      endHour: "19:00",
      workingDays: [6, 0, 1, 2, 3], // 5 days
    };
    expect(calculateWeeklyWorkingMinutes(config)).toBe(50 * 60);
    expect(formatWeeklyWorkingHours(config, "fa")).toBe("50 ساعت");
    expect(formatWeeklyWorkingHours(config, "en")).toBe("50 hours");
  });

  it("handles fractional hours with minutes correctly", () => {
    const config: WorkingHoursConfig = {
      enabled: true,
      startHour: "09:00",
      endHour: "17:30", // 8.5 hours
      workingDays: [6, 0, 1, 2, 3], // 5 days -> 42h 30m
    };
    expect(calculateWeeklyWorkingMinutes(config)).toBe(42 * 60 + 30);
    expect(formatWeeklyWorkingHours(config, "fa")).toBe("42 ساعت و 30 دقیقه");
    expect(formatWeeklyWorkingHours(config, "en")).toBe("42h 30m");
  });

  it("returns 0 for empty working days or invalid hour ranges", () => {
    const noDays: WorkingHoursConfig = {
      enabled: true,
      startHour: "09:00",
      endHour: "18:00",
      workingDays: [],
    };
    expect(calculateWeeklyWorkingMinutes(noDays)).toBe(0);
    expect(formatWeeklyWorkingHours(noDays, "fa")).toBe("0 ساعت");

    const invertedHours: WorkingHoursConfig = {
      enabled: true,
      startHour: "19:00",
      endHour: "09:00",
      workingDays: [6, 0, 1, 2, 3],
    };
    expect(calculateWeeklyWorkingMinutes(invertedHours)).toBe(0);
    expect(formatWeeklyWorkingHours(invertedHours, "fa")).toBe("0 ساعت");
  });
});

