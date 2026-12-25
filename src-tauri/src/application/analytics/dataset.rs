//! One scoped load of every record the reports read.
//!
//! SQL only pre-filters with a one-day margin (stored timestamps mix RFC 3339
//! spellings, so text comparison is unreliable at the edges). Exact period and
//! people scoping happens here on parsed instants. Child records are fetched
//! for the loaded ids only, and indexed by task for the metric code.

use chrono::{DateTime, Duration, NaiveDate, Utc};
use sqlx::{FromRow, SqlitePool};
use std::collections::{HashMap, HashSet};

use super::timeline::{StatusChange, TaskRowFacts, TaskTimeline, CANCELLED, COMPLETED};
use crate::application::workspace::ensure_workspace;
use crate::domain::types::Person;
use crate::domain::work_calendar::AvailabilityData;
use crate::error::AppError;

/// Who and when a report covers. `person_ids` wins over `team_id`; with
/// neither, the whole workspace is in scope.
#[derive(Debug, Clone)]
pub struct AnalyticsScope {
    pub workspace_id: String,
    pub period_start: DateTime<Utc>,
    pub period_end: DateTime<Utc>,
    pub team_id: Option<String>,
    pub person_ids: Option<Vec<String>>,
}

#[derive(Debug, Clone)]
pub struct TaskRecord {
    pub id: String,
    pub template_id: String,
    pub name: String,
    pub description: Option<String>,
    pub assignee_ids: Vec<String>,
    pub labels: Vec<String>,
    pub importance: String,
    pub outcome_visibility: String,
    pub execution_status: String,
    pub verification_status: String,
    pub created_at: DateTime<Utc>,
    pub start_at: Option<DateTime<Utc>>,
    /// Current planned date; `None` when cleared.
    pub due_at: Option<DateTime<Utc>>,
    /// First planned date.
    pub original_due_at: Option<DateTime<Utc>>,
    pub deadline_at: Option<DateTime<Utc>>,
    pub completed_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone)]
pub struct ReviewRecord {
    pub id: String,
    pub task_id: String,
    pub reviewer_id: Option<String>,
    pub reviewer_name: Option<String>,
    pub outcome: String,
    pub quality_score: Option<i64>,
    pub issue_flag: bool,
    pub notes: String,
    pub created_at: DateTime<Utc>,
    pub resolved_at: Option<DateTime<Utc>>,
    pub resolution_notes: Option<String>,
}

impl ReviewRecord {
    /// A review that asks for more work: flagged, or not a clean approval.
    pub fn is_flag(&self) -> bool {
        self.issue_flag || self.outcome == "needs_follow_up"
    }
}

#[derive(Debug, Clone)]
pub struct PostponementRecord {
    pub id: String,
    pub task_id: String,
    pub previous_due_at: Option<DateTime<Utc>>,
    pub new_due_at: Option<DateTime<Utc>>,
    pub reason: Option<String>,
    pub occurred_at: DateTime<Utc>,
}

#[derive(Debug, Clone)]
pub struct ObservationRecord {
    pub id: String,
    pub task_id: Option<String>,
    pub author_id: Option<String>,
    pub subject_id: Option<String>,
    pub title: String,
    pub detail: String,
    pub category: String,
    pub entry_kind: String,
    pub importance: String,
    pub created_at: DateTime<Utc>,
    pub resolved_at: Option<DateTime<Utc>>,
    pub resolution_notes: Option<String>,
}

#[derive(Debug, Clone)]
pub struct EvidenceRecord {
    pub id: String,
    pub task_id: Option<String>,
    pub observation_id: Option<String>,
    pub evidence_kind: String,
    pub title: Option<String>,
    pub original_name: String,
    pub mime_type: String,
    pub size_bytes: i64,
    pub relative_path: Option<String>,
    pub url: Option<String>,
    pub text_content: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone)]
pub struct FollowUpRecord {
    pub id: String,
    pub task_id: Option<String>,
    pub title: String,
    pub description: String,
    pub owner_type: String,
    pub assignee_id: Option<String>,
    pub due_at: Option<DateTime<Utc>>,
    pub status: String,
    pub priority: String,
    pub resolution_notes: Option<String>,
    pub resulting_task_id: Option<String>,
    pub completed_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: Option<DateTime<Utc>>,
}

impl FollowUpRecord {
    pub fn is_open(&self) -> bool {
        self.status == "open" || self.status == "in_progress"
    }
}

