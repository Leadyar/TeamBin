# TeamBin engineering guide

Rules for every contributor, human or coding agent. Scoped rules live in
[`src/AGENTS.md`](src/AGENTS.md) (frontend), [`src-tauri/AGENTS.md`](src-tauri/AGENTS.md)
(Rust), and [`docs/AGENTS.md`](docs/AGENTS.md) (documentation).

## Scope

TeamBin is a local-first Tauri 2 application for desktop and Android. React
owns presentation and interaction. Rust owns application services,
validation, persistence, integrations, attachments, sync, notifications, and
credential access. Read the [architecture overview](docs/architecture/overview.md)
before moving a boundary.

## Working rules

- Keep UI, application services, domain logic, and infrastructure in separate
  modules.
- Frontend code calls explicit Tauri commands through `src/lib` adapters and
  never contains SQL, filesystem access, credentials, or persistence rules.
- Every schema change is a new ordered SQLx migration with a fresh
  temporary-database test. Never edit an applied migration. New synced tables
  need sync triggers (see [data model](docs/architecture/data-model.md#migrations)).
- Store timestamps in UTC; convert to the workspace timezone only at the
  boundary.
- Use UUIDs for domain entities and preserve immutable history.
- Keep Jira and TeamBin data as separate aggregates
  ([ADR 0003](docs/decisions/0003-jira-data-ownership.md)).
- Never log or return credentials, tokens, pairing codes, shared secrets, or
  complete Jira or calendar responses.
- Put integrations behind a trait with deterministic offline tests.
- Desktop-only code is gated with `#[cfg(desktop)]` and has a mobile fallback.
- Analytics must stay explainable: every metric traces to its source records.
- All user-visible text lives in `src/locales/{en,fa}.json`; never hard-code text
  or branch on the language in code ([Localization](docs/development/i18n.md)).
- Prefer small, reviewable changes. Do not replace real behavior with mock
  data, and do not mix unrelated refactoring into a change.
- Never mark work complete without running the checks below.

## Validation

```sh
npm run typecheck
npm run test
npm run build
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo test --manifest-path src-tauri/Cargo.toml
```

Run the narrowest relevant checks while working and the full set before
submitting. Record any environment limitation. Database tests must use a
temporary database. Details: [Testing and CI](docs/development/testing.md).

## Documentation

Update the matching page in [`docs/`](docs/README.md) in the same change when
you move a boundary, add a migration or command, or change a validation
command. Record significant design choices as an
[ADR](docs/decisions/README.md). Do not add per-feature plan files.

## Source layout

- `src/` — React shell, feature components, adapters, i18n runtime, styles.
- `src/locales/` — translation catalogs (one JSON file per language).
- `src-tauri/src/` — commands, application services, domain, infrastructure.
- `src-tauri/migrations/` — ordered SQLite migrations.
- `src-tauri/gen/android/` — Android project and Kotlin notification bridge.
- `docs/` — product, architecture, integrations, design, development, ADRs.
