//! Team inputs and outputs over a report period, split into date ranges.
//!
//! Inputs are work arriving (tasks created, follow-ups opened, problems
//! raised); outputs are work finished (tasks delivered or cancelled,
//! follow-ups closed, problems resolved, reviews written). Ranges start at
//! local midnight in the workspace timezone: days for periods up to two
//! weeks, calendar weeks up to six months, four-week blocks beyond that.
//! Every count covers all work in scope; the report's list filters do not
//! apply.

use chrono::{DateTime, Datelike, Duration, NaiveDateTime, NaiveTime, Utc};
use serde::{Deserialize, Serialize};

use super::dataset::AnalyticsDataset;
use super::metrics::PeriodActivity;
use super::personal::TaskFacts;
use crate::domain::importance_rank;

/// One date range (or the whole period, for totals).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeeklyFlowBucket {
    pub start: String,
    /// Exclusive.
    pub end: String,
    /// False when the range ends after the report was measured.
    pub complete: bool,
    // Inputs.
    pub created: i64,
    pub created_points: i64,
    pub follow_ups_opened: i64,
    pub problems_raised: i64,
    // Outputs.
    pub delivered: i64,
    pub delivered_points: i64,
    pub cancelled: i64,
    pub follow_ups_closed: i64,
    pub problems_resolved: i64,
    pub reviews: i64,
    /// Open tasks at the end of the range (or when the report was measured).
    pub open_at_end: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeeklyFlow {
    /// `day`, `week`, or `four_weeks`.
    pub granularity: String,
    /// Open tasks just before the period started.
    pub open_at_start: i64,
    pub totals: WeeklyFlowBucket,
    pub buckets: Vec<WeeklyFlowBucket>,
}

/// Ranges longer than this many days use weeks instead of days.
const DAILY_MAX_DAYS: i64 = 14;
/// Ranges longer than this many days use four-week blocks.
const WEEKLY_MAX_DAYS: i64 = 26 * 7;

/// Range boundaries `[start, b1, b2, …, end]` at local midnights.
pub(super) fn bucket_bounds(
    start: DateTime<Utc>,
    end: DateTime<Utc>,
    timezone: &str,
    week_starts_on: u32,
) -> (&'static str, Vec<DateTime<Utc>>) {
    let Ok(zone) = crate::domain::timezone::resolve_zone(timezone) else {
        return ("day", vec![start, end]);
    };
    let midnight = NaiveTime::from_hms_opt(0, 0, 0).expect("valid midnight");
    let first_day = zone.local_from_utc(start).date();
    let last_day = zone.local_from_utc(end - Duration::milliseconds(1)).date();
    let span_days = (last_day - first_day).num_days() + 1;
    let (granularity, step) = if span_days <= DAILY_MAX_DAYS {
        ("day", 1)
    } else if span_days <= WEEKLY_MAX_DAYS {
        ("week", 7)
    } else {
        ("four_weeks", 28)
    };
    let anchor = if step == 1 {
        first_day
    } else {
        let back = (first_day.weekday().num_days_from_sunday() + 7 - week_starts_on) % 7;
        first_day - Duration::days(i64::from(back))
    };
    let mut bounds = vec![start];
    let mut day = anchor + Duration::days(step);
    loop {
        let at = zone.utc_from_local(NaiveDateTime::new(day, midnight));
        if at >= end {
            break;
        }
        if at > start {
            bounds.push(at);
        }
        day += Duration::days(step);
    }
    bounds.push(end);
    (granularity, bounds)
}

