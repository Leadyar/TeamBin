import { describe, expect, it } from "vitest";
import {
  buildDayRibbon,
  filterActiveConnectionEvents,
  filterTodayEvents,
  findActiveMeeting,
  findNextUpcomingMeeting,
  formatMeetingDuration,
  formatTimeToMeeting,
  formatMeetingTimeRemaining,
  getLatestSyncConnection,
  buildCalendarSyncTooltip,
  isCalendarConnectionOverdue,
  isMeetingExcludedFromActive,
  parseAttendees,
} from "./timeline";
import { formatMeetingTimeRange } from "./format";
import type { CalendarConnection, CalendarEvent } from "./tauri/calendars";

const sampleEvent = (
  id: string,
  startsAt: string,
  endsAt: string,
  title: string = `Meeting ${id}`,
): CalendarEvent => ({
  id,
  workspaceId: "ws-1",
  connectionId: "conn-1",
  externalUid: `uid-${id}`,
  title,
  description: "Test description",
  location: "Room 101",
  meetingUrl: "https://meet.google.com/xyz",
  startsAt,
  endsAt,
  allDay: 0,
  organizer: "lead@company.com",
  controlStatus: "planned",
  linkedTaskId: null,
  notes: null,
  createdAt: "2026-11-14T08:00:00Z",
  isRecurring: 0,
  attendees: null,
});

describe("filterTodayEvents", () => {
  const workspaceTimezone = "Asia/Tehran";
  const todayKey = "2026-11-14";

  it("filters and sorts events belonging to today in Asia/Tehran", () => {
    // 2026-11-14 in Tehran (+03:30):
    // 08:00 UTC = 11:30 Tehran (Today)
    // 06:00 UTC = 09:30 Tehran (Today)
    // 2026-11-13 18:00 UTC = 2026-11-13 21:30 Tehran (Yesterday)
    // 2026-11-15 05:00 UTC = 2026-11-15 08:30 Tehran (Tomorrow)
    const ev1 = sampleEvent("1", "2026-11-14T08:00:00Z", "2026-11-14T09:00:00Z", "Event 1");
    const ev2 = sampleEvent("2", "2026-11-14T06:00:00Z", "2026-11-14T07:00:00Z", "Event 2");
    const evPast = sampleEvent("past", "2026-11-13T18:00:00Z", "2026-11-13T19:00:00Z", "Past Event");
    const evFuture = sampleEvent("future", "2026-11-15T05:00:00Z", "2026-11-15T06:00:00Z", "Future Event");

    const result = filterTodayEvents(
      [ev1, evFuture, evPast, ev2],
      workspaceTimezone,
      todayKey,
    );

    expect(result).toHaveLength(2);
    // Chronological order: ev2 (06:00 UTC) before ev1 (08:00 UTC)
    expect(result[0].id).toBe("2");
    expect(result[1].id).toBe("1");
  });

  it("includes multi-day events that span today", () => {
    const multiDay = sampleEvent(
      "multi",
      "2026-11-13T10:00:00Z",
      "2026-11-15T18:00:00Z",
      "Hackathon",
    );
    const result = filterTodayEvents([multiDay], workspaceTimezone, todayKey);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("multi");
  });

  it("handles UTC-to-local timezone day boundary correctly", () => {
    // 2026-11-13 21:30 UTC is 2026-11-14 01:00 AM in Asia/Tehran (+03:30)
    const lateUtcEarlyTehran = sampleEvent(
      "late-night",
      "2026-11-13T21:30:00Z",
      "2026-11-13T22:30:00Z",
    );
    const result = filterTodayEvents([lateUtcEarlyTehran], workspaceTimezone, todayKey);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("late-night");
  });
});

describe("formatMeetingDuration", () => {
  it("formats durations under 1 hour", () => {
    const start = "2026-11-14T10:00:00Z";
    const end = "2026-11-14T10:45:00Z";
    expect(formatMeetingDuration(start, end, "fa")).toBe("۴۵ دقیقه");
    expect(formatMeetingDuration(start, end, "en")).toBe("45m");
  });

  it("formats exact hours", () => {
    const start = "2026-11-14T10:00:00Z";
    const end = "2026-11-14T12:00:00Z";
    expect(formatMeetingDuration(start, end, "fa")).toBe("۲ ساعت");
    expect(formatMeetingDuration(start, end, "en")).toBe("2h");
  });

  it("formats hours and minutes", () => {
    const start = "2026-11-14T10:00:00Z";
    const end = "2026-11-14T11:30:00Z";
    expect(formatMeetingDuration(start, end, "fa")).toBe("۱ ساعت و ۳۰ دقیقه");
    expect(formatMeetingDuration(start, end, "en")).toBe("1h 30m");
  });
});

