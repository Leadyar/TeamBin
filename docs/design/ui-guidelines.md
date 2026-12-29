# UI guidelines

This is the visual and interaction contract for TeamBin. Use it when
creating, reviewing, or restyling screens, modals, drawers, or widgets.
Brand artwork lives in [`assets/`](assets/).

---

## Review lenses

Review every UI change from these six perspectives:

1. **UX Architect** — Reduces clicks, removes duplicate or dead controls, and
   keeps multi-step modals progressive so common actions complete in 1–2 steps.
2. **Design Systems Engineer** — Enforces Layer 1 primitive scales and Layer 2
   semantic tokens in [`src/styles/tokens.css`](../../src/styles/tokens.css) so
   light and dark surfaces never drift into ad-hoc hex values.
3. **Motion & Interaction Designer** — Uses GPU-friendly transitions, crisp
   entrance animations (`fadeIn`, `backdropFadeIn`, `modalPopIn`, `popoverPopIn`),
   and `@media (prefers-reduced-motion: reduce)` fallbacks in
   [`src/styles/base.css`](../../src/styles/base.css).
4. **Accessibility & Localization Specialist** — Enforces WCAG contrast across
   light and dark themes, `:focus-visible` keyboard rings, tabular numerals on
   metrics/times, logical CSS properties (`margin-inline`, `padding-inline`,
   `border-inline-start`), and complete English (`en`) / Persian (`fa`) copy.
5. **Layout & Hierarchy Critic** — Maintains sticky headers/footers in scrollable
   modals/drawers, scannable visual density, and concentric border radii.
6. **Frontend Architecture Reviewer** — Keeps UI stylesheets modular via
   [`src/styles.css`](../../src/styles.css) and preserves Tauri/Rust ownership of
   persistence, credentials, and domain services.

---

## Stylesheet Architecture

Global CSS is orchestrated in cascade order by
[`src/styles.css`](../../src/styles.css):

| Layer / Module | Path | Responsibility |
| --- | --- | --- |
| Design Tokens | [`src/styles/tokens.css`](../../src/styles/tokens.css) | Fonts, primitive scales, spacing, radii, easing, light/dark semantic tokens |
| Base & Motion | [`src/styles/base.css`](../../src/styles/base.css) | Reset, thin scrollbars, `:focus-visible`, error banners, keyframes, reduced motion |
| App Shell | [`src/styles/shell.css`](../../src/styles/shell.css) | Translucent sticky topbar, workspace switcher, `More` menu, theme chrome |
| Primitives | [`src/styles/components.css`](../../src/styles/components.css) | Panels, cards, buttons, form controls, badges, segmented controls |
| Overlays | [`src/styles/modals.css`](../../src/styles/modals.css) | Modals, task detail drawer, command palette, confirmations |
| Pickers & Rich Text | [`src/styles/pickers.css`](../../src/styles/pickers.css) | DatePicker, TimePicker timeline slider, RichDescriptionEditor, LinkPicker |
| Feature Sheets | `src/styles/{tasks,today,calendar,followups,team,analytics,history,jira,evidence,drawer,notifications,sync}.css` | Feature-specific layouts consuming Layer 2 semantic tokens |
| Quick Widget | [`src/styles/widget.css`](../../src/styles/widget.css) | Tray popover / mini widget window chrome (header, meeting glance, sticky tabs); rows come from the Minimal Layer |
| Minimal Layer | [`src/styles/today-minimal.css`](../../src/styles/today-minimal.css) | Minimal UI rules applied to the Today board (scoped to `.task-board-stage`) |
| Today Hero | [`src/styles/today-hero.css`](../../src/styles/today-hero.css) | The date, the current or next meeting, the sync buttons and the day ribbon at the top of Today |
| Mobile | [`src/styles/mobile.css`](../../src/styles/mobile.css) | Narrow-width and Android overrides (`900px`, `768px` breakpoints, safe-area insets) |
| Task Detail | [`src/styles/task-detail.css`](../../src/styles/task-detail.css) | Loaded last; aligns the task detail modal's surfaces with the page boards (neutral cards, uppercase group labels, quiet segmented controls, tone-strip rows) without changing its layout |

---

