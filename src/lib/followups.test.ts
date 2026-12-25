import { describe, expect, it } from "vitest";
import {
  groupFollowUpsByDue,
  computeFollowUpStats,
  countDrawerFilters,
  DEFAULT_FOLLOWUP_FILTERS,
  filterFlaggedBlockers,
  filterFollowUpActions,
  filterFollowUpActionsForBoard,
  hasAnyActiveFilters,
  isFollowUpOverdue,
  sortFollowUpActions,
} from "./followups";
import type { FlaggedBlockerItem, FollowUpActionItem } from "./tauri";

const NOW = "2026-06-16T12:00:00Z";

function makeAction(overrides: Partial<FollowUpActionItem> = {}): FollowUpActionItem {
  return {
    id: "a1",
    workspaceId: "w1",
    taskInstanceId: "t1",
    title: "Follow up payment gateway",
    description: "Check token error",
    ownerType: "self",
    assigneePersonId: null,
    dueAt: "2026-06-17T12:00:00Z",
    status: "open",
    priority: "medium",
    resolutionNotes: null,
    resultingTaskInstanceId: null,
    completedAt: null,
    createdAt: "2026-06-15T08:00:00Z",
    updatedAt: "2026-06-15T08:00:00Z",
    taskTitle: "Payment Integration",
    taskImportance: "high",
    taskExecutionStatus: "in_progress",
    taskDueAt: "2026-06-18T12:00:00Z",
    resultingTaskTitle: null,
    resultingTaskExecutionStatus: null,
    assigneeName: null,
    assigneeAvatarUrl: null,
    updatesCount: 0,
    ...overrides,
  };
}

function makeBlocker(overrides: Partial<FlaggedBlockerItem> = {}): FlaggedBlockerItem {
  return {
    id: "b1",
    itemKind: "problem_observation",
    taskInstanceId: "t1",
    taskTitle: "Payment Integration",
    taskImportance: "high",
    taskExecutionStatus: "in_progress",
    taskDueAt: "2026-06-18T12:00:00Z",
    reporterName: "Sara Tehrani",
    reporterAvatarUrl: null,
    notes: "Missing production API key",
    qualityScore: null,
    importance: "critical",
    createdAt: "2026-06-15T09:00:00Z",
    resolvedAt: null,
    resolutionNotes: null,
    linkedFollowUpCount: 1,
    ...overrides,
  };
}