describe("formatMeetingTimeRange", () => {
  const tz = "Asia/Tehran";

  it("formats same-day meeting cleanly with date and start-to-end times in Jalali", () => {
    // 2026-11-14 11:30 UTC = 15:00 Tehran (23 Aban 1405)
    // 2026-11-14 12:30 UTC = 16:00 Tehran
    const start = "2026-11-14T11:30:00Z";
    const end = "2026-11-14T12:30:00Z";
    const formattedFa = formatMeetingTimeRange(start, end, false, tz, "fa", "jalali");
    expect(formattedFa).toContain("۲۳ آبان ۱۴۰۵");
    expect(formattedFa).toContain("۱۵:۰۰ تا ۱۶:۰۰");
  });

  it("handles allDay events", () => {
    const start = "2026-11-14T00:00:00Z";
    const end = "2026-11-14T23:59:59Z";
    const formatted = formatMeetingTimeRange(start, end, true, tz, "fa", "jalali");
    expect(formatted).toContain("۲۳ آبان ۱۴۰۵");
  });
});

describe("getLatestSyncConnection", () => {
  const sampleConn = (id: string, name: string, lastSyncedAt: string | null): CalendarConnection => ({
    id,
    workspaceId: "ws-1",
    name,
    provider: "ics",
    calendarUrl: "https://calendar.example.com/feed.ics",
    color: "#6366f1",
    isActive: 1,
    lastSyncedAt,
    createdAt: "2026-11-01T00:00:00Z",
  });

  it("returns null when no connections exist or none have synced", () => {
    expect(getLatestSyncConnection([])).toBeNull();
    expect(
      getLatestSyncConnection([
        sampleConn("c1", "Personal", null),
        sampleConn("c2", "Work", null),
      ]),
    ).toBeNull();
  });

  it("returns the single connection if only one is synced", () => {
    const c1 = sampleConn("c1", "Work", "2026-11-14T08:00:00Z");
    const c2 = sampleConn("c2", "Personal", null);
    expect(getLatestSyncConnection([c1, c2])).toEqual(c1);
  });

  it("returns the most recently synced connection among multiple", () => {
    const c1 = sampleConn("c1", "Work", "2026-11-14T08:00:00Z");
    const c2 = sampleConn("c2", "Main Calendar", "2026-11-14T11:45:00Z");
    const c3 = sampleConn("c3", "Tech", "2026-11-14T10:15:00Z");
    expect(getLatestSyncConnection([c1, c2, c3])).toEqual(c2);
  });
});

