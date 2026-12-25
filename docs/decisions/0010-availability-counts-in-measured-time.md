# 0010. Availability counts in measured time

- Status: Accepted
- Date: 2026-12-21

## Context

Workspaces record holidays, time off per person, and per-person working days
(part-time). Reports measured working time on the workspace's weekdays only,
so someone back from a week's leave showed a "stalled" blocker that aged while
they were away, and a task due on a holiday counted as late. The team lead
decided that reports must count only the days people actually work.

## Decision

- **One day rule.** `domain::work_calendar::WorkCalendar` decides whether a
  local date is a working day: one of the person's working weekdays (their
  own, else the workspace's), not a holiday, not their time off. The
  availability overview and `WorkingSchedule` in `analytics/metrics.rs` both
  use it, so "available N of M days" and the reports' minutes agree.
- **Task time counts days any assignee works.** A shared task keeps moving
  while one assignee is away. Unassigned tasks use the workspace days.
  Holidays count for everyone.
- **Blocker ages count the report person's days.** Stalled and waiting ages
  in a personal report skip that person's time off and holidays.
- **Due dates on days off move forward.** A commitment or current due date
  that falls on a workspace working day that no assignee works moves to the
  end of their next working day (the working-hours end). This applies to
  on-time, slip, overdue, and the overdue blocker. Weekend due dates do not
  move, so data without availability records keeps its numbers.
- **Calendar time when working hours are off.** Availability is ignored then,
  as weekends already were.

## Alternatives considered

| Option | Why not chosen |
| --- | --- |
| Show availability beside reports only | Left misleading blockers and late flags; the lead asked for it to count. |
| Count a shared task's day only when every assignee works | Pauses team work whenever one person is away. |
| Move a due date for leave anywhere in the task's life | Hard to explain and to check; planning around leave is the lead's job. |
| Move weekend due dates too | Would change every existing report without any new data. |

## Consequences

- Live reports over past periods change once availability is entered for
  them. Saved snapshots keep the numbers they were generated with.
- Thresholds stay in working days of the workspace schedule.
- Follow-up overdue checks are unchanged.
