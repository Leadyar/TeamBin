import { describe, expect, it } from "vitest";
import { dateCheckFacts, humanizeAnalysisText, type HumanizeOptions } from "./aiText";

const options: HumanizeOptions = {
  personName: "Reza",
  otherPerson: "a teammate",
  taskTitle: (ref) => ({ T1: "Carousel", T2: "OTP" })[ref],
  quote: (title) => `"${title}"`,
  formatDate: (iso, withTime) => `<${iso.slice(0, withTime ? 16 : 10)}>`,
  statusLabel: (code) => ({ in_progress: "In progress", ready_for_deploy: "Ready" })[code],
};

describe("humanizeAnalysisText", () => {
  it("replaces pseudonyms, task refs and status codes", () => {
    expect(humanizeAnalysisText("P1 moved T1 to in_progress; P2 reviewed T2 and T9.", options)).toBe(
      'Reza moved "Carousel" to In progress; a teammate reviewed "OTP" and T9.',
    );
  });

  it("formats ISO and UTC dates, keeping the time only when there was one", () => {
    expect(humanizeAnalysisText("from 2026-10-17 08:38 UTC to (2026-11-24) and 2026-12-01T09:00:00+00:00", options)).toBe(
      "from <2026-10-17T08:38> to (<2026-11-24>) and <2026-12-01T09:00>",
    );
    expect(humanizeAnalysisText("at 2026-12-01T09:00:00.000Z.", options)).toBe("at <2026-12-01T09:00>.");
  });

  it("reads dates written with Persian digits", () => {
    expect(humanizeAnalysisText("(۲۰۲۶-۱۰-۲۳ تا ۲۰۲۶-۱۲-۲۲)", options)).toBe("(<2026-10-23> تا <2026-12-22>)");
  });

  it("isolates quoted titles so they keep their own direction", () => {
    expect(humanizeAnalysisText("کار «Implement Filter» بسته شد", options)).toBe("کار «\u2068Implement Filter\u2069» بسته شد");
    // A title already wrapped by the quote option is isolated once.
    expect(humanizeAnalysisText("T1 done", { ...options, quote: (title) => `“${title}”` })).toBe("“\u2068Carousel\u2069” done");
  });

  it("leaves other words and invalid dates alone", () => {
    expect(humanizeAnalysisText("P10 is not P1x; 2026-13-45; completed_count; `asOf`", options)).toBe(
      "a teammate is not P1x; 2026-13-45; completed_count; asOf",
    );
  });
});

describe("dateCheckFacts", () => {
  it("reads the dates in order", () => {
    expect(
      dateCheckFacts("the stored start 2026-10-17 08:38 UTC differs from when it was first moved to in progress 2026-11-24 10:14 UTC"),
    ).toEqual({ dates: ["2026-10-17T08:38:00Z", "2026-11-24T10:14:00Z"] });
  });

  it("reads the count of a bulk close and the field of a future date", () => {
    expect(dateCheckFacts("4 tasks have the same completion minute 2026-12-01 17:00 UTC")).toEqual({
      dates: ["2026-12-01T17:00:00Z"],
      count: 4,
    });
    expect(dateCheckFacts("the ready for deploy date 2027-01-01 09:00 UTC is in the future").field).toBe("ready");
    expect(dateCheckFacts("the ready for release date 2027-01-01 09:00 UTC is in the future").field).toBe("ready");
    expect(dateCheckFacts("the ready for QA date 2027-01-01 09:00 UTC is in the future").field).toBe("qa");
    expect(dateCheckFacts("the task is completed but has no completion date")).toEqual({ dates: [] });
  });
});
