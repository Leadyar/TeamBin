//! Repairs the stage times that older versions made up.
//!
//! A missing time used to be copied: the start from the creation or the
//! completion, the release handoff from the start or the completion, and every
//! stage left empty in a form was put five minutes after the one before. The
//! repair finds exactly those copies and takes the real times from Jira. What
//! Jira does not know becomes empty, and any other time stays as it is.
//!
//! [`time_repair_preview`] only reads. It returns the plan it showed, and
//! [`time_repair_apply`] writes that plan and nothing else.

use std::collections::{BTreeMap, HashMap, HashSet};

use chrono::{DateTime, Duration, Utc};
use futures::StreamExt;
use sqlx::SqlitePool;
use uuid::Uuid;

use super::history::{parse, same_time, IssueHistory, LocalMove};
use super::status_mapping::{load_status_mappings, map_jira_status_with_mappings};
use super::{is_jira_issue_not_found, open_jira_client, parse_jira_iso_to_utc, safe_jira_error};
use crate::application::analytics::dataset::{AnalyticsDataset, AnalyticsScope};
use crate::application::analytics::metrics::{median, StageMinutes, WorkingSchedule};
use crate::application::analytics::timeline::{
    StatusChange, TaskRowFacts, TaskTimeline, COMPLETED, IN_PROGRESS, READY_FOR_DEPLOY,
    READY_FOR_QA,
};
use crate::application::analytics::workspace_schedule;
use crate::error::AppError;
use crate::infrastructure::credentials::CredentialStore;
use crate::infrastructure::jira::{JiraClient, JiraError};

/// The gap older forms put between two stages.
const FORM_STEP: Duration = Duration::minutes(5);
/// Issues loaded from Jira at the same time.
const PARALLEL_REQUESTS: usize = 4;

/// The times and working minutes of a task, before or after the repair.
#[derive(serde::Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TaskStageTimes {
    pub start_at: Option<String>,
    pub completed_at: Option<String>,
    pub waiting: Option<i64>,
    pub development: Option<i64>,
    pub testing: Option<i64>,
    pub release: Option<i64>,
}

#[derive(serde::Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TimeRepairTask {
    pub task_id: String,
    pub name: String,
    pub issue_key: Option<String>,
    pub before: TaskStageTimes,
    pub after: TaskStageTimes,
    /// Jira has a testing or release handoff that contradicts a time recorded
    /// in TeamBin. The recorded time stays.
    pub has_conflict: bool,
}

/// One stage over all completed tasks, before and after the repair.
#[derive(serde::Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TimeRepairStage {
    pub stage: String,
    pub median_before: Option<f64>,
    pub measured_before: i64,
    pub median_after: Option<f64>,
    pub measured_after: i64,
}

#[derive(serde::Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TimeRepairPreview {
    pub id: String,
    pub checked_count: i64,
    pub stages: Vec<TimeRepairStage>,
    pub tasks: Vec<TimeRepairTask>,
    /// Open tasks whose status changed in Jira since the last sync.
    pub needs_sync_keys: Vec<String>,
    /// Issues Jira did not return. Their tasks are left alone.
    pub unavailable_keys: Vec<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimeRepairApplyInput {
    pub workspace_id: String,
    /// The preview that was approved.
    pub repair_id: String,
    /// Tasks of the preview to leave as they are.
    #[serde(default)]
    pub skip_task_ids: Vec<String>,
}

#[derive(serde::Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TimeRepairResult {
    pub repaired_count: i64,
    /// Tasks that changed after the preview, which were left alone.
    pub changed_since_count: i64,
}

/// What an approved preview will write.
pub struct TimeRepairPlan {
    pub id: String,
    pub workspace_id: String,
    tasks: Vec<PlannedRepair>,
}

struct PlannedRepair {
    task_id: String,
    found: TaskState,
    repair: Repair,
    /// The Jira issue id and its history, for the moves to import.
    issue: Option<(String, IssueHistory)>,
}