describe("followups helpers", () => {
  it("computes overdue state and overview statistics", () => {
    const actions = [
      makeAction({ id: "a1", status: "open", dueAt: "2026-06-16T08:00:00Z" }),
      makeAction({ id: "a2", status: "in_progress", dueAt: "2026-06-18T08:00:00Z" }),
      makeAction({ id: "a3", status: "completed", dueAt: "2026-06-15T08:00:00Z" }),
    ];
    const blockers = [
      makeBlocker({ id: "b1", resolvedAt: null }),
      makeBlocker({ id: "b2", resolvedAt: "2026-06-15T10:00:00Z" }),
    ];

    expect(isFollowUpOverdue(actions[0], NOW)).toBe(true);
    expect(isFollowUpOverdue(actions[1], NOW)).toBe(false);
    expect(isFollowUpOverdue(actions[2], NOW)).toBe(false);

    const stats = computeFollowUpStats({ followUpActions: actions, flaggedBlockers: blockers }, NOW);
    expect(stats).toEqual({
      activeTotal: 3,
      activeActions: 2,
      openBlockers: 1,
      openActions: 1,
      inProgressActions: 1,
      overdueActions: 1,
      resolvedCount: 2,
    });
  });

  it("filters actions by assignee, due window, task link, and archive tab", () => {
    const actions = [
      makeAction({ id: "a1", status: "open", ownerType: "self", dueAt: "2026-06-16T08:00:00Z", taskInstanceId: "t1" }),
      makeAction({
        id: "a2",
        status: "in_progress",
        ownerType: "person",
        assigneePersonId: "p1",
        assigneeName: "Ali",
        dueAt: "2026-06-16T18:00:00Z",
        taskInstanceId: null,
      }),
      makeAction({ id: "a3", status: "completed", dueAt: "2026-06-14T10:00:00Z" }),
    ];

    const byPerson = filterFollowUpActions(
      actions,
      "actions",
      { ...DEFAULT_FOLLOWUP_FILTERS, assigneeIds: ["p1"] },
      { nowIso: NOW, workspaceTimezone: "UTC" },
    );
    expect(byPerson.map((a) => a.id)).toEqual(["a2"]);

    const byOverdue = filterFollowUpActions(
      actions,
      "all",
      { ...DEFAULT_FOLLOWUP_FILTERS, dueFilter: "overdue" },
      { nowIso: NOW, workspaceTimezone: "UTC" },
    );
    expect(byOverdue.map((a) => a.id)).toEqual(["a1"]);

    const byToday = filterFollowUpActions(
      actions,
      "actions",
      { ...DEFAULT_FOLLOWUP_FILTERS, dueFilter: "today" },
      { nowIso: NOW, workspaceTimezone: "UTC" },
    );
    expect(byToday.map((a) => a.id)).toEqual(["a1", "a2"]);

    const archived = filterFollowUpActions(actions, "archive", DEFAULT_FOLLOWUP_FILTERS, {
      nowIso: NOW,
      workspaceTimezone: "UTC",
    });
    expect(archived.map((a) => a.id)).toEqual(["a3"]);
  });

  it("includes matching completed actions for the board view", () => {
    const actions = [
      makeAction({ id: "a1", status: "open", priority: "high" }),
      makeAction({ id: "a2", status: "in_progress", priority: "high" }),
      makeAction({ id: "a3", status: "completed", priority: "high" }),
      makeAction({ id: "a4", status: "cancelled", priority: "high" }),
    ];

    const boardItems = filterFollowUpActionsForBoard(
      actions,
      { ...DEFAULT_FOLLOWUP_FILTERS, priorityFilter: "high", dueFilter: "overdue" },
      { nowIso: "2026-06-19T12:00:00Z", workspaceTimezone: "UTC" },
    );
    expect(boardItems.map((a) => a.id)).toEqual(["a1", "a2", "a3"]);
  });

  it("sorts smartly with overdue and higher priority items first", () => {
    const actions = [
      makeAction({ id: "future-low", priority: "low", dueAt: "2026-06-20T10:00:00Z" }),
      makeAction({ id: "future-urgent", priority: "urgent", dueAt: "2026-06-19T10:00:00Z" }),
      makeAction({ id: "overdue-medium", priority: "medium", dueAt: "2026-06-15T10:00:00Z" }),
    ];

    const sorted = sortFollowUpActions(actions, "smart", NOW);
    expect(sorted.map((a) => a.id)).toEqual(["overdue-medium", "future-urgent", "future-low"]);
  });

  it("hides blockers when action-exclusive filters narrow the all tab and maps urgent to critical", () => {
    const blockers = [
      makeBlocker({ id: "b1", importance: "critical", taskInstanceId: "t1" }),
      makeBlocker({ id: "b2", importance: "low", taskInstanceId: "t2" }),
    ];

    expect(
      filterFlaggedBlockers(blockers, "all", { ...DEFAULT_FOLLOWUP_FILTERS, dueFilter: "overdue" }),
    ).toEqual([]);

    const urgentMatches = filterFlaggedBlockers(blockers, "blockers", {
      ...DEFAULT_FOLLOWUP_FILTERS,
      priorityFilter: "urgent",
    });
    expect(urgentMatches.map((b) => b.id)).toEqual(["b1"]);

    const taskMatches = filterFlaggedBlockers(blockers, "all", {
      ...DEFAULT_FOLLOWUP_FILTERS,
      taskFilterId: "t2",
    });
    expect(taskMatches.map((b) => b.id)).toEqual(["b2"]);
  });

  it("counts active drawer filters contextually", () => {
    const filters = {
      ...DEFAULT_FOLLOWUP_FILTERS,
      statusFilter: "open",
      dueFilter: "overdue",
      priorityFilter: "high",
      sortBy: "due_asc" as const,
    };

    expect(countDrawerFilters(filters, { tab: "actions", viewMode: "list" })).toBe(4);
    expect(countDrawerFilters(filters, { tab: "actions", viewMode: "board" })).toBe(3);
    expect(countDrawerFilters(filters, { tab: "blockers", viewMode: "list" })).toBe(2);
    expect(hasAnyActiveFilters(DEFAULT_FOLLOWUP_FILTERS, { tab: "all", viewMode: "list" })).toBe(false);
  });

  it("groups active follow-ups by due bucket, keeping their order", () => {
    const now = "2026-12-13T10:00:00Z";
    const items = [
      makeAction({ id: "late", dueAt: "2026-12-30T10:00:00Z" }),
      makeAction({ id: "over", dueAt: "2026-12-12T10:00:00Z" }),
      makeAction({ id: "today", dueAt: "2026-12-13T17:00:00Z" }),
      makeAction({ id: "week", dueAt: "2026-12-16T10:00:00Z" }),
    ];
    const groups = groupFollowUpsByDue(items, { nowIso: now, workspaceTimezone: "UTC" });
    expect(groups.map((g) => [g.bucket, g.items.map((i) => i.id)])).toEqual([
      ["overdue", ["over"]],
      ["today", ["today"]],
      ["week", ["week"]],
      ["later", ["late"]],
    ]);
    expect(groupFollowUpsByDue([], { nowIso: now })).toEqual([]);
  });
});
