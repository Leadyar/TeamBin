//! The scoped analytics dataset loads exactly the records a report covers.

use super::support::temp_pool;
use crate::application::analytics::dataset::{AnalyticsDataset, AnalyticsScope};
use chrono::{DateTime, Utc};
use sqlx::SqlitePool;

fn at(raw: &str) -> DateTime<Utc> {
    crate::domain::parse_due_at(raw).unwrap()
}

async fn exec(pool: &SqlitePool, sql: &'static str) {
    sqlx::query(sql)
        .execute(pool)
        .await
        .unwrap_or_else(|error| panic!("{error}: {sql}"));
}

/// Period: 2026-03-07 (inclusive) to 2026-03-14 (exclusive).
/// Ana is in team "core"; Bob has no team.
pub(super) async fn seed(pool: &SqlitePool) {
    for sql in [
        "INSERT INTO workspaces (id, name, timezone, created_at) VALUES ('w', 'Core', 'UTC', '2026-01-01T00:00:00+00:00')",
        "INSERT INTO teams (id, workspace_id, name, created_at) VALUES ('core', 'w', 'Core', '2026-01-01T00:00:00+00:00')",
        "INSERT INTO people (id, workspace_id, team_id, display_name, created_at) VALUES ('ana', 'w', 'core', 'Ana', '2026-01-01T00:00:00+00:00')",
        "INSERT INTO people (id, workspace_id, team_id, display_name, created_at) VALUES ('bob', 'w', NULL, 'Bob', '2026-01-01T00:00:00+00:00')",
        "INSERT INTO task_templates (id, workspace_id, name, recurrence_type, created_at) VALUES ('tpl', 'w', 'Ship feature', 'one_time', '2026-01-01T00:00:00+00:00')",
        // Completed in the period, with full history.
        "INSERT INTO task_instances (id, workspace_id, template_id, assignee_ids, original_due_at, due_at, start_at, completed_at, execution_status, created_at, updated_at)
         VALUES ('done-in', 'w', 'tpl', '[\"ana\"]', '2026-03-09T18:00:00+00:00', '2026-03-11T18:00:00+00:00', '2026-03-08T09:00:00+00:00', '2026-03-10T15:00:00Z', 'completed', '2026-03-05T09:00:00+00:00', '2026-03-10T15:00:00+00:00')",
        "INSERT INTO task_events (id, workspace_id, task_instance_id, event_type, from_execution_status, to_execution_status, occurred_at)
         VALUES ('e1', 'w', 'done-in', 'execution_status_changed', 'pending', 'in_progress', '2026-03-08T09:00:00+00:00')",
        "INSERT INTO task_events (id, workspace_id, task_instance_id, event_type, from_execution_status, to_execution_status, occurred_at)
         VALUES ('e2', 'w', 'done-in', 'execution_status_changed', 'in_progress', 'ready_for_deploy', '2026-03-09T12:00:00+00:00')",
        "INSERT INTO task_events (id, workspace_id, task_instance_id, event_type, from_execution_status, to_execution_status, occurred_at)
         VALUES ('e3', 'w', 'done-in', 'execution_status_changed', 'ready_for_deploy', 'completed', '2026-03-10T15:00:00+00:00')",
        "INSERT INTO postponement_events (id, workspace_id, task_instance_id, previous_due_at, new_due_at, reason, occurred_at)
         VALUES ('pp1', 'w', 'done-in', '2026-03-09T18:00:00+00:00', '2026-03-11T18:00:00+00:00', 'Waiting on API', '2026-03-09T10:00:00+00:00')",
        "INSERT INTO reviews (id, workspace_id, task_instance_id, reviewer_person_id, outcome, notes, quality_score, issue_flag, created_at, resolved_at)
         VALUES ('rv1', 'w', 'done-in', 'bob', 'needs_follow_up', 'Missing tests', 3, 1, '2026-03-10T16:00:00+00:00', '2026-03-11T09:00:00+00:00')",
        "INSERT INTO jira_connections (id, workspace_id, name, base_url, credential_ref, created_at) VALUES ('jc', 'w', 'Jira', 'https://jira.example', 'cred', '2026-01-01T00:00:00+00:00')",
        "INSERT INTO jira_issues (id, connection_id, jira_issue_id, issue_key, project_key, summary, status, created_at) VALUES ('ji', 'jc', '1', 'OPS-1', 'OPS', 'Ship', 'Done', '2026-01-01T00:00:00+00:00')",
        "INSERT INTO task_jira_links (id, workspace_id, task_instance_id, jira_issue_id, created_at) VALUES ('tjl', 'w', 'done-in', 'ji', '2026-03-05T09:00:00+00:00')",
        "INSERT INTO evidence (id, workspace_id, task_instance_id, evidence_kind, url, original_name, mime_type, created_at)
         VALUES ('ev1', 'w', 'done-in', 'link', 'https://example.com/pr/1', 'PR', 'text/uri-list', '2026-03-10T15:00:00+00:00')",
        // Completed before the period: out of scope.
        "INSERT INTO task_instances (id, workspace_id, template_id, assignee_ids, original_due_at, due_at, completed_at, execution_status, created_at, updated_at)
         VALUES ('done-before', 'w', 'tpl', '[\"ana\"]', '2026-03-01T18:00:00+00:00', '2026-03-01T18:00:00+00:00', '2026-03-02T10:00:00+00:00', 'completed', '2026-02-20T09:00:00+00:00', '2026-03-02T10:00:00+00:00')",
        // Still in progress from before the period: carried over.
        "INSERT INTO task_instances (id, workspace_id, template_id, assignee_ids, original_due_at, due_at, start_at, execution_status, created_at, updated_at)
         VALUES ('open-old', 'w', 'tpl', '[\"ana\"]', '2026-03-03T18:00:00+00:00', '2026-03-03T18:00:00+00:00', '2026-03-02T09:00:00+00:00', 'in_progress', '2026-02-25T09:00:00+00:00', '2026-03-02T09:00:00+00:00')",
        // Created after the period ends: out of scope.
        "INSERT INTO task_instances (id, workspace_id, template_id, assignee_ids, original_due_at, due_at, execution_status, created_at, updated_at)
         VALUES ('future', 'w', 'tpl', '[\"ana\"]', '2026-03-20T18:00:00+00:00', '2026-03-20T18:00:00+00:00', 'pending', '2026-03-15T09:00:00+00:00', '2026-03-15T09:00:00+00:00')",
        // Cancelled during the period.
        "INSERT INTO task_instances (id, workspace_id, template_id, assignee_ids, original_due_at, due_at, execution_status, created_at, updated_at)
         VALUES ('cancelled-in', 'w', 'tpl', '[\"ana\"]', '2026-03-12T18:00:00+00:00', '2026-03-12T18:00:00+00:00', 'cancelled', '2026-03-01T09:00:00+00:00', '2026-03-09T09:00:00+00:00')",
        "INSERT INTO task_events (id, workspace_id, task_instance_id, event_type, from_execution_status, to_execution_status, occurred_at)
         VALUES ('e4', 'w', 'cancelled-in', 'execution_status_changed', 'pending', 'cancelled', '2026-03-09T09:00:00+00:00')",
        // Bob's task: outside team "core".
        "INSERT INTO task_instances (id, workspace_id, template_id, assignee_ids, original_due_at, due_at, completed_at, execution_status, created_at, updated_at)
         VALUES ('bob-done', 'w', 'tpl', '[\"bob\"]', '2026-03-10T18:00:00+00:00', '2026-03-10T18:00:00+00:00', '2026-03-10T12:00:00+00:00', 'completed', '2026-03-08T09:00:00+00:00', '2026-03-10T12:00:00+00:00')",
        // Observations.
        "INSERT INTO observations (id, workspace_id, subject_person_id, title, detail, entry_kind, created_at)
         VALUES ('prob-old', 'w', 'ana', 'Blocked on access', 'No staging access', 'problem', '2026-03-01T09:00:00+00:00')",
        "INSERT INTO observations (id, workspace_id, task_instance_id, title, detail, entry_kind, created_at)
         VALUES ('note-in', 'w', 'done-in', 'Pairing', 'Paired with QA', 'note', '2026-03-09T09:00:00+00:00')",
        "INSERT INTO observations (id, workspace_id, subject_person_id, title, detail, entry_kind, created_at)
         VALUES ('note-old', 'w', 'ana', 'Old', 'Old note', 'note', '2026-03-01T09:00:00+00:00')",
        "INSERT INTO observations (id, workspace_id, subject_person_id, title, detail, entry_kind, created_at)
         VALUES ('kudos-bob', 'w', 'bob', 'Great demo', 'Demo went well', 'recognition', '2026-03-09T09:00:00+00:00')",
        // Follow-ups.
        "INSERT INTO follow_up_actions (id, workspace_id, title, description, owner_type, assignee_person_id, due_at, status, created_at, updated_at)
         VALUES ('fu-open', 'w', 'Get staging access', 'Ask infra', 'person', 'ana', '2026-03-12T09:00:00+00:00', 'open', '2026-03-02T09:00:00+00:00', '2026-03-02T09:00:00+00:00')",
        "INSERT INTO follow_up_updates (id, workspace_id, follow_up_action_id, notes, created_at)
         VALUES ('fuu1', 'w', 'fu-open', 'Pinged infra', '2026-03-08T09:00:00+00:00')",
        "INSERT INTO follow_up_actions (id, workspace_id, title, description, owner_type, assignee_person_id, due_at, status, completed_at, created_at, updated_at)
         VALUES ('fu-closed-old', 'w', 'Old', 'Old', 'person', 'ana', '2026-02-12T09:00:00+00:00', 'completed', '2026-02-12T09:00:00+00:00', '2026-02-01T09:00:00+00:00', '2026-02-12T09:00:00+00:00')",
    ] {
        exec(pool, sql).await;
    }
}

