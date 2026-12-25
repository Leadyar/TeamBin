import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { getTranslator } from "../../lib/i18n";
import type {
  PersonalBlocker,
  PersonalFlowMetrics,
  PersonalImprovement,
  PersonalScorecard,
  PersonalScoreDimension,
} from "../../lib/tauri";
import {
  PersonalBlockersPanel,
  PersonalFlowPanel,
  PersonalImprovementsPanel,
  PersonalScorecardPanel,
} from "./PersonalInsights";
import { formatMinutes, percentage } from "./personalReportFormat";

const t = getTranslator("en");
const locale = "en";
const sharedProps = {
  t,
  locale,
  workspaceTimezone: "UTC",
  calendarSystem: "gregorian" as const,
};

function blocker(overrides: Partial<PersonalBlocker>): PersonalBlocker {
  return {
    kind: "stalled_in_progress",
    severity: "medium",
    sourceId: "source-1",
    taskId: "task-1",
    title: "Untitled task",
    detail: null,
    since: "2026-06-01T08:00:00Z",
    ageMinutes: 150,
    reasons: [],
    ...overrides,
  };
}

function improvement(overrides: Partial<PersonalImprovement>): PersonalImprovement {
  return {
    code: "low_on_time",
    kind: "improvement",
    severity: "medium",
    unit: "ratio",
    value: 0.5,
    threshold: 0.8,
    sampleSize: 4,
    taskIds: [],
    ...overrides,
  };
}

function dimension(overrides: Partial<PersonalScoreDimension>): PersonalScoreDimension {
  return {
    key: "delivery",
    score: null,
    sampleSize: 0,
    confidence: "none",
    inputs: [],
    ...overrides,
  };
}

function flow(overrides: Partial<PersonalFlowMetrics>): PersonalFlowMetrics {
  return {
    createdCount: 0,
    carriedOverCount: 0,
    overdueOpenCount: 0,
    wipCount: 0,
    stalledCount: 0,
    waitingDeployCount: 0,
    reopenedCount: 0,
    cycleTimeMedianMinutes: null,
    cycleTimeP85Minutes: null,
    leadTimeMedianMinutes: null,
    deployWaitMedianMinutes: null,
    ...overrides,
  };
}

