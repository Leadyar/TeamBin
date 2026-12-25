import { defineConfig } from "i18next-cli";

// Translation tooling. See docs/development/i18n.md.
export default defineConfig({
  locales: ["en", "fa"],
  extract: {
    input: ["src/**/*.{ts,tsx}"],
    ignore: ["src/**/*.test.{ts,tsx}"],
    // One catalog file per language; the app uses the single default namespace.
    output: "src/locales/{{language}}.json",
    defaultNS: "translation",
    primaryLanguage: "en",
    // Keep authoring order and never delete keys automatically.
    sort: false,
    removeUnusedKeys: false,
  },
  lint: {
    // Keyboard keys and code samples are not translatable text.
    ignoredTags: ["kbd", "code", "pre"],
  },
  types: {
    input: ["src/locales/en.json"],
    output: "src/lib/i18n/i18next.d.ts",
    resourcesFile: "src/lib/i18n/resources.d.ts",
    enableSelector: true,
  },
});
