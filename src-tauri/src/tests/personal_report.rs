//! The personal report covers all of a person's work in the period, not only
//! completed tasks, and derives blockers, a scorecard, and improvement rules
//! from it.

use super::analytics_dataset::seed;
use super::support::temp_pool;
use crate::application::analytics;
use crate::domain::types::{
    PersonalKpiAnalysis, PersonalKpiAnalysisInput, PersonalReportThresholds,
};
use sqlx::SqlitePool;

/// Same period as the dataset seed: 2026-03-07 to 2026-03-14. Working hours
/// are off so every duration is plain calendar minutes.
async fn report(
    pool: &SqlitePool,
    granularity: &str,
    thresholds: Option<PersonalReportThresholds>,
) -> PersonalKpiAnalysis {
    analytics::personal_kpi_analysis(
        pool,
        PersonalKpiAnalysisInput {
            workspace_id: "w".to_owned(),
            period_start: "2026-03-07T00:00:00Z".to_owned(),
            period_end: "2026-03-14T00:00:00Z".to_owned(),
            granularity: granularity.to_owned(),
            person_id: None,
            person_ids: None,
            team_id: Some("core".to_owned()),
            working_days: None,
            working_start_hour: None,
            working_end_hour: None,
            working_hours_enabled: Some(false),
            thresholds,
        },
    )
    .await
    .unwrap()
}