#[derive(Debug, Clone)]
pub struct FollowUpUpdateRecord {
    pub id: String,
    pub follow_up_id: String,
    pub author_id: Option<String>,
    pub notes: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone)]
pub struct JiraLinkRecord {
    pub task_id: String,
    pub issue_key: String,
    pub project_key: Option<String>,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub issue_type: Option<String>,
    pub parent_issue_key: Option<String>,
}

pub struct AnalyticsDataset {
    pub scope: AnalyticsScope,
    pub timezone: String,
    /// People the report is about.
    pub people: Vec<Person>,
    /// Every person in the workspace, for names of reviewers, authors, etc.
    pub people_by_id: HashMap<String, Person>,
    /// Tasks active at some point in the period and assigned within scope
    /// (all tasks, including unassigned ones, for a workspace-wide scope).
    pub tasks: Vec<TaskRecord>,
    /// Observations created in the period, plus problems still open at its start.
    pub observations: Vec<ObservationRecord>,
    /// Evidence attached to the loaded tasks or observations.
    pub evidence: Vec<EvidenceRecord>,
    /// Follow-ups open during the period or closed in it.
    pub follow_ups: Vec<FollowUpRecord>,
    /// Holidays, people's own working days, and time off in the workspace.
    pub availability: AvailabilityData,
    timelines: HashMap<String, TaskTimeline>,
    reviews_by_task: HashMap<String, Vec<ReviewRecord>>,
    postponements_by_task: HashMap<String, Vec<PostponementRecord>>,
    jira_by_task: HashMap<String, Vec<JiraLinkRecord>>,
    updates_by_follow_up: HashMap<String, Vec<FollowUpUpdateRecord>>,
}

impl AnalyticsDataset {
    pub fn timeline(&self, task_id: &str) -> Option<&TaskTimeline> {
        self.timelines.get(task_id)
    }

    /// Reviews of a task, oldest first.
    pub fn reviews(&self, task_id: &str) -> &[ReviewRecord] {
        self.reviews_by_task.get(task_id).map_or(&[], Vec::as_slice)
    }

    /// Postponements of a task, oldest first.
    pub fn postponements(&self, task_id: &str) -> &[PostponementRecord] {
        self.postponements_by_task
            .get(task_id)
            .map_or(&[], Vec::as_slice)
    }

    pub fn jira_links(&self, task_id: &str) -> &[JiraLinkRecord] {
        self.jira_by_task.get(task_id).map_or(&[], Vec::as_slice)
    }

    /// Updates on a follow-up, oldest first.
    pub fn follow_up_updates(&self, follow_up_id: &str) -> &[FollowUpUpdateRecord] {
        self.updates_by_follow_up
            .get(follow_up_id)
            .map_or(&[], Vec::as_slice)
    }