## Color Palette & Semantic Tokens

TeamBin uses a two-layer token architecture in
[`src/styles/tokens.css`](../../src/styles/tokens.css):

- **Layer 1 (Primitives):** Neutral slate/graphite ramp (`--neutral-50` ..
  `--neutral-950`), the logo colours (`--pine`, `--marigold`,
  `--mist`), Teal (`--teal-50` .. `--teal-900`), Blue (`--blue-50` .. `--blue-900`), Info Sky, Success Emerald, Warning Amber,
  Danger Red/Rose, and Review Violet.
- **Layer 2 (Semantics):** Theme-mapped tokens under `:root` /
  `:root[data-theme="light"]` (`color-scheme: light`) and
  `:root[data-theme="dark"]` (`color-scheme: dark`).

### Surface & Text Hierarchy

| Role | Token | Light (**Alabaster**) | Dark (**Obsidian Graphite**) |
| --- | --- | --- | --- |
| App Canvas | `--bg` | `#F6F6F3` | `#111214` |
| Primary Surface / Cards | `--surface` | `#FFFFFF` | `#18191C` |
| Recessed Well / Subcards | `--surface-2` | `#F1F0EC` | `#202226` |
| Hover / Active Controls | `--surface-3` | `#E6E5DF` | `#2A2D32` |
| Floating Popovers / Modals | `--surface-elevated` | `#FFFFFF` | `#222428` |
| Translucent Topbar | `--topbar-bg` | `rgba(246, 246, 243, 0.82)` | `rgba(17, 18, 20, 0.80)` |
| Inverse Tooltip / Chip | `--surface-inverse` | `#18181B` | `#F4F4F5` |
| Default Body Ink | `--text` | `#232326` | `#E2E4E9` |
| Strong Heading Ink | `--text-strong` | `#111113` | `#F5F6F8` |
| Muted / Helper Ink | `--muted` | `#636369` | `#9499A4` |
| Inverse / Accent Contrast | `--text-inverse` / `--accent-contrast` | `#FFFFFF` | `#111214` / `#0D1413` |

- Sync `<meta name="theme-color">` in [`src/app/App.tsx`](../../src/app/App.tsx)
  to `#F6F6F3` (light) and `#111214` (dark) so window chrome matches the canvas.

### Brand, Workspace & Status Semantics

- **Brand Accent:** `--accent` (`--pine` `#0f3b3a` light / `--mist` `#d5e2dd`
  dark) with `--accent-soft`, `--accent-border`, `--accent-hover`, and
  `--accent-contrast`. Always pair solid `--accent` backgrounds with
  `var(--accent-contrast)` text: in the dark theme that text is dark, so white
  text on the accent is not readable there.
- **Workspace Colour:** a workspace in the brand colour uses the accent of the
  theme. Any other colour replaces the accent in the app frame. To draw a
  workspace, use `workspaceCssColor()` from `src/lib/workspaceColor.ts`, not the
  stored hex: the dark green is not visible on the dark theme.
- **Marigold:** `--marigold` (`#ff9f1c`) is for small highlights, such as the
  check in the logo and selected text. Do not use it for text on a light surface
  (contrast 2.05) or for warnings, which have `--warning`.
- **Blue States:** `--blue`, `--blue-soft`, and `--blue-border` mark states such as
  work in progress. They are not an accent for buttons.
- **Semantic Status Families:** Use `{role}`, `{role}-text`, `{role}-soft`, and
  `{role}-border` (`--success-*`, `--warning-*` / `--high-text`, `--danger-*` /
  `--critical`, `--info-*`, `--purple-*`, and integration `--jira-*`) instead of
  raw hex literals so light and dark themes need fewer duplicate
  `:root[data-theme="dark"]` overrides.
- **Priority & Entity Tokens:** Priority indicators map to `--priority-critical`,
  `--priority-high`, `--priority-medium`, and `--priority-low` rather than raw
  hex maps in TSX.
- **Workspace Accent:** `--workspace-color` is injected on `.app-frame` per
  active workspace and drives `--focus-ring`, active pills, and left accent strips.
  Preset swatches live in
  [`src/components/shared/WorkspaceColorField.tsx`](../../src/components/shared/WorkspaceColorField.tsx).

