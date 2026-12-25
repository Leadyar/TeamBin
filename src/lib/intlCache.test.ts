import { describe, expect, it } from "vitest";
import { cachedDateTimeFormat, cachedNumberFormat } from "./intlCache";

describe("intlCache", () => {
  it("returns the same date formatter for the same locale and options", () => {
    const a = cachedDateTimeFormat("en-CA", { year: "numeric", timeZone: "Asia/Tehran" });
    const b = cachedDateTimeFormat("en-CA", { year: "numeric", timeZone: "Asia/Tehran" });
    expect(a).toBe(b);
  });

  it("keeps formatters apart when the time zone or locale differs", () => {
    const tehran = cachedDateTimeFormat("en-CA", { day: "2-digit", timeZone: "Asia/Tehran" });
    const utc = cachedDateTimeFormat("en-CA", { day: "2-digit", timeZone: "UTC" });
    const fa = cachedDateTimeFormat("fa-IR", { day: "2-digit", timeZone: "UTC" });
    expect(tehran).not.toBe(utc);
    expect(utc).not.toBe(fa);
    // 2026-01-01T22:00Z is already Jan 2 in Tehran (UTC+3:30)
    const instant = new Date("2026-01-01T22:00:00Z");
    expect(tehran.format(instant)).toBe("02");
    expect(utc.format(instant)).toBe("01");
  });

  it("reuses number formatters", () => {
    expect(cachedNumberFormat("fa-IR", { useGrouping: false })).toBe(
      cachedNumberFormat("fa-IR", { useGrouping: false }),
    );
  });

  it("does not cache a formatter that fails to build", () => {
    expect(() => cachedDateTimeFormat("en-US", { timeZone: "Not/AZone" })).toThrow();
    expect(() => cachedDateTimeFormat("en-US", { timeZone: "Not/AZone" })).toThrow();
  });
});
