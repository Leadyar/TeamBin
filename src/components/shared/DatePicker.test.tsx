import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DatePicker } from "./DatePicker";

describe("DatePicker", () => {
  it("renders trigger button with formatted date in date mode", () => {
    const markup = renderToStaticMarkup(
      createElement(DatePicker, {
        value: "2026-11-21",
        onChange: () => undefined,
        mode: "date",
      }),
    );

    expect(markup).toContain("datepicker-trigger");
    expect(markup).toContain("datepicker-wrap");
  });

  it("renders trigger with date and time in datetime mode", () => {
    const markup = renderToStaticMarkup(
      createElement(DatePicker, {
        value: "2026-11-21T14:30",
        onChange: () => undefined,
        mode: "datetime",
      }),
    );

    expect(markup).toContain("datepicker-trigger");
    expect(markup).toContain("14:30");
  });
});
