//! The weekly report: sections built from the same facts as the personal
//! report, stored as an immutable, versioned snapshot.

use super::analytics_dataset::seed;
use super::support::temp_pool;
use crate::application::analytics;
use crate::domain::types::{ReportGenerateInput, WorkspaceIdInput};
use serde_json::Value;
use sqlx::SqlitePool;

/// Same period as the dataset seed: 2026-03-07 to 2026-03-14, team "core"
/// (Ana only). Working hours are off so durations are calendar minutes.
async fn generate(pool: &SqlitePool, name: &str, min_importance: &str) -> Value {
    let snapshot = analytics::report_snapshot_generate(
        pool,
        ReportGenerateInput {
            workspace_id: "w".to_owned(),
            name: name.to_owned(),
            period_start: "2026-03-07T00:00:00Z".to_owned(),
            period_end: "2026-03-14T00:00:00Z".to_owned(),
            min_importance: Some(min_importance.to_owned()),
            include_non_observable: Some(true),
            team_id: Some("core".to_owned()),
            locale: Some("fa".to_owned()),
            working_hours_enabled: Some(false),
            ..ReportGenerateInput::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(snapshot.schema_version, 3);
    assert_eq!(snapshot.locale, "fa");
    assert_eq!(snapshot.team_id.as_deref(), Some("core"));
    serde_json::from_str(&snapshot.snapshot_json).unwrap()
}

fn ids(list: &Value, field: &str) -> Vec<String> {
    list.as_array()
        .unwrap()
        .iter()
        .map(|item| item[field].as_str().unwrap().to_owned())
        .collect()
}

#[tokio::test]
async fn weekly_report_has_every_section_for_the_team() {
    let pool = temp_pool().await;
    seed(&pool).await;
    let report = generate(&pool, "Week 10", "low").await;

    assert_eq!(report["teamName"], "Core");
    assert_eq!(report["asOf"], "2026-03-14T00:00:00+00:00");
    assert_eq!(report["excludedCount"], 0);

    let summary = &report["summary"];
    assert_eq!(summary["deliveredCount"], 1);
    assert_eq!(summary["onTimeCount"], 0);
    assert_eq!(summary["onTimeSample"], 1);
    assert_eq!(summary["carriedOverCount"], 1);
    assert_eq!(summary["cancelledCount"], 1);
    assert_eq!(summary["inProgressCount"], 1);
    assert_eq!(summary["overdueCount"], 1);
    assert_eq!(summary["postponedTaskCount"], 1);
    assert_eq!(summary["reviewCount"], 1);
    assert_eq!(summary["firstPassSample"], 1);
    assert_eq!(summary["firstPassCount"], 0);
    assert_eq!(summary["openFlagCount"], 0);
    assert_eq!(summary["followUpsOverdue"], 1);
    assert_eq!(summary["problemsOpen"], 1);
    assert_eq!(summary["blockerCount"], 4);
    // Three days of waiting, 27 hours of development and 27 of release; the
    // task never went to QA.
    let day = 24 * 60;
    assert_eq!(
        summary["stages"],
        serde_json::json!([
            { "stage": "waiting", "medianMinutes": 3.0 * day as f64, "sampleSize": 1, "limitMinutes": 5 * day, "withinLimitCount": 1 },
            { "stage": "development", "medianMinutes": 1620.0, "sampleSize": 1, "limitMinutes": 3 * day, "withinLimitCount": 1 },
            { "stage": "testing", "medianMinutes": null, "sampleSize": 0, "limitMinutes": 2 * day, "withinLimitCount": 0 },
            { "stage": "release", "medianMinutes": 1620.0, "sampleSize": 1, "limitMinutes": day, "withinLimitCount": 0 },
        ])
    );
    assert_eq!(summary["cycleTimeMedianMinutes"], 54.0 * 60.0);

    // Delivered work, grouped by label and by Jira epic ("" means none).
    assert_eq!(ids(&report["delivered"], "taskId"), ["done-in"]);
    let done = &report["delivered"][0];
    assert_eq!(done["onTime"], false);
    assert_eq!(done["jiraKeys"][0], "OPS-1");
    assert_eq!(done["postponementReasons"][0], "Waiting on API");
    assert_eq!(done["latestReviewOutcome"], "needs_follow_up");
    assert_eq!(done["evidenceCount"], 1);
    assert_eq!(report["deliveredByLabel"][0]["key"], "");
    assert_eq!(report["deliveredByEpic"][0]["count"], 1);

    // Current work by status and by person.
    assert_eq!(ids(&report["currentWork"], "taskId"), ["open-old"]);
    assert_eq!(report["currentWork"][0]["status"], "in_progress");
    assert_eq!(report["currentWork"][0]["overdue"], true);
    assert_eq!(report["currentByStatus"][0]["key"], "in_progress");
    let load = &report["currentByPerson"][0];
    assert_eq!(
        (
            load["name"].as_str(),
            load["inProgress"].as_i64(),
            load["overdue"].as_i64()
        ),
        (Some("Ana"), Some(1), Some(1))
    );

    // Slipped: the late, postponed delivery and the overdue open task.
    let mut slipped = ids(&report["slipped"], "taskId");
    slipped.sort();
    assert_eq!(slipped, ["done-in", "open-old"]);

    // Reviews, follow-ups, risks, problems, and the team table.
    assert_eq!(report["reviews"][0]["reviewerName"], "Bob");
    assert_eq!(
        report["reviews"][0]["resolvedAt"],
        "2026-03-11T09:00:00+00:00"
    );
    assert_eq!(ids(&report["followUps"], "id"), ["fu-open"]);
    assert_eq!(report["followUps"][0]["latestUpdate"], "Pinged infra");
    assert_eq!(report["risks"][0]["kind"], "stalled_in_progress");
    assert_eq!(report["risks"][0]["personNames"][0], "Ana");
    assert_eq!(ids(&report["problems"], "id"), ["prob-old"]);
    assert_eq!(report["team"][0]["name"], "Ana");
    assert_eq!(report["team"][0]["completed"], 1);
    assert_eq!(report["team"][0]["blockers"], 4);
    assert_eq!(report["nextWeek"].as_array().unwrap().len(), 0);
    assert_eq!(report["methodology"].as_array().unwrap().len(), 8);
}

/// Inputs and outputs per day for the seed's week (UTC, team "core"):
/// Ana's three tasks are open at the start; one is cancelled on 03-09 and
/// one delivered on 03-10, reviewed the same day.
#[tokio::test]
async fn weekly_flow_splits_inputs_and_outputs_by_day() {
    let pool = temp_pool().await;
    seed(&pool).await;
    let report = generate(&pool, "Week 10", "medium").await;
    let flow = &report["flow"];

    assert_eq!(flow["granularity"], "day");
    assert_eq!(flow["openAtStart"], 3);
    let buckets = flow["buckets"].as_array().unwrap();
    assert_eq!(buckets.len(), 7);
    assert_eq!(buckets[0]["start"], "2026-03-07T00:00:00+00:00");
    assert_eq!(buckets[6]["end"], "2026-03-14T00:00:00+00:00");
    assert!(buckets.iter().all(|b| b["complete"] == true));

    let open: Vec<i64> = buckets
        .iter()
        .map(|b| b["openAtEnd"].as_i64().unwrap())
        .collect();
    assert_eq!(open, [3, 3, 2, 1, 1, 1, 1]);
    assert_eq!(buckets[2]["cancelled"], 1);
    assert_eq!(buckets[3]["delivered"], 1);
    assert_eq!(buckets[3]["deliveredPoints"], 2);
    assert_eq!(buckets[3]["reviews"], 1);

    // Totals cover all work, matching the summary, and equal the ranges' sum.
    let totals = &flow["totals"];
    assert_eq!(totals["delivered"], report["summary"]["deliveredCount"]);
    assert_eq!(totals["created"], report["summary"]["createdCount"]);
    assert_eq!(totals["reviews"], report["summary"]["reviewCount"]);
    assert_eq!(totals["openAtEnd"], 1);
    for key in [
        "created",
        "delivered",
        "cancelled",
        "followUpsOpened",
        "followUpsClosed",
        "problemsRaised",
        "problemsResolved",
        "reviews",
    ] {
        let sum: i64 = buckets.iter().map(|b| b[key].as_i64().unwrap()).sum();
        assert_eq!(totals[key].as_i64().unwrap(), sum, "{key}");
    }
}

#[tokio::test]
async fn weekly_filters_shape_lists_but_not_the_summary() {
    let pool = temp_pool().await;
    seed(&pool).await;
    sqlx::query("UPDATE task_instances SET importance = 'low' WHERE id = 'done-in'")
        .execute(&pool)
        .await
        .unwrap();
    let report = generate(&pool, "Week 10 (medium+)", "medium").await;

    assert_eq!(report["delivered"].as_array().unwrap().len(), 0);
    assert_eq!(report["summary"]["deliveredCount"], 1);
    assert_eq!(report["excludedCount"], 1);

    let listed = analytics::report_snapshot_list(
        &pool,
        WorkspaceIdInput {
            workspace_id: "w".to_owned(),
        },
    )
    .await
    .unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].report_kind, "weekly");
}