---

## Icon System, Icon Colors & Symbol Rules

All UI icons live in a single canonical module:
[`src/components/shared/Icons.tsx`](../../src/components/shared/Icons.tsx). Do not
create parallel icon files, inline ad-hoc UI `<svg>` icons in feature components,
or use emoji/Unicode characters as UI icons.

### Icon Geometry & Accessibility (`BaseIcon`)

- **Shared SVG Frame:** Every stroke icon wraps `BaseIcon` (`viewBox="0 0 24 24"`,
  `fill="none"`, `stroke="currentColor"`, `strokeWidth={1.8}`,
  `strokeLinecap="round"`, `strokeLinejoin="round"`, `focusable="false"`). Filled
  dot glyphs (e.g. `GripVerticalIcon`, `MoreVerticalIcon`, `CircleDotIcon`
  center) also inherit `fill="currentColor"` with `stroke="none"`.
- **Standard Size Tiers:**
  - `10px–12px`: compact chips, inline badges, deadline flags, table/pill micro indicators
  - `13px–15px`: top-bar nav items, buttons, search fields, filter tabs, list actions
  - `16px–20px`: modal/page header badges (`.modal-icon-badge`, `.page-icon-badge`), KPI stat cards
  - `32px–40px`: empty-state illustrations (always paired with `.tone-*` or `.muted`)
- **ARIA & Roles:** `BaseIcon` and `JiraIcon` automatically set `aria-hidden="true"`
  when decorative. If an icon conveys standalone meaning without visible text,
  pass `aria-label` (which clears `aria-hidden` and applies `role="img"`). Icon-only
  buttons must always set `aria-label` (and `title` / `data-tooltip`).
- **Directionality (RTL / LTR):** Positional or directional icons (`ArrowForwardIcon`,
  `CornerDownRightIcon`) must include `className="rtl-flip"` (`[dir="rtl"] .rtl-flip`
  in [`src/styles/base.css`](../../src/styles/base.css)) instead of branching
  strings like `"←"` / `"→"`.

### Icon Color Rules

- **Strict `currentColor` Invariant:** Icon components must NEVER hardcode hex
  colors or inline `style={{ color }}` (including `JiraIcon`). Icons inherit
  `currentColor` from their parent container or semantic utility class so both
  Light (**Alabaster**) and Dark (**Obsidian Graphite**) maintain readable contrast.
- **Resting vs. Interactive Contrast:**
  - Inside standard buttons/tabs/inputs: inherit `--text`, `--muted` (resting),
    and `--text-strong` or `--accent` / `--workspace-color-deep` (hover/active).
  - Inside filled brand/action buttons (`.btn-primary`, `.active` pills): use
    `--accent-contrast`.
  - User-chosen accents (`--workspace-color`, `--meeting-accent` on calendar
    legend/pills): mix via `color-mix(in srgb, var(--accent-var) ...%, var(--surface))`
    with `--text-strong` or `--workspace-color-deep` ink rather than forcing raw
    `#ffffff` over unknown hues.
- **Semantic Icon Tone Classes:** Apply global utility classes from
  [`src/styles/base.css`](../../src/styles/base.css) (and `.tone-purple` in
  `followups.css`) or semantic container classes:
  - `.tone-accent` (`--accent`), `.tone-blue` (`--blue`),
    `.tone-info` (`--info-text`), `.tone-green` (`--success-text`),
    `.tone-amber` (`--high-text`), `.tone-red` / `.tone-danger` (`--danger-text`),
    `.tone-purple` (`--purple-text`), `.tone-muted` (`--muted`).
  - `.icon-jira` (`--jira-accent`) for standalone Jira brand slots (`AppHeader`
    Jira search button, `JiraSearchModal`, `CreateTaskJiraSection` picker title,
    `TaskOverviewTab` Jira heading) and `.modal-icon-badge.is-jira` / `.jira-panel-icon-wrap`
    (`--jira-soft` + `--jira-accent`); inside Jira chips/buttons (`TaskStatusPipeline`,
    `CalendarCell`, `ScheduleView`), let `JiraIcon` inherit container `color`.
  - Icon badges (`.modal-icon-badge`, `.stat-card-icon.*`, `.date-card-icon.*`,
    `.evidence-item-icon`, `.page-icon-badge`): pair Layer 2 `*-soft` backgrounds
    with matching semantic foreground tokens.

