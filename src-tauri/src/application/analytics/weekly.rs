//! The weekly report: what a team lead sends the CTO.
//!
//! Built from the same dataset, task facts, and per-person summaries as the
//! personal report, so the two never disagree. Sections: summary, delivered
//! work (grouped by label and Jira epic), current work (by status and by
//! person), slipped work, reviews, follow-ups, risks and blockers, problems
//! and recognitions, the team table, next week's plan, and KPIs.
//!
//! The importance and visibility filters shape the task and observation lists
//! only; the summary and the team table always count all work, and the number
//! of filtered-out items is recorded.

use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, SqlitePool};
use std::collections::{BTreeMap, HashMap, HashSet};

use super::blockers::{detect_unowned_blockers, follow_up_open_at, BlockerContext, UnownedBy};
use super::breakdown::{label_rows, team_of, team_rows, WeeklyLabelRow, WeeklyTeamRow};
use super::dataset::{AnalyticsDataset, ObservationRecord};
use super::flow::{team_flow, WeeklyFlow};
use super::metrics::{
    commitment_at, currently_due_at, effective_commitment_at, effective_due_at, flag_resolved_at,
    median, moved, percentile,
};
use super::personal::{in_period, Report, TaskFacts};
use super::timeline::{BLOCKED, IN_PROGRESS, PENDING, READY_FOR_DEPLOY, READY_FOR_QA};
use crate::domain::importance_rank;
use crate::domain::types::{PersonalBlocker, PersonalKpiPersonSummary, StageTimeSummary};
use crate::error::AppError;

/// Snapshot layout: 2 = sectioned report, 3 adds `flow` (inputs and outputs
/// by date range).
pub const WEEKLY_SCHEMA_VERSION: i64 = 3;

