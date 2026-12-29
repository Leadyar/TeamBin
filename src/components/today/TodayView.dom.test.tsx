// @vitest-environment jsdom
import { invoke } from "@tauri-apps/api/core";
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Person, TaskInstance, TaskTemplate } from "../../lib/tauri";
import type { CalendarConnection, CalendarEvent } from "../../lib/tauri/calendars";
import { mount, unmount } from "../../testing";
import { TodayView } from "./TodayView";

vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  invoke: vi.fn(),
}));

const day = "2026-12-25";
const people = [
  { id: "p1", firstName: "Ali", lastName: "Rezaei" },
  { id: "p2", firstName: "Sara", lastName: "Nouri" },
] as unknown as Person[];
const template = (id: string, name: string) => ({ id, name }) as unknown as TaskTemplate;
const task = (id: string, over: object) =>
  ({
    id,
    workspaceId: "w",
    templateId: id,
    taskTemplateId: id,
    executionStatus: "in_progress",
    verificationStatus: "not_required",
    outcomeVisibility: "observable",
    importance: "medium",
    assigneePersonId: "p2",
    assigneeIds: ["p2"],
    labels: [],
    createdAt: "2026-12-23T08:00:00Z",
    startAt: null,
    dueAt: `${day}T12:00:00Z`,
    deadlineAt: null,
    sortOrder: 0,
    ...over,
  }) as unknown as TaskInstance;

const connection = { id: "c", name: "Work", color: "#2C766B", isActive: 1, lastSyncedAt: null } as unknown as CalendarConnection;
const meeting = {
  id: "e1",
  connectionId: "c",
  title: "Daily Engineering Sync",
  startsAt: `${day}T10:00:00Z`,
  endsAt: `${day}T10:30:00Z`,
  allDay: 0,
  controlStatus: "planned",
  attendees: null,
  location: "Google Meet",
  meetingUrl: "https://meet.example/x",
} as unknown as CalendarEvent;

const onPrepareOneOnOne = vi.fn();
const view = () =>
  createElement(TodayView, {
    workspaceId: "w",
    workspaceName: "Workspace",
    workspaceTimezone: "UTC",
    todayKey: day,
    tasks: [
      task("t1", { importance: "critical" }),
      task("t2", { deadlineAt: "2026-12-24T12:00:00Z", assigneePersonId: "p1", assigneeIds: ["p1"] }),
      task("t3", {}),
    ],
    taskTemplates: [
      template("t1", "Verify release readiness"),
      template("t2", "Finalize onboarding guide"),
      template("t3", "Audit nightly backup"),
    ],
    checklistTemplates: [],
    people,
    observations: [],
    evidence: [],
    calendarEvents: [meeting],
    calendarConnections: [connection],
    followUpStats: {
      activeTotal: 3,
      activeActions: 1,
      openBlockers: 2,
      openActions: 1,
      inProgressActions: 0,
      overdueActions: 1,
      resolvedCount: 0,
    },
    onNavigate: vi.fn(),
    onOpenPerson: vi.fn(),
    onPrepareOneOnOne,
    onTaskCreated: vi.fn(),
    onInspectTask: vi.fn(),
    onSetExecutionStatus: vi.fn(),
    onApproveVerification: vi.fn(),
    onPostpone: vi.fn(),
    onReorderTasks: vi.fn(),
  });

const press = (name: string) =>
  act(async () =>
    [...document.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent?.trim() === name)!.click(),
  );

describe("TodayView", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ now: new Date(`${day}T10:08:00Z`), toFake: ["Date"] });
    onPrepareOneOnOne.mockReset();
    localStorage.setItem("teambin.todayActiveStage", "in_progress");
    vi.mocked(invoke).mockReset().mockImplementation(async (command) => {
      if (command === "one_on_one_overview") {
        return [{ personId: "p1", overdue: true, nextDueAt: "2026-12-20T09:00:00Z", cadenceDays: 14 }];
      }
      throw new Error(`not mocked: ${command}`);
    });
    await mount(view());
  });
  afterEach(async () => {
    await unmount();
    vi.useRealTimers();
  });

  it("keeps priority and deadline words off the task rows", () => {
    const rows = [...document.querySelectorAll(".task-sketch-card")].map((node) => node.textContent);
    expect(rows).toHaveLength(3);
    expect(rows.join(" ")).not.toMatch(/Urgent|overdue/);
  });

  it("shows one meeting, a left-to-right day and a sync button for the calendar only", () => {
    const hero = document.querySelector(".today-hero")!;
    expect(hero.querySelectorAll(".today-hero-meeting")).toHaveLength(1);
    expect(hero.querySelector(".today-hero-meeting")!.textContent).toContain("Daily Engineering Sync");
    expect(hero.querySelector(".day-ribbon")!.getAttribute("dir")).toBe("ltr");
    expect([...hero.querySelectorAll(".today-hero-sync-btn")].map((node) => node.getAttribute("aria-label")!.split("\n")[0])).toEqual([
      "Sync calendar",
    ]);
  });

  it("suggests the overdue 1:1 and opens it", async () => {
    expect(document.querySelector(".today-suggestion")!.textContent).toContain("Ali Rezaei");
    await press("Prepare 1:1");
    expect(onPrepareOneOnOne).toHaveBeenCalledWith("p1");
  });

  it("keeps a dismissed suggestion away for the day", async () => {
    await press("Not now");
    expect(document.querySelector(".today-suggestion")).toBeNull();
    expect(localStorage.getItem("teambin.todaySuggestionDismissed.w")).toBe(day);
  });

  it("shows the current meeting and its Join button once", () => {
    const text = document.body.textContent!;
    expect(text.split("Happening now")).toHaveLength(2);
    expect(text.split("Join call")).toHaveLength(2);
  });

  it("starts no AI command", () => {
    // The whole list, so any new call from Today has to be looked at here.
    const commands = new Set(vi.mocked(invoke).mock.calls.map((call) => call[0]));
    expect([...commands].sort()).toEqual(["app_locale_set", "availability_overview", "one_on_one_overview"]);
  });
});
