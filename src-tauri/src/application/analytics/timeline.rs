//! Task lifecycle reconstructed from status history.
//!
//! `task_events` records every execution-status transition, but users may
//! correct a task's start and completion timestamps afterwards; those corrected
//! values on the task row are authoritative. A [`TaskTimeline`] merges both into
//! one ordered list of status changes, so every report reads the same start,
//! ready-for-deploy, completion and reopen facts.

use chrono::{DateTime, Utc};

pub const PENDING: &str = "pending";
pub const IN_PROGRESS: &str = "in_progress";
pub const READY_FOR_DEPLOY: &str = "ready_for_deploy";
pub const COMPLETED: &str = "completed";
pub const CANCELLED: &str = "cancelled";

/// Whether a status ends active work on a task.
pub fn is_closed_status(status: &str) -> bool {
    status == COMPLETED || status == CANCELLED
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

        // The row's completion time is authoritative for a completed task:
        // move the final completion there, or add it when history lacks one.
        let completed_at = if current_status == COMPLETED {
            row.completed_at
        } else {
            None
        };
        if let Some(done_at) = completed_at {
            if let Some(last) = changes.iter_mut().rev().find(|c| c.to == COMPLETED) {
                last.at = done_at;
            } else {
                let from = changes.last().map(|c| c.to.clone());
                changes.push(StatusChange {
                    from,
                    to: COMPLETED.to_owned(),
                    at: done_at,
                });
            }
        }

        // The row's start time is authoritative for the first move into work.
        if let Some(start_at) = row.start_at {
            if let Some(first) = changes
                .iter_mut()
                .find(|c| c.to == IN_PROGRESS || c.to == READY_FOR_DEPLOY)
            {
                first.at = start_at;
            } else if completed_at.is_none_or(|done_at| start_at <= done_at) {
                // A task closed without a start has both at the same time. The
                // start goes first, or the task would look open again.
                let position = changes
                    .iter()
                    .position(|c| c.at == start_at && is_closed_status(&c.to))
                    .unwrap_or(changes.len());
                changes.insert(
                    position,
                    StatusChange {
                        from: None,
                        to: IN_PROGRESS.to_owned(),
                        at: start_at,
                    },
                );
            }
        }
        changes.sort_by_key(|change| change.at);

        let initial_status = changes
            .first()
            .and_then(|c| c.from.clone())
            .unwrap_or_else(|| {
                if changes.is_empty() {
                    current_status.clone()
                } else {
                    PENDING.to_owned()
                }
            });

        let started_at = row.start_at.or_else(|| {
            changes
                .iter()
                .find(|c| c.to == IN_PROGRESS || c.to == READY_FOR_DEPLOY)
                .map(|c| c.at)
        });
        let ready_at = changes
            .iter()
            .find(|c| c.to == READY_FOR_DEPLOY)
            .map(|c| c.at);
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

    /// Consecutive status spans from creation until `until`, clipped to
    /// `[from, until)`. Empty spans are omitted.
    pub fn segments(&self, from: DateTime<Utc>, until: DateTime<Utc>) -> Vec<StatusSegment> {
        let mut segments = Vec::new();
        let mut status = self.initial_status.as_str();
        let mut start = self.created_at;
        for change in &self.changes {
            push_clipped(&mut segments, status, start, change.at, from, until);
            status = change.to.as_str();
            start = change.at.max(start);
        }
        push_clipped(&mut segments, status, start, until, from, until);
        segments
    }

    /// Calendar minutes spent in `status` within `[from, until)`.
    pub fn minutes_in_status(
        &self,
        status: &str,
        from: DateTime<Utc>,
        until: DateTime<Utc>,
    ) -> i64 {
        self.segments(from, until)
            .iter()
            .filter(|segment| segment.status == status)
            .map(|segment| (segment.end - segment.start).num_minutes())
            .sum()
    }
}

fn push_clipped(
    segments: &mut Vec<StatusSegment>,
    status: &str,
    start: DateTime<Utc>,
    end: DateTime<Utc>,
    from: DateTime<Utc>,
    until: DateTime<Utc>,
) {
    let start = start.max(from);
    let end = end.min(until);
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
        assert_eq!(
            timeline.minutes_in_status(
                READY_FOR_DEPLOY,
                at("2026-01-01T00:00:00Z"),
                at("2026-02-01T00:00:00Z")
            ),
            26 * 60
        );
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