### Semantic Domain Icon Mapping (Avoid Ambiguous Reuse)

Reserve each specialized icon for one clear domain concept across the app:

- **Execution Stages (`ExecutionStatusIcon`):** `pending` → `CircleDotIcon`,
  `in_progress` → `PlayIcon`, `ready_for_deploy` → `RocketIcon` (keep
  `UploadIcon` strictly for file uploads), `blocked` → `BanIcon`,
  `completed` → `CheckCircleIcon`,
  `cancelled` → `XCircleIcon`.
- **Time & Recurrence vs. Deferred:** `RepeatIcon` → recurring calendar events
  only; `SkipForwardIcon` (with `.rtl-flip`) → postponed/rescheduled due dates;
  `RotateCcwIcon` → reopen/restore closed actions; `ClockIcon` → durations and
  timestamps; `PlusCircleIcon` → creation log events.
- **Navigation & Shell:** `LayoutGridIcon` → header More menu trigger;
  `SettingsIcon` → Settings (`settings`) and configuration screens; `SlidersIcon`
  → tuning/property/scoring parameters; `TagIcon` → labels (`labels`);
  `BriefcaseIcon` → Workspaces; `FolderIcon` → filesystem folders;
  `CalendarIcon` → calendar grid (`schedule`); `CalendarCheckIcon` → calendar
  connections/sync (`calendars`).
- **Ratings, Feedback & Context:** `StarIcon` → 1–5 quality scores;
  `MessageSquareIcon` → comments and text feedback; `SparklesIcon` → AI/narrative
  summaries or smart suggestions (never overdue warnings, which use
  `AlertCircleIcon` / `AlertIcon`); `MapPinIcon` → physical meeting locations vs.
  `LinkIcon` for URLs/associations; `CornerLeftUpIcon` (with `.rtl-flip`) →
  parent Jira issue hierarchy.

### Banned Emoji & Unicode UI Substitute Rule

- Never use emojis (`📥`, `⚡`, `⏳`, `✅`, `⏱`, `🚫`, `💡`, `🌱`, `🌐`, `⚠️`,
  `❌`) or Unicode symbols (`✓`, `✕`, `×`, `★`, `↖`, `↻`, `↩`) as structural
  icons, close buttons, KPI markers, or status indicators in components or i18n
  strings. Always import or add a clean `BaseIcon` component in
  [`src/components/shared/Icons.tsx`](../../src/components/shared/Icons.tsx).
- Adding a new icon when building a feature:
  1. Add a `<Name>Icon` wrapper around `BaseIcon` (`24×24`, `strokeWidth={1.8}`)
     in [`src/components/shared/Icons.tsx`](../../src/components/shared/Icons.tsx).
  2. Export and consume it from `src/components/shared/Icons` (or `src/components/shared`).
  3. Color it exclusively via `currentColor`, CSS parent rules, or `.tone-*` classes.

---

## Radius, Spacing, Elevation & Motion

### Standardized Border Radius Scale

Keep nested surfaces concentric so `inner-radius <= outer-radius`:

| Token | Value | Alias | Intended Surfaces |
| --- | --- | --- | --- |
| `--radius-none` | `0px` | — | Sharp divider seams and flush edges |
| `--radius-xs` | `0.25rem` (4px) | — | Micro tags, status dots, inline code, tooltips |
| `--radius-sm` | `0.375rem` (6px) | — | Filter chips, mini badges, compact triggers |
| `--radius-md` | `0.5rem` (8px) | — | Rows, tiles, small buttons |
| `--radius-ctl` | `0.625rem` (10px) | `--radius-control` | Buttons, text inputs, selects, icon buttons |
| `--radius-lg` | `0.75rem` (12px) | `--radius-inner` | Subcards, dropdown menus, segmented tracks, feed bubbles |
| `--radius-xl` | `1rem` (16px) | `--radius-card` | Top-level panels, bento cards, popovers |
| `--radius-2xl` | `1.25rem` (20px) | `--radius-overlay` | Modals, slide-over drawers, command palette |
| `--radius-full` | `9999px` | — | Circular avatars, count pills, radio buttons |

