//! Working-time arithmetic: durations within working
//! hours, and off-day/off-hours detection.

use chrono::{Duration, NaiveDate, Timelike};

pub(super) fn parse_time_str_to_minutes(s: &str) -> u32 {
    let mut parts = s.split(':');
    let h = parts
        .next()
        .and_then(|v| v.parse::<u32>().ok())
        .unwrap_or(9);
    let m = parts
        .next()
        .and_then(|v| v.parse::<u32>().ok())
        .unwrap_or(0);
    h.min(23) * 60 + m.min(59)
}

pub(super) fn check_completion_schedule(
    completed_at_iso: Option<&str>,
    timezone: &str,
    is_working: &dyn Fn(NaiveDate) -> bool,
    start_minute: u32,
    end_minute: u32,
    enabled: bool,
) -> (bool, bool) {
    if !enabled {
        return (false, false);
    }
    let comp_raw = match completed_at_iso {
        Some(s) => s,
        None => return (false, false),
    };
    let comp_utc = match crate::domain::parse_due_at(comp_raw) {
        Ok(dt) => dt,
        Err(_) => return (false, false),
    };
    let zone = match crate::domain::timezone::resolve_zone(timezone) {
        Ok(z) => z,
        Err(_) => return (false, false),
    };
    let local_comp = zone.local_from_utc(comp_utc);
    let end_minutes = local_comp.hour() * 60 + local_comp.minute();
    let is_off_day = !is_working(local_comp.date());
    let is_off_hours = end_minutes < start_minute || end_minutes >= end_minute;
    (is_off_day, is_off_hours)
}

pub(super) fn calculate_working_duration_minutes(
    start_iso: Option<&str>,
    end_iso: Option<&str>,
    timezone: &str,
    is_working: &dyn Fn(NaiveDate) -> bool,
    start_minute: u32,
    end_minute: u32,
    enabled: bool,
) -> (Option<i64>, bool, bool) {
    let start_raw = match start_iso {
        Some(s) => s,
        None => return (None, false, false),
    };
    let end_raw = match end_iso {
        Some(e) => e,
        None => return (None, false, false),
    };

    let start_utc = match crate::domain::parse_due_at(start_raw) {
        Ok(dt) => dt,
        Err(_) => return (None, false, false),
    };
    let end_utc = match crate::domain::parse_due_at(end_raw) {
        Ok(dt) => dt,
        Err(_) => return (None, false, false),
    };

    if end_utc <= start_utc {
        return (Some(0), false, false);
    }

    let total_calendar_minutes = (end_utc - start_utc).num_minutes();

    let zone = match crate::domain::timezone::resolve_zone(timezone) {
        Ok(z) => z,
        Err(_) => return (Some(total_calendar_minutes), false, false),
    };

    let local_start = zone.local_from_utc(start_utc);
    let local_end = zone.local_from_utc(end_utc);

    let end_minutes = local_end.hour() * 60 + local_end.minute();

    let is_off_day = enabled && !is_working(local_end.date());
    let is_off_hours = enabled && (end_minutes < start_minute || end_minutes >= end_minute);

    if !enabled {
        return (Some(total_calendar_minutes), false, false);
    }

    let mut curr_date = local_start.date();
    let end_date = local_end.date();
    let mut working_minutes: i64 = 0;
    let mut guard = 0;

    while curr_date <= end_date && guard < 366 {
        guard += 1;
        if is_working(curr_date) {
            let day_start = if curr_date == local_start.date() {
                local_start.hour() * 60 + local_start.minute()
            } else {
                0
            };
            let day_end = if curr_date == local_end.date() {
                local_end.hour() * 60 + local_end.minute()
            } else {
                1440
            };

            let overlap_start = day_start.max(start_minute);
            let overlap_end = day_end.min(end_minute);

            if overlap_end > overlap_start {
                working_minutes += (overlap_end - overlap_start) as i64;
            }
        }

        curr_date += Duration::days(1);
    }

    let final_minutes = if working_minutes > 0 {
        working_minutes
    } else if local_start.date() == local_end.date() {
        total_calendar_minutes.min((end_minute.saturating_sub(start_minute)).max(60) as i64)
    } else {
        0
    };

    (Some(final_minutes), is_off_day, is_off_hours)
}
