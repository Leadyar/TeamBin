import { describe, expect, it } from "vitest";
import type { TaskInstance } from "./tauri";
import {
  computeReviewStats,
  countActiveReviewFilters,
  filterReviewableTasks,
  isReviewableTask,
  sortReviewableTasks,
} from "./taskReview";

function makeTask(overrides: Partial<TaskInstance>): TaskInstance {
  return {
    id: "t1",
    workspaceId: "w1",
    templateId: "tpl1",
    checklistInstanceId: null,
    assigneeId: null,
    assigneeIds: "[]",
    startAt: null,
    readyAt: null,
    originalDueAt: "2026-05-01T10:00:00Z",
    dueAt: "2026-05-01T10:00:00Z",
    deadlineAt: null,
    completedAt: null,
    executionStatus: "in_progress",
    verificationStatus: "unverified",
    importance: "medium",
    outcomeVisibility: "observable",
    sortOrder: 0,
    createdAt: "2026-05-01T08:00:00Z",
    ...overrides,
  };
}

describe("taskReview", () => {
  it("includes only in_progress and ready_for_deploy tasks", () => {
    expect(isReviewableTask(makeTask({ executionStatus: "in_progress" }))).toBe(true);
    expect(isReviewableTask(makeTask({ executionStatus: "ready_for_deploy" }))).toBe(true);
    expect(isReviewableTask(makeTask({ executionStatus: "pending" }))).toBe(false);
    expect(isReviewableTask(makeTask({ executionStatus: "completed" }))).toBe(false);
    expect(isReviewableTask(makeTask({ executionStatus: "cancelled" }))).toBe(false);
  });

  it("sorts ready_for_deploy before in_progress, then unverified, then higher importance", () => {
    const t1 = makeTask({ id: "t1", executionStatus: "in_progress", importance: "critical" });
    const t2 = makeTask({
      id: "t2",
      executionStatus: "ready_for_deploy",
      verificationStatus: "approved",
    });
    const t3 = makeTask({
      id: "t3",
      executionStatus: "ready_for_deploy",
      verificationStatus: "unverified",
      importance: "high",
    });

    expect(sortReviewableTasks([t1, t2, t3]).map((t) => t.id)).toEqual(["t3", "t2", "t1"]);
  });

  it("puts the unfinished task with the nearest due date first, before importance and verdict", () => {
    const soon = makeTask({ id: "soon", dueAt: "2026-05-10T10:00:00Z", importance: "low", verificationStatus: "rejected" });
    const later = makeTask({ id: "later", dueAt: "2026-05-20T10:00:00Z", importance: "critical" });
    const undated = makeTask({ id: "undated", dueAt: undefined, importance: "critical" });
    expect(sortReviewableTasks([undated, later, soon]).map((t) => t.id)).toEqual(["soon", "later", "undated"]);
  });

  it("supports due_asc and importance_desc sort modes", () => {
    const lateCritical = makeTask({
      id: "lateCritical",
      dueAt: "2026-05-10T10:00:00Z",
      importance: "critical",
    });
    const earlyLow = makeTask({
      id: "earlyLow",
      dueAt: "2026-05-02T10:00:00Z",
      importance: "low",
    });

    expect(sortReviewableTasks([lateCritical, earlyLow], "due_asc").map((t) => t.id)).toEqual([
      "earlyLow",
      "lateCritical",
    ]);
    expect(
      sortReviewableTasks([earlyLow, lateCritical], "importance_desc").map((t) => t.id),
    ).toEqual(["lateCritical", "earlyLow"]);
  });

  it("filters by verification tab, stage, importance, assignee, and search metadata", () => {
    const tasks = [
      makeTask({
        id: "t1",
        templateId: "tpl-auth",
        assigneeId: "p1",
        assigneeIds: JSON.stringify(["p1"]),
        executionStatus: "ready_for_deploy",
        verificationStatus: "unverified",
        importance: "critical",
      }),
      makeTask({
        id: "t2",
        templateId: "tpl-billing",
        assigneeId: "p2",
        assigneeIds: JSON.stringify(["p2"]),
        executionStatus: "in_progress",
        verificationStatus: "rejected",
        importance: "low",
      }),
      makeTask({
        id: "t3",
        templateId: "tpl-done",
        executionStatus: "completed",
      }),
    ];

    const meta = {
      templateNamesById: new Map([
        ["tpl-auth", "Auth token refresh"],
        ["tpl-billing", "Invoice retry"],
      ]),
      personNamesById: new Map([
        ["p1", "Sara"],
        ["p2", "Reza"],
      ]),
      jiraLinksByTaskId: new Map([
        ["t1", [{ issueKey: "SHOP-42", issueSummary: "Fix token", issueStatus: "QA" }]],
      ]),
    };

    expect(
      filterReviewableTasks(
        tasks,
        {
          tab: "unverified",
          stage: "ready_for_deploy",
          importance: "critical",
          assigneeId: "p1",
          searchQuery: "shop-42",
        },
        meta,
      ).map((t) => t.id),
    ).toEqual(["t1"]);

    expect(
      filterReviewableTasks(
        tasks,
        {
          tab: "all",
          stage: "all",
          importance: "all",
          assigneeId: "p2",
          searchQuery: "reza",
        },
        meta,
      ).map((t) => t.id),
    ).toEqual(["t2"]);
  });

  it("counts active secondary filters cleanly", () => {
    expect(countActiveReviewFilters({ stage: "all", importance: "all", assigneeId: null })).toBe(0);
    expect(
      countActiveReviewFilters({
        stage: "ready_for_deploy",
        importance: "high",
        assigneeId: "p1",
      }),
    ).toBe(3);
  });

  it("computes counts only from reviewable tasks", () => {
    const stats = computeReviewStats([
      makeTask({ id: "1", executionStatus: "in_progress", verificationStatus: "unverified" }),
      makeTask({ id: "2", executionStatus: "ready_for_deploy", verificationStatus: "rejected" }),
      makeTask({ id: "5", executionStatus: "ready_for_deploy", verificationStatus: "unverified" }),
      makeTask({ id: "3", executionStatus: "completed", verificationStatus: "unverified" }),
      makeTask({ id: "4", executionStatus: "cancelled", verificationStatus: "approved" }),
    ]);

    expect(stats).toEqual({
      total: 3,
      unverified: 2,
      rejected: 1,
      approved: 0,
      readyToReview: 1,
      inProgress: 1,
    });
  });
});
