# Rust contribution rules

See the [architecture overview](../docs/architecture/overview.md) for the
module map and the [command reference](../docs/architecture/commands.md) for
existing commands.

- Keep `lib.rs` limited to bootstrap, background loops, and command
  registration.
- Put handlers in the owning module under `src/commands/` and register each in
  `src/lib.rs`. Handlers validate input, delegate to a service, and map the
  response — no SQL or filesystem workflows. Call `notify_changed` /
  `notify_sync` after mutations so sync wakes up.
- Put workflows in `application`, invariants and value objects in `domain`,
  and SQLx or external-system code in `infrastructure` behind a trait.
- Add schema changes as new ordered migrations in `migrations/`, never by
  editing an applied one. Wrap seed data in `sync_internal_flags.suppress_triggers`,
  add sync triggers and a `SYNCED_TABLES` entry for replicated tables, and
  cover the migration in `src/tests/schema.rs`.
- Gate desktop-only code with `#[cfg(desktop)]` and provide a mobile fallback;
  see [Android](../docs/development/android.md).
- Keep credentials, tokens, shared secrets, and complete remote responses out
  of logs and command responses.
- Text Rust shows to users (OS notifications) comes from the shared catalogs
  through `infrastructure::i18n`; store canonical English and localize at
  presentation.
- Keep workflow tests in `src/tests/` (temporary databases only) and focused
  unit tests beside their module.
- Run `cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check` and
  `cargo test --manifest-path src-tauri/Cargo.toml` before completing a change,
  and update the command reference when adding or renaming a command.
