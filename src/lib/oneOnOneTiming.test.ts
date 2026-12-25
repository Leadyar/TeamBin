import { describe, expect, it } from "vitest";
import { getTranslator } from "./i18n";
import type { PersonalKpiPersonSummary, PersonalKpiTaskDetail } from "./tauri";
import { durationText, oneOnOneTiming, timingEvidence } from "./oneOnOneTiming";

const task = (id: string, overrides: Partial<PersonalKpiTaskDetail>) =>
  ({ taskId: id, templateName: `Task ${id}`, completedAt: "2026-12-01T10:00:00Z", isOnTime: null, slipMinutes: null, completedInPeriod: true, ...overrides }) as PersonalKpiTaskDetail;

function summary(tasks: PersonalKpiTaskDetail[]): PersonalKpiPersonSummary {
  return {
    tasks,
    postponedCount: 2,
    postponedOccurrenceTotal: 5,
    approvedCount: 3,
    rejectedOrFollowupCount: 1,
    flow: { reopenedCount: 1, overdueOpenCount: 0, cycleTimeMedianMinutes: 600, cycleTimeP85Minutes: 3000 },
  } as unknown as PersonalKpiPersonSummary;
}

describe("oneOnOneTiming", () => {
  it("measures delivery against the committed date", () => {
    const timing = oneOnOneTiming(
      summary([
        task("a", { isOnTime: true, slipMinutes: -60 }),
        task("b", { isOnTime: false, slipMinutes: 1440 }),
        task("c", { isOnTime: false, slipMinutes: 4320 }),
        task("d", { isOnTime: null }),
        task("e", { completedAt: null }),
        task("f", { isOnTime: true, completedInPeriod: false }),
      ]),
    );
    expect(timing).toMatchObject({ completed: 4, committed: 3, onTime: 1, late: 2, medianLateMinutes: 2880, postponements: 5 });
    expect(timing.onTimeRate).toBeCloseTo(1 / 3);
    expect(timing.worstSlips.map((slip) => slip.taskId)).toEqual(["c", "b"]);
  });

  it("reads durations in days, hours or minutes and writes evidence lines", () => {
    const t = getTranslator("en");
    expect(durationText(t, 2880)).toBe("2 days");
    expect(durationText(t, 1440 * 1.5)).toBe("1.5 days");
    expect(durationText(t, 120)).toBe("2 hours");
    expect(durationText(t, 5)).toBe("5 minutes");
    expect(durationText(getTranslator("fa"), 2880)).toBe("۲ روز");
    const evidence = timingEvidence(t, oneOnOneTiming(summary([task("a", { isOnTime: false, slipMinutes: 1440 })])));
    expect(evidence.reliability).toBe("0 of 1 on time (0%), 1 reopened.");
    expect(evidence.estimation).toMatch(/1 of 1 late, usually by 1 day; dates moved 5 times/);
    expect(evidence.quality).toBe("Reviews: 3 approved, 1 sent back.");
    expect(evidence.bottleneck).toBeUndefined();
  });
});
