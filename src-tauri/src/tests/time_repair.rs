use super::jira::FixtureJiraClient;
use super::support::*;
use crate::application::jira_sync::{
    self, time_repair_apply, time_repair_preview_with_client, TaskStageTimes, TimeRepairPreview,
};
use crate::infrastructure::jira::JiraNamedValue;
use sqlx::SqlitePool;

const HOUR: i64 = 60;

/// Four linked tasks and one without an issue, with the times older versions
/// gave them. Working hours are off, so every minute counts.
async fn seed(pool: &SqlitePool) -> FixtureJiraClient {
    for statement in [
        "INSERT INTO workspaces (id, name, timezone, created_at, updated_at) VALUES ('w', 'Team', 'UTC', '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00')",
        "INSERT INTO task_templates (id, workspace_id, name, recurrence_type, created_at) VALUES ('tpl', 'w', 'Ship feature', 'one_time', '2026-01-01T00:00:00+00:00')",
        "INSERT INTO jira_connections (id, workspace_id, name, base_url, credential_ref, auth_type, api_version, enabled, created_at, updated_at) VALUES ('c', 'w', 'Jira', 'https://jira.example.com', 'none', 'pat', '2', 1, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00')",
        "INSERT INTO analytics_settings (id, workspace_id, working_hours_enabled, working_start_hour, working_end_hour, working_days, updated_at) VALUES ('w', 'w', 0, '09:00', '17:00', '[1,2,3,4,5]', '2026-01-01T00:00:00+00:00')",
    ] {
        sqlx::query(statement).execute(pool).await.unwrap();
    }
    for (id, name, status) in [
        ("1", "In Progress", "in_progress"),
        ("2", "Testing", "ready_for_qa"),
        ("3", "Ready for Release", "ready_for_deploy"),
        ("4", "Done", "completed"),
    ] {
        sqlx::query(
            "INSERT INTO jira_status_mappings (id, connection_id, jira_status_id, jira_status_name, execution_status, created_at, updated_at)
             VALUES (?, 'c', ?, ?, ?, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00')",
        )
        .bind(format!("m{id}")).bind(id).bind(name).bind(status)
        .execute(pool).await.unwrap();
    }

    let created = "2026-03-02T08:00:00+00:00";
    let done = "2026-03-06T08:00:00+00:00";
    let recorded_start = "2026-03-04T12:00:00+00:00";
    let recorded_done = "2026-03-05T20:00:00+00:00";
    // Everything copied from the creation.
    task(pool, "copied", "completed", Some(created), Some(done)).await;
    events(
        pool,
        "copied",
        &[
            ("in_progress", created),
            ("ready_for_deploy", created),
            ("completed", done),
        ],
    )
    .await;
    // A recorded start and completion that the creation date had replaced.
    task(
        pool,
        "recorded",
        "completed",
        Some(created),
        Some(recorded_done),
    )
    .await;
    events(
        pool,
        "recorded",
        &[
            ("in_progress", recorded_start),
            ("completed", recorded_done),
        ],
    )
    .await;
    // Jira does not return its history.
    task(pool, "unread", "completed", Some(created), Some(done)).await;
    events(
        pool,
        "unread",
        &[("in_progress", created), ("completed", done)],
    )
    .await;
    // Finished in Jira since the last sync.
    task(pool, "outdated", "in_progress", Some(created), None).await;
    events(pool, "outdated", &[("in_progress", created)]).await;
    // Not in Jira: only the release copy is certain.
    task(
        pool,
        "local",
        "completed",
        Some(recorded_start),
        Some(recorded_done),
    )
    .await;
    events(
        pool,
        "local",
        &[
            ("in_progress", recorded_start),
            ("ready_for_deploy", recorded_done),
            ("completed", recorded_done),
        ],
    )
    .await;

    let client = FixtureJiraClient::ok();
    for (index, id) in ["copied", "recorded", "unread", "outdated"]
        .into_iter()
        .enumerate()
    {
        let key = format!("OPS-{}", index + 1);
        let jira_id = format!("10{index}");
        sqlx::query(
            "INSERT INTO jira_issues (id, connection_id, jira_issue_id, issue_key, project_key, summary, status, created_at, updated_at)
             VALUES (?, 'c', ?, ?, 'OPS', 'Ship feature', 'Done', ?, ?)",
        )
        .bind(&key).bind(&jira_id).bind(&key).bind(created).bind(created)
        .execute(pool).await.unwrap();
        sqlx::query(
            "INSERT INTO task_jira_links (id, workspace_id, task_instance_id, jira_issue_id, created_at)
             VALUES (?, 'w', ?, ?, ?)",
        )
        .bind(format!("l{index}")).bind(id).bind(&key).bind(created)
        .execute(pool).await.unwrap();

        let mut issue = FixtureJiraClient::sample_issue(
            &jira_id,
            &key,
            "Ship feature",
            "2026-03-06T08:00:00.000+0000",
            false,
        );
        issue.fields.created = Some("2026-03-02T08:00:00.000+0000".to_owned());
        issue.fields.status = Some(JiraNamedValue {
            id: Some("4".to_owned()),
            key: None,
            name: Some("Done".to_owned()),
        });
        client
            .custom_issues
            .lock()
            .unwrap()
            .insert(key.clone(), issue);
        let entry = |id: &str, at: &str, from: &str, to: &str| {
            serde_json::json!({
                "id": id,
                "created": format!("2026-03-{at}:00:00.000+0000"),
                "items": [{ "field": "status", "fromString": from, "toString": to }],
            })
        };
        let history = match id {
            "unread" => serde_json::Value::Null,
            _ => serde_json::json!({ "histories": [
                entry("1", "03T08", "To Do", "In Progress"),
                entry("2", "04T08", "In Progress", "Testing"),
                entry("3", "05T08", "Testing", "Ready for Release"),
                entry("4", "06T08", "Ready for Release", "Done"),
            ]}),
        };
        client.changelogs.lock().unwrap().insert(key, history);
    }
    client
}

async fn task(pool: &SqlitePool, id: &str, status: &str, start: Option<&str>, done: Option<&str>) {
    sqlx::query(
        "INSERT INTO task_instances (id, workspace_id, template_id, assignee_ids, original_due_at, due_at, start_at, completed_at, execution_status, created_at, updated_at)
         VALUES (?, 'w', 'tpl', '[]', '2026-03-09T18:00:00+00:00', '2026-03-09T18:00:00+00:00', ?, ?, ?, '2026-03-02T08:00:00+00:00', '2026-03-06T08:00:00+00:00')",
    )
    .bind(id).bind(start).bind(done).bind(status)
    .execute(pool).await.unwrap();
}

async fn events(pool: &SqlitePool, task: &str, steps: &[(&str, &str)]) {
    let mut from = "pending";
    for (index, (to, at)) in steps.iter().enumerate() {
        sqlx::query(
            "INSERT INTO task_events (id, workspace_id, task_instance_id, event_type, from_execution_status, to_execution_status, occurred_at)
             VALUES (?, 'w', ?, 'execution_status_changed', ?, ?, ?)",
        )
        .bind(format!("{task}-{index}")).bind(task).bind(from).bind(to).bind(at)
        .execute(pool).await.unwrap();
        from = to;
    }
}

/// Every stored time of every task.
async fn stored(pool: &SqlitePool) -> Vec<(String, String, Option<String>)> {
    sqlx::query_as(
        "SELECT id, COALESCE(start_at, ''), completed_at FROM task_instances
         UNION ALL SELECT id, COALESCE(to_execution_status, ''), occurred_at FROM task_events
         ORDER BY 1",
    )
    .fetch_all(pool)
    .await
    .unwrap()
}

fn times<'a>(
    preview: &'a TimeRepairPreview,
    id: &str,
) -> (&'a TaskStageTimes, &'a TaskStageTimes, bool) {
    let task = preview
        .tasks
        .iter()
        .find(|task| task.task_id == id)
        .unwrap();
    (&task.before, &task.after, task.has_conflict)
}

