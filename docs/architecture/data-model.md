# Data model

SQLite (`teambin.sqlite3`) is the source of truth for TeamBin-owned data.
The schema is defined only by the ordered SQLx migrations in
`src-tauri/migrations/`; this page explains it.

## Modeling rules

- Domain aggregate roots use UUID text primary keys.
- Every workspace-owned table has `workspace_id` with a foreign key to
  `workspaces` (`ON DELETE CASCADE`).
- Timestamps are UTC RFC 3339 text. Recurrence and display use the
  workspace's IANA `timezone`.
- History is append-only. Triggers reject `UPDATE` on `task_events`,
  `postponement_events`, `kpi_snapshots`, and `report_snapshots`
  (immutability triggers). Reviews are editable.
- Status values are protected by `CHECK` constraints plus transition rules in
  Rust.
- A state change and its event are written in the same transaction.

## Tables by aggregate

| Aggregate | Tables |
| --- | --- |
| Workspace | `workspaces` (name, color, timezone), `teams`, `people` |
| Operations | `checklist_templates`, `task_templates`, `checklist_instances`, `task_instances`, `task_events`, `postponement_events`, `task_labels` |
| Quality | `observations`, `reviews`, `evidence`, `follow_up_actions`, `follow_up_updates` |
| Jira | `jira_connections`, `jira_connection_status_settings`, `jira_status_mappings`, `jira_projects`, `jira_users`, `jira_issues`, `jira_issue_links`, `jira_sync_runs`, `task_jira_links` |
| Calendars | `calendar_connections`, `calendar_events`, `calendar_sync_errors` (local-only) |
| Meetings | `meeting_notes`, `one_on_one_cadences` |
| Availability | `person_time_off`, `person_hour_leave`, `workspace_holidays`, `person_work_schedules`, `person_location_plans`, `person_work_locations` |
| Preferences | `workspace_preferences` |
| Reporting | `kpi_definitions`, `kpi_snapshots`, `report_snapshots` (local-only), `analytics_settings` |
| Documents (local-only) | `document_settings`, `document_categories`, `document_sources`, `document_items`, `document_origins`, `document_item_tags`, `document_links` (item or folder to a task, person, team, Jira issue, or meeting), `document_folders` (user folder tree, ADR 0012), `document_folder_proposals` (AI folder suggestions, ADR 0013), `document_ref_counters` (last `DOC-<n>` per workspace, ADR 0014), `document_fts` (FTS5), `document_agent_settings` |
| Backup | `backup_records` |
| Security (local-only) | `tls_trusted_certificates` |
| Notifications | `notifications`, `notification_group_preferences`, `notification_device_deliveries` (local-only) |
| Sync (local metadata) | `sync_device_state`, `sync_peers`, `sync_pending_pairings`, `sync_changelog`, `sync_row_versions`, `sync_internal_flags`, `sync_attachments_state` |

### Tasks

- `task_instances` optionally reference the template that generated them.
- `original_due_at` is copied at creation and never changes. `due_at` (the
  planned date) moves only through `task_postpone`, which appends a
  `postponement_events` row. `deadline_at` is a separate hard deadline.
- `execution_status`: `pending`, `in_progress`, `ready_for_qa`,
  `ready_for_deploy` (shown as "Ready for release"), `blocked`,
  `completed`, `cancelled`.
  The two `ready_` statuses are optional checkpoints; `in_progress → completed`
  is also valid ([ADR 0017](../decisions/0017-ready-for-qa-status-and-stage-times.md)).
  A task can become `blocked` from any stage and go on in any stage
  ([ADR 0018](../decisions/0018-blocked-is-a-stored-status.md)).
- `verification_status`: `unverified`, `approved`, `rejected`.
- Every task gets a `created` event; status changes and postponements append
  `task_events`. Rework adds new entries and keeps the earlier ones. Only a
  correction of a time replaces an entry.
- A stage time that nobody recorded stays empty. It is never filled in from
  another stage.
- Labels are stored in `task_labels` and referenced from
  `task_instances.labels_json`.

### Quality and evidence

- `observations` (`problem`, `recognition`, `note`) may reference a task or
  stand alone, and may reference a person.