describe("buildCalendarSyncTooltip", () => {
  const sampleConn = (id: string, name: string, lastSyncedAt: string | null): CalendarConnection => ({
    id,
    workspaceId: "ws-1",
    name,
    provider: "ics",
    calendarUrl: "https://calendar.example.com/feed.ics",
    color: "#6366f1",
    isActive: 1,
    lastSyncedAt,
    createdAt: "2026-11-01T00:00:00Z",
  });

  const tz = "Asia/Tehran";

  it("returns empty string when no connections exist", () => {
    expect(buildCalendarSyncTooltip([], tz, "fa", "jalali", "همگام‌سازی نشده")).toBe("");
  });

  it("formats single connection without bullet points", () => {
    const conn = sampleConn("c1", "Main Calendar", "2026-11-14T08:15:00Z");
    const tooltip = buildCalendarSyncTooltip([conn], tz, "fa", "jalali", "همگام‌سازی نشده");
    expect(tooltip).toBe("Main Calendar: ۲۳ آبان ۱۴۰۵، ۱۱:۴۵");
  });

  it("formats single unsynced connection cleanly", () => {
    const conn = sampleConn("c1", "Main Calendar", null);
    const tooltip = buildCalendarSyncTooltip([conn], tz, "fa", "jalali", "همگام‌سازی نشده");
    expect(tooltip).toBe("Main Calendar: همگام‌سازی نشده");
  });

  it("formats multiple connections with header and bullet points", () => {
    const c1 = sampleConn("c1", "کاری", "2026-11-14T08:15:00Z");
    const c2 = sampleConn("c2", "شخصی", null);
    const tooltip = buildCalendarSyncTooltip([c1, c2], tz, "fa", "jalali", "همگام‌سازی نشده");
    const lines = tooltip.split("\n");
    expect(lines[0]).toBe("وضعیت آخرین همگام‌سازی تقویم‌ها:");
    expect(lines[1]).toBe("• کاری: ۲۳ آبان ۱۴۰۵، ۱۱:۴۵");
    expect(lines[2]).toBe("• شخصی: همگام‌سازی نشده");
  });

  it("marks overdue connections in tooltip when autoSyncMinutes is provided", () => {
    const overdueConn = sampleConn("c1", "Exchange", new Date(Date.now() - 30 * 60 * 1000).toISOString());
    const tooltip = buildCalendarSyncTooltip([overdueConn], tz, "fa", "jalali", "همگام‌سازی نشده", 15);
    expect(tooltip).toContain("خارج از همگام‌سازی دوره‌ای");
  });
});

describe("isCalendarConnectionOverdue", () => {
  const sample = (
    lastSyncedAt: string | null,
    calendarUrl: string = "https://cal.example.com",
    isActive: number = 1,
  ): CalendarConnection => ({
    id: "c1",
    workspaceId: "ws-1",
    name: "Test Cal",
    provider: "ics",
    calendarUrl,
    color: "#0d9488",
    isActive,
    lastSyncedAt,
    createdAt: "2026-11-01T00:00:00Z",
  });

  it("returns false if autoSyncMinutes is 0 or negative", () => {
    const conn = sample("2026-11-01T00:00:00Z");
    expect(isCalendarConnectionOverdue(conn, 0)).toBe(false);
    expect(isCalendarConnectionOverdue(conn, -1)).toBe(false);
  });

  it("returns false for local file ics or disabled calendars", () => {
    const local = sample(null, "local://ics", 1);
    expect(isCalendarConnectionOverdue(local, 15)).toBe(false);

    const inactive = sample(null, "https://remote.ics", 0);
    expect(isCalendarConnectionOverdue(inactive, 15)).toBe(false);
  });

  it("returns true for remote active calendar that never synced", () => {
    const neverSynced = sample(null, "https://remote.ics", 1);
    expect(isCalendarConnectionOverdue(neverSynced, 15)).toBe(true);
  });

  it("returns false when last sync is within the auto-sync interval", () => {
    const nowMs = 1700000000000;
    const recentSync = new Date(nowMs - 5 * 60 * 1000).toISOString();
    const conn = sample(recentSync, "https://remote.ics", 1);
    expect(isCalendarConnectionOverdue(conn, 15, nowMs)).toBe(false);
  });

  it("returns true when last sync is past the auto-sync interval", () => {
    const nowMs = 1700000000000;
    const overdueSync = new Date(nowMs - 20 * 60 * 1000).toISOString();
    const conn = sample(overdueSync, "https://remote.ics", 1);
    expect(isCalendarConnectionOverdue(conn, 15, nowMs)).toBe(true);
  });
});