### Spacing, Typography, Shadows & Motion

- **Spacing Scale:** `--space-1` (`0.25rem`) through `--space-8` (`2rem`).
- **Typography:** `--font-sans` (`"Vazirmatn"`, `"Plus Jakarta Sans"`, Inter,
  system fallbacks) and `--font-mono`; apply `font-variant-numeric: tabular-nums`
  to counts, timers, durations, dates, and shortcuts.
- **Shadow Progression:** `--shadow-xs` (resting subtle controls), `--shadow-sm`
  (cards/active segmented tab), `--shadow-md` (hover/image previews), `--shadow`
  (floating dropdowns/menus), `--shadow-lg` (modals/drawers/popovers), and
  `--shadow-hover` (interactive row hover).
- **Motion Curves:** `--ease-out` (`cubic-bezier(0.16, 1, 0.3, 1)`),
  `--ease-standard` (`cubic-bezier(0.2, 0.8, 0.2, 1)`), and `--ease-spring`
  (`cubic-bezier(0.34, 1.56, 0.64, 1)`); durations `--transition-fast` (`150ms`),
  `--transition-base` (`220ms`), and `--transition-slow` (`320ms`).
- **Reduced Motion:** Keep transforms/animations opt-out compliant via the global
  `@media (prefers-reduced-motion: reduce)` rule in
  [`src/styles/base.css`](../../src/styles/base.css).

---

## Minimal UI principles

These rules apply to every screen. The Today board is the reference
implementation ([`src/styles/today-minimal.css`](../../src/styles/today-minimal.css));
migrate other screens to the same rules, then fold the shared parts into
`components.css`.

One region has a colour of its own: the hero at the top of Today
([`src/styles/today-hero.css`](../../src/styles/today-hero.css)). It is a light
tint of the workspace colour on the surface, in both themes, with Marigold for
the current time and the current meeting. `--hero-tint` in that file sets how
strong the colour is; keep it at 12% or less, so small text stays readable for
any workspace colour. Do not copy it to other screens: it stands out because
everything around it is quiet.

1. **One panel per region, nothing boxed inside it.** Each independent
   region of a screen (the task board, the agenda) is one panel: `--panel-bg`,
   1px `--panel-border`, `--panel-radius`, `--panel-shadow`, sitting on the
   bare page canvas with `--space-5` between panels. Inside a panel, structure
   comes from spacing, `--hairline` dividers and `--band-bg` group bands;
   never nest a bordered card inside a panel. Small filled tiles
   (`--surface-2`, no border) are fine for items in a side panel.
   Multi-region screens use a main column plus a side column
   (`.today-layout`): the side panel is sticky on wide screens and stacks
   above the main panel below 1080px.
2. **One emphasis per region.** Each region has at most one filled control
   (usually the primary action). Everything else is ghost: transparent at
   rest, `--chip-quiet-bg` on hover.
3. **At most one tinted chip per row.** Other metadata is plain text in
   `--muted` or `--ink-tertiary`, separated by a 3px dot or spacing. Color
   carries meaning (status, priority, brand), never decoration.
4. **Don't repeat information.** If the tab, header, or parent group already
   says it (stage name, count, date), don't show it again. Keep it for
   assistive tech with `.sr-only` if it's still useful there.
5. **Progressive disclosure.** Drag handles, overflow menus, external-link
   icons, and age labels appear on row `:hover` / `:focus-within` inside
   `@media (hover: hover)`. Touch devices (`hover: none`) always show them.
   Never hide something that signals a problem (an urgent dot stays visible).
6. **Page tabs are underlines, not boxes.** On a board page, in a sheet or in a settings row,
   switching between views of the same thing uses `.segmented-control`
   (`--segment-*` tokens: a quiet track with a raised active item). Page tabs
   have a hairline track and a 2px `--workspace-color` indicator under the active tab; counts are plain
   text and only the active count gets a quiet pill.
