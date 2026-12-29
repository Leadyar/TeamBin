import { describe, expect, it } from "vitest";
import type { Person } from "./tauri";
import type { FollowUpStats } from "./followups";
import type { AvailabilityOverview, PersonAvailability, TimeOff } from "./tauri/availability";
import type { OneOnOneStatus } from "./tauri/meetings";
import { buildLeadBrief, suggestedOneOnOne, summarizeNames } from "./leadBrief";

function person(id: string, firstName: string): Person {
  return { id, firstName, lastName: null } as unknown as Person;
}

const ali = person("p1", "Ali");
const sara = person("p2", "Sara");
const reza = person("p3", "Reza");
const people = [ali, sara, reza];

function stats(openBlockers: number, overdueActions: number): FollowUpStats {
  return {
    activeTotal: openBlockers + overdueActions,
    activeActions: overdueActions,
    openBlockers,
    openActions: overdueActions,
    inProgressActions: 0,
    overdueActions,
    resolvedCount: 0,
  };
}

function oneOnOne(personId: string, overdue: boolean, nextDueAt: string | null): OneOnOneStatus {
  return { personId, cadenceDays: 14, oneOnOneCount: 1, lastHeldAt: null, nextDueAt, overdue, openActionItems: 0 };
}

function availability(away: string[], holidayDate?: string): AvailabilityOverview {
  const timeOff = { id: "t", kind: "vacation" } as TimeOff;
  return {
    startDate: "2026-12-22",
    endDate: "2026-12-22",
    today: "2026-12-22",
    workspaceWorkingDays: [6, 0, 1, 2, 3],
    holidays: holidayDate
      ? [{ id: "h", workspaceId: "w", date: holidayDate, name: "Yalda", createdAt: "", updatedAt: "" }]
      : [],
    people: people.map(
      (p): PersonAvailability => ({
        personId: p.id,
        workingDays: null,
        days: { scheduled: 1, holidays: 0, timeOff: 0, available: 1 },
        awayNow: away.includes(p.id) ? timeOff : null,
        nextTimeOff: null,
        remoteDays: null,
        onSite: 0,
        remote: 0,
        locationToday: null,
        hourLeaveMinutes: 0,
      }),
    ),
  };
}

describe("buildLeadBrief", () => {
  it("is empty when nothing needs the lead", () => {
    expect(
      buildLeadBrief({ todayKey: "2026-12-22", people, followUpStats: stats(0, 0), oneOnOnes: [], availability: availability([]) }),
    ).toEqual([]);
  });

  it("is empty while nothing has loaded", () => {
    expect(buildLeadBrief({ todayKey: "2026-12-22", people, followUpStats: null, oneOnOnes: null, availability: null })).toEqual([]);
  });

  it("lists holiday, blockers, overdue follow-ups, overdue 1:1s and who is away, in that order", () => {
    const items = buildLeadBrief({
      todayKey: "2026-12-22",
      people,
      followUpStats: stats(1, 7),
      oneOnOnes: [oneOnOne("p2", true, "2026-12-20T00:00:00Z"), oneOnOne("p1", true, "2026-12-10T00:00:00Z"), oneOnOne("p3", false, null)],
      availability: availability(["p3"], "2026-12-22"),
    });

    expect(items.map((item) => item.kind)).toEqual(["holiday", "blockers", "overdueFollowUps", "overdueOneOnOnes", "awayToday"]);
    expect(items[0]).toEqual({ kind: "holiday", name: "Yalda" });
    expect(items[1]).toEqual({ kind: "blockers", count: 1 });
    expect(items[2]).toEqual({ kind: "overdueFollowUps", count: 7 });
    // Longest overdue first.
    expect(items[3]).toEqual({ kind: "overdueOneOnOnes", people: [ali, sara] });
    expect(items[4]).toEqual({ kind: "awayToday", people: [reza] });
  });

  it("ignores a holiday on another day and people it does not know", () => {
    const items = buildLeadBrief({
      todayKey: "2026-12-22",
      people,
      followUpStats: null,
      oneOnOnes: [oneOnOne("gone", true, null)],
      availability: availability([], "2026-12-23"),
    });

    expect(items).toEqual([]);
  });
});

describe("summarizeNames", () => {
  it("shows the first names and counts the rest", () => {
    expect(summarizeNames([ali, sara, reza])).toEqual({ names: ["Ali", "Sara"], more: 1 });
    expect(summarizeNames([ali])).toEqual({ names: ["Ali"], more: 0 });
  });
});

describe("suggestedOneOnOne", () => {
  it("takes the longest overdue 1:1 with someone who is here", () => {
    const overdue = { kind: "overdueOneOnOnes", people: [ali, sara] } as const;
    expect(suggestedOneOnOne([{ ...overdue, people: [ali, sara] }])).toBe(ali);
    expect(suggestedOneOnOne([{ ...overdue, people: [ali, sara] }, { kind: "awayToday", people: [ali] }])).toBe(sara);
  });

  it("suggests nothing on a holiday or when no 1:1 is overdue", () => {
    expect(suggestedOneOnOne([{ kind: "holiday", name: "Yalda" }, { kind: "overdueOneOnOnes", people: [ali] }])).toBeNull();
    expect(suggestedOneOnOne([{ kind: "blockers", count: 2 }])).toBeNull();
  });
});