/// Everything the repair of a task was based on.
#[derive(Debug, Clone, PartialEq)]
struct TaskState {
    status: String,
    start_at: Option<DateTime<Utc>>,
    completed_at: Option<DateTime<Utc>>,
    /// Status events are append-only, so their ids identify their content.
    event_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq)]
struct Repair {
    start_at: Option<DateTime<Utc>>,
    completed_at: Option<DateTime<Utc>>,
    remove_event_ids: Vec<String>,
}

/// The dates Jira had for an issue, which older versions copied.
#[derive(Debug, Clone, Default)]
struct IssueDates {
    created: Vec<DateTime<Utc>>,
    closed: Vec<DateTime<Utc>>,
    /// Missing for an issue that was deleted in Jira.
    history: Option<IssueHistory>,
}

struct Recorded<'a> {
    created_at: DateTime<Utc>,
    start_at: Option<DateTime<Utc>>,
    completed_at: Option<DateTime<Utc>>,
    moves: &'a [LocalMove],
}

fn is_handoff(status: &str) -> bool {
    matches!(status, READY_FOR_QA | READY_FOR_DEPLOY)
}

/// Finds the copied times of a task and what replaces them.
fn repair_of(task: &Recorded<'_>, issue: Option<&IssueDates>) -> Repair {
    let same = |a: Option<DateTime<Utc>>, b: DateTime<Utc>| a.is_some_and(|a| same_time(a, b));
    let history = issue.and_then(|issue| issue.history.as_ref());
    // A task without an issue can really start when it is added.
    let is_creation = |at: DateTime<Utc>| {
        issue.is_some_and(|issue| {
            same_time(task.created_at, at) || issue.created.iter().any(|c| same_time(*c, at))
        })
    };
    let is_form_step = |to: &str, at: DateTime<Utc>| {
        task.moves
            .iter()
            .any(|other| other.to != to && at - other.at == FORM_STEP)
    };
    // The form filled in the completion, so it filled in the stages before it.
    let form_filled = task
        .completed_at
        .is_some_and(|done| is_form_step(COMPLETED, done));
    let has_move = |at: DateTime<Utc>, wanted: &dyn Fn(&str) -> bool| {
        task.moves
            .iter()
            .any(|local| wanted(&local.to) && same_time(local.at, at))
    };
    let start_has_event = task
        .start_at
        .is_some_and(|start| has_move(start, &|to| to == IN_PROGRESS));

    let is_copy = |local: &&LocalMove| match local.to.as_str() {
        IN_PROGRESS => is_creation(local.at) || (form_filled && same(task.start_at, local.at)),
        READY_FOR_QA | READY_FOR_DEPLOY => {
            is_creation(local.at)
                || same(task.completed_at, local.at)
                || (start_has_event && same(task.start_at, local.at))
                || is_form_step(&local.to, local.at)
        }
        _ => false,
    };
    let mut remove_event_ids: Vec<String> = task
        .moves
        .iter()
        .filter(is_copy)
        .map(|local| local.id.clone())
        .collect();

    let completed_at = task.completed_at.map(|done| {
        let is_copy = form_filled
            || is_creation(done)
            || same(task.start_at, done)
            || issue.is_some_and(|issue| issue.closed.iter().any(|at| same_time(*at, done)))
            || history.is_some_and(|history| history.has_move_at(done));
        history
            .and_then(IssueHistory::completed_at)
            .filter(|real| is_copy && !same_time(*real, done))
            .unwrap_or(done)
    });
    if completed_at != task.completed_at {
        remove_event_ids.extend(
            task.moves
                .iter()
                .filter(|local| local.to == COMPLETED && same(task.completed_at, local.at))
                .map(|local| local.id.clone()),
        );
    }

    let start_is_real = task.start_at.is_some_and(|start| {
        let is_copy = form_filled
            || is_creation(start)
            || same(task.completed_at, start)
            || (!start_has_event && has_move(start, &is_handoff))
            || history.is_some_and(|history| history.has_move_at(start));
        !is_copy
    });
    let start_at = if start_is_real {
        task.start_at
    } else {
        // A start somebody recorded survived as an event even where the
        // creation date replaced it on the task.
        task.moves
            .iter()
            .filter(|local| local.to == IN_PROGRESS && !remove_event_ids.contains(&local.id))
            .map(|local| local.at)
            .min()
            .or_else(|| history.and_then(IssueHistory::started_at))
            .filter(|start| completed_at.is_none_or(|done| *start <= done))
    };
    // Keep the exact value of a time that did not change.
    let start_at = task
        .start_at
        .filter(|old| same(start_at, *old))
        .or(start_at);

    Repair {
        start_at,
        completed_at,
        remove_event_ids,
    }
}

