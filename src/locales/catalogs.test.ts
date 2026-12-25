import { describe, expect, it } from "vitest";
import en from "./en.json";
import fa from "./fa.json";

// Integrity checks for the translation catalogs. en.json is the source of truth.

type Tree = { [key: string]: string | string[] | Tree };

function leaves(tree: Tree, prefix = ""): Map<string, string | string[]> {
  const out = new Map<string, string | string[]>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string" || Array.isArray(value)) out.set(path, value);
    else for (const [k, v] of leaves(value, path)) out.set(k, v);
  }
  return out;
}

const placeholders = (text: string) =>
  [...text.matchAll(/\{\{\s*-?\s*([\w.]+)/g)].map((m) => m[1]).sort().join(",");

const enLeaves = leaves(en as Tree);
const faLeaves = leaves(fa as Tree);

describe("translation catalogs", () => {
  it("define the same keys in every language", () => {
    const missingInFa = [...enLeaves.keys()].filter((k) => !faLeaves.has(k));
    const extraInFa = [...faLeaves.keys()].filter((k) => !enLeaves.has(k));
    expect(missingInFa).toEqual([]);
    expect(extraInFa).toEqual([]);
  });

  it("use the same placeholders and array lengths in every language", () => {
    const mismatches: string[] = [];
    for (const [key, enValue] of enLeaves) {
      const faValue = faLeaves.get(key);
      if (faValue === undefined) continue;
      if (Array.isArray(enValue) || Array.isArray(faValue)) {
        if (!Array.isArray(enValue) || !Array.isArray(faValue) || enValue.length !== faValue.length) {
          mismatches.push(`${key}: array shape`);
        }
      } else if (placeholders(enValue) !== placeholders(faValue)) {
        mismatches.push(`${key}: ${placeholders(enValue)} vs ${placeholders(faValue)}`);
      }
    }
    expect(mismatches).toEqual([]);
  });

  it("have no empty messages", () => {
    const empty = [...enLeaves, ...faLeaves]
      .filter(([, v]) => (Array.isArray(v) ? v.some((s) => !s.trim()) : !v.trim()))
      .map(([k]) => k)
      // A separator may legitimately be whitespace.
      .filter((k) => !k.endsWith("Separator"));
    expect(empty).toEqual([]);
  });

  it("pair every plural form and pass count to it", () => {
    const problems: string[] = [];
    for (const key of enLeaves.keys()) {
      const m = /^(.*)_(one|other)$/.exec(key);
      if (!m) continue;
      for (const form of ["one", "other"]) {
        if (!enLeaves.has(`${m[1]}_${form}`)) problems.push(`${m[1]}_${form} missing`);
      }
      if (m[2] === "other" && !placeholders(enLeaves.get(key) as string).includes("count")) {
        problems.push(`${key} does not use {{count}}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("name each language in its own language", () => {
    expect(en.langName).toBe("English");
    expect(fa.langName).toBe("فارسی");
  });
});