- `reviews` hold 1–5 quality scores and can be edited. A flagged review
  (`issue_flag = 1` or outcome `needs_follow_up`) is a blocker until it has
  `resolved_at` or a later clean approval exists for the same task.
- `evidence` has `evidence_kind` `file`, `link`, or `text`, and must reference
  a task and/or observation. File content lives at
  `attachments/<workspace-id>/<sha256>`; SQLite stores the relative path, hash,
  MIME type, size, and original name.
- `follow_up_actions` are a separate aggregate (`owner_type` `self` or
  `person`; `status` `open`, `in_progress`, `completed`, `cancelled`) with an
  update log in `follow_up_updates`. Completing a follow-up never changes the
  source task.

### Meetings

- A `meeting_notes` row is a 1:1 (`kind = one_on_one`, `person_id` required
  when saved) or any other meeting (`kind = meeting`). `calendar_event_id`
  links it to a calendar event; event ids are stable across calendar
  refreshes, and the event's title and start are copied into the note so it
  survives the event leaving the calendar.
- `transcript` is written only by `application/transcription.rs`, which appends
  finished text every ten seconds while recording. The recording belongs to the
  app window (`components/meetings/meetingRecorder.ts`), not to the open note.
  A line is `[hh:mm:ss] text`, or `[hh:mm:ss me]` / `[hh:mm:ss others]` when the
  voices are separated ([ADR 0020](../decisions/0020-separate-voices-by-source.md));
  an empty line comes before each recording. Saving the note never changes
  it, and it is not part of what the AI analysis sends. It syncs with the note;
  the audio is never stored.
- Action items are `follow_up_actions` with `meeting_note_id` set. They are
  ordinary follow-ups: deleting the note keeps them and clears the link.
- A post-mortem's action can become a task: its follow-up is completed with
  `resulting_task_instance_id` set, and from then on the task's status decides
  whether the action is open (`ITEM_IS_OPEN` in `application/meetings.rs`).
  Deleting the unfinished task reopens the follow-up.
- `one_on_one_cadences` holds the wanted 1:1 interval per person. The next 1:1
  is due at the last 1:1 plus the cadence (now if none was held yet). Deleting
  the person removes the cadence; their notes stay with `person_id` cleared.
- The 1:1 brief is not stored: it is the personal report (blockers,
  improvement focus) for the period since the previous 1:1, plus open action
  items from earlier 1:1s.

### Availability

- Dates are `YYYY-MM-DD` keys in the workspace timezone; time-off ranges
  include both ends. Jalali dates are only an input and display format.
- A holiday's id is `<workspace id>:<date>`. Saving the same date again renames
  it, and two devices adding it offline converge on one row.
- A `person_work_schedules` row overrides the workspace working days
  (`analytics_settings.working_days`) for one person, e.g. part-time. No row
  means the workspace days apply.
- `availability_overview` counts, per person and period: scheduled days,
  holidays, time off (a holiday inside time off counts as a holiday), and the
  days left.
- Reports use the same day rule (`domain::work_calendar`, loaded into
  `AnalyticsDataset.availability` and applied by `WorkingSchedule`):
  - Task durations and off-day flags count a day when any assignee works it
    (the workspace days when unassigned). Holidays count for everyone.
  - Blocker ages in a person's report count that person's working days.
  - A commitment or due date on a workspace working day that no assignee
    works moves to the end (working-hours end) of their next working day, for
    on-time, slip, overdue, and the overdue blocker.
  - Task details in both reports carry `effectiveCommitmentAt` /
    `effectiveDueAt` only when a day off moved the date; the raw dates are
    kept for display.
  - With working hours disabled, all of this is calendar time.
  - Saved report snapshots keep the numbers they were generated with.
- `person_hour_leave` holds leave for some hours of one day. It is a log with a
  total and never takes a day away ([ADR 0021](../decisions/0021-hourly-leave-and-work-location-are-records.md)).
- `person_location_plans` holds the weekdays usually worked remotely; no row
  means the location is not recorded. `person_work_locations` holds dates that
  differ; the entry changed last wins. Only available days are counted.
- Deleting a person deletes all of these.

### Jira

Jira rows are keyed by connection plus Jira identifiers so refreshes are
idempotent. `task_jira_links` is the only bridge between a TeamBin task and a
Jira issue; the records are never merged. `jira_status_mappings` maps each
Jira status ID/name to a TeamBin execution status. See
[Jira integration](../integrations/jira.md).