7. **Small, fixed type scale.** Use `--text-2xs` … `--text-xl` and
   `--weight-*` only; no more than three sizes inside a component. Page
   title `--text-xl`/bold, section title `--text-sm`/semibold, row title
   `--text-base`/semibold, meta `--text-xs`/regular. `--text-2xl` is for
   the date in the Today hero only.
8. **Shared control heights.** Controls in one row share `--control-h-sm`
   (28px ghost), `--control-h` (36px default), or `--control-h-lg` (44px tabs
   and touch targets).
9. **List rows are two lines, person first.** On Today a row has no priority
   marker. In the widget and other lists, a row is the priority marker
   in the start gutter, the avatar, then the title on line 1 (truncated, full
   text in `title`) and the meta on line 2 (Jira key, Jira status, label,
   age); the overflow menu sits at the end. Rows sit inside the panel with
   hairline dividers and a hover background, not in individual cards. Labels
   are quiet chips with a colour dot (`--label-color`), never a solid fill.
   Below 560px the meta wraps and the overflow button grows to 44px.
10. **One toolbar per list.** Tabs at the start, filter and the single
    primary action at the end of the same row, sharing one hairline.
11. **Disclosure headings lead with the chevron.** Chevron, dot, title,
    count, all together at the start; the chevron points in the reading
    direction when collapsed. An open group is a contained section, so its
    rows can't be confused with the ungrouped rows after it: a wash of the
    group colour (6% behind the rows, 10% behind the header), a 3px rail in
    the group colour on the start edge, rows indented one step
    (`--space-10`), and a hairline where the section ends.
12. **Don't restate defaults.** Hide the default state (e.g. a meeting that
    is merely "planned") and only show states that need attention.
13. **Use logical properties only.** Never use a four-value `padding` or
    `margin` shorthand for asymmetric spacing: it doesn't flip in RTL. Use
    `padding-inline` / `padding-block`.
14. **Calm motion.** No `translateY` lift on hover for list rows or cards;
   change background or outline only.

| Token | Purpose |
| --- | --- |
| `--hairline` | Faint outlines and dividers |
| `--ink-tertiary` | Third text level (counts, durations, unassigned); AA on `--surface` |
| `--row-bg` / `--row-hover-bg` | Resting / hovered list row surface |
| `--chip-quiet-bg` | The single soft chip on a row, ghost-control hover |
| `--text-2xs` … `--text-xl`, `--weight-*`, `--leading-*` | Type scale |
| `--control-h-sm` / `--control-h` / `--control-h-lg` | Control heights |
| `--panel-bg` / `--panel-border` / `--panel-shadow` / `--panel-radius` | A region panel (rule 1) |
| `--band-bg` | Group header band inside a panel |
| `--space-10`, `--space-12` | Large section spacing |

---

## Navigation and shell

Defined in [`src/app/navigation.tsx`](../../src/app/navigation.tsx) and rendered by
[`src/app/AppHeader.tsx`](../../src/app/AppHeader.tsx). Screen IDs are the
`ScreenId` union in `src/components/shared/CommandPalette.tsx`.

- **Top Bar:** One 56px translucent sticky row (`backdrop-filter: blur(16px) saturate(160%)`)
  with a `--hairline` bottom edge, laid out as three grid columns:
  brand and workspace crumb (`TeamBin / Workspace ▾`), the primary nav, then
  search, status icons and `More`. The side columns share space equally but
  never shrink below their content, so the nav is centred in the window
  whenever it fits.
  - Primary nav is a soft segmented control: `--chip-quiet-bg` track with a
    hairline ring, the active item a raised segment (white in light, a 9%
    white fill in dark) whose icon and count take the workspace colour.
    Follow-up counts are amber.
  - Search is a field (`--control-h` pill, icon, label, `⌘K` hint). It becomes
    an icon button when the bar is narrower than 880px of content.
  - Every other control is a ghost `--control-h` circle. Counts (unread,
    birthdays) and the sync dot are corner badges cut out of the bar with a
    2px `--bg` ring; `More` is tinted while a More screen is open.
  - My team (Settings → General) adds one ghost circle with a team-colour
    corner dot. Its popover lists the members (profile on click, away and
    "1:1 due" marks) and links to Team and 1:1s. Team, 1:1s, and both reports
    open on My team; a choice on a screen is local and doesn't change it.
    The assignee menu of a new task lists My team first and the rest on demand.
  - The bar is a size container (`container: topbar`), so its breakpoints
    follow its own width. At 820px and below (phones) the nav moves to a
    full-width second row.
  - **macOS:** the main window uses an overlay title bar
    (`titleBarStyle: "Overlay"`, `hiddenTitle`, `trafficLightPosition` in
    `tauri.conf.json`). The bar gets `.is-mac-overlay`, which leaves room for
    the traffic lights, and its empty space drags the window
    (`data-tauri-drag-region`, `core:window:allow-start-dragging`).
  - **Android:** the app calls `TeamBinAndroid.setTheme()` on every theme
    change (`src/lib/platform.ts` → `MainActivity.kt`), which paints the
    status and navigation bars in the app background and sets their icon
    contrast.
