# 0002. Consolidate development migrations into one baseline

- Status: Accepted
- Date: 2026-11-19

## Context

Early development produced a long chain of small migrations (workspace color,
task labels, follow-ups, Jira mappings, calendar metadata, the
`ready_for_deploy` status, and others) before any public release. The chain
was slow to reason about and full of table-rebuild steps.

## Decision

Fold all pre-release migrations into a single `0001_initial_schema.sql` that
produces the complete schema, and number later changes from `0002` onward.
`run_migrator_with_checksum_reconciliation` in `state.rs` reconciles the
`_sqlx_migrations` table for databases created before the consolidation, and
the app takes a pre-migration snapshot before running pending migrations.

## Consequences

- New contributors read one file to understand the base schema.
- Older references to migration numbers such as `0014_workspace_color` no
  longer exist; that schema is part of `0001`.
- From now on applied migrations are immutable; each change is a new numbered
  migration with a fresh-database test in `src-tauri/src/tests/schema.rs`.
- Since `0.1.0-beta.1`, released migrations are frozen by a digest in that test
  file, and a database from a newer version is refused. Before, the
  reconciliation removed its unknown migration records, and the newer app would
  have run those migrations again.

## Update for the first beta (2026-12-24)

The chain had grown to 31 migrations again, so it was combined once more, into
`0031_baseline.sql`. This replaces the file names and the reconciliation
described above.

- The baseline keeps the number 31. A database that reached 31 step by step has
  the same schema, opens without a migration, and only gets the new checksum.
  Restarting at 1 would have made it look newer than the app.
- Databases and backups below 31 are refused without a change. Commit history
  before `v0.1.0-beta.1` still has the steps that upgrade them.
- Two leftovers remain in databases from the steps: `calendar_events` has no
  `CHECK` on `is_recurring`, and the unused column default of
  `jira_connections.default_labels` is the old one.
- Migration numbers up to 30 in older decisions refer to the removed steps.
