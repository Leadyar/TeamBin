import type { Competency, CompetencyScore } from "./tauri/competencies";
import { translateValue, type Translate } from "./i18n";

/** A self and lead score this far apart (or more) is flagged as misaligned. */
export const MISALIGNED_GAP = 3;

export const SCORE_MIN = 1;
export const SCORE_MAX = 10;

export const BAND_KEYS = ["low", "mid", "good", "top"] as const;
export type BandKey = (typeof BAND_KEYS)[number];

/** The score range each band describes. */
export const BAND_RANGES: Record<BandKey, [number, number]> = {
  low: [1, 3],
  mid: [4, 6],
  good: [7, 8],
  top: [9, 10],
};

/** What the app's own data can show next to a competency (never a score). */
export type CompetencyEvidence = "reliability" | "estimation" | "bottleneck" | "quality";

const EVIDENCE: Record<string, CompetencyEvidence> = {
  reliability: "reliability",
  estimation: "estimation",
  not_a_bottleneck: "bottleneck",
  quality_of_work: "quality",
};

export type ResolvedCompetency = {
  id: string;
  name: string;
  definition: string;
  bands: Record<BandKey, string>;
  evidence: CompetencyEvidence | null;
  custom: boolean;
};

/** The competency's text: the lead's own wording where set, else the built-in text. */
export function resolveCompetency(competency: Competency, t: Translate): ResolvedCompetency {
  const key = competency.builtinKey;
  const builtin = (field: string) => (key ? translateValue(t, "competencies.builtin", `${key}.${field}`, "") : "");
  const own: Record<BandKey, string | null> = {
    low: competency.bandLow,
    mid: competency.bandMid,
    good: competency.bandGood,
    top: competency.bandTop,
  };
  const bands = Object.fromEntries(BAND_KEYS.map((band) => [band, own[band] ?? builtin(`bands.${band}`)])) as Record<
    BandKey,
    string
  >;
  return {
    id: competency.id,
    name: competency.name ?? builtin("name"),
    definition: competency.definition ?? builtin("definition"),
    bands,
    evidence: key ? (EVIDENCE[key] ?? null) : null,
    custom: key === null,
  };
}

export function bandOf(score: number): BandKey {
  return BAND_KEYS.find((band) => score <= BAND_RANGES[band][1]) ?? "top";
}

/** Self minus lead: positive when the member rates themselves higher. */
export function scoreGap(score: Pick<CompetencyScore, "selfScore" | "leadScore"> | undefined): number | null {
  if (score?.selfScore == null || score.leadScore == null) return null;
  return score.selfScore - score.leadScore;
}

export function isMisaligned(gap: number | null): boolean {
  return gap !== null && Math.abs(gap) >= MISALIGNED_GAP;
}

/** Lead score now minus the lead score last time, when both exist. */
export function leadChange(now: CompetencyScore | undefined, before: CompetencyScore | undefined): number | null {
  if (now?.leadScore == null || before?.leadScore == null) return null;
  return now.leadScore - before.leadScore;
}

/**
 * Competencies a 1:1 shows: the enabled, active ones in order, plus any the
 * note already has scores for (so turning one off later keeps old 1:1s whole).
 */
export function competenciesForNote(list: Competency[], scores: CompetencyScore[]): Competency[] {
  const scored = new Set(scores.map((score) => score.competencyId));
  return list.filter((item) => (item.enabled && !item.archivedAt) || scored.has(item.id));
}

/** Plain-text self-assessment form the member fills in before the 1:1. */
export function questionnaireText(
  t: Translate,
  competencies: ResolvedCompetency[],
  personName: string,
  dateLabel: string,
): string {
  const lines = [
    t(($) => $.competencies.questionnaire.title, { name: personName }),
    dateLabel,
    "",
    t(($) => $.competencies.questionnaire.intro),
    "",
  ];
  competencies.forEach((item, index) => {
    lines.push(`${index + 1}. ${item.name}`);
    if (item.definition) lines.push(`   ${item.definition}`);
    for (const band of BAND_KEYS) {
      if (!item.bands[band]) continue;
      const [from, to] = BAND_RANGES[band];
      lines.push(`   ${t(($) => $.competencies.questionnaire.band, { from, to, text: item.bands[band] })}`);
    }
    lines.push(`   ${t(($) => $.competencies.questionnaire.scoreLine)}`);
    lines.push(`   ${t(($) => $.competencies.questionnaire.exampleLine)}`);
    lines.push("");
  });
  return lines.join("\n").trimEnd() + "\n";
}
