# Testing and CI

## Required checks

Run the narrowest relevant checks while working, and the full set before a
pull request:

```sh
npm run typecheck
npm run test
npm run build
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo test --manifest-path src-tauri/Cargo.toml
```

Paste the results into the pull request. If a check cannot run in your
environment, say so. A successful build is not runtime verification: state
which flows you exercised in the running app or on a device.

## Frontend (Vitest)

- Component tests can use the helpers in `src/testing.ts` to render, click, and
  type.
- Pure helpers in `src/lib/*.ts` have a sibling `*.test.ts`
  (`taskBoard`, `taskTimeline`, `followups`, `workingHours`, `taskSync`, …).
  Keep them deterministic: inject dates and time zones.
- Components that carry logic have a sibling `*.test.tsx`
  (`CreateTaskModal`, `TodayTaskList`, `CalendarView`, `SyncQrCode`, …).
- `src/lib/tauri.test.ts` checks command names and argument shapes of the
  adapters.
- `src/locales/catalogs.test.ts` and `src/lib/i18n/guard.test.ts` keep the
  translation catalogs consistent and user-visible text out of source files
  (see [Localization](i18n.md#checks)).

## Rust

- **Workflow suites** live in `src-tauri/src/tests/<area>.rs` (`analytics`,
  `backup`, `jira`, `notifications`, `operations`, `schema`, `sync`,
  `workspace`). Shared setup is in `support.rs`.
- **Unit tests** sit beside the module they cover (`#[cfg(test)]`), for example
  calendar feed parsing, Jira description conversion, and crypto round trips.
- Database tests must use a temporary file or in-memory SQLite database.
  Never target a developer or shared database.
- Integrations (Jira, calendars, sync transports, credential store) are tested
  through their traits with deterministic offline fixtures.
- `support::temp_pool()` installs a fixed sync secret sealing key; production
  loads the key from the credential vault.
- Every migration must be covered by `src-tauri/src/tests/schema.rs` against a
  fresh database.

## Continuous integration

| Workflow | Trigger | Jobs |
| --- | --- | --- |
| `.github/workflows/docs.yml` | Push and pull request to `master` that change Markdown. | `npm run docs:check`: relative links and headings. |
| `.github/workflows/ci.yml` | Push and pull request to `master`, except changes only to docs, Markdown, `graphify-out/`, issue forms, or `LICENSE`. A newer push cancels the run in progress. | `frontend` (Ubuntu): `npm ci`, typecheck, Vitest, build, `npm run i18n:check`. `rust` (Ubuntu, macOS, Windows): `cargo test --locked` against a placeholder `dist/`, plus `cargo fmt --check` on Ubuntu. `android`: build a debug `aarch64` APK. Rust jobs restore compiled dependencies with `Swatinem/rust-cache`; only `master` saves the cache. |
| `.github/workflows/release.yml` | Tag `v*` | Typecheck and Vitest, then build draft desktop releases with `tauri-action` (universal macOS, Linux, Windows), with a per-OS Rust cache. |

## P2P tests

Offline `iroh` tests must create endpoints with
`sync_p2p::bind_offline_test_p2p_endpoint`, which binds to `127.0.0.1` only,
and connect using the `direct_addr` helper in `src-tauri/src/tests/sync.rs`.
Binding on all interfaces lets `iroh` migrate to VPN or VM-bridge addresses and
makes the tests hang intermittently.
