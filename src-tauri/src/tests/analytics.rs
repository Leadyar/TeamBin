use super::support::{temp_pool, TempDirGuard};
use crate::application::{analytics, followups, operations, quality, workspace};
use crate::domain::types::*;
use crate::domain::{validate_metric_type, validate_period};

#[test]
fn kpi_definitions_accept_only_explainable_metric_types() {
    assert!(validate_metric_type("completion_rate").is_ok());
    assert!(validate_metric_type("opaque_score").is_err());
    assert!(validate_period("2026-01-01T00:00:00Z", "2026-01-02T00:00:00Z").is_ok());
    assert!(validate_period("2026-01-02T00:00:00Z", "2026-01-01T00:00:00Z").is_err());
}

#[tokio::test]
async fn report_snapshots_are_immutable() {
    let pool = temp_pool().await;
    sqlx::query("INSERT INTO workspaces (id, name, timezone, created_at) VALUES ('w', 'Core', 'UTC', '2026-01-01T00:00:00Z')")
        .execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO report_snapshots (id, workspace_id, name, period_start, period_end, snapshot_json, input_watermark, finalized_at) VALUES ('r', 'w', 'Weekly', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z', '{}', '2026-01-02T00:00:00Z', '2026-01-02T00:00:00Z')")
        .execute(&pool).await.unwrap();
    assert!(
        sqlx::query("UPDATE report_snapshots SET name = 'changed' WHERE id = 'r'")
            .execute(&pool)
            .await
            .is_err()
    );
}

#[tokio::test]
async fn v2_workflow_multimodal_evidence_person_kpis_and_importance_filter() {
    let dir = TempDirGuard::new("teambin-v2-test");
    let attachments_dir = dir.0.join("attachments");
    std::fs::create_dir_all(&attachments_dir).unwrap();
    let pool = temp_pool().await;

    let ws = workspace::seed_sample_workspace(
        &pool,
        SeedSampleWorkspaceInput {
            name: Some("Operations Hub".to_owned()),
            timezone: Some("UTC".to_owned()),
            locale: None,
        },
    )
    .await
    .unwrap();

    let people = workspace::person_list(
        &pool,
        WorkspaceIdInput {
            workspace_id: ws.id.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(people.len(), 3);
    let sara = people
        .iter()
        .find(|p| p.display_name == "Sara Nouri")
        .unwrap();

    let make_ws_in = || WorkspaceIdInput {
        workspace_id: ws.id.clone(),
    };
    assert_eq!(
        workspace::team_list(&pool, make_ws_in())
            .await
            .unwrap()
            .len(),
        2
    );
    assert!(
        operations::task_list(
            &pool,
            TaskListInput {
                workspace_id: ws.id.clone(),
                execution_status: None,
                verification_status: None,
                assignee_id: None,
                limit: None,
                offset: None,
            },
        )
        .await
        .unwrap()
        .len()
            >= 10
    );
    assert_eq!(
        operations::checklist_instance_list(&pool, make_ws_in())
            .await
            .unwrap()
            .len(),
        2
    );
    assert!(
        quality::observation_list(&pool, make_ws_in())
            .await
            .unwrap()
            .len()
            >= 3
    );
    assert!(
        quality::evidence_list(
            &pool,
            EvidenceListInput {
                workspace_id: ws.id.clone(),
                task_instance_id: None,
                observation_id: None,
            },
        )
        .await
        .unwrap()
        .len()
            >= 4
    );
    assert!(
        crate::application::jira_sync::jira_issue_list(
            &pool,
            JiraIssueListInput {
                workspace_id: ws.id.clone(),
                connection_id: None,
            },
        )
        .await
        .unwrap()
        .len()
            >= 3
    );
    assert!(
        analytics::kpi_snapshot_list(&pool, make_ws_in())
            .await
            .unwrap()
            .len()
            >= 4
    );
    assert!(
        analytics::report_snapshot_list(&pool, make_ws_in())
            .await
            .unwrap()
            .len()
            >= 2
    );

    // Quick-create high-importance non-observable task for Sara
    let created = operations::quick_create_task(
        &pool,
        QuickCreateTaskInput {
            workspace_id: ws.id.clone(),
            name: "Architecture mentoring session".to_owned(),
            description: Some("Discuss service boundaries".to_owned()),
            checklist_template_id: None,
            assignee_id: Some(sara.id.clone()),
            assignee_ids: None,
            labels: None,
            start_at: None,
            qa_at: None,
            ready_at: None,
            due_at: "2026-06-15T10:00:00Z".to_owned(),
            deadline_at: None,
            execution_status: None,
            importance: Some("high".to_owned()),
            outcome_visibility: Some("non_observable".to_owned()),
            created_at: Some("2026-06-14T08:00:00Z".to_owned()),
            completed_at: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(created.task.importance, "high");
    assert_eq!(created.task.outcome_visibility, "non_observable");

    // Complete task & attach link + text evidence + rated review
    let completed = operations::task_set_execution_status(
        &pool,
        SetTaskExecutionStatusInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
            status: "completed".to_owned(),
            completed_at: Some("2026-06-15T09:00:00Z".to_owned()),
            start_at: None,
            occurred_at: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(completed.execution_status, "completed");

    let link_ev = quality::evidence_create_link(
        &pool,
        CreateLinkEvidenceInput {
            workspace_id: ws.id.clone(),
            task_instance_id: Some(created.task.id.clone()),
            observation_id: None,
            title: Some("RFC Doc".to_owned()),
            url: "https://example.dev/rfcs/12".to_owned(),
        },
    )
    .await
    .unwrap();
    assert_eq!(link_ev.evidence_kind, "link");

    assert!(quality::evidence_create_link(
        &pool,
        CreateLinkEvidenceInput {
            workspace_id: ws.id.clone(),
            task_instance_id: Some(created.task.id.clone()),
            observation_id: None,
            title: None,
            url: "javascript:alert(1)".to_owned(),
        },
    )
    .await
    .is_err());

    let text_ev = quality::evidence_create_text(
        &pool,
        CreateTextEvidenceInput {
            workspace_id: ws.id.clone(),
            task_instance_id: Some(created.task.id.clone()),
            observation_id: None,
            title: "Session notes".to_owned(),
            text_content: "Agreed on async outbox pattern".to_owned(),
        },
    )
    .await
    .unwrap();
    let read_text = quality::evidence_read(
        &pool,
        &attachments_dir,
        WorkspaceResourceInput {
            workspace_id: ws.id.clone(),
            id: text_ev.id.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(
        read_text.text_preview.as_deref(),
        Some("Agreed on async outbox pattern")
    );

    let verify = quality::evidence_verify(
        &pool,
        &attachments_dir,
        WorkspaceIdInput {
            workspace_id: ws.id.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(verify.checked_count, 0);
    assert_eq!(verify.missing_count, 0);

    let review = quality::review_create(
        &pool,
        CreateReviewInput {
            workspace_id: ws.id.clone(),
            task_instance_id: created.task.id.clone(),
            reviewer_person_id: None,
            outcome: "approved".to_owned(),
            quality_score: Some(5),
            issue_flag: Some(false),
            notes: "Clear ADR output".to_owned(),
        },
    )
    .await
    .unwrap();
    assert_eq!(review.quality_score, Some(5));

    let updated_review = quality::review_update(
        &pool,
        UpdateReviewInput {
            workspace_id: ws.id.clone(),
            id: review.id.clone(),
            reviewer_person_id: None,
            outcome: "needs_follow_up".to_owned(),
            quality_score: Some(3),
            issue_flag: Some(true),
            notes: "Updated ADR feedback note".to_owned(),
        },
    )
    .await
    .unwrap();
    assert_eq!(updated_review.outcome, "needs_follow_up");
    assert_eq!(updated_review.quality_score, Some(3));
    assert_eq!(updated_review.issue_flag, 1);
    assert_eq!(updated_review.notes, "Updated ADR feedback note");

    let self_follow_up = followups::follow_up_action_create(
        &pool,
        CreateFollowUpActionInput {
            workspace_id: ws.id.clone(),
            task_instance_id: Some(created.task.id.clone()),
            title: "Prepare the next review agenda".to_owned(),
            description: "Collect the open decisions before the next check-in.".to_owned(),
            owner_type: "self".to_owned(),
            assignee_person_id: None,
            due_at: "2026-06-16T12:00:00Z".to_owned(),
            priority: Some("high".to_owned()),
            meeting_note_id: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(self_follow_up.owner_type, "self");
    assert_eq!(self_follow_up.priority, "high");

    let member_follow_up = followups::follow_up_action_create(
        &pool,
        CreateFollowUpActionInput {
            workspace_id: ws.id.clone(),
            task_instance_id: Some(created.task.id.clone()),
            title: "Share the updated ADR".to_owned(),
            description: "Send the decision record to the implementation team.".to_owned(),
            owner_type: "person".to_owned(),
            assignee_person_id: Some(sara.id.clone()),
            due_at: "2026-06-17T12:00:00Z".to_owned(),
            priority: None,
            meeting_note_id: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(
        member_follow_up.assignee_person_id.as_deref(),
        Some(sara.id.as_str())
    );
    assert_eq!(member_follow_up.priority, "medium");

    let listed_follow_ups = followups::follow_up_action_list(
        &pool,
        TaskInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(listed_follow_ups.len(), 2);

    let update_note = followups::follow_up_add_update(
        &pool,
        crate::domain::types::AddFollowUpUpdateInput {
            workspace_id: ws.id.clone(),
            follow_up_action_id: member_follow_up.id.clone(),
            author_person_id: None,
            notes: "Sent initial draft via Slack".to_owned(),
        },
    )
    .await
    .unwrap();
    assert_eq!(update_note.notes, "Sent initial draft via Slack");

    let completed_follow_up = followups::follow_up_action_set_status(
        &pool,
        SetFollowUpActionStatusInput {
            workspace_id: ws.id.clone(),
            id: member_follow_up.id.clone(),
            status: "completed".to_owned(),
            resolution_notes: Some("Reviewed with team and accepted".to_owned()),
            create_task: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(completed_follow_up.status, "completed");
    assert!(completed_follow_up.completed_at.is_some());
    assert_eq!(
        completed_follow_up.resolution_notes.as_deref(),
        Some("Reviewed with team and accepted")
    );

    let overview = followups::follow_ups_overview(&pool, &ws.id).await.unwrap();
    let of_this_task = overview
        .follow_up_actions
        .iter()
        .filter(|item| item.action.task_instance_id.as_deref() == Some(created.task.id.as_str()))
        .count();
    assert_eq!(of_this_task, 2);
    let updates_of_member = overview
        .updates
        .iter()
        .filter(|update| update.follow_up_action_id == member_follow_up.id)
        .count();
    assert_eq!(updates_of_member, 1);

    let del_review = quality::review_create(
        &pool,
        CreateReviewInput {
            workspace_id: ws.id.clone(),
            task_instance_id: created.task.id.clone(),
            reviewer_person_id: None,
            outcome: "rejected".to_owned(),
            quality_score: Some(1),
            issue_flag: Some(true),
            notes: "To be deleted".to_owned(),
        },
    )
    .await
    .unwrap();
    quality::review_delete(
        &pool,
        DeleteReviewInput {
            workspace_id: ws.id.clone(),
            id: del_review.id,
        },
    )
    .await
    .unwrap();

    // Restore review to approved with score 5 so subsequent KPI tests match
    let _ = quality::review_update(
        &pool,
        UpdateReviewInput {
            workspace_id: ws.id.clone(),
            id: review.id.clone(),
            reviewer_person_id: None,
            outcome: "approved".to_owned(),
            quality_score: Some(5),
            issue_flag: Some(false),
            notes: "Clear ADR output".to_owned(),
        },
    )
    .await
    .unwrap();

    // Low-importance completed task that should be filtered out by medium+ report filter
    let low_task = operations::quick_create_task(
        &pool,
        QuickCreateTaskInput {
            workspace_id: ws.id.clone(),
            name: "Minor label cleanup".to_owned(),
            description: None,
            checklist_template_id: None,
            assignee_id: Some(sara.id.clone()),
            assignee_ids: None,
            labels: None,
            start_at: None,
            qa_at: None,
            ready_at: None,
            due_at: "2026-06-15T12:00:00Z".to_owned(),
            deadline_at: None,
            execution_status: None,
            importance: Some("low".to_owned()),
            outcome_visibility: Some("observable".to_owned()),
            created_at: Some("2026-06-14T09:00:00Z".to_owned()),
            completed_at: None,
        },
    )
    .await
    .unwrap();
    operations::task_set_execution_status(
        &pool,
        SetTaskExecutionStatusInput {
            workspace_id: ws.id.clone(),
            task_id: low_task.task.id.clone(),
            status: "completed".to_owned(),
            completed_at: Some("2026-06-15T10:00:00Z".to_owned()),
            start_at: None,
            occurred_at: None,
        },
    )
    .await
    .unwrap();

    let breakdown = analytics::team_effectiveness_breakdown(
        &pool,
        TeamEffectivenessInput {
            workspace_id: ws.id.clone(),
            period_start: "2026-06-14T00:00:00Z".to_owned(),
            period_end: "2026-06-17T00:00:00Z".to_owned(),
            person_id: Some(sara.id.clone()),
        },
    )
    .await
    .unwrap();
    assert_eq!(breakdown.len(), 1);
    assert_eq!(breakdown[0].completed_count, 2);
    assert_eq!(breakdown[0].weighted_delivery_points, 4); // high (3) + low (1)
    assert_eq!(breakdown[0].average_quality_score, Some(5.0));

    let personal_analysis = analytics::personal_kpi_analysis(
        &pool,
        PersonalKpiAnalysisInput {
            workspace_id: ws.id.clone(),
            period_start: "2020-01-01T00:00:00Z".to_owned(),
            period_end: "2030-01-01T00:00:00Z".to_owned(),
            granularity: "custom".to_owned(),
            person_id: Some(sara.id.clone()),
            person_ids: None,
            team_id: None,
            working_days: None,
            working_start_hour: None,
            working_end_hour: None,
            working_hours_enabled: None,
            thresholds: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(personal_analysis.people.len(), 1);
    assert!(personal_analysis.people[0].completed_count >= 2);
    assert!(personal_analysis.people[0].evidence_count >= 2);
    assert!(personal_analysis.people[0].review_count >= 1);
    let delivery = &personal_analysis.people[0].scorecard.dimensions[0];
    assert_eq!(delivery.key, "delivery");
    assert!(delivery.score.is_some());
    assert_eq!(personal_analysis.trend.len(), 1);
    assert_eq!(personal_analysis.coverage.multi_assignee_task_count, 0);
    assert_eq!(personal_analysis.methodology.len(), 7);

    let team_analysis = analytics::personal_kpi_analysis(
        &pool,
        PersonalKpiAnalysisInput {
            workspace_id: ws.id.clone(),
            period_start: "2020-01-01T00:00:00Z".to_owned(),
            period_end: "2030-01-01T00:00:00Z".to_owned(),
            granularity: "custom".to_owned(),
            person_id: None,
            person_ids: None,
            team_id: sara.team_id.clone(),
            working_days: None,
            working_start_hour: None,
            working_end_hour: None,
            working_hours_enabled: None,
            thresholds: None,
        },
    )
    .await
    .unwrap();
    assert!(team_analysis
        .people
        .iter()
        .any(|person| person.person_id == sara.id));
    assert!(team_analysis.people.len() < people.len());

    let report = analytics::report_snapshot_generate(
        &pool,
        ReportGenerateInput {
            workspace_id: ws.id.clone(),
            name: "Weekly Summary Brief".to_owned(),
            period_start: "2026-06-14T00:00:00Z".to_owned(),
            period_end: "2026-06-17T00:00:00Z".to_owned(),
            min_importance: Some("medium".to_owned()),
            include_non_observable: Some(true),
            ..ReportGenerateInput::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(report.report_kind, "weekly");
    assert_eq!(report.schema_version, 3);
    assert_eq!(report.locale, "en");
    let parsed: serde_json::Value = serde_json::from_str(&report.snapshot_json).unwrap();
    assert_eq!(parsed["schemaVersion"], 3);
    assert!(parsed["excludedCount"].as_i64().unwrap() >= 1);
    let delivered: Vec<&str> = parsed["delivered"]
        .as_array()
        .unwrap()
        .iter()
        .map(|task| task["name"].as_str().unwrap())
        .collect();
    assert!(delivered.contains(&"Architecture mentoring session"));
    assert!(!delivered.contains(&"Minor label cleanup"));
    // The summary counts all work, including what the filter hides from lists.
    assert!(parsed["summary"]["deliveredCount"].as_i64().unwrap() > delivered.len() as i64);

    // Problem resolution test
    let all_obs = quality::observation_list(
        &pool,
        WorkspaceIdInput {
            workspace_id: ws.id.clone(),
        },
    )
    .await
    .unwrap();
    let problem = all_obs.iter().find(|o| o.entry_kind == "problem").unwrap();
    assert!(problem.resolved_at.is_none());
    let resolved = quality::observation_resolve(
        &pool,
        WorkspaceResourceInput {
            workspace_id: ws.id.clone(),
            id: problem.id.clone(),
        },
    )
    .await
    .unwrap();
    assert!(resolved.resolved_at.is_some());

    pool.close().await;
}

#[tokio::test]
async fn test_custom_task_timestamps_and_kpi() {
    let pool = temp_pool().await;
    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Custom Timestamps WS".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();

    let created_custom = operations::quick_create_task(
        &pool,
        QuickCreateTaskInput {
            workspace_id: ws.id.clone(),
            name: "Past completed task".to_owned(),
            description: None,
            checklist_template_id: None,
            assignee_id: None,
            assignee_ids: None,
            labels: None,
            start_at: Some("2026-11-10T10:00:00Z".to_owned()),
            qa_at: None,
            ready_at: None,
            due_at: "2026-11-10T18:00:00Z".to_owned(),
            deadline_at: None,
            execution_status: Some("completed".to_owned()),
            importance: None,
            outcome_visibility: None,
            created_at: Some("2026-11-10T09:00:00Z".to_owned()),
            completed_at: Some("2026-11-10T12:30:00Z".to_owned()),
        },
    )
    .await
    .unwrap();

    assert_eq!(created_custom.task.execution_status, "completed");
    assert_eq!(created_custom.task.created_at, "2026-11-10T09:00:00+00:00");
    assert_eq!(
        created_custom.task.start_at.as_deref(),
        Some("2026-11-10T10:00:00+00:00")
    );
    assert_eq!(
        created_custom.task.completed_at.as_deref(),
        Some("2026-11-10T12:30:00+00:00")
    );

    let events = operations::task_events(
        &pool,
        TaskInput {
            workspace_id: ws.id.clone(),
            task_id: created_custom.task.id.clone(),
        },
    )
    .await
    .unwrap();
    assert!(events
        .iter()
        .any(|e| e.event_type == "created" && e.occurred_at == "2026-11-10T09:00:00+00:00"));
    assert!(events
        .iter()
        .any(|e| e.event_type == "execution_status_changed"
            && e.to_execution_status.as_deref() == Some("completed")
            && e.occurred_at == "2026-11-10T12:30:00+00:00"));

    // Check KPI calculation in analytics
    let kpi_def = analytics::kpi_definition_create(
        &pool,
        CreateKpiDefinitionInput {
            workspace_id: ws.id.clone(),
            key: "kpi_completed".to_owned(),
            name: "Completed Tasks".to_owned(),
            description: "Completed count".to_owned(),
            metric_type: "completed_task_count".to_owned(),
        },
    )
    .await
    .unwrap();

    let snap = analytics::kpi_snapshot_generate(
        &pool,
        KpiPeriodInput {
            workspace_id: ws.id.clone(),
            kpi_definition_id: kpi_def.id.clone(),
            period_start: "2026-11-10T00:00:00Z".to_owned(),
            period_end: "2026-11-11T00:00:00Z".to_owned(),
        },
    )
    .await
    .unwrap();

    assert!(snap.value_json.contains('1'));

    pool.close().await;
}
