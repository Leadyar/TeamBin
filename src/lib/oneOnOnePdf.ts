import type { Translate } from "./i18n";
import { directionForLocale, type AppLocale } from "./i18n";
import { isMisaligned, leadChange, scoreGap } from "./competencies";
import { percent, slipLines, timingRows } from "./oneOnOneTiming";
import { averageScore, orchestraItems, orchestraLayout, type Point } from "./scoreOrchestra";
import type { ReportInput } from "./oneOnOneReport";

/**
 * Everything the Rust PDF template needs, already translated and formatted:
 * the template only lays it out (slides, charts), so wording, digits and
 * direction stay with the app's locale files.
 */
export type OneOnOnePdf = {
  lang: string;
  dir: "ltr" | "rtl";
  numbering: string;
  footer: string;
  cover: { kicker: string; name: string; lines: string[]; stats: Array<{ value: string; label: string }> };
  scores: null | {
    title: string;
    alignTitle: string;
    alignLegend: string;
    gapLabel: string;
    changeLabel: string;
    hint: string;
    selfLabel: string;
    leadLabel: string;
    centre: string;
    average: string;
    strengthsTitle: string;
    developTitle: string;
    strengths: Array<{ name: string; value: string }>;
    develop: Array<{ name: string; value: string }>;
    items: Array<{
      num: string;
      name: string;
      self: number | null;
      lead: number | null;
      selfText: string;
      leadText: string;
      gapText: string;
      changeText: string;
      flagged: boolean;
    }>;
    /** Chart in abstract units: centre (0, 0), a score of 10 at `outer`. */
    chart: {
      inner: number;
      outer: number;
      rings: number[];
      spokes: Array<{ num: string; lead: Point[] | null; self: Point[] | null; badge: Point; flagged: boolean }>;
    };
    ticks: Array<{ value: number; text: string }>;
  };
  timing: null | {
    title: string;
    rate: number | null;
    rateText: string;
    rateLabel: string;
    rows: Array<[string, string]>;
    slipsTitle: string;
    slips: Array<{ text: string; ratio: number }>;
    method: string;
  };
  actions: {
    title: string;
    agreedTitle: string;
    carriedTitle: string;
    empty: string;
    doneLabel: string;
    openLabel: string;
    agreed: Array<{ text: string; done: boolean }>;
    carried: Array<{ text: string; done: boolean }>;
  };
};

