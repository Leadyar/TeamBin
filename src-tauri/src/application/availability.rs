//! Availability: time off per person, workspace holidays, per-person working
//! days, and where a person works. Dates are `YYYY-MM-DD` keys in the workspace timezone and
//! ranges include both ends.
//!
//! Reports count the same days: see `domain::work_calendar` and
//! `WorkingSchedule` in the analytics metrics.

pub mod hour_leave;
pub mod work_location;

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use chrono::{Duration, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, SqlitePool};
use uuid::Uuid;

use crate::application::workspace::{ensure_person, ensure_workspace};
use crate::domain::types::{WorkspaceIdInput, WorkspaceResourceInput};
use crate::domain::work_calendar::WorkCalendar;
use crate::domain::{normalize_optional, timezone};
use crate::error::AppError;
use hour_leave::HourLeave;
use work_location::{location_on, WorkLocation};

/// Used when the workspace has no saved schedule (Saturday–Wednesday).
const DEFAULT_WORKING_DAYS: [u32; 5] = [6, 0, 1, 2, 3];
/// Longest range one overview or time-off entry may cover.
const MAX_RANGE_DAYS: i64 = 366;
const TIME_OFF_KINDS: [&str; 3] = ["vacation", "sick", "other"];

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct TimeOff {
    pub id: String,
    pub workspace_id: String,
    pub person_id: String,
    pub kind: String,
    pub start_date: String,
    pub end_date: String,
    pub note: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Holiday {
    pub id: String,
    pub workspace_id: String,
    pub date: String,
    pub name: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimeOffListInput {
    pub workspace_id: String,
    #[serde(default)]
    pub person_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonListInput {
    pub workspace_id: String,
    pub person_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimeOffSaveInput {
    pub workspace_id: String,
    /// Present to edit an existing entry.
    #[serde(default)]
    pub id: Option<String>,
    pub person_id: String,
    pub kind: String,
    pub start_date: String,
    pub end_date: String,
    #[serde(default)]
    pub note: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HolidaySaveInput {
    pub workspace_id: String,
    pub date: String,
    pub name: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonScheduleInput {
    pub workspace_id: String,
    pub person_id: String,
    /// `None` returns the person to the workspace working days.
    #[serde(default)]
    pub working_days: Option<Vec<u32>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AvailabilityOverviewInput {
    pub workspace_id: String,
    /// Start of the period (RFC 3339); its local date is the first day counted.
    pub since: String,
    /// End of the period (RFC 3339); its local date is the last day counted.
    pub until: String,
}

/// Working days in a range, split by why a day was or was not available.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DayCounts {
    /// Days the person is scheduled to work.
    pub scheduled: i64,
    /// Scheduled days that are workspace holidays.
    pub holidays: i64,
    /// Scheduled days (not holidays) covered by time off.
    pub time_off: i64,
    /// Scheduled days left to work.
    pub available: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonAvailability {
    pub person_id: String,
    /// The person's own working days; `None` when the workspace days apply.
    pub working_days: Option<Vec<u32>>,
    pub days: DayCounts,
    /// Time off covering today, if any.
    pub away_now: Option<TimeOff>,
    /// The next time off starting after today, if any.
    pub next_time_off: Option<TimeOff>,
    /// Weekdays usually worked remotely; `None` when no location is recorded.
    pub remote_days: Option<Vec<u32>>,
    /// Available days by location; days without a recorded one are in neither.
    pub on_site: i64,
    pub remote: i64,
    /// `on_site` or `remote`; `None` when not recorded or not working today.
    pub location_today: Option<&'static str>,
    /// Hourly leave on available days.
    pub hour_leave_minutes: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AvailabilityOverview {
    pub start_date: String,
    pub end_date: String,
    /// Today in the workspace timezone.
    pub today: String,
    pub workspace_working_days: Vec<u32>,
    pub holidays: Vec<Holiday>,
    pub people: Vec<PersonAvailability>,
}

fn parse_date(value: &str) -> Result<NaiveDate, AppError> {
    NaiveDate::parse_from_str(value.trim(), "%Y-%m-%d")
        .map_err(|_| AppError::invalid("errors.invalid.dateFormat"))
}

fn validate_days(days: &[u32]) -> Result<Vec<u32>, AppError> {
    let mut days: Vec<u32> = days.to_vec();
    days.sort_unstable();
    days.dedup();
    if days.is_empty() || days.iter().any(|day| *day > 6) {
        return Err(AppError::invalid("errors.invalid.workingDays"));
    }
    Ok(days)
}

/// Counts scheduled, holiday, time-off and available days from `from` to `to`
/// (both included). A holiday on a day of time off counts as a holiday, and
/// overlapping time off counts once.
pub fn count_days(from: NaiveDate, to: NaiveDate, calendar: &WorkCalendar) -> DayCounts {
    let mut counts = DayCounts::default();
    let mut day = from;
    while day <= to {
        if calendar.is_scheduled(day) {
            counts.scheduled += 1;
            if calendar.is_holiday(day) {
                counts.holidays += 1;
            } else if calendar.is_on_time_off(day) {
                counts.time_off += 1;
            } else {
                counts.available += 1;
            }
        }
        day += Duration::days(1);
    }
    counts
}

/// The last local date a period covers. An end exactly at local midnight is
/// the start of the next day (report periods end that way), so that day is
/// not counted.
fn last_day_of_period(until: &str, tz: &str, start: NaiveDate) -> Result<NaiveDate, AppError> {
    let until_utc = crate::domain::parse_due_at(until)?;
    let local = timezone::resolve_zone(tz)?.local_from_utc(until_utc);
    let date = local.date();
    if local.time() == chrono::NaiveTime::MIN && date > start {
        Ok(date - Duration::days(1))
    } else {
        Ok(date)
    }
}

async fn workspace_working_days(
    pool: &SqlitePool,
    workspace_id: &str,
) -> Result<Vec<u32>, AppError> {
    let stored = sqlx::query_scalar::<_, String>(
        "SELECT working_days FROM analytics_settings WHERE workspace_id = ?",
    )
    .bind(workspace_id)
    .fetch_optional(pool)
    .await?;
    Ok(stored
        .and_then(|json| serde_json::from_str::<Vec<u32>>(&json).ok())
        .filter(|days| !days.is_empty())
        .unwrap_or_else(|| DEFAULT_WORKING_DAYS.to_vec()))
}

pub async fn time_off_list(
    pool: &SqlitePool,
    input: TimeOffListInput,
) -> Result<Vec<TimeOff>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let rows = sqlx::query_as::<_, TimeOff>(
        "SELECT id, workspace_id, person_id, kind, start_date, end_date, note, created_at, updated_at
         FROM person_time_off
         WHERE workspace_id = ? AND (? IS NULL OR person_id = ?)
         ORDER BY start_date DESC, created_at DESC",
    )
    .bind(&input.workspace_id)
    .bind(&input.person_id)
    .bind(&input.person_id)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

pub async fn time_off_save(
    pool: &SqlitePool,
    input: TimeOffSaveInput,
) -> Result<TimeOff, AppError> {
    ensure_person(pool, &input.workspace_id, &input.person_id).await?;
    if !TIME_OFF_KINDS.contains(&input.kind.as_str()) {
        return Err(AppError::invalid("errors.invalid.timeOffKind"));
    }
    let start = parse_date(&input.start_date)?;
    let end = parse_date(&input.end_date)?;
    if end < start || (end - start).num_days() >= MAX_RANGE_DAYS {
        return Err(AppError::invalid("errors.invalid.timeOffRange"));
    }
    let note = normalize_optional(input.note).unwrap_or_default();
    let now = Utc::now().to_rfc3339();
    let id = match input.id {
        Some(id) => {
            let updated = sqlx::query(
                "UPDATE person_time_off
                 SET person_id = ?, kind = ?, start_date = ?, end_date = ?, note = ?, updated_at = ?
                 WHERE id = ? AND workspace_id = ?",
            )
            .bind(&input.person_id)
            .bind(&input.kind)
            .bind(start.to_string())
            .bind(end.to_string())
            .bind(&note)
            .bind(&now)
            .bind(&id)
            .bind(&input.workspace_id)
            .execute(pool)
            .await?;
            if updated.rows_affected() == 0 {
                return Err(AppError::not_found("time off", &id));
            }
            id
        }
        None => {
            let id = Uuid::new_v4().to_string();
            sqlx::query(
                "INSERT INTO person_time_off
                    (id, workspace_id, person_id, kind, start_date, end_date, note, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&id)
            .bind(&input.workspace_id)
            .bind(&input.person_id)
            .bind(&input.kind)
            .bind(start.to_string())
            .bind(end.to_string())
            .bind(&note)
            .bind(&now)
            .bind(&now)
            .execute(pool)
            .await?;
            id
        }
    };
    let row = sqlx::query_as::<_, TimeOff>(
        "SELECT id, workspace_id, person_id, kind, start_date, end_date, note, created_at, updated_at
         FROM person_time_off WHERE id = ?",
    )
    .bind(&id)
    .fetch_one(pool)
    .await?;
    Ok(row)
}

pub async fn time_off_delete(
    pool: &SqlitePool,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    let deleted = sqlx::query("DELETE FROM person_time_off WHERE id = ? AND workspace_id = ?")
        .bind(&input.id)
        .bind(&input.workspace_id)
        .execute(pool)
        .await?;
    if deleted.rows_affected() == 0 {
        return Err(AppError::not_found("time off", &input.id));
    }
    Ok(())
}

pub async fn holiday_list(
    pool: &SqlitePool,
    input: WorkspaceIdInput,
) -> Result<Vec<Holiday>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let rows = sqlx::query_as::<_, Holiday>(
        "SELECT id, workspace_id, date, name, created_at, updated_at
         FROM workspace_holidays WHERE workspace_id = ? ORDER BY date",
    )
    .bind(&input.workspace_id)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

/// Adds a holiday, or renames the one already on that date.
pub async fn holiday_save(pool: &SqlitePool, input: HolidaySaveInput) -> Result<Holiday, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let date = parse_date(&input.date)?.to_string();
    let name = input.name.trim();
    if name.is_empty() {
        return Err(AppError::required("holiday name"));
    }
    let id = format!("{}:{}", input.workspace_id, date);
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO workspace_holidays (id, workspace_id, date, name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at",
    )
    .bind(&id)
    .bind(&input.workspace_id)
    .bind(&date)
    .bind(name)
    .bind(&now)
    .bind(&now)
    .execute(pool)
    .await?;
    let row = sqlx::query_as::<_, Holiday>(
        "SELECT id, workspace_id, date, name, created_at, updated_at FROM workspace_holidays WHERE id = ?",
    )
    .bind(&id)
    .fetch_one(pool)
    .await?;
    Ok(row)
}

pub async fn holiday_delete(
    pool: &SqlitePool,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    let deleted = sqlx::query("DELETE FROM workspace_holidays WHERE id = ? AND workspace_id = ?")
        .bind(&input.id)
        .bind(&input.workspace_id)
        .execute(pool)
        .await?;
    if deleted.rows_affected() == 0 {
        return Err(AppError::not_found("holiday", &input.id));
    }
    Ok(())
}

pub async fn person_schedule_set(
    pool: &SqlitePool,
    input: PersonScheduleInput,
) -> Result<(), AppError> {
    ensure_person(pool, &input.workspace_id, &input.person_id).await?;
    match input.working_days {
        Some(days) => {
            let days = validate_days(&days)?;
            sqlx::query(
                "INSERT INTO person_work_schedules (id, workspace_id, working_days, updated_at)
                 VALUES (?, ?, ?, ?)
                 ON CONFLICT(id) DO UPDATE SET working_days = excluded.working_days,
                                               updated_at = excluded.updated_at",
            )
            .bind(&input.person_id)
            .bind(&input.workspace_id)
            .bind(serde_json::to_string(&days).unwrap_or_else(|_| "[]".to_owned()))
            .bind(Utc::now().to_rfc3339())
            .execute(pool)
            .await?;
        }
        None => {
            sqlx::query("DELETE FROM person_work_schedules WHERE id = ? AND workspace_id = ?")
                .bind(&input.person_id)
                .bind(&input.workspace_id)
                .execute(pool)
                .await?;
        }
    }
    Ok(())
}

/// Per person: working days in the period after holidays and time off, who
/// is away today, and their next time off.
pub async fn availability_overview(
    pool: &SqlitePool,
    input: AvailabilityOverviewInput,
) -> Result<AvailabilityOverview, AppError> {
    let workspace = ensure_workspace(pool, &input.workspace_id).await?;
    let tz = workspace.timezone.as_str();
    let start = parse_date(&timezone::local_date_ymd(&input.since, tz)?)?;
    let end = last_day_of_period(&input.until, tz, start)?;
    if end < start || (end - start).num_days() >= MAX_RANGE_DAYS {
        return Err(AppError::invalid("errors.invalid.timeOffRange"));
    }
    let today = parse_date(&timezone::local_date_ymd(&Utc::now().to_rfc3339(), tz)?)?;
    let workspace_days = workspace_working_days(pool, &input.workspace_id).await?;

    let holidays = sqlx::query_as::<_, Holiday>(
        "SELECT id, workspace_id, date, name, created_at, updated_at
         FROM workspace_holidays WHERE workspace_id = ? AND date BETWEEN ? AND ? ORDER BY date",
    )
    .bind(&input.workspace_id)
    .bind(start.to_string())
    .bind(end.to_string())
    .fetch_all(pool)
    .await?;
    let holiday_dates: Arc<HashSet<NaiveDate>> = Arc::new(
        holidays
            .iter()
            .filter_map(|holiday| parse_date(&holiday.date).ok())
            .collect(),
    );

    let people = sqlx::query_as::<_, (String, Option<String>)>(
        "SELECT p.id, s.working_days FROM people p
         LEFT JOIN person_work_schedules s ON s.id = p.id
         WHERE p.workspace_id = ? ORDER BY p.display_name",
    )
    .bind(&input.workspace_id)
    .fetch_all(pool)
    .await?;

    // Time off that touches the period or today or later.
    let earliest = start.min(today).to_string();
    let time_off = sqlx::query_as::<_, TimeOff>(
        "SELECT id, workspace_id, person_id, kind, start_date, end_date, note, created_at, updated_at
         FROM person_time_off WHERE workspace_id = ? AND end_date >= ?
         ORDER BY start_date",
    )
    .bind(&input.workspace_id)
    .bind(&earliest)
    .fetch_all(pool)
    .await?;
    let mut by_person: HashMap<&str, Vec<&TimeOff>> = HashMap::new();
    for entry in &time_off {
        by_person
            .entry(entry.person_id.as_str())
            .or_default()
            .push(entry);
    }

    let plans: HashMap<String, Vec<u32>> = sqlx::query_as::<_, (String, String)>(
        "SELECT id, remote_days FROM person_location_plans WHERE workspace_id = ?",
    )
    .bind(&input.workspace_id)
    .fetch_all(pool)
    .await?
    .into_iter()
    .filter_map(|(id, days)| Some((id, serde_json::from_str(&days).ok()?)))
    .collect();
    let locations = sqlx::query_as::<_, WorkLocation>(
        "SELECT * FROM person_work_locations WHERE workspace_id = ? AND end_date >= ?",
    )
    .bind(&input.workspace_id)
    .bind(&earliest)
    .fetch_all(pool)
    .await?;
    let hour_leave = sqlx::query_as::<_, HourLeave>(
        "SELECT * FROM person_hour_leave WHERE workspace_id = ? AND date BETWEEN ? AND ?",
    )
    .bind(&input.workspace_id)
    .bind(start.to_string())
    .bind(end.to_string())
    .fetch_all(pool)
    .await?;
    // Today can lie outside the period, whose holidays were loaded above.
    let today_is_holiday: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM workspace_holidays WHERE workspace_id = ? AND date = ?)",
    )
    .bind(&input.workspace_id)
    .bind(today.to_string())
    .fetch_one(pool)
    .await?;

    let today_key = today.to_string();
    let people = people
        .into_iter()
        .map(|(person_id, own_days)| {
            let own_days = own_days
                .and_then(|json| serde_json::from_str::<Vec<u32>>(&json).ok())
                .filter(|days| !days.is_empty());
            let entries = by_person
                .get(person_id.as_str())
                .cloned()
                .unwrap_or_default();
            let ranges: Vec<(NaiveDate, NaiveDate)> = entries
                .iter()
                .filter_map(|entry| {
                    Some((
                        parse_date(&entry.start_date).ok()?,
                        parse_date(&entry.end_date).ok()?,
                    ))
                })
                .collect();
            let calendar = WorkCalendar {
                working_days: own_days.clone().unwrap_or_else(|| workspace_days.clone()),
                holidays: holiday_dates.clone(),
                time_off: ranges,
            };
            let days = count_days(start, end, &calendar);
            let away_now = entries
                .iter()
                .filter(|entry| entry.start_date <= today_key && today_key <= entry.end_date)
                .max_by(|a, b| a.end_date.cmp(&b.end_date))
                .map(|entry| (*entry).clone());
            let next_time_off = entries
                .iter()
                .find(|entry| entry.start_date > today_key)
                .map(|entry| (*entry).clone());
            let remote_days = plans.get(&person_id).cloned();
            let locations: Vec<&WorkLocation> = locations
                .iter()
                .filter(|entry| entry.person_id == person_id)
                .collect();
            let (mut on_site, mut remote) = (0, 0);
            for day in start.iter_days().take_while(|day| *day <= end) {
                if !calendar.is_working_date(day) {
                    continue;
                }
                match location_on(day, remote_days.as_deref(), &locations) {
                    Some("remote") => remote += 1,
                    Some(_) => on_site += 1,
                    None => {}
                }
            }
            let location_today = (calendar.is_working_date(today) && !today_is_holiday)
                .then(|| location_on(today, remote_days.as_deref(), &locations))
                .flatten();
            let hour_leave_minutes = hour_leave
                .iter()
                .filter(|entry| entry.person_id == person_id)
                .filter(|entry| {
                    parse_date(&entry.date).is_ok_and(|date| calendar.is_working_date(date))
                })
                .map(HourLeave::minutes)
                .sum();
            PersonAvailability {
                person_id,
                working_days: own_days,
                days,
                away_now,
                next_time_off,
                remote_days,
                on_site,
                remote,
                location_today,
                hour_leave_minutes,
            }
        })
        .collect();

    Ok(AvailabilityOverview {
        start_date: start.to_string(),
        end_date: end.to_string(),
        today: today_key,
        workspace_working_days: workspace_days,
        holidays,
        people,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(value: &str) -> NaiveDate {
        NaiveDate::parse_from_str(value, "%Y-%m-%d").unwrap()
    }

    fn cal(
        days: &[u32],
        holidays: &[NaiveDate],
        time_off: &[(NaiveDate, NaiveDate)],
    ) -> WorkCalendar {
        WorkCalendar {
            working_days: days.to_vec(),
            holidays: Arc::new(holidays.iter().copied().collect()),
            time_off: time_off.to_vec(),
        }
    }

    // 2026-12-19 is a Saturday.
    const SAT_TO_WED: [u32; 5] = [6, 0, 1, 2, 3];

    #[test]
    fn counts_only_scheduled_days() {
        let counts = count_days(
            d("2026-12-19"),
            d("2026-12-25"),
            &cal(&SAT_TO_WED, &[], &[]),
        );
        assert_eq!(
            counts,
            DayCounts {
                scheduled: 5,
                holidays: 0,
                time_off: 0,
                available: 5
            }
        );
    }

    #[test]
    fn a_holiday_during_time_off_counts_as_a_holiday_and_overlaps_count_once() {
        let holidays = [d("2026-12-21")];
        let leave = [
            (d("2026-12-20"), d("2026-12-22")),
            (d("2026-12-21"), d("2026-12-23")),
        ];
        let counts = count_days(
            d("2026-12-19"),
            d("2026-12-25"),
            &cal(&SAT_TO_WED, &holidays, &leave),
        );
        assert_eq!(
            counts,
            DayCounts {
                scheduled: 5,
                holidays: 1,
                time_off: 3,
                available: 1
            }
        );
    }

    #[test]
    fn part_time_and_range_edges() {
        // Works Saturday and Sunday only; leave starts before the range.
        let counts = count_days(
            d("2026-12-20"),
            d("2026-12-27"),
            &cal(&[6, 0], &[], &[(d("2026-12-01"), d("2026-12-20"))]),
        );
        assert_eq!(
            counts,
            DayCounts {
                scheduled: 3,
                holidays: 0,
                time_off: 1,
                available: 2
            }
        );
    }

    #[test]
    fn rejects_bad_working_days() {
        assert!(validate_days(&[]).is_err());
        assert!(validate_days(&[7]).is_err());
        assert_eq!(validate_days(&[3, 1, 1]).unwrap(), vec![1, 3]);
    }
}