fn scope(team_id: Option<&str>) -> AnalyticsScope {
    AnalyticsScope {
        workspace_id: "w".to_owned(),
        period_start: at("2026-03-07T00:00:00Z"),
        period_end: at("2026-03-14T00:00:00Z"),
        team_id: team_id.map(str::to_owned),
        person_ids: None,
    }
}

fn sorted_ids<'a>(ids: impl Iterator<Item = &'a str>) -> Vec<&'a str> {
    let mut ids: Vec<&str> = ids.collect();
    ids.sort_unstable();
    ids
}

#[tokio::test]
async fn team_scoped_dataset_loads_only_records_active_in_the_period() {
    let pool = temp_pool().await;
    seed(&pool).await;
    let data = AnalyticsDataset::load(&pool, scope(Some("core")))
        .await
        .unwrap();

    assert_eq!(data.timezone, "UTC");
    assert_eq!(
        data.people
            .iter()
            .map(|p| p.id.as_str())
            .collect::<Vec<_>>(),
        vec!["ana"]
    );
    assert!(data.people_by_id.contains_key("bob"));
    assert_eq!(
        sorted_ids(data.tasks.iter().map(|t| t.id.as_str())),
        vec!["cancelled-in", "done-in", "open-old"]
    );

    let done = data.timeline("done-in").unwrap();
    assert_eq!(done.started_at, Some(at("2026-03-08T09:00:00Z")));
    assert_eq!(done.ready_at, Some(at("2026-03-09T12:00:00Z")));
    assert_eq!(done.completed_at, Some(at("2026-03-10T15:00:00Z")));
    assert_eq!(
        data.timeline("cancelled-in").unwrap().cancelled_at,
        Some(at("2026-03-09T09:00:00Z"))
    );

    let reviews = data.reviews("done-in");
    assert_eq!(reviews.len(), 1);
    assert_eq!(reviews[0].reviewer_name.as_deref(), Some("Bob"));
    assert_eq!(reviews[0].resolved_at, Some(at("2026-03-11T09:00:00Z")));
    assert_eq!(
        data.postponements("done-in")[0].reason.as_deref(),
        Some("Waiting on API")
    );
    assert_eq!(data.jira_links("done-in")[0].issue_key, "OPS-1");
    assert_eq!(data.jira_links("open-old").len(), 0);
    assert_eq!(
        data.evidence
            .iter()
            .map(|e| e.id.as_str())
            .collect::<Vec<_>>(),
        vec!["ev1"]
    );

    // In-period note on Ana's task, plus her problem still open from before.
    assert_eq!(
        sorted_ids(data.observations.iter().map(|o| o.id.as_str())),
        vec!["note-in", "prob-old"]
    );
    assert_eq!(
        data.follow_ups
            .iter()
            .map(|f| f.id.as_str())
            .collect::<Vec<_>>(),
        vec!["fu-open"]
    );
    assert_eq!(data.follow_up_updates("fu-open").len(), 1);
    assert_eq!(data.tasks_for_person("ana").count(), 3);
}

#[tokio::test]
async fn workspace_scope_includes_everyone() {
    let pool = temp_pool().await;
    seed(&pool).await;
    let data = AnalyticsDataset::load(&pool, scope(None)).await.unwrap();
    assert_eq!(data.people.len(), 2);
    assert_eq!(
        sorted_ids(data.tasks.iter().map(|t| t.id.as_str())),
        vec!["bob-done", "cancelled-in", "done-in", "open-old"]
    );
    assert!(data.observations.iter().any(|o| o.id == "kudos-bob"));
}

#[tokio::test]
async fn invalid_period_is_rejected() {
    let pool = temp_pool().await;
    seed(&pool).await;
    let mut backwards = scope(None);
    std::mem::swap(&mut backwards.period_start, &mut backwards.period_end);
    assert!(AnalyticsDataset::load(&pool, backwards).await.is_err());
}
