use super::support::temp_pool;
use crate::application::{analytics, calendars, operations, quality, workspace};
use crate::domain::types::*;

#[tokio::test]
async fn test_team_color_and_person_profiles() {
    let pool = temp_pool().await;
    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Team Color WS".to_owned(),
            timezone: "UTC".to_owned(),
            color: Some("#7c3aed".to_owned()),
        },
    )
    .await
    .unwrap();
    assert_eq!(ws.color, "#7c3aed");

    let updated_workspace = workspace::workspace_update(
        &pool,
        UpdateWorkspaceInput {
            id: ws.id.clone(),
            name: "Team Color WS".to_owned(),
            timezone: "UTC".to_owned(),
            color: Some("#EA580C".to_owned()),
        },
    )
    .await
    .unwrap();
    assert_eq!(updated_workspace.color, "#ea580c");

    let invalid_workspace = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Invalid Color WS".to_owned(),
            timezone: "UTC".to_owned(),
            color: Some("teal".to_owned()),
        },
    )
    .await;
    assert!(invalid_workspace.is_err());

    let team = workspace::team_create(
        &pool,
        CreateTeamInput {
            workspace_id: ws.id.clone(),
            name: "Core Engineers".to_owned(),
            color: Some("#3b82f6".to_owned()),
        },
    )
    .await
    .unwrap();
    assert_eq!(team.color, "#3b82f6");

    let person = workspace::person_create(
        &pool,
        CreatePersonInput {
            workspace_id: ws.id.clone(),
            team_id: Some(team.id.clone()),
            first_name: Some("Omid".to_owned()),
            last_name: Some("P".to_owned()),
            role: Some("Backend".to_owned()),
            avatar_url: Some("https://example.com/avatar.png".to_owned()),
            email: Some("omid@example.com".to_owned()),
            phone: Some("+98 912 345 6789".to_owned()),
            date_of_birth: Some("1995-05-15".to_owned()),
        },
    )
    .await
    .unwrap();
    assert_eq!(person.display_name, "Omid P");
    assert_eq!(person.first_name.as_deref(), Some("Omid"));
    assert_eq!(person.last_name.as_deref(), Some("P"));
    assert_eq!(
        person.avatar_url.as_deref(),
        Some("https://example.com/avatar.png")
    );
    assert_eq!(person.team_id.as_deref(), Some(team.id.as_str()));
    assert_eq!(person.role.as_deref(), Some("Backend"));
    assert_eq!(person.phone.as_deref(), Some("+98 912 345 6789"));
    assert_eq!(person.date_of_birth.as_deref(), Some("1995-05-15"));

    let updated_person = workspace::person_update(
        &pool,
        UpdatePersonInput {
            workspace_id: ws.id.clone(),
            id: person.id.clone(),
            team_id: Some(team.id.clone()),
            first_name: Some("Omid".to_owned()),
            last_name: Some("P".to_owned()),
            role: Some("QA".to_owned()),
            avatar_url: person.avatar_url.clone(),
            email: person.email.clone(),
            phone: Some("+98 912 000 1111".to_owned()),
            date_of_birth: Some("1996-08-20".to_owned()),
        },
    )
    .await
    .unwrap();
    assert_eq!(updated_person.role.as_deref(), Some("QA"));
    assert_eq!(updated_person.phone.as_deref(), Some("+98 912 000 1111"));
    assert_eq!(updated_person.date_of_birth.as_deref(), Some("1996-08-20"));

    // Also test person without a team
    let solo = workspace::person_create(
        &pool,
        CreatePersonInput {
            workspace_id: ws.id.clone(),
            team_id: None,
            first_name: Some("Solo".to_owned()),
            last_name: Some("Worker".to_owned()),
            role: None,
            avatar_url: None,
            email: Some("solo@example.com".to_owned()),
            phone: None,
            date_of_birth: None,
        },
    )
    .await
    .unwrap();
    assert!(solo.team_id.is_none());
    assert_eq!(solo.display_name, "Solo Worker");

    // Update team color
    let updated_team = workspace::team_update(
        &pool,
        UpdateTeamInput {
            workspace_id: ws.id.clone(),
            id: team.id.clone(),
            name: "Core Engineering Lead".to_owned(),
            color: Some("#f43f5e".to_owned()),
        },
    )
    .await
    .unwrap();
    assert_eq!(updated_team.color, "#f43f5e");
    assert_eq!(updated_team.name, "Core Engineering Lead");

    pool.close().await;
}

