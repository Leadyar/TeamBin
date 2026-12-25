## Summary

- Explain what this PR changes and why.
- Closes #

Not sure about something? Say so here and open it anyway. A maintainer will help.

## Architecture & Boundary Check

- [ ] No SQL, credentials, or direct filesystem logic added to `src/` (React).
- [ ] Schema changes include an ordered SQLx migration in `src-tauri/migrations/` and tests.
- [ ] Timestamps are persisted in UTC and converted at workspace timezone boundaries.
- [ ] Relevant docs in `docs/` and the `Unreleased` section of `CHANGELOG.md` are updated.

## Validation

Paste exact command outputs run locally:

- `npm run typecheck`
- `npm run test`
- `npm run build`
- `npm run i18n:check`
- `cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check`
- `cargo test --manifest-path src-tauri/Cargo.toml`

For a visible change, add before and after screenshots of the sample workspace
(light, dark, and right-to-left when the layout changed).

Not verified (for example Android, or another operating system):

