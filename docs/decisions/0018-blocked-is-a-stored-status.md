# 0018. Blocked is a stored status outside the order of the stages

- Status: accepted
- Date: 2026-12-28
- Changes [0005](0005-task-board-stages-are-view-filters.md): the board has a
  stored Blocked section

## Context

Jira issues in "Blocked" had no TeamBin status of their own. They were mapped to
`in_progress`, so blocked tasks sat between running work and the time they
waited counted as development.

## Decision

- **`blocked` is an execution status.** Like `cancelled` it has no place in the
  order of the stages: a task can become blocked from any stage and go on in any
  stage. Unblocking means choosing the next status.
- **The board shows blocked tasks in their own section**, also when they are
  planned for later.
- **Blocked time belongs to no stage.** It is not in the development, testing or
  release time, nor in the total working time, and only shows in the lead time.
- **A blocked task is a blocker in the reports** (`task_blocked`), not stalled
  work, and it does not count as work in progress.
- **Jira statuses are mapped by the user.** The mapping is never guessed from a
  name, and an existing mapping stays until the user changes it. A linked task
  follows its Jira issue at the next sync, like every other status.

## Consequences

- Migration 0035 rebuilds `task_instances` and `jira_status_mappings`, as 0034
  did. A device without it cannot store the status, so update every paired
  device before syncing.
- After "Blocked" is mapped, sync also imports past blocks from Jira. Development
  times get shorter where a task was blocked in between.
