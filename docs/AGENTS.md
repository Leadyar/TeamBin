# Documentation contribution rules

Follow the conventions in [docs/README.md](README.md#documentation-conventions).
In short:

- Write in English and describe the current behavior of the code.
- Put plans in [`product/roadmap.md`](product/roadmap.md), delivered work in
  [`CHANGELOG.md`](../CHANGELOG.md), and lasting design choices in
  [`decisions/`](decisions/README.md). Do not create per-feature plan files.
- Update the matching reference page in the same change when a module boundary,
  migration, Tauri command, persistence rule, or validation command changes.
- Use repository-relative paths and exact commands. Mark runtime or device
  behavior as unverified unless it was actually checked.
