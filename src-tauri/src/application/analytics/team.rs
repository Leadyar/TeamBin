//! Per-person team effectiveness breakdown used by report snapshots.

use sqlx::{FromRow, SqlitePool};
use std::collections::{HashMap, HashSet};

use crate::application::workspace::ensure_workspace;

use crate::domain::types::{
    ImportanceCountBreakdown, Person, PersonEffectivenessSummary, TeamEffectivenessInput,
};
use crate::domain::{importance_rank, validate_period};
use crate::error::AppError;

#[derive(FromRow)]
struct TaskAnalyticsRow {
    pub(super) id: String,
    pub(super) assignee_id: Option<String>,
    pub(super) assignee_ids: String,
    pub(super) original_due_at: String,
    pub(super) due_at: String,
    pub(super) execution_status: String,
    pub(super) verification_status: String,
    pub(super) importance: String,
    pub(super) outcome_visibility: String,
}

fn task_assignee_ids(task: &TaskAnalyticsRow) -> Vec<String> {
    crate::domain::decode_assignee_ids(&task.assignee_ids, task.assignee_id.as_deref())
}

#[derive(FromRow)]
struct ReviewAnalyticsRow {
    task_instance_id: String,
    outcome: String,
    quality_score: Option<i64>,
}

#[derive(FromRow)]
struct ObservationAnalyticsRow {
    pub(super) id: String,
    pub(super) task_instance_id: Option<String>,
    pub(super) subject_person_id: Option<String>,
    pub(super) entry_kind: String,
    pub(super) importance: String,
    pub(super) resolved_at: Option<String>,
}

#[derive(FromRow)]
struct PostponementAnalyticsRow {
    pub(super) task_instance_id: String,
}

pub(super) fn count_importance<'a>(
    items: impl Iterator<Item = &'a str>,
) -> ImportanceCountBreakdown {
    let mut breakdown = ImportanceCountBreakdown {
        critical: 0,
        high: 0,
        medium: 0,
        low: 0,
    };
    for level in items {
        match level {
            "critical" => breakdown.critical += 1,
            "high" => breakdown.high += 1,
            "medium" => breakdown.medium += 1,
            _ => breakdown.low += 1,
        }
    }
    breakdown
}

