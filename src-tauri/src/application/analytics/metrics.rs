//! Canonical metric definitions shared by the personal and weekly reports.
//!
//! Each function states its definition once, so the two reports cannot drift
//! apart again. All comparisons use parsed instants, never timestamp text.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use chrono::{DateTime, Duration, NaiveDate, NaiveDateTime, NaiveTime, Utc};

use super::dataset::{ReviewRecord, TaskRecord};
use super::timeline::{
    is_closed_status, TaskTimeline, CANCELLED, COMPLETED, IN_PROGRESS, PENDING, READY_FOR_DEPLOY,
    READY_FOR_QA,
};
use super::working_time::{
    calculate_working_duration_minutes, check_completion_schedule, parse_time_str_to_minutes,
};
use crate::domain::work_calendar::{weekday, AvailabilityData, WorkCalendar};

/// The workspace's working week, used to turn spans into working minutes.
///
/// With availability loaded, a day only counts when it is a working day for
/// the people involved: not a holiday, not their time off, and one of their
/// working weekdays. With working hours switched off everything is calendar
/// time and availability is not used.
#[derive(Debug, Clone)]
pub struct WorkingSchedule {
    pub timezone: String,
    /// Days counted from Sunday = 0.
    pub working_days: Vec<u32>,
    pub start_minute: u32,
    pub end_minute: u32,
    pub enabled: bool,
    holidays: Arc<HashSet<NaiveDate>>,
    /// People with their own working days or time off.
    people: HashMap<String, WorkCalendar>,
}

impl WorkingSchedule {
    /// Defaults match the app's: Saturday–Wednesday, 09:00–18:00.
    pub fn new(
        timezone: impl Into<String>,
        working_days: Option<Vec<u32>>,
        start_hour: Option<&str>,
        end_hour: Option<&str>,
        enabled: Option<bool>,
    ) -> Self {
        Self {
            timezone: timezone.into(),
            working_days: working_days.unwrap_or_else(|| vec![6, 0, 1, 2, 3]),
            start_minute: parse_time_str_to_minutes(start_hour.unwrap_or("09:00")),
            end_minute: parse_time_str_to_minutes(end_hour.unwrap_or("18:00")),
            enabled: enabled.unwrap_or(true),
            holidays: Arc::default(),
            people: HashMap::new(),
        }
    }

    /// Counts holidays, people's own working days, and their time off.
    pub fn with_availability(mut self, data: &AvailabilityData) -> Self {
        let holidays = Arc::new(data.holidays.clone());
        let ids: HashSet<&String> = data
            .working_days
            .keys()
            .chain(data.time_off.keys())
            .collect();
        self.people = ids
            .into_iter()
            .map(|id| {
                let calendar = WorkCalendar {
                    working_days: data
                        .working_days
                        .get(id)
                        .cloned()
                        .unwrap_or_else(|| self.working_days.clone()),
                    holidays: holidays.clone(),
                    time_off: data.time_off.get(id).cloned().unwrap_or_default(),
                };
                (id.clone(), calendar)
            })
            .collect();
        self.holidays = holidays;
        self
    }

    /// Whether `date` is a working day for any of `people` (the workspace's
    /// days when nobody is given).
    pub fn is_working_for(&self, people: &[String], date: NaiveDate) -> bool {
        if self.holidays.contains(&date) {
            return false;
        }
        if people.is_empty() {
            return self.working_days.contains(&weekday(date));
        }
        people.iter().any(|id| match self.people.get(id) {
            Some(calendar) => calendar.is_working_date(date),
            None => self.working_days.contains(&weekday(date)),
        })
    }

    /// Working minutes between two instants (calendar minutes when disabled),
    /// on the workspace's days.
    pub fn minutes_between(&self, start: DateTime<Utc>, end: DateTime<Utc>) -> Option<i64> {
        self.minutes_between_for(start, end, &[])
    }

