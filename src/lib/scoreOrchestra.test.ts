import { describe, expect, it } from "vitest";
import { averageScore, orchestraLayout, polar, scoreRadius, ORCHESTRA_INNER, ORCHESTRA_OUTER } from "./scoreOrchestra";

const item = (id: string, self: number | null, lead: number | null, flagged = false) => ({ id, name: id, self, lead, flagged });

describe("score orchestra", () => {
  it("maps scores to radii between the inner hole and the outer ring", () => {
    expect(scoreRadius(0)).toBe(ORCHESTRA_INNER);
    expect(scoreRadius(10)).toBe(ORCHESTRA_OUTER);
    expect(scoreRadius(12)).toBe(ORCHESTRA_OUTER);
    expect(polar(0, 10)).toEqual([0, -10]);
    expect(polar(90, 10)).toEqual([10, 0]);
  });

  it("puts the first item at the top and goes clockwise, or counter-clockwise in RTL", () => {
    const items = [item("a", 4, 8), item("b", null, 6), item("c", 9, null, true), item("d", 5, 5)];
    const ltr = orchestraLayout(items);
    expect(ltr.spokes.map((spoke) => spoke.angle)).toEqual([0, 90, 180, 270]);
    expect(ltr.spokes[0].badge).toEqual([0, -112]);
    expect(ltr.spokes[1].badge).toEqual([112, 0]);
    expect(ltr.spokes[1].self).toBeNull();
    expect(ltr.spokes[2].lead).toBeNull();
    expect(ltr.spokes[2].flagged).toBe(true);

    const rtl = orchestraLayout(items, true);
    expect(rtl.spokes[1].angle).toBe(270);
    expect(rtl.spokes[1].badge).toEqual([-112, 0]);
  });

  it("draws a bar from the inner ring out to the score", () => {
    const [spoke] = orchestraLayout([item("a", 5, 10)]).spokes;
    const lengths = (points: Array<[number, number]>) => points.map(([x, y]) => Math.round(Math.hypot(x, y)));
    expect(Math.max(...lengths(spoke.lead!))).toBe(ORCHESTRA_OUTER);
    expect(Math.min(...lengths(spoke.lead!))).toBe(ORCHESTRA_INNER);
    expect(Math.max(...lengths(spoke.self!))).toBe(Math.round(scoreRadius(5)));
  });

  it("averages only the scores that exist", () => {
    expect(averageScore([4, null, 7])).toBe(5.5);
    expect(averageScore([null])).toBeNull();
  });
});
