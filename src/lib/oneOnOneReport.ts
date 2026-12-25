import type { FollowUpAction } from "./tauri";
import type { CompetencyScore } from "./tauri/competencies";
import type { Translate } from "./i18n";
import { isMisaligned, leadChange, scoreGap, type ResolvedCompetency } from "./competencies";
import { slipLines, timingRows, type OneOnOneTiming } from "./oneOnOneTiming";

export type ReportSection = {
  id: "agreed" | "carried" | "scores" | "gaps" | "timing";
  title: string;
  /** Bullet lines; `done` marks a finished action item. */
  items?: Array<{ text: string; done?: boolean }>;
  table?: { head: string[]; rows: string[][] };
  /** Plain paragraphs after the items or table. */
  notes?: string[];
};

export type OneOnOneReport = {
  title: string;
  meta: string[];
  sections: ReportSection[];
};

export type ReportInput = {
  personName: string;
  heldAt: string;
  periodFrom: string;
  agreed: FollowUpAction[];
  carried: FollowUpAction[];
  ownerName: (action: FollowUpAction) => string;
  formatDate: (iso: string) => string;
  competencies: ResolvedCompetency[];
  scores: CompetencyScore[];
  previous: CompetencyScore[];
  previousDate: string | null;
  timing: OneOnOneTiming | null;
  /** Length of a working day in minutes, for working-time durations (default: a calendar day). */
  dayMinutes?: number;
};

/**
 * What a manager needs after a 1:1: actions agreed and still open, the
 * competency scores (self, lead, gap, change) and timing. Free-text notes are
 * left out on purpose; they are often private.
 */
export function buildOneOnOneReport(t: Translate, input: ReportInput): OneOnOneReport {
  const r = ($: Parameters<Parameters<Translate>[0]>[0]) => $.meetingsPage.report;
  const n = (value: number) => t(($) => $.meetingsPage.scores.number, { value });
  const byId = new Map(input.scores.map((score) => [score.competencyId, score]));
  const before = new Map(input.previous.map((score) => [score.competencyId, score]));
  const scored = input.competencies.filter((item) => byId.has(item.id));
  const gaps = scored.filter((item) => isMisaligned(scoreGap(byId.get(item.id))));
  const actionLine = (action: FollowUpAction) => ({
    text: t(($) => r($).actionLine, {
      title: `⁨${action.title}⁩`,
      owner: input.ownerName(action),
      due: input.formatDate(action.dueAt),
    }),
    done: action.status === "completed",
  });

  const sections: ReportSection[] = [
    {
      id: "agreed",
      title: t(($) => r($).agreed),
      items: input.agreed.map(actionLine),
      notes: input.agreed.length === 0 ? [t(($) => r($).noAgreed)] : undefined,
    },
  ];
  if (input.carried.length > 0) {
    sections.push({ id: "carried", title: t(($) => r($).carried), items: input.carried.map(actionLine) });
  }
  sections.push({
    id: "scores",
    title: t(($) => r($).scores),
    table:
      scored.length > 0
        ? {
            head: [
              t(($) => r($).competency),
              t(($) => $.meetingsPage.scores.self),
              t(($) => $.meetingsPage.scores.lead),
              t(($) => r($).gap),
              input.previousDate ? t(($) => r($).change, { date: input.previousDate }) : t(($) => r($).changeNone),
            ],
            rows: scored.map((item) => {
              const score = byId.get(item.id);
              const gap = scoreGap(score);
              const change = leadChange(score, before.get(item.id));
              const signed = (value: number | null) => (value === null ? "—" : value > 0 ? `+${n(value)}` : value < 0 ? `-${n(-value)}` : n(0));
              return [
                item.name,
                score?.selfScore != null ? n(score.selfScore) : "—",
                score?.leadScore != null ? n(score.leadScore) : "—",
                signed(gap) + (isMisaligned(gap) ? ` ${t(($) => r($).flag)}` : ""),
                signed(change),
              ];
            }),
          }
        : undefined,
    notes: scored.length === 0 ? [t(($) => r($).noScores)] : [t(($) => r($).scoreKey)],
  });
  if (gaps.length > 0) {
    sections.push({
      id: "gaps",
      title: t(($) => r($).gaps),
      items: gaps.map((item) => {
        const score = byId.get(item.id)!;
        return {
          text: t(($) => r($).gapLine, {
            name: item.name,
            self: n(score.selfScore!),
            lead: n(score.leadScore!),
            note: score.note ? ` ${t(($) => r($).noteSuffix, { note: score.note })}` : "",
          }),
        };
      }),
      notes: [t(($) => r($).gapsHint)],
    });
  }
  if (input.timing) {
    const rows = timingRows(t, input.timing, input.dayMinutes);
    const slips = slipLines(t, input.timing);
    sections.push({
      id: "timing",
      title: t(($) => $.meetingsPage.timing.title),
      table: rows.length > 0 ? { head: [], rows } : undefined,
      items: slips.map((text) => ({ text: t(($) => r($).slipItem, { line: text }) })),
      notes: [t(($) => r($).timingMethod)],
    });
  }

  return {
    title: t(($) => r($).title, { name: input.personName }),
    meta: [
      t(($) => r($).held, { date: input.heldAt }),
      t(($) => r($).period, { from: input.periodFrom, to: input.heldAt }),
      t(($) => r($).summary, {
        actions: n(input.agreed.length),
        scored: n(scored.length),
        total: n(input.competencies.length),
        gaps: n(gaps.length),
      }),
    ],
    sections,
  };
}

const cell = (text: string) => text.replace(/\|/g, "\\|").replace(/\n/g, " ");

export function oneOnOneReportMarkdown(report: OneOnOneReport): string {
  const out = [`# ${report.title}`, "", ...report.meta.map((line) => `- ${line}`), ""];
  for (const section of report.sections) {
    out.push(`## ${section.title}`, "");
    if (section.table) {
      const head = section.table.head.length > 0 ? section.table.head : ["", ""];
      out.push(`| ${head.map(cell).join(" | ")} |`, `|${head.map(() => " --- ").join("|")}|`);
      for (const row of section.table.rows) out.push(`| ${row.map(cell).join(" | ")} |`);
      out.push("");
    }
    if (section.items && section.items.length > 0) {
      for (const item of section.items) {
        out.push(item.done === undefined ? `- ${item.text}` : `- [${item.done ? "x" : " "}] ${item.text}`);
      }
      out.push("");
    }
    for (const note of section.notes ?? []) out.push(note, "");
  }
  return out.join("\n").trimEnd() + "\n";
}