#[tokio::test]
async fn personal_report_covers_open_completed_and_cancelled_work() {
    let pool = temp_pool().await;
    seed(&pool).await;
    let analysis = report(&pool, "weekly", None).await;

    assert_eq!(analysis.as_of, "2026-03-14T00:00:00+00:00");
    assert_eq!(analysis.people.len(), 1);
    let ana = &analysis.people[0];
    assert_eq!(ana.person_id, "ana");

    // Open, completed, and cancelled work are all in scope now.
    assert_eq!(ana.assigned_count, 3);
    assert_eq!(ana.completed_count, 1);
    assert_eq!(ana.in_progress_count, 1);
    assert_eq!(ana.open_count, 0);
    assert_eq!(ana.cancelled_count, 1);
    assert_eq!(ana.completion_rate, 0.5);
    let order: Vec<&str> = ana.tasks.iter().map(|t| t.task_id.as_str()).collect();
    assert_eq!(order, ["open-old", "done-in", "cancelled-in"]);

    // On time is measured against the first plan, so the postponed task is late.
    assert_eq!(ana.on_time_count, 0);
    assert_eq!(ana.on_time_sample, 1);
    assert_eq!(ana.postponed_count, 1);
    let done = &ana.tasks[1];
    assert_eq!(done.is_on_time, Some(false));
    assert_eq!(
        done.commitment_at.as_deref(),
        Some("2026-03-09T18:00:00+00:00")
    );
    assert_eq!(done.slip_minutes, Some(21 * 60));
    assert_eq!(done.postponement_reasons, ["Waiting on API"]);
    assert_eq!(done.total_time_minutes, Some(54 * 60));
    assert_eq!(done.dev_time_minutes, Some(27 * 60));
    assert_eq!(done.deploy_time_minutes, Some(27 * 60));
    assert_eq!(
        done.reviews[0].resolved_at.as_deref(),
        Some("2026-03-11T09:00:00+00:00")
    );
    assert!(ana.tasks[0].is_overdue);
    assert_eq!(ana.tasks[2].is_on_time, None);

    // Only the note created in the period counts; the old problem is still open.
    assert_eq!(ana.note_count, 1);
    assert_eq!(ana.problem_count, 0);
    assert_eq!(ana.unresolved_problem_count, 1);
    assert_eq!(ana.review_count, 1);
    assert_eq!(ana.average_quality_score, Some(3.0));

    // The resolved review flag is not a blocker; everything else is.
    let kinds: Vec<&str> = ana.blockers.iter().map(|b| b.kind.as_str()).collect();
    assert_eq!(
        kinds,
        [
            "stalled_in_progress",
            "open_problem",
            "overdue",
            "overdue_follow_up"
        ]
    );
    let stalled = &ana.blockers[0];
    assert_eq!(stalled.severity, "high");
    assert_eq!(stalled.task_id.as_deref(), Some("open-old"));
    assert_eq!(stalled.since, "2026-03-02T09:00:00+00:00");
    assert_eq!(stalled.age_minutes, (11 * 24 + 15) * 60);
    assert_eq!(ana.blockers[1].detail.as_deref(), Some("No staging access"));
    assert_eq!(ana.blockers[3].source_id, "fu-open");

    assert_eq!(ana.flow.wip_count, 1);
    assert_eq!(ana.flow.stalled_count, 1);
    assert_eq!(ana.flow.overdue_open_count, 1);
    assert_eq!(ana.flow.carried_over_count, 1);
    assert_eq!(ana.flow.cycle_time_median_minutes, Some((54 * 60) as f64));
    assert_eq!(ana.flow.deploy_wait_median_minutes, Some((27 * 60) as f64));
    // done-in never went to QA, so testing is not measured instead of zero.
    let stages: Vec<(&str, i64)> = ana
        .flow
        .stages
        .iter()
        .map(|s| (s.stage.as_str(), s.sample_size))
        .collect();
    assert_eq!(
        stages,
        [
            ("waiting", 1),
            ("development", 1),
            ("testing", 0),
            ("release", 1)
        ]
    );
    assert_eq!(ana.flow.stages[2].median_minutes, None);
    assert_eq!(done.qa_time_minutes, None);
    let spans: Vec<&str> = done.stage_spans.iter().map(|s| s.stage.as_str()).collect();
    assert_eq!(spans, ["development", "release"]);

    // Time in development, clipped to the period and merged: open-old runs
    // from the period start to the end (7 days), done-in (Mar 8 09:00 to
    // Mar 9 12:00) lies inside it, so it adds nothing.
    assert_eq!(ana.flow.busy_minutes, Some(7 * 24 * 60));
    assert_eq!(ana.flow.available_minutes, Some(7 * 24 * 60));
    assert_eq!(ana.flow.dev_time_median_minutes, Some((27 * 60) as f64));
    // The 27-hour deploy wait is over the one-day default limit.
    assert_eq!(ana.flow.deploy_wait_over_limit_count, 1);

    // With the default minimum sample of 3, one or two items are not enough
    // to score anything, so the scorecard stays empty instead of 0 or 100.
    let scores = |analysis: &PersonalKpiAnalysis| -> Vec<(String, Option<f64>)> {
        analysis.people[0]
            .scorecard
            .dimensions
            .iter()
            .map(|d| (d.key.clone(), d.score))
            .collect()
    };
    assert!(scores(&analysis).iter().all(|(_, score)| score.is_none()));
    assert_eq!(ana.scorecard.overall, None);
    assert_eq!(ana.scorecard.dimensions[0].inputs.len(), 2);

    // With a minimum of 1 every dimension scores from counted events.
    let any_sample = PersonalReportThresholds {
        min_sample: 1,
        ..PersonalReportThresholds::default()
    };
    let small = report(&pool, "weekly", Some(any_sample)).await;
    let scores: Vec<(String, Option<f64>)> = scores(&small);
    let scores: Vec<(&str, Option<f64>)> = scores.iter().map(|(k, v)| (k.as_str(), *v)).collect();
    assert_eq!(
        scores,
        [
            ("delivery", Some(75.0)),
            ("predictability", Some(25.0)),
            ("quality", Some(25.0)),
            // Stalled (0), developed within three days (100), and released
            // after more than one (0).
            ("flow", Some(33.3)),
            ("collaboration", Some(66.7)),
        ]
    );
    assert_eq!(small.people[0].scorecard.overall, Some(45.0));
    assert_eq!(small.people[0].scorecard.overall_confidence, "low");

    // Rate rules wait for three samples; count rules fire at once.
    let codes: Vec<&str> = ana.improvements.iter().map(|i| i.code.as_str()).collect();
    assert_eq!(codes, ["stalled_work", "overdue_follow_ups"]);
    assert_eq!(ana.improvements[0].task_ids, ["open-old"]);

    // The trend counts real activity instead of completed tasks only.
    assert_eq!(analysis.trend.len(), 1);
    let week = &analysis.trend[0];
    assert_eq!(week.assigned_count, 3);
    assert_eq!(week.completed_count, 1);
    assert_eq!(week.carried_over_count, 1);
    assert_eq!(week.completion_rate, 0.5);

    assert_eq!(analysis.coverage.task_count, 3);
    assert_eq!(analysis.coverage.task_count_with_duration, 1);
    assert_eq!(analysis.methodology.len(), 7);
}

