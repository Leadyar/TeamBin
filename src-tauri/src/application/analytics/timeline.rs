//! Task lifecycle reconstructed from status history.
//!
//! `task_events` records every execution-status transition, but users may
//! correct a task's start and completion timestamps afterwards; those corrected
//! values on the task row are authoritative. A [`TaskTimeline`] merges both into
//! one ordered list of status changes, so every report reads the same start,
//! handoff, completion and reopen facts, and the same time in each stage.

use chrono::{DateTime, Utc};

pub const PENDING: &str = "pending";
pub const IN_PROGRESS: &str = "in_progress";
pub const READY_FOR_QA: &str = "ready_for_qa";
pub const READY_FOR_DEPLOY: &str = "ready_for_deploy";
/// Cannot go on, from any stage. Not active work: the time belongs to no stage.
pub const BLOCKED: &str = "blocked";
pub const COMPLETED: &str = "completed";
pub const CANCELLED: &str = "cancelled";

/// Whether a status ends active work on a task.
pub fn is_closed_status(status: &str) -> bool {
    status == COMPLETED || status == CANCELLED
}

/// Whether work on a task has started and is not finished.
pub fn is_active_status(status: &str) -> bool {
    matches!(status, IN_PROGRESS | READY_FOR_QA | READY_FOR_DEPLOY)
}

/// One recorded execution-status transition.
#[derive(Debug, Clone, PartialEq)]
pub struct StatusChange {
    pub from: Option<String>,
    pub to: String,
    pub at: DateTime<Utc>,
}

/// A span of time a task spent in one status.
#[derive(Debug, Clone, PartialEq)]
pub struct StatusSegment {
    pub status: String,
    pub start: DateTime<Utc>,
    pub end: DateTime<Utc>,
}

/// Facts the task row holds authoritatively.
#[derive(Debug, Clone)]
pub struct TaskRowFacts<'a> {
    pub created_at: DateTime<Utc>,
    pub current_status: &'a str,
    pub start_at: Option<DateTime<Utc>>,
    pub completed_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone)]
pub struct TaskTimeline {
    pub created_at: DateTime<Utc>,
    pub current_status: String,
    /// When work started: the row's `start_at`, else the first move into active work.
    pub started_at: Option<DateTime<Utc>>,
    /// First move to `ready_for_qa`.
    pub qa_at: Option<DateTime<Utc>>,
    /// First move to `ready_for_deploy`.
    pub ready_at: Option<DateTime<Utc>>,
    /// Completion time; set only while the task is completed.
    pub completed_at: Option<DateTime<Utc>>,
    /// Last move to `cancelled`; set only while the task is cancelled.
    pub cancelled_at: Option<DateTime<Utc>>,
    /// Times the task left `completed` again.
    pub reopen_count: u32,
    initial_status: String,
    changes: Vec<StatusChange>,
}

