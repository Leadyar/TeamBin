//! Which local dates a person works: their working weekdays (their own, or
//! the workspace's), minus workspace holidays and their time off. One rule
//! for the availability overview and for every measured working time.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use chrono::{Datelike, NaiveDate};

/// Sunday = 0.
pub fn weekday(date: NaiveDate) -> u32 {
    date.weekday().num_days_from_sunday()
}

#[derive(Debug, Clone, Default)]
pub struct WorkCalendar {
    /// Weekdays, Sunday = 0.
    pub working_days: Vec<u32>,
    pub holidays: Arc<HashSet<NaiveDate>>,
    /// Inclusive local date ranges.
    pub time_off: Vec<(NaiveDate, NaiveDate)>,
}

impl WorkCalendar {
    pub fn is_scheduled(&self, date: NaiveDate) -> bool {
        self.working_days.contains(&weekday(date))
    }

    pub fn is_holiday(&self, date: NaiveDate) -> bool {
        self.holidays.contains(&date)
    }

    pub fn is_on_time_off(&self, date: NaiveDate) -> bool {
        self.time_off
            .iter()
            .any(|(start, end)| *start <= date && date <= *end)
    }

    /// A scheduled day that is neither a holiday nor time off.
    pub fn is_working_date(&self, date: NaiveDate) -> bool {
        self.is_scheduled(date) && !self.is_holiday(date) && !self.is_on_time_off(date)
    }
}

/// Availability records of a workspace, as loaded for reports.
#[derive(Debug, Clone, Default)]
pub struct AvailabilityData {
    pub holidays: HashSet<NaiveDate>,
    /// People with their own working days.
    pub working_days: HashMap<String, Vec<u32>>,
    pub time_off: HashMap<String, Vec<(NaiveDate, NaiveDate)>>,
}