    pub fn tasks_for_person<'a>(
        &'a self,
        person_id: &'a str,
    ) -> impl Iterator<Item = &'a TaskRecord> + 'a {
        self.tasks
            .iter()
            .filter(move |task| task.assignee_ids.iter().any(|id| id == person_id))
    }

    /// People an observation is about: its subject, else the assignees of its task.
    pub fn observation_people<'a>(&'a self, observation: &'a ObservationRecord) -> Vec<&'a str> {
        if let Some(subject) = observation.subject_id.as_deref() {
            return vec![subject];
        }
        observation
            .task_id
            .as_deref()
            .and_then(|task_id| self.tasks.iter().find(|task| task.id == task_id))
            .map(|task| task.assignee_ids.iter().map(String::as_str).collect())
            .unwrap_or_default()
    }

    pub async fn load(pool: &SqlitePool, scope: AnalyticsScope) -> Result<Self, AppError> {
        ensure_workspace(pool, &scope.workspace_id).await?;
        crate::domain::validate_period(
            &scope.period_start.to_rfc3339(),
            &scope.period_end.to_rfc3339(),
        )?;
        let workspace_id = scope.workspace_id.clone();
        let ws = workspace_id.as_str();
        let (start, end) = (scope.period_start, scope.period_end);
        let loose_start = (start - Duration::days(1)).to_rfc3339();
        let loose_end = (end + Duration::days(1)).to_rfc3339();

        let timezone =
            sqlx::query_scalar::<_, String>("SELECT timezone FROM workspaces WHERE id = ?")
                .bind(ws)
                .fetch_one(pool)
                .await?;

        let all_people = sqlx::query_as::<_, Person>(
            "SELECT id, workspace_id, team_id, first_name, last_name, display_name, role, avatar_url, email, phone, date_of_birth, created_at
             FROM people WHERE workspace_id = ? ORDER BY display_name",
        )
        .bind(ws)
        .fetch_all(pool)
        .await?;
        let people: Vec<Person> = all_people
            .iter()
            .filter(|person| match (&scope.person_ids, &scope.team_id) {
                (Some(ids), _) => ids.contains(&person.id),
                (None, Some(team_id)) => person.team_id.as_deref() == Some(team_id.as_str()),
                (None, None) => true,
            })
            .cloned()
            .collect();
        let scoped_people: Option<HashSet<String>> = (scope.person_ids.is_some()
            || scope.team_id.is_some())
        .then(|| people.iter().map(|person| person.id.clone()).collect());

        // Tasks: open ones, plus closed ones touched near the period.
        let task_rows = sqlx::query_as::<_, TaskRow>(
            "SELECT ti.id, ti.template_id, tt.name, tt.description, ti.assignee_id, ti.assignee_ids,
                    ti.labels_json, ti.importance, ti.outcome_visibility, ti.execution_status,
                    ti.verification_status, ti.created_at, ti.start_at, ti.due_at, ti.original_due_at,
                    ti.deadline_at, ti.completed_at
             FROM task_instances ti
             JOIN task_templates tt ON tt.id = ti.template_id
             WHERE ti.workspace_id = ?
               AND ti.created_at < ?
               AND (ti.execution_status NOT IN ('completed', 'cancelled')
                    OR ti.completed_at >= ?
                    OR ti.updated_at >= ?)",
        )
        .bind(ws)
        .bind(&loose_end)
        .bind(&loose_start)
        .bind(&loose_start)
        .fetch_all(pool)
        .await?;
        let candidates: Vec<TaskRecord> = task_rows
            .into_iter()
            .filter_map(TaskRow::into_record)
            .filter(|task| match &scoped_people {
                Some(ids) => task.assignee_ids.iter().any(|id| ids.contains(id.as_str())),
                None => true,
            })
            .collect();
        let candidate_ids = json_ids(candidates.iter().map(|task| task.id.as_str()));

        let mut changes_by_task: HashMap<String, Vec<StatusChange>> = HashMap::new();
        for row in sqlx::query_as::<_, StatusEventRow>(
            "SELECT task_instance_id, from_execution_status, to_execution_status, occurred_at
             FROM task_events
             WHERE workspace_id = ? AND event_type = 'execution_status_changed'
               AND to_execution_status IS NOT NULL
               AND task_instance_id IN (SELECT value FROM json_each(?))",
        )
        .bind(ws)
        .bind(&candidate_ids)
        .fetch_all(pool)
        .await?
        {
            if let (Some(to), Some(at)) = (row.to_execution_status, parse(&row.occurred_at)) {
                changes_by_task
                    .entry(row.task_instance_id)
                    .or_default()
                    .push(StatusChange {
                        from: row.from_execution_status,
                        to,
                        at,
                    });
            }
        }

        let mut timelines = HashMap::new();
        let mut tasks = Vec::new();
        for task in candidates {
            let timeline = TaskTimeline::build(
                TaskRowFacts {
                    created_at: task.created_at,
                    current_status: &task.execution_status,
                    start_at: task.start_at,
                    completed_at: task.completed_at,
                },
                changes_by_task.remove(&task.id).unwrap_or_default(),
            );
            if active_in_period(&timeline, start, end) {
                timelines.insert(task.id.clone(), timeline);
                tasks.push(task);
            }
        }
        let task_ids = json_ids(tasks.iter().map(|task| task.id.as_str()));

        let mut reviews_by_task: HashMap<String, Vec<ReviewRecord>> = HashMap::new();
        for row in sqlx::query_as::<_, ReviewRow>(
            "SELECT r.id, r.task_instance_id, r.reviewer_person_id, p.display_name AS reviewer_name,
                    r.outcome, r.quality_score, r.issue_flag, r.notes, r.created_at,
                    r.resolved_at, r.resolution_notes
             FROM reviews r
             LEFT JOIN people p ON p.id = r.reviewer_person_id
             WHERE r.workspace_id = ? AND r.task_instance_id IN (SELECT value FROM json_each(?))",
        )
        .bind(ws)
        .bind(&task_ids)
        .fetch_all(pool)
        .await?
        {
            if let Some(record) = row.into_record() {
                reviews_by_task
                    .entry(record.task_id.clone())
                    .or_default()
                    .push(record);
            }
        }
        sort_grouped(&mut reviews_by_task, |review| review.created_at);

        let mut postponements_by_task: HashMap<String, Vec<PostponementRecord>> = HashMap::new();
        for row in sqlx::query_as::<_, PostponementRow>(
            "SELECT id, task_instance_id, previous_due_at, new_due_at, reason, occurred_at
             FROM postponement_events
             WHERE workspace_id = ? AND task_instance_id IN (SELECT value FROM json_each(?))",
        )
        .bind(ws)
        .bind(&task_ids)
        .fetch_all(pool)
        .await?
        {
            if let Some(occurred_at) = parse(&row.occurred_at) {
                postponements_by_task
                    .entry(row.task_instance_id.clone())
                    .or_default()
                    .push(PostponementRecord {
                        id: row.id,
                        task_id: row.task_instance_id,
                        previous_due_at: parse(&row.previous_due_at),
                        new_due_at: parse(&row.new_due_at),
                        reason: row.reason,
                        occurred_at,
                    });
            }
        }
        sort_grouped(&mut postponements_by_task, |event| event.occurred_at);

        let mut jira_by_task: HashMap<String, Vec<JiraLinkRecord>> = HashMap::new();
        for row in sqlx::query_as::<_, JiraLinkRow>(
            "SELECT tjl.task_instance_id, ji.issue_key, ji.project_key, ji.status, ji.priority,
                    ji.issue_type, ji.parent_issue_key
             FROM task_jira_links tjl
             JOIN jira_issues ji ON ji.id = tjl.jira_issue_id
             WHERE tjl.workspace_id = ? AND tjl.task_instance_id IN (SELECT value FROM json_each(?))
             ORDER BY ji.issue_key",
        )
        .bind(ws)
        .bind(&task_ids)
        .fetch_all(pool)
        .await?
        {
            jira_by_task
                .entry(row.task_instance_id.clone())
                .or_default()
                .push(JiraLinkRecord {
                    task_id: row.task_instance_id,
                    issue_key: row.issue_key,
                    project_key: row.project_key,
                    status: row.status,
                    priority: row.priority,
                    issue_type: row.issue_type,
                    parent_issue_key: row.parent_issue_key,
                });
        }

        let availability = load_availability(pool, ws).await?;

        let mut dataset = Self {
            availability,
            scope,
            timezone,
            people,
            people_by_id: all_people
                .into_iter()
                .map(|person| (person.id.clone(), person))
                .collect(),
            tasks,
            observations: Vec::new(),
            evidence: Vec::new(),
            follow_ups: Vec::new(),
            timelines,
            reviews_by_task,
            postponements_by_task,
            jira_by_task,
            updates_by_follow_up: HashMap::new(),
        };

        // Observations created in the period, plus problems still open at its start.
        let observations: Vec<ObservationRecord> = sqlx::query_as::<_, ObservationRow>(
            "SELECT id, task_instance_id, author_person_id, subject_person_id, title, detail, category,
                    entry_kind, importance, created_at, resolved_at, resolution_notes
             FROM observations
             WHERE workspace_id = ? AND created_at < ?
               AND (created_at >= ?
                    OR (entry_kind = 'problem' AND (resolved_at IS NULL OR resolved_at >= ?)))",
        )
        .bind(ws)
        .bind(&loose_end)
        .bind(&loose_start)
        .bind(&loose_start)
        .fetch_all(pool)
        .await?
        .into_iter()
        .filter_map(ObservationRow::into_record)
        .filter(|observation| {
            let created_in_period = observation.created_at >= start && observation.created_at < end;
            let open_problem_at_start = observation.entry_kind == "problem"
                && observation.created_at < start
                && observation.resolved_at.is_none_or(|resolved| resolved >= start);
            created_in_period || open_problem_at_start
        })
        .collect();
        dataset.observations = observations
            .into_iter()
            .filter(|observation| match &scoped_people {
                Some(ids) => dataset
                    .observation_people(observation)
                    .iter()
                    .any(|id| ids.contains(*id)),
                None => true,
            })
            .collect();
        let observation_ids = json_ids(dataset.observations.iter().map(|o| o.id.as_str()));

        dataset.evidence = sqlx::query_as::<_, EvidenceRow>(
            "SELECT id, task_instance_id, observation_id, evidence_kind, title, original_name,
                    mime_type, size_bytes, relative_path, url, text_content, created_at
             FROM evidence
             WHERE workspace_id = ?
               AND (task_instance_id IN (SELECT value FROM json_each(?))
                    OR observation_id IN (SELECT value FROM json_each(?)))
             ORDER BY created_at",
        )
        .bind(ws)
        .bind(&task_ids)
        .bind(&observation_ids)
        .fetch_all(pool)
        .await?
        .into_iter()
        .filter_map(EvidenceRow::into_record)
        .collect();

        // Follow-ups open during the period or closed in it.
        let loaded_task_ids: HashSet<&str> =
            dataset.tasks.iter().map(|task| task.id.as_str()).collect();
        let follow_ups: Vec<FollowUpRecord> = sqlx::query_as::<_, FollowUpRow>(
            "SELECT id, task_instance_id, title, description, owner_type, assignee_person_id, due_at,
                    status, priority, resolution_notes, resulting_task_instance_id, completed_at,
                    created_at, updated_at
             FROM follow_up_actions
             WHERE workspace_id = ? AND created_at < ?
               AND (status IN ('open', 'in_progress') OR completed_at >= ? OR updated_at >= ?)",
        )
        .bind(ws)
        .bind(&loose_end)
        .bind(&loose_start)
        .bind(&loose_start)
        .fetch_all(pool)
        .await?
        .into_iter()
        .filter_map(FollowUpRow::into_record)
        .filter(|follow_up| {
            if follow_up.created_at >= end {
                return false;
            }
            let closed_at = follow_up.completed_at.or(follow_up.updated_at);
            follow_up.is_open() || closed_at.is_some_and(|at| at >= start)
        })
        .filter(|follow_up| match &scoped_people {
            Some(ids) => {
                follow_up
                    .assignee_id
                    .as_deref()
                    .is_some_and(|id| ids.contains(id))
                    || follow_up
                        .task_id
                        .as_deref()
                        .is_some_and(|id| loaded_task_ids.contains(id))
            }
            None => true,
        })
        .collect();
        let follow_up_ids = json_ids(follow_ups.iter().map(|f| f.id.as_str()));
        dataset.follow_ups = follow_ups;

        for row in sqlx::query_as::<_, FollowUpUpdateRow>(
            "SELECT id, follow_up_action_id, author_person_id, notes, created_at
             FROM follow_up_updates
             WHERE workspace_id = ? AND follow_up_action_id IN (SELECT value FROM json_each(?))",
        )
        .bind(ws)
        .bind(&follow_up_ids)
        .fetch_all(pool)
        .await?
        {
            if let Some(created_at) = parse(&row.created_at) {
                dataset
                    .updates_by_follow_up
                    .entry(row.follow_up_action_id.clone())
                    .or_default()
                    .push(FollowUpUpdateRecord {
                        id: row.id,
                        follow_up_id: row.follow_up_action_id,
                        author_id: row.author_person_id,
                        notes: row.notes,
                        created_at,
                    });
            }
        }
        sort_grouped(&mut dataset.updates_by_follow_up, |update| {
            update.created_at
        });

        Ok(dataset)
    }
}

