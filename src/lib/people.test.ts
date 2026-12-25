import { describe, expect, it } from "vitest";
import type { Person } from "./tauri";
import { calculateAge, getPersonDisplayName, getUpcomingBirthdays, personMatchesSearch } from "./people";

const person: Person = {
  id: "p-1",
  workspaceId: "ws-1",
  teamId: null,
  firstName: "Sara",
  lastName: "Nouri",
  role: "Product Designer",
  avatarUrl: null,
  email: "sara@example.com",
  phone: null,
  dateOfBirth: null,
  createdAt: "2026-01-01T00:00:00Z",
};

describe("people helpers", () => {
  it("uses first and last name when available and falls back to display name", () => {
    expect(getPersonDisplayName(person)).toBe("Sara Nouri");
    expect(getPersonDisplayName({ firstName: "Sara", lastName: null })).toBe("Sara");
    expect(getPersonDisplayName({ firstName: null, lastName: null })).toBe("Unnamed");
  });

  it("matches search against full name, email, and role", () => {
    expect(personMatchesSearch(person, "nouri")).toBe(true);
    expect(personMatchesSearch(person, "sara@example.com")).toBe(true);
    expect(personMatchesSearch(person, "designer")).toBe(true);
    expect(personMatchesSearch(person, "unknown")).toBe(false);
    expect(personMatchesSearch(person, "   ")).toBe(true);
  });

  it("finds birthdays within 3 days before birthdate including today and year wrap", () => {
    const mk = (id: string, displayName: string, dateOfBirth: string | null): Person => ({
      ...person,
      id,
      firstName: displayName,
      lastName: "",
      dateOfBirth,
    });
    const list = [
      mk("p-today", "Today", "1994-12-30"),
      mk("p-2d", "TwoDays", "1992-01-01"),
      mk("p-3d", "ThreeDays", "1990-01-02"),
      mk("p-4d", "FourDays", "1990-01-03"),
      mk("p-none", "NoDob", null),
    ];

    const hits = getUpcomingBirthdays(list, "2026-12-30", "gregorian", 3);
    expect(hits.map((h) => [h.person.id, h.daysUntil])).toEqual([
      ["p-today", 0],
      ["p-2d", 2],
      ["p-3d", 3],
    ]);
  });

  it("calculates age accurately before, on, and after birthday", () => {
    expect(calculateAge("1995-12-01", "2026-11-29")).toBe(30);
    expect(calculateAge("1995-11-29", "2026-11-29")).toBe(31);
    expect(calculateAge("1995-05-15", "2026-11-29")).toBe(31);
    expect(calculateAge("2030-01-01", "2026-11-29")).toBeNull();
    expect(calculateAge(null, "2026-11-29")).toBeNull();
  });
});