/// A linked task's issue as stored in TeamBin.
#[derive(sqlx::FromRow, Clone)]
struct LinkedIssue {
    task_id: String,
    /// The issue's id in TeamBin. Keys can repeat between two connections.
    stored_id: String,
    issue_key: String,
    connection_id: String,
    created_at: String,
    jira_updated_at: Option<String>,
}

enum LoadedIssue {
    Found { id: String, dates: IssueDates },
    Unavailable,
}

fn jira_time(raw: Option<&str>) -> Option<DateTime<Utc>> {
    parse(raw.and_then(parse_jira_iso_to_utc).as_deref()).or_else(|| parse(raw))
}

/// Loads the dates and the history of one issue. Fails only when Jira refuses
/// the token, because then every other issue would fail too.
async fn load_issue(
    pool: &SqlitePool,
    client: &dyn JiraClient,
    linked: &LinkedIssue,
) -> Result<LoadedIssue, AppError> {
    let stored = IssueDates {
        created: parse(Some(&linked.created_at)).into_iter().collect(),
        closed: jira_time(linked.jira_updated_at.as_deref())
            .into_iter()
            .collect(),
        history: None,
    };
    let unavailable = |error: JiraError| match error {
        JiraError::Unauthorized => Err(safe_jira_error(error)),
        _ => Ok(LoadedIssue::Unavailable),
    };
    let issue = match client.issue(&linked.issue_key).await {
        Ok(issue) => issue,
        Err(error) if is_jira_issue_not_found(&error) => {
            return Ok(LoadedIssue::Found {
                id: String::new(),
                dates: stored,
            })
        }
        Err(error) => return unavailable(error),
    };
    let changelog = match client.changelog(&linked.issue_key).await {
        Ok(changelog) => changelog,
        Err(error) => return unavailable(error),
    };
    let mappings = load_status_mappings(pool, &linked.connection_id).await?;
    let status = issue.fields.status.as_ref();
    let mapped_status = map_jira_status_with_mappings(
        status
            .and_then(|status| status.name.as_deref())
            .unwrap_or_default(),
        status.and_then(|status| status.id.as_deref()),
        &mappings,
    );
    let created = jira_time(issue.fields.created.as_deref());
    let history = IssueHistory::parse(
        &changelog,
        created.map(|at| at.to_rfc3339()).as_deref(),
        &mapped_status,
        &mappings,
    );
    let mut dates = stored;
    dates.created.extend(created);
    dates.closed.extend(
        [&issue.fields.resolutiondate, &issue.fields.updated]
            .into_iter()
            .filter_map(|raw| jira_time(raw.as_deref())),
    );
    dates.history = Some(history);
    Ok(LoadedIssue::Found {
        id: issue.id,
        dates,
    })
}