describe("formatTimeToMeeting", () => {
  const baseNow = new Date("2026-11-14T10:00:00Z");

  it("returns now/هم‌اکنون when meeting is right now or in the past", () => {
    expect(formatTimeToMeeting("2026-11-14T10:00:00Z", baseNow, "fa")).toBe("هم‌اکنون");
    expect(formatTimeToMeeting("2026-11-14T09:59:00Z", baseNow, "en")).toBe("now");
  });

  it("returns < 1 minute when starts in less than 60 seconds", () => {
    const target = new Date("2026-11-14T10:00:20Z");
    expect(formatTimeToMeeting(target, baseNow, "fa")).toBe("کمتر از ۱ دقیقه دیگر");
    expect(formatTimeToMeeting(target, baseNow, "en")).toBe("in < 1m");
  });

  it("formats minutes remaining", () => {
    const target = new Date("2026-11-14T10:25:00Z");
    expect(formatTimeToMeeting(target, baseNow, "fa")).toBe("۲۵ دقیقه دیگر");
    expect(formatTimeToMeeting(target, baseNow, "en")).toBe("in 25m");
  });

  it("formats exact hours remaining", () => {
    const target = new Date("2026-11-14T12:00:00Z");
    expect(formatTimeToMeeting(target, baseNow, "fa")).toBe("۲ ساعت دیگر");
    expect(formatTimeToMeeting(target, baseNow, "en")).toBe("in 2h");
  });

  it("formats hours and minutes remaining", () => {
    const target = new Date("2026-11-14T11:35:00Z");
    expect(formatTimeToMeeting(target, baseNow, "fa")).toBe("۱ ساعت و ۳۵ دقیقه دیگر");
    expect(formatTimeToMeeting(target, baseNow, "en")).toBe("in 1h 35m");
  });
});

describe("formatMeetingTimeRemaining", () => {
  const baseNow = new Date("2026-11-14T10:00:00Z");

  it("returns ended when past end time", () => {
    expect(formatMeetingTimeRemaining("2026-11-14T09:55:00Z", baseNow, "fa")).toBe("پایان‌یافته");
    expect(formatMeetingTimeRemaining("2026-11-14T09:55:00Z", baseNow, "en")).toBe("ended");
  });

  it("formats minutes left until meeting end", () => {
    const end = new Date("2026-11-14T10:15:00Z");
    expect(formatMeetingTimeRemaining(end, baseNow, "fa")).toBe("۱۵ دقیقه تا پایان");
    expect(formatMeetingTimeRemaining(end, baseNow, "en")).toBe("15m left");
  });

  it("formats hours and minutes left", () => {
    const end = new Date("2026-11-14T11:20:00Z");
    expect(formatMeetingTimeRemaining(end, baseNow, "fa")).toBe("۱ ساعت و ۲۰ دقیقه تا پایان");
    expect(formatMeetingTimeRemaining(end, baseNow, "en")).toBe("1h 20m left");
  });
});

describe("parseAttendees", () => {
  it("parses JSON attendee array", () => {
    const raw = JSON.stringify(["Sara Nouri", "Ali Mohammadi", "Reza Hosseini"]);
    expect(parseAttendees(raw)).toEqual(["Sara Nouri", "Ali Mohammadi", "Reza Hosseini"]);
  });

  it("handles empty or null raw strings", () => {
    expect(parseAttendees(null)).toEqual([]);
    expect(parseAttendees(undefined)).toEqual([]);
    expect(parseAttendees("")).toEqual([]);
  });

  it("falls back to comma separated list", () => {
    expect(parseAttendees("Sara Nouri, Ali Mohammadi")).toEqual(["Sara Nouri", "Ali Mohammadi"]);
  });
});

describe("findActiveMeeting & findNextUpcomingMeeting", () => {
  const now = new Date("2026-11-15T11:15:00Z");

  it("identifies active meeting happening now when planned", () => {
    const ev = {
      ...sampleEvent("1", "2026-11-15T11:00:00Z", "2026-11-15T11:30:00Z", "Team Daily"),
      controlStatus: "planned" as const,
    };
    expect(findActiveMeeting([ev], now)).toEqual(ev);
  });

  it("does not treat cancelled/skipped meeting as active (happening now)", () => {
    const ev = {
      ...sampleEvent("1", "2026-11-15T11:00:00Z", "2026-11-15T11:30:00Z", "Team Daily"),
      controlStatus: "skipped" as const,
    };
    expect(findActiveMeeting([ev], now)).toBeNull();
    expect(isMeetingExcludedFromActive("skipped")).toBe(true);
  });

  it("does not treat done meeting as active", () => {
    const ev = {
      ...sampleEvent("1", "2026-11-15T11:00:00Z", "2026-11-15T11:30:00Z", "Team Daily"),
      controlStatus: "done" as const,
    };
    expect(findActiveMeeting([ev], now)).toBeNull();
    expect(isMeetingExcludedFromActive("done")).toBe(true);
  });

  it("does not pick cancelled/skipped meeting as next upcoming meeting", () => {
    const skippedEv = {
      ...sampleEvent("1", "2026-11-15T12:00:00Z", "2026-11-15T12:30:00Z", "Skipped Meeting"),
      controlStatus: "skipped" as const,
    };
    const validEv = {
      ...sampleEvent("2", "2026-11-15T13:00:00Z", "2026-11-15T13:30:00Z", "Valid Meeting"),
      controlStatus: "attending" as const,
    };
    expect(findNextUpcomingMeeting([skippedEv, validEv], now)).toEqual(validEv);
  });
});