- **Primary destinations (`PRIMARY_NAV`, shortcuts `1`–`4`):**

  | Key | Screen ID | Component | Purpose |
  | --- | --- | --- | --- |
  | `1` | `today` | `TodayView` | Daily execution board, quick capture, meetings timeline |
  | `2` | `schedule` | `ScheduleView` | Week and month planning with meetings |
  | `3` | `followups` | `FollowUpsView` | Delegated work, checkpoints, blockers |
  | `4` | `reviews` | `TaskReviewView` | Quality reviews and sign-off queue |

- **`More` menu (`MORE_MENU_GROUPS`)**, using `--surface-elevated` and
  `--border-strong`:
  - *Workspace:* `meetings` (`MeetingsView`: 1:1s per person with cadence,
    history, and a brief; meeting notes with action items), `history`
    (`HistoryIssuesView`), `team` (`TeamImpactView`; a person's name opens
    the `person` screen, `PersonProfileView`, which is not listed in menus or
    search; its Availability tab holds working days and time off),
    `workspaces` (`WorkspaceManagementView`)
  - *Planning:* `reports` and `analytics` (`AnalyticsReportsView`),
    `integrations` (`IntegrationsView`, Jira), `calendars`
    (`CalendarConnectionsView`), `templates` (`TemplatesView`: recurring task
    templates and checklists; one-time templates created by quick capture are
    hidden)
  - *Preferences:* `notifications` (`NotificationsView`), `sync` (`SyncView`),
    `settings` (`SettingsView`; tabs include Holidays), `labels` (`TaskLabelsView`)
  - Theme, language, and keyboard-shortcut actions.
- **Header controls:** `WorkspaceSwitcher` (prominent, labeled, shows the
  workspace color), `SyncStatusPill`, notification bell, Jira issue quick
  search, command palette, and the shortcuts dialog
  ([`src/app/ShortcutsDialog.tsx`](../../src/app/ShortcutsDialog.tsx)). Search
  and More are icon buttons with tooltips.
- **Keyboard shortcuts:** `N` quick capture, `⌘K`/`Ctrl+K` command palette,
  `⌘,`/`Ctrl+,` settings, `1`–`4` primary screens, `?` shortcuts, `Esc` closes
  the top-most overlay.
- **Desktop quick widgets:** `main.tsx` renders `WidgetApp` for
  `?mode=popover` (tray popover), `?mode=hud` (quick-capture HUD), and
  `?mode=widget` (pinned mini widget). The popover and mini widget are one
  `--panel-bg` panel: a sticky header (workspace, date, one filled `+`, ghost
  open/close), an optional meeting glance tile (`--surface-2`), sticky
  underline tabs, then the task list. Tabs, label groups and rows are not
  restyled in `widget.css`: sections 4–8 of `today-minimal.css` are scoped to
  `:is(.daily-stage.task-board-stage, .widget-shell)`, so the tray always
  matches the Today board. The 390px window triggers the board's
  `max-width: 560px` rules, the same layout a phone gets.

---

## Modals, Pickers & Team Screen Standards

- **Modals & Slide-Over Drawers:** Use `.modal-card` / `.palette-card` /
  `.drawer-panel` with `--radius-overlay`, `--surface-elevated`, `--border-strong`,
  and `--shadow-lg`. Keep headers and primary action footers sticky while the
  inner body scrolls cleanly.
