import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CalendarView, groupTasksByDay, stepCalendarMonth } from "./CalendarView";
import {
  CalendarMobileView,
  resolveInitialSelectedCalendarDay,
} from "./CalendarMobileView";
import type { TaskInstance, TaskTemplate } from "../../lib/tauri";
import type { CalendarEvent } from "../../lib/tauri/calendars";

describe("stepCalendarMonth", () => {
  it("increments month correctly within the same year", () => {
    expect(stepCalendarMonth(2026, 1, 1)).toEqual({ year: 2026, month: 2 });
    expect(stepCalendarMonth(2026, 8, 1)).toEqual({ year: 2026, month: 9 });
    expect(stepCalendarMonth(2026, 11, 1)).toEqual({ year: 2026, month: 12 });
  });

  it("decrements month correctly within the same year", () => {
    expect(stepCalendarMonth(2026, 2, -1)).toEqual({ year: 2026, month: 1 });
    expect(stepCalendarMonth(2026, 8, -1)).toEqual({ year: 2026, month: 7 });
    expect(stepCalendarMonth(2026, 12, -1)).toEqual({ year: 2026, month: 11 });
  });

  it("rolls over to next year when stepping forward from month 12", () => {
    expect(stepCalendarMonth(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
  });

  it("rolls back to previous year when stepping backward from month 1", () => {
    expect(stepCalendarMonth(2026, 1, -1)).toEqual({ year: 2025, month: 12 });
  });
});

const meeting = {
  id: "ev-1",
  connectionId: "c-1",
  title: "Weekly sync",
  startsAt: "2026-11-10T09:00:00Z",
  endsAt: "2026-11-10T10:00:00Z",
  allDay: 0,
  controlStatus: "planned",
  meetingUrl: null,
  location: null,
} as CalendarEvent;
const cancelledMeeting: CalendarEvent = {
  ...meeting,
  id: "ev-2",
  title: "Cancelled planning",
  controlStatus: "skipped",
};

describe("CalendarView", () => {
  it("counts cancelled meetings apart from the live ones", () => {
    const markup = renderToStaticMarkup(
      createElement(CalendarView, {
        workspaceTimezone: "UTC",
        tasks: [],
        templates: [],
        calendarEvents: [meeting, cancelledMeeting],
        year: 2026,
        month: 11,
        showNonWorkingDays: true,
        onSelectTask: () => undefined,
      }),
    );

    expect(markup.match(/calendar-group-chip is-meetings/g)).toHaveLength(1);
    expect(markup.match(/calendar-group-chip is-cancelled/g)).toHaveLength(1);
  });
});

describe("CalendarMobileView", () => {
  it("picks today when present in month, otherwise picks the first populated day", () => {
    const cells = [
      { day: 1, dateKey: "2026-11-01" },
      { day: 2, dateKey: "2026-11-02" },
    ];
    const tasksByDate = new Map<string, TaskInstance[]>([
      [
        "2026-11-02",
        [
          {
            id: "t-1",
            templateId: "tpl-1",
            workspaceId: "ws-1",
            checklistInstanceId: null,
            assigneeId: null,
            originalDueAt: "2026-11-02T12:00:00Z",
            dueAt: "2026-11-02T12:00:00Z",
            deadlineAt: null,
            completedAt: null,
            executionStatus: "pending",
            verificationStatus: "unverified",
            importance: "medium",
            outcomeVisibility: "observable",
            sortOrder: 0,
            createdAt: "2026-11-01T10:00:00Z",
          },
        ],
      ],
    ]);

    expect(
      resolveInitialSelectedCalendarDay({
        cells,
        todayKey: "2026-11-01",
        createdByDate: tasksByDate,
        doneByDate: new Map(),
        deadlinesByDate: new Map(),
        eventsByDate: new Map(),
      }),
    ).toBe("2026-11-01");

    expect(
      resolveInitialSelectedCalendarDay({
        cells,
        todayKey: "2026-12-05",
        createdByDate: tasksByDate,
        doneByDate: new Map(),
        deadlinesByDate: new Map(),
        eventsByDate: new Map(),
      }),
    ).toBe("2026-11-02");
  });

  it("renders compact month dots matrix and full readable agenda titles", () => {
    const cells = [{ day: 30, dateKey: "2026-11-30" }];
    const task: TaskInstance = {
      id: "t-1",
      templateId: "tpl-1",
      workspaceId: "ws-1",
      checklistInstanceId: null,
      assigneeId: null,
      originalDueAt: "2026-11-30T12:00:00Z",
      dueAt: "2026-11-30T12:00:00Z",
      deadlineAt: null,
      completedAt: null,
      executionStatus: "pending",
      verificationStatus: "unverified",
      importance: "medium",
      outcomeVisibility: "observable",
      sortOrder: 0,
      createdAt: "2026-11-30T08:00:00Z",
    };
    const templateMap = new Map<string, TaskTemplate>([
      [
        "tpl-1",
        {
          id: "tpl-1",
          workspaceId: "ws-1",
          checklistTemplateId: null,
          name: "Check promotion based on inventory",
          description: "",
          defaultAssigneeId: null,
          recurrenceType: "one_time",
          recurrenceRule: null,
          importance: "medium",
          outcomeVisibility: "observable",
          createdAt: "",
        },
      ],
    ]);

    const markup = renderToStaticMarkup(
      createElement(CalendarMobileView, {
        visibleGridCells: cells,
        cells,
        visibleShortWeekdayLabels: ["د"],
        calendarGridStyle: { gridTemplateColumns: "repeat(1, minmax(0, 1fr))" },
        todayKey: "2026-11-30",
        workingHoursConfig: { enabled: false, workingDays: [1], startHour: "09:00", endHour: "18:00" },
        createdByDate: new Map([["2026-11-30", [task]]]),
        doneByDate: new Map(),
        deadlinesByDate: new Map(),
        eventsByDate: new Map(),
        cancelledByDate: new Map([["2026-11-30", [cancelledMeeting]]]),
        templateMap,
        connectionColorMap: new Map(),
        primaryMeetingColor: "#0d9488",
        jiraLinks: [],
        workspaceTimezone: "UTC",
        locale: "fa",
        calendarSystem: "gregorian",
        numFmt: new Intl.NumberFormat("fa-IR", { useGrouping: false }),
        onJumpToToday: () => undefined,
        onSelectTask: () => undefined,
      }),
    );

    expect(markup).toContain("mobile-cal-matrix-card");
    expect(markup).toContain("mobile-cal-agenda");
    expect(markup).toContain("Check promotion based on inventory");
    expect(markup).toContain("mobile-cal-dot is-cancelled");
    expect(markup).not.toContain("mobile-cal-dot is-meeting");
    expect(markup).toContain("control-skipped");
  });
});

describe("groupTasksByDay", () => {
  const base = {
    templateId: "tpl-1",
    workspaceId: "ws-1",
    checklistInstanceId: null,
    assigneeId: null,
    deadlineAt: null,
    verificationStatus: "unverified",
    importance: "medium",
    outcomeVisibility: "observable",
    sortOrder: 0,
  } as const;

  it("puts a task's input on its creation day and its output on its completion day", () => {
    const task = {
      ...base,
      id: "t-1",
      originalDueAt: "2026-11-05T12:00:00Z",
      dueAt: "2026-11-05T12:00:00Z",
      createdAt: "2026-11-01T09:00:00Z",
      completedAt: "2026-11-03T22:30:00Z",
      executionStatus: "completed",
    } as TaskInstance;

    const created = groupTasksByDay([task], (t) => t.createdAt, "UTC");
    const done = groupTasksByDay([task], (t) => t.completedAt, "Asia/Tehran");

    expect([...created.keys()]).toEqual(["2026-11-01"]);
    // 22:30 UTC is already the next day in Tehran
    expect([...done.keys()]).toEqual(["2026-11-04"]);
  });

  it("skips tasks without the timestamp", () => {
    const task = { ...base, id: "t-2", completedAt: null } as unknown as TaskInstance;
    expect(groupTasksByDay([task], (t) => t.completedAt, "UTC").size).toBe(0);
  });
});