#[tokio::test]
async fn weekly_report_rejects_a_team_from_another_workspace() {
    let pool = temp_pool().await;
    seed(&pool).await;
    let error = analytics::report_snapshot_generate(
        &pool,
        ReportGenerateInput {
            workspace_id: "w".to_owned(),
            name: "Wrong team".to_owned(),
            period_start: "2026-03-07T00:00:00Z".to_owned(),
            period_end: "2026-03-14T00:00:00Z".to_owned(),
            team_id: Some("missing".to_owned()),
            ..ReportGenerateInput::default()
        },
    )
    .await;
    assert!(error.is_err());
}

/// Records no one in the report's people owns still show up as risks.
#[tokio::test]
async fn weekly_risks_include_work_nobody_in_scope_owns() {
    let pool = temp_pool().await;
    seed(&pool).await;
    for sql in [
        // Overdue and assigned to no one.
        "INSERT INTO task_instances (id, workspace_id, template_id, assignee_ids, original_due_at, due_at, execution_status, created_at, updated_at)
         VALUES ('nobody-late', 'w', 'tpl', '[]', '2026-03-10T18:00:00+00:00', '2026-03-10T18:00:00+00:00', 'pending', '2026-03-05T09:00:00+00:00', '2026-03-05T09:00:00+00:00')",
        // A problem about no one in particular.
        "INSERT INTO observations (id, workspace_id, title, detail, entry_kind, importance, created_at)
         VALUES ('prob-nobody', 'w', 'Build server down', 'CI is offline', 'problem', 'high', '2026-03-09T09:00:00+00:00')",
        // The lead's own overdue follow-up.
        "INSERT INTO follow_up_actions (id, workspace_id, title, description, owner_type, due_at, status, created_at, updated_at)
         VALUES ('fu-lead', 'w', 'Approve budget', '', 'self', '2026-03-11T09:00:00+00:00', 'open', '2026-03-08T09:00:00+00:00', '2026-03-08T09:00:00+00:00')",
        // A follow-up on Ana's task that Bob (another team) owns.
        "INSERT INTO follow_up_actions (id, workspace_id, task_instance_id, title, description, owner_type, assignee_person_id, due_at, status, created_at, updated_at)
         VALUES ('fu-bob', 'w', 'open-old', 'Review the API contract', '', 'person', 'bob', '2026-03-11T09:00:00+00:00', 'open', '2026-03-08T09:00:00+00:00', '2026-03-08T09:00:00+00:00')",
    ] {
        sqlx::query(sql).execute(&pool).await.unwrap();
    }
    let risk = |report: &Value, source: &str| {
        report["risks"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["sourceId"] == source)
            .cloned()
    };

    // Team "core": Bob's follow-up on Ana's task appears under Bob's name.
    // Unassigned work belongs to no team, so it is not in a team report.
    let team = generate(&pool, "Week 10", "low").await;
    let bob = risk(&team, "fu-bob").expect("follow-up owned outside the team");
    assert_eq!(bob["kind"], "overdue_follow_up");
    assert_eq!(bob["ownerKind"], "people");
    assert_eq!(bob["personNames"][0], "Bob");
    for source in ["nobody-late", "prob-nobody", "fu-lead"] {
        assert!(
            risk(&team, source).is_none(),
            "{source} is outside the team"
        );
    }
    assert_eq!(team["summary"]["blockerCount"], 5);

    // The whole workspace: unassigned work and the lead's follow-up appear.
    let snapshot = analytics::report_snapshot_generate(
        &pool,
        ReportGenerateInput {
            workspace_id: "w".to_owned(),
            name: "Week 10, everyone".to_owned(),
            period_start: "2026-03-07T00:00:00Z".to_owned(),
            period_end: "2026-03-14T00:00:00Z".to_owned(),
            working_hours_enabled: Some(false),
            ..ReportGenerateInput::default()
        },
    )
    .await
    .unwrap();
    let workspace: Value = serde_json::from_str(&snapshot.snapshot_json).unwrap();
    let late = risk(&workspace, "nobody-late").expect("unassigned overdue task");
    assert_eq!(late["kind"], "overdue");
    assert_eq!(late["ownerKind"], "unassigned");
    assert_eq!(late["personNames"].as_array().unwrap().len(), 0);
    let problem = risk(&workspace, "prob-nobody").expect("problem naming no one");
    assert_eq!(problem["kind"], "open_problem");
    assert_eq!(problem["severity"], "high");
    assert_eq!(problem["ownerKind"], "unassigned");
    let lead = risk(&workspace, "fu-lead").expect("the lead's own follow-up");
    assert_eq!(lead["ownerKind"], "self");
    // Bob is in scope here, so his follow-up comes from his own blockers.
    assert_eq!(risk(&workspace, "fu-bob").unwrap()["personNames"][0], "Bob");
    let risks = workspace["risks"].as_array().unwrap();
    assert_eq!(workspace["summary"]["blockerCount"], risks.len());
    // Each blocker is listed once.
    let mut keys: Vec<String> = risks
        .iter()
        .map(|r| format!("{}:{}", r["kind"], r["sourceId"]))
        .collect();
    keys.sort();
    keys.dedup();
    assert_eq!(keys.len(), risks.len());
}

