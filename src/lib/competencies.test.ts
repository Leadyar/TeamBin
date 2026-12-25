import { describe, expect, it } from "vitest";
import { getTranslator } from "./i18n";
import type { Competency } from "./tauri/competencies";
import {
  bandOf,
  competenciesForNote,
  isMisaligned,
  leadChange,
  questionnaireText,
  resolveCompetency,
  scoreGap,
} from "./competencies";

function competency(overrides: Partial<Competency> = {}): Competency {
  return {
    id: "ws:estimation",
    workspaceId: "ws",
    builtinKey: "estimation",
    name: null,
    definition: null,
    bandLow: null,
    bandMid: null,
    bandGood: null,
    bandTop: null,
    enabled: true,
    position: 0,
    archivedAt: null,
    updatedAt: "",
    ...overrides,
  };
}

const score = (competencyId: string, selfScore: number | null, leadScore: number | null) => ({
  meetingNoteId: "n",
  competencyId,
  selfScore,
  leadScore,
  note: "",
  updatedAt: "",
});

describe("competencies", () => {
  it("uses the built-in text in each language unless the lead wrote their own", () => {
    const en = resolveCompetency(competency(), getTranslator("en"));
    expect(en.name).toBe("Estimation");
    expect(en.bands.top).toMatch(/trusted for planning/);
    expect(en.evidence).toBe("estimation");
    expect(resolveCompetency(competency(), getTranslator("fa")).name).toBe("تخمین");

    const own = resolveCompetency(competency({ name: "Planning", bandLow: "Never on time" }), getTranslator("en"));
    expect(own.name).toBe("Planning");
    expect(own.bands.low).toBe("Never on time");
    expect(own.bands.mid).toMatch(/rough/);

    const custom = resolveCompetency(
      competency({ id: "c1", builtinKey: null, name: "Security", definition: "Thinks about abuse." }),
      getTranslator("en"),
    );
    expect(custom).toMatchObject({ name: "Security", custom: true, evidence: null });
    expect(custom.bands.low).toBe("");
  });

  it("puts scores in bands and flags self/lead gaps of 3 or more", () => {
    expect([1, 3, 4, 6, 7, 8, 9, 10].map(bandOf)).toEqual(["low", "low", "mid", "mid", "good", "good", "top", "top"]);
    expect(scoreGap(score("a", 9, 5))).toBe(4);
    expect(scoreGap(score("a", null, 5))).toBeNull();
    expect(isMisaligned(3)).toBe(true);
    expect(isMisaligned(-3)).toBe(true);
    expect(isMisaligned(2)).toBe(false);
    expect(isMisaligned(null)).toBe(false);
    expect(leadChange(score("a", null, 7), score("a", 9, 5))).toBe(2);
    expect(leadChange(score("a", 8, null), score("a", 9, 5))).toBeNull();
  });

  it("shows active competencies plus any the note already scored", () => {
    const list = [
      competency({ id: "on" }),
      competency({ id: "off", enabled: false }),
      competency({ id: "gone", archivedAt: "2026-01-01" }),
      competency({ id: "scored-off", enabled: false }),
    ];
    expect(competenciesForNote(list, [score("scored-off", 4, 4)]).map((c) => c.id)).toEqual(["on", "scored-off"]);
  });

  it("writes a questionnaire with the bands and a place for a score and an example", () => {
    const t = getTranslator("en");
    const text = questionnaireText(t, [resolveCompetency(competency(), t)], "Sara", "Dec 22, 2026");
    expect(text).toContain("Self-assessment for Sara");
    expect(text).toContain("1. Estimation");
    expect(text).toContain("9–10: ");
    expect(text).toContain("My score (1–10):");
    expect(questionnaireText(getTranslator("fa"), [resolveCompetency(competency(), getTranslator("fa"))], "سارا", "")).toContain(
      "۹ تا ۱۰",
    );
  });
});