- **Sheets:** `.mt-editor.is-sheet` (the 1:1 and meeting note window) puts Close,
  the title and Save in the head, groups fields as rows in one `.mt-group`, and
  keeps rare actions in the footer. AI analysis there starts only from its button.
- **Main action:** `.btn-cta` is a pill with its icon in a disc, for the one main
  action in the header of a page. Buttons beside it are pills or circles of the
  same height. Other actions stay `.btn-primary` or `.sx-btn`.
- **Card notch:** `.today-board-card.has-notch` puts the actions of a board page
  (Today, Follow-ups, Review, Archive, Documents, Jira, Calendar) in a notch at
  the top end corner of its card, main action first. `--bar-gap` is the only gap
  in that header.
- **Sync:** `SyncButtons` has one button for each source. The last sync time is in
  the tooltip; only a sync that needs attention has a mark.
- **Month pager:** `MonthPager` is one pill with the month between its previous and
  next buttons.
- **Page title:** a short name, without the workspace or a text that explains the
  page. A line under it is only for what needs attention and is not on the page.
- **Nested corners:** outer radius = inner radius + gap (18px + 8px).
  `--panel-radius` holds the result; use it for the cards of a page.
- **Glass:** use `--glass`, `--glass-filter` and `--glass-edge` for floating chrome
  only: the top bar and every menu that opens from it, the library window. Lists, cards and sheets
  stay solid. The tokens turn solid under `prefers-reduced-transparency`. An element
  inside a parent with its own `backdrop-filter` cannot blur the page, so put the
  parent's glass on a pseudo-element, as `.topbar::before` does.
- **Popovers & Z-Index Layering:** Nested pickers inside modals (such as
  `.datepicker-popover` at `z-index: 200` and dropdown menus) must stay above
  modal headers/footers and handle nested `Escape` closure cleanly without
  dismissing the outer modal prematurely.
- **Create/edit modals** use the shared frame of `DocumentCreateModal` and
  `TeamModal`: title + subtitle, `field-stack` fields, actions in the `footer`
  slot (`calendar-modal-footer` with `btn-modal-cancel` + `btn-primary`;
  `calendar-btn-*` is only styled on the Jira page), and round
  `workspace-color-preset` swatches for colours. `PersonModal` follows it too.
- **Form Efficiency:** Favor progressive disclosure (optional sections collapsed
  until chosen), inline smart defaults, and scannable segmented controls over
  tall stacked forms.
- **People & Team Screen:** Dedicated team roster, stage tabs, and detail cards
  live in [`src/styles/team.css`](../../src/styles/team.css) alongside `followups`
  and `tasks` styling, sharing the workspace-tinted card accent rules.

---

## Product Boundaries

- TeamBin is a local-first Tauri 2 application for desktop and Android;
  every screen must work at narrow widths and with touch input.
- React components call explicit Tauri commands and never embed SQL, filesystem
  access, credential storage, or backend business rules.
- Never replace incomplete behavior with mock data or print raw credentials/tokens.
- Preserve `@media print` paper/ink overrides in `src/styles/analytics.css` and
  intentional dark code-block syntax styles (`.rich-code-card` in
  `src/styles/pickers.css`).

---

## Pre-Submit Checklist

- [ ] No undefined `var(--...)` references or missing `@keyframes`.
- [ ] All UI icons are imported from
      [`src/components/shared/Icons.tsx`](../../src/components/shared/Icons.tsx),
      inherit `currentColor` via CSS/tokens, and avoid emojis or raw Unicode
      glyphs (`✓`, `×`, `⚠️`, etc.).
- [ ] New styles consume semantic Layer 2 tokens instead of hardcoded theme hexes.
- [ ] Light and dark contrast verified (including `:hover`, `:focus-visible`, and
      contrasting inks like `--accent-contrast` and `--text-inverse`).
- [ ] English (`en`) and Persian (`fa`) copy exists and RTL uses logical CSS properties.
- [ ] Validation passes cleanly:
      `npm run typecheck`, `npm run test`, `npm run build` (plus
      `cargo test --manifest-path src-tauri/Cargo.toml` when Rust changes).