async fn load_issues(
    pool: &SqlitePool,
    client: &dyn JiraClient,
    issues: Vec<LinkedIssue>,
) -> Result<HashMap<String, LoadedIssue>, AppError> {
    // Several tasks can share an issue.
    let issues: HashMap<String, LinkedIssue> = issues
        .into_iter()
        .map(|linked| (linked.stored_id.clone(), linked))
        .collect();
    let mut requests = futures::stream::iter(issues.into_values().map(|linked| async move {
        let loaded = load_issue(pool, client, &linked).await?;
        Ok::<_, AppError>((linked.stored_id, loaded))
    }))
    .buffer_unordered(PARALLEL_REQUESTS);
    let mut loaded = HashMap::new();
    while let Some(result) = requests.next().await {
        let (stored_id, issue) = result?;
        loaded.insert(stored_id, issue);
    }
    Ok(loaded)
}

async fn linked_issues(
    pool: &SqlitePool,
    workspace_id: &str,
) -> Result<Vec<LinkedIssue>, AppError> {
    Ok(sqlx::query_as::<_, LinkedIssue>(
        "SELECT l.task_instance_id AS task_id, j.id AS stored_id, j.issue_key,
                j.connection_id, j.created_at, j.jira_updated_at
         FROM task_jira_links l
         JOIN jira_issues j ON j.id = l.jira_issue_id
         WHERE l.workspace_id = ?
         ORDER BY l.created_at DESC, l.id DESC",
    )
    .bind(workspace_id)
    .fetch_all(pool)
    .await?)
}

/// Compares every task with Jira and plans the repair. Writes nothing.
pub async fn time_repair_preview(
    pool: &SqlitePool,
    http_client: &reqwest::Client,
    credentials: &dyn CredentialStore,
    workspace_id: &str,
) -> Result<(TimeRepairPreview, TimeRepairPlan), AppError> {
    let mut by_connection: BTreeMap<String, Vec<LinkedIssue>> = BTreeMap::new();
    for linked in linked_issues(pool, workspace_id).await? {
        by_connection
            .entry(linked.connection_id.clone())
            .or_default()
            .push(linked);
    }
    let mut loaded = HashMap::new();
    for (connection_id, issues) in by_connection {
        let (_, client) =
            open_jira_client(pool, http_client, credentials, workspace_id, &connection_id).await?;
        loaded.extend(load_issues(pool, &client, issues).await?);
    }
    plan_repair(pool, workspace_id, loaded).await
}

/// [`time_repair_preview`] with one client for every connection.
#[cfg(test)]
pub(crate) async fn time_repair_preview_with_client(
    pool: &SqlitePool,
    workspace_id: &str,
    client: &dyn JiraClient,
) -> Result<(TimeRepairPreview, TimeRepairPlan), AppError> {
    let issues = linked_issues(pool, workspace_id).await?;
    let loaded = load_issues(pool, client, issues).await?;
    plan_repair(pool, workspace_id, loaded).await
}

/// The status events of each task that TeamBin recorded itself, oldest first,
/// and the ids of all its status events.
async fn status_events(
    pool: &SqlitePool,
    workspace_id: &str,
) -> Result<HashMap<String, (Vec<LocalMove>, Vec<String>)>, AppError> {
    let rows = sqlx::query_as::<_, (String, String, Option<String>, Option<String>, String)>(
        "SELECT task_instance_id, id, from_execution_status, to_execution_status, occurred_at
         FROM task_events
         WHERE workspace_id = ? AND event_type = 'execution_status_changed'
         ORDER BY julianday(occurred_at), rowid",
    )
    .bind(workspace_id)
    .fetch_all(pool)
    .await?;
    let mut by_task: HashMap<String, (Vec<LocalMove>, Vec<String>)> = HashMap::new();
    for (task_id, id, from, to, at) in rows {
        let (moves, ids) = by_task.entry(task_id).or_default();
        ids.push(id.clone());
        if id.starts_with("jira-") {
            continue;
        }
        if let (Some(to), Some(at)) = (to, parse(Some(&at))) {
            moves.push(LocalMove { id, from, to, at });
        }
    }
    for (_, ids) in by_task.values_mut() {
        ids.sort();
    }
    Ok(by_task)
}

