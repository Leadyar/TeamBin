# Architecture overview

TeamBin is a local-first [Tauri 2](https://tauri.app) application for
desktop (macOS, Windows, Linux) and Android. React owns presentation and
interaction; Rust owns application services, validation, persistence,
integrations, attachments, sync, notifications, and credential access.

```text
┌──────────────────────── WebView (React 19 + TypeScript) ───────────────────────┐
│ src/app (shell)  →  src/components/<feature>  →  src/lib (adapters, pure logic) │
└──────────────────────────────────────┬─────────────────────────────────────────┘
                                       │ invoke("<command>")  /  events
┌──────────────────────────────────────┴─────────── Rust (src-tauri/src) ────────┐
│ commands/  →  application/  →  domain/                                          │
│                     │                                                           │
│                     └──────→  infrastructure/ (SQLx, files, credentials,        │
│                                Jira, calendars, LAN + iroh sync, OS notifs)     │
└────────────────────────────────────────────────────────────────────────────────┘
        SQLite (teambin.sqlite3) · attachments/ · backups/ · reports/ · vault
```

Key decisions behind this shape are recorded in
[ADR 0001](../decisions/0001-local-first-rust-owned-persistence.md).

## Repository layout

```text
src/                         React frontend
  main.tsx                   entry point; ?mode=popover|hud|widget renders WidgetApp
  app/                       shell: App, AppHeader, navigation, onboarding,
                             ShortcutsDialog, useWorkspaceData
  components/
    shared/                  design-system primitives (Modal, Icons, DatePicker,
                             TimePicker, TimezoneSelect, AssigneePicker,
                             PersonAvatar, AvatarCropper, DeadlineChip,
                             RichDescription, MediaPreview, LinkPickerForm,
                             LabelPicker, ImportanceSelect, PrioritySelect,
                             Badges, CommandPalette, WorkspaceColorField)
    today/                   daily execution board, stage rail, meetings timeline
    tasks/                   task row, detail drawer and tabs, create/dates/
                             evidence/delete modals, review view, labels
    calendar/                week/month calendar, mobile view, calendar connections
    followups/               follow-up kanban, blockers, follow-up modals
    history/                 past tasks, issues, evidence, timeline
    team/                    teams and people
    analytics/               KPIs, weekly summaries, operational flow, personal KPI
    jira/                    Jira connections, issues, users, sync runs, mappings
    workspace/               workspace management and switcher
    notifications/           notification center, bell menu, group controls
    sync/                    pairing (QR), peers, status pill, sync settings
    settings/                appearance, working hours, migration, backups
    widget/                  desktop quick widgets
    documents/               document library: list, review, settings, detail
  lib/
    tauri.ts                 core command client and shared DTOs
    tauri/                   calendars, jira, notifications, sync command clients
    i18n/                    i18next runtime, useI18n(), formatting helpers, generated types
    *.ts                     pure, tested helpers (taskBoard, taskTimeline,
                             followups, workingHours, jalali, deadline, …)
  locales/                   en.json and fa.json: every user-visible string
  styles.css                 imports the layered stylesheets in src/styles/
  styles/                    tokens, base, shell, components, modals, pickers,
                             mobile, and one stylesheet per feature
  assets/                    fonts and artwork

src-tauri/
  src/
    lib.rs                   bootstrap, background loops, command registration
    state.rs                 AppState, data directories, migrations, pool swap
    error.rs                 AppError and safe command error mapping
    tray.rs                  desktop tray (desktop builds only)
    commands/                thin Tauri handlers grouped by workflow
    application/             use cases and transaction orchestration
      analytics/             KPIs, personal report, team breakdown, report
                             snapshots; dataset (scoped load), timeline (task
                             lifecycle), metrics (shared definitions)
      jira_sync/             description conversion, status mapping
      workspace/             sample workspace seeding
      documents/             document library: scan, categorize, AI export/import
    domain/                  value objects, invariants, timezone, sync, notification types
    infrastructure/          sync (changelog), sync_transport (LAN + relay),
                             sync_p2p (iroh), jira, calendars, credentials,
                             crypto, notifications (desktop + Android bridge),
                             i18n (reads src/locales for OS notification text)
    tests/                   crate-level workflow suites; support.rs fixtures
  migrations/                ordered SQLx migrations (see data-model.md)
  capabilities/              Tauri capability files
  gen/android/               generated Android project + hand-written Kotlin bridge
```

## Dependency direction

```text
React app shell          → feature components + src/lib
React feature components → src/lib adapters and pure helpers
Tauri commands           → application services
application services     → domain + infrastructure
infrastructure           → SQLx, filesystem, HTTP, OS APIs
```

- Frontend code must not contain SQL, filesystem access, credentials, or
  persistence rules. It calls commands through the adapter that owns them.
- `src/lib` is dependency-light and never imports React components.
- A Rust command translates an explicit DTO and delegates to an application
  service. It contains no SQL or filesystem workflow.
- Domain modules stay independent of Tauri and UI concerns.
- External systems (Jira, calendars, sync transports, credential stores) sit
  behind traits so tests can use deterministic offline fakes.

## Module sizing and extraction

Keep a module focused on one boundary. Extract when a module mixes shell
composition with feature behavior, contains several independent workflows, or
becomes hard to test in isolation. Prefer named modules and explicit exports.

A growing frontend feature follows this shape:

```text
src/components/<feature>/
  <Feature>View.tsx
  <Feature>Modal.tsx
  use<Feature>.ts
  <Feature>View.test.tsx
  index.ts
src/styles/<feature>.css          imported by src/styles.css
src/locales/{en,fa}.json          a <feature> section in each catalog
src/lib/tauri/<feature>.ts        if the feature owns a command family
```

A new Rust workflow uses the existing layers:

```text
src-tauri/src/commands/<feature>.rs        handlers, registered in lib.rs
src-tauri/src/application/<feature>.rs     use cases
src-tauri/src/domain/<feature>.rs          types and invariants
src-tauri/src/infrastructure/<feature>.rs  external systems
src-tauri/src/tests/<feature>.rs           workflow tests
```

## Runtime

On startup `lib.rs`:

1. Installs the `ring` rustls crypto provider (required by `iroh` on Android).
2. Builds `AppState` (`state.rs`): resolves the app-local data directory,
   creates `attachments/`, `backups/`, and `reports/`, takes a pre-migration
   safety snapshot when migrations are pending, runs SQLx migrations, opens
   the encrypted credential vault, installs the sync secret sealing key, and
   seals any legacy plaintext sync secrets.
3. Sets up the tray (desktop only) and Android notification channels.
4. Spawns the **notification loop** (2 s tick; meeting reminders reconciled
   every 5 minutes and after each sync) — see [Notifications](notifications.md).
5. Starts the **sync loop** (15 s tick, or 250 ms after a local mutation). It
   runs the LAN server, the UDP beacon, and the iroh P2P endpoint only while a
   device is paired or being paired — see [Sync](sync.md).
6. Registers all commands — see the [command reference](commands.md).

The frontend listens for `teambin://data-changed`, `sync://*`, and
`teambin://notifications-updated` events to refresh (see the
[event list](commands.md#events-emitted-to-the-frontend)).

## Storage

All paths are relative to the Tauri app-local data directory.

| Path | Contents |
| --- | --- |
| `teambin.sqlite3` | Source of truth for TeamBin-owned data. |
| `attachments/<workspace-id>/<sha256>` | Evidence files, content-addressed; written via temp file + atomic rename. |
| `backups/` | Verified backups and `pre-migration-<stamp>/` safety snapshots. |
| `reports/` | Saved personal reports from earlier versions. They are imported into `report_snapshots` the first time saved reports are listed, then moved to `reports/imported/`. |
| Document library (folder the user picks) | Organized copies of documents: `<category folder>/<subfolder>/<file>`, Markdown for links, notes and decisions, and `.teambin/` for the AI manifest and response. Never inside a source folder. See [ADR 0008](../decisions/0008-document-collector-local-library.md). |
| `.secrets.vault` / `.secrets.key` | Encrypted credential vault (see [Security](security.md)). |

Timestamps are stored as UTC RFC 3339 text. Recurrence, grouping, and display
use the workspace IANA timezone. Schema details are in
[Data model](data-model.md).

## Reliability

- State changes and their immutable events are written in one transaction.
- Errors use one `AppError` enum (`Database`, `Migration`, `Path`,
  `InvalidInput`, `InvalidTransition`, `Integration`, `Credential`,
  `Unavailable`, and `Localized` for user-facing errors with a catalog key) and
  are mapped to safe messages without secrets
  (see [Localization](../development/i18n.md#backend-errors)).
- Jira requests use bounded exponential backoff; 401/403 are not retried and
  `Retry-After` is honored.
- Backup restore validates hashes and SQLite integrity first, takes a safety
  snapshot, and swaps the connection pool atomically.

## Cross-platform rules

- Use Tauri path APIs, never hard-coded paths.
- Gate desktop-only code (`tray`, widget windows, `print_webview`,
  folder opening) with `#[cfg(desktop)]`; mobile builds return
  `AppError::Unavailable` or no-op. See [Android](../development/android.md).
- Shortcut labels are platform-specific (`⌘` on macOS, `Ctrl` elsewhere).
- File names and remote text are UTF-8; attachment paths never use
  user-supplied names.