fn hours(times: &TaskStageTimes) -> [Option<i64>; 4] {
    [
        times.waiting,
        times.development,
        times.testing,
        times.release,
    ]
    .map(|minutes| minutes.map(|minutes| minutes / HOUR))
}

#[tokio::test]
async fn the_repair_writes_what_the_preview_showed() {
    let pool = temp_pool().await;
    let client = seed(&pool).await;
    let original = stored(&pool).await;

    let (preview, plan) = time_repair_preview_with_client(&pool, "w", &client)
        .await
        .unwrap();
    assert_eq!(stored(&pool).await, original, "a preview must not write");
    assert_eq!(preview.checked_count, 3);
    assert_eq!(preview.unavailable_keys, ["OPS-3"]);
    assert_eq!(preview.needs_sync_keys, ["OPS-4"]);
    assert_eq!(preview.tasks.len(), 3);

    // The copied task had only a release time, all four days of it.
    let (before, after, has_conflict) = times(&preview, "copied");
    assert_eq!(hours(before), [None, None, None, Some(96)]);
    assert_eq!(hours(after), [Some(24); 4]);
    assert!(!has_conflict);
    // The recorded start is back. Jira had it in testing before that, so only
    // the release handoff that follows it is taken over.
    let (before, after, has_conflict) = times(&preview, "recorded");
    assert_eq!(hours(before), [None, Some(84), None, None]);
    assert_eq!(hours(after), [Some(52), Some(20), None, Some(12)]);
    assert!(has_conflict);
    let (before, after, _) = times(&preview, "local");
    assert_eq!(hours(before), hours(after));

    let waiting = &preview.stages[0];
    assert_eq!((waiting.measured_before, waiting.measured_after), (1, 3));

    // A task that changes after the preview, and one that was not approved.
    sqlx::query(
        "UPDATE task_instances SET start_at = '2026-03-04T13:00:00+00:00' WHERE id = 'local'",
    )
    .execute(&pool)
    .await
    .unwrap();
    let skip = ["recorded".to_owned()];
    let result = time_repair_apply(&pool, &plan, &skip).await.unwrap();
    assert_eq!((result.repaired_count, result.changed_since_count), (1, 1));

    let (again, plan) = time_repair_preview_with_client(&pool, "w", &client)
        .await
        .unwrap();
    let mut left: Vec<&str> = again
        .tasks
        .iter()
        .map(|task| task.task_id.as_str())
        .collect();
    left.sort();
    assert_eq!(left, ["local", "recorded"]);
    let result = time_repair_apply(&pool, &plan, &[]).await.unwrap();
    assert_eq!((result.repaired_count, result.changed_since_count), (2, 0));

    // Nothing is left to repair, and a normal sync keeps the result.
    let (last, _) = time_repair_preview_with_client(&pool, "w", &client)
        .await
        .unwrap();
    assert!(last.tasks.is_empty(), "{:?}", last.tasks);
    let repaired: Vec<_> = completed_only(stored(&pool).await);
    jira_sync::sync_linked_jira_tasks_with_client(&pool, "w", None, "c", &client)
        .await
        .unwrap();
    assert_eq!(completed_only(stored(&pool).await), repaired);
}

/// Without the open task, which a sync updates, and the unread one.
fn completed_only(
    rows: Vec<(String, String, Option<String>)>,
) -> Vec<(String, String, Option<String>)> {
    rows.into_iter()
        .filter(|(id, ..)| !id.contains("outdated") && !id.contains("unread"))
        .collect()
}