fn stage_times(
    schedule: &WorkingSchedule,
    timeline: &TaskTimeline,
    people: &[String],
    now: DateTime<Utc>,
) -> TaskStageTimes {
    let stages = StageMinutes::of(schedule, timeline, people, now);
    TaskStageTimes {
        start_at: timeline.started_at.map(|at| at.to_rfc3339()),
        completed_at: timeline.completed_at.map(|at| at.to_rfc3339()),
        waiting: stages.waiting,
        development: stages.development,
        testing: stages.testing,
        release: stages.release,
    }
}

fn stage_changes(completed: &[(TaskStageTimes, TaskStageTimes)]) -> Vec<TimeRepairStage> {
    type Pick = fn(&TaskStageTimes) -> Option<i64>;
    let stages: [(&str, Pick); 4] = [
        ("waiting", |times| times.waiting),
        ("development", |times| times.development),
        ("testing", |times| times.testing),
        ("release", |times| times.release),
    ];
    stages
        .into_iter()
        .map(|(stage, pick)| {
            let before: Vec<i64> = completed.iter().filter_map(|(b, _)| pick(b)).collect();
            let after: Vec<i64> = completed.iter().filter_map(|(_, a)| pick(a)).collect();
            TimeRepairStage {
                stage: stage.to_owned(),
                median_before: median(&before),
                measured_before: before.len() as i64,
                median_after: median(&after),
                measured_after: after.len() as i64,
            }
        })
        .collect()
}

