import { describe, expect, it } from "vitest";
import {
  buildInitialStageDrafts,
  computeTransitionStages,
  resolveStageTimestamps,
} from "./taskTransition";

const at = (localDateTime: string) => new Date(localDateTime).toISOString();

describe("taskTransition", () => {
  it("computes multi-stage forward transitions, same-stage edits, and backward/cancel transitions", () => {
    expect(computeTransitionStages("pending", "completed")).toEqual([
      "in_progress",
      "ready_for_qa",
      "ready_for_deploy",
      "completed",
    ]);
    expect(computeTransitionStages("completed", "completed")).toEqual([
      "in_progress",
      "ready_for_qa",
      "ready_for_deploy",
      "completed",
    ]);
    expect(computeTransitionStages("in_progress", "ready_for_deploy")).toEqual([
      "in_progress",
      "ready_for_qa",
      "ready_for_deploy",
    ]);
    expect(computeTransitionStages("completed", "in_progress")).toEqual(["in_progress"]);
    expect(computeTransitionStages("in_progress", "cancelled")).toEqual(["cancelled"]);
    expect(computeTransitionStages("cancelled", "in_progress")).toEqual(["in_progress"]);
    expect(computeTransitionStages("pending", "pending")).toEqual(["pending"]);
    expect(computeTransitionStages("ready_for_qa", "blocked")).toEqual(["blocked"]);
    expect(computeTransitionStages("blocked", "blocked")).toEqual(["blocked"]);
    expect(computeTransitionStages("blocked", "ready_for_qa")).toEqual(["ready_for_qa"]);
  });

  it("suggests now for the new status and leaves skipped stages empty", () => {
    const drafts = buildInitialStageDrafts(
      computeTransitionStages("in_progress", "completed"),
      "in_progress",
      { in_progress: at("2026-05-01T09:00") },
      new Date("2026-05-08T15:00"),
    );
    expect(drafts).toEqual([
      { status: "in_progress", localDateTime: "2026-05-01T09:00", optional: false },
      { status: "ready_for_qa", localDateTime: "", optional: true },
      { status: "ready_for_deploy", localDateTime: "", optional: true },
      { status: "completed", localDateTime: "2026-05-08T15:00", optional: false },
    ]);
  });

  it("does not reuse the time of an earlier round after rework", () => {
    const recorded = {
      in_progress: at("2026-05-01T09:00"),
      ready_for_deploy: at("2026-05-02T09:00"),
    };
    const now = new Date("2026-05-08T15:00");
    expect(buildInitialStageDrafts(["in_progress"], "ready_for_deploy", recorded, now)).toEqual([
      { status: "in_progress", localDateTime: "2026-05-08T15:00", optional: false },
    ]);
    expect(
      buildInitialStageDrafts(
        computeTransitionStages("in_progress", "ready_for_deploy"),
        "in_progress",
        recorded,
        now,
      ).map((draft) => draft.localDateTime),
    ).toEqual(["2026-05-01T09:00", "", "2026-05-08T15:00"]);
  });

  it("keeps equal times as entered and leaves out empty optional stages", () => {
    const res = resolveStageTimestamps([
      { status: "in_progress", localDateTime: "2026-05-01T10:00", optional: false },
      { status: "ready_for_deploy", localDateTime: "", optional: true },
      { status: "completed", localDateTime: "2026-05-01T10:00", optional: false },
    ]);
    expect(res.hasError).toBe(false);
    expect(res.stages.map((stage) => stage.iso)).toEqual([
      at("2026-05-01T10:00"),
      null,
      at("2026-05-01T10:00"),
    ]);
  });

  it("flags out-of-order times across an empty stage and missing required times", () => {
    const res = resolveStageTimestamps([
      { status: "in_progress", localDateTime: "2026-05-01T10:30", optional: false },
      { status: "ready_for_deploy", localDateTime: "", optional: true },
      { status: "completed", localDateTime: "2026-05-01T10:15", optional: false },
    ]);
    expect(res.hasError).toBe(true);
    expect(res.stages[2].orderError).toBe(true);
    expect(
      resolveStageTimestamps([{ status: "completed", localDateTime: "", optional: false }]).hasError,
    ).toBe(true);
  });
});