/// Methodology keys, translated by the frontend (`analytics.weeklyReport.methodology`).
const METHODOLOGY: [&str; 8] = [
    "scope",
    "flow",
    "groups",
    "on_time",
    "current_work",
    "blockers",
    "filters",
    "reviews",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeeklyTask {
    pub task_id: String,
    pub name: String,
    pub status: String,
    pub importance: String,
    pub outcome_visibility: String,
    pub labels: Vec<String>,
    pub assignee_names: Vec<String>,
    pub jira_keys: Vec<String>,
    pub jira_parent_key: Option<String>,
    pub commitment_at: Option<String>,
    /// The commitment on-time is measured against, when a day off moved it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effective_commitment_at: Option<String>,
    pub due_at: Option<String>,
    /// The due date overdue is measured against, when a day off moved it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effective_due_at: Option<String>,
    pub started_at: Option<String>,
    pub completed_at: Option<String>,
    /// When the status the task had at the as-of instant began.
    pub status_since: Option<String>,
    pub on_time: Option<bool>,
    pub slip_minutes: Option<i64>,
    pub overdue: bool,
    /// Postponements recorded during the period, with their reasons.
    pub postponement_count: i64,
    pub postponement_reasons: Vec<String>,
    /// Working minutes from start to completion.
    pub cycle_minutes: Option<i64>,
    pub latest_review_outcome: Option<String>,
    pub average_rating: Option<f64>,
    pub open_flag: bool,
    pub evidence_count: i64,
}

/// Tasks sharing a label, Jira epic, or status. An empty key means none.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeeklyGroup {
    pub key: String,
    pub count: i64,
    /// Importance-weighted points (critical 4 … low 1).
    pub points: i64,
    pub task_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeeklyPersonLoad {
    pub person_id: String,
    pub name: String,
    #[serde(default)]
    pub team_id: Option<String>,
    #[serde(default)]
    pub team_name: Option<String>,
    pub pending: i64,
    pub in_progress: i64,
    #[serde(default)]
    pub ready_for_qa: i64,
    pub ready_for_deploy: i64,
    #[serde(default)]
    pub blocked: i64,
    pub overdue: i64,
    pub task_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeeklyPersonRow {
    pub person_id: String,
    pub name: String,
    #[serde(default)]
    pub team_id: Option<String>,
    #[serde(default)]
    pub team_name: Option<String>,
    pub assigned: i64,
    pub completed: i64,
    pub on_time: i64,
    pub on_time_sample: i64,
    pub carried_over: i64,
    pub wip: i64,
    pub overdue: i64,
    pub blockers: i64,
    pub high_blockers: i64,
    pub reviews: i64,
    pub average_rating: Option<f64>,
    pub overall_score: Option<f64>,
    pub overall_confidence: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeeklyReview {
    pub review_id: String,
    pub task_id: String,
    pub task_name: String,
    pub assignee_names: Vec<String>,
    pub reviewer_name: Option<String>,
    pub outcome: String,
    pub rating: Option<i64>,
    pub issue_flag: bool,
    pub notes: String,
    pub created_at: String,
    /// When a flagged review stopped blocking (resolution or later approval).
    pub resolved_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeeklyFollowUp {
    pub id: String,
    pub title: String,
    pub owner_type: String,
    pub assignee_name: Option<String>,
    pub task_name: Option<String>,
    pub due_at: Option<String>,
    pub status: String,
    pub priority: String,
    pub overdue: bool,
    pub closed_in_period: bool,
    pub completed_at: Option<String>,
    pub latest_update: Option<String>,
    pub latest_update_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeeklyRisk {
    #[serde(flatten)]
    pub blocker: PersonalBlocker,
    pub person_names: Vec<String>,
    /// Who answers for it: `people` (named in `personNames`, in scope or
    /// not), `unassigned`, or `self` (the lead's own follow-up).
    #[serde(default = "people_owner")]
    pub owner_kind: String,
}

fn people_owner() -> String {
    "people".to_owned()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeeklyObservation {
    pub id: String,
    pub title: String,
    pub detail: String,
    pub importance: String,
    pub subject_names: Vec<String>,
    pub task_name: Option<String>,
    pub resolved: bool,
    pub created_at: String,
    pub resolved_at: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeeklySummary {
    pub delivered_count: i64,
    pub delivered_points: i64,
    pub on_time_count: i64,
    pub on_time_sample: i64,
    pub created_count: i64,
    pub cancelled_count: i64,
    pub carried_over_count: i64,
    pub pending_count: i64,
    pub in_progress_count: i64,
    #[serde(default)]
    pub ready_for_qa_count: i64,
    pub ready_for_deploy_count: i64,
    #[serde(default)]
    pub blocked_count: i64,
    pub overdue_count: i64,
    pub postponed_task_count: i64,
    pub postponement_count: i64,
    pub blocker_count: i64,
    pub high_blocker_count: i64,
    pub review_count: i64,
    pub first_pass_count: i64,
    pub first_pass_sample: i64,
    pub average_rating: Option<f64>,
    pub open_flag_count: i64,
    pub follow_ups_open: i64,
    pub follow_ups_overdue: i64,
    pub follow_ups_closed: i64,
    pub problems_new: i64,
    pub problems_open: i64,
    pub problems_resolved: i64,
    pub recognition_count: i64,
    pub cycle_time_median_minutes: Option<f64>,
    pub cycle_time_p85_minutes: Option<f64>,
    /// Median time in each stage. Empty in older saved reports.
    #[serde(default)]
    pub stages: Vec<StageTimeSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeeklyReport {
    pub schema_version: i64,
    pub report_name: String,
    pub period_start: String,
    pub period_end: String,
    pub as_of: String,
    pub locale: String,
    pub team_id: Option<String>,
    pub team_name: Option<String>,
    pub min_importance: String,
    pub include_non_observable: bool,
    /// Tasks and observations left out of the lists by the filters.
    pub excluded_count: i64,
    pub summary: WeeklySummary,
    /// Inputs and outputs by date range; empty in version 2 snapshots.
    #[serde(default)]
    pub flow: WeeklyFlow,
    /// Output and load by team; empty before version 3.
    #[serde(default)]
    pub teams: Vec<WeeklyTeamRow>,
    /// Work by first label; empty before version 3.
    #[serde(default)]
    pub labels: Vec<WeeklyLabelRow>,
    pub delivered: Vec<WeeklyTask>,
    pub delivered_by_label: Vec<WeeklyGroup>,
    pub delivered_by_epic: Vec<WeeklyGroup>,
    pub current_work: Vec<WeeklyTask>,
    pub current_by_status: Vec<WeeklyGroup>,
    pub current_by_person: Vec<WeeklyPersonLoad>,
    pub slipped: Vec<WeeklyTask>,
    pub next_week: Vec<WeeklyTask>,
    pub reviews: Vec<WeeklyReview>,
    pub follow_ups: Vec<WeeklyFollowUp>,
    pub risks: Vec<WeeklyRisk>,
    pub problems: Vec<WeeklyObservation>,
    pub recognitions: Vec<WeeklyObservation>,
    pub team: Vec<WeeklyPersonRow>,
    pub kpis: Vec<serde_json::Value>,
    pub methodology: Vec<String>,
    pub source: String,
}

/// Report options beyond the shared dataset and task facts.
pub(super) struct WeeklyOptions {
    pub name: String,
    pub locale: String,
    pub team_name: Option<String>,
    /// Every team of the workspace by id, for team rows and person rows.
    pub team_names: HashMap<String, String>,
    pub min_importance: String,
    pub include_non_observable: bool,
    pub kpis: Vec<serde_json::Value>,
}

/// A review in the period, possibly on a task completed before it (such
/// tasks are outside the dataset, so reviews are loaded separately).
#[derive(FromRow)]
struct ReviewRow {
    id: String,
    task_instance_id: String,
    task_name: String,
    assignee_id: Option<String>,
    assignee_ids: Option<String>,
    reviewer_name: Option<String>,
    outcome: String,
    quality_score: Option<i64>,
    issue_flag: i64,
    notes: String,
    created_at: String,
    resolved_at: Option<String>,
}

impl ReviewRow {
    fn assignee_ids(&self) -> Vec<String> {
        let mut ids: Vec<String> = self
            .assignee_ids
            .as_deref()
            .and_then(|raw| serde_json::from_str(raw).ok())
            .unwrap_or_default();
        if ids.is_empty() {
            ids.extend(self.assignee_id.clone());
        }
        ids
    }
}

fn parse(raw: &str) -> Option<DateTime<Utc>> {
    crate::domain::parse_due_at(raw).ok()
}

fn rfc(at: Option<DateTime<Utc>>) -> Option<String> {
    at.map(|at| at.to_rfc3339())
}

/// Reviews created in the period on tasks assigned to someone in scope (any
/// task for a workspace-wide report), oldest first.
pub(super) async fn load_period_reviews(
    pool: &SqlitePool,
    data: &AnalyticsDataset,
) -> Result<Vec<WeeklyReview>, AppError> {
    let start = data.scope.period_start;
    let end = data.scope.period_end;
    let rows = sqlx::query_as::<_, ReviewRow>(
        "SELECT r.id, r.task_instance_id, tt.name AS task_name, ti.assignee_id, ti.assignee_ids,
                p.display_name AS reviewer_name, r.outcome, r.quality_score, r.issue_flag,
                r.notes, r.created_at, r.resolved_at
         FROM reviews r
         JOIN task_instances ti ON ti.id = r.task_instance_id
         JOIN task_templates tt ON tt.id = ti.template_id
         LEFT JOIN people p ON p.id = r.reviewer_person_id
         WHERE r.workspace_id = ? AND r.created_at >= ? AND r.created_at < ?
         ORDER BY r.created_at",
    )
    .bind(&data.scope.workspace_id)
    .bind((start - Duration::days(1)).to_rfc3339())
    .bind((end + Duration::days(1)).to_rfc3339())
    .fetch_all(pool)
    .await?;

    let scoped = data.scope.person_ids.is_some() || data.scope.team_id.is_some();
    let people: HashSet<&str> = data.people.iter().map(|p| p.id.as_str()).collect();
    let names = |ids: &[String]| -> Vec<String> {
        ids.iter()
            .filter_map(|id| data.people_by_id.get(id))
            .map(|p| p.display_name.clone())
            .collect()
    };
    let mut reviews = Vec::new();
    for row in rows {
        let Some(created_at) = parse(&row.created_at).filter(|at| in_period(*at, start, end))
        else {
            continue;
        };
        let assignees = row.assignee_ids();
        if scoped && !assignees.iter().any(|id| people.contains(id.as_str())) {
            continue;
        }
        // Later clean approvals resolve a flag too; the dataset holds every
        // review of in-scope tasks, which covers the common case.
        let is_flag = row.issue_flag != 0 || row.outcome == "needs_follow_up";
        let resolved_at = row.resolved_at.as_deref().and_then(parse).or_else(|| {
            is_flag
                .then(|| {
                    let task_reviews: Vec<_> = data.reviews(&row.task_instance_id).iter().collect();
                    task_reviews
                        .iter()
                        .find(|r| r.id == row.id)
                        .and_then(|flag| flag_resolved_at(flag, &task_reviews))
                })
                .flatten()
        });
        reviews.push(WeeklyReview {
            assignee_names: names(&assignees),
            review_id: row.id,
            task_id: row.task_instance_id,
            task_name: row.task_name,
            reviewer_name: row.reviewer_name,
            outcome: row.outcome,
            rating: row.quality_score,
            issue_flag: row.issue_flag != 0,
            notes: row.notes,
            created_at: created_at.to_rfc3339(),
            resolved_at: rfc(resolved_at),
        });
    }
    Ok(reviews)
}

struct Builder<'r, 'a> {
    report: &'r Report<'a>,
    data: &'a AnalyticsDataset,
    min_rank: i64,
    include_non_observable: bool,
}

impl<'a> Builder<'_, 'a> {
    fn names(&self, ids: &[String]) -> Vec<String> {
        ids.iter()
            .filter_map(|id| self.data.people_by_id.get(id))
            .map(|p| p.display_name.clone())
            .collect()
    }

    fn passes_filter(&self, f: &TaskFacts<'_>) -> bool {
        importance_rank(&f.task.importance) >= self.min_rank
            && (self.include_non_observable || f.task.outcome_visibility != "non_observable")
    }

    fn task(&self, f: &TaskFacts<'_>) -> WeeklyTask {
        let task = f.task;
        let (start, end, as_of) = (self.report.start, self.report.end, self.report.as_of);
        let postponements: Vec<_> = self
            .data
            .postponements(&task.id)
            .iter()
            .filter(|p| in_period(p.occurred_at, start, end))
            .collect();
        let reviews: Vec<_> = self
            .data
            .reviews(&task.id)
            .iter()
            .filter(|r| r.created_at < as_of)
            .collect();
        let ratings: Vec<i64> = reviews.iter().filter_map(|r| r.quality_score).collect();
        let jira = self.data.jira_links(&task.id);
        WeeklyTask {
            task_id: task.id.clone(),
            name: task.name.clone(),
            status: f
                .status
                .map_or(task.execution_status.as_str(), |(status, _)| status)
                .to_owned(),
            importance: task.importance.clone(),
            outcome_visibility: task.outcome_visibility.clone(),
            labels: task.labels.clone(),
            assignee_names: self.names(&task.assignee_ids),
            jira_keys: jira.iter().map(|link| link.issue_key.clone()).collect(),
            jira_parent_key: jira.iter().find_map(|link| link.parent_issue_key.clone()),
            commitment_at: rfc(commitment_at(task)),
            effective_commitment_at: moved(
                commitment_at(task),
                effective_commitment_at(&self.report.schedule, task),
            ),
            due_at: rfc(currently_due_at(task)),
            effective_due_at: moved(
                currently_due_at(task),
                effective_due_at(&self.report.schedule, task),
            ),
            started_at: rfc(f.timeline.started_at),
            completed_at: rfc(f.timeline.completed_at),
            status_since: f.status.map(|(_, since)| since.to_rfc3339()),
            on_time: f.on_time,
            slip_minutes: super::metrics::slip_minutes(&self.report.schedule, task, f.timeline),
            overdue: f.overdue,
            postponement_count: postponements.len() as i64,
            postponement_reasons: postponements
                .iter()
                .filter_map(|p| p.reason.as_deref().map(str::trim))
                .filter(|reason| !reason.is_empty())
                .map(str::to_owned)
                .collect(),
            cycle_minutes: f.total_minutes,
            latest_review_outcome: reviews.last().map(|r| r.outcome.clone()),
            average_rating: (!ratings.is_empty())
                .then(|| ratings.iter().sum::<i64>() as f64 / ratings.len() as f64),
            open_flag: reviews
                .iter()
                .filter(|r| r.is_flag())
                .any(|flag| flag_resolved_at(flag, &reviews).is_none_or(|at| at > as_of)),
            evidence_count: self
                .data
                .evidence
                .iter()
                .filter(|e| e.task_id.as_deref() == Some(task.id.as_str()) && e.created_at < as_of)
                .count() as i64,
        }
    }

    fn observation(&self, o: &ObservationRecord) -> WeeklyObservation {
        let as_of = self.report.as_of;
        WeeklyObservation {
            id: o.id.clone(),
            title: o.title.clone(),
            detail: o.detail.clone(),
            importance: o.importance.clone(),
            subject_names: self
                .data
                .observation_people(o)
                .iter()
                .filter_map(|id| self.data.people_by_id.get(*id))
                .map(|p| p.display_name.clone())
                .collect(),
            task_name: o
                .task_id
                .as_deref()
                .and_then(|id| self.data.tasks.iter().find(|t| t.id == id))
                .map(|t| t.name.clone()),
            resolved: o.resolved_at.is_some_and(|at| at <= as_of),
            created_at: o.created_at.to_rfc3339(),
            resolved_at: rfc(o.resolved_at),
        }
    }
}

fn group<'t>(tasks: impl Iterator<Item = (&'t WeeklyTask, Vec<String>)>) -> Vec<WeeklyGroup> {
    let mut groups: BTreeMap<String, WeeklyGroup> = BTreeMap::new();
    for (task, keys) in tasks {
        for key in keys {
            let entry = groups.entry(key.clone()).or_insert_with(|| WeeklyGroup {
                key,
                count: 0,
                points: 0,
                task_ids: Vec::new(),
            });
            entry.count += 1;
            entry.points += importance_rank(&task.importance);
            entry.task_ids.push(task.task_id.clone());
        }
    }
    let mut groups: Vec<WeeklyGroup> = groups.into_values().collect();
    // Largest first; the "none" group (empty key) last.
    groups.sort_by(|a, b| {
        a.key
            .is_empty()
            .cmp(&b.key.is_empty())
            .then(b.points.cmp(&a.points))
            .then(a.key.cmp(&b.key))
    });
    groups
}

fn status_rank(status: &str) -> u8 {
    match status {
        BLOCKED => 0,
        READY_FOR_DEPLOY => 1,
        READY_FOR_QA => 2,
        IN_PROGRESS => 3,
        PENDING => 4,
        _ => 5,
    }
}

/// Builds the weekly report from loaded facts. `people` are the per-person
/// summaries of the same report, which carry blockers and scorecards.
pub(super) fn build_weekly_report(
    report: &Report<'_>,
    facts: &[TaskFacts<'_>],
    people: &[PersonalKpiPersonSummary],
    reviews: Vec<WeeklyReview>,
    options: WeeklyOptions,
) -> WeeklyReport {
    let data = report.data;
    let (start, end, as_of) = (report.start, report.end, report.as_of);
    let builder = Builder {
        report,
        data,
        min_rank: importance_rank(&options.min_importance),
        include_non_observable: options.include_non_observable,
    };
    let team_name_of =
        |team_id: Option<&str>| team_id.and_then(|id| options.team_names.get(id).cloned());
    let mut excluded_count = facts.iter().filter(|f| !builder.passes_filter(f)).count() as i64;
    let listed: Vec<&TaskFacts<'_>> = facts.iter().filter(|f| builder.passes_filter(f)).collect();
    let by_urgency = |a: &WeeklyTask, b: &WeeklyTask| {
        importance_rank(&b.importance)
            .cmp(&importance_rank(&a.importance))
            .then(a.due_at.cmp(&b.due_at))
            .then(a.name.cmp(&b.name))
    };

    // Delivered.
    let mut delivered: Vec<WeeklyTask> = listed
        .iter()
        .filter(|f| f.activity.completed)
        .map(|f| builder.task(f))
        .collect();
    delivered.sort_by(|a, b| {
        importance_rank(&b.importance)
            .cmp(&importance_rank(&a.importance))
            .then(b.completed_at.cmp(&a.completed_at))
    });
    let delivered_by_label = group(delivered.iter().map(|t| {
        let keys = if t.labels.is_empty() {
            vec![String::new()]
        } else {
            t.labels.clone()
        };
        (t, keys)
    }));
    let delivered_by_epic = group(
        delivered
            .iter()
            .map(|t| (t, vec![t.jira_parent_key.clone().unwrap_or_default()])),
    );

    // Current work: open at the as-of instant.
    let mut current_work: Vec<WeeklyTask> = listed
        .iter()
        .filter(|f| f.timeline.is_open_at(as_of))
        .map(|f| builder.task(f))
        .collect();
    current_work.sort_by(|a, b| {
        status_rank(&a.status)
            .cmp(&status_rank(&b.status))
            .then_with(|| by_urgency(a, b))
    });
    let current_by_status = group(current_work.iter().map(|t| (t, vec![t.status.clone()])));
    let current_by_person: Vec<WeeklyPersonLoad> = data
        .people
        .iter()
        .filter_map(|person| {
            let mine: Vec<&WeeklyTask> = current_work
                .iter()
                .filter(|t| {
                    listed
                        .iter()
                        .any(|f| f.task.id == t.task_id && f.task.assignee_ids.contains(&person.id))
                })
                .collect();
            (!mine.is_empty()).then(|| WeeklyPersonLoad {
                person_id: person.id.clone(),
                name: person.display_name.clone(),
                team_id: person.team_id.clone(),
                team_name: team_name_of(person.team_id.as_deref()),
                pending: mine.iter().filter(|t| t.status == PENDING).count() as i64,
                in_progress: mine.iter().filter(|t| t.status == IN_PROGRESS).count() as i64,
                ready_for_qa: mine.iter().filter(|t| t.status == READY_FOR_QA).count() as i64,
                ready_for_deploy: mine.iter().filter(|t| t.status == READY_FOR_DEPLOY).count()
                    as i64,
                blocked: mine.iter().filter(|t| t.status == BLOCKED).count() as i64,
                overdue: mine.iter().filter(|t| t.overdue).count() as i64,
                task_ids: mine.iter().map(|t| t.task_id.clone()).collect(),
            })
        })
        .collect();

    // Slipped: late deliveries, postponements in the period, overdue open work.
    let mut slipped: Vec<WeeklyTask> = listed
        .iter()
        .filter(|f| {
            (f.activity.completed && f.on_time == Some(false))
                || f.postponements_in_period > 0
                || f.overdue
        })
        .map(|f| builder.task(f))
        .collect();
    slipped.sort_by(|a, b| {
        b.slip_minutes
            .cmp(&a.slip_minutes)
            .then_with(|| by_urgency(a, b))
    });

    // Next week: open work due in the seven days after the period.
    let horizon = end + Duration::days(7);
    let mut next_week: Vec<WeeklyTask> = listed
        .iter()
        .filter(|f| f.timeline.is_open_at(as_of))
        .filter(|f| currently_due_at(f.task).is_some_and(|due| due >= end && due < horizon))
        .map(|f| builder.task(f))
        .collect();
    next_week.sort_by(|a, b| a.due_at.cmp(&b.due_at).then(a.name.cmp(&b.name)));

    // Follow-ups open during the period or closed in it.
    let task_name = |id: &str| {
        data.tasks
            .iter()
            .find(|t| t.id == id)
            .map(|t| t.name.clone())
    };
    let mut follow_ups: Vec<WeeklyFollowUp> = data
        .follow_ups
        .iter()
        .map(|f| {
            let latest = data
                .follow_up_updates(&f.id)
                .iter()
                .rfind(|u| u.created_at < as_of);
            let open = follow_up_open_at(f, as_of);
            WeeklyFollowUp {
                id: f.id.clone(),
                title: f.title.clone(),
                owner_type: f.owner_type.clone(),
                assignee_name: f
                    .assignee_id
                    .as_deref()
                    .and_then(|id| data.people_by_id.get(id))
                    .map(|p| p.display_name.clone()),
                task_name: f.task_id.as_deref().and_then(task_name),
                due_at: rfc(f.due_at),
                status: f.status.clone(),
                priority: f.priority.clone(),
                overdue: open && f.due_at.is_some_and(|due| due < as_of),
                closed_in_period: f.status == "completed"
                    && f.completed_at.is_some_and(|at| in_period(at, start, end)),
                completed_at: rfc(f.completed_at),
                latest_update: latest.map(|u| u.notes.clone()),
                latest_update_at: latest.map(|u| u.created_at.to_rfc3339()),
            }
        })
        .collect();
    follow_ups.sort_by(|a, b| {
        b.overdue
            .cmp(&a.overdue)
            .then(a.closed_in_period.cmp(&b.closed_in_period))
            .then(a.due_at.cmp(&b.due_at))
    });

    // Risks: every person's blockers, merged when people share one.
    let mut risks: Vec<WeeklyRisk> = Vec::new();
    for person in people {
        for blocker in &person.blockers {
            match risks.iter_mut().find(|r| {
                r.blocker.kind == blocker.kind && r.blocker.source_id == blocker.source_id
            }) {
                Some(risk) => risk.person_names.push(person.display_name.clone()),
                None => risks.push(WeeklyRisk {
                    blocker: blocker.clone(),
                    person_names: vec![person.display_name.clone()],
                    owner_kind: people_owner(),
                }),
            }
        }
    }
    // Blockers nobody in scope owns: unassigned tasks, problems naming no one,
    // and follow-ups of the lead or of people outside the team.
    let in_scope: HashSet<&str> = people.iter().map(|p| p.person_id.as_str()).collect();
    let blocker_ctx = BlockerContext {
        data,
        schedule: &report.schedule,
        person_id: None,
        thresholds: &report.thresholds,
        as_of,
    };
    for unowned in detect_unowned_blockers(&blocker_ctx, &in_scope) {
        if risks.iter().any(|r| {
            r.blocker.kind == unowned.blocker.kind
                && r.blocker.source_id == unowned.blocker.source_id
        }) {
            continue;
        }
        let (owner_kind, person_names) = match unowned.owner {
            UnownedBy::Nobody => ("unassigned", Vec::new()),
            UnownedBy::Lead => ("self", Vec::new()),
            UnownedBy::Others(ids) => ("people", builder.names(&ids)),
        };
        risks.push(WeeklyRisk {
            blocker: unowned.blocker,
            person_names,
            owner_kind: owner_kind.to_owned(),
        });
    }
    let severity = |s: &str| match s {
        "high" => 0,
        "medium" => 1,
        _ => 2,
    };
    risks.sort_by(|a, b| {
        severity(&a.blocker.severity)
            .cmp(&severity(&b.blocker.severity))
            .then(b.blocker.age_minutes.cmp(&a.blocker.age_minutes))
    });

    // Problems and recognitions.
    let observation_passes =
        |o: &ObservationRecord| importance_rank(&o.importance) >= builder.min_rank;
    let problems_known: Vec<&ObservationRecord> = data
        .observations
        .iter()
        .filter(|o| o.entry_kind == "problem" && o.created_at < as_of)
        .collect();
    let mut problems = Vec::new();
    let mut recognitions = Vec::new();
    for o in &data.observations {
        let shown = (o.entry_kind == "problem" && o.created_at < as_of)
            || (o.entry_kind == "recognition" && in_period(o.created_at, start, end));
        if !shown {
            continue;
        }
        if !observation_passes(o) {
            excluded_count += 1;
            continue;
        }
        if o.entry_kind == "problem" {
            problems.push(builder.observation(o));
        } else {
            recognitions.push(builder.observation(o));
        }
    }
    problems.sort_by(|a, b| {
        a.resolved
            .cmp(&b.resolved)
            .then(b.created_at.cmp(&a.created_at))
    });

    // Team table, from the same per-person summaries as the personal report.
    let team: Vec<WeeklyPersonRow> = people
        .iter()
        .map(|p| WeeklyPersonRow {
            person_id: p.person_id.clone(),
            name: p.display_name.clone(),
            team_id: team_of(report, &p.person_id),
            team_name: team_name_of(team_of(report, &p.person_id).as_deref()),
            assigned: p.assigned_count,
            completed: p.completed_count,
            on_time: p.on_time_count,
            on_time_sample: p.on_time_sample,
            carried_over: p.flow.carried_over_count,
            wip: p.flow.wip_count,
            overdue: p.flow.overdue_open_count,
            blockers: p.blockers.len() as i64,
            high_blockers: p.blockers.iter().filter(|b| b.severity == "high").count() as i64,
            reviews: p.review_count,
            average_rating: p.average_quality_score,
            overall_score: p.scorecard.overall,
            overall_confidence: p.scorecard.overall_confidence.clone(),
        })
        .collect();

    let teams = team_rows(report, facts, people, &risks, &options.team_names);
    let labels = label_rows(report, facts);

    // Summary over all work in scope, regardless of the list filters.
    let completed: Vec<&TaskFacts<'_>> = facts.iter().filter(|f| f.activity.completed).collect();
    let cycle_times: Vec<i64> = completed.iter().filter_map(|f| f.total_minutes).collect();
    let open_at = |status: &str| facts.iter().filter(|f| f.status_is(status)).count() as i64;
    let first_reviews: Vec<&WeeklyReview> = {
        let mut seen = HashSet::new();
        reviews
            .iter()
            .filter(|r| {
                data.reviews(&r.task_id)
                    .first()
                    .is_none_or(|first| first.id == r.review_id)
            })
            .filter(|r| seen.insert(r.task_id.clone()))
            .collect()
    };
    let ratings: Vec<i64> = reviews.iter().filter_map(|r| r.rating).collect();
    let review_times: Vec<DateTime<Utc>> = reviews
        .iter()
        .filter_map(|r| parse(&r.created_at))
        .collect();
    // Calendar weeks start on Saturday for Jalali (Persian) reports.
    let week_starts_on = if options.locale == "fa" { 6 } else { 0 };
    let flow = team_flow(
        data,
        facts,
        &review_times,
        (start, end, as_of),
        week_starts_on,
    );
    let summary = WeeklySummary {
        delivered_count: completed.len() as i64,
        delivered_points: completed
            .iter()
            .map(|f| importance_rank(&f.task.importance))
            .sum(),
        on_time_count: completed.iter().filter(|f| f.on_time == Some(true)).count() as i64,
        on_time_sample: completed.iter().filter(|f| f.on_time.is_some()).count() as i64,
        created_count: facts.iter().filter(|f| f.activity.created).count() as i64,
        cancelled_count: facts.iter().filter(|f| f.activity.cancelled).count() as i64,
        carried_over_count: facts.iter().filter(|f| f.activity.carried_over).count() as i64,
        pending_count: open_at(PENDING),
        in_progress_count: open_at(IN_PROGRESS),
        ready_for_qa_count: open_at(READY_FOR_QA),
        ready_for_deploy_count: open_at(READY_FOR_DEPLOY),
        blocked_count: open_at(BLOCKED),
        overdue_count: facts.iter().filter(|f| f.overdue).count() as i64,
        postponed_task_count: facts
            .iter()
            .filter(|f| f.postponements_in_period > 0)
            .count() as i64,
        postponement_count: facts.iter().map(|f| f.postponements_in_period as i64).sum(),
        blocker_count: risks.len() as i64,
        high_blocker_count: risks
            .iter()
            .filter(|r| r.blocker.severity == "high")
            .count() as i64,
        review_count: reviews.len() as i64,
        first_pass_count: first_reviews
            .iter()
            .filter(|r| r.outcome == "approved" && !r.issue_flag)
            .count() as i64,
        first_pass_sample: first_reviews.len() as i64,
        average_rating: (!ratings.is_empty())
            .then(|| ratings.iter().sum::<i64>() as f64 / ratings.len() as f64),
        open_flag_count: reviews
            .iter()
            .filter(|r| r.issue_flag || r.outcome == "needs_follow_up")
            .filter(|r| {
                r.resolved_at
                    .as_deref()
                    .and_then(parse)
                    .is_none_or(|at| at > as_of)
            })
            .count() as i64,
        follow_ups_open: follow_ups
            .iter()
            .filter(|f| f.status == "open" || f.status == "in_progress")
            .count() as i64,
        follow_ups_overdue: follow_ups.iter().filter(|f| f.overdue).count() as i64,
        follow_ups_closed: follow_ups.iter().filter(|f| f.closed_in_period).count() as i64,
        problems_new: problems_known
            .iter()
            .filter(|o| in_period(o.created_at, start, end))
            .count() as i64,
        problems_open: problems_known
            .iter()
            .filter(|o| o.resolved_at.is_none_or(|at| at > as_of))
            .count() as i64,
        problems_resolved: problems_known
            .iter()
            .filter(|o| o.resolved_at.is_some_and(|at| in_period(at, start, end)))
            .count() as i64,
        recognition_count: data
            .observations
            .iter()
            .filter(|o| o.entry_kind == "recognition" && in_period(o.created_at, start, end))
            .count() as i64,
        cycle_time_median_minutes: median(&cycle_times),
        cycle_time_p85_minutes: percentile(&cycle_times, 85.0),
        stages: report.stage_summaries(&completed),
    };

    WeeklyReport {
        schema_version: WEEKLY_SCHEMA_VERSION,
        report_name: options.name,
        period_start: start.to_rfc3339(),
        period_end: end.to_rfc3339(),
        as_of: as_of.to_rfc3339(),
        locale: options.locale,
        team_id: data.scope.team_id.clone(),
        team_name: options.team_name,
        min_importance: options.min_importance,
        include_non_observable: options.include_non_observable,
        excluded_count,
        summary,
        flow,
        teams,
        labels,
        delivered,
        delivered_by_label,
        delivered_by_epic,
        current_work,
        current_by_status,
        current_by_person,
        slipped,
        next_week,
        reviews,
        follow_ups,
        risks,
        problems,
        recognitions,
        team,
        kpis: options.kpis,
        methodology: METHODOLOGY.iter().map(|k| (*k).to_owned()).collect(),
        source: "TeamBin-owned SQLite records".to_owned(),
    }
}