async fn plan_repair(
    pool: &SqlitePool,
    workspace_id: &str,
    issues: HashMap<String, LoadedIssue>,
) -> Result<(TimeRepairPreview, TimeRepairPlan), AppError> {
    let now = Utc::now();
    let data = AnalyticsDataset::load(
        pool,
        AnalyticsScope {
            workspace_id: workspace_id.to_owned(),
            period_start: DateTime::UNIX_EPOCH,
            period_end: now + Duration::days(1),
            team_id: None,
            person_ids: None,
        },
    )
    .await?;
    let schedule = workspace_schedule(pool, &data).await?;
    let mut events = status_events(pool, workspace_id).await?;
    // The newest link of a task comes first in the list, so the oldest wins.
    let links: HashMap<String, LinkedIssue> = linked_issues(pool, workspace_id)
        .await?
        .into_iter()
        .map(|linked| (linked.task_id.clone(), linked))
        .collect();

    let id = Uuid::new_v4().to_string();
    let mut preview = TimeRepairPreview {
        id: id.clone(),
        checked_count: 0,
        stages: Vec::new(),
        tasks: Vec::new(),
        needs_sync_keys: Vec::new(),
        unavailable_keys: Vec::new(),
    };
    let mut planned = Vec::new();
    let mut completed = Vec::new();
    for task in &data.tasks {
        let Some(timeline) = data.timeline(&task.id) else {
            continue;
        };
        let is_completed = task.execution_status == COMPLETED;
        let before = stage_times(&schedule, timeline, &task.assignee_ids, now);
        let link = links.get(&task.id);
        let issue = match link.map(|link| (&link.issue_key, issues.get(&link.stored_id))) {
            None => None,
            Some((_, Some(LoadedIssue::Found { id, dates }))) => Some((id, dates)),
            Some((key, _)) => {
                preview.unavailable_keys.push(key.clone());
                if is_completed {
                    completed.push((before.clone(), before));
                }
                continue;
            }
        };
        let history = issue.and_then(|(_, dates)| dates.history.as_ref());
        let is_outdated =
            !is_completed && history.is_some_and(|h| h.last_status() != task.execution_status);
        if let (true, Some(link)) = (is_outdated, link) {
            preview.needs_sync_keys.push(link.issue_key.clone());
            continue;
        }

        preview.checked_count += 1;
        let (moves, event_ids) = events.remove(&task.id).unwrap_or_default();
        let completed_at = task.completed_at.filter(|_| is_completed);
        let repair = repair_of(
            &Recorded {
                created_at: task.created_at,
                start_at: task.start_at,
                completed_at,
                moves: &moves,
            },
            issue.map(|(_, dates)| dates),
        );
        let removed: HashSet<&String> = repair.remove_event_ids.iter().collect();
        let kept: Vec<LocalMove> = moves
            .iter()
            .filter(|local| !removed.contains(&local.id))
            .cloned()
            .collect();
        let fitting = history.map(|h| h.fitting(&kept, repair.start_at, repair.completed_at));
        let imported = fitting.iter().flat_map(|fitting| &fitting.moves);
        let changes: Vec<StatusChange> = kept
            .iter()
            .map(|local| (local.from.clone(), &local.to, local.at))
            .chain(imported.map(|change| (Some(change.from.clone()), &change.to, change.at)))
            .map(|(from, to, at)| StatusChange {
                from,
                to: to.clone(),
                at,
            })
            .collect();
        let repaired = TaskTimeline::build(
            TaskRowFacts {
                created_at: task.created_at,
                current_status: &task.execution_status,
                start_at: repair.start_at,
                completed_at: repair.completed_at,
            },
            changes,
        );
        let after = stage_times(&schedule, &repaired, &task.assignee_ids, now);
        if is_completed {
            completed.push((before.clone(), after.clone()));
        }
        let is_changed = before != after
            || repair.start_at != task.start_at
            || !repair.remove_event_ids.is_empty();
        if !is_changed {
            continue;
        }
        preview.tasks.push(TimeRepairTask {
            task_id: task.id.clone(),
            name: task.name.clone(),
            issue_key: link.map(|link| link.issue_key.clone()),
            before,
            after,
            has_conflict: fitting.is_some_and(|fitting| fitting.has_conflict),
        });
        planned.push(PlannedRepair {
            task_id: task.id.clone(),
            found: TaskState {
                status: task.execution_status.clone(),
                start_at: task.start_at,
                completed_at: task.completed_at,
                event_ids,
            },
            repair,
            issue: issue.and_then(|(id, dates)| Some((id.clone(), dates.history.clone()?))),
        });
    }
    preview.stages = stage_changes(&completed);
    preview.needs_sync_keys.sort();
    preview.unavailable_keys.sort();
    let plan = TimeRepairPlan {
        id,
        workspace_id: workspace_id.to_owned(),
        tasks: planned,
    };
    Ok((preview, plan))
}

