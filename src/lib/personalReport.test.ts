import { describe, expect, it } from "vitest";
import { getTranslator } from "./i18n";
import type { PersonalKpiPersonSummary, PersonalKpiTaskDetail } from "./tauri";
import { busyShare, dayActivity, labelRows, medianLateMinutes, personHeadline, personNarrative } from "./personalReport";

const task = (overrides: Partial<PersonalKpiTaskDetail>) =>
  ({ taskId: "x", templateName: "x", startAt: null, readyForDeployAt: null, completedAt: null, completedInPeriod: true, slipMinutes: null, reviews: [], evidence: [], ...overrides }) as PersonalKpiTaskDetail;

function row(overrides: Partial<PersonalKpiPersonSummary> = {}): PersonalKpiPersonSummary {
  return {
    personId: "p",
    displayName: "Sara",
    assignedCount: 18,
    completedCount: 6,
    inProgressCount: 4,
    completionRate: 6 / 18,
    onTimeCount: 1,
    onTimeSample: 6,
    postponedCount: 2,
    approvedCount: 3,
    rejectedOrFollowupCount: 1,
    ratedReviewCount: 2,
    reviewCount: 2,
    averageQualityScore: 4.5,
    evidenceCount: 3,
    weightedDeliveryPoints: 13,
    unresolvedProblemCount: 0,
    unlinkedJiraTaskCount: 1,
    blockers: [{}, {}] as PersonalKpiPersonSummary["blockers"],
    tasks: [task({ completedAt: "2026-12-01T10:00:00Z", slipMinutes: 2880 }), task({ completedAt: "2026-12-02T10:00:00Z", slipMinutes: 1440 })],
    flow: {
      createdCount: 0,
      carriedOverCount: 2,
      overdueOpenCount: 1,
      wipCount: 4,
      stalledCount: 0,
      waitingDeployCount: 0,
      reopenedCount: 0,
      cycleTimeMedianMinutes: 1080,
      cycleTimeP85Minutes: 2700,
      leadTimeMedianMinutes: null,
      deployWaitMedianMinutes: 540,
      devTimeMedianMinutes: 540,
      deployWaitOverLimitCount: 1,
      busyMinutes: 5400,
      availableMinutes: 10800,
    },
    ...overrides,
  } as PersonalKpiPersonSummary;
}