    /// Working minutes between two instants on days any of `people` works.
    pub fn minutes_between_for(
        &self,
        start: DateTime<Utc>,
        end: DateTime<Utc>,
        people: &[String],
    ) -> Option<i64> {
        self.span_for(start, end, people).0
    }

    /// Working minutes between two instants on days any of `people` works,
    /// plus whether the span ended on an off day or in off hours.
    pub fn span_for(
        &self,
        start: DateTime<Utc>,
        end: DateTime<Utc>,
        people: &[String],
    ) -> (Option<i64>, bool, bool) {
        calculate_working_duration_minutes(
            Some(&start.to_rfc3339()),
            Some(&end.to_rfc3339()),
            &self.timezone,
            &|date| self.is_working_for(people, date),
            self.start_minute,
            self.end_minute,
            self.enabled,
        )
    }

    /// Whether an instant falls on an off day for `people` or outside working hours.
    pub fn off_schedule_for(&self, at: DateTime<Utc>, people: &[String]) -> (bool, bool) {
        check_completion_schedule(
            Some(&at.to_rfc3339()),
            &self.timezone,
            &|date| self.is_working_for(people, date),
            self.start_minute,
            self.end_minute,
            self.enabled,
        )
    }

    /// The due date a task is measured against. A due date on a day that is
    /// normally a working day, but that none of `people` works (a holiday,
    /// time off, or not one of their working days), moves to the end of
    /// their next working day. Otherwise it is unchanged.
    pub fn effective_due(&self, due: DateTime<Utc>, people: &[String]) -> DateTime<Utc> {
        if !self.enabled || (self.holidays.is_empty() && self.people.is_empty()) {
            return due;
        }
        let Ok(zone) = crate::domain::timezone::resolve_zone(&self.timezone) else {
            return due;
        };
        let date = zone.local_from_utc(due).date();
        if !self.working_days.contains(&weekday(date)) || self.is_working_for(people, date) {
            return due;
        }
        let end_of_day =
            NaiveTime::from_num_seconds_from_midnight_opt(self.end_minute.min(1439) * 60, 0)
                .unwrap_or(NaiveTime::MIN);
        (1..=366)
            .map(|offset| date + Duration::days(offset))
            .find(|next| self.is_working_for(people, *next))
            .map_or(due, |next| {
                zone.utc_from_local(NaiveDateTime::new(next, end_of_day))
            })
    }

    /// Length of one working day in minutes (a calendar day when disabled).
    pub fn working_day_minutes(&self) -> i64 {
        if self.enabled && self.end_minute > self.start_minute {
            i64::from(self.end_minute - self.start_minute)
        } else {
            24 * 60
        }
    }

    /// A limit in working days, as working minutes.
    pub fn working_days_minutes(&self, days: f64) -> i64 {
        (days.max(0.0) * self.working_day_minutes() as f64).round() as i64
    }
}

/// Working minutes a task spent in each stage of its life, summed over every
/// round. Time the task was blocked counts in `lead` only. `None` means not measured: the stage was skipped, is not over yet, or
/// nobody recorded when it began. The active stages always add up to
/// [`StageMinutes::active`].
#[derive(Debug, Clone, Default, PartialEq)]
pub struct StageMinutes {
    /// Before the work started, and after it was put back on the list.
    pub waiting: Option<i64>,
    pub development: Option<i64>,
    pub testing: Option<i64>,
    pub release: Option<i64>,
    /// All open time from creation to the end of the task.
    pub lead: Option<i64>,
}

