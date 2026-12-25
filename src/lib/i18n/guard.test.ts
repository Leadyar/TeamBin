import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

// Keeps user-visible text in the catalogs (src/locales). See docs/development/i18n.md.

const SRC = join(__dirname, "..", "..");
const PERSIAN = /[؀-ۿ]/;

/**
 * Files allowed to contain Persian characters, and why. These match data from
 * external systems or parse digits; they are not UI text and must not be
 * translated. Keep this list short and justified.
 */
const ALLOWED_PERSIAN: Record<string, string> = {
  "lib/taskBoard.ts": "matches Persian Jira status names",
  "lib/jiraUser.ts": "matches Persian inactive-user markers in Jira display names",
  "lib/tauri/jira.ts": "matches Persian Jira sub-task issue type names",
  "components/shared/DatePicker.tsx": "strips a year written in Persian digits",
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "locales" ? [] : sourceFiles(path);
    if (!/\.(ts|tsx)$/.test(entry.name) || /\.test\.tsx?$/.test(entry.name) || entry.name.endsWith(".d.ts")) {
      return [];
    }
    return [path];
  });
}

const files = sourceFiles(SRC).map((path) => ({
  // The checks below compare with "/", also on Windows.
  rel: relative(SRC, path).split(sep).join("/"),
  text: readFileSync(path, "utf8"),
}));

describe("hard-coded text guard", () => {
  it("keeps Persian text out of source files", () => {
    const offenders = files
      .filter(({ rel, text }) => !(rel in ALLOWED_PERSIAN) && PERSIAN.test(text))
      .map(({ rel, text }) => {
        const line = text.split("\n").findIndex((l) => PERSIAN.test(l)) + 1;
        return `${rel}:${line}`;
      });
    expect(offenders, "Move the text to src/locales/{en,fa}.json and use t()").toEqual([]);
  });

  it("does not inline per-language branches", () => {
    const branch = /(isFa|locale === "fa")\s*\?\s*["'`]/;
    // The i18n module itself maps locales to tags and directions.
    const offenders = files
      .filter(({ rel, text }) => !rel.startsWith("lib/i18n/") && branch.test(text))
      .map(({ rel }) => rel);
    expect(offenders, "Use a catalog message (or `dir` for layout logic) instead of a language ternary").toEqual([]);
  });

  it("types every translator prop", () => {
    const untyped = /\bt\??:\s*any\b/;
    const offenders = files.filter(({ text }) => untyped.test(text)).map(({ rel }) => rel);
    expect(offenders, "Type translators as Translate so keys are checked").toEqual([]);
  });
});

it("does not use the browser dialogs", () => {
  // Tauri's dialog plugin makes them async: the promise counts as "yes".
  const offenders = files.filter(({ text }) => /window\.(confirm|prompt)\(/.test(text)).map(({ rel }) => rel);
  expect(offenders, "Use useConfirm() from components/shared/useConfirm").toEqual([]);
});