/// Active in `[start, end)`: created before the end and not closed before the start.
fn active_in_period(timeline: &TaskTimeline, start: DateTime<Utc>, end: DateTime<Utc>) -> bool {
    if timeline.created_at >= end {
        return false;
    }
    let closed_at = match timeline.current_status.as_str() {
        COMPLETED => timeline.completed_at,
        CANCELLED => timeline.cancelled_at,
        _ => None,
    };
    match (timeline.current_status.as_str(), closed_at) {
        (COMPLETED | CANCELLED, Some(closed_at)) => closed_at >= start,
        // Closed without a known time: keep it only if it was created in the period.
        (COMPLETED | CANCELLED, None) => timeline.created_at >= start,
        _ => true,
    }
}

/// Parses an RFC 3339 timestamp, or SQLite's `CURRENT_TIMESTAMP` form
/// (`YYYY-MM-DD HH:MM:SS`, UTC) used by column defaults. Blank is `None`.
fn parse(raw: &str) -> Option<DateTime<Utc>> {
    let raw = raw.trim();
    if raw.is_empty() {
        return None;
    }
    crate::domain::parse_due_at(raw).ok().or_else(|| {
        chrono::NaiveDateTime::parse_from_str(raw, "%Y-%m-%d %H:%M:%S")
            .ok()
            .map(|naive| naive.and_utc())
    })
}

