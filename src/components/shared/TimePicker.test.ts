import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseTime, formatTime, getRelativeTimePreset, TimePicker } from "./TimePicker";

describe("TimePicker helpers", () => {
  it("parses valid 24h time strings correctly", () => {
    expect(parseTime("00:00")).toEqual({ hour: 0, minute: 0 });
    expect(parseTime("09:15")).toEqual({ hour: 9, minute: 15 });
    expect(parseTime("14:30")).toEqual({ hour: 14, minute: 30 });
    expect(parseTime("23:59")).toEqual({ hour: 23, minute: 59 });
  });

  it("handles malformed or empty time strings with safe defaults", () => {
    expect(parseTime("")).toEqual({ hour: 12, minute: 0 });
    expect(parseTime("invalid")).toEqual({ hour: 12, minute: 0 });
    expect(parseTime("99:99")).toEqual({ hour: 23, minute: 59 });
    expect(parseTime("-5:-10")).toEqual({ hour: 0, minute: 0 });
  });

  it("formats hours and minutes with leading zeros and clamping", () => {
    expect(formatTime(0, 0)).toBe("00:00");
    expect(formatTime(9, 5)).toBe("09:05");
    expect(formatTime(14, 30)).toBe("14:30");
    expect(formatTime(25, 70)).toBe("23:59");
    expect(formatTime(-3, -2)).toBe("00:00");
  });

  it("computes relative time presets matching HH:mm pattern", () => {
    const presetMinus15 = getRelativeTimePreset(-15);
    expect(presetMinus15).toMatch(/^\d{2}:\d{2}$/);

    const presetMinus60 = getRelativeTimePreset(-60);
    expect(presetMinus60).toMatch(/^\d{2}:\d{2}$/);
  });

  it("renders dual timeline tracks and working hours zones", () => {
    const markup = renderToStaticMarkup(
      createElement(TimePicker, {
        value: "10:20",
        onChange: () => undefined,
      }),
    );

    expect(markup).toContain("dual-timeline-timepicker");
    expect(markup).toContain("timeline-unified-input");
    expect(markup).toContain("timeline-segment-input");
    expect(markup).toContain("timeline-integrated-status");
    expect(markup).toContain("timeline-track-hour");
    expect(markup).toContain("timeline-track-minute");
    expect(markup).toContain("timeline-zone-work");
    expect(markup).toContain("timeline-zone-off");
    expect(markup).toContain("10");
    expect(markup).toContain("20");
  });
});
