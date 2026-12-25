import { describe, expect, it } from "vitest";
import {
  COMMON_TIMEZONE_IDS,
  formatUtcOffset,
  getLocalTimePreview,
  getOffsetMinutes,
} from "./TimezoneSelect";
import { getTranslator, translateValue } from "../../lib/i18n";

describe("TimezoneSelect helpers", () => {
  it("computes fixed offset minutes correctly", () => {
    expect(getOffsetMinutes("UTC")).toBe(0);
    expect(getOffsetMinutes("+03:30")).toBe(210);
    expect(getOffsetMinutes("-05:00")).toBe(-300);
    expect(getOffsetMinutes("+00:00")).toBe(0);
  });

  it("computes IANA timezone offset minutes dynamically", () => {
    // Asia/Tehran is standard +03:30 (210 mins)
    const tehranOffset = getOffsetMinutes("Asia/Tehran");
    expect(tehranOffset).toBe(210);

    const utcOffset = getOffsetMinutes("UTC");
    expect(utcOffset).toBe(0);
  });

  it("formats UTC offset strings with clean padding", () => {
    expect(formatUtcOffset(0)).toBe("UTC+00:00");
    expect(formatUtcOffset(210)).toBe("UTC+03:30");
    expect(formatUtcOffset(-300)).toBe("UTC-05:00");
    expect(formatUtcOffset(270)).toBe("UTC+04:30");
    expect(formatUtcOffset(-480)).toBe("UTC-08:00");
  });

  it("includes essential common timezones", () => {
    const ids = [...COMMON_TIMEZONE_IDS];
    expect(ids).toContain("Asia/Tehran");
    expect(ids).toContain("UTC");
    expect(ids).toContain("Asia/Dubai");
    expect(ids).toContain("Europe/Istanbul");
    expect(ids).toContain("Europe/London");
    expect(ids).toContain("America/New_York");
    expect(ids).toContain("America/Los_Angeles");

    expect(COMMON_TIMEZONE_IDS).toContain("Asia/Tehran");
    expect(translateValue(getTranslator("fa"), "timezones", "Asia/Tehran")).toContain("تهران");
    expect(translateValue(getTranslator("en"), "timezones", "Asia/Tehran")).toContain("Tehran");
    expect(translateValue(getTranslator("en"), "timezones", "Etc/Unknown")).toBe("Etc/Unknown");
  });

  it("generates a local time preview string for timezones", () => {
    const tehranTime = getLocalTimePreview("Asia/Tehran", "fa");
    expect(tehranTime).toBeTruthy();
    expect(typeof tehranTime).toBe("string");

    const enTime = getLocalTimePreview("Asia/Tehran", "en");
    expect(enTime).toBeTruthy();
    expect(typeof enTime).toBe("string");
  });
});