### Reporting

KPI and report snapshot JSON contains the metric value, numerator,
denominator, period, and source description. `input_watermark` records the
latest source timestamp used, so a finalized report is reproducible.

Report metrics share one set of definitions in
`src-tauri/src/application/analytics/metrics.rs`:

- A task's **commitment** is its `deadline_at`, else its `original_due_at`;
  postponing does not move it. A completed task is **on time** when
  `completed_at` is at or before the commitment.
- A task is **overdue** when it is open and past `deadline_at`, else `due_at`.
- A task's lifecycle (start, handoffs, completion, cancellation, reopens, time
  in each status) comes from `execution_status_changed` events, with the task
  row's corrected `start_at` and `completed_at` taking precedence: nothing
  happens before the start or after the completion (`analytics/timeline.rs`).
- **Stage times** (`StageMinutes` in `analytics/metrics.rs`) are the working
  minutes between those status changes, and every report uses the same ones:
  waiting is `pending`, development is `in_progress`, testing is `ready_for_qa`,
  and release is `ready_for_deploy`. Time in `blocked` belongs to no stage.
  - Each stage sums all its rounds, so work that testing sends back counts as
    development again. The time a task was closed counts nowhere.
  - Development, testing, and release always add up to the time from start to
    completion. With waiting, they add up to the lead time.
  - A stage that was skipped, is still going on, or whose beginning nobody
    recorded (the first event leaves it) is not measured. It is never zero, and medians and means leave it
    out.
- A flagged review (`issue_flag` or `needs_follow_up`) stays open until its
  `resolved_at`, or a later clean approval of the same task.
- Timestamps are always compared as parsed instants, never as text.

The personal report (`analytics/personal.rs`) covers every task assigned to
the person and active in the period: open at its start, created in it, or
completed or cancelled in it. Open counts and blockers are measured at the
report's `asOf` instant, the period end or now if that is earlier.

- **Blockers** (`analytics/blockers.rs`) are derived, never stored: work in
  progress, in testing, or ready for release longer than their thresholds,
  overdue open tasks, open tasks postponed repeatedly, unresolved problems
  about the person, open review flags, and overdue follow-ups assigned to the
  person. Each names its source record.
- **Scorecard** (`analytics/scorecard.rs`): five dimensions (delivery,
  predictability, quality, flow, collaboration), each the mean of measured
  ratios returned with their sample sizes. Unmeasured inputs are left out
  rather than assumed; confidence follows the sample size; the overall score
  needs three measured dimensions. Flow is the share of tasks in progress that
  are not stalled, and for development, testing, and release the share of
  completed tasks within the stage's time limit. Waiting has a limit too, but it
  only shows in the weekly report: it depends on how work is planned.
- **Improvement rules** compare those ratios with `PersonalReportThresholds`.
  Rate and median rules need `minSample` items; count rules fire on any
  occurrence. Strengths are reported alongside.

`report_snapshots` holds finalized reports. `report_kind` is `weekly` or
`personal`, `schema_version` gives the layout of `snapshot_json`,
`locale` is the UI language at generation, and `team_id` the team the report
covers (null means the whole workspace). Snapshots are immutable and stay
local; they are not synced. A personal snapshot's JSON is
`{ granularity, targetNames, reportData }`, where `reportData` is the personal
analysis (version 2 has the scorecard, blockers, and improvements; version 1
is a report saved before them).

`analytics_settings` holds one synced row per workspace (`id` equals
`workspace_id`): the working schedule (`working_hours_enabled`,
`working_start_hour`, `working_end_hour`, `working_days` as a JSON array,
Sunday = 0) and `personal_thresholds_json` (null means the defaults). Reports
use the values a request sends, else these, else the built-in defaults. The
app copies the schedule into a local cache when a workspace loads, because the
pickers, calendar, and auto-sync window read it synchronously.

The weekly report (`analytics/weekly.rs`, `schema_version` 3) is built from
the same task facts, blockers, and scorecards as the personal report, for the
team's people (or the whole workspace):

- **Summary**: delivered count and points, on-time ratio, carried over,
  cancelled, open work by status, overdue, postponements, blockers, reviews and
  first-pass approval, open review flags, follow-ups, problems, recognitions,
  and cycle-time median and 85th percentile.
