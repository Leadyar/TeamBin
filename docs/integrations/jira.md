# Jira Data Center integration

TeamBin connects to Jira Data Center (REST API v2) with a Personal Access
Token. Jira issues are imported as their own records and can be linked to
TeamBin tasks; the two are never merged. Ownership rules are recorded in
[ADR 0003](../decisions/0003-jira-data-ownership.md).

## Code

| Layer | Location |
| --- | --- |
| Adapter trait | `JiraClient` in `src-tauri/src/infrastructure/jira.rs`, implemented by `DataCenterJiraClient` |
| Use cases | `src-tauri/src/application/jira_sync.rs`, plus `jira_sync/description.rs` (Jira markup ↔ rich text), `jira_sync/history.rs` (status history → task events), and `jira_sync/status_mapping.rs` |
| Commands | `src-tauri/src/commands/jira.rs` (31 commands, see [reference](../architecture/commands.md)) |
| Frontend client | `src/lib/tauri/jira.ts` |
| UI | `src/components/jira/` (Jira Sync screen), `CreateTaskJiraSection`, `TaskCreateJiraModal`, header Jira search |

Application services depend on the trait, so tests use deterministic fixtures
and never call a live Jira server.

## Connection setup

1. Create a connection with a normalized base URL. The PAT is stored in the
   credential vault; SQLite keeps only a reference.
2. Test authentication with a low-cost endpoint (`jira_connection_test`).
3. Choose the project and board; discover projects, boards, board columns, and
   assignable users.
4. Map Jira users to local people explicitly (`jira_user_map`). Avatars can be
   downloaded locally.
5. Map every discovered Jira status to a TeamBin execution status
   (`pending`, `in_progress`, `ready_for_qa`, `ready_for_deploy`, `blocked`,
   `completed`, `cancelled`). Map test statuses to `ready_for_qa`, or testing counts as
   development.

Some installations restrict Jira Software (GreenHopper) board configuration
while exposing `/rest/api/2/status`. Board discovery then falls back to a
synthetic "All workflow statuses (fallback)" board with one column, so
mapping still works.

## Import and sync

- Search with caller-provided JQL and import selected issues. Imported fields:
  project, summary, description, status, priority, issue type, assignee,
  parent key, and issue links. Re-import is idempotent by
  `(connection_id, jira_issue_id)` and never deletes local records.
- `jira_sync` polls incrementally from the last successful cursor and records a
  `jira_sync_runs` row (times, cursor, counts, retryable errors, safe error
  summary).
- `sync_linked_jira_tasks` refreshes linked tasks:
  - The current Jira status resolves through the saved mapping — by status ID
    first, then normalized name. Unmapped statuses stay `pending` until mapped.
  - The status history comes from `GET /rest/api/2/issue/{key}?expand=changelog`.
    Data Center has no separate changelog resource.
  - Every move between two mapped statuses becomes a `task_events` row with the
    time Jira recorded. Its id is made from the issue, the history entry, and
    the task, so a repeated sync adds nothing.
  - A time recorded in TeamBin wins over Jira. A move that contradicts it, such
    as testing before the recorded start, is not imported.
  - The first move into active work sets `task_instances.start_at`, and the last
    move into `completed` sets `completed_at`. A start that was entered in
    TeamBin is kept.
  - When the history cannot be loaded, the task still follows the status, but no
    stage time is guessed. The issue is listed in `historyFailedKeys`, or in the
    run's error summary.
  - Once a task is `completed` in TeamBin, Jira never reopens it or replaces
    its dates. The user can still correct them for KPI accuracy.
  - A status change creates a `jira_status` notification.
  - If Jira returns 404 for a linked issue, the issue is treated as deleted and
    a notification is recorded; local tasks are kept.

## Repairing old stage times

Older versions made up missing stage times. `jira_sync/repair.rs` finds those
copies and replaces them, from the Jira settings in Integrations:

- `jira_time_repair_preview` reads the history of every linked issue and returns
  each task's stage times before and after. It writes nothing. The plan stays in
  memory (`AppState.time_repair`).
- `jira_time_repair_apply` makes a backup, then writes that plan in one
  transaction. It leaves out the tasks the user unticked and tasks that changed
  after the preview.

A time counts as made up only when it is

- on a linked task, the creation of the task or the issue;
- a handoff at the same time as the start or the completion, or a start at the
  same time as a handoff or the completion;
- exactly five minutes after another stage, the gap older forms used; or
- a completion equal to the issue's last update, resolution, or a move.

The real time comes from Jira. A start that survived as an event comes back
first, because sync used to replace it on the task. What Jira does not know
becomes empty, and every other time stays. Tasks whose status differs from Jira,
and issues Jira does not return, are listed and left alone.

## Creating issues from tasks

`jira_create_issue_from_task` is the only write to Jira. It creates an issue
from a task using the connection defaults (`default_issue_type`,
`default_labels`, `default_target_status`), retries once with reduced fields if
Jira rejects optional fields, links the new issue to the task, and, when a
matching transition exists, moves it to the default target status. After
creation, Jira remains authoritative for the issue's fields.

## Reliability

Requests use bounded exponential backoff. 401 and 403 are not retried; 429
honors `Retry-After`.

## Security

PATs stay in the credential vault and in process memory for the duration of a
request. They are never serialized into command responses, frontend state,
logs, analytics, or reports. Connection tests return only a safe status and a
failure category.

## Tests

`src-tauri/src/tests/jira.rs` covers idempotent fixture sync with secret
redaction, user and task links, per-connection status-mapping round trips,
offline issue creation from a task, and reporting a missing local credential
instead of silently skipping a sync. Focused unit tests live beside
`infrastructure/jira.rs`, `application/jira_sync.rs`, and
`application/jira_sync/description.rs`.
