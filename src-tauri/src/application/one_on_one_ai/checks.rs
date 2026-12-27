//! Checks on a team member's stored task dates: values that cannot be right,
//! or that disagree with the task's own change history.
//!
//! These run locally before anything is sent to Claude, and the model gets
//! them as facts to explain. Each one names how the date can mislead the
//! scorecard (for example a completion stored before the start leaves no work
//! time, and a completion stamped long after the task was marked done makes an
//! on-time task look late). They only describe: nothing here changes a task.

use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// A task's stored dates and the status changes recorded for it.
#[derive(Debug, Clone, Default)]
pub struct TaskDates {
    pub task_ref: String,
    pub status: String,
    pub created_at: Option<DateTime<Utc>>,
    pub start_at: Option<DateTime<Utc>>,
    pub qa_at: Option<DateTime<Utc>>,
    pub ready_at: Option<DateTime<Utc>>,
    pub completed_at: Option<DateTime<Utc>>,
    /// `(to_status, occurred_at)` for each recorded status change, oldest first.
    pub status_events: Vec<(String, DateTime<Utc>)>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DateFinding {
    pub task_ref: String,
    /// completed_before_start | ready_before_start | completed_before_ready |
    /// start_before_created | completed_before_created | in_future |
    /// instant_completion | very_long_span | missing_completion_time |
    /// completion_time_mismatch | start_time_mismatch | bulk_closed
    pub kind: String,
    /// A short English description with the dates involved.
    pub detail: String,
}

/// Clocks on different devices drift; smaller gaps than this are ignored.
const TOLERANCE_MINUTES: i64 = 5;
/// A start and completion closer than this look like a back-filled task.
const INSTANT_MINUTES: i64 = 2;
/// Work spans longer than this are more likely a wrong date than real work.
const LONG_SPAN_DAYS: i64 = 120;
/// A stored date this far from the recorded status change looks edited.
const MISMATCH_HOURS: i64 = 24;
/// This many tasks completed in the same minute look like a bulk close.
const BULK_CLOSE_COUNT: usize = 3;

fn fmt(at: DateTime<Utc>) -> String {
    at.format("%Y-%m-%d %H:%M UTC").to_string()
}

fn finding(task_ref: &str, kind: &str, detail: String) -> DateFinding {
    DateFinding {
        task_ref: task_ref.to_owned(),
        kind: kind.to_owned(),
        detail,
    }
}

/// `later` comes before `earlier` by more than the tolerance.
fn before(later: DateTime<Utc>, earlier: DateTime<Utc>) -> bool {
    later < earlier - Duration::minutes(TOLERANCE_MINUTES)
}

pub fn check_task_dates(tasks: &[TaskDates], now: DateTime<Utc>) -> Vec<DateFinding> {
    let mut out = Vec::new();
    for task in tasks {
        let r = task.task_ref.as_str();
        if let (Some(start), Some(done)) = (task.start_at, task.completed_at) {
            if before(done, start) {
                out.push(finding(
                    r,
                    "completed_before_start",
                    format!("completed {} is before the start {}", fmt(done), fmt(start)),
                ));
            } else if task.status == "completed"
                && done - start < Duration::minutes(INSTANT_MINUTES)
            {
                out.push(finding(
                    r,
                    "instant_completion",
                    format!(
                        "started {} and completed {}, less than {INSTANT_MINUTES} minutes apart",
                        fmt(start),
                        fmt(done)
                    ),
                ));
            } else if done - start > Duration::days(LONG_SPAN_DAYS) {
                out.push(finding(
                    r,
                    "very_long_span",
                    format!(
                        "started {} and completed {}, more than {LONG_SPAN_DAYS} days apart",
                        fmt(start),
                        fmt(done)
                    ),
                ));
            }
        }
        if let (Some(start), Some(ready)) = (task.start_at, task.ready_at) {
            if before(ready, start) {
                out.push(finding(
                    r,
                    "ready_before_start",
                    format!(
                        "ready for release {} is before the start {}",
                        fmt(ready),
                        fmt(start)
                    ),
                ));
            }
        }
        if let (Some(ready), Some(done)) = (task.ready_at, task.completed_at) {
            if before(done, ready) {
                out.push(finding(
                    r,
                    "completed_before_ready",
                    format!(
                        "completed {} is before ready for release {}",
                        fmt(done),
                        fmt(ready)
                    ),
                ));
            }
        }
        if let Some(created) = task.created_at {
            if let Some(start) = task.start_at.filter(|start| before(*start, created)) {
                out.push(finding(
                    r,
                    "start_before_created",
                    format!(
                        "started {} is before the task was created {}",
                        fmt(start),
                        fmt(created)
                    ),
                ));
            }
            if let Some(done) = task.completed_at.filter(|done| before(*done, created)) {
                out.push(finding(
                    r,
                    "completed_before_created",
                    format!(
                        "completed {} is before the task was created {}",
                        fmt(done),
                        fmt(created)
                    ),
                ));
            }
        }
        for (label, at) in [
            ("start", task.start_at),
            ("ready for QA", task.qa_at),
            ("ready for release", task.ready_at),
            ("completion", task.completed_at),
        ] {
            if let Some(at) = at.filter(|at| *at > now + Duration::minutes(TOLERANCE_MINUTES)) {
                out.push(finding(
                    r,
                    "in_future",
                    format!("the {label} date {} is in the future", fmt(at)),
                ));
            }
        }
        if task.status == "completed" && task.completed_at.is_none() {
            out.push(finding(
                r,
                "missing_completion_time",
                "the task is completed but has no completion date".into(),
            ));
        }
        let last_event = |status: &str| {
            task.status_events
                .iter()
                .rev()
                .find(|(to, _)| to == status)
                .map(|(_, at)| *at)
        };
        if let (Some(done), Some(marked)) = (task.completed_at, last_event("completed")) {
            if (done - marked).num_hours().abs() > MISMATCH_HOURS {
                out.push(finding(
                    r,
                    "completion_time_mismatch",
                    format!(
                        "the stored completion {} differs from when it was marked completed {}",
                        fmt(done),
                        fmt(marked)
                    ),
                ));
            }
        }
        if let (Some(start), Some(marked)) = (
            task.start_at,
            task.status_events
                .iter()
                .find(|(to, _)| to == "in_progress")
                .map(|(_, at)| *at),
        ) {
            if (start - marked).num_hours().abs() > MISMATCH_HOURS {
                out.push(finding(r, "start_time_mismatch", format!(
                    "the stored start {} differs from when it was first moved to in progress {}", fmt(start), fmt(marked)
                )));
            }
        }
    }

    let mut by_minute: HashMap<i64, Vec<&str>> = HashMap::new();
    for task in tasks {
        if let Some(done) = task.completed_at {
            by_minute
                .entry(done.timestamp() / 60)
                .or_default()
                .push(&task.task_ref);
        }
    }
    let mut bulk: Vec<(i64, Vec<&str>)> = by_minute
        .into_iter()
        .filter(|(_, refs)| refs.len() >= BULK_CLOSE_COUNT)
        .collect();
    bulk.sort();
    for (minute, refs) in bulk {
        let at = DateTime::from_timestamp(minute * 60, 0).unwrap_or(now);
        for r in &refs {
            out.push(finding(
                r,
                "bulk_closed",
                format!(
                    "{} tasks have the same completion minute {}",
                    refs.len(),
                    fmt(at)
                ),
            ));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(s: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(s).unwrap().with_timezone(&Utc)
    }

    fn task(r: &str) -> TaskDates {
        TaskDates {
            task_ref: r.into(),
            status: "completed".into(),
            created_at: Some(at("2026-12-01T08:00:00Z")),
            start_at: Some(at("2026-12-02T08:00:00Z")),
            qa_at: None,
            ready_at: Some(at("2026-12-03T08:00:00Z")),
            completed_at: Some(at("2026-12-04T08:00:00Z")),
            status_events: vec![
                ("in_progress".into(), at("2026-12-02T08:00:00Z")),
                ("completed".into(), at("2026-12-04T08:00:00Z")),
            ],
        }
    }

    fn kinds(findings: &[DateFinding]) -> Vec<&str> {
        findings.iter().map(|f| f.kind.as_str()).collect()
    }

    const NOW: &str = "2026-12-22T00:00:00Z";

    #[test]
    fn consistent_dates_raise_nothing() {
        assert!(check_task_dates(&[task("T1")], at(NOW)).is_empty());
    }

    #[test]
    fn order_problems_are_found() {
        let mut t = task("T1");
        t.completed_at = Some(at("2026-12-01T09:00:00Z"));
        t.status_events.clear();
        let found = check_task_dates(&[t], at(NOW));
        assert_eq!(
            kinds(&found),
            vec!["completed_before_start", "completed_before_ready"]
        );

        let mut t = task("T2");
        t.start_at = Some(at("2026-11-20T08:00:00Z"));
        t.status_events.clear();
        assert_eq!(
            kinds(&check_task_dates(&[t], at(NOW))),
            vec!["start_before_created"]
        );
    }

    #[test]
    fn small_clock_drift_is_tolerated() {
        let mut t = task("T1");
        t.start_at = Some(at("2026-12-01T07:57:00Z"));
        t.status_events.clear();
        assert!(check_task_dates(&[t], at(NOW)).is_empty());
    }

    #[test]
    fn instant_long_future_and_missing_are_found() {
        let mut t = task("T1");
        t.ready_at = None;
        t.completed_at = Some(at("2026-12-02T08:01:00Z"));
        t.status_events.clear();
        assert_eq!(
            kinds(&check_task_dates(&[t], at(NOW))),
            vec!["instant_completion"]
        );

        let mut t = task("T2");
        t.ready_at = None;
        t.completed_at = Some(at("2027-06-01T08:00:00Z"));
        t.status_events.clear();
        assert_eq!(
            kinds(&check_task_dates(&[t], at(NOW))),
            vec!["very_long_span", "in_future"]
        );

        let mut t = task("T3");
        t.completed_at = None;
        t.status_events.clear();
        assert_eq!(
            kinds(&check_task_dates(&[t], at(NOW))),
            vec!["missing_completion_time"]
        );
    }

    #[test]
    fn dates_that_disagree_with_the_history_are_found() {
        let mut t = task("T1");
        t.completed_at = Some(at("2026-12-10T08:00:00Z"));
        t.start_at = Some(at("2026-12-01T09:00:00Z"));
        let found = check_task_dates(&[t], at(NOW));
        assert_eq!(kinds(&found), vec!["completion_time_mismatch"]);
    }

    #[test]
    fn bulk_closes_flag_every_task_in_the_minute() {
        let tasks: Vec<TaskDates> = ["T1", "T2", "T3"]
            .iter()
            .map(|r| {
                let mut t = task(r);
                t.completed_at = Some(at("2026-12-04T08:00:20Z"));
                t
            })
            .collect();
        let found = check_task_dates(&tasks, at(NOW));
        assert_eq!(found.iter().filter(|f| f.kind == "bulk_closed").count(), 3);
        let two: Vec<TaskDates> = tasks.into_iter().take(2).collect();
        assert!(check_task_dates(&two, at(NOW)).is_empty());
    }
}