- **Flow** (`analytics/flow.rs`, added in version 3): inputs (tasks created,
  follow-ups opened, problems raised) and outputs (tasks delivered and
  cancelled, follow-ups closed, problems resolved, reviews written) for the
  period and for each date range in it, plus open tasks at the start and at
  the end of each range. Ranges begin at local midnight in the workspace
  timezone: days up to two weeks, calendar weeks (Saturday first for Persian
  reports, Sunday otherwise) up to 26 weeks, then four-week blocks. Ranges
  that end after the report was measured are marked incomplete.
- **Teams and labels** (`analytics/breakdown.rs`, version 3): one row per
  team of the people in scope (people, created, delivered, on time, in
  flight, overdue, blockers) and one per label. A task counts for every team
  with one of its assignees as a member; unassigned work, people without a
  team, and blockers nobody in scope owns form a "No team" row. Labels use a
  task's first label only, so their totals add up to the summary. Person and
  workload rows carry `teamId` and `teamName`, and task lists are grouped by
  first label in the view and the Markdown export.
- **Sections**: delivered (grouped by label and Jira epic), current work
  (by status and by person), slipped and at-risk work, open work due in the
  next seven days, reviews written in the period, follow-ups, risks, problems,
  recognitions, a per-person team table, and saved KPI values.
- **Risks** are the people's blockers, merged when several people share one,
  plus blockers on loaded records no one in scope owns
  (`detect_unowned_blockers`): unassigned tasks, problems naming no one, and
  overdue follow-ups of the lead (`ownerKind: self`) or of people outside the
  team. A team report loads only work tied to its people, so unassigned tasks
  appear in the workspace-wide report.
- The importance and visibility filters shape the lists only; the summary,
  team table, and risks count all work, and `excludedCount` says how much the
  lists hide. Markdown is rendered in the app from this JSON in the reader's
  language. Version 2 snapshots open without the flow; version 1 snapshots
  (the earlier brief) open in the legacy viewer.

### Sync metadata

Triggers on every synced domain table append to `sync_changelog`; triggers are
skipped while `sync_internal_flags.suppress_triggers = 1` (used when applying
remote batches and seeding defaults). `sync_row_versions` holds last-write-wins
metadata and tombstones. Secret columns (`p2p_secret_key_hex`, `relay_token`,
`shared_secret_hex`) hold sealed ciphertext, not plaintext. See [Sync](sync.md).

## Migrations

| Migration | Purpose |
| --- | --- |
| `0031_baseline` | The complete schema of the first beta, its starter rows, and the sync triggers. |
| `0032_calendar_event_cancelled_at` | `calendar_events.cancelled_at` (sync skipped the meeting because the calendar cancelled it) and `is_imported` (it came from a file). |
| `0033_meeting_note_transcript` | `meeting_notes.transcript`: what was said, from the on-device speech recognition. |

The 31 development migrations were combined into the baseline, which keeps the
number of the last one
([ADR 0002](../decisions/0002-consolidated-baseline-migration.md)). The next
migration is `0040`. From now on:

1. Never edit an applied migration; add the next numbered file.
2. Wrap data seeding in `suppress_triggers` so it does not pollute
   `sync_changelog`.
3. Add sync triggers for any new table that should replicate, and register it
   in the synced-table list in `src-tauri/src/infrastructure/sync.rs`.
4. Cover the migration with a fresh temporary-database test in
   `src-tauri/src/tests/schema.rs`.

The app takes a pre-migration snapshot under `backups/pre-migration-<stamp>/`
before running pending migrations. It refuses a database from
before the baseline and one that a newer version has migrated (see [Releasing](../development/releasing.md#compatibility-between-versions)).

## Data ownership

| Owner | Data |
| --- | --- |
| Jira (refreshable, may be replaced) | Issue keys, summaries, descriptions, statuses, priorities, hierarchy, links, changelog cursors. |
| TeamBin (local) | Tasks, execution/verification status once completed, observations, reviews, evidence, follow-ups, KPIs, reports. |
| Calendar provider (refreshable) | Imported calendar events. |
| Device-local (never synced) | `notification_device_deliveries`, sync peer secrets and cursors, credential vault, the document library tables (`document_*`). |
