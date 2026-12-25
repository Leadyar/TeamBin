import { describe, expect, it } from "vitest";
import { getTranslator } from "./i18n";
import type { FollowUpAction } from "./tauri";
import type { ResolvedCompetency } from "./competencies";
import type { OneOnOneTiming } from "./oneOnOneTiming";
import type { ReportInput } from "./oneOnOneReport";
import { buildOneOnOnePdf } from "./oneOnOnePdf";

const competency = (id: string, name: string) => ({ id, name, definition: "", bands: { low: "", mid: "", good: "", top: "" }, evidence: null, custom: false }) as ResolvedCompetency;
const score = (competencyId: string, selfScore: number | null, leadScore: number | null) => ({ meetingNoteId: "n", competencyId, selfScore, leadScore, note: "", updatedAt: "" });
const action = (title: string, status: FollowUpAction["status"] = "open") => ({ id: title, title, status, dueAt: "2026-12-29T00:00:00Z", assigneePersonId: "p" }) as FollowUpAction;
const timing: OneOnOneTiming = {
  completed: 10, committed: 8, onTime: 6, onTimeRate: 0.75, late: 2, medianLateMinutes: 2880,
  worstSlips: [{ taskId: "x", title: "Ship login", slipMinutes: 4320 }, { taskId: "y", title: "Fix cart", slipMinutes: 1440 }],
  postponedTasks: 1, postponements: 2, reopened: 0, overdueOpen: 1, cycleMedianMinutes: 600, cycleP85Minutes: 1200, approved: 0, sentBack: 0,
};

function input(overrides: Partial<ReportInput> = {}): ReportInput {
  return {
    personName: "Sara",
    heldAt: "Dec 22",
    periodFrom: "Dec 1",
    agreed: [action("Write the runbook"), action("Pair on reviews", "completed")],
    carried: [action("Old item")],
    ownerName: () => "Sara",
    formatDate: () => "Dec 29",
    competencies: [competency("a", "Estimation"), competency("b", "Courage"), competency("c", "Ownership"), competency("d", "Reliability")],
    scores: [score("a", 9, 5), score("b", 6, 7), score("d", null, 8)],
    previous: [score("a", null, 4)],
    previousDate: "Nov 24",
    timing,
    ...overrides,
  };
}

describe("1:1 PDF payload", () => {
  it("carries cover stats, scored items with chart geometry, strengths and timing", () => {
    const pdf = buildOneOnOnePdf(getTranslator("en"), "en", input());
    expect(pdf.dir).toBe("ltr");
    expect(pdf.cover.stats.map((stat) => `${stat.value} ${stat.label}`)).toEqual([
      "2 actions agreed",
      "3 competencies scored",
      "1 big gaps",
      "75% on time",
    ]);
    expect(pdf.footer).toBe("TeamBin · Sara · Dec 22");
    const scores = pdf.scores!;
    expect(scores.items.map((item) => [item.num, item.name, item.gapText, item.changeText, item.flagged])).toEqual([
      ["1", "Estimation", "+4", "+1", true],
      ["2", "Courage", "-1", "—", false],
      ["3", "Reliability", "—", "—", false],
    ]);
    expect(scores.chart.spokes).toHaveLength(3);
    expect(scores.chart.spokes[2].self).toBeNull();
    expect(scores.strengths.map((item) => item.name)).toEqual(["Reliability", "Courage", "Estimation"]);
    expect(scores.develop).toEqual([]);
    expect(scores.centre).toBe("6.7");
    expect(pdf.timing!.rateText).toBe("75%");
    expect(pdf.timing!.slips.map((slip) => slip.ratio)).toEqual([1, 0.33]);
    expect(pdf.actions.agreed[1].done).toBe(true);
    expect(pdf.actions.carried).toHaveLength(1);
  });

  it("uses Persian digits and RTL, and drops empty parts", () => {
    const pdf = buildOneOnOnePdf(getTranslator("fa"), "fa", input({ scores: [], timing: null }));
    expect(pdf.dir).toBe("rtl");
    expect(pdf.numbering).toBe("۱");
    expect(pdf.cover.stats[0].value).toBe("۲");
    expect(pdf.cover.stats).toHaveLength(3);
    expect(pdf.scores).toBeNull();
    expect(pdf.timing).toBeNull();
  });
});