fn parse_opt(raw: Option<&str>) -> Option<DateTime<Utc>> {
    raw.and_then(parse)
}

fn json_ids<'a>(ids: impl Iterator<Item = &'a str>) -> String {
    serde_json::to_string(&ids.collect::<Vec<_>>()).unwrap_or_else(|_| "[]".to_owned())
}

fn sort_grouped<T, K: Ord>(groups: &mut HashMap<String, Vec<T>>, key: impl Fn(&T) -> K) {
    for items in groups.values_mut() {
        items.sort_by_key(&key);
    }
}

#[derive(FromRow)]
struct TaskRow {
    id: String,
    template_id: String,
    name: String,
    description: Option<String>,
    assignee_id: Option<String>,
    assignee_ids: String,
    labels_json: String,
    importance: String,
    outcome_visibility: String,
    execution_status: String,
    verification_status: String,
    created_at: String,
    start_at: Option<String>,
    due_at: String,
    original_due_at: String,
    deadline_at: Option<String>,
    completed_at: Option<String>,
}

impl TaskRow {
    fn into_record(self) -> Option<TaskRecord> {
        Some(TaskRecord {
            created_at: parse(&self.created_at)?,
            assignee_ids: crate::domain::decode_assignee_ids(
                &self.assignee_ids,
                self.assignee_id.as_deref(),
            ),
            labels: serde_json::from_str(&self.labels_json).unwrap_or_default(),
            start_at: parse_opt(self.start_at.as_deref()),
            due_at: parse(&self.due_at),
            original_due_at: parse(&self.original_due_at),
            deadline_at: parse_opt(self.deadline_at.as_deref()),
            completed_at: parse_opt(self.completed_at.as_deref()),
            id: self.id,
            template_id: self.template_id,
            name: self.name,
            description: self.description,
            importance: self.importance,
            outcome_visibility: self.outcome_visibility,
            execution_status: self.execution_status,
            verification_status: self.verification_status,
        })
    }
}

