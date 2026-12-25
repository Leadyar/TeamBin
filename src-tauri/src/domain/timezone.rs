use chrono::{
    DateTime, Datelike, Duration, FixedOffset, Months, NaiveDate, NaiveDateTime, NaiveTime,
    TimeZone, Timelike, Utc,
};
use std::path::PathBuf;
use std::sync::Arc;

use crate::error::AppError;

#[derive(Debug, Clone)]
pub(crate) enum ResolvedZone {
    Fixed(i32),
    /// IANA rules, including the POSIX TZ footer that "slim" TZif files use
    /// for every transition after the last listed one.
    Rules(Arc<tz::TimeZone>),
}

fn parse_fixed_offset(value: &str) -> Option<i32> {
    let trimmed = value.trim();
    if matches!(trimmed, "UTC" | "Etc/UTC" | "Etc/GMT" | "GMT" | "Z") {
        return Some(0);
    }
    let sign = match trimmed.as_bytes().first().copied() {
        Some(b'+') => 1,
        Some(b'-') => -1,
        _ => return None,
    };
    let rest = &trimmed[1..];
    let (hours, mins) = if let Some((h, m)) = rest.split_once(':') {
        (h.parse::<i32>().ok()?, m.parse::<i32>().ok()?)
    } else if rest.len() == 4 {
        (
            rest[..2].parse::<i32>().ok()?,
            rest[2..].parse::<i32>().ok()?,
        )
    } else if rest.len() == 2 {
        (rest.parse::<i32>().ok()?, 0)
    } else {
        return None;
    };
    if hours > 14 || mins >= 60 {
        return None;
    }
    Some(sign * (hours * 3600 + mins * 60))
}

fn is_valid_iana_chars(timezone: &str) -> bool {
    timezone
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'_' | b'-' | b'+'))
}

