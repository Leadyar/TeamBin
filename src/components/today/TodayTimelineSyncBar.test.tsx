import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TodayTimelineSyncBar } from "./TodayTimelineSyncBar";
import type { CalendarConnection } from "../../lib/tauri/calendars";

const mockConnection: CalendarConnection = {
  id: "cal-1",
  workspaceId: "ws-1",
  provider: "ics",
  name: "Company Calendar",
  calendarUrl: "https://example.com/calendar.ics",
  color: "#3b82f6",
  isActive: 1,
  lastSyncedAt: "2026-11-20T10:00:00Z",
  createdAt: "2026-11-01T00:00:00Z",
};

describe("TodayTimelineSyncBar", () => {
  it("renders normal sync pill and button when there is no sync error", () => {
    const markup = renderToStaticMarkup(
      createElement(TodayTimelineSyncBar, {
        isOverdue: false,
        syncTooltip: "Last synced at 10:00",
        latestSyncConn: mockConnection,
        workspaceTimezone: "UTC",
        isSyncing: false,
        handleSync: () => undefined,
        todayEventsCount: 0,
        isCollapsed: false,
        setIsCollapsed: () => undefined,
        isWithinWorkSchedule: true,
        autoSyncMinutes: 15,
        autoSyncProgressTooltip: "15m until sync",
        syncProgressPercent: 50,
      }),
    );

    expect(markup).toContain("today-timeline-sync-pill");
    expect(markup).not.toContain("is-error");
    expect(markup).not.toContain("today-sync-error-badge");
    expect(markup.match(/today-timeline-refresh-btn/g)?.length).toBe(1);
    expect(markup).toContain("data-tooltip");
    expect(markup).toContain("today-sync-tooltip-target");
    expect(markup).not.toContain("title=");
  });

  it("renders paused state (pause icon, no progress bar) when syncError is present", () => {
    const markup = renderToStaticMarkup(
      createElement(TodayTimelineSyncBar, {
        isOverdue: false,
        syncTooltip: "Last synced at 10:00",
        latestSyncConn: mockConnection,
        workspaceTimezone: "UTC",
        isSyncing: false,
        handleSync: () => undefined,
        todayEventsCount: 0,
        isCollapsed: false,
        setIsCollapsed: () => undefined,
        isWithinWorkSchedule: true,
        autoSyncMinutes: 15,
        autoSyncProgressTooltip: "15m until sync",
        syncProgressPercent: 50,
        syncError: "Network connection refused (http 503)",
      }),
    );

    expect(markup).toContain("today-timeline-sync-pill");
    expect(markup).toContain("is-error-paused");
    expect(markup).toContain("today-sync-paused-badge");
    expect(markup).toContain("today-sync-pause-icon");
    expect(markup).not.toContain("today-sync-refresh-icon");
    expect(markup).not.toContain("today-timeline-progress-track");
    expect(markup).toContain("Network connection refused (http 503)");
    expect(markup).toContain("data-tooltip");
    expect(markup).toContain("today-sync-tooltip-target");
    expect(markup).not.toContain("title=");
  });

  it("renders manual-only state without green active indicator when autoSyncMinutes is 0", () => {
    const markup = renderToStaticMarkup(
      createElement(TodayTimelineSyncBar, {
        isOverdue: false,
        syncTooltip: "Last synced at 10:00",
        latestSyncConn: mockConnection,
        workspaceTimezone: "UTC",
        isSyncing: false,
        handleSync: () => undefined,
        todayEventsCount: 0,
        isCollapsed: false,
        setIsCollapsed: () => undefined,
        isWithinWorkSchedule: true,
        autoSyncMinutes: 0,
        autoSyncProgressTooltip: "Disabled",
        syncProgressPercent: 0,
      }),
    );

    expect(markup).toContain("is-manual-only");
    expect(markup).toContain("today-sync-manual-badge");
    expect(markup).not.toContain("today-timeline-progress-track");
  });
});