impl TaskTimeline {
    pub fn build(row: TaskRowFacts<'_>, mut changes: Vec<StatusChange>) -> Self {
        changes.sort_by_key(|change| change.at);
        let current_status = row.current_status.to_owned();

        // The row's completion time is authoritative for a completed task: the
        // final completion happens then, and nothing happens after it.
        let completed_at = row.completed_at.filter(|_| current_status == COMPLETED);
        if let Some(done_at) = completed_at {
            let recorded = changes
                .iter()
                .rposition(|change| change.to == COMPLETED)
                .map(|index| changes.remove(index));
            changes.retain(|change| change.at <= done_at);
            // Completed again without a reopen: the date was corrected.
            while changes.last().is_some_and(|change| change.to == COMPLETED) {
                changes.pop();
            }
            let from = recorded
                .and_then(|change| change.from)
                .or_else(|| changes.last().map(|change| change.to.clone()));
            changes.push(StatusChange {
                from,
                to: COMPLETED.to_owned(),
                at: done_at,
            });
        }

        // The row's start time is authoritative for the first move into work,
        // and no work happened before it.
        let start_at = row
            .start_at
            .filter(|start| completed_at.is_none_or(|done_at| *start <= done_at));
        if let Some(start_at) = start_at {
            let first = changes
                .iter()
                .position(|change| is_active_status(&change.to));
            match first {
                Some(index) if changes[index].to == IN_PROGRESS => changes[index].at = start_at,
                // The start is the time of a later stage, so when the work
                // itself began is not known.
                Some(index) if changes[index].at == start_at => {}
                _ => {
                    // Before a change at the same time: a task that was closed
                    // as it started would otherwise look open again.
                    let index = changes.partition_point(|change| change.at < start_at);
                    changes.insert(
                        index,
                        StatusChange {
                            from: None,
                            to: IN_PROGRESS.to_owned(),
                            at: start_at,
                        },
                    );
                }
            }
            changes.retain(|change| !is_active_status(&change.to) || change.at >= start_at);
            changes.sort_by_key(|change| change.at);
        }

        // Nothing was under way before a known start, whatever the first change
        // says it came from.
        let initial_status = changes
            .first()
            .and_then(|c| c.from.clone())
            .filter(|_| start_at.is_none())
            .unwrap_or_else(|| {
                if changes.is_empty() {
                    current_status.clone()
                } else {
                    PENDING.to_owned()
                }
            });

        let first = |reached: &dyn Fn(&str) -> bool| {
            changes
                .iter()
                .find(|change| reached(&change.to))
                .map(|change| change.at)
        };
        let started_at = start_at.or_else(|| first(&is_active_status));
        let qa_at = first(&|status| status == READY_FOR_QA);
        let ready_at = first(&|status| status == READY_FOR_DEPLOY);
        let cancelled_at = if current_status == CANCELLED {
            changes
                .iter()
                .rev()
                .find(|c| c.to == CANCELLED)
                .map(|c| c.at)
        } else {
            None
        };
        let mut reopen_count = 0;
        let mut previous = initial_status.as_str();
        for change in &changes {
            if previous == COMPLETED && change.to != COMPLETED {
                reopen_count += 1;
            }
            previous = change.to.as_str();
        }

        Self {
            created_at: row.created_at,
            current_status,
            started_at,
            qa_at,
            ready_at,
            completed_at,
            cancelled_at,
            reopen_count,
            initial_status,
            changes,
        }
    }

    pub fn changes(&self) -> &[StatusChange] {
        &self.changes
    }

    /// The status at instant `at`, or `None` before the task existed.
    pub fn status_at(&self, at: DateTime<Utc>) -> Option<&str> {
        if at < self.created_at {
            return None;
        }
        Some(
            self.changes
                .iter()
                .take_while(|change| change.at <= at)
                .last()
                .map_or(self.initial_status.as_str(), |change| change.to.as_str()),
        )
    }

    /// Whether the task was open (existing, not completed or cancelled) at `at`.
    pub fn is_open_at(&self, at: DateTime<Utc>) -> bool {
        self.status_at(at)
            .is_some_and(|status| !is_closed_status(status))
    }

    /// The status at `at` and when the task entered it. Repeated moves into
    /// the same status do not restart the clock.
    pub fn status_since(&self, at: DateTime<Utc>) -> Option<(&str, DateTime<Utc>)> {
        if at < self.created_at {
            return None;
        }
        let mut status = self.initial_status.as_str();
        let mut since = self.created_at;
        for change in self.changes.iter().take_while(|change| change.at <= at) {
            if change.to != status {
                status = change.to.as_str();
                since = change.at;
            }
        }
        Some((status, since))
    }

    /// Whether the first stage of the work was recorded. A task that is first
    /// seen in a later stage started at an unknown time.
    pub fn start_is_known(&self) -> bool {
        !is_active_status(&self.initial_status)
            && self
                .changes
                .iter()
                .find(|change| is_active_status(&change.to))
                .is_some_and(|change| change.to == IN_PROGRESS)
    }