impl StageMinutes {
    /// Counts the days any of `people` works. An open task is measured up to
    /// the stage it is in at `as_of`.
    pub fn of(
        schedule: &WorkingSchedule,
        timeline: &TaskTimeline,
        people: &[String],
        as_of: DateTime<Utc>,
    ) -> Self {
        let ended_at = timeline.completed_at.or(timeline.cancelled_at);
        let segments = timeline.segments(ended_at.unwrap_or(as_of));
        let ongoing = match ended_at {
            Some(_) => None,
            None => segments.last().map(|segment| segment.status.as_str()),
        };
        let measure = |counts: &dyn Fn(&str) -> bool| {
            let mut total = None;
            for segment in segments.iter().filter(|segment| counts(&segment.status)) {
                let minutes = schedule.minutes_between_for(segment.start, segment.end, people)?;
                total = Some(total.unwrap_or(0) + minutes);
            }
            total
        };
        let stage = |status: &str| {
            (ongoing != Some(status) && !timeline.began_unrecorded(status))
                .then(|| measure(&|segment| segment == status))
                .flatten()
        };
        let start_is_known = timeline.start_is_known();
        Self {
            waiting: start_is_known.then(|| stage(PENDING)).flatten(),
            development: start_is_known.then(|| stage(IN_PROGRESS)).flatten(),
            testing: stage(READY_FOR_QA),
            release: stage(READY_FOR_DEPLOY),
            lead: ended_at.and_then(|_| measure(&|status| !is_closed_status(status))),
        }
    }

    /// Time from start to completion, without time the task was closed, blocked
    /// or back on the list. Not measured when the development time is unknown.
    pub fn active(&self) -> Option<i64> {
        self.development
            .map(|minutes| minutes + self.testing.unwrap_or(0) + self.release.unwrap_or(0))
    }
}

/// The date a task is measured against: its hard deadline, else its first
/// planned date. Postponing does not move it.
pub fn commitment_at(task: &TaskRecord) -> Option<DateTime<Utc>> {
    task.deadline_at.or(task.original_due_at)
}

/// The date a task is currently due: its deadline, else its current plan.
pub fn currently_due_at(task: &TaskRecord) -> Option<DateTime<Utc>> {
    task.deadline_at.or(task.due_at)
}

/// The commitment after moving it past days the assignees are away
/// (see [`WorkingSchedule::effective_due`]).
pub fn effective_commitment_at(
    schedule: &WorkingSchedule,
    task: &TaskRecord,
) -> Option<DateTime<Utc>> {
    commitment_at(task).map(|at| schedule.effective_due(at, &task.assignee_ids))
}

/// `effective` when it differs from `raw`: a day off moved the date.
pub fn moved(raw: Option<DateTime<Utc>>, effective: Option<DateTime<Utc>>) -> Option<String> {
    effective
        .filter(|at| Some(*at) != raw)
        .map(|at| at.to_rfc3339())
}

/// Whether a completed task finished by its (effective) commitment. `None`
/// when the task is not completed or has no commitment.
pub fn delivered_on_time(
    schedule: &WorkingSchedule,
    task: &TaskRecord,
    timeline: &TaskTimeline,
) -> Option<bool> {
    let completed_at = timeline.completed_at?;
    let commitment = effective_commitment_at(schedule, task)?;
    Some(completed_at <= commitment)
}

/// Calendar minutes between completion and the effective commitment;
/// negative is early.
pub fn slip_minutes(
    schedule: &WorkingSchedule,
    task: &TaskRecord,
    timeline: &TaskTimeline,
) -> Option<i64> {
    Some((timeline.completed_at? - effective_commitment_at(schedule, task)?).num_minutes())
}

/// The current due date after moving it past days the assignees are away.
pub fn effective_due_at(schedule: &WorkingSchedule, task: &TaskRecord) -> Option<DateTime<Utc>> {
    currently_due_at(task).map(|at| schedule.effective_due(at, &task.assignee_ids))
}

/// Open at `as_of` and past its (effective) current due date.
pub fn is_overdue(
    schedule: &WorkingSchedule,
    task: &TaskRecord,
    timeline: &TaskTimeline,
    as_of: DateTime<Utc>,
) -> bool {
    timeline.is_open_at(as_of) && effective_due_at(schedule, task).is_some_and(|due| due < as_of)
}

/// What happened to a task within `[start, end)`. Flags are independent: a
/// task can be created and completed in the same period.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct PeriodActivity {
    pub created: bool,
    pub started: bool,
    pub completed: bool,
    pub cancelled: bool,
    /// Still open at the end of the period.
    pub carried_over: bool,
}