/// Writes an approved plan in one transaction. A task that changed since the
/// preview is left alone. The caller makes the backup.
pub async fn time_repair_apply(
    pool: &SqlitePool,
    plan: &TimeRepairPlan,
    skip_task_ids: &[String],
) -> Result<TimeRepairResult, AppError> {
    let now = Utc::now().to_rfc3339();
    let mut result = TimeRepairResult {
        repaired_count: 0,
        changed_since_count: 0,
    };
    let mut tx = pool.begin().await?;
    for task in &plan.tasks {
        if skip_task_ids.contains(&task.task_id) {
            continue;
        }
        let row = sqlx::query_as::<_, (String, Option<String>, Option<String>)>(
            "SELECT execution_status, start_at, completed_at FROM task_instances
             WHERE id = ? AND workspace_id = ?",
        )
        .bind(&task.task_id)
        .bind(&plan.workspace_id)
        .fetch_optional(&mut *tx)
        .await?;
        let event_ids = sqlx::query_scalar::<_, String>(
            "SELECT id FROM task_events
             WHERE task_instance_id = ? AND workspace_id = ?
               AND event_type = 'execution_status_changed'
             ORDER BY id",
        )
        .bind(&task.task_id)
        .bind(&plan.workspace_id)
        .fetch_all(&mut *tx)
        .await?;
        let current = row.map(|(status, start_at, completed_at)| TaskState {
            status,
            start_at: parse(start_at.as_deref()),
            completed_at: parse(completed_at.as_deref()),
            event_ids,
        });
        if current.as_ref() != Some(&task.found) {
            result.changed_since_count += 1;
            continue;
        }

        for event_id in &task.repair.remove_event_ids {
            sqlx::query("DELETE FROM task_events WHERE id = ? AND workspace_id = ?")
                .bind(event_id)
                .bind(&plan.workspace_id)
                .execute(&mut *tx)
                .await?;
        }
        let is_completed = task.found.status == COMPLETED;
        let completed_at = match is_completed {
            true => task.repair.completed_at,
            false => task.found.completed_at,
        };
        sqlx::query(
            "UPDATE task_instances SET start_at = ?, completed_at = ?, updated_at = ?
             WHERE id = ? AND workspace_id = ?",
        )
        .bind(task.repair.start_at.map(|at| at.to_rfc3339()))
        .bind(completed_at.map(|at| at.to_rfc3339()))
        .bind(&now)
        .bind(&task.task_id)
        .bind(&plan.workspace_id)
        .execute(&mut *tx)
        .await?;
        if let Some((issue_id, history)) = &task.issue {
            history
                .store(
                    &mut tx,
                    &plan.workspace_id,
                    &task.task_id,
                    issue_id,
                    task.repair.start_at,
                    task.repair.completed_at,
                )
                .await?;
        }
        result.repaired_count += 1;
    }
    tx.commit().await?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::parse_due_at;
    use crate::domain::types::JiraStatusMapping;

    const CREATED: &str = "2026-11-09T08:00:12Z";

    fn at(raw: &str) -> DateTime<Utc> {
        parse_due_at(raw).unwrap()
    }

    fn moves(steps: &[(&str, &str)]) -> Vec<LocalMove> {
        steps
            .iter()
            .map(|(to, raw)| LocalMove {
                id: format!("{to} {raw}"),
                from: None,
                to: (*to).to_owned(),
                at: at(raw),
            })
            .collect()
    }

    fn repair(
        start: Option<&str>,
        done: Option<&str>,
        steps: &[(&str, &str)],
        issue: Option<&IssueDates>,
    ) -> Repair {
        repair_of(
            &Recorded {
                created_at: at(CREATED),
                start_at: start.map(at),
                completed_at: done.map(at),
                moves: &moves(steps),
            },
            issue,
        )
    }

    /// Jira: created on the 9th, in progress on the 10th, ready for release on
    /// the 12th, done on the 14th.
    fn issue() -> IssueDates {
        let entry = |id: &str, day: &str, from: &str, to: &str| {
            serde_json::json!({
                "id": id,
                "created": format!("2026-11-{day}T08:00:00.000+0000"),
                "items": [{ "field": "status", "fromString": from, "toString": to }],
            })
        };
        let histories = [
            entry("1", "10", "To Do", "In Progress"),
            entry("2", "12", "In Progress", "Ready for Deploy"),
            entry("3", "14", "Ready for Deploy", "Done"),
        ];
        let changelog = serde_json::json!({ "histories": histories });
        let mappings = [
            ("In Progress", IN_PROGRESS),
            ("Ready for Deploy", READY_FOR_DEPLOY),
            ("Done", COMPLETED),
        ]
        .map(|(name, status)| JiraStatusMapping {
            id: name.to_owned(),
            connection_id: "connection".to_owned(),
            jira_status_id: name.to_owned(),
            jira_status_name: name.to_owned(),
            execution_status: status.to_owned(),
            created_at: String::new(),
            updated_at: String::new(),
        });
        IssueDates {
            created: vec![at(CREATED)],
            closed: vec![at("2026-11-20T08:00:00Z")],
            history: Some(IssueHistory::parse(
                &changelog,
                Some(CREATED),
                "completed",
                &mappings,
            )),
        }
    }

    #[test]
    fn copies_of_the_creation_are_replaced_by_jira() {
        let repair = repair(
            Some(CREATED),
            Some("2026-11-20T08:00:00Z"),
            &[
                (IN_PROGRESS, CREATED),
                (READY_FOR_DEPLOY, CREATED),
                (COMPLETED, "2026-11-20T08:00:00Z"),
            ],
            Some(&issue()),
        );
        assert_eq!(repair.start_at, Some(at("2026-11-10T08:00:00Z")));
        // The completion was the day the issue was last edited.
        assert_eq!(repair.completed_at, Some(at("2026-11-14T08:00:00Z")));
        assert_eq!(repair.remove_event_ids.len(), 3);
    }

    #[test]
    fn times_somebody_recorded_stay() {
        // Sync had put the creation over the recorded start.
        let steps = [
            (IN_PROGRESS, "2026-11-11T09:30:00Z"),
            (READY_FOR_DEPLOY, "2026-11-13T10:00:00Z"),
            (COMPLETED, "2026-11-13T15:00:00Z"),
        ];
        let repair = repair(
            Some(CREATED),
            Some("2026-11-13T15:00:00Z"),
            &steps,
            Some(&issue()),
        );
        assert_eq!(repair.start_at, Some(at("2026-11-11T09:30:00Z")));
        assert_eq!(repair.completed_at, Some(at("2026-11-13T15:00:00Z")));
        assert!(repair.remove_event_ids.is_empty());
    }

    #[test]
    fn what_jira_does_not_know_becomes_empty() {
        // The issue was deleted in Jira.
        let deleted = IssueDates {
            created: vec![at(CREATED)],
            ..IssueDates::default()
        };
        let repair = repair(
            Some(CREATED),
            Some("2026-11-13T15:00:00Z"),
            &[
                (IN_PROGRESS, CREATED),
                (READY_FOR_DEPLOY, "2026-11-13T15:00:00Z"),
                (COMPLETED, "2026-11-13T15:00:00Z"),
            ],
            Some(&deleted),
        );
        assert_eq!(repair.start_at, None);
        assert_eq!(repair.completed_at, Some(at("2026-11-13T15:00:00Z")));
        assert_eq!(repair.remove_event_ids.len(), 2);
    }

    #[test]
    fn a_task_without_an_issue_can_start_when_it_is_added() {
        let done = Some("2026-11-11T15:00:00Z");
        let steps = [
            (IN_PROGRESS, CREATED),
            (READY_FOR_DEPLOY, CREATED),
            (COMPLETED, "2026-11-11T15:00:00Z"),
        ];
        let repair = repair(Some(CREATED), done, &steps, None);
        assert_eq!(repair.start_at, Some(at(CREATED)));
        assert_eq!(
            repair.remove_event_ids,
            [format!("{READY_FOR_DEPLOY} {CREATED}")]
        );
    }

    #[test]
    fn stages_a_form_spaced_by_five_minutes_are_empty() {
        let repair = repair(
            Some("2026-11-11T15:00:00Z"),
            Some("2026-11-11T15:10:00Z"),
            &[
                (IN_PROGRESS, "2026-11-11T15:00:00Z"),
                (READY_FOR_DEPLOY, "2026-11-11T15:05:00Z"),
                (COMPLETED, "2026-11-11T15:10:00Z"),
            ],
            None,
        );
        assert_eq!(repair.start_at, None);
        assert_eq!(repair.completed_at, Some(at("2026-11-11T15:10:00Z")));
        assert_eq!(repair.remove_event_ids.len(), 2);
    }

    #[test]
    fn a_start_copied_from_the_handoff_is_empty_and_the_handoff_stays() {
        let repair = repair(
            Some("2026-11-11T15:00:00Z"),
            None,
            &[(READY_FOR_DEPLOY, "2026-11-11T15:00:00Z")],
            None,
        );
        assert_eq!(repair.start_at, None);
        assert!(repair.remove_event_ids.is_empty());
    }
}
