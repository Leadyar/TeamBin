import { describe, expect, it } from "vitest";
import { taskExecutionStatusTimestamp } from "./taskTimeline";

const task = {
  createdAt: "2026-04-02T08:00:00Z",
  startAt: "2026-04-02T09:00:00Z",
  completedAt: null,
};

describe("task execution status timestamps", () => {
  it("does not use the planned due date for ready_for_deploy", () => {
    expect(
      taskExecutionStatusTimestamp("ready_for_deploy", task, []),
    ).toBeNull();
  });

  it("uses the recorded ready_for_deploy event timestamp", () => {
    expect(
      taskExecutionStatusTimestamp("ready_for_deploy", task, [
        { toExecutionStatus: "ready_for_deploy", occurredAt: "2026-04-02T11:30:00Z" },
      ]),
    ).toBe("2026-04-02T11:30:00Z");
  });

  it("shows since when a task is blocked, and nothing once it is not", () => {
    const blockedAgain = [
      { toExecutionStatus: "blocked" as const, occurredAt: "2026-04-05T08:00:00Z" },
      { toExecutionStatus: "blocked" as const, occurredAt: "2026-04-02T10:00:00Z" },
      { toExecutionStatus: "in_progress" as const, occurredAt: "2026-04-03T08:00:00Z" },
      { toExecutionStatus: null, occurredAt: "2026-04-05T09:00:00Z" },
      { toExecutionStatus: "blocked" as const, occurredAt: "2026-04-06T08:00:00Z" },
    ];
    expect(taskExecutionStatusTimestamp("blocked", task, blockedAgain)).toBe("2026-04-05T08:00:00Z");
    expect(taskExecutionStatusTimestamp("blocked", task, blockedAgain.slice(1, 3))).toBeNull();
  });
});