impl PeriodActivity {
    pub fn of(timeline: &TaskTimeline, start: DateTime<Utc>, end: DateTime<Utc>) -> Self {
        let within = |at: Option<DateTime<Utc>>| at.is_some_and(|at| at >= start && at < end);
        let last_instant = end - chrono::Duration::milliseconds(1);
        Self {
            created: within(Some(timeline.created_at)),
            started: within(timeline.started_at),
            completed: timeline.current_status == COMPLETED && within(timeline.completed_at),
            cancelled: timeline.current_status == CANCELLED && within(timeline.cancelled_at),
            carried_over: timeline.is_open_at(last_instant),
        }
    }
}

/// Review signals for one task.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct ReviewSummary {
    pub review_count: i64,
    pub rated_count: i64,
    pub average_rating: Option<f64>,
    /// Whether the first review approved the task cleanly.
    pub first_pass_approved: Option<bool>,
    /// Reviews asking for rework: `needs_follow_up` or `rejected`.
    pub rework_count: i64,
    pub issue_flag_count: i64,
    /// Flags still unresolved at `as_of` (see [`flag_resolved_at`]).
    pub open_flag_count: i64,
}

impl ReviewSummary {
    /// `reviews` must be one task's reviews, oldest first.
    pub fn of(reviews: &[ReviewRecord], as_of: DateTime<Utc>) -> Self {
        let reviews: Vec<&ReviewRecord> = reviews.iter().filter(|r| r.created_at < as_of).collect();
        let ratings: Vec<i64> = reviews.iter().filter_map(|r| r.quality_score).collect();
        Self {
            review_count: reviews.len() as i64,
            rated_count: ratings.len() as i64,
            average_rating: (!ratings.is_empty())
                .then(|| ratings.iter().sum::<i64>() as f64 / ratings.len() as f64),
            first_pass_approved: reviews
                .first()
                .map(|first| first.outcome == "approved" && !first.issue_flag),
            rework_count: reviews
                .iter()
                .filter(|r| r.outcome == "needs_follow_up" || r.outcome == "rejected")
                .count() as i64,
            issue_flag_count: reviews.iter().filter(|r| r.issue_flag).count() as i64,
            open_flag_count: reviews
                .iter()
                .filter(|r| r.is_flag())
                .filter(|r| flag_resolved_at(r, &reviews).is_none_or(|at| at >= as_of))
                .count() as i64,
        }
    }
}

/// When a flagged review stopped blocking: its explicit resolution, else the
/// first later clean approval of the same task. Matches the blocker overview.
pub fn flag_resolved_at(
    flag: &ReviewRecord,
    task_reviews: &[&ReviewRecord],
) -> Option<DateTime<Utc>> {
    flag.resolved_at.or_else(|| {
        task_reviews
            .iter()
            .filter(|r| r.created_at > flag.created_at && r.outcome == "approved" && !r.issue_flag)
            .map(|r| r.created_at)
            .min()
    })
}

/// Linear-interpolated percentile (`p` in 0..=100) of unsorted values.
pub fn percentile(values: &[i64], p: f64) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
    let mut sorted = values.to_vec();
    sorted.sort_unstable();
    let rank = (p.clamp(0.0, 100.0) / 100.0) * (sorted.len() - 1) as f64;
    let (low, high) = (rank.floor() as usize, rank.ceil() as usize);
    let weight = rank - low as f64;
    Some(sorted[low] as f64 * (1.0 - weight) + sorted[high] as f64 * weight)
}

