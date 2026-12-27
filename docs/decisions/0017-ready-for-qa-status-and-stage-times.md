# 0017. Ready for QA is a stored status, and stage times are never guessed

- Status: accepted
- Date: 2026-12-28
- Changes [0005](0005-task-board-stages-are-view-filters.md): the board now has a
  second stored handoff stage

## Context

Reports divide the life of a task into waiting, development, testing, and
release. TeamBin had no status between development and release, so Jira statuses
such as "Ready To Test" and "Testing" were mapped to `in_progress` and testing
counted as development.

Many stage times were also made up. A missing time was copied from another
stage or placed a few minutes after it, and the reports scored the result.

## Decision

- **`ready_for_qa` is an execution status** between `in_progress` and
  `ready_for_deploy`. The stored value `ready_for_deploy` stays, and people see
  it as "Ready for release".
- **Both handoff stages are optional.** `in_progress → completed` stays valid.
- **The four stages are the times between the status changes:** creation to in
  progress is waiting, in progress to ready for QA is development, ready for QA
  to ready for release is testing, and ready for release to completed is
  release.
- **A time nobody recorded stays empty.** No stage is filled in from another
  one. Reports call it "not measured".
- **Rework is kept.** Going back to an earlier status adds an event and never
  removes the first round. Every round counts in the stage it was in.
- **A stage's score is the share of completed tasks within a time limit** that
  the workspace sets. Stages nobody measured have no score. Waiting is shown for
  the team and is never part of a personal score.

## Consequences

- Migration 0034 rebuilds `task_instances` and `jira_status_mappings`, because
  SQLite cannot change a `CHECK`.
- Paired devices must run a version with this migration before they can sync.
- Times that older versions made up stay until someone runs the repair in the
  Jira settings. It shows every change first and makes a backup.
- Scores changed with this decision. Saved reports keep the old ones, so do not
  compare a new report with an older one.
- Existing Jira mappings do not change on their own. Until someone maps the test
  statuses to Ready for QA, testing still counts as development.
