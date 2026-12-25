import { describe, expect, it } from "vitest";
import {
  buildInitialStageDrafts,
  computeTransitionStages,
  resolveStageTimestamps,
} from "./taskTransition";

describe("taskTransition", () => {
  it("computes multi-stage forward transitions, same-stage edits, and backward/cancel transitions", () => {
    expect(computeTransitionStages("pending", "completed")).toEqual([
      "in_progress",
      "ready_for_deploy",
      "completed",
    ]);
    expect(computeTransitionStages("completed", "completed")).toEqual([
      "in_progress",
      "ready_for_deploy",
      "completed",
    ]);
    expect(computeTransitionStages("in_progress", "ready_for_deploy")).toEqual([
      "in_progress",
      "ready_for_deploy",
    ]);
    expect(computeTransitionStages("pending", "ready_for_deploy")).toEqual([
      "in_progress",
      "ready_for_deploy",
    ]);
    expect(computeTransitionStages("completed", "in_progress")).toEqual(["in_progress"]);
    expect(computeTransitionStages("in_progress", "cancelled")).toEqual(["cancelled"]);
    expect(computeTransitionStages("cancelled", "in_progress")).toEqual(["in_progress"]);
    expect(computeTransitionStages("pending", "pending")).toEqual(["pending"]);
  });

  it("auto-spaces identical or <5min timestamps by at least 5 minutes", () => {
    const res = resolveStageTimestamps([
      { status: "in_progress", localDateTime: "2026-05-01T10:00" },
      { status: "ready_for_deploy", localDateTime: "2026-05-01T10:00" },
      { status: "completed", localDateTime: "2026-05-01T10:02" },
    ]);
    expect(res.hasOrderError).toBe(false);
    expect(res.stages[0].autoAdjusted).toBe(false);
    expect(res.stages[1].autoAdjusted).toBe(true);
    expect(res.stages[1].resolvedLocal).toBe("2026-05-01T10:05");
    expect(res.stages[2].autoAdjusted).toBe(true);
    expect(res.stages[2].resolvedLocal).toBe("2026-05-01T10:10");
  });

  it("flags out-of-order timestamps when a later stage is earlier than the previous stage", () => {
    const res = resolveStageTimestamps([
      { status: "in_progress", localDateTime: "2026-05-01T10:30" },
      { status: "completed", localDateTime: "2026-05-01T10:15" },
    ]);
    expect(res.hasOrderError).toBe(true);
    expect(res.stages[1].orderError).toBe(true);
  });

  it("builds initial drafts spaced 5 minutes apart", () => {
    const base = new Date(2026, 4, 1, 9, 0, 0);
    const drafts = buildInitialStageDrafts(
      ["in_progress", "ready_for_deploy", "completed"],
      base,
    );
    expect(drafts.map((d) => d.localDateTime)).toEqual([
      "2026-05-01T09:00",
      "2026-05-01T09:05",
      "2026-05-01T09:10",
    ]);
  });
});
