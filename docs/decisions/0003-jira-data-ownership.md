# 0003. Jira issues and TeamBin tasks are separate aggregates

- Status: Accepted
- Date: 2026-11-12 (later amended for completed-task preservation and issue
  creation from tasks)

## Context

Teams track engineering work in Jira Data Center, while a lead's operational
tasks, reviews, and observations belong to TeamBin. Merging the two would
let a Jira refresh overwrite local history, and syncing both ways would need
conflict handling and write permissions on Jira.

## Decision

- Jira issues are imported into their own tables. A task references an issue
  only through `task_jira_links`.
- Jira is authoritative for Jira-owned fields; a refresh may replace them.
  TeamBin is authoritative for tasks, observations, reviews, and reports.
- Linked task status follows Jira through an explicit per-connection status
  mapping. Once a task is `completed` in TeamBin, Jira can no longer reopen
  it or change its dates.
- The only write to Jira is creating an issue from a task (with an optional
  initial transition). TeamBin does not edit Jira fields afterwards.
- No incoming webhooks; sync is polling with an incremental cursor.

## Alternatives considered

- **Bidirectional field sync:** requires conflict resolution and broad write
  access; out of scope without explicit approval.
- **Webhooks:** need a reachable server, which conflicts with
  [0001](0001-local-first-rust-owned-persistence.md).

## Consequences

- Re-import is idempotent and never deletes local records.
- KPI timestamps stay stable once work is complete.
- Unmapped Jira statuses default to `pending` until the user maps them.