fn count_bucket(
    data: &AnalyticsDataset,
    facts: &[TaskFacts<'_>],
    review_times: &[DateTime<Utc>],
    start: DateTime<Utc>,
    end: DateTime<Utc>,
    as_of: DateTime<Utc>,
) -> WeeklyFlowBucket {
    let within = |at: DateTime<Utc>| at >= start && at < end;
    let mut bucket = WeeklyFlowBucket {
        start: start.to_rfc3339(),
        end: end.to_rfc3339(),
        complete: end <= as_of,
        ..WeeklyFlowBucket::default()
    };
    let measured_at = end.min(as_of) - Duration::milliseconds(1);
    for fact in facts {
        let activity = PeriodActivity::of(fact.timeline, start, end);
        let points = importance_rank(&fact.task.importance);
        if activity.created {
            bucket.created += 1;
            bucket.created_points += points;
        }
        if activity.completed {
            bucket.delivered += 1;
            bucket.delivered_points += points;
        }
        if activity.cancelled {
            bucket.cancelled += 1;
        }
        if fact.timeline.is_open_at(measured_at) {
            bucket.open_at_end += 1;
        }
    }
    for follow_up in &data.follow_ups {
        if within(follow_up.created_at) {
            bucket.follow_ups_opened += 1;
        }
        let closed_at = (!follow_up.is_open())
            .then(|| follow_up.completed_at.or(follow_up.updated_at))
            .flatten();
        if closed_at.is_some_and(within) {
            bucket.follow_ups_closed += 1;
        }
    }
    for problem in data
        .observations
        .iter()
        .filter(|o| o.entry_kind == "problem")
    {
        if within(problem.created_at) {
            bucket.problems_raised += 1;
        }
        if problem.resolved_at.is_some_and(within) {
            bucket.problems_resolved += 1;
        }
    }
    bucket.reviews = review_times.iter().filter(|at| within(**at)).count() as i64;
    bucket
}

/// Inputs and outputs for the period and each of its date ranges.
/// `week_starts_on` uses Sunday = 0 (Saturday = 6 for the Jalali calendar).
pub(super) fn team_flow(
    data: &AnalyticsDataset,
    facts: &[TaskFacts<'_>],
    review_times: &[DateTime<Utc>],
    (start, end, as_of): (DateTime<Utc>, DateTime<Utc>, DateTime<Utc>),
    week_starts_on: u32,
) -> WeeklyFlow {
    let (granularity, bounds) = bucket_bounds(start, end, &data.timezone, week_starts_on);
    let buckets = bounds
        .windows(2)
        .map(|pair| count_bucket(data, facts, review_times, pair[0], pair[1], as_of))
        .collect();
    let before_start = start - Duration::milliseconds(1);
    WeeklyFlow {
        granularity: granularity.to_owned(),
        open_at_start: facts
            .iter()
            .filter(|f| f.timeline.is_open_at(before_start))
            .count() as i64,
        totals: count_bucket(data, facts, review_times, start, end, as_of),
        buckets,
    }
}

#[cfg(test)]
mod tests {
    use super::bucket_bounds;
    use chrono::{DateTime, Utc};

    fn at(value: &str) -> DateTime<Utc> {
        value.parse().unwrap()
    }

    fn days(bounds: &[DateTime<Utc>]) -> Vec<String> {
        bounds
            .iter()
            .map(|b| b.format("%m-%d %H:%M").to_string())
            .collect()
    }

    #[test]
    fn a_week_splits_into_days() {
        let (granularity, bounds) = bucket_bounds(
            at("2026-03-07T00:00:00Z"),
            at("2026-03-14T00:00:00Z"),
            "UTC",
            6,
        );
        assert_eq!(granularity, "day");
        assert_eq!(bounds.len(), 8);
        assert_eq!(days(&bounds)[1], "03-08 00:00");
    }

    #[test]
    fn ranges_follow_local_midnight() {
        // Tehran is UTC+03:30: local midnight is 20:30 UTC the day before.
        let (_, bounds) = bucket_bounds(
            at("2026-03-06T20:30:00Z"),
            at("2026-03-08T20:30:00Z"),
            "+03:30",
            6,
        );
        assert_eq!(days(&bounds), ["03-06 20:30", "03-07 20:30", "03-08 20:30"]);
    }

    #[test]
    fn a_month_splits_into_calendar_weeks() {
        // 2026-03-01 is a Sunday. Jalali weeks start on Saturday.
        let (granularity, bounds) = bucket_bounds(
            at("2026-03-01T00:00:00Z"),
            at("2026-04-01T00:00:00Z"),
            "UTC",
            6,
        );
        assert_eq!(granularity, "week");
        assert_eq!(
            days(&bounds),
            [
                "03-01 00:00",
                "03-07 00:00",
                "03-14 00:00",
                "03-21 00:00",
                "03-28 00:00",
                "04-01 00:00"
            ]
        );
        // Gregorian weeks start on Sunday.
        let (_, sunday) = bucket_bounds(
            at("2026-03-01T00:00:00Z"),
            at("2026-04-01T00:00:00Z"),
            "UTC",
            0,
        );
        assert_eq!(days(&sunday)[1], "03-08 00:00");
    }

    #[test]
    fn long_periods_use_four_week_blocks() {
        let (granularity, bounds) = bucket_bounds(
            at("2026-01-03T00:00:00Z"),
            at("2026-12-31T00:00:00Z"),
            "UTC",
            6,
        );
        assert_eq!(granularity, "four_weeks");
        assert!(bounds.len() <= 15);
    }
}