#[tokio::test]
async fn weekly_report_groups_work_by_team_and_first_label() {
    let pool = temp_pool().await;
    seed(&pool).await;
    for sql in [
        "INSERT INTO teams (id, workspace_id, name, created_at) VALUES ('web', 'w', 'Web', '2026-01-01T00:00:00+00:00')",
        "INSERT INTO people (id, workspace_id, team_id, display_name, created_at) VALUES ('cara', 'w', 'web', 'Cara', '2026-01-01T00:00:00+00:00')",
        // Shared by Ana (Core) and Cara (Web): it counts for both teams.
        "INSERT INTO task_instances (id, workspace_id, template_id, assignee_ids, labels_json, original_due_at, due_at, completed_at, execution_status, created_at, updated_at)
         VALUES ('shared', 'w', 'tpl', '[\"ana\",\"cara\"]', '[]', '2026-03-12T18:00:00+00:00', '2026-03-12T18:00:00+00:00', '2026-03-11T12:00:00+00:00', 'completed', '2026-03-08T09:00:00+00:00', '2026-03-11T12:00:00+00:00')",
        "UPDATE task_instances SET labels_json = '[\"backend\",\"api\"]' WHERE id = 'done-in'",
        "UPDATE task_instances SET labels_json = '[\"frontend\"]' WHERE id = 'open-old'",
    ] {
        sqlx::query(sql).execute(&pool).await.unwrap();
    }
    let row = |rows: &Value, field: &str, key: Value| {
        rows.as_array()
            .unwrap()
            .iter()
            .find(|r| r[field] == key)
            .cloned()
            .unwrap_or_else(|| panic!("no row {key}"))
    };

    // Whole workspace: one row per team, people without a team last.
    let snapshot = analytics::report_snapshot_generate(
        &pool,
        ReportGenerateInput {
            workspace_id: "w".to_owned(),
            name: "Week 10, everyone".to_owned(),
            period_start: "2026-03-07T00:00:00Z".to_owned(),
            period_end: "2026-03-14T00:00:00Z".to_owned(),
            working_hours_enabled: Some(false),
            ..ReportGenerateInput::default()
        },
    )
    .await
    .unwrap();
    let workspace: Value = serde_json::from_str(&snapshot.snapshot_json).unwrap();
    let teams = &workspace["teams"];
    let names: Vec<&str> = teams
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["Core", "Web", ""]);
    let core = row(teams, "teamId", "core".into());
    assert_eq!(core["people"], 1);
    assert_eq!(core["delivered"], 2, "done-in and the shared task");
    assert_eq!(core["inFlight"], 1, "open-old");
    let web = row(teams, "teamId", "web".into());
    assert_eq!(web["people"], 1);
    assert_eq!(web["delivered"], 1, "the shared task");
    let none = row(teams, "teamId", Value::Null);
    assert_eq!(none["people"], 1, "Bob has no team");
    assert_eq!(none["delivered"], 1, "bob-done");

    // People carry their team.
    let ana = row(&workspace["team"], "personId", "ana".into());
    assert_eq!(ana["teamId"], "core");
    assert_eq!(ana["teamName"], "Core");
    let bob = row(&workspace["team"], "personId", "bob".into());
    assert_eq!(bob["teamName"], Value::Null);

    // Team "core": only its own row; labels group by first label and add up.
    let report = generate(&pool, "Week 10", "low").await;
    assert_eq!(report["teams"][0]["teamId"], "core");
    assert_eq!(
        report["teams"][0]["delivered"],
        report["summary"]["deliveredCount"]
    );
    assert!(report["teams"]
        .as_array()
        .unwrap()
        .iter()
        .all(|t| t["teamId"] != "web"));
    let labels = &report["labels"];
    assert_eq!(row(labels, "label", "backend".into())["delivered"], 1);
    assert_eq!(row(labels, "label", "frontend".into())["inFlight"], 1);
    assert!(labels
        .as_array()
        .unwrap()
        .iter()
        .all(|l| l["label"] != "api"));
    let unlabelled = labels.as_array().unwrap().last().unwrap();
    assert_eq!(unlabelled["label"], "");
    let delivered: i64 = labels
        .as_array()
        .unwrap()
        .iter()
        .map(|l| l["delivered"].as_i64().unwrap())
        .sum();
    assert_eq!(
        delivered,
        report["summary"]["deliveredCount"].as_i64().unwrap()
    );
}
