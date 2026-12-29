import { describe, expect, it } from "vitest";
import { getTranslator } from "../../lib/i18n";
import { dateKeysBetween, describeWorkingDays, hoursText, minutesBetween, toggleDay } from "./availabilityRules";

describe("availabilityRules", () => {
  it("lists every day in a range across a month end", () => {
    expect(dateKeysBetween("2027-03-30", "2027-04-02")).toEqual(["2027-03-30", "2027-03-31", "2027-04-01", "2027-04-02"]);
    expect(dateKeysBetween("2027-04-02", "2027-03-30")).toEqual([]);
    expect(dateKeysBetween("2027-01-01", "2029-01-01")).toHaveLength(366);
  });

  it("describes and toggles working days in display order", () => {
    const options = [6, 0, 1].map((day) => ({ day, label: ["Su", "Mo"][day] ?? "Sa" }));
    expect(describeWorkingDays([0, 6], options)).toBe("Sa, Su");
    expect(toggleDay([0, 6], 1)).toEqual([0, 1, 6]);
    expect(toggleDay([0, 1, 6], 1)).toEqual([0, 6]);
  });

  it("measures hourly leave without turning hours into days", () => {
    const t = getTranslator("en");
    expect(minutesBetween("09:15", "10:30")).toBe(75);
    expect(minutesBetween("12:00", "09:00")).toBeLessThan(0);
    expect(hoursText(75, t)).toBe("1h 15m");
    expect(hoursText(1800, t)).toBe("30h");
    expect(hoursText(0, t)).toBe("0m");
  });
});