fn find_zoneinfo_file(timezone: &str) -> Option<PathBuf> {
    if timezone.is_empty()
        || timezone.starts_with('/')
        || timezone.contains("..")
        || timezone.contains('\\')
        || !is_valid_iana_chars(timezone)
    {
        return None;
    }
    for base in ["/usr/share/zoneinfo", "/var/db/timezone/zoneinfo"] {
        let candidate = PathBuf::from(base).join(timezone);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn parse_tzif(bytes: &[u8]) -> Option<ResolvedZone> {
    tz::TimeZone::from_tz_data(bytes)
        .ok()
        .map(|zone| ResolvedZone::Rules(Arc::new(zone)))
}

pub(crate) fn resolve_zone(timezone: &str) -> Result<ResolvedZone, AppError> {
    let trimmed = timezone.trim();
    if trimmed.is_empty() {
        return Err(AppError::invalid("errors.invalid.timezoneRequired"));
    }
    if let Some(offset) = parse_fixed_offset(trimmed) {
        return Ok(ResolvedZone::Fixed(offset));
    }
    if let Some(path) = find_zoneinfo_file(trimmed) {
        let bytes = std::fs::read(&path).map_err(|err| AppError::Path(err.to_string()))?;
        return parse_tzif(&bytes)
            .ok_or_else(|| AppError::InvalidInput(format!("invalid timezone data for {trimmed}")));
    }
    // Windows has no zoneinfo folder and Android packs it into one file, so
    // fall back to the IANA database bundled with the app.
    if is_valid_iana_chars(trimmed) {
        if let Some(bytes) = tzdb_data::find_raw(trimmed.as_bytes()) {
            return parse_tzif(bytes).ok_or_else(|| {
                AppError::InvalidInput(format!("invalid timezone data for {trimmed}"))
            });
        }
    }
    Err(AppError::InvalidInput(format!(
        "unsupported or unknown IANA timezone: {trimmed}"
    )))
}

pub fn validate_timezone(timezone: &str) -> Result<String, AppError> {
    let trimmed = timezone.trim();
    let _ = resolve_zone(trimmed)?;
    Ok(trimmed.to_owned())
}

fn utc_offset_or_zero(offset: i32) -> FixedOffset {
    FixedOffset::east_opt(offset).unwrap_or_else(|| FixedOffset::east_opt(0).unwrap())
}

fn parse_rfc3339_utc(raw: &str, err_msg: &str) -> Result<DateTime<Utc>, AppError> {
    DateTime::parse_from_rfc3339(raw)
        .map(|dt| dt.with_timezone(&Utc))
        .map_err(|_| AppError::InvalidInput(err_msg.to_owned()))
}

fn advance_local_by_recurrence(
    local: NaiveDateTime,
    recurrence_type: &str,
    recurrence_rule: Option<&str>,
    one_time_as_daily: bool,
) -> Result<Option<NaiveDateTime>, AppError> {
    match recurrence_type {
        "one_time" if one_time_as_daily => Ok(Some(local + Duration::days(1))),
        "one_time" => Ok(None),
        "daily" => Ok(Some(local + Duration::days(1))),
        "weekly" => Ok(Some(local + Duration::days(7))),
        "monthly" => local
            .checked_add_months(Months::new(1))
            .map(Some)
            .ok_or_else(|| AppError::invalid("errors.invalid.recurrenceOverflow")),
        "custom" => {
            let rule = recurrence_rule
                .ok_or_else(|| AppError::invalid("errors.invalid.recurrenceDays"))?;
            let days = rule
                .strip_prefix("days:")
                .and_then(|value| value.parse::<i64>().ok())
                .ok_or_else(|| AppError::invalid("errors.invalid.recurrenceRule"))?;
            Ok(Some(local + Duration::days(days)))
        }
        _ => Err(AppError::InvalidInput(
            "unsupported recurrence type".to_owned(),
        )),
    }
}

impl ResolvedZone {
    fn offset_at_utc(&self, utc_ts: i64) -> i32 {
        match self {
            Self::Fixed(offset) => *offset,
            Self::Rules(zone) => zone
                .find_local_time_type(utc_ts)
                .map(|kind| kind.ut_offset())
                .unwrap_or(0),
        }
    }

    pub(crate) fn utc_from_local(&self, local: NaiveDateTime) -> DateTime<Utc> {
        let approx_ts = local.and_utc().timestamp();
        // Two-pass fixed-point resolution handles DST boundary transitions cleanly.
        let mut offset = self.offset_at_utc(approx_ts);
        let candidate_ts = approx_ts - offset as i64;
        let refined = self.offset_at_utc(candidate_ts);
        if refined != offset {
            offset = refined;
        }
        let fixed = utc_offset_or_zero(offset);
        fixed
            .from_local_datetime(&local)
            .earliest()
            .map(|dt| dt.with_timezone(&Utc))
            .unwrap_or_else(|| DateTime::from_timestamp(approx_ts - offset as i64, 0).unwrap())
    }

    pub(crate) fn local_from_utc(&self, utc: DateTime<Utc>) -> NaiveDateTime {
        let offset = self.offset_at_utc(utc.timestamp());
        let fixed = utc_offset_or_zero(offset);
        utc.with_timezone(&fixed).naive_local()
    }
}

pub fn next_due_at_in_timezone(
    current_utc: &str,
    timezone: &str,
    recurrence_type: &str,
    recurrence_rule: Option<&str>,
) -> Result<Option<String>, AppError> {
    let current = parse_rfc3339_utc(current_utc, "due dates must be RFC 3339 timestamps")?;
    let zone = resolve_zone(timezone)?;
    let local = zone.local_from_utc(current);
    let Some(next_local) =
        advance_local_by_recurrence(local, recurrence_type, recurrence_rule, false)?
    else {
        return Ok(None);
    };
    Ok(Some(zone.utc_from_local(next_local).to_rfc3339()))
}

pub fn period_bounds_in_timezone(
    start_utc: &str,
    timezone: &str,
    recurrence_type: &str,
    recurrence_rule: Option<&str>,
) -> Result<(String, String), AppError> {
    let start = parse_rfc3339_utc(start_utc, "period start must be RFC 3339")?;
    let zone = resolve_zone(timezone)?;
    let local_start_date = zone.local_from_utc(start).date();
    let local_start = NaiveDateTime::new(
        local_start_date,
        NaiveTime::from_hms_opt(0, 0, 0).expect("valid midnight"),
    );
    let local_end =
        advance_local_by_recurrence(local_start, recurrence_type, recurrence_rule, true)?
            .expect("one_time_as_daily always returns Some");
    Ok((
        zone.utc_from_local(local_start).to_rfc3339(),
        zone.utc_from_local(local_end).to_rfc3339(),
    ))
}

#[allow(dead_code)]
pub fn local_date_ymd(utc_iso: &str, timezone: &str) -> Result<String, AppError> {
    let dt = DateTime::parse_from_rfc3339(utc_iso)
        .map(|v| v.with_timezone(&Utc))
        .map_err(|_| AppError::invalid("errors.invalid.timestamp"))?;
    let zone = resolve_zone(timezone)?;
    let local = zone.local_from_utc(dt);
    Ok(format!(
        "{:04}-{:02}-{:02}",
        local.year(),
        local.month(),
        local.day()
    ))
}

#[allow(dead_code)]
pub fn local_date_to_utc_start(ymd: &str, timezone: &str) -> Result<String, AppError> {
    let date = NaiveDate::parse_from_str(ymd.trim(), "%Y-%m-%d")
        .map_err(|_| AppError::invalid("errors.invalid.dateFormat"))?;
    let zone = resolve_zone(timezone)?;
    let local = NaiveDateTime::new(date, NaiveTime::from_hms_opt(0, 0, 0).unwrap());
    let utc = zone.utc_from_local(local);
    let _ = utc.hour();
    Ok(utc.to_rfc3339())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_common_iana_and_offset_timezones() {
        assert_eq!(validate_timezone("UTC").unwrap(), "UTC");
        assert_eq!(validate_timezone("+03:30").unwrap(), "+03:30");
        assert!(validate_timezone("../etc/passwd").is_err());
        assert!(validate_timezone("Not/A_Real_Timezone_12345").is_err());
    }

    #[test]
    fn bundled_zone_data_matches_the_real_offset() {
        // The fallback used where the OS has no zoneinfo folder (Windows,
        // Android) must give Tehran's real offset, not UTC.
        let bytes = tzdb_data::find_raw(b"Asia/Tehran").expect("bundled zone");
        let zone = parse_tzif(bytes).expect("parsable TZif");
        let utc = DateTime::parse_from_rfc3339("2026-12-18T21:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        assert_eq!(zone.local_from_utc(utc).date().to_string(), "2026-12-19");
        assert_eq!(
            local_date_ymd("2026-12-18T21:00:00Z", "Asia/Tehran").unwrap(),
            "2026-12-19"
        );
    }

    #[test]
    fn bundled_zone_data_agrees_with_the_system_database() {
        for name in [
            "America/New_York",
            "Europe/Berlin",
            "Asia/Tehran",
            "Australia/Sydney",
        ] {
            let Some(path) = find_zoneinfo_file(name) else {
                continue;
            };
            let system = parse_tzif(&std::fs::read(path).unwrap()).unwrap();
            let bundled = parse_tzif(tzdb_data::find_raw(name.as_bytes()).unwrap()).unwrap();
            for at in [
                "2026-01-15T12:00:00Z",
                "2026-07-15T12:00:00Z",
                "2030-03-31T01:30:00Z",
            ] {
                let utc = DateTime::parse_from_rfc3339(at)
                    .unwrap()
                    .with_timezone(&Utc);
                assert_eq!(
                    system.local_from_utc(utc),
                    bundled.local_from_utc(utc),
                    "{name} at {at}"
                );
            }
        }
    }

    #[test]
    fn preserves_local_wall_clock_time_across_dst_when_zoneinfo_exists() {
        if find_zoneinfo_file("America/New_York").is_none() {
            return;
        }
        // 2026-03-08 is US spring-forward day (02:00 EST -> 03:00 EDT).
        // 09:00 EST on 2026-03-07 is 14:00Z; next day at 09:00 EDT is 13:00Z!
        let next =
            next_due_at_in_timezone("2026-03-07T14:00:00Z", "America/New_York", "daily", None)
                .unwrap()
                .unwrap();
        assert_eq!(next, "2026-03-08T13:00:00+00:00");
    }

    #[test]
    fn computes_local_period_bounds_in_offset_timezone() {
        let (start, end) =
            period_bounds_in_timezone("2026-01-01T21:00:00Z", "+03:30", "daily", None).unwrap();
        // 2026-01-01T21:00:00Z is 2026-01-02 00:30 local in +03:30, so local midnight is 2026-01-01T20:30:00Z
        assert_eq!(start, "2026-01-01T20:30:00+00:00");
        assert_eq!(end, "2026-01-02T20:30:00+00:00");
    }
}
