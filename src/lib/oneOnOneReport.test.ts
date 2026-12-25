import { describe, expect, it } from "vitest";
import { getTranslator } from "./i18n";
import type { FollowUpAction } from "./tauri";
import type { ResolvedCompetency } from "./competencies";
import { buildOneOnOneReport, oneOnOneReportMarkdown, type ReportInput } from "./oneOnOneReport";

const competency = (id: string, name: string) => ({ id, name, definition: "", bands: { low: "", mid: "", good: "", top: "" }, evidence: null, custom: false }) as ResolvedCompetency;
const score = (competencyId: string, selfScore: number | null, leadScore: number | null, note = "") => ({ meetingNoteId: "n", competencyId, selfScore, leadScore, note, updatedAt: "" });
const action = (title: string, status: FollowUpAction["status"] = "open") => ({ id: title, title, status, dueAt: "2026-12-29T00:00:00Z", assigneePersonId: "p" }) as FollowUpAction;

function input(overrides: Partial<ReportInput> = {}): ReportInput {
  return {
    personName: "Sara",
    heldAt: "Dec 22",
    periodFrom: "Dec 1",
    agreed: [action("Write the runbook"), action("Pair on reviews", "completed")],
    carried: [],
    ownerName: () => "Sara",
    formatDate: () => "Dec 29",
    competencies: [competency("a", "Estimation"), competency("b", "Courage | grit"), competency("c", "Ownership")],
    scores: [score("a", 9, 5, "Says dates are fine"), score("b", 6, 7)],
    previous: [score("a", null, 4)],
    previousDate: "Nov 24",
    timing: null,
    ...overrides,
  };
}

describe("1:1 report", () => {
  it("lists actions, scores with gap and change, and the big gaps", () => {
    const report = buildOneOnOneReport(getTranslator("en"), input());
    expect(report.sections.map((s) => s.id)).toEqual(["agreed", "scores", "gaps"]);
    expect(report.meta[2]).toBe("2 actions agreed · 2 of 3 competencies scored · 1 big gaps");
    const md = oneOnOneReportMarkdown(report);
    expect(md).toContain("# 1:1 report: Sara");
    expect(md).toContain("- [ ] ⁨Write the runbook⁩ (Sara, due Dec 29)");
    expect(md).toContain("- [x] ⁨Pair on reviews⁩");
    expect(md).toContain("| Competency | Self | Lead | Gap | Change since Nov 24 |");
    expect(md).toContain("| Estimation | 9 | 5 | +4 (talk) | +1 |");
    expect(md).toContain("| Courage \\| grit | 6 | 7 | -1 | — |");
    expect(md).toContain("Estimation: self 9, lead 5. Note: Says dates are fine");
    expect(md).not.toContain("Ownership |");
  });

  it("says when nothing was agreed or scored, and uses Persian digits in Persian", () => {
    const empty = oneOnOneReportMarkdown(buildOneOnOneReport(getTranslator("en"), input({ agreed: [], scores: [], previousDate: null })));
    expect(empty).toContain("No action items were added in this 1:1.");
    expect(empty).toContain("No competencies were scored in this 1:1.");
    expect(empty).not.toContain("## Big gaps");
    const fa = oneOnOneReportMarkdown(buildOneOnOneReport(getTranslator("fa"), input()));
    expect(fa).toContain("| ۹ | ۵ | +۴ (صحبت شود) | +۱ |");
  });
});
