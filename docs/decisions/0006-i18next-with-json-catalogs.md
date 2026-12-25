# 0006. i18next with one JSON catalog per language

- Status: Accepted
- Date: 2026-12-02

## Context

TeamBin shipped English and Persian (RTL) through a hand-written engine: a
typed TypeScript object per language split across nine files, read as
`t.section.key`, with dynamic text written as TypeScript functions
(`completeAria: (name) => \`Complete ${name}\``). An audit found:

- About 400 lines of Persian text outside the dictionaries (216 inline
  `isFa ? "…" : "…"` branches) and several components that were Persian-only, so
  English users saw Persian (rich-text editor, Jira link dialog, KPI narrative,
  role suggestions), plus English-only accessible names (`Close`, `Next`, …).
- Plurals hand-rolled per call (`count === 1 ? "" : "s"`), Persian commas
  hard-coded into English lists, and number formatting duplicated 49 times.
- Translations stored as code: translators and tools cannot edit them, and the
  Rust backend could not reuse them, so OS notifications were English-only.
- Two components typed the translator as `any`, so the type checker could not
  protect them.

## Decision

- **Engine:** [i18next](https://www.i18next.com) with
  [react-i18next](https://react.i18next.com), behind the existing `useI18n()`
  facade in `src/lib/i18n/index.tsx`.
- **Catalogs:** one JSON file per language, `src/locales/en.json` (source of
  truth) and `src/locales/fa.json`, in i18next's default message format
  (`{{name}}`, `{{n, number(...)}}`, `_one` / `_other` plurals).
- **Type safety:** the selector API (`t(($) => $.section.key, { … })`) with
  types generated from `en.json` by `i18next-cli types`, so keys and
  interpolation parameters are checked at compile time.
- **Enforcement:** catalog-integrity tests, a guard test that rejects Persian
  text and language branches in source, `i18next-cli lint` for new hard-coded
  English (with a reviewed baseline), all run in CI.
- **Backend:** Rust reads the same catalogs (`include_str!`) for OS
  notifications. Stored notification text stays in English (the canonical
  locale) and is localized at presentation, so paired devices using different
  languages never rewrite each other's rows during sync.
- **Formatting:** `Intl` through shared helpers (`intlLocale`, `formatList`),
  never hand-written per-language branches.

## Alternatives considered

| Option | Why not chosen |
| --- | --- |
| Keep the custom engine, fix the leaks | Leaves translations as code (no tooling, no backend reuse, no plural rules) and no linting for hard-coded text. |
| react-intl / FormatJS (ICU) | Standard ICU syntax, but typed message ids need extra codegen and there is no hard-coded-string linter comparable to `i18next-cli lint`. |
| Lingui | Messages are authored inline in components and extracted afterwards; the goal was to keep all text out of components. |
| Paraglide JS | Compile-time and tree-shakable, but flat keys, a compile step in front of `tsc`/Vitest, and a smaller ecosystem. |
| MessageFormat 2 | Stable as a Unicode spec, but the JavaScript ecosystem is early and `Intl.MessageFormat` is still a TC39 Stage 1 proposal. i18next can adopt it later through `i18next-mf2`. |

The selector API kept the migration mechanical: `t.section.key` became
`t(($) => $.section.key)`, rewritten by a type-checker-driven codemod
(2,247 call sites) with compile-time verification.

## Consequences

- Translators edit two JSON files; parity, placeholders, and plurals are tested.
- Adding a language means adding `src/locales/<lang>.json`, registering it in
  `SUPPORTED_LOCALES` (frontend and Rust), and choosing its direction.
- Both catalogs are bundled (about 20 kB gzip each) so switching is instant and
  offline. Lazy-load per locale if more languages are added.
- Backend error messages are still English text; localizing them needs stable
  error codes and parameters from Rust (see the [roadmap](../product/roadmap.md#product-and-ui)).
- `src/lib/i18n/resources.d.ts` is generated and committed; CI fails if it is
  stale.