describe("personal report figures", () => {
  it("builds headline tiles from medians and shares, never summed spans", () => {
    const tiles = personHeadline(getTranslator("en"), row(), 540);
    const byKey = Object.fromEntries(tiles.map((tile) => [tile.key, tile]));
    expect(byKey.delivery.value).toBe("6 of 18");
    expect(byKey.delivery.details).toEqual(["33% of the work in scope", "13 weighted points", "2 tasks carried into the next period"]);
    expect(byKey.onTime.value).toBe("17%");
    expect(byKey.onTime.tone).toBe("bad");
    expect(byKey.onTime.details).toEqual(["1 of 6 with a committed date", "Late ones usually by 1.5 days", "Dates moved on 2 tasks"]);
    // 1080 working minutes at 9-hour days is 2 working days.
    expect(byKey.speed.value).toBe("2 working days");
    expect(byKey.speed.details).toEqual([
      "Slow ones (85%): 5 working days",
      "Development time: 1 working day",
      "Deployment time: 1 working day, 1 task over the limit",
    ]);
    expect(byKey.load.value).toBe("50%");
    expect(byKey.load.details[0]).toBe("10 working days of 20 working days available had work in development");
    expect(byKey.quality.value).toBe("4.5 / 5");
    expect(byKey.quality.details).toContain("75% approved on the first review");
  });

  it("lists every measured stage between start and done", () => {
    const stages = [
      { stage: "waiting", medianMinutes: 540, sampleSize: 4, limitMinutes: 60, withinLimitCount: 0 },
      { stage: "development", medianMinutes: 1080, sampleSize: 4, limitMinutes: 1620, withinLimitCount: 4 },
      { stage: "testing", medianMinutes: 540, sampleSize: 5, limitMinutes: 1080, withinLimitCount: 3 },
      { stage: "release", medianMinutes: null, sampleSize: 0, limitMinutes: 540, withinLimitCount: 0 },
    ] as const;
    const flow = { ...row().flow, stages: [...stages], cycleTimeP85Minutes: null };
    const speed = personHeadline(getTranslator("en"), row({ flow }), 540).find((tile) => tile.key === "speed");
    expect(speed?.details).toEqual([
      "Development time: 2 working days",
      "Testing time: 1 working day, 2 tasks over the limit",
    ]);
    expect(speed?.tone).toBe("warn");
  });

  it("handles missing data and older saved reports", () => {
    const old = row({ flow: { ...row().flow, busyMinutes: undefined, availableMinutes: undefined, devTimeMedianMinutes: undefined, cycleTimeMedianMinutes: null, cycleTimeP85Minutes: null, deployWaitMedianMinutes: null, deployWaitOverLimitCount: undefined }, onTimeSample: 0, averageQualityScore: null, ratedReviewCount: 0 });
    const tiles = personHeadline(getTranslator("en"), old, 1440);
    expect(tiles.map((tile) => tile.value)).toEqual(["6 of 18", "—", "—", "—", "—"]);
    expect(busyShare(old)).toBeNull();
    expect(tiles[2].details).toEqual(["No finished task with a start date"]);
  });

  it("writes the summary from the same figures, in Persian too", () => {
    const en = personNarrative(getTranslator("en"), "en", "Sara", row(), 540);
    expect(en).toBe(
      "In this period, Sara finished 6 of 18 tasks in scope. 1 of 6 with a committed date were on time (17%). A task usually took 2 working days from start to done, including 1 working day waiting for release. Work was in development during 50% of the available working time. Received 2 reviews (average quality score: 4.5 out of 5). 2 blockers need attention. 1 task was recorded without a linked Jira issue.",
    );
    const fa = personNarrative(getTranslator("fa"), "fa", "سارا", row(), 540);
    expect(fa).toContain("۲ روز کاری");
    expect(fa).toContain("۵۰٪");
  });

  it("counts tasks per day by stage", () => {
    const key = (iso: string) => iso.slice(0, 10);
    const day = dayActivity(
      [
        task({ startAt: "2026-12-01T09:00:00Z", readyForDeployAt: "2026-12-03T09:00:00Z", completedAt: "2026-12-04T09:00:00Z" }),
        task({ startAt: "2026-12-02T09:00:00Z", completedAt: "2026-12-02T17:00:00Z" }),
        task({ startAt: "2026-12-03T09:00:00Z" }),
      ],
      key,
      "2026-12-05T09:00:00Z",
    );
    expect(day("2026-12-01")).toEqual({ inDevelopment: 1, inTesting: 0, waitingRelease: 0, completed: 0 });
    expect(day("2026-12-02")).toEqual({ inDevelopment: 2, inTesting: 0, waitingRelease: 0, completed: 1 });
    expect(day("2026-12-03")).toEqual({ inDevelopment: 1, inTesting: 0, waitingRelease: 1, completed: 0 });
    expect(day("2026-12-04")).toEqual({ inDevelopment: 1, inTesting: 0, waitingRelease: 0, completed: 1 });
  });

  it("counts work that testing sent back as development again", () => {
    const day = dayActivity(
      [
        task({
          startAt: "2026-12-01T09:00:00Z",
          readyForDeployAt: null,
          completedAt: "2026-12-05T09:00:00Z",
          stageSpans: [
            { stage: "development", startAt: "2026-12-01T09:00:00Z", endAt: "2026-12-02T09:00:00Z" },
            { stage: "testing", startAt: "2026-12-02T09:00:00Z", endAt: "2026-12-03T09:00:00Z" },
            { stage: "development", startAt: "2026-12-03T09:00:00Z", endAt: "2026-12-04T09:00:00Z" },
            { stage: "testing", startAt: "2026-12-04T09:00:00Z", endAt: "2026-12-05T09:00:00Z" },
          ],
        }),
      ],
      (iso) => iso.slice(0, 10),
      "2026-12-06T09:00:00Z",
    );
    const stages = ["01", "02", "03", "04"].map((date) => day(`2026-12-${date}`));
    expect(stages.map((at) => at.inDevelopment)).toEqual([1, 0, 1, 0]);
    expect(stages.map((at) => at.inTesting)).toEqual([0, 1, 0, 1]);
  });

  it("averages label time over the tasks that measured the stage", () => {
    const label = { label: "a", taskCount: 5, completedCount: 4, onTimeCount: 1, totalTimeMinutes: 900, devTimeMinutes: 600, deployTimeMinutes: 0, weightedDeliveryPoints: 4 };
    const [measured] = labelRows([{ ...label, devTaskCount: 3, qaTimeMinutes: 300, qaTaskCount: 1, deployTaskCount: 0 }]);
    expect([measured.devPerTask, measured.qaPerTask, measured.deployPerTask]).toEqual([200, 300, null]);
    // Older saved reports only know how many tasks were completed.
    const [old] = labelRows([label]);
    expect([old.devPerTask, old.qaPerTask, old.deployPerTask]).toEqual([150, null, null]);
  });

  it("finds the median lateness", () => {
    expect(medianLateMinutes(row().tasks)).toBe(2160);
  });
});