#[tokio::test]
async fn personal_report_thresholds_change_what_counts_as_a_blocker() {
    let pool = temp_pool().await;
    seed(&pool).await;
    let relaxed = PersonalReportThresholds {
        stalled_working_days: 30.0,
        waiting_deploy_working_days: 2.0,
        min_sample: 1,
        ..PersonalReportThresholds::default()
    };
    let analysis = report(&pool, "custom", Some(relaxed.clone())).await;
    let ana = &analysis.people[0];

    assert_eq!(analysis.thresholds, relaxed);
    assert!(ana.blockers.iter().all(|b| b.kind != "stalled_in_progress"));
    assert_eq!(ana.flow.stalled_count, 0);
    // A 27-hour deploy wait is within two days, so flow is fully healthy.
    assert_eq!(ana.scorecard.dimensions[3].score, Some(100.0));
}

#[tokio::test]
async fn work_long_in_testing_is_a_blocker_but_not_stalled_development() {
    let pool = temp_pool().await;
    seed(&pool).await;
    for statement in [
        "INSERT INTO task_instances (id, workspace_id, template_id, assignee_ids, original_due_at, due_at, start_at, execution_status, created_at, updated_at)
         VALUES ('in-qa', 'w', 'tpl', '[\"ana\"]', '2026-03-20T18:00:00+00:00', '2026-03-20T18:00:00+00:00', '2026-03-08T09:00:00+00:00', 'ready_for_qa', '2026-03-08T08:00:00+00:00', '2026-03-11T00:00:00+00:00')",
        "INSERT INTO task_events (id, workspace_id, task_instance_id, event_type, from_execution_status, to_execution_status, occurred_at)
         VALUES ('qa1', 'w', 'in-qa', 'execution_status_changed', 'pending', 'in_progress', '2026-03-08T09:00:00+00:00')",
        "INSERT INTO task_events (id, workspace_id, task_instance_id, event_type, from_execution_status, to_execution_status, occurred_at)
         VALUES ('qa2', 'w', 'in-qa', 'execution_status_changed', 'in_progress', 'ready_for_qa', '2026-03-11T00:00:00+00:00')",
    ] {
        sqlx::query(statement).execute(&pool).await.unwrap();
    }

    let analysis = report(&pool, "custom", None).await;
    let ana = &analysis.people[0];
    let testing: Vec<_> = ana
        .blockers
        .iter()
        .filter(|b| b.kind == "waiting_qa")
        .collect();
    assert_eq!(testing.len(), 1);
    assert_eq!(testing[0].task_id.as_deref(), Some("in-qa"));
    // Three days in testing against a limit of two.
    assert_eq!(testing[0].age_minutes, 3 * 24 * 60);
    // Only work in progress can stall, so the task is not counted there.
    let not_stalled = &ana.scorecard.dimensions[3].inputs[0];
    assert_eq!(
        (not_stalled.key.as_str(), not_stalled.sample_size),
        ("not_stalled", 1)
    );

    let patient = PersonalReportThresholds {
        testing_working_days: 5.0,
        ..PersonalReportThresholds::default()
    };
    let relaxed = report(&pool, "custom", Some(patient)).await;
    assert!(relaxed.people[0]
        .blockers
        .iter()
        .all(|b| b.kind != "waiting_qa"));
}

#[tokio::test]
async fn saved_reports_from_before_the_rework_still_load() {
    let legacy = serde_json::json!({
        "periodStart": "2026-03-07T00:00:00Z",
        "periodEnd": "2026-03-14T00:00:00Z",
        "granularity": "custom",
        "personId": null,
        "personIds": null,
        "teamId": null,
        "people": [],
        "trend": [],
        "coverage": {
            "taskCount": 0, "taskCountWithDuration": 0, "taskCountMissingDuration": 0,
            "observationCount": 0, "reviewCount": 0, "evidenceCount": 0, "peopleCount": 0,
            "multiAssigneeTaskCount": 0, "taskCountUnlinkedJira": 0, "taskCountLinkedJira": 0
        },
        "methodology": [],
        "globalLabelsBreakdown": [],
        "totalUnlinkedJiraCount": 0,
        "totalLinkedJiraCount": 0,
        "totalDevTimeMinutes": 0,
        "totalDeployTimeMinutes": 0,
        "averageDevScore": 55.0,
        "averageDeployScore": null,
        "averageCommentScore": null,
        "totalTasks": []
    });
    let parsed: PersonalKpiAnalysis = serde_json::from_value(legacy).unwrap();
    assert_eq!(parsed.thresholds, PersonalReportThresholds::default());
    assert_eq!(parsed.as_of, "");
}