export function buildOneOnOnePdf(t: Translate, locale: AppLocale, input: ReportInput): OneOnOnePdf {
  const n = (value: number) => t(($) => $.meetingsPage.scores.number, { value });
  const pdf = ($: Parameters<Parameters<Translate>[0]>[0]) => $.meetingsPage.report.pdf;
  const report = ($: Parameters<Parameters<Translate>[0]>[0]) => $.meetingsPage.report;
  const dir = directionForLocale(locale);
  const signed = (value: number | null) => (value === null ? "—" : value > 0 ? `+${n(value)}` : value < 0 ? `-${n(-value)}` : n(0));

  const items = orchestraItems(input.competencies, input.scores, (score) => isMisaligned(scoreGap(score)));
  const byId = new Map(input.scores.map((score) => [score.competencyId, score]));
  const before = new Map(input.previous.map((score) => [score.competencyId, score]));
  const layout = orchestraLayout(items, dir === "rtl");
  const gaps = items.filter((item) => item.flagged).length;

  const ranked = items.filter((item) => item.lead !== null).sort((a, b) => (b.lead ?? 0) - (a.lead ?? 0));
  const strengths = ranked.slice(0, 3);
  const develop = ranked
    .slice()
    .reverse()
    .filter((item) => !strengths.includes(item))
    .slice(0, 3);
  const named = (list: typeof items) => list.map((item) => ({ name: item.name, value: n(item.lead ?? 0) }));
  const leadAverage = averageScore(items.map((item) => item.lead));
  const selfAverage = averageScore(items.map((item) => item.self));

  const action = (item: ReportInput["agreed"][number]) => ({
    text: t(($) => report($).actionLine, {
      title: `⁨${item.title}⁩`,
      owner: input.ownerName(item),
      due: input.formatDate(item.dueAt),
    }),
    done: item.status === "completed",
  });

  const timing = input.timing;
  const maxSlip = timing ? Math.max(1, ...timing.worstSlips.map((slip) => slip.slipMinutes)) : 1;

  const stats: Array<{ value: string; label: string }> = [
    { value: n(input.agreed.length), label: t(($) => pdf($).statActions) },
    { value: n(items.length), label: t(($) => pdf($).statScored) },
    { value: n(gaps), label: t(($) => pdf($).statGaps) },
  ];
  if (timing?.onTimeRate != null) {
    stats.push({ value: t(($) => pdf($).percent, { value: percent(timing.onTimeRate) }), label: t(($) => pdf($).statOnTime) });
  }

  return {
    lang: locale,
    dir,
    numbering: t(($) => pdf($).pageNumbering),
    footer: t(($) => pdf($).footer, { brand: t(($) => $.nav.brand), name: input.personName, date: input.heldAt }),
    cover: {
      kicker: t(($) => pdf($).kicker),
      name: input.personName,
      lines: [
        t(($) => report($).held, { date: input.heldAt }),
        t(($) => report($).period, { from: input.periodFrom, to: input.heldAt }),
      ],
      stats,
    },
    scores:
      items.length === 0
        ? null
        : {
            title: t(($) => pdf($).scoresTitle),
            alignTitle: t(($) => pdf($).alignTitle),
            alignLegend: t(($) => pdf($).alignLegend),
            gapLabel: t(($) => report($).gap),
            changeLabel: input.previousDate ? t(($) => report($).change, { date: input.previousDate }) : t(($) => report($).changeNone),
            hint: t(($) => report($).gapsHint),
            selfLabel: t(($) => $.meetingsPage.scores.self),
            leadLabel: t(($) => $.meetingsPage.scores.lead),
            centre: leadAverage === null ? "—" : n(leadAverage),
            average: t(($) => pdf($).average, {
              lead: leadAverage === null ? "—" : n(leadAverage),
              self: selfAverage === null ? "—" : n(selfAverage),
            }),
            strengthsTitle: t(($) => pdf($).strengths),
            developTitle: t(($) => pdf($).develop),
            strengths: named(strengths),
            develop: named(develop),
            items: items.map((item, index) => {
              const score = byId.get(item.id);
              return {
                num: n(index + 1),
                name: item.name,
                self: item.self,
                lead: item.lead,
                selfText: item.self === null ? "—" : n(item.self),
                leadText: item.lead === null ? "—" : n(item.lead),
                gapText: signed(scoreGap(score)),
                changeText: signed(leadChange(score, before.get(item.id))),
                flagged: item.flagged,
              };
            }),
            chart: {
              inner: layout.inner,
              outer: layout.outer,
              rings: layout.rings.map((ring) => ring.radius),
              spokes: layout.spokes.map((spoke, index) => ({
                num: n(index + 1),
                lead: spoke.lead,
                self: spoke.self,
                badge: spoke.badge,
                flagged: spoke.flagged,
              })),
            },
            ticks: [1, 3, 6, 8, 10].map((value) => ({ value, text: n(value) })),
          },
    timing: timing
      ? {
          title: t(($) => $.meetingsPage.timing.title),
          rate: timing.onTimeRate,
          rateText: timing.onTimeRate === null ? "—" : t(($) => pdf($).percent, { value: percent(timing.onTimeRate) }),
          rateLabel: t(($) => $.meetingsPage.timing.onTime),
          rows: timingRows(t, timing, input.dayMinutes),
          slipsTitle: t(($) => $.meetingsPage.timing.worst),
          slips: slipLines(t, timing).map((text, index) => ({
            text,
            ratio: Math.round((timing.worstSlips[index].slipMinutes / maxSlip) * 100) / 100,
          })),
          method: t(($) => report($).timingMethod),
        }
      : null,
    actions: {
      title: t(($) => pdf($).actionsTitle),
      agreedTitle: t(($) => report($).agreed),
      carriedTitle: t(($) => report($).carried),
      empty: t(($) => report($).noAgreed),
      doneLabel: t(($) => pdf($).done),
      openLabel: t(($) => pdf($).open),
      agreed: input.agreed.map(action),
      carried: input.carried.map(action),
    },
  };
}