describe("buildDayRibbon", () => {
  const tz = "Asia/Tehran"; // +03:30
  const todayKey = "2026-11-14";
  const hours = { enabled: true, startHour: "09:00", endHour: "19:00", workingDays: [6] };
  // 14:00 in Tehran: half of a 09:00-19:00 day
  const now = new Date("2026-11-14T10:30:00Z");
  const build = (events: CalendarEvent[], config = hours, at = now) =>
    buildDayRibbon(events, config, tz, todayKey, at);

  it("places meetings and the current time on the working hours of the workspace", () => {
    // 10:00-11:00 in Tehran
    const ribbon = build([sampleEvent("1", "2026-11-14T06:30:00Z", "2026-11-14T07:30:00Z")]);
    expect(ribbon).toMatchObject({ startHour: 9, endHour: 19, laneCount: 1, elapsedPercent: 50, isNowInside: true });
    expect(ribbon.meetings[0]).toMatchObject({ startPercent: 10, widthPercent: 10, lane: 0 });
  });

  it("gives overlapping meetings their own lanes and reuses a lane once it is free", () => {
    const ribbon = build([
      sampleEvent("a", "2026-11-14T06:30:00Z", "2026-11-14T07:30:00Z"),
      sampleEvent("b", "2026-11-14T07:00:00Z", "2026-11-14T08:00:00Z"),
      sampleEvent("c", "2026-11-14T07:30:00Z", "2026-11-14T08:30:00Z"),
    ]);
    expect(ribbon.meetings.map((m) => m.lane)).toEqual([0, 1, 0]);
    expect(ribbon.laneCount).toBe(2);
  });

  it("grows by whole hours for a meeting outside working hours and stops at midnight", () => {
    // 07:30 in Tehran, and 23:00 until 01:00 the next day
    const ribbon = build([
      sampleEvent("early", "2026-11-14T04:00:00Z", "2026-11-14T04:30:00Z"),
      sampleEvent("late", "2026-11-14T19:30:00Z", "2026-11-14T21:30:00Z"),
    ]);
    expect(ribbon).toMatchObject({ startHour: 7, endHour: 24 });
    const late = ribbon.meetings[1];
    expect(late.startPercent + late.widthPercent).toBeCloseTo(100);
  });

  it("leaves out all-day and skipped events", () => {
    const base = sampleEvent("1", "2026-11-14T06:30:00Z", "2026-11-14T07:30:00Z");
    expect(build([{ ...base, allDay: 1 }, { ...base, controlStatus: "skipped" }]).meetings).toEqual([]);
  });

  it("has no current time before the day starts or after it ends", () => {
    expect(build([], hours, new Date("2026-11-14T02:00:00Z"))).toMatchObject({ elapsedPercent: 0, isNowInside: false });
    expect(build([], hours, new Date("2026-11-14T18:00:00Z"))).toMatchObject({ elapsedPercent: 100, isNowInside: false });
  });

  it("shows the whole day for an overnight shift", () => {
    expect(build([], { ...hours, startHour: "22:00", endHour: "06:00" })).toMatchObject({ startHour: 0, endHour: 24 });
  });
});

describe("filterActiveConnectionEvents", () => {
  it("drops events of a switched-off calendar only", () => {
    const events = [
      sampleEvent("on", "2026-11-14T06:30:00Z", "2026-11-14T07:30:00Z"),
      { ...sampleEvent("off", "2026-11-14T06:30:00Z", "2026-11-14T07:30:00Z"), connectionId: "conn-2" },
    ];
    const connections = [
      { id: "conn-1", isActive: 1 },
      { id: "conn-2", isActive: 0 },
    ] as CalendarConnection[];
    expect(filterActiveConnectionEvents(events, connections).map((e) => e.id)).toEqual(["on"]);
  });
});
