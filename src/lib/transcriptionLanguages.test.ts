import { describe, expect, it } from "vitest";
import { languageOptions } from "./transcriptionLanguages";

const language = (...codes: string[]) => ({ id: codes.join("+"), codes, downloadBytes: 1, downloaded: false });

describe("languageOptions", () => {
  it("names the languages and separates the mixed ones", () => {
    const { single, mixed } = languageOptions([language("fa"), language("en"), language("en", "fa")], "en");
    expect(single.map((option) => option.label)).toEqual(["English", "Persian"]);
    expect(mixed.map((option) => option.label)).toEqual(["English + Persian"]);
  });

  it("names codes that are not standard tags", () => {
    const { single } = languageOptions([language("no-Bokmål"), language("sr_latn"), language("uz-Latin-Russian"), language("ar-Levantine")], "en");
    expect(single).toHaveLength(4);
    expect(single.map((option) => option.label).join()).toContain("Norwegian Bokmål");
  });
});