#[tokio::test]
async fn test_workspace_delete_guards_and_purges() {
    let pool = temp_pool().await;

    let ws1 = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Workspace 1".to_owned(),
            timezone: "UTC".to_owned(),
            color: Some("#0d9488".to_owned()),
        },
    )
    .await
    .unwrap();

    // Attempting to delete when only 1 workspace exists must fail
    let del_err = workspace::workspace_delete(&pool, None, None, &ws1.id).await;
    assert!(del_err.is_err(), "Cannot delete the only workspace");

    let ws2 = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Workspace 2".to_owned(),
            timezone: "UTC".to_owned(),
            color: Some("#3b82f6".to_owned()),
        },
    )
    .await
    .unwrap();

    // Create a person in ws1
    let person = workspace::person_create(
        &pool,
        CreatePersonInput {
            workspace_id: ws1.id.clone(),
            team_id: None,
            first_name: Some("Ali".to_owned()),
            last_name: Some("R".to_owned()),
            role: None,
            avatar_url: None,
            email: Some("ali@example.local".to_owned()),
            phone: None,
            date_of_birth: None,
        },
    )
    .await
    .unwrap();

    // Deleting ws1 when ws2 exists should succeed
    workspace::workspace_delete(&pool, None, None, &ws1.id)
        .await
        .unwrap();

    // Verify ws1 is deleted
    let ws1_check = sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM workspaces WHERE id = ?")
        .bind(&ws1.id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(ws1_check, 0);

    // Verify person in ws1 was cascade-deleted
    let person_check = sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM people WHERE id = ?")
        .bind(&person.id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(person_check, 0);

    // Verify ws2 still exists
    let ws2_check = sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM workspaces WHERE id = ?")
        .bind(&ws2.id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(ws2_check, 1);

    pool.close().await;
}

#[tokio::test]
async fn seed_sample_workspace_persian_localization_and_modern_entities() {
    let pool = temp_pool().await;

    let ws = workspace::seed_sample_workspace(
        &pool,
        SeedSampleWorkspaceInput {
            name: None,
            timezone: None,
            locale: Some("fa-IR".to_owned()),
        },
    )
    .await
    .unwrap();

    assert_eq!(ws.name, "تمرکز و تحویل روزانه");
    assert_eq!(ws.timezone, "Asia/Tehran");
    assert_eq!(ws.color, "#0f3b3a");
    assert_eq!(ws.connected_jira.as_deref(), Some("OPS"));

    let make_ws_in = || WorkspaceIdInput {
        workspace_id: ws.id.clone(),
    };

    // Teams with custom colors
    let teams = workspace::team_list(&pool, make_ws_in()).await.unwrap();
    assert_eq!(teams.len(), 2);
    let ops_team = teams.iter().find(|t| t.name == "زیرساخت و عملیات").unwrap();
    let prod_team = teams
        .iter()
        .find(|t| t.name == "محصول و رابط کاربری")
        .unwrap();
    assert_eq!(ops_team.color, "#0d9488");
    assert_eq!(prod_team.color, "#3b82f6");

    // People with roles and team associations
    let people = workspace::person_list(&pool, make_ws_in()).await.unwrap();
    assert_eq!(people.len(), 3);
    let sara = people
        .iter()
        .find(|p| p.display_name == "سارا نوری")
        .unwrap();
    assert_eq!(sara.first_name.as_deref(), Some("سارا"));
    assert_eq!(sara.last_name.as_deref(), Some("نوری"));
    assert_eq!(sara.role.as_deref(), Some("مدیر فنی و راهبر نرم‌افزار"));
    assert_eq!(sara.team_id.as_deref(), Some(prod_team.id.as_str()));

    let ali = people
        .iter()
        .find(|p| p.display_name == "علی رضایی")
        .unwrap();
    assert_eq!(ali.role.as_deref(), Some("توسعه‌دهنده ارشد فرانت‌اند"));
    assert_eq!(ali.team_id.as_deref(), Some(ops_team.id.as_str()));

    let mina = people
        .iter()
        .find(|p| p.display_name == "مینا کریمی")
        .unwrap();
    assert_eq!(mina.role.as_deref(), Some("طراح محصول و تجربه کاربری"));

    // Checklist templates and instances
    let chk_tpls = operations::checklist_template_list(&pool, make_ws_in())
        .await
        .unwrap();
    assert_eq!(chk_tpls.len(), 2);
    assert!(chk_tpls.iter().any(|c| c.name == "چک‌لیست تمرکز روزانه"));
    assert!(chk_tpls.iter().any(|c| c.name == "مرور و جمع‌بندی هفتگی"));

    let chk_instances = operations::checklist_instance_list(&pool, make_ws_in())
        .await
        .unwrap();
    assert_eq!(chk_instances.len(), 2);

    // Tasks with modern attributes (deadline_at, start_at, completed_at, assignee_ids)
    let tasks = operations::task_list(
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
    .unwrap();
    assert_eq!(tasks.len(), 11);

    let task_tpls = operations::task_template_list(&pool, make_ws_in())
        .await
        .unwrap();
    assert_eq!(task_tpls.len(), 11);
    let first_tpl = task_tpls
        .iter()
        .find(|t| t.name.contains("بررسی آمادگی استقرار"))
        .unwrap();
    assert_eq!(first_tpl.importance, "critical");
    assert_eq!(first_tpl.outcome_visibility, "observable");

    let critical_task = tasks.iter().find(|t| t.importance == "critical").unwrap();
    assert!(critical_task.deadline_at.is_some());
    assert!(critical_task.start_at.is_some());
    assert_eq!(critical_task.assignee_id.as_deref(), Some(sara.id.as_str()));
    assert!(critical_task.assignee_ids.contains(&sara.id));

    let completed_task = tasks
        .iter()
        .find(|t| t.execution_status == "completed" && t.outcome_visibility == "non_observable")
        .unwrap();
    assert_eq!(completed_task.verification_status, "approved");
    assert!(completed_task.completed_at.is_some());

    // Observations with kind, category, and importance
    let observations = quality::observation_list(&pool, make_ws_in())
        .await
        .unwrap();
    assert_eq!(observations.len(), 3);
    assert!(observations
        .iter()
        .any(|o| o.entry_kind == "problem" && o.category == "workflow"));
    assert!(observations
        .iter()
        .any(|o| o.entry_kind == "recognition" && o.category == "delivery"));
    assert!(observations
        .iter()
        .any(|o| o.entry_kind == "note" && o.category == "docs"));

    // Evidence fixtures
    let evidence = quality::evidence_list(
        &pool,
        EvidenceListInput {
            workspace_id: ws.id.clone(),
            task_instance_id: None,
            observation_id: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(evidence.len(), 4);
    assert!(evidence.iter().any(|e| e.evidence_kind == "link"));
    assert!(evidence.iter().any(|e| e.evidence_kind == "text"));

    // Jira connection & active/inactive users
    let jira_conns = crate::application::jira_sync::jira_connection_list(&pool, make_ws_in())
        .await
        .unwrap();
    assert_eq!(jira_conns.len(), 1);
    let jira_users = crate::application::jira_sync::jira_user_list(
        &pool,
        JiraConnectionInput {
            workspace_id: ws.id.clone(),
            connection_id: jira_conns[0].id.clone(),
        },
    )
    .await
    .unwrap();
    // jira_user_list filters out inactive users, so only Sara and Ali are returned!
    assert_eq!(jira_users.len(), 2);
    assert!(jira_users.iter().any(|u| u.display_name == "سارا نوری"));
    assert!(jira_users.iter().any(|u| u.display_name == "علی رضایی"));

    // Direct DB check for inactive user fixture
    let inactive_count = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM jira_users WHERE display_name LIKE '%غیرفعال%' AND active = 0",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(inactive_count, 1);

    // Jira issues & links
    let jira_issues = crate::application::jira_sync::jira_issue_list(
        &pool,
        JiraIssueListInput {
            workspace_id: ws.id.clone(),
            connection_id: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(jira_issues.len(), 3);

    // Calendar connection & calendar events
    let cal_conns = calendars::calendar_connection_list(&pool, &ws.id)
        .await
        .unwrap();
    assert_eq!(cal_conns.len(), 1);
    assert_eq!(cal_conns[0].name, "تقویم کاری تیم");

    let cal_events = calendars::calendar_event_list(
        &pool,
        CalendarEventListInput {
            workspace_id: ws.id.clone(),
            start_utc: None,
            end_utc: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(cal_events.len(), 2);
    let standup = cal_events
        .iter()
        .find(|e| e.title == "جلسه روزانه همگام‌سازی تیم فنی")
        .unwrap();
    assert_eq!(standup.control_status, "attending");
    assert_eq!(standup.is_recurring, 1);
    assert!(standup
        .attendees
        .as_deref()
        .unwrap_or("")
        .contains("سارا نوری"));
    assert!(cal_events
        .iter()
        .any(|e| e.title == "مرور هفتگی محصول و معماری"));

    // Nothing starts or finishes before it was created.
    let impossible: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM task_instances
         WHERE julianday(created_at) >= julianday(COALESCE(start_at, completed_at, 'now'))",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(impossible, 0);

    // KPI definitions & report snapshots
    let kpi_snaps = analytics::kpi_snapshot_list(&pool, make_ws_in())
        .await
        .unwrap();
    assert_eq!(kpi_snaps.len(), 4);

    let reports = analytics::report_snapshot_list(&pool, make_ws_in())
        .await
        .unwrap();
    assert_eq!(reports.len(), 2);
    assert!(reports
        .iter()
        .any(|r| r.name == "خلاصه هفتگی — اولویت‌های کلیدی"));
    assert!(reports
        .iter()
        .any(|r| r.name == "گزارش جامع فعالیت‌های هفتگی"));

    // Now test deleting this seeded sample workspace (create ws2 first so count > 1)
    let _ws2 = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Second WS".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();

    let del_res = workspace::workspace_delete(&pool, None, None, &ws.id).await;
    if let Err(e) = &del_res {
        eprintln!(">>> WORKSPACE DELETE FAILED WITH: {:?}", e);
    }
    del_res.unwrap();

    pool.close().await;
}

#[tokio::test]
async fn person_name_is_always_first_and_last_name() {
    let pool = temp_pool().await;
    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Names".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();
    let person = workspace::person_create(
        &pool,
        CreatePersonInput {
            workspace_id: ws.id.clone(),
            first_name: Some("  Sara ".to_owned()),
            last_name: Some("Ahmadi".to_owned()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(person.display_name, "Sara Ahmadi");

    // Renaming changes the stored name too, so reports follow the new name.
    let renamed = workspace::person_update(
        &pool,
        UpdatePersonInput {
            workspace_id: ws.id.clone(),
            id: person.id.clone(),
            first_name: Some("Sarah".to_owned()),
            last_name: None,
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(renamed.display_name, "Sarah");

    // A person needs a first or last name.
    let blank = workspace::person_create(
        &pool,
        CreatePersonInput {
            workspace_id: ws.id.clone(),
            email: Some("x@example.com".to_owned()),
            ..Default::default()
        },
    )
    .await;
    assert!(blank.is_err());
}

#[tokio::test]
async fn the_sample_workspace_shows_one_on_ones_follow_ups_and_a_post_mortem() {
    use crate::application::{competencies, followups, meetings, post_mortems};

    for locale in ["en", "fa"] {
        let pool = temp_pool().await;
        let ws = workspace::seed_sample_workspace(
            &pool,
            SeedSampleWorkspaceInput {
                name: None,
                timezone: None,
                locale: Some(locale.to_owned()),
            },
        )
        .await
        .unwrap();
        let input = || WorkspaceIdInput {
            workspace_id: ws.id.clone(),
        };

        let one_on_ones = meetings::one_on_one_overview(&pool, input()).await.unwrap();
        let tracked: Vec<_> = one_on_ones
            .iter()
            .filter(|status| status.cadence_days.is_some())
            .collect();
        assert_eq!(tracked.len(), 2);
        assert_eq!(tracked.iter().filter(|status| status.overdue).count(), 1);

        let on_time = tracked.iter().find(|status| !status.overdue).unwrap();
        assert_eq!(on_time.open_action_items, 1);
        let latest: String = sqlx::query_scalar(
            "SELECT id FROM meeting_notes WHERE person_id = ? ORDER BY held_at DESC LIMIT 1",
        )
        .bind(&on_time.person_id)
        .fetch_one(&pool)
        .await
        .unwrap();
        let scores = competencies::one_on_one_scores_get(
            &pool,
            WorkspaceResourceInput {
                workspace_id: ws.id.clone(),
                id: latest,
            },
        )
        .await
        .unwrap();
        assert_eq!(scores.scores.len(), 4);
        assert_eq!(scores.previous.len(), 4, "an earlier 1:1 to compare with");

        let overview = followups::follow_ups_overview(&pool, &ws.id).await.unwrap();
        let now = chrono::Utc::now();
        let open: Vec<_> = overview
            .follow_up_actions
            .iter()
            .filter(|item| matches!(item.action.status.as_str(), "open" | "in_progress"))
            .collect();
        assert_eq!(open.len(), 4);
        let late = open
            .iter()
            .filter(|item| chrono::DateTime::parse_from_rfc3339(&item.action.due_at).unwrap() < now)
            .count();
        assert_eq!(late, 1);

        let list = post_mortems::post_mortem_list(&pool, input())
            .await
            .unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].open_action_item_count, 1);
        pool.close().await;
    }
}
