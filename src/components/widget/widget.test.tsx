// @vitest-environment jsdom
import { createElement, createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TaskInstance, TaskTemplate } from "../../lib/tauri";
import type { CalendarEvent } from "../../lib/tauri/calendars";
import { mount, press, unmount } from "../../testing";
import { WidgetMeetingBanner } from "./WidgetMeetingBanner";
import { WidgetTaskList } from "./WidgetTaskList";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []) }));

afterEach(unmount);

describe("WidgetTaskList", () => {
  const show = (visibleTasks: TaskInstance[]) =>
    mount(
      createElement(WidgetTaskList, {
        visibleTasks,
        templateMap: new Map([["t", { id: "t", name: "Check the backup" } as TaskTemplate]]),
        people: [],
        teams: [],
        timezone: "UTC",
        todayKey: "2026-12-10",
        evidence: [],
        jiraLinks: [],
        taskLabels: [],
        dragSession: null,
        dropTarget: null,
        suppressClickRef: { current: false },
        startPointerDrag: vi.fn(),
        widgetListRef: createRef<HTMLUListElement>(),
        onInspectTask: vi.fn(),
        onSetExecutionStatus: vi.fn(),
        onPostpone: vi.fn(),
        onTaskUpdated: vi.fn(),
        onEvidenceCreated: vi.fn(),
        onOpenCreateModal: vi.fn(),
      }),
    );

  it("shows the tasks", async () => {
    await show([
      {
        id: "1",
        templateId: "t",
        workspaceId: "ws",
        checklistInstanceId: null,
        assigneeId: null,
        originalDueAt: "2026-12-10T12:00:00Z",
        dueAt: "2026-12-10T12:00:00Z",
        deadlineAt: null,
        completedAt: null,
        executionStatus: "pending",
        verificationStatus: "unverified",
        importance: "medium",
        outcomeVisibility: "observable",
        sortOrder: 0,
        createdAt: "2026-12-01T08:00:00Z",
      } as TaskInstance,
    ]);
    expect(document.body.textContent).toContain("Check the backup");
  });

  it("offers to add a task when there is none", async () => {
    await show([]);
    expect(document.body.textContent).not.toContain("Check the backup");
    expect(document.querySelector("button")).not.toBeNull();
  });
});

describe("WidgetMeetingBanner", () => {
  const onOpenMain = vi.fn();
  const show = (isLive: boolean) =>
    mount(
      createElement(WidgetMeetingBanner, {
        targetMeeting: {
          title: "Release planning",
          startsAt: "2026-12-10T10:00:00Z",
          endsAt: "2026-12-10T10:30:00Z",
          allDay: 0,
          meetingUrl: null,
        } as CalendarEvent,
        isLive,
        now: new Date("2026-12-10T09:55:00Z"),
        timezone: "UTC",
        swatchColor: "#0d9488",
        onOpenMain,
      }),
    );
  const banner = () => document.querySelector<HTMLElement>(".widget-meeting-glance")!;

  it("announces the next meeting and opens the app from the keyboard", async () => {
    await show(false);
    expect(banner().getAttribute("aria-label")).toContain("Release planning");
    expect(banner().classList.contains("is-live")).toBe(false);
    await press(banner(), "Enter");
    expect(onOpenMain).toHaveBeenCalledOnce();
  });

  it("marks a meeting that is running", async () => {
    await show(true);
    expect(banner().classList.contains("is-live")).toBe(true);
  });
});