    /// Whether the task was in `status` before its first recorded change, so
    /// nobody knows when that stage began.
    pub fn began_unrecorded(&self, status: &str) -> bool {
        is_active_status(status) && self.initial_status == status
    }

    /// Consecutive status spans until `until`, oldest first. Empty spans are
    /// omitted. Work that started before the task was added to TeamBin counts
    /// from its start.
    pub fn segments(&self, until: DateTime<Utc>) -> Vec<StatusSegment> {
        let mut segments = Vec::new();
        let mut status = self.initial_status.as_str();
        let mut start = self.created_at;
        for change in &self.changes {
            // Repeated moves into the same status do not split its span.
            if change.to == status {
                continue;
            }
            push_segment(&mut segments, status, start, change.at.min(until));
            status = change.to.as_str();
            start = change.at;
        }
        push_segment(&mut segments, status, start, until);
        segments
    }
}

fn push_segment(
    segments: &mut Vec<StatusSegment>,
    status: &str,
    start: DateTime<Utc>,
    end: DateTime<Utc>,
) {
    if end > start {
        segments.push(StatusSegment {
            status: status.to_owned(),
            start,
            end,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(raw: &str) -> DateTime<Utc> {
        crate::domain::parse_due_at(raw).unwrap()
    }

    fn change(from: &str, to: &str, raw: &str) -> StatusChange {
        StatusChange {
            from: Some(from.to_owned()),
            to: to.to_owned(),
            at: at(raw),
        }
    }

    #[test]
    fn a_task_completed_without_a_start_is_closed_and_not_reopened() {
        let done = at("2026-01-02T10:00:00Z");
        let timeline = TaskTimeline::build(
            TaskRowFacts {
                created_at: at("2026-01-01T08:00:00Z"),
                current_status: COMPLETED,
                start_at: Some(done),
                completed_at: Some(done),
            },
            vec![change(PENDING, COMPLETED, "2026-01-02T10:00:00Z")],
        );
        assert_eq!(timeline.status_at(done), Some(COMPLETED));
        assert!(!timeline.is_open_at(at("2026-01-05T10:00:00Z")));
        assert_eq!(timeline.reopen_count, 0);
    }

    #[test]
    fn row_timestamps_override_history_for_start_and_completion() {
        let timeline = TaskTimeline::build(
            TaskRowFacts {
                created_at: at("2026-01-01T08:00:00Z"),
                current_status: COMPLETED,
                start_at: Some(at("2026-01-01T09:00:00Z")),
                completed_at: Some(at("2026-01-03T12:00:00Z")),
            },
            vec![
                change(PENDING, IN_PROGRESS, "2026-01-01T10:00:00Z"),
                change(IN_PROGRESS, READY_FOR_DEPLOY, "2026-01-02T10:00:00Z"),
                change(READY_FOR_DEPLOY, COMPLETED, "2026-01-05T10:00:00Z"),
            ],
        );
        assert_eq!(timeline.started_at, Some(at("2026-01-01T09:00:00Z")));
        assert_eq!(timeline.ready_at, Some(at("2026-01-02T10:00:00Z")));
        assert_eq!(timeline.completed_at, Some(at("2026-01-03T12:00:00Z")));
        assert_eq!(
            timeline.status_at(at("2026-01-01T08:30:00Z")),
            Some(PENDING)
        );
        assert_eq!(
            timeline.status_at(at("2026-01-01T09:30:00Z")),
            Some(IN_PROGRESS)
        );
        assert_eq!(
            timeline.status_at(at("2026-01-03T12:00:00Z")),
            Some(COMPLETED)
        );
        assert_eq!(timeline.status_at(at("2025-12-31T00:00:00Z")), None);
        assert_eq!(
            timeline.status_since(at("2026-01-01T12:00:00Z")),
            Some((IN_PROGRESS, at("2026-01-01T09:00:00Z")))
        );
        assert_eq!(
            timeline.status_since(at("2026-01-02T12:00:00Z")),
            Some((READY_FOR_DEPLOY, at("2026-01-02T10:00:00Z")))
        );
        let spans: Vec<(String, i64)> = timeline
            .segments(at("2026-01-03T12:00:00Z"))
            .into_iter()
            .map(|span| (span.status, (span.end - span.start).num_hours()))
            .collect();
        assert_eq!(
            spans,
            [
                (PENDING.to_owned(), 1),
                (IN_PROGRESS.to_owned(), 25),
                (READY_FOR_DEPLOY.to_owned(), 26)
            ]
        );
    }

    #[test]
    fn a_start_never_moves_a_later_stage() {
        // Only the release handoff was recorded; the start is on the row.
        let timeline = TaskTimeline::build(
            TaskRowFacts {
                created_at: at("2026-01-01T08:00:00Z"),
                current_status: COMPLETED,
                start_at: Some(at("2026-01-01T09:00:00Z")),
                completed_at: Some(at("2026-01-03T09:00:00Z")),
            },
            vec![
                change(PENDING, READY_FOR_DEPLOY, "2026-01-02T09:00:00Z"),
                change(READY_FOR_DEPLOY, COMPLETED, "2026-01-03T09:00:00Z"),
            ],
        );
        assert_eq!(timeline.started_at, Some(at("2026-01-01T09:00:00Z")));
        assert_eq!(timeline.ready_at, Some(at("2026-01-02T09:00:00Z")));
        assert!(timeline.start_is_known());
    }

    #[test]
    fn a_start_copied_from_a_later_stage_is_not_a_start() {
        let timeline = TaskTimeline::build(
            TaskRowFacts {
                created_at: at("2026-01-01T08:00:00Z"),
                current_status: READY_FOR_DEPLOY,
                start_at: Some(at("2026-01-02T09:00:00Z")),
                completed_at: None,
            },
            vec![change(PENDING, READY_FOR_DEPLOY, "2026-01-02T09:00:00Z")],
        );
        assert!(!timeline.start_is_known());
        assert_eq!(timeline.ready_at, Some(at("2026-01-02T09:00:00Z")));
    }

    #[test]
    fn a_stage_that_was_never_entered_began_at_an_unknown_time() {
        let facts = |start_at| TaskRowFacts {
            created_at: at("2026-01-01T08:00:00Z"),
            current_status: COMPLETED,
            start_at,
            completed_at: Some(at("2026-01-03T09:00:00Z")),
        };
        let only_completed = || vec![change(READY_FOR_DEPLOY, COMPLETED, "2026-01-03T09:00:00Z")];
        let timeline = TaskTimeline::build(facts(None), only_completed());
        assert!(timeline.began_unrecorded(READY_FOR_DEPLOY));
        assert!(!timeline.start_is_known());

        // With a start, the task was waiting until then.
        let started = Some(at("2026-01-02T09:00:00Z"));
        let timeline = TaskTimeline::build(facts(started), only_completed());
        assert!(!timeline.began_unrecorded(READY_FOR_DEPLOY));
        let first = &timeline.segments(at("2026-01-04T09:00:00Z"))[0];
        assert_eq!(first.status, PENDING);
        assert_eq!(first.end, at("2026-01-02T09:00:00Z"));
    }

    #[test]
    fn completing_a_task_again_corrects_its_completion() {
        let timeline = TaskTimeline::build(
            TaskRowFacts {
                created_at: at("2026-01-01T08:00:00Z"),
                current_status: COMPLETED,
                start_at: Some(at("2026-01-01T09:00:00Z")),
                completed_at: Some(at("2026-01-03T09:00:00Z")),
            },
            vec![
                change(PENDING, IN_PROGRESS, "2026-01-01T09:00:00Z"),
                change(IN_PROGRESS, COMPLETED, "2026-01-02T09:00:00Z"),
                change(COMPLETED, COMPLETED, "2026-01-03T09:00:00Z"),
            ],
        );
        let work = &timeline.segments(at("2026-01-04T09:00:00Z"))[1];
        assert_eq!(work.status, IN_PROGRESS);
        assert_eq!(work.end, at("2026-01-03T09:00:00Z"));
    }

    #[test]
    fn nothing_happens_to_a_task_after_its_completion() {
        // The completion was corrected to before the recorded handoff.
        let timeline = TaskTimeline::build(
            TaskRowFacts {
                created_at: at("2026-01-01T08:00:00Z"),
                current_status: COMPLETED,
                start_at: Some(at("2026-01-01T09:00:00Z")),
                completed_at: Some(at("2026-01-02T09:00:00Z")),
            },
            vec![
                change(PENDING, IN_PROGRESS, "2026-01-01T09:00:00Z"),
                change(IN_PROGRESS, READY_FOR_DEPLOY, "2026-01-04T09:00:00Z"),
                change(READY_FOR_DEPLOY, COMPLETED, "2026-01-05T09:00:00Z"),
            ],
        );
        assert_eq!(timeline.ready_at, None);
        assert_eq!(timeline.reopen_count, 0);
        assert!(!timeline.is_open_at(at("2026-01-06T09:00:00Z")));
    }

    #[test]
    fn reopened_task_counts_reopens_and_is_open_after_reopen() {
        let timeline = TaskTimeline::build(
            TaskRowFacts {
                created_at: at("2026-01-01T08:00:00Z"),
                current_status: IN_PROGRESS,
                start_at: None,
                completed_at: None,
            },
            vec![
                change(PENDING, IN_PROGRESS, "2026-01-01T09:00:00Z"),
                change(IN_PROGRESS, COMPLETED, "2026-01-02T09:00:00Z"),
                change(COMPLETED, IN_PROGRESS, "2026-01-03T09:00:00Z"),
            ],
        );
        assert_eq!(timeline.reopen_count, 1);
        assert_eq!(timeline.completed_at, None);
        assert_eq!(timeline.started_at, Some(at("2026-01-01T09:00:00Z")));
        assert!(!timeline.is_open_at(at("2026-01-02T12:00:00Z")));
        assert!(timeline.is_open_at(at("2026-01-03T12:00:00Z")));
    }

    #[test]
    fn task_without_history_uses_row_facts() {
        let timeline = TaskTimeline::build(
            TaskRowFacts {
                created_at: at("2026-01-01T08:00:00Z"),
                current_status: COMPLETED,
                start_at: Some(at("2026-01-01T09:00:00Z")),
                completed_at: Some(at("2026-01-01T17:00:00Z")),
            },
            Vec::new(),
        );
        assert_eq!(
            timeline.status_at(at("2026-01-01T08:30:00Z")),
            Some(PENDING)
        );
        assert_eq!(
            timeline.status_at(at("2026-01-01T10:00:00Z")),
            Some(IN_PROGRESS)
        );
        assert_eq!(
            timeline.status_at(at("2026-01-01T18:00:00Z")),
            Some(COMPLETED)
        );
        let open_pending = TaskTimeline::build(
            TaskRowFacts {
                created_at: at("2026-01-01T08:00:00Z"),
                current_status: PENDING,
                start_at: None,
                completed_at: None,
            },
            Vec::new(),
        );
        assert_eq!(
            open_pending.status_at(at("2026-03-01T00:00:00Z")),
            Some(PENDING)
        );
        assert_eq!(open_pending.started_at, None);
    }

    #[test]
    fn cancelled_task_records_cancellation_time() {
        let timeline = TaskTimeline::build(
            TaskRowFacts {
                created_at: at("2026-01-01T08:00:00Z"),
                current_status: CANCELLED,
                start_at: None,
                completed_at: None,
            },
            vec![change(PENDING, CANCELLED, "2026-01-04T08:00:00Z")],
        );
        assert_eq!(timeline.cancelled_at, Some(at("2026-01-04T08:00:00Z")));
        assert!(timeline.is_open_at(at("2026-01-03T08:00:00Z")));
        assert!(!timeline.is_open_at(at("2026-01-05T08:00:00Z")));
    }
}
