import { describe, expect, it } from "vitest";
import { clockText, loudness, transcriptRecordings } from "./transcript";

describe("transcriptRecordings", () => {
  it("starts a new recording when the time goes back", () => {
    expect(transcriptRecordings("[00:00:01] Hello.\n[01:00:05] Late.\n[00:00:00] سلام.\n")).toEqual([
      [
        { seconds: 1, speaker: null, text: "Hello." },
        { seconds: 3605, speaker: null, text: "Late." },
      ],
      [{ seconds: 0, speaker: null, text: "سلام." }],
    ]);
  });

  it("orders separated voices by time and splits only at an empty line", () => {
    const text = "\n[00:00:07 others] Ready.\n[00:00:05 me] Status?\n\n[00:00:09 me] Again.\n";
    expect(transcriptRecordings(text).map((lines) => lines.map((line) => [line.speaker, line.text]))).toEqual([
      [
        ["me", "Status?"],
        ["others", "Ready."],
      ],
      [["me", "Again."]],
    ]);
  });

  it("keeps a line without a time and has nothing for an empty text", () => {
    expect(transcriptRecordings("just text\n")).toEqual([[{ seconds: null, speaker: null, text: "just text" }]]);
    expect(transcriptRecordings("")).toEqual([]);
  });
});

it("writes the clock in the digits of the language", () => {
  expect(clockText(65, "en-US")).toBe("01:05");
  expect(clockText(3725, "en-US")).toBe("01:02:05");
  expect(clockText(65, "fa-IR")).toBe("۰۱:۰۵");
});

it("measures loudness between silence and full scale", () => {
  expect(loudness(new Int16Array(100))).toBe(0);
  expect(loudness(new Int16Array(100).fill(32767))).toBe(1);
  const speech = loudness(new Int16Array(100).fill(1000));
  expect(speech).toBeGreaterThan(0.3);
  expect(speech).toBeLessThan(0.8);
});
