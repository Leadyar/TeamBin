# 0005. Task board stages are view filters, not persisted statuses

- Status: Accepted; the stored stages are extended by
  [0017](0017-ready-for-qa-status-and-stage-times.md) and
  [0018](0018-blocked-is-a-stored-status.md)
- Date: 2026-11-13

## Context

The Today redesign was based on a hand-drawn task board with stages such as
Backlog, In Progress, Code Review, Ready to QA, and Ready to Release, and a
compact, fixed card layout. Persisting those stages would require a domain
migration and would blur TeamBin's execution and verification statuses.

## Decision

- The Today stage rail (`TodayStageRail`) is a tablist of **derived** stages
  computed by the pure helper `src/lib/taskBoard.ts` (`TaskBoardStage`:
  `open`, `in_progress`, `ready_for_deploy`, `planned` for a future planned
  date, `completed`, `cancelled`, and `archived`).
- Selecting a stage only filters the view; it never mutates a task.
- Workflow labels from the sketch remain visual references. The one persisted
  workflow addition is the optional `ready_for_deploy` execution status, added
  later as an explicit domain change.
- Task cards use one fixed slot order: reorder/complete control, priority and
  title, planned date (opens postpone), hard deadline if urgent, execution
  state, assignee stack (+N overflow), and an overflow action that opens the
  task drawer. Notes, Jira, recurrence, evidence, and history stay in the
  drawer.
- Planned date (`due_at`) and hard deadline (`deadline_at`) are never merged
  into one field.

## Consequences

- No schema change was needed for the redesign.
- Board behavior is unit-tested in `src/lib/taskBoard.test.ts`.
- Pointer reordering (`usePointerListReorder`) is complemented by a keyboard
  reordering path in `TaskRow`.
