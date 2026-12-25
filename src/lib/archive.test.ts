import { describe, expect, it } from "vitest";
import type { TaskInstance, TaskTemplate } from "./tauri";
import {
  EMPTY_ARCHIVE_FILTERS,
  adjacentMonth,
  buildArchiveIndex,
  countByStage,
  filterArchive,
  groupByDay,
  hasArchiveFilters,
  matchesStage,
} from "./archive";

function makeTask(id: string, overrides: Partial<TaskInstance> = {}): TaskInstance {
  return {
    id,
    templateId: `tpl-${id}`,
    workspaceId: "ws-1",
    checklistInstanceId: null,
    assigneeId: null,
    originalDueAt: "2026-11-24T12:00:00Z",
    dueAt: "2026-11-24T12:00:00Z",
    deadlineAt: null,
    completedAt: null,
    executionStatus: "completed",
    verificationStatus: "unverified",
    importance: "medium",
    outcomeVisibility: "observable",
    sortOrder: 0,
    createdAt: "2026-11-20T08:00:00Z",
    ...overrides,
  };
}

const tasks = [
  makeTask("open", { executionStatus: "pending" }),
  makeTask("late", { completedAt: "2026-12-02T09:00:00Z", dueAt: "2026-11-28T12:00:00Z" }),
  makeTask("early", { completedAt: "2026-12-02T07:00:00Z" }),
  makeTask("nov", { completedAt: "2026-11-15T10:00:00Z", importance: "high", assigneeId: "p-1" }),
  makeTask("cancel", { executionStatus: "cancelled", dueAt: "2026-10-03T12:00:00Z" }),
];

describe("buildArchiveIndex", () => {
  const index = buildArchiveIndex(tasks, "UTC", "gregorian");

  it("keeps only done and cancelled tasks and counts them", () => {
    expect(index.all.map((e) => e.task.id)).toEqual(["late", "early", "nov", "cancel"]);
    expect(index.totals).toEqual({ all: 4, completed: 3, cancelled: 1 });
  });

  it("files tasks by completion date, falling back to the planned date", () => {
    const late = index.all.find((e) => e.task.id === "late")!;
    expect(late.dayKey).toBe("2026-12-02");
    expect(index.all.find((e) => e.task.id === "cancel")!.dayKey).toBe("2026-10-03");
  });

  it("lists months newest first", () => {
    expect(index.months).toEqual(["2026-12-01", "2026-11-01", "2026-10-01"]);
    expect(index.byMonth.get("2026-12-01")).toHaveLength(2);
  });

  it("groups months by the Jalali calendar when asked", () => {
    // 2026-11-15 and 2026-12-02 both fall in Azar 1405, which starts on 2026-11-22.
    const jalali = buildArchiveIndex(tasks, "UTC", "jalali");
    expect(jalali.byMonth.get("2026-11-22")?.map((e) => e.task.id)).toEqual(["late", "early"]);
    expect(jalali.byMonth.get("2026-10-23")?.map((e) => e.task.id)).toEqual(["nov"]);
  });
});

describe("filters, stages and grouping", () => {
  const index = buildArchiveIndex(tasks, "UTC", "gregorian");
  const templates = new Map<string, TaskTemplate>([
    ["tpl-nov", { id: "tpl-nov", name: "Release notes", description: null } as unknown as TaskTemplate],
  ]);

  it("filters by keyword, person and minimum importance", () => {
    const by = (patch: object) =>
      filterArchive(index.all, { ...EMPTY_ARCHIVE_FILTERS, ...patch }, templates).map((e) => e.task.id);
    expect(by({ query: "release" })).toEqual(["nov"]);
    expect(by({ personIds: ["p-1"] })).toEqual(["nov"]);
    expect(by({ minImportance: "high" })).toEqual(["nov"]);
    expect(filterArchive(index.all, EMPTY_ARCHIVE_FILTERS, templates)).toBe(index.all);
  });

  it("counts and matches stages", () => {
    expect(countByStage(index.all)).toEqual({ all: 4, completed: 3, cancelled: 1 });
    expect(index.all.filter((e) => matchesStage(e, "cancelled")).map((e) => e.task.id)).toEqual(["cancel"]);
  });

  it("groups consecutive entries by day", () => {
    expect(groupByDay(index.all).map((g) => [g.dayKey, g.entries.length])).toEqual([
      ["2026-12-02", 2],
      ["2026-11-15", 1],
      ["2026-10-03", 1],
    ]);
  });

  it("steps between months that hold tasks", () => {
    expect(adjacentMonth(index.months, "2026-12-01", true)).toBe("2026-11-01");
    expect(adjacentMonth(index.months, "2026-12-01", false)).toBeNull();
    expect(adjacentMonth(index.months, "2026-10-01", true)).toBeNull();
    expect(adjacentMonth(index.months, "1999-01-01", true)).toBe("2026-12-01");
  });

  it("reports whether any filter is set", () => {
    expect(hasArchiveFilters(EMPTY_ARCHIVE_FILTERS)).toBe(false);
    expect(hasArchiveFilters({ ...EMPTY_ARCHIVE_FILTERS, query: "x" })).toBe(true);
  });
});
