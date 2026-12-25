# Frontend contribution rules

See the [architecture overview](../docs/architecture/overview.md) for layout and
dependency direction, and the [UI guidelines](../docs/design/ui-guidelines.md)
for the visual contract.

- Keep `src/app` limited to shell composition, navigation, global preferences,
  and cross-feature orchestration.
- Put feature UI in `src/components/<feature>/` with an `index.ts` that exports
  the feature's public components.
- Reuse the shared primitives in `src/components/shared/` (`Modal`, `Icons`,
  `DatePicker`, `TimePicker`, `TimezoneSelect`, `AssigneePicker`,
  `PersonAvatar`, `AvatarCropper`, `DeadlineChip`, `RichDescription`,
  `MediaPreview`, `LinkPickerForm`, `LabelPicker`, `ImportanceSelect`,
  `PrioritySelect`, `Badges`, `CommandPalette`, `WorkspaceColorField`). Do not
  add duplicate local components, ad-hoc dialog overlays, or parallel icon
  files.
- **Icons, colors, and tokens:**
  - Import icons from `src/components/shared/Icons.tsx`. Add new `24×24`
    `BaseIcon` wrappers there; use inline `<svg>` in features only for data
    charts.
  - Never use emojis or raw Unicode symbols (`✓`, `×`, `⚠️`, …) as icons in JSX
    or i18n strings.
  - Icons inherit `currentColor`. Never hardcode hex colors or JS color maps in
    components; use semantic tokens (`--accent`, `--blue`, `--jira-accent`,
    `--priority-*`, `.tone-*`) from `src/styles/tokens.css` and
    `src/styles/base.css`.
  - Add `className="rtl-flip"` to directional icons and `aria-label` to
    icon-only buttons and meaningful standalone icons.
- Put feature CSS in `src/styles/<feature>.css`, imported by `src/styles.css`.
  Use CSS logical properties so RTL and both themes stay consistent, and check
  narrow widths (`src/styles/mobile.css`).
- Put command calls in adapters: core calls and DTOs in `src/lib/tauri.ts`;
  Jira, calendar, notification, and sync calls in `src/lib/tauri/`. Import from
  the owning adapter. Components never contain SQL, filesystem access,
  credentials, or persistence rules.
- Keep pure calculations in `src/lib` with deterministic tests.
- Put every user-visible string (including `aria-label`, `title`, and
  `placeholder`) in `src/locales/en.json` and `src/locales/fa.json` and read it
  with `t(($) => $.section.key)`. Never branch on the language in code; use
  `dir` for layout. Type translators as `Translate`. See
  [Localization](../docs/development/i18n.md).
- Run `npm run typecheck`, `npm run test`, and `npm run build` after a
  structural change.
