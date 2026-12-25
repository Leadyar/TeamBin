import { describe, expect, it } from "vitest";
import {
  analysisPeriod,
  analysisSteps,
  coverageAreas,
  defaultAnalysisRange,
  formatElapsed,
  groupDateIssues,
  startOfDayIso,
} from "./oneOnOneAnalysis";
import type { OneOnOneAnalysis } from "./tauri/meetings";

function analysis(partial: Partial<OneOnOneAnalysis["result"]>): OneOnOneAnalysis {
  return {
    id: "a1",
    meetingNoteId: "n1",
    personId: "p1",
    periodStart: "",
    periodEnd: "",
    model: "opus",
    costUsd: 0,
    taskRefs: { T1: "task-1", T2: "task-2", T3: "task-3" },
    createdAt: "",
    result: {
      summary: "",
      strengths: [],
      concerns: [],
      dataIssues: [],
      talkingPoints: [],
      questions: [],
      followUps: [],
      dateChecks: [],
      taskCount: 3,
      tasksSent: 3,
      ...partial,
    },
  };
}

describe("defaultAnalysisRange", () => {
  it("starts at the previous 1:1", () => {
    expect(defaultAnalysisRange("2026-12-01T09:00:00Z", "2026-12-15T09:00:00Z", "UTC")).toEqual({
      from: "2026-12-01",
      to: "2026-12-15",
    });
  });

  it("falls back to 30 days without an earlier 1:1, or when it is not earlier", () => {
    expect(defaultAnalysisRange(null, "2026-12-31T09:00:00Z", "UTC")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(defaultAnalysisRange("2026-12-31T08:00:00Z", "2026-12-31T09:00:00Z", "UTC").from).toBe("2026-12-01");
  });

  it("uses the workspace timezone for the day", () => {
    // 22:00 UTC is already the next day in Tehran.
    expect(defaultAnalysisRange(null, "2026-12-14T22:00:00Z", "Asia/Tehran").to).toBe("2026-12-15");
  });
});

describe("analysisPeriod", () => {
  it("covers both days in full, in the workspace timezone", () => {
    expect(analysisPeriod("2026-12-01", "2026-12-15", "UTC")).toEqual({
      periodStart: "2026-12-01T00:00:00.000Z",
      periodEnd: "2026-12-16T00:00:00.000Z",
    });
    // Tehran is UTC+3:30 all year.
    expect(analysisPeriod("2026-12-01", "2026-12-01", "Asia/Tehran")).toEqual({
      periodStart: "2026-11-30T20:30:00.000Z",
      periodEnd: "2026-12-01T20:30:00.000Z",
    });
  });

  it("handles a day that starts after a DST change", () => {
    // New York moves to UTC-4 on 2026-03-08.
    expect(startOfDayIso("2026-03-09", "America/New_York")).toBe("2026-03-09T04:00:00.000Z");
    expect(startOfDayIso("2026-03-08", "America/New_York")).toBe("2026-03-08T05:00:00.000Z");
  });
});

describe("groupDateIssues", () => {
  it("joins checks and Claude's notes per task, local checks first", () => {
    const grouped = groupDateIssues(
      analysis({
        dateChecks: [{ taskRef: "T3", kind: "completed_before_start", detail: "x" }],
        dataIssues: [
          { taskRef: "T2", issue: "low one", effectOnScore: "", confidence: "low" },
          { taskRef: "T1", issue: "high one", effectOnScore: "", confidence: "high" },
          { taskRef: "T3", issue: "explains", effectOnScore: "no work time", confidence: "high" },
        ],
      }),
    );
    expect(grouped.map((item) => item.taskRef)).toEqual(["T3", "T1", "T2"]);
    expect(grouped[0]).toMatchObject({ taskId: "task-3", checks: [{ kind: "completed_before_start" }], ai: [{ issue: "explains" }] });
  });

  it("puts Claude's most confident note on a task first", () => {
    const [item] = groupDateIssues(
      analysis({
        dataIssues: [
          { taskRef: "T1", issue: "maybe", effectOnScore: "a", confidence: "low" },
          { taskRef: "T1", issue: "surely", effectOnScore: "b", confidence: "high" },
        ],
      }),
    );
    expect(item.ai.map((issue) => issue.issue)).toEqual(["surely", "maybe"]);
  });

  it("is empty when nothing was found", () => {
    expect(groupDateIssues(analysis({}))).toEqual([]);
  });
});

describe("analysisSteps", () => {
  const progress = (step: "reading" | "asking" | "saving") => ({
    meetingNoteId: "n1",
    step,
    startedAt: "",
    stepStartedAt: "",
    coverage: null,
  });

  it("marks the steps before the current one as done", () => {
    expect(analysisSteps(progress("asking")).map((s) => s.state)).toEqual(["done", "done", "current", "pending"]);
    expect(analysisSteps(progress("saving")).map((s) => s.state)).toEqual(["done", "done", "done", "current"]);
  });

  it("starts at reading before the first update arrives", () => {
    expect(analysisSteps(null).map((s) => s.state)).toEqual(["current", "pending", "pending", "pending"]);
  });
});

describe("formatElapsed", () => {
  it("splits into hours, minutes and seconds", () => {
    expect(formatElapsed(72_500)).toEqual({ hours: 0, minutes: 1, seconds: 12 });
    expect(formatElapsed(3_725_000)).toEqual({ hours: 1, minutes: 2, seconds: 5 });
    expect(formatElapsed(-5)).toEqual({ hours: 0, minutes: 0, seconds: 0 });
  });
});

describe("coverageAreas", () => {
  it("lists the parts that were read and skips empty ones", () => {
    const areas = coverageAreas({
      tasks: 12,
      tasksSent: 12,
      statusChanges: 30,
      dueDateChanges: 0,
      reviews: 4,
      postponements: 0,
      leadNotes: 2,
      followUps: 0,
      previousOneOnOnes: 1,
      dateFindings: 3,
    });
    expect(areas.map((a) => a.area)).toEqual(["tasks", "statusChanges", "reviews", "leadNotes", "previousOneOnOnes"]);
  });
});
