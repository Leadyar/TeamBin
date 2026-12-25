# 0007. Reports share one fact layer; settings and saved reports live in the database

- Status: Accepted
- Date: 2026-12-11

## Context

TeamBin has two reports: a personal report for finding blockers and
improvement areas, and a weekly report a team lead sends to the CTO. A review
found that they disagreed with each other and with the data:

- Each report computed "on time", durations, and review outcomes its own way.
  Completing a task overwrote its planned date, so on-time figures compared a
  task with itself. Resolving a flagged review inserted a fake approval.
- The personal report scored people with fixed defaults when data was missing
  (for example, a neutral comment score), so the numbers looked measured when
  they were not.
- The weekly report only listed completed work, applied its importance filter
  to the headline numbers, and stored English Markdown.
- Working hours, which turn time spans into working minutes, lived only in one
  device's local storage. Personal reports were saved as loose JSON files in
  the app data folder, outside backups and the database's integrity checks.

## Decision

- **One fact layer.** Both reports load data through
  `analytics/dataset.rs`, derive task lifecycles from status history
  (`timeline.rs`), and use one set of metric definitions (`metrics.rs`). The
  weekly report is built from the same per-task facts, blockers
  (`blockers.rs`), and scorecards (`scorecard.rs`) as the personal report.
- **Measured, not imputed.** Every score carries its sample size and a
  confidence level. A dimension without data is reported as unmeasured, and the
  overall score needs three measured dimensions.
- **Blockers are derived.** They are computed from records (stalled work,
  waiting deploys, overdue tasks, repeated postponements, open problems and
  review flags, overdue follow-ups) rather than stored as a task status, and
  each names its source record.
- **Versioned snapshots.** Finalized weekly and personal reports are immutable
  `report_snapshots` rows with a `report_kind`, a `schema_version` for the JSON
  layout, the generating `locale`, and an optional `team_id`. Readers branch on
  the version, so older snapshots keep rendering. Markdown is produced by the
  app from the structured JSON in the reader's language.
- **Settings in the database.** The working schedule and personal-report
  thresholds are one synced `analytics_settings` row per workspace. Its `id` is
  the workspace id, so rows written offline on two devices converge under
  last-write-wins. Local storage remains a read cache because many components
  read working hours synchronously.

## Alternatives considered

| Option | Why not chosen |
| --- | --- |
| Keep each report's own calculations and fix them separately | The reports would drift apart again; a CTO would see different numbers for the same team in the two reports. |
| Add a "blocked" task status | Needs everyone to set and clear it; derived blockers are always current and explain themselves. |
| Keep imputed default scores | Hides missing data and rewards people whose work is not recorded. |
| Sync report snapshots | Snapshots are large, immutable, and personal-performance data; keeping them local avoids spreading them to every paired device. They are included in backups. |
| Keep working hours per device | Two devices of the same lead produced different durations for the same report. |
| A generic key-value settings table | Typed columns let SQLite enforce defaults and checks, and sync applies whole rows. |

## Consequences

- A metric change is made once in `metrics.rs` and applies to both reports;
  `tests/analytics_dataset.rs` holds a shared seed with hand-checked values.
- Saved report files from earlier versions are imported on first use and moved
  to `reports/imported/`, never deleted.
- Snapshot layouts are append-only: a new layout gets a new `schema_version`,
  and the viewer for each older version stays.
- The first device to load a workspace after the upgrade stores its local
  working hours for the whole workspace; a later edit on any device replaces
  them everywhere.