pub fn median(values: &[i64]) -> Option<f64> {
    percentile(values, 50.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::application::analytics::timeline::{
        StatusChange, TaskRowFacts, IN_PROGRESS, PENDING, READY_FOR_DEPLOY, READY_FOR_QA,
    };

    fn plain() -> WorkingSchedule {
        WorkingSchedule::new("UTC", None, None, None, None)
    }

    fn at(raw: &str) -> DateTime<Utc> {
        crate::domain::parse_due_at(raw).unwrap()
    }

    fn task(status: &str, original_due: &str, due: &str, deadline: Option<&str>) -> TaskRecord {
        TaskRecord {
            id: "t".to_owned(),
            template_id: "tpl".to_owned(),
            name: "Task".to_owned(),
            description: None,
            assignee_ids: vec!["p".to_owned()],
            labels: Vec::new(),
            importance: "medium".to_owned(),
            outcome_visibility: "observable".to_owned(),
            execution_status: status.to_owned(),
            verification_status: "unverified".to_owned(),
            created_at: at("2026-01-01T08:00:00Z"),
            start_at: None,
            due_at: Some(at(due)),
            original_due_at: Some(at(original_due)),
            deadline_at: deadline.map(at),
            completed_at: None,
        }
    }

    fn timeline(
        status: &str,
        completed_at: Option<&str>,
        changes: Vec<StatusChange>,
    ) -> TaskTimeline {
        TaskTimeline::build(
            TaskRowFacts {
                created_at: at("2026-01-01T08:00:00Z"),
                current_status: status,
                start_at: None,
                completed_at: completed_at.map(at),
            },
            changes,
        )
    }

    fn review(outcome: &str, flag: bool, raw: &str, score: Option<i64>) -> ReviewRecord {
        ReviewRecord {
            id: format!("r-{raw}"),
            task_id: "t".to_owned(),
            reviewer_id: None,
            reviewer_name: None,
            outcome: outcome.to_owned(),
            quality_score: score,
            issue_flag: flag,
            notes: String::new(),
            created_at: at(raw),
            resolved_at: None,
            resolution_notes: None,
        }
    }

    /// Moves through the given statuses, starting from pending.
    fn moves(steps: &[(&str, &str)]) -> Vec<StatusChange> {
        let mut from = PENDING;
        steps
            .iter()
            .map(|(to, raw)| {
                let change = StatusChange {
                    from: Some(from.to_owned()),
                    to: (*to).to_owned(),
                    at: at(raw),
                };
                from = to;
                change
            })
            .collect()
    }

    /// Every minute counts, day and night.
    fn calendar() -> WorkingSchedule {
        WorkingSchedule::new("UTC", None, None, None, Some(false))
    }

    /// Hours per stage: waiting, development, testing, release, start to end,
    /// and creation to end.
    fn stage_hours(schedule: &WorkingSchedule, timeline: &TaskTimeline) -> [Option<f64>; 6] {
        let stages = StageMinutes::of(schedule, timeline, &[], at("2026-02-01T08:00:00Z"));
        [
            stages.waiting,
            stages.development,
            stages.testing,
            stages.release,
            stages.active(),
            stages.lead,
        ]
        .map(|minutes| minutes.map(|minutes| minutes as f64 / 60.0))
    }

    #[test]
    fn stages_are_the_times_between_the_statuses_and_add_up() {
        let done = timeline(
            COMPLETED,
            Some("2026-01-05T08:00:00Z"),
            moves(&[
                (IN_PROGRESS, "2026-01-01T10:00:00Z"),
                (READY_FOR_QA, "2026-01-02T10:00:00Z"),
                (READY_FOR_DEPLOY, "2026-01-03T20:00:00Z"),
                (COMPLETED, "2026-01-05T08:00:00Z"),
            ]),
        );
        assert_eq!(
            stage_hours(&calendar(), &done),
            [2.0, 24.0, 34.0, 36.0, 94.0, 96.0].map(Some)
        );
    }

    #[test]
    fn rework_counts_in_the_stage_it_happened_in() {
        // Testing sends the task back for six hours of development.
        let done = timeline(
            COMPLETED,
            Some("2026-01-01T20:00:00Z"),
            moves(&[
                (IN_PROGRESS, "2026-01-01T09:00:00Z"),
                (READY_FOR_QA, "2026-01-01T11:00:00Z"),
                (IN_PROGRESS, "2026-01-01T12:00:00Z"),
                (READY_FOR_QA, "2026-01-01T18:00:00Z"),
                (COMPLETED, "2026-01-01T20:00:00Z"),
            ]),
        );
        assert_eq!(
            stage_hours(&calendar(), &done),
            [
                Some(1.0),
                Some(8.0),
                Some(3.0),
                None,
                Some(11.0),
                Some(12.0)
            ]
        );
    }

    #[test]
    fn a_stage_nobody_recorded_is_not_measured() {
        // First seen when it was already waiting for release.
        let unknown_start = timeline(
            COMPLETED,
            Some("2026-01-03T08:00:00Z"),
            moves(&[
                (READY_FOR_DEPLOY, "2026-01-02T08:00:00Z"),
                (COMPLETED, "2026-01-03T08:00:00Z"),
            ]),
        );
        assert_eq!(
            stage_hours(&calendar(), &unknown_start),
            [None, None, None, Some(24.0), None, Some(48.0)]
        );
        // A stage that is still going on has no length yet.
        let open = timeline(
            READY_FOR_QA,
            None,
            moves(&[
                (IN_PROGRESS, "2026-01-01T10:00:00Z"),
                (READY_FOR_QA, "2026-01-01T15:00:00Z"),
            ]),
        );
        assert_eq!(
            stage_hours(&calendar(), &open),
            [Some(2.0), Some(5.0), None, None, Some(5.0), None]
        );
    }

    #[test]
    fn stages_still_add_up_with_work_outside_working_hours() {
        // Thursday 1 January 2026; the evening counts because all of the
        // testing was done in it, and the night does not.
        let office = WorkingSchedule::new(
            "UTC",
            Some(vec![1, 2, 3, 4, 5]),
            Some("09:00"),
            Some("17:00"),
            None,
        );
        let done = timeline(
            COMPLETED,
            Some("2026-01-02T10:00:00Z"),
            moves(&[
                (IN_PROGRESS, "2026-01-01T12:00:00Z"),
                (READY_FOR_QA, "2026-01-01T19:00:00Z"),
                (READY_FOR_DEPLOY, "2026-01-01T21:00:00Z"),
                (COMPLETED, "2026-01-02T10:00:00Z"),
            ]),
        );
        let [waiting, development, testing, release, active, lead] = stage_hours(&office, &done);
        assert_eq!(waiting, Some(3.0));
        assert_eq!(development, Some(5.0));
        assert_eq!(testing, Some(2.0));
        assert_eq!(release, Some(1.0));
        assert_eq!(
            active,
            Some(development.unwrap() + testing.unwrap() + release.unwrap())
        );
        assert_eq!(lead, Some(waiting.unwrap() + active.unwrap()));
    }

    #[test]
    fn on_time_is_measured_against_the_first_plan_not_the_postponed_one() {
        // Planned for the 5th, postponed to the 10th, finished on the 8th.
        let postponed = task(
            COMPLETED,
            "2026-01-05T18:00:00+00:00",
            "2026-01-10T18:00:00Z",
            None,
        );
        let done = timeline(COMPLETED, Some("2026-01-08T12:00:00Z"), Vec::new());
        assert_eq!(delivered_on_time(&plain(), &postponed, &done), Some(false));
        assert_eq!(
            slip_minutes(&plain(), &postponed, &done),
            Some((2 * 24 + 18) * 60)
        );

        // A deadline takes precedence over the plan.
        let with_deadline = task(
            COMPLETED,
            "2026-01-05T18:00:00Z",
            "2026-01-05T18:00:00Z",
            Some("2026-01-09T00:00:00Z"),
        );
        assert_eq!(
            delivered_on_time(&plain(), &with_deadline, &done),
            Some(true)
        );

        let open = timeline(IN_PROGRESS, None, Vec::new());
        assert_eq!(delivered_on_time(&plain(), &postponed, &open), None);
    }

    #[test]
    fn mixed_timestamp_spellings_compare_as_instants() {
        let same_instant = task(
            COMPLETED,
            "2026-01-05T18:00:00.000Z",
            "2026-01-05T18:00:00Z",
            None,
        );
        let done = timeline(COMPLETED, Some("2026-01-05T21:30:00+03:30"), Vec::new());
        assert_eq!(
            delivered_on_time(&plain(), &same_instant, &done),
            Some(true)
        );
    }

    #[test]
    fn overdue_uses_the_current_due_date_and_requires_an_open_task() {
        let open_task = task(
            IN_PROGRESS,
            "2026-01-05T18:00:00Z",
            "2026-01-10T18:00:00Z",
            None,
        );
        let open = timeline(IN_PROGRESS, None, Vec::new());
        assert!(!is_overdue(
            &plain(),
            &open_task,
            &open,
            at("2026-01-08T00:00:00Z")
        ));
        assert!(is_overdue(
            &plain(),
            &open_task,
            &open,
            at("2026-01-11T00:00:00Z")
        ));
        let done = timeline(COMPLETED, Some("2026-01-09T00:00:00Z"), Vec::new());
        assert!(!is_overdue(
            &plain(),
            &open_task,
            &done,
            at("2026-01-11T00:00:00Z")
        ));
    }

    #[test]
    fn period_activity_flags_creation_completion_and_carry_over() {
        let (start, end) = (at("2026-01-03T00:00:00Z"), at("2026-01-10T00:00:00Z"));
        let carried = timeline(
            IN_PROGRESS,
            None,
            vec![StatusChange {
                from: Some(PENDING.to_owned()),
                to: IN_PROGRESS.to_owned(),
                at: at("2026-01-04T09:00:00Z"),
            }],
        );
        assert_eq!(
            PeriodActivity::of(&carried, start, end),
            PeriodActivity {
                started: true,
                carried_over: true,
                ..Default::default()
            }
        );
        let done = timeline(COMPLETED, Some("2026-01-06T09:00:00Z"), Vec::new());
        let activity = PeriodActivity::of(&done, start, end);
        assert!(activity.completed && !activity.carried_over && !activity.created);
    }

    #[test]
    fn review_summary_tracks_first_pass_rework_and_open_flags() {
        let reviews = vec![
            review("needs_follow_up", true, "2026-01-02T00:00:00Z", Some(2)),
            review("approved", false, "2026-01-04T00:00:00Z", Some(4)),
            review("rejected", false, "2026-01-06T00:00:00Z", None),
        ];
        let summary = ReviewSummary::of(&reviews, at("2026-02-01T00:00:00Z"));
        assert_eq!(summary.review_count, 3);
        assert_eq!(summary.rated_count, 2);
        assert_eq!(summary.average_rating, Some(3.0));
        assert_eq!(summary.first_pass_approved, Some(false));
        assert_eq!(summary.rework_count, 2);
        assert_eq!(summary.issue_flag_count, 1);
        // The flag was cleared by the later clean approval.
        assert_eq!(summary.open_flag_count, 0);

        // Before that approval, the flag was still open.
        let earlier = ReviewSummary::of(&reviews, at("2026-01-03T00:00:00Z"));
        assert_eq!(earlier.open_flag_count, 1);
    }

    #[test]
    fn percentiles_interpolate() {
        assert_eq!(median(&[]), None);
        assert_eq!(median(&[5]), Some(5.0));
        assert_eq!(median(&[1, 9, 3, 7]), Some(5.0));
        assert_eq!(percentile(&[10, 20, 30, 40, 50], 85.0), Some(44.0));
    }

    fn with_availability() -> WorkingSchedule {
        // Mon–Fri; 2026-01-06 (Tue) is a holiday; "pat" works Mon and Wed only;
        // "lee" is off Wed 2026-01-07.
        let mut data = crate::domain::work_calendar::AvailabilityData::default();
        data.holidays
            .insert(chrono::NaiveDate::from_ymd_opt(2026, 1, 6).unwrap());
        data.working_days.insert("pat".to_owned(), vec![1, 3]);
        let wed = chrono::NaiveDate::from_ymd_opt(2026, 1, 7).unwrap();
        data.time_off.insert("lee".to_owned(), vec![(wed, wed)]);
        WorkingSchedule::new("UTC", Some(vec![1, 2, 3, 4, 5]), None, None, None)
            .with_availability(&data)
    }

    #[test]
    fn availability_removes_holidays_time_off_and_off_weekdays() {
        let s = with_availability();
        let (mon, thu) = (at("2026-01-05T09:00:00Z"), at("2026-01-08T18:00:00Z"));
        let ids = |list: &[&str]| list.iter().map(|id| (*id).to_owned()).collect::<Vec<_>>();
        // Mon, Wed, Thu (the Tuesday holiday counts for everyone).
        assert_eq!(s.minutes_between_for(mon, thu, &[]), Some(3 * 540));
        assert_eq!(
            s.minutes_between_for(mon, thu, &ids(&["kim"])),
            Some(3 * 540)
        );
        // Part-time: Mon and Wed only.
        assert_eq!(
            s.minutes_between_for(mon, thu, &ids(&["pat"])),
            Some(2 * 540)
        );
        // Lee is off Wednesday.
        assert_eq!(
            s.minutes_between_for(mon, thu, &ids(&["lee"])),
            Some(2 * 540)
        );
        // A shared task counts a day when either assignee works.
        assert_eq!(
            s.minutes_between_for(mon, thu, &ids(&["pat", "lee"])),
            Some(3 * 540)
        );
        // Finishing on a holiday is off-day work.
        assert_eq!(
            s.off_schedule_for(at("2026-01-06T12:00:00Z"), &[]),
            (true, false)
        );
    }

    #[test]
    fn due_dates_on_days_off_move_to_the_next_working_day() {
        let s = with_availability();
        let ids = |list: &[&str]| list.iter().map(|id| (*id).to_owned()).collect::<Vec<_>>();
        // Due on the Tuesday holiday: end of Wednesday.
        assert_eq!(
            s.effective_due(at("2026-01-06T17:00:00Z"), &ids(&["kim"])),
            at("2026-01-07T18:00:00Z")
        );
        // Lee is off Wednesday too, so Thursday.
        assert_eq!(
            s.effective_due(at("2026-01-06T17:00:00Z"), &ids(&["lee"])),
            at("2026-01-08T18:00:00Z")
        );
        // Pat does not work Thursday: Monday next week.
        assert_eq!(
            s.effective_due(at("2026-01-08T10:00:00Z"), &ids(&["pat"])),
            at("2026-01-12T18:00:00Z")
        );
        // A weekend due date is not a working day for anyone: unchanged.
        assert_eq!(
            s.effective_due(at("2026-01-10T10:00:00Z"), &ids(&["kim"])),
            at("2026-01-10T10:00:00Z")
        );
        // Lee and Kim share a task: Kim works Wednesday, so nothing moves.
        assert_eq!(
            s.effective_due(at("2026-01-07T10:00:00Z"), &ids(&["lee", "kim"])),
            at("2026-01-07T10:00:00Z")
        );
        // With working hours off, availability is not used.
        let mut calendar = s.clone();
        calendar.enabled = false;
        assert_eq!(
            calendar.effective_due(at("2026-01-06T17:00:00Z"), &[]),
            at("2026-01-06T17:00:00Z")
        );
    }

    #[test]
    fn working_schedule_counts_only_working_hours() {
        let schedule = WorkingSchedule::new("UTC", Some(vec![1, 2, 3, 4, 5]), None, None, None);
        // Friday 17:00 to Monday 10:00 → 1h Friday + 1h Monday.
        assert_eq!(
            schedule.minutes_between(at("2026-01-02T17:00:00Z"), at("2026-01-05T10:00:00Z")),
            Some(120)
        );
    }
}
