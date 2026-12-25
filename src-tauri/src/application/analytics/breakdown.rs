//! Team and label breakdowns of the weekly report.
//!
//! Both count all work in scope, like the summary, regardless of the list
//! filters. A task counts for every team that has one of its assignees, and
//! for one label only: its first, so label rows add up to the summary.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};

use super::personal::{Report, TaskFacts};
use super::weekly::WeeklyRisk;
use crate::domain::importance_rank;
use crate::domain::types::PersonalKpiPersonSummary;

/// One team's output and load. `team_id` is `None` for people without a
/// team, unassigned work, and blockers nobody in scope owns.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeeklyTeamRow {
    pub team_id: Option<String>,
    pub name: String,
    pub people: i64,
    pub created: i64,
    pub delivered: i64,
    pub delivered_points: i64,
    pub on_time: i64,
    pub on_time_sample: i64,
    /// Open at the as-of instant.
    pub in_flight: i64,
    pub overdue: i64,
    pub blockers: i64,
    pub high_blockers: i64,
}

/// Work under one label. An empty label means tasks without one.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeeklyLabelRow {
    pub label: String,
    pub created: i64,
    pub delivered: i64,
    pub delivered_points: i64,
    pub cancelled: i64,
    pub in_flight: i64,
    pub overdue: i64,
}

/// The label a task is grouped under: its first, or empty.
pub(super) fn primary_label(labels: &[String]) -> String {
    labels.first().cloned().unwrap_or_default()
}

/// The team of a person, if they have one.
pub(super) fn team_of(report: &Report<'_>, person_id: &str) -> Option<String> {
    report
        .data
        .people_by_id
        .get(person_id)
        .and_then(|person| person.team_id.clone())
}

pub(super) fn team_rows(
    report: &Report<'_>,
    facts: &[TaskFacts<'_>],
    people: &[PersonalKpiPersonSummary],
    risks: &[WeeklyRisk],
    team_names: &HashMap<String, String>,
) -> Vec<WeeklyTeamRow> {
    let mut rows: BTreeMap<Option<String>, WeeklyTeamRow> = BTreeMap::new();
    let row = |key: &Option<String>| -> WeeklyTeamRow {
        WeeklyTeamRow {
            team_id: key.clone(),
            name: key
                .as_ref()
                .and_then(|id| team_names.get(id).cloned())
                .unwrap_or_default(),
            ..WeeklyTeamRow::default()
        }
    };
    // Teams of the people in scope; other teams' members only share tasks.
    for person in &report.data.people {
        let key = person.team_id.clone();
        rows.entry(key.clone()).or_insert_with(|| row(&key)).people += 1;
    }
    let listed: HashSet<Option<String>> = rows.keys().cloned().collect();
    let keys_of = |person_ids: &mut dyn Iterator<Item = &str>| -> HashSet<Option<String>> {
        let keys: HashSet<Option<String>> = person_ids
            .map(|id| team_of(report, id))
            .filter(|key| listed.contains(key))
            .collect();
        if keys.is_empty() {
            HashSet::from([None])
        } else {
            keys
        }
    };

    for f in facts {
        let in_flight = f.timeline.is_open_at(report.as_of);
        for key in keys_of(&mut f.task.assignee_ids.iter().map(String::as_str)) {
            let entry = rows.entry(key.clone()).or_insert_with(|| row(&key));
            entry.created += i64::from(f.activity.created);
            entry.in_flight += i64::from(in_flight);
            entry.overdue += i64::from(f.overdue);
            if f.activity.completed {
                entry.delivered += 1;
                entry.delivered_points += importance_rank(&f.task.importance);
                entry.on_time += i64::from(f.on_time == Some(true));
                entry.on_time_sample += i64::from(f.on_time.is_some());
            }
        }
    }

    for risk in risks {
        let mut owners = people
            .iter()
            .filter(|p| {
                p.blockers
                    .iter()
                    .any(|b| b.kind == risk.blocker.kind && b.source_id == risk.blocker.source_id)
            })
            .map(|p| p.person_id.as_str());
        for key in keys_of(&mut owners) {
            let entry = rows.entry(key.clone()).or_insert_with(|| row(&key));
            entry.blockers += 1;
            entry.high_blockers += i64::from(risk.blocker.severity == "high");
        }
    }

    let mut rows: Vec<WeeklyTeamRow> = rows
        .into_values()
        .filter(|r| r.team_id.is_some() || *r != row(&None))
        .collect();
    rows.sort_by(|a, b| {
        a.team_id
            .is_none()
            .cmp(&b.team_id.is_none())
            .then(a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    rows
}

pub(super) fn label_rows(report: &Report<'_>, facts: &[TaskFacts<'_>]) -> Vec<WeeklyLabelRow> {
    let mut rows: BTreeMap<String, WeeklyLabelRow> = BTreeMap::new();
    for f in facts {
        let label = primary_label(&f.task.labels);
        let entry = rows.entry(label.clone()).or_insert_with(|| WeeklyLabelRow {
            label,
            ..WeeklyLabelRow::default()
        });
        entry.created += i64::from(f.activity.created);
        entry.cancelled += i64::from(f.activity.cancelled);
        entry.in_flight += i64::from(f.timeline.is_open_at(report.as_of));
        entry.overdue += i64::from(f.overdue);
        if f.activity.completed {
            entry.delivered += 1;
            entry.delivered_points += importance_rank(&f.task.importance);
        }
    }
    let mut rows: Vec<WeeklyLabelRow> = rows
        .into_values()
        .filter(|r| r.created + r.delivered + r.cancelled + r.in_flight > 0)
        .collect();
    // Busiest first; tasks without a label last.
    rows.sort_by(|a, b| {
        a.label
            .is_empty()
            .cmp(&b.label.is_empty())
            .then((b.delivered + b.in_flight).cmp(&(a.delivered + a.in_flight)))
            .then(a.label.cmp(&b.label))
    });
    rows
}
