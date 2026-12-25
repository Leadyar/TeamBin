import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TodayMeetingsTimeline } from "./TodayMeetingsTimeline";
import type { CalendarConnection } from "../../lib/tauri/calendars";

const mockConnection: CalendarConnection = {
  id: "cal-1",
  workspaceId: "ws-1",
  provider: "ics",
  name: "Google Calendar",
  calendarUrl: "https://calendar.google.com/test.ics",
  color: "#10b981",
  isActive: 1,
  lastSyncedAt: "2026-11-20T10:00:00Z",
  createdAt: "2026-11-01T00:00:00Z",
};

describe("TodayMeetingsTimeline", () => {
  it("renders empty timeline card when there are connections but no meetings today", () => {
    const markup = renderToStaticMarkup(
      createElement(TodayMeetingsTimeline, {
        workspaceId: "ws-1",
        events: [],
        connections: [mockConnection],
        workspaceTimezone: "UTC",
        todayKey: "2026-11-22",
        onSelectEvent: () => undefined,
      }),
    );

    expect(markup).toContain("today-timeline-card");
    expect(markup).toContain("empty-card");
    expect(markup).toContain("today-timeline-sync-pill");
  });

  it("returns null when there are no connections", () => {
    const markup = renderToStaticMarkup(
      createElement(TodayMeetingsTimeline, {
        workspaceId: "ws-1",
        events: [],
        connections: [],
        workspaceTimezone: "UTC",
        todayKey: "2026-11-22",
        onSelectEvent: () => undefined,
      }),
    );

    expect(markup).toBe("");
  });
});
