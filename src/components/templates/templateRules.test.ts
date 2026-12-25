import { describe, expect, it } from "vitest";
import { isReusableTemplate, recurrenceDays } from "./templateRules";

describe("templateRules", () => {
  it("hides one-off quick-capture templates but keeps checklist members", () => {
    expect(isReusableTemplate({ recurrenceType: "weekly", checklistTemplateId: null })).toBe(true);
    expect(isReusableTemplate({ recurrenceType: "one_time", checklistTemplateId: null })).toBe(false);
    expect(isReusableTemplate({ recurrenceType: "one_time", checklistTemplateId: "c1" })).toBe(true);
  });

  it("reads custom day rules", () => {
    expect(recurrenceDays("days:3")).toBe(3);
    expect(recurrenceDays("days:0")).toBe(14);
    expect(recurrenceDays("weeks:2")).toBe(14);
    expect(recurrenceDays(null)).toBe(14);
  });
});