#[derive(FromRow)]
struct StatusEventRow {
    task_instance_id: String,
    from_execution_status: Option<String>,
    to_execution_status: Option<String>,
    occurred_at: String,
}

#[derive(FromRow)]
struct ReviewRow {
    id: String,
    task_instance_id: String,
    reviewer_person_id: Option<String>,
    reviewer_name: Option<String>,
    outcome: String,
    quality_score: Option<i64>,
    issue_flag: i64,
    notes: String,
    created_at: String,
    resolved_at: Option<String>,
    resolution_notes: Option<String>,
}

impl ReviewRow {
    fn into_record(self) -> Option<ReviewRecord> {
        Some(ReviewRecord {
            created_at: parse(&self.created_at)?,
            resolved_at: parse_opt(self.resolved_at.as_deref()),
            id: self.id,
            task_id: self.task_instance_id,
            reviewer_id: self.reviewer_person_id,
            reviewer_name: self.reviewer_name,
            outcome: self.outcome,
            quality_score: self.quality_score,
            issue_flag: self.issue_flag != 0,
            notes: self.notes,
            resolution_notes: self.resolution_notes,
        })
    }
}

#[derive(FromRow)]
struct PostponementRow {
    id: String,
    task_instance_id: String,
    previous_due_at: String,
    new_due_at: String,
    reason: Option<String>,
    occurred_at: String,
}

#[derive(FromRow)]
struct JiraLinkRow {
    task_instance_id: String,
    issue_key: String,
    project_key: Option<String>,
    status: Option<String>,
    priority: Option<String>,
    issue_type: Option<String>,
    parent_issue_key: Option<String>,
}

#[derive(FromRow)]
struct ObservationRow {
    id: String,
    task_instance_id: Option<String>,
    author_person_id: Option<String>,
    subject_person_id: Option<String>,
    title: String,
    detail: String,
    category: String,
    entry_kind: String,
    importance: String,
    created_at: String,
    resolved_at: Option<String>,
    resolution_notes: Option<String>,
}

