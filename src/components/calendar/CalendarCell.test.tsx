import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { TaskInstance } from "../../lib/tauri";
import type { CalendarEvent } from "../../lib/tauri/calendars";
import { CalendarCell, type CalendarCellProps } from "./CalendarCell";

function task(id: string, executionStatus: TaskInstance["executionStatus"], dueAt: string): TaskInstance {
  return {
    id,
    templateId: "tpl-1",
    workspaceId: "ws-1",
    checklistInstanceId: null,
    assigneeId: null,
    originalDueAt: dueAt,
    dueAt,
    deadlineAt: null,
    completedAt: null,
    executionStatus,
    verificationStatus: "unverified",
    importance: "medium",
    outcomeVisibility: "observable",
    sortOrder: 0,
    createdAt: dueAt,
  };
}

const meeting = {
  id: "ev-1",
  connectionId: "c-1",
  title: "Weekly sync",
  startsAt: "2026-11-10T09:00:00Z",
  endsAt: "2026-11-10T10:00:00Z",
  allDay: 0,
  controlStatus: "pending",
  meetingUrl: null,
} as unknown as CalendarEvent;

function render(overrides: Partial<CalendarCellProps>): string {
  return renderToStaticMarkup(
    createElement(CalendarCell, {
      cell: { day: 10, dateKey: "2026-11-10" },
      todayKey: "2026-11-12",
      isNonWorkingDay: false,
      dayCreated: [],
      dayDone: [],
      dayDeadlines: [],
      dayEvents: [],
      dayCancelled: [],
      templateMap: new Map(),
      connectionColorMap: new Map(),
      jiraLinks: [],
      workspaceTimezone: "UTC",
      locale: "en",
      calendarSystem: "gregorian",
      numFmt: new Intl.NumberFormat("en", { useGrouping: false }),
      onSelectTask: () => undefined,
      ...overrides,
    }),
  );
}

describe("CalendarCell", () => {
  it("groups meetings, input, output and deadlines into counted chips instead of listing items", () => {
    const markup = render({
      dayEvents: [meeting, { ...meeting, id: "ev-2" }],
      dayCreated: [task("t-1", "pending", "2026-11-20T12:00:00Z")],
      dayDone: [
        task("t-2", "completed", "2026-11-10T12:00:00Z"),
        task("t-3", "completed", "2026-11-10T12:00:00Z"),
      ],
      dayDeadlines: [task("t-4", "pending", "2026-11-08T12:00:00Z")],
    });

    expect(markup).toContain("calendar-group-chip is-meetings");
    expect(markup).toContain("2 meetings");
    expect(markup).toContain("calendar-group-chip is-input");
    expect(markup).toContain("1 created");
    expect(markup).toContain("calendar-group-chip is-output");
    expect(markup).toContain("2 done");
    expect(markup).toContain("1 deadline");
    expect(markup).not.toContain("Weekly sync");
    expect(markup).not.toContain("calendar-task-pill");
  });

  it("shows cancelled meetings in their own chip, apart from the live count", () => {
    const cancelled = { ...meeting, id: "ev-2", controlStatus: "skipped" } as CalendarEvent;

    const mixed = render({ dayEvents: [meeting], dayCancelled: [cancelled] });
    expect(mixed).toContain("1 meeting<");
    expect(mixed).toContain("calendar-group-chip is-cancelled");
    expect(mixed).toContain("1 cancelled meeting<");

    const onlyCancelled = render({ dayCancelled: [cancelled] });
    expect(onlyCancelled).toContain("is-cancelled");
    expect(onlyCancelled).not.toContain("is-meetings");
  });

  it("shows input and output separately, each only when it has tasks", () => {
    const onlyInput = render({ dayCreated: [task("t-1", "pending", "2026-11-10T12:00:00Z")] });
    expect(onlyInput).toContain("is-input");
    expect(onlyInput).not.toContain("is-output");

    const onlyOutput = render({ dayDone: [task("t-1", "completed", "2026-11-10T12:00:00Z")] });
    expect(onlyOutput).toContain("is-output");
    expect(onlyOutput).not.toContain("is-input");
  });

  it("renders nothing but the day number for an empty day", () => {
    const markup = render({});

    expect(markup).not.toContain("calendar-day-groups");
    expect(markup).not.toContain("calendar-cell-holiday");
  });

  it("marks a saved holiday and shows its name", () => {
    const markup = render({ holidayName: "Nowruz" });

    expect(markup).toContain("calendar-cell-holiday");
    expect(markup).toContain("calendar-holiday-label");
    expect(markup).toContain("Nowruz");
  });
});
