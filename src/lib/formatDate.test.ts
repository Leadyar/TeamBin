import { describe, expect, it } from "vitest";
import { formatDateInWorkspaceTimezone } from "./format";
import { jalaliMonthName } from "./jalali";

describe("formatDateInWorkspaceTimezone", () => {
  it("formats a Gregorian day in UTC", () => {
    expect(formatDateInWorkspaceTimezone("2026-03-07T10:00:00Z", "UTC", "en", "gregorian")).toBe("Mar 7");
  });

  it("adds the year when withYear is set", () => {
    const result = formatDateInWorkspaceTimezone("2026-03-07T10:00:00Z", "UTC", "en", "gregorian", true);
    expect(result).toContain("2026");
  });

  it("uses the workspace timezone to pick the calendar day", () => {
    // 21:00 UTC on Mar 6 is 00:30 on Mar 7 in Tehran (UTC+3:30, no DST since 2022).
    expect(formatDateInWorkspaceTimezone("2026-03-06T21:00:00Z", "Asia/Tehran", "en", "gregorian")).toBe("Mar 7");
  });

  it("formats a Jalali day in Persian digits with the Persian month name", () => {
    // 2026-03-07 Gregorian is 16 Esfand 1404.
    const result = formatDateInWorkspaceTimezone("2026-03-07T10:00:00Z", "UTC", "fa", "jalali");
    expect(result).toContain(jalaliMonthName("fa", 12));
    expect(result).toContain("۱۶");
  });

  it("adds the Persian year when withYear is set on a Jalali date", () => {
    const result = formatDateInWorkspaceTimezone("2026-03-07T10:00:00Z", "UTC", "fa", "jalali", true);
    expect(result).toContain("۱۴۰۴");
  });

  it("returns an em dash for empty or invalid input", () => {
    expect(formatDateInWorkspaceTimezone("", "UTC", "en", "gregorian")).toBe("—");
    expect(formatDateInWorkspaceTimezone("not-a-date", "UTC", "en", "gregorian")).toBe("—");
    expect(formatDateInWorkspaceTimezone("", "UTC", "fa", "jalali")).toBe("—");
  });
});
