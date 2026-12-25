/**
 * Geometry of the "score orchestra": a circular chart where every competency
 * sits on its own spoke around a centre, like players around a conductor.
 * Each spoke holds two bars that grow outward with the score: self (outer
 * half of the slot, lighter) and lead (solid). Guide rings mark the band
 * edges (3, 6, 8, 10).
 *
 * Units are abstract: the centre is (0, 0) and a score of 10 reaches OUTER.
 * The app draws it as SVG and the PDF template draws the same points, so the
 * two always match.
 */

export const ORCHESTRA_INNER = 22;
export const ORCHESTRA_OUTER = 100;
export const ORCHESTRA_BADGE = 112;
export const ORCHESTRA_RINGS = [3, 6, 8, 10] as const;

export type OrchestraItem = {
  id: string;
  name: string;
  self: number | null;
  lead: number | null;
  flagged: boolean;
};

export type Point = [number, number];

export type OrchestraSpoke = {
  id: string;
  name: string;
  /** Angle of the spoke centre in degrees, 0 = up, clockwise on screen. */
  angle: number;
  self: Point[] | null;
  lead: Point[] | null;
  /** Centre of the numbered badge just outside the outer ring. */
  badge: Point;
  flagged: boolean;
};

export type OrchestraLayout = {
  spokes: OrchestraSpoke[];
  /** Guide ring radii, one per band edge. */
  rings: Array<{ score: number; radius: number }>;
  inner: number;
  outer: number;
};

const round = (value: number) => Math.round(value * 100) / 100 + 0;

/** Screen point for an angle (0 = up, clockwise) and a radius. y grows down. */
export function polar(angle: number, radius: number): Point {
  const rad = (angle * Math.PI) / 180;
  return [round(Math.sin(rad) * radius), round(-Math.cos(rad) * radius)];
}

export function scoreRadius(score: number): number {
  const clamped = Math.min(10, Math.max(0, score));
  return ORCHESTRA_INNER + ((ORCHESTRA_OUTER - ORCHESTRA_INNER) * clamped) / 10;
}

/** An annular sector from `from` to `to` degrees, between two radii. */
export function sector(from: number, to: number, r0: number, r1: number, steps = 6): Point[] {
  const outer: Point[] = [];
  const inner: Point[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const angle = from + ((to - from) * i) / steps;
    outer.push(polar(angle, r1));
    inner.push(polar(angle, r0));
  }
  return [...outer, ...inner.reverse()];
}

/**
 * Lays the items out around the circle in list order, starting at the top.
 * Right-to-left layouts go counter-clockwise so the list still reads in the
 * reading direction.
 */
export function orchestraLayout(items: OrchestraItem[], rtl = false): OrchestraLayout {
  const slot = items.length > 0 ? 360 / items.length : 360;
  const pad = Math.min(4, slot * 0.12);
  const spokes = items.map((item, index): OrchestraSpoke => {
    const centre = (rtl ? -1 : 1) * index * slot;
    const from = centre - slot / 2 + pad;
    const to = centre + slot / 2 - pad;
    const mid = (from + to) / 2;
    const gap = Math.min(1, slot * 0.04);
    // The lead bar sits first in the reading direction, the self bar after it.
    const [leadFrom, leadTo, selfFrom, selfTo] = rtl ? [mid + gap, to, from, mid - gap] : [from, mid - gap, mid + gap, to];
    const bar = (score: number | null, a: number, b: number) =>
      score === null ? null : sector(a, b, ORCHESTRA_INNER, scoreRadius(score));
    return {
      id: item.id,
      name: item.name,
      angle: round(((centre % 360) + 360) % 360),
      self: bar(item.self, selfFrom, selfTo),
      lead: bar(item.lead, leadFrom, leadTo),
      badge: polar(centre, ORCHESTRA_BADGE),
      flagged: item.flagged,
    };
  });
  return {
    spokes,
    rings: ORCHESTRA_RINGS.map((score) => ({ score, radius: scoreRadius(score) })),
    inner: ORCHESTRA_INNER,
    outer: ORCHESTRA_OUTER,
  };
}

/** Mean of the given scores, one decimal, or null when there are none. */
export function averageScore(values: Array<number | null>): number | null {
  const present = values.filter((value): value is number => value !== null);
  if (present.length === 0) return null;
  return Math.round((present.reduce((sum, value) => sum + value, 0) / present.length) * 10) / 10;
}

/** Chart items for the competencies that have a score, in list order. */
export function orchestraItems(
  competencies: Array<{ id: string; name: string }>,
  scores: Array<{ competencyId: string; selfScore: number | null; leadScore: number | null }>,
  isFlagged: (score: { selfScore: number | null; leadScore: number | null }) => boolean,
): OrchestraItem[] {
  const byId = new Map(scores.map((score) => [score.competencyId, score]));
  return competencies.flatMap((item) => {
    const score = byId.get(item.id);
    if (!score || (score.selfScore === null && score.leadScore === null)) return [];
    return [{ id: item.id, name: item.name, self: score.selfScore, lead: score.leadScore, flagged: isFlagged(score) }];
  });
}
