import { describe, expect, it } from "vitest";
import { profilePeriodStart, splitProfileTasks } from "./personProfile";

const task = (id: string, executionStatus: string, extra: object = {}) => ({
  id,
  executionStatus,
  isOverdue: false,
  commitmentAt: null as string | null,
  dueAt: "2026-12-20T00:00:00Z",
  completedAt: null as string | null,
  ...extra,
});

describe("personProfile", () => {
  it("puts overdue open work first and newest finished work first", () => {
    const { open, done } = splitProfileTasks([
      task("a", "pending", { dueAt: "2026-12-10T00:00:00Z" }),
      task("b", "in_progress", { isOverdue: true, dueAt: "2026-12-15T00:00:00Z" }),
      task("c", "completed", { completedAt: "2026-12-01T00:00:00Z" }),
      task("d", "completed", { completedAt: "2026-12-05T00:00:00Z" }),
      task("e", "cancelled"),
    ]);
    expect(open.map((item) => item.id)).toEqual(["b", "a"]);
    expect(done.map((item) => item.id)).toEqual(["d", "c"]);
  });

  it("computes the period start", () => {
    expect(profilePeriodStart(30, new Date("2026-12-31T00:00:00Z"))).toBe("2026-12-01T00:00:00.000Z");
  });
});