describe("PersonalInsights", () => {
  it("shows the empty blockers message and a zero count", () => {
    const markup = renderToStaticMarkup(createElement(PersonalBlockersPanel, { ...sharedProps, blockers: [] }));

    expect(markup).toContain("No blockers found.");
    expect(markup).toContain("Blockers (0)");
    expect(markup).not.toContain("personal-blocker-list");
  });

  it("renders translated blocker kinds, titles, details, reasons and severity class", () => {
    const markup = renderToStaticMarkup(
      createElement(PersonalBlockersPanel, {
        ...sharedProps,
        blockers: [
          blocker({
            kind: "stalled_in_progress",
            severity: "high",
            sourceId: "s-stalled",
            title: "Release notes draft",
            ageMinutes: 150,
          }),
          blocker({
            kind: "open_review_flag",
            severity: "medium",
            sourceId: "s-flag",
            title: "Vendor invoice review",
            detail: "Waiting on legal sign-off",
          }),
          blocker({
            kind: "repeat_postponement",
            severity: "medium",
            sourceId: "s-repeat",
            title: "Database migration",
            reasons: ["Waiting on API", "Scope change"],
          }),
        ],
      }),
    );

    expect(markup).toContain("Blockers (3)");
    expect(markup).toContain("Stalled in progress");
    expect(markup).toContain("Open review flag");
    expect(markup).toContain("Postponed repeatedly");
    expect(markup).toContain("Release notes draft");
    expect(markup).toContain("Vendor invoice review");
    expect(markup).toContain("Waiting on legal sign-off");
    expect(markup).toContain("Reasons: Waiting on API and Scope change");
    expect(markup).toContain("(2.5 hours)");
    expect(markup).toContain("personal-blocker is-high");
    expect(markup).toContain("personal-blocker is-medium");
  });

  it("separates strengths from improvements, formats measurements and resolves task names", () => {
    const markup = renderToStaticMarkup(
      createElement(PersonalImprovementsPanel, {
        t,
        locale,
        taskNames: { t1: "Fix login", t2: "Ship reports" },
        improvements: [
          improvement({
            code: "low_on_time",
            kind: "improvement",
            severity: "high",
            unit: "ratio",
            value: 0.25,
            threshold: 0.8,
            sampleSize: 8,
            taskIds: ["t1", "t-missing"],
          }),
          improvement({
            code: "stalled_work",
            kind: "improvement",
            severity: "medium",
            unit: "count",
            value: 2,
            threshold: 0,
            sampleSize: 3,
            taskIds: [],
          }),
          improvement({
            code: "reliable_delivery",
            kind: "strength",
            severity: "low",
            unit: "ratio",
            value: 0.95,
            threshold: 0.8,
            sampleSize: 10,
            taskIds: ["t2"],
          }),
        ],
      }),
    );

    expect(markup).toContain("Improvement focus (2)");
    expect(markup).toContain("Strengths to keep");
    expect(markup).toContain("Deliver more tasks by their committed date");
    expect(markup).toContain("25% · target 80%");
    expect(markup).toContain("Work is stalled in progress");
    expect(markup).toContain("2 · 3 items");
    expect(markup).not.toContain("limit");
    expect(markup).toContain("Reliably delivers by the committed date");
    expect(markup).toContain("95% · 10 items");
    expect(markup).toContain("1 related task: Fix login");
    expect(markup).toContain("1 related task: Ship reports");
    expect(markup).not.toContain("t-missing");
  });

  it("shows the empty improvements message and omits the strengths heading without strengths", () => {
    const markup = renderToStaticMarkup(
      createElement(PersonalImprovementsPanel, { t, locale, taskNames: {}, improvements: [] }),
    );

    expect(markup).toContain("No improvement signals in this period.");
    expect(markup).toContain("Improvement focus (0)");
    expect(markup).not.toContain("Strengths to keep");
  });

  it("renders nothing for a scorecard without dimensions", () => {
    const scorecard: PersonalScorecard = { overall: null, overallConfidence: "none", dimensions: [] };

    expect(renderToStaticMarkup(createElement(PersonalScorecardPanel, { scorecard, t }))).toBe("");
  });

  it("renders dimension names, rounded scores, input percentages and sample labels", () => {
    const scorecard: PersonalScorecard = {
      overall: 82.4,
      overallConfidence: "high",
      dimensions: [
        dimension({
          key: "delivery",
          score: 75.4,
          sampleSize: 4,
          confidence: "medium",
          inputs: [{ key: "on_time", value: 0.75, sampleSize: 4 }],
        }),
        dimension({
          key: "predictability",
          score: null,
          sampleSize: 1,
          confidence: "none",
          inputs: [{ key: "plan_stability", value: 1, sampleSize: 1 }],
        }),
      ],
    };

    const markup = renderToStaticMarkup(createElement(PersonalScorecardPanel, { scorecard, t }));

    expect(markup).toContain("Delivery");
    expect(markup).toContain("Predictability");
    expect(markup).toContain(">75<");
    expect(markup).toContain("Not measured");
    expect(markup).toContain("Delivered by the commitment");
    expect(markup).toContain("75% · 4 items");
    expect(markup).toContain("100% · 1 item");
    expect(markup).toContain("Not postponed in the period");
    expect(markup).toContain(">82<");
    expect(markup).toContain("High confidence");
  });

  it("explains a missing overall score when fewer than three dimensions are measured", () => {
    const scorecard: PersonalScorecard = {
      overall: null,
      overallConfidence: "none",
      dimensions: [dimension({ key: "quality", score: null, confidence: "none" })],
    };

    const markup = renderToStaticMarkup(createElement(PersonalScorecardPanel, { scorecard, t }));

    expect(markup).toContain("Needs at least three measured dimensions");
    expect(markup).toContain("Quality");
  });

  it("renders a dash for missing durations and formatted durations for present ones", () => {
    const markup = renderToStaticMarkup(
      createElement(PersonalFlowPanel, {
        flow: flow({ wipCount: 3, stalledCount: 1, cycleTimeMedianMinutes: 90 }),
        t,
      }),
    );

    expect(markup).toContain("Cycle time, median</dt><dd>1.5 hours</dd>");
    expect(markup).toContain("In progress</dt><dd>3</dd>");
    // Cycle p85, lead time and deploy wait are null in this fixture.
    expect(markup.split("<dd>—</dd>").length - 1).toBe(3);
  });

  it("formats minutes and percentages at their edges", () => {
    expect(formatMinutes(0, "h", "m")).toBe("0m");
    expect(formatMinutes(45, "h", "m")).toBe("45m");
    expect(formatMinutes(60, "h", "m")).toBe("1h");
    expect(formatMinutes(90, "h", "m")).toBe("1h 30m");
    expect(formatMinutes(150, "h", "m")).toBe("2h 30m");
    expect(percentage(0)).toBe("0%");
    expect(percentage(0.256)).toBe("26%");
    expect(percentage(1)).toBe("100%");
  });
});