impl ObservationRow {
    fn into_record(self) -> Option<ObservationRecord> {
        Some(ObservationRecord {
            created_at: parse(&self.created_at)?,
            resolved_at: parse_opt(self.resolved_at.as_deref()),
            id: self.id,
            task_id: self.task_instance_id,
            author_id: self.author_person_id,
            subject_id: self.subject_person_id,
            title: self.title,
            detail: self.detail,
            category: self.category,
            entry_kind: self.entry_kind,
            importance: self.importance,
            resolution_notes: self.resolution_notes,
        })
    }
}

#[derive(FromRow)]
struct EvidenceRow {
    id: String,
    task_instance_id: Option<String>,
    observation_id: Option<String>,
    evidence_kind: String,
    title: Option<String>,
    original_name: String,
    mime_type: String,
    size_bytes: i64,
    relative_path: Option<String>,
    url: Option<String>,
    text_content: Option<String>,
    created_at: String,
}

impl EvidenceRow {
    fn into_record(self) -> Option<EvidenceRecord> {
        Some(EvidenceRecord {
            created_at: parse(&self.created_at)?,
            id: self.id,
            task_id: self.task_instance_id,
            observation_id: self.observation_id,
            evidence_kind: self.evidence_kind,
            title: self.title,
            original_name: self.original_name,
            mime_type: self.mime_type,
            size_bytes: self.size_bytes,
            relative_path: self.relative_path,
            url: self.url,
            text_content: self.text_content,
        })
    }
}

#[derive(FromRow)]
struct FollowUpRow {
    id: String,
    task_instance_id: Option<String>,
    title: String,
    description: String,
    owner_type: String,
    assignee_person_id: Option<String>,
    due_at: String,
    status: String,
    priority: String,
    resolution_notes: Option<String>,
    resulting_task_instance_id: Option<String>,
    completed_at: Option<String>,
    created_at: String,
    updated_at: String,
}

impl FollowUpRow {
    fn into_record(self) -> Option<FollowUpRecord> {
        Some(FollowUpRecord {
            created_at: parse(&self.created_at)?,
            due_at: parse(&self.due_at),
            completed_at: parse_opt(self.completed_at.as_deref()),
            updated_at: parse(&self.updated_at),
            id: self.id,
            task_id: self.task_instance_id,
            title: self.title,
            description: self.description,
            owner_type: self.owner_type,
            assignee_id: self.assignee_person_id,
            status: self.status,
            priority: self.priority,
            resolution_notes: self.resolution_notes,
            resulting_task_id: self.resulting_task_instance_id,
        })
    }
}

#[derive(FromRow)]
struct FollowUpUpdateRow {
    id: String,
    follow_up_action_id: String,
    author_person_id: Option<String>,
    notes: String,
    created_at: String,
}

/// Every holiday, own working-day schedule, and time-off entry of the
/// workspace. The tables are small, so the whole set is loaded.
async fn load_availability(pool: &SqlitePool, ws: &str) -> Result<AvailabilityData, AppError> {
    let date = |value: &str| NaiveDate::parse_from_str(value, "%Y-%m-%d").ok();
    let mut data = AvailabilityData::default();
    for (day,) in
        sqlx::query_as::<_, (String,)>("SELECT date FROM workspace_holidays WHERE workspace_id = ?")
            .bind(ws)
            .fetch_all(pool)
            .await?
    {
        data.holidays.extend(date(&day));
    }
    for (person_id, days) in sqlx::query_as::<_, (String, String)>(
        "SELECT id, working_days FROM person_work_schedules WHERE workspace_id = ?",
    )
    .bind(ws)
    .fetch_all(pool)
    .await?
    {
        if let Ok(days) = serde_json::from_str::<Vec<u32>>(&days) {
            if !days.is_empty() {
                data.working_days.insert(person_id, days);
            }
        }
    }
    for (person_id, start, end) in sqlx::query_as::<_, (String, String, String)>(
        "SELECT person_id, start_date, end_date FROM person_time_off WHERE workspace_id = ?",
    )
    .bind(ws)
    .fetch_all(pool)
    .await?
    {
        if let (Some(start), Some(end)) = (date(&start), date(&end)) {
            data.time_off
                .entry(person_id)
                .or_default()
                .push((start, end));
        }
    }
    Ok(data)
}