pub async fn team_effectiveness_breakdown(
    pool: &SqlitePool,
    input: TeamEffectivenessInput,
) -> Result<Vec<PersonEffectivenessSummary>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    validate_period(&input.period_start, &input.period_end)?;

    let people = sqlx::query_as::<_, Person>(
        "SELECT id, workspace_id, team_id, first_name, last_name, display_name, role, avatar_url, email, phone, date_of_birth, created_at
         FROM people WHERE workspace_id = ? AND (? IS NULL OR id = ?) ORDER BY display_name",
    )
    .bind(&input.workspace_id)
    .bind(&input.person_id)
    .bind(&input.person_id)
    .fetch_all(pool)
    .await?;

    let tasks = sqlx::query_as::<_, TaskAnalyticsRow>(
        "SELECT ti.id, ti.assignee_id, ti.assignee_ids, ti.original_due_at, ti.due_at,
                ti.execution_status, ti.verification_status, ti.importance, ti.outcome_visibility
         FROM task_instances ti
         JOIN task_templates tt ON tt.id = ti.template_id
         WHERE ti.workspace_id = ?
           AND ((ti.due_at >= ? AND ti.due_at < ?) OR (ti.original_due_at >= ? AND ti.original_due_at < ?))",
    )
    .bind(&input.workspace_id)
    .bind(&input.period_start)
    .bind(&input.period_end)
    .bind(&input.period_start)
    .bind(&input.period_end)
    .fetch_all(pool)
    .await?;

    let task_assignee_map: HashMap<String, Vec<String>> = tasks
        .iter()
        .map(|t| (t.id.clone(), task_assignee_ids(t)))
        .collect();

    let reviews = sqlx::query_as::<_, ReviewAnalyticsRow>(
        "SELECT task_instance_id, outcome, quality_score
         FROM reviews WHERE workspace_id = ?",
    )
    .bind(&input.workspace_id)
    .fetch_all(pool)
    .await?;

    let postponements = sqlx::query_as::<_, PostponementAnalyticsRow>(
        "SELECT task_instance_id
         FROM postponement_events WHERE workspace_id = ?",
    )
    .bind(&input.workspace_id)
    .fetch_all(pool)
    .await?;

    let observations = sqlx::query_as::<_, ObservationAnalyticsRow>(
        "SELECT id, task_instance_id, subject_person_id, entry_kind, importance, resolved_at
         FROM observations WHERE workspace_id = ? AND created_at >= ? AND created_at < ?",
    )
    .bind(&input.workspace_id)
    .bind(&input.period_start)
    .bind(&input.period_end)
    .fetch_all(pool)
    .await?;

    let mut post_counts_by_task: HashMap<String, i64> = HashMap::new();
    for event in &postponements {
        *post_counts_by_task
            .entry(event.task_instance_id.clone())
            .or_insert(0) += 1;
    }

    let mut summaries = Vec::with_capacity(people.len());
    for person in people {
        let person_tasks: Vec<&TaskAnalyticsRow> = tasks
            .iter()
            .filter(|t| task_assignee_ids(t).iter().any(|id| id == &person.id))
            .collect();
        let person_task_ids: HashSet<&str> = person_tasks.iter().map(|t| t.id.as_str()).collect();

        let assigned_count = person_tasks.len() as i64;
        let completed_tasks: Vec<&&TaskAnalyticsRow> = person_tasks
            .iter()
            .filter(|t| t.execution_status == "completed")
            .collect();
        let completed_count = completed_tasks.len() as i64;
        let on_time_count = completed_tasks
            .iter()
            .filter(|t| t.due_at == t.original_due_at && !post_counts_by_task.contains_key(&t.id))
            .count() as i64;
        let on_time_rate = if completed_count > 0 {
            on_time_count as f64 / completed_count as f64
        } else {
            0.0
        };

        let postponed_count = person_tasks
            .iter()
            .filter(|t| t.due_at != t.original_due_at || post_counts_by_task.contains_key(&t.id))
            .count() as i64;
        let postponed_occurrence_total: i64 = person_tasks
            .iter()
            .map(|t| post_counts_by_task.get(&t.id).copied().unwrap_or(0))
            .sum();

        let observable_completed_count = completed_tasks
            .iter()
            .filter(|t| t.outcome_visibility == "observable")
            .count() as i64;
        let non_observable_completed_count = completed_tasks
            .iter()
            .filter(|t| t.outcome_visibility == "non_observable")
            .count() as i64;

        let approved_count = person_tasks
            .iter()
            .filter(|t| t.verification_status == "approved")
            .count() as i64;

        let person_reviews: Vec<&ReviewAnalyticsRow> = reviews
            .iter()
            .filter(|r| person_task_ids.contains(r.task_instance_id.as_str()))
            .collect();
        let rejected_or_followup_count = person_reviews
            .iter()
            .filter(|r| r.outcome == "rejected" || r.outcome == "needs_follow_up")
            .count() as i64;
        let scores: Vec<i64> = person_reviews
            .iter()
            .filter_map(|r| r.quality_score)
            .collect();
        let rated_review_count = scores.len() as i64;
        let average_quality_score = if rated_review_count > 0 {
            Some(scores.iter().sum::<i64>() as f64 / rated_review_count as f64)
        } else {
            None
        };

        let person_obs: Vec<&ObservationAnalyticsRow> = observations
            .iter()
            .filter(|o| {
                if let Some(subject_id) = o.subject_person_id.as_deref() {
                    subject_id == person.id
                } else if let Some(task_id) = o.task_instance_id.as_deref() {
                    task_assignee_map
                        .get(task_id)
                        .is_some_and(|ids| ids.iter().any(|id| id == &person.id))
                } else {
                    false
                }
            })
            .collect();

        let problems: Vec<&&ObservationAnalyticsRow> = person_obs
            .iter()
            .filter(|o| o.entry_kind == "problem")
            .collect();
        let problem_count = problems.len() as i64;
        let unresolved_problem_count =
            problems.iter().filter(|o| o.resolved_at.is_none()).count() as i64;
        let recognition_count = person_obs
            .iter()
            .filter(|o| o.entry_kind == "recognition")
            .count() as i64;

        let completed_by_importance =
            count_importance(completed_tasks.iter().map(|t| t.importance.as_str()));
        let problems_by_importance =
            count_importance(problems.iter().map(|o| o.importance.as_str()));
        let weighted_delivery_points = completed_tasks
            .iter()
            .map(|t| importance_rank(&t.importance))
            .sum();

        let source_task_ids: Vec<String> = person_tasks.iter().map(|t| t.id.clone()).collect();
        let source_observation_ids: Vec<String> = person_obs.iter().map(|o| o.id.clone()).collect();
        let explanation = format!(
            "{} completed {}/{} assigned tasks ({} on time vs original due), {} weighted impact pts (C×4 + H×3 + M×2 + L×1), {} problems ({} unresolved), {} recognitions.",
            person.display_name,
            completed_count,
            assigned_count,
            on_time_count,
            weighted_delivery_points,
            problem_count,
            unresolved_problem_count,
            recognition_count,
        );

        summaries.push(PersonEffectivenessSummary {
            person_id: person.id,
            display_name: person.display_name,
            assigned_count,
            completed_count,
            on_time_count,
            on_time_rate,
            postponed_count,
            postponed_occurrence_total,
            observable_completed_count,
            non_observable_completed_count,
            approved_count,
            rejected_or_followup_count,
            rated_review_count,
            average_quality_score,
            problem_count,
            unresolved_problem_count,
            recognition_count,
            completed_by_importance,
            problems_by_importance,
            weighted_delivery_points,
            source_task_ids,
            source_observation_ids,
            explanation,
        });
    }

    Ok(summaries)
}
