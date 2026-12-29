import { describe, expect, it } from "vitest";
import type { OneOnOneStatus } from "../../lib/tauri/meetings";
import { appendAgenda, daysUntil, isInAgenda, matchesTeamFilter, removeFromAgenda, sortForOneOnOnes } from "./meetingRules";

const status = (personId: string, extra: Partial<OneOnOneStatus>): OneOnOneStatus => ({
  personId,
  cadenceDays: null,
  oneOnOneCount: 0,
  lastHeldAt: null,
  nextDueAt: null,
  overdue: false,
  openActionItems: 0,
  ...extra,
});

describe("meetingRules", () => {
  it("lists overdue 1:1s first, then upcoming, then untracked people", () => {
    const people = [
      { personId: "a", name: "Ana" },
      { personId: "b", name: "Bob" },
      { personId: "c", name: "Cy" },
      { personId: "d", name: "Di" },
    ];
    const map = new Map([
      ["b", status("b", { cadenceDays: 14, nextDueAt: "2026-12-30T00:00:00Z" })],
      ["c", status("c", { cadenceDays: 7, nextDueAt: "2026-12-10T00:00:00Z", overdue: true })],
      ["d", status("d", { cadenceDays: 7, nextDueAt: "2026-12-25T00:00:00Z" })],
    ]);
    expect(sortForOneOnOnes(people, map).map((p) => p.personId)).toEqual(["c", "d", "b", "a"]);
  });

  it("appends agenda bullets once", () => {
    const once = appendAgenda("- Release plan", ["Release plan", "On-call rota"]);
    expect(once).toBe("- Release plan\n- On-call rota\n");
    expect(appendAgenda(once, ["On-call rota"])).toBe(once);
    expect(appendAgenda("", ["One"])).toBe("- One\n");
    expect(isInAgenda(once, "On-call rota")).toBe(true);
    expect(isInAgenda(once, "On-call")).toBe(false);
    expect(removeFromAgenda("My own topic\n- One\n", "One")).toBe("My own topic\n");
  });

  it("counts whole days until a date", () => {
    const now = new Date("2026-12-21T12:00:00Z");
    expect(daysUntil("2026-12-24T12:00:00Z", now)).toBe(3);
    expect(daysUntil("2026-12-19T12:00:00Z", now)).toBe(-2);
  });
});

describe("matchesTeamFilter", () => {
  it("filters by team, no team, or all", () => {
    expect(matchesTeamFilter("t1", "all")).toBe(true);
    expect(matchesTeamFilter(null, "all")).toBe(true);
    expect(matchesTeamFilter("t1", "t1")).toBe(true);
    expect(matchesTeamFilter("t2", "t1")).toBe(false);
    expect(matchesTeamFilter(null, "none")).toBe(true);
    expect(matchesTeamFilter("t1", "none")).toBe(false);
  });
});
