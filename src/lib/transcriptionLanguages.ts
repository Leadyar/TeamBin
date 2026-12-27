import type { TranscriptionLanguage } from "./tauri/transcription";

/** Codes of the speech models that are not standard language tags. */
const STANDARD_TAGS: Record<string, string[]> = {
  "ar-Gulf": ["afb"],
  "ar-Levantine": ["apc"],
  "ku-Kurmanji": ["kmr"],
  "ku-Sorani": ["ckb"],
  "no-Bokmål": ["nb"],
  "no-Nynorsk": ["nn"],
  sr_latn: ["sr-Latn"],
  "uz-Latin-Russian": ["uz-Latn", "ru"],
};

/** The languages with their names in the app's language, single languages first. */
export function languageOptions(languages: TranscriptionLanguage[], locale: string) {
  const names = new Intl.DisplayNames([locale], { type: "language" });
  const label = (codes: string[]) =>
    codes
      .flatMap((code) => STANDARD_TAGS[code] ?? [code])
      .map((tag) => names.of(tag) ?? tag)
      .join(" + ");
  const options = languages.map((language) => ({ ...language, label: label(language.codes) }));
  const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label, locale);
  return {
    single: options.filter((option) => option.codes.length === 1).sort(byLabel),
    mixed: options.filter((option) => option.codes.length > 1).sort(byLabel),
  };
}
