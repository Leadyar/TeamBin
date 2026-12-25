import { describe, expect, it } from "vitest";
import { DEFAULT_REPORT_THRESHOLDS } from "../../lib/analyticsSettings";
import { draftToThresholds, thresholdsToDraft } from "./SettingsReportThresholdsSection";

describe("report thresholds draft conversion", () => {
  it("round-trips the defaults through the form draft", () => {
    const draft = thresholdsToDraft(DEFAULT_REPORT_THRESHOLDS);

    expect(draft.onTimeTarget).toBe("80");
    expect(draftToThresholds(draft)).toEqual(DEFAULT_REPORT_THRESHOLDS);
  });

  it("converts percent fields between display percentages and 0-1 ratios", () => {
    const draft = { ...thresholdsToDraft(DEFAULT_REPORT_THRESHOLDS), onTimeTarget: "95" };

    expect(draftToThresholds(draft)?.onTimeTarget).toBe(0.95);
  });

  it("accepts half days for day fields", () => {
    const draft = { ...thresholdsToDraft(DEFAULT_REPORT_THRESHOLDS), stalledWorkingDays: "1.5" };

    expect(draftToThresholds(draft)?.stalledWorkingDays).toBe(1.5);
  });

  it("rejects an empty field", () => {
    const draft = { ...thresholdsToDraft(DEFAULT_REPORT_THRESHOLDS), wipLimit: "" };

    expect(draftToThresholds(draft)).toBeNull();
  });

  it("rejects a non-numeric value", () => {
    const draft = { ...thresholdsToDraft(DEFAULT_REPORT_THRESHOLDS), wipLimit: "abc" };

    expect(draftToThresholds(draft)).toBeNull();
  });

  it("rejects a fractional count", () => {
    const draft = { ...thresholdsToDraft(DEFAULT_REPORT_THRESHOLDS), wipLimit: "2.5" };

    expect(draftToThresholds(draft)).toBeNull();
  });

  it("rejects a percent above 100", () => {
    const draft = { ...thresholdsToDraft(DEFAULT_REPORT_THRESHOLDS), onTimeTarget: "120" };

    expect(draftToThresholds(draft)).toBeNull();
  });

  it("rejects a minimum sample below the allowed range", () => {
    const draft = { ...thresholdsToDraft(DEFAULT_REPORT_THRESHOLDS), minSample: "0" };

    expect(draftToThresholds(draft)).toBeNull();
  });
});
