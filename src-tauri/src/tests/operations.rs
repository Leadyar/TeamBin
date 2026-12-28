use super::support::{temp_pool, TempDirGuard};
use crate::application::{calendars, followups, operations, quality, workspace};
use crate::domain::timezone::next_due_at_in_timezone;
use crate::domain::types::*;
use crate::domain::{validate_execution_transition, validate_verification_transition};
use crate::infrastructure::credentials::CredentialStore;
use crate::infrastructure::credentials::MemoryCredentialStore;
use uuid::Uuid;

#[test]
fn recurrence_advances_without_losing_the_original_due_date() {
    assert_eq!(
        next_due_at_in_timezone("2026-01-01T09:00:00Z", "UTC", "daily", None).unwrap(),
        Some("2026-01-02T09:00:00+00:00".to_owned())
    );
    assert_eq!(
        next_due_at_in_timezone("2026-01-31T09:00:00Z", "UTC", "monthly", None).unwrap(),
        Some("2026-02-28T09:00:00+00:00".to_owned())
    );
}

#[test]
fn status_transitions_allow_reopening_and_reject_unknown_states() {
    assert!(validate_execution_transition("pending", "in_progress").is_ok());
    assert!(validate_execution_transition("in_progress", "ready_for_deploy").is_ok());
    assert!(validate_execution_transition("ready_for_deploy", "completed").is_ok());
    assert!(validate_execution_transition("in_progress", "completed").is_ok());
    assert!(validate_execution_transition("completed", "pending").is_ok());
    assert!(validate_execution_transition("completed", "in_progress").is_ok());
    assert!(validate_execution_transition("cancelled", "pending").is_ok());
    assert!(validate_execution_transition("unknown", "pending").is_err());
    assert!(validate_execution_transition("pending", "unknown").is_err());

    assert!(validate_verification_transition("rejected", "approved").is_ok());
    assert!(validate_verification_transition("approved", "unverified").is_ok());
    assert!(validate_verification_transition("approved", "rejected").is_ok());
    assert!(validate_verification_transition("rejected", "unverified").is_ok());
    assert!(validate_verification_transition("unknown", "unverified").is_err());
}

#[tokio::test]
async fn completed_and_approved_tasks_can_revert_to_pending_with_audit_events() {
    let pool = temp_pool().await;
    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Transition Test".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();

    let created = operations::quick_create_task(
        &pool,
        QuickCreateTaskInput {
            workspace_id: ws.id.clone(),
            name: "Deploy check".to_owned(),
            description: None,
            checklist_template_id: None,
            assignee_id: None,
            assignee_ids: None,
            labels: None,
            start_at: None,
            qa_at: None,
            ready_at: None,
            due_at: "2026-06-15T10:00:00Z".to_owned(),
            deadline_at: None,
            execution_status: None,
            importance: None,
            outcome_visibility: None,
            created_at: None,
            completed_at: None,
        },
    )
    .await
    .unwrap();

    let started = operations::task_set_execution_status(
        &pool,
        SetTaskExecutionStatusInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
            status: "in_progress".to_owned(),
            completed_at: None,
            start_at: Some("2026-06-15T10:05:00Z".to_owned()),
            occurred_at: Some("2026-06-15T10:05:00Z".to_owned()),
        },
    )
    .await
    .unwrap();
    assert_eq!(started.execution_status, "in_progress");

    let deploying = operations::task_set_execution_status(
        &pool,
        SetTaskExecutionStatusInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
            status: "ready_for_deploy".to_owned(),
            completed_at: None,
            start_at: None,
            occurred_at: Some("2026-06-15T10:30:00Z".to_owned()),
        },
    )
    .await
    .unwrap();
    assert_eq!(deploying.execution_status, "ready_for_deploy");
    assert_eq!(
        deploying.start_at.as_deref(),
        Some("2026-06-15T10:05:00+00:00")
    );

    let completed = operations::task_set_execution_status(
        &pool,
        SetTaskExecutionStatusInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
            status: "completed".to_owned(),
            completed_at: None,
            start_at: None,
            occurred_at: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(completed.execution_status, "completed");

    let reopened = operations::task_set_execution_status(
        &pool,
        SetTaskExecutionStatusInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
            status: "pending".to_owned(),
            completed_at: None,
            start_at: None,
            occurred_at: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(reopened.execution_status, "pending");

    let approved = operations::task_set_verification_status(
        &pool,
        SetTaskVerificationStatusInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
            status: "approved".to_owned(),
        },
    )
    .await
    .unwrap();
    assert_eq!(approved.verification_status, "approved");

    let unverified = operations::task_set_verification_status(
        &pool,
        SetTaskVerificationStatusInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
            status: "unverified".to_owned(),
        },
    )
    .await
    .unwrap();
    assert_eq!(unverified.verification_status, "unverified");

    let events = operations::task_events(
        &pool,
        TaskInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
        },
    )
    .await
    .unwrap();
    assert!(events.iter().any(|ev| {
        ev.event_type == "execution_status_changed"
            && ev.from_execution_status.as_deref() == Some("completed")
            && ev.to_execution_status.as_deref() == Some("pending")
    }));
    assert!(events.iter().any(|ev| {
        ev.event_type == "verification_status_changed"
            && ev.from_verification_status.as_deref() == Some("approved")
            && ev.to_verification_status.as_deref() == Some("unverified")
    }));
}

#[tokio::test]
async fn checklist_generation_and_postponement_preserve_original_due_date_and_history() {
    let pool = temp_pool().await;
    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Platform".to_owned(),
            timezone: "+03:30".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();

    let p1 = workspace::person_create(
        &pool,
        CreatePersonInput {
            workspace_id: ws.id.clone(),
            team_id: None,
            first_name: Some("Daily owner".to_owned()),
            last_name: None,
            role: None,
            avatar_url: None,
            email: None,
            phone: None,
            date_of_birth: None,
        },
    )
    .await
    .unwrap();
    let p2 = workspace::person_create(
        &pool,
        CreatePersonInput {
            workspace_id: ws.id.clone(),
            team_id: None,
            first_name: Some("Backup owner".to_owned()),
            last_name: None,
            role: None,
            avatar_url: None,
            email: None,
            phone: None,
            date_of_birth: None,
        },
    )
    .await
    .unwrap();

    let checklist = operations::checklist_template_create(
        &pool,
        CreateChecklistTemplateInput {
            workspace_id: ws.id.clone(),
            name: "Daily Ops".to_owned(),
            recurrence_type: "daily".to_owned(),
            recurrence_rule: None,
        },
    )
    .await
    .unwrap();

    let _tpl = operations::task_template_create(
        &pool,
        CreateTaskTemplateInput {
            workspace_id: ws.id.clone(),
            checklist_template_id: Some(checklist.id.clone()),
            name: "Check error budget".to_owned(),
            description: Some("Review 5xx rates".to_owned()),
            default_assignee_id: None,
            default_assignee_ids: Some(vec![p1.id.clone(), p2.id.clone()]),
            recurrence_type: "daily".to_owned(),
            recurrence_rule: None,
            importance: None,
            outcome_visibility: None,
        },
    )
    .await
    .unwrap();

    let instance = operations::checklist_generate(
        &pool,
        GenerateChecklistInput {
            workspace_id: ws.id.clone(),
            template_id: checklist.id.clone(),
            period_date_utc: "2026-02-01T10:00:00Z".to_owned(),
        },
    )
    .await
    .unwrap();
    // Idempotent second call for the same local period returns the same instance.
    let instance_again = operations::checklist_generate(
        &pool,
        GenerateChecklistInput {
            workspace_id: ws.id.clone(),
            template_id: checklist.id.clone(),
            period_date_utc: "2026-02-01T10:00:00Z".to_owned(),
        },
    )
    .await
    .unwrap();
    assert_eq!(instance.id, instance_again.id);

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
    assert_eq!(tasks.len(), 1);
    let task = &tasks[0];
    assert_eq!(
        task.checklist_instance_id.as_deref(),
        Some(instance.id.as_str())
    );
    assert_eq!(task.original_due_at, task.due_at);
    assert_eq!(task.assignee_id.as_deref(), Some(p1.id.as_str()));
    assert_eq!(
        task.assignee_ids,
        serde_json::to_string(&vec![p1.id.clone(), p2.id.clone()]).unwrap()
    );

    let filtered_for_backup = operations::task_list(
        &pool,
        TaskListInput {
            workspace_id: ws.id.clone(),
            execution_status: None,
            verification_status: None,
            assignee_id: Some(p2.id.clone()),
            limit: None,
            offset: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(filtered_for_backup.len(), 1);

    let postponed = operations::task_postpone(
        &pool,
        PostponeTaskInput {
            workspace_id: ws.id.clone(),
            task_id: task.id.clone(),
            new_due_at: "2026-02-03T12:00:00Z".to_owned(),
            reason: Some("Waiting on upstream deploy".to_owned()),
        },
    )
    .await
    .unwrap();
    assert_eq!(postponed.original_due_at, task.original_due_at);
    assert_ne!(postponed.due_at, postponed.original_due_at);

    let events = operations::task_events(
        &pool,
        TaskInput {
            workspace_id: ws.id.clone(),
            task_id: task.id.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(events.len(), 2);
    assert_eq!(events[0].event_type, "created");
    assert_eq!(events[1].event_type, "postponed");
}

#[tokio::test]
async fn schedule_task_reordering_and_calendar_control_persist_cleanly() {
    let pool = temp_pool().await;
    let creds = MemoryCredentialStore::default();
    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Calendar & Priority WS".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();

    let t1 = operations::quick_create_task(
        &pool,
        QuickCreateTaskInput {
            workspace_id: ws.id.clone(),
            name: "First task".to_owned(),
            description: None,
            checklist_template_id: None,
            assignee_id: None,
            assignee_ids: None,
            labels: None,
            start_at: None,
            qa_at: None,
            ready_at: None,
            due_at: "2026-11-12T10:00:00Z".to_owned(),
            deadline_at: None,
            execution_status: None,
            importance: Some("medium".to_owned()),
            outcome_visibility: None,
            created_at: None,
            completed_at: None,
        },
    )
    .await
    .unwrap();
    let t2 = operations::quick_create_task(
        &pool,
        QuickCreateTaskInput {
            workspace_id: ws.id.clone(),
            name: "Second priority task".to_owned(),
            description: None,
            checklist_template_id: None,
            assignee_id: None,
            assignee_ids: None,
            labels: None,
            start_at: None,
            qa_at: None,
            ready_at: None,
            due_at: "2026-11-12T10:00:00Z".to_owned(),
            deadline_at: None,
            execution_status: None,
            importance: Some("high".to_owned()),
            outcome_visibility: None,
            created_at: None,
            completed_at: None,
        },
    )
    .await
    .unwrap();

    let reordered = operations::reorder_tasks(
        &pool,
        ReorderTasksInput {
            workspace_id: ws.id.clone(),
            task_ids: vec![t2.task.id.clone(), t1.task.id.clone()],
            due_at: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(reordered[0].id, t2.task.id);
    assert_eq!(reordered[0].sort_order, 0);
    assert_eq!(reordered[1].sort_order, 1);

    let listed = operations::task_list(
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
    assert_eq!(listed[0].id, t2.task.id);

    let conn = calendars::calendar_connection_create(
        &pool,
        &creds,
        CreateCalendarConnectionInput {
            workspace_id: ws.id.clone(),
            name: "Work Google".to_owned(),
            provider: "ics".to_owned(),
            calendar_url: "local://ics".to_owned(),
            token: None,
            username: None,
            password: None,
            color: Some("#2563eb".to_owned()),
            is_active: None,
        },
    )
    .await
    .unwrap();

    let sample_ics = "\
BEGIN:VCALENDAR\r
BEGIN:VEVENT\r
UID:standup-001\r
DTSTART:20261112T093000Z\r
DTEND:20261112T100000Z\r
SUMMARY:Daily Engineering Standup\r
LOCATION:https://meet.google.com/aaa-bbbb-ccc\r
END:VEVENT\r
END:VCALENDAR\r\n";

    let imported = calendars::calendar_import_ics(
        &pool,
        ImportCalendarIcsInput {
            workspace_id: ws.id.clone(),
            connection_id: conn.id.clone(),
            ics_content: sample_ics.to_owned(),
        },
    )
    .await
    .unwrap();
    assert_eq!(imported.imported_count, 1);

    let events = calendars::calendar_event_list(
        &pool,
        CalendarEventListInput {
            workspace_id: ws.id.clone(),
            start_utc: None,
            end_utc: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].title, "Daily Engineering Standup");

    let controlled = calendars::calendar_event_control(
        &pool,
        ControlCalendarEventInput {
            workspace_id: ws.id.clone(),
            event_id: events[0].id.clone(),
            control_status: "prepared".to_owned(),
            notes: Some("Bring deployment metrics".to_owned()),
        },
    )
    .await
    .unwrap();
    assert_eq!(controlled.control_status, "prepared");
    assert_eq!(
        controlled.notes.as_deref(),
        Some("Bring deployment metrics")
    );

    let created = calendars::calendar_event_create_task(
        &pool,
        CreateTaskFromCalendarEventInput {
            workspace_id: ws.id.clone(),
            event_id: events[0].id.clone(),
            assignee_id: None,
            importance: Some("high".to_owned()),
        },
    )
    .await
    .unwrap();
    assert_eq!(
        created.event.linked_task_id.as_deref(),
        Some(created.created_task.task.id.as_str())
    );

    // Re-importing updated ICS preserves control_status & notes
    let updated_ics = "\
BEGIN:VCALENDAR\r
BEGIN:VEVENT\r
UID:standup-001\r
DTSTART:20261112T093000Z\r
DTEND:20261112T101500Z\r
SUMMARY:Daily Engineering Sync Updated\r
END:VEVENT\r
END:VCALENDAR\r\n";
    let reimported = calendars::calendar_import_ics(
        &pool,
        ImportCalendarIcsInput {
            workspace_id: ws.id.clone(),
            connection_id: conn.id.clone(),
            ics_content: updated_ics.to_owned(),
        },
    )
    .await
    .unwrap();
    assert_eq!(reimported.updated_count, 1);
    let refreshed = calendars::calendar_event_list(
        &pool,
        CalendarEventListInput {
            workspace_id: ws.id.clone(),
            start_utc: None,
            end_utc: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(refreshed[0].title, "Daily Engineering Sync Updated");
    assert_eq!(refreshed[0].control_status, "prepared");
    assert_eq!(
        refreshed[0].notes.as_deref(),
        Some("Bring deployment metrics")
    );

    let ex_conn = calendars::calendar_connection_create(
        &pool,
        &creds,
        CreateCalendarConnectionInput {
            workspace_id: ws.id.clone(),
            name: "Corporate Exchange".to_owned(),
            provider: "exchange".to_owned(),
            calendar_url: "mail.example.com".to_owned(),
            token: None,
            username: Some("user@example.com".to_owned()),
            password: Some("corporateSecret123".to_owned()),
            color: Some("#0d9488".to_owned()),
            is_active: None,
        },
    )
    .await
    .unwrap();

    assert_eq!(ex_conn.provider, "exchange");
    assert_eq!(
        ex_conn.calendar_url,
        "https://mail.example.com/EWS/Exchange.asmx"
    );
    let key = format!("teambin:cal:{}", ex_conn.id);
    let secret = creds.get_secret(&key).unwrap();
    assert!(secret.contains("user@example.com"));

    let updated_conn = calendars::calendar_connection_update(
        &pool,
        &creds,
        UpdateCalendarConnectionInput {
            workspace_id: ws.id.clone(),
            connection_id: ex_conn.id.clone(),
            name: "Corporate Exchange Updated".to_owned(),
            provider: "exchange".to_owned(),
            calendar_url: "mail.company.org".to_owned(),
            token: None,
            username: Some("omid@company.org".to_owned()),
            password: Some("newPassword456".to_owned()),
            color: Some("#7c3aed".to_owned()),
            is_active: None,
        },
    )
    .await
    .unwrap();

    assert_eq!(updated_conn.name, "Corporate Exchange Updated");
    assert_eq!(
        updated_conn.calendar_url,
        "https://mail.company.org/EWS/Exchange.asmx"
    );
    assert_eq!(updated_conn.color, "#7c3aed");
    let updated_secret = creds.get_secret(&key).unwrap();
    assert!(updated_secret.contains("omid@company.org"));
    assert!(updated_secret.contains("newPassword456"));

    pool.close().await;
}

#[tokio::test]
async fn task_delegation_in_progress_and_deadline_lifecycle_persist_cleanly() {
    let pool = temp_pool().await;
    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Deadline Flow WS".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();
    let owner = workspace::person_create(
        &pool,
        CreatePersonInput {
            workspace_id: ws.id.clone(),
            team_id: None,
            first_name: Some("Mina".to_owned()),
            last_name: None,
            role: None,
            avatar_url: None,
            email: None,
            phone: None,
            date_of_birth: None,
        },
    )
    .await
    .unwrap();

    let created = operations::quick_create_task(
        &pool,
        QuickCreateTaskInput {
            workspace_id: ws.id.clone(),
            name: "Finalize payment gateway audit".to_owned(),
            description: None,
            checklist_template_id: None,
            assignee_id: Some(owner.id.clone()),
            assignee_ids: None,
            labels: None,
            start_at: None,
            qa_at: None,
            ready_at: None,
            due_at: "2026-11-12T17:00:00Z".to_owned(),
            deadline_at: Some("2026-11-14T17:00:00Z".to_owned()),
            execution_status: Some("in_progress".to_owned()),
            importance: Some("high".to_owned()),
            outcome_visibility: Some("observable".to_owned()),
            created_at: None,
            completed_at: None,
        },
    )
    .await
    .unwrap();

    assert_eq!(created.task.assignee_id.as_deref(), Some(owner.id.as_str()));
    assert_eq!(created.task.execution_status, "in_progress");
    assert_eq!(
        created.task.deadline_at.as_deref(),
        Some("2026-11-14T17:00:00+00:00")
    );

    let updated_creation_time = operations::task_update_meta(
        &pool,
        UpdateTaskInstanceMetaInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
            assignee_id: Some(owner.id.clone()),
            assignee_ids: None,
            labels: None,
            start_at: None,
            clear_start_at: None,
            completed_at: None,
            clear_completed_at: None,
            created_at: Some("2026-11-01T10:00:00Z".to_owned()),
            importance: None,
            outcome_visibility: None,
            deadline_at: None,
            clear_deadline: None,
            clear_due_at: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(
        updated_creation_time.created_at,
        "2026-11-01T10:00:00+00:00"
    );

    let moved_deadline = operations::task_update_meta(
        &pool,
        UpdateTaskInstanceMetaInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
            assignee_id: Some(owner.id.clone()),
            assignee_ids: None,
            labels: None,
            start_at: None,
            clear_start_at: None,
            completed_at: None,
            clear_completed_at: None,
            created_at: None,
            importance: None,
            outcome_visibility: None,
            deadline_at: Some("2026-11-13T17:00:00Z".to_owned()),
            clear_deadline: None,
            clear_due_at: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(
        moved_deadline.deadline_at.as_deref(),
        Some("2026-11-13T17:00:00+00:00")
    );

    let cleared = operations::task_update_meta(
        &pool,
        UpdateTaskInstanceMetaInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
            assignee_id: Some(owner.id.clone()),
            assignee_ids: None,
            labels: None,
            start_at: None,
            clear_start_at: None,
            completed_at: None,
            clear_completed_at: None,
            created_at: None,
            importance: None,
            outcome_visibility: None,
            deadline_at: None,
            clear_deadline: Some(true),
            clear_due_at: None,
        },
    )
    .await
    .unwrap();
    assert!(cleared.deadline_at.is_none());

    let cleared_due = operations::task_update_meta(
        &pool,
        UpdateTaskInstanceMetaInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
            assignee_id: Some(owner.id.clone()),
            assignee_ids: None,
            labels: None,
            start_at: None,
            clear_start_at: None,
            completed_at: None,
            clear_completed_at: None,
            created_at: None,
            importance: None,
            outcome_visibility: None,
            deadline_at: None,
            clear_deadline: None,
            clear_due_at: Some(true),
        },
    )
    .await
    .unwrap();
    assert!(cleared_due.due_at.is_empty());

    let range_tasks = operations::task_list_range(
        &pool,
        crate::domain::types::TaskRangeListInput {
            workspace_id: ws.id.clone(),
            start_utc: Some("2020-01-01T00:00:00Z".to_owned()),
            end_utc: Some("2099-01-01T00:00:00Z".to_owned()),
            min_importance: None,
            assignee_id: None,
            include_completed: Some(true),
        },
    )
    .await
    .unwrap();
    assert!(range_tasks.iter().any(|t| t.id == created.task.id));

    let events = operations::task_events(
        &pool,
        TaskInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
        },
    )
    .await
    .unwrap();
    assert!(events.iter().any(|ev| ev.event_type == "deadline_updated"));
    assert!(events.iter().any(|ev| ev.event_type == "metadata_updated"));

    pool.close().await;
}

#[tokio::test]
async fn test_task_flow_start_completed_and_multi_assignees() {
    let pool = temp_pool().await;
    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Flow Revision WS".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();

    let p1 = workspace::person_create(
        &pool,
        CreatePersonInput {
            workspace_id: ws.id.clone(),
            team_id: None,
            first_name: Some("Ali".to_owned()),
            last_name: None,
            role: None,
            avatar_url: None,
            email: None,
            phone: None,
            date_of_birth: None,
        },
    )
    .await
    .unwrap();

    let p2 = workspace::person_create(
        &pool,
        CreatePersonInput {
            workspace_id: ws.id.clone(),
            team_id: None,
            first_name: Some("Reza".to_owned()),
            last_name: None,
            role: None,
            avatar_url: None,
            email: None,
            phone: None,
            date_of_birth: None,
        },
    )
    .await
    .unwrap();

    let created = operations::quick_create_task(
        &pool,
        QuickCreateTaskInput {
            workspace_id: ws.id.clone(),
            name: "Multi-person task with start date".to_owned(),
            description: None,
            checklist_template_id: None,
            assignee_id: None,
            assignee_ids: Some(vec![p1.id.clone(), p2.id.clone()]),
            labels: None,
            start_at: Some("2026-11-10T08:00:00Z".to_owned()),
            qa_at: None,
            ready_at: None,
            due_at: "2026-11-15T18:00:00Z".to_owned(),
            deadline_at: Some("2026-11-18T18:00:00Z".to_owned()),
            execution_status: Some("pending".to_owned()),
            importance: Some("high".to_owned()),
            outcome_visibility: Some("observable".to_owned()),
            created_at: Some("2026-11-09T08:00:00Z".to_owned()),
            completed_at: None,
        },
    )
    .await
    .unwrap();

    assert_eq!(created.task.assignee_id.as_deref(), Some(p1.id.as_str()));
    assert!(created.task.assignee_ids.contains(&p1.id));
    assert!(created.task.assignee_ids.contains(&p2.id));
    assert!(created.task.start_at.is_some());
    assert!(created.task.completed_at.is_none());

    let replaced = operations::task_update_meta(
        &pool,
        UpdateTaskInstanceMetaInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
            assignee_id: None,
            assignee_ids: Some(vec![p2.id.clone()]),
            labels: None,
            start_at: None,
            clear_start_at: None,
            completed_at: None,
            clear_completed_at: None,
            created_at: None,
            importance: None,
            outcome_visibility: None,
            deadline_at: None,
            clear_deadline: None,
            clear_due_at: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(replaced.assignee_id.as_deref(), Some(p2.id.as_str()));
    assert_eq!(
        replaced.assignee_ids,
        serde_json::to_string(&vec![p2.id.clone()]).unwrap()
    );

    let invalid = operations::task_update_meta(
        &pool,
        UpdateTaskInstanceMetaInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
            assignee_id: None,
            assignee_ids: Some(vec![Uuid::new_v4().to_string()]),
            labels: None,
            start_at: None,
            clear_start_at: None,
            completed_at: None,
            clear_completed_at: None,
            created_at: None,
            importance: None,
            outcome_visibility: None,
            deadline_at: None,
            clear_deadline: None,
            clear_due_at: None,
        },
    )
    .await;
    assert!(invalid.is_err());

    // Move to in_progress
    let in_prog = operations::task_set_execution_status(
        &pool,
        SetTaskExecutionStatusInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
            status: "in_progress".to_owned(),
            completed_at: None,
            start_at: None,
            occurred_at: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(in_prog.execution_status, "in_progress");

    // Complete with past/custom completed_at timestamp
    let custom_completed_iso = "2026-11-14T15:30:00Z";
    let completed = operations::task_set_execution_status(
        &pool,
        SetTaskExecutionStatusInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
            status: "completed".to_owned(),
            completed_at: Some(custom_completed_iso.to_owned()),
            start_at: None,
            occurred_at: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(completed.execution_status, "completed");
    assert_eq!(
        completed.completed_at.as_deref(),
        Some("2026-11-14T15:30:00+00:00")
    );
    // A corrected completion timestamp never rewrites the planned date.
    assert_eq!(completed.due_at, "2026-11-15T18:00:00+00:00");
    assert_eq!(completed.original_due_at, "2026-11-15T18:00:00+00:00");

    pool.close().await;
}

#[tokio::test]
async fn task_delete_purges_all_history_observations_and_files() {
    let pool = temp_pool().await;
    let attachments = TempDirGuard::new("task-delete-purge-test");
    let ws_id = "test-ws";

    // Setup workspace
    sqlx::query(
        "INSERT INTO workspaces (id, name, timezone, created_at) VALUES (?, 'Test WS', 'UTC', '2026-01-01T00:00:00Z')",
    )
    .bind(ws_id)
    .execute(&pool)
    .await
    .unwrap();

    // Create a person
    let person_id = "p-1";
    sqlx::query(
        "INSERT INTO people (id, workspace_id, display_name, email, created_at) VALUES (?, ?, 'John Doe', 'john@example.com', '2026-01-01T00:00:00Z')",
    )
    .bind(person_id)
    .bind(ws_id)
    .execute(&pool)
    .await
    .unwrap();

    // Create a one_time template and task instance
    let template_id = "t-1";
    let task_id = "task-1";
    sqlx::query(
        "INSERT INTO task_templates (id, workspace_id, name, recurrence_type, created_at) VALUES (?, ?, 'Test Task', 'one_time', '2026-01-01T00:00:00Z')",
    )
    .bind(template_id)
    .bind(ws_id)
    .execute(&pool)
    .await
    .unwrap();

    sqlx::query(
        "INSERT INTO task_instances (id, workspace_id, template_id, original_due_at, due_at, created_at) VALUES (?, ?, ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
    )
    .bind(task_id)
    .bind(ws_id)
    .bind(template_id)
    .execute(&pool)
    .await
    .unwrap();

    // Add task event (history)
    sqlx::query(
        "INSERT INTO task_events (id, workspace_id, task_instance_id, event_type, occurred_at) VALUES ('e-1', ?, ?, 'created', '2026-01-01T00:00:00Z')",
    )
    .bind(ws_id)
    .bind(task_id)
    .execute(&pool)
    .await
    .unwrap();

    // Add postponement event
    sqlx::query(
        "INSERT INTO postponement_events (id, workspace_id, task_instance_id, previous_due_at, new_due_at, reason, occurred_at) VALUES ('post-1', ?, ?, '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z', 'delayed', '2026-01-01T00:00:00Z')",
    )
    .bind(ws_id)
    .bind(task_id)
    .execute(&pool)
    .await
    .unwrap();

    // Add review
    sqlx::query(
        "INSERT INTO reviews (id, workspace_id, task_instance_id, reviewer_person_id, outcome, notes, created_at) VALUES ('rev-1', ?, ?, ?, 'approved', 'Looks good', '2026-01-01T00:00:00Z')",
    )
    .bind(ws_id)
    .bind(task_id)
    .bind(person_id)
    .execute(&pool)
    .await
    .unwrap();

    // Add observation (detail/note)
    let obs_id = "obs-1";
    sqlx::query(
        "INSERT INTO observations (id, workspace_id, task_instance_id, author_person_id, title, detail, category, created_at) VALUES (?, ?, ?, ?, 'Task Note', 'Detailed observation', 'general', '2026-01-01T00:00:00Z')",
    )
    .bind(obs_id)
    .bind(ws_id)
    .bind(task_id)
    .bind(person_id)
    .execute(&pool)
    .await
    .unwrap();

    // Add file evidence linked directly to task
    let ev1 = quality::evidence_create(
        &pool,
        &attachments.0,
        CreateEvidenceInput {
            workspace_id: ws_id.to_owned(),
            task_instance_id: Some(task_id.to_owned()),
            observation_id: None,
            original_name: "task_doc.pdf".to_owned(),
            mime_type: "application/pdf".to_owned(),
            content: b"PDF file content 12345".to_vec(),
        },
    )
    .await
    .unwrap();

    // Add file evidence linked to observation
    let ev2 = quality::evidence_create(
        &pool,
        &attachments.0,
        CreateEvidenceInput {
            workspace_id: ws_id.to_owned(),
            task_instance_id: None,
            observation_id: Some(obs_id.to_owned()),
            original_name: "note_image.png".to_owned(),
            mime_type: "image/png".to_owned(),
            content: b"PNG screenshot 67890".to_vec(),
        },
    )
    .await
    .unwrap();

    let path1 = attachments.0.join(ev1.relative_path.as_ref().unwrap());
    let path2 = attachments.0.join(ev2.relative_path.as_ref().unwrap());
    assert!(path1.is_file(), "File 1 should exist before deletion");
    assert!(path2.is_file(), "File 2 should exist before deletion");

    // Delete the task
    operations::task_delete(
        &pool,
        &attachments.0,
        WorkspaceResourceInput {
            workspace_id: ws_id.to_owned(),
            id: task_id.to_owned(),
        },
    )
    .await
    .unwrap();

    // Assert all tables are purged
    let task_cnt: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM task_instances WHERE id = ?")
        .bind(task_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(task_cnt.0, 0, "task_instances should be empty");

    let event_cnt: (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM task_events WHERE task_instance_id = ?")
            .bind(task_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(event_cnt.0, 0, "task_events should be empty");

    let post_cnt: (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM postponement_events WHERE task_instance_id = ?")
            .bind(task_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(post_cnt.0, 0, "postponement_events should be empty");

    let rev_cnt: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM reviews WHERE task_instance_id = ?")
        .bind(task_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(rev_cnt.0, 0, "reviews should be empty");

    let obs_cnt: (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM observations WHERE task_instance_id = ?")
            .bind(task_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(obs_cnt.0, 0, "observations should be empty");

    let ev_cnt: (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM evidence WHERE task_instance_id = ? OR observation_id = ?",
    )
    .bind(task_id)
    .bind(obs_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(ev_cnt.0, 0, "evidence should be empty");

    let tpl_cnt: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM task_templates WHERE id = ?")
        .bind(template_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(tpl_cnt.0, 0, "orphaned one_time template should be deleted");

    // Assert files on disk are removed
    assert!(!path1.exists(), "File 1 on disk should be deleted");
    assert!(!path2.exists(), "File 2 on disk should be deleted");

    pool.close().await;
}

#[tokio::test]
async fn follow_ups_overview_and_blocker_resolution_work_deterministically() {
    let pool = temp_pool().await;
    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "FollowUp Test".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();

    let created = operations::quick_create_task(
        &pool,
        QuickCreateTaskInput {
            workspace_id: ws.id.clone(),
            name: "Task with Blocker".to_owned(),
            description: None,
            checklist_template_id: None,
            assignee_id: None,
            assignee_ids: None,
            labels: None,
            start_at: None,
            qa_at: None,
            ready_at: None,
            due_at: "2026-06-15T10:00:00Z".to_owned(),
            deadline_at: None,
            execution_status: None,
            importance: Some("high".to_owned()),
            outcome_visibility: None,
            created_at: None,
            completed_at: None,
        },
    )
    .await
    .unwrap();

    // 1. Create a follow-up action linked to a task
    let action = followups::follow_up_action_create(
        &pool,
        CreateFollowUpActionInput {
            workspace_id: ws.id.clone(),
            task_instance_id: Some(created.task.id.clone()),
            title: "Check DB connection pool".to_owned(),
            description: "Investigate why queries are hanging".to_owned(),
            owner_type: "self".to_owned(),
            assignee_person_id: None,
            due_at: "2026-06-16T10:00:00Z".to_owned(),
            priority: Some("urgent".to_owned()),
            meeting_note_id: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(action.priority, "urgent");

    // 1b. Create a standalone follow-up action without a parent task
    let standalone_action = followups::follow_up_action_create(
        &pool,
        CreateFollowUpActionInput {
            workspace_id: ws.id.clone(),
            task_instance_id: None,
            title: "Research caching layer".to_owned(),
            description: "Evaluate Redis vs Memcached".to_owned(),
            owner_type: "self".to_owned(),
            assignee_person_id: None,
            due_at: "2026-06-17T10:00:00Z".to_owned(),
            priority: Some("high".to_owned()),
            meeting_note_id: None,
        },
    )
    .await
    .unwrap();
    assert!(standalone_action.task_instance_id.is_none());

    // 2. Add an update note to the action
    let update = followups::follow_up_add_update(
        &pool,
        crate::domain::types::AddFollowUpUpdateInput {
            workspace_id: ws.id.clone(),
            follow_up_action_id: action.id.clone(),
            author_person_id: None,
            notes: "Checked pool size; needs increase from 5 to 20".to_owned(),
        },
    )
    .await
    .unwrap();
    assert_eq!(
        update.notes,
        "Checked pool size; needs increase from 5 to 20"
    );

    // 3. Create a problem observation on the task
    let obs = quality::observation_create(
        &pool,
        CreateObservationInput {
            workspace_id: ws.id.clone(),
            task_instance_id: Some(created.task.id.clone()),
            author_person_id: None,
            subject_person_id: None,
            title: "Database latency spike".to_owned(),
            detail: "Latency spiked to 3500ms under load".to_owned(),
            category: Some("performance".to_owned()),
            entry_kind: Some("problem".to_owned()),
            importance: Some("critical".to_owned()),
        },
    )
    .await
    .unwrap();

    // 4. Create a review with issue_flag = 1
    let review = quality::review_create(
        &pool,
        CreateReviewInput {
            workspace_id: ws.id.clone(),
            task_instance_id: created.task.id.clone(),
            reviewer_person_id: None,
            outcome: "needs_follow_up".to_owned(),
            quality_score: Some(2),
            issue_flag: Some(true),
            notes: "Blocked until latency is resolved".to_owned(),
        },
    )
    .await
    .unwrap();

    // 5. Query overview
    let overview = followups::follow_ups_overview(&pool, &ws.id).await.unwrap();
    assert_eq!(overview.follow_up_actions.len(), 2);
    assert_eq!(overview.flagged_blockers.len(), 2); // 1 observation + 1 review flag

    // 5b. Resolve standalone action and spawn a resulting task
    let resolved_standalone = followups::follow_up_action_set_status(
        &pool,
        crate::domain::types::SetFollowUpActionStatusInput {
            workspace_id: ws.id.clone(),
            id: standalone_action.id.clone(),
            status: "completed".to_owned(),
            resolution_notes: Some("Evaluated Redis; decided to adopt it for cache".to_owned()),
            create_task: Some(crate::domain::types::CreateTaskOnResolveInput {
                title: "Implement Redis Caching".to_owned(),
                description: Some("Setup Redis cluster and connect backend client".to_owned()),
                importance: Some("high".to_owned()),
                due_at: Some("2026-06-20T10:00:00Z".to_owned()),
                assignee_person_id: None,
            }),
        },
    )
    .await
    .unwrap();
    assert_eq!(resolved_standalone.status, "completed");
    assert!(resolved_standalone.resulting_task_instance_id.is_some());

    // 5c. Reopening keeps the summary, and an empty one clears it
    for (status, notes, expected) in [
        (
            "open",
            None,
            Some("Evaluated Redis; decided to adopt it for cache"),
        ),
        ("completed", Some(""), None),
    ] {
        let changed = followups::follow_up_action_set_status(
            &pool,
            crate::domain::types::SetFollowUpActionStatusInput {
                workspace_id: ws.id.clone(),
                id: standalone_action.id.clone(),
                status: status.to_owned(),
                resolution_notes: notes.map(str::to_owned),
                create_task: None,
            },
        )
        .await
        .unwrap();
        assert_eq!(changed.resolution_notes.as_deref(), expected);
    }

    // 6. Resolve problem blocker
    followups::flagged_blocker_resolve(
        &pool,
        crate::domain::types::ResolveBlockerInput {
            workspace_id: ws.id.clone(),
            item_id: obs.id.clone(),
            item_kind: "problem_observation".to_owned(),
            resolution_notes: Some("Pool size increased to 25 and tuned".to_owned()),
        },
    )
    .await
    .unwrap();

    // 7. Resolve review flag
    followups::flagged_blocker_resolve(
        &pool,
        crate::domain::types::ResolveBlockerInput {
            workspace_id: ws.id.clone(),
            item_id: review.id.clone(),
            item_kind: "review_flag".to_owned(),
            resolution_notes: Some("Latency verified back to normal".to_owned()),
        },
    )
    .await
    .unwrap();

    let overview_after = followups::follow_ups_overview(&pool, &ws.id).await.unwrap();
    // Problem obs has resolved_at set
    let obs_item = overview_after
        .flagged_blockers
        .iter()
        .find(|b| b.id == obs.id)
        .unwrap();
    assert!(obs_item.resolved_at.is_some());

    // Review flag records its own resolution; no synthetic review is created.
    let rev_item = overview_after
        .flagged_blockers
        .iter()
        .find(|b| b.id == review.id)
        .unwrap();
    assert!(rev_item.resolved_at.is_some());
    assert_eq!(
        rev_item.resolution_notes.as_deref(),
        Some("Latency verified back to normal")
    );
    assert_eq!(overview_after.flagged_blockers.len(), 2);
    let review_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM reviews WHERE task_instance_id = ?")
            .bind(&created.task.id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(review_count, 1);

    // Empty resolution notes are stored as NULL, not a backend default text.
    let blank_review = quality::review_create(
        &pool,
        CreateReviewInput {
            workspace_id: ws.id.clone(),
            task_instance_id: created.task.id.clone(),
            reviewer_person_id: None,
            outcome: "needs_follow_up".to_owned(),
            quality_score: None,
            issue_flag: Some(false),
            notes: "Needs another pass".to_owned(),
        },
    )
    .await
    .unwrap();
    followups::flagged_blocker_resolve(
        &pool,
        crate::domain::types::ResolveBlockerInput {
            workspace_id: ws.id.clone(),
            item_id: blank_review.id.clone(),
            item_kind: "review_flag".to_owned(),
            resolution_notes: Some("   ".to_owned()),
        },
    )
    .await
    .unwrap();
    let blank_notes: Option<String> =
        sqlx::query_scalar("SELECT resolution_notes FROM reviews WHERE id = ?")
            .bind(&blank_review.id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(blank_notes.is_none());

    // 7b. Delete one update; the action and its other updates stay
    let mistake = followups::follow_up_add_update(
        &pool,
        crate::domain::types::AddFollowUpUpdateInput {
            workspace_id: ws.id.clone(),
            follow_up_action_id: action.id.clone(),
            author_person_id: None,
            notes: "Written on the wrong follow-up".to_owned(),
        },
    )
    .await
    .unwrap();
    let delete_mistake = || crate::domain::types::DeleteFollowUpUpdateInput {
        workspace_id: ws.id.clone(),
        id: mistake.id.clone(),
    };
    followups::follow_up_delete_update(&pool, delete_mistake())
        .await
        .unwrap();
    let remaining = followups::follow_up_list_updates(&pool, &ws.id, &action.id)
        .await
        .unwrap();
    assert!(remaining.iter().any(|u| u.id == update.id));
    assert!(remaining.iter().all(|u| u.id != mistake.id));
    assert!(followups::follow_up_delete_update(&pool, delete_mistake())
        .await
        .is_err());

    // 8. Delete follow-up actions
    followups::follow_up_action_delete(
        &pool,
        crate::domain::types::DeleteFollowUpActionInput {
            workspace_id: ws.id.clone(),
            id: action.id.clone(),
        },
    )
    .await
    .unwrap();
    followups::follow_up_action_delete(
        &pool,
        crate::domain::types::DeleteFollowUpActionInput {
            workspace_id: ws.id.clone(),
            id: standalone_action.id.clone(),
        },
    )
    .await
    .unwrap();

    let overview_final = followups::follow_ups_overview(&pool, &ws.id).await.unwrap();
    assert_eq!(overview_final.follow_up_actions.len(), 0);

    // 9. Creating and updating a follow-up action with an empty description succeeds
    let quick_follow_up = followups::follow_up_action_create(
        &pool,
        CreateFollowUpActionInput {
            workspace_id: ws.id.clone(),
            task_instance_id: None,
            title: "Quick ping with empty description".to_owned(),
            description: "   ".to_owned(),
            owner_type: "self".to_owned(),
            assignee_person_id: None,
            due_at: "2026-06-21T10:00:00Z".to_owned(),
            priority: None,
            meeting_note_id: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(quick_follow_up.description, "");

    let updated_quick = followups::follow_up_action_update(
        &pool,
        crate::domain::types::UpdateFollowUpActionInput {
            workspace_id: ws.id.clone(),
            id: quick_follow_up.id.clone(),
            title: "Quick ping updated".to_owned(),
            description: "".to_owned(),
            owner_type: "self".to_owned(),
            assignee_person_id: None,
            due_at: "2026-06-22T10:00:00Z".to_owned(),
            priority: "high".to_owned(),
        },
    )
    .await
    .unwrap();
    assert_eq!(updated_quick.title, "Quick ping updated");
    assert_eq!(updated_quick.description, "");

    pool.close().await;
}

#[tokio::test]
async fn task_history_event_delete_and_clear_work() {
    let pool = temp_pool().await;
    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "History Delete WS".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();

    let created = operations::quick_create_task(
        &pool,
        QuickCreateTaskInput {
            workspace_id: ws.id.clone(),
            name: "History task".to_owned(),
            description: None,
            checklist_template_id: None,
            assignee_id: None,
            assignee_ids: None,
            labels: None,
            start_at: None,
            qa_at: None,
            ready_at: None,
            due_at: "2026-04-01T09:00:00Z".to_owned(),
            deadline_at: None,
            execution_status: None,
            importance: None,
            outcome_visibility: None,
            created_at: None,
            completed_at: None,
        },
    )
    .await
    .unwrap();

    operations::task_postpone(
        &pool,
        PostponeTaskInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
            new_due_at: "2026-04-02T09:00:00Z".to_owned(),
            reason: Some("Moved".to_owned()),
        },
    )
    .await
    .unwrap();

    operations::task_set_execution_status(
        &pool,
        SetTaskExecutionStatusInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
            status: "in_progress".to_owned(),
            start_at: None,
            completed_at: None,
            occurred_at: None,
        },
    )
    .await
    .unwrap();

    let events = operations::task_events(
        &pool,
        TaskInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
        },
    )
    .await
    .unwrap();
    let postponements = operations::postponement_events(
        &pool,
        TaskInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(events.len(), 3);
    assert_eq!(postponements.len(), 1);

    let postponed_ev = events.iter().find(|e| e.event_type == "postponed").unwrap();
    operations::task_history_event_delete(
        &pool,
        crate::domain::types::DeleteTaskHistoryEventInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
            event_id: postponed_ev.id.clone(),
            postponement_id: Some(postponements[0].id.clone()),
        },
    )
    .await
    .unwrap();

    let remaining_events = operations::task_events(
        &pool,
        TaskInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
        },
    )
    .await
    .unwrap();
    let remaining_posts = operations::postponement_events(
        &pool,
        TaskInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(remaining_events.len(), 2);
    assert_eq!(remaining_posts.len(), 0);

    operations::task_history_clear(
        &pool,
        TaskInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
        },
    )
    .await
    .unwrap();

    let cleared_events = operations::task_events(
        &pool,
        TaskInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
        },
    )
    .await
    .unwrap();
    assert!(cleared_events.is_empty());

    pool.close().await;
}

#[tokio::test]
async fn task_transition_execution_enforces_order_and_keeps_times_as_entered() {
    let pool = temp_pool().await;
    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Transition WS".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();

    let created = operations::quick_create_task(
        &pool,
        QuickCreateTaskInput {
            workspace_id: ws.id.clone(),
            name: "Multi-stage task".to_owned(),
            description: None,
            checklist_template_id: None,
            assignee_id: None,
            assignee_ids: None,
            labels: None,
            start_at: None,
            qa_at: None,
            ready_at: None,
            due_at: "2026-05-01T09:00:00Z".to_owned(),
            deadline_at: None,
            execution_status: None,
            importance: None,
            outcome_visibility: None,
            created_at: None,
            completed_at: None,
        },
    )
    .await
    .unwrap();

    // Out-of-order stages must be rejected
    let err = operations::task_transition_execution(
        &pool,
        crate::domain::types::TransitionTaskExecutionInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
            target_status: "completed".to_owned(),
            stages: vec![
                crate::domain::types::ExecutionStageTransition {
                    status: "in_progress".to_owned(),
                    occurred_at: "2026-05-01T10:30:00Z".to_owned(),
                },
                crate::domain::types::ExecutionStageTransition {
                    status: "completed".to_owned(),
                    occurred_at: "2026-05-01T10:00:00Z".to_owned(),
                },
            ],
            cancellation_reason: None,
        },
    )
    .await
    .err()
    .unwrap();
    assert_eq!(err.code(), "validation");

    // Equal timestamps stay as entered
    let updated = operations::task_transition_execution(
        &pool,
        crate::domain::types::TransitionTaskExecutionInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
            target_status: "completed".to_owned(),
            stages: vec![
                crate::domain::types::ExecutionStageTransition {
                    status: "in_progress".to_owned(),
                    occurred_at: "2026-05-01T10:00:00Z".to_owned(),
                },
                crate::domain::types::ExecutionStageTransition {
                    status: "ready_for_deploy".to_owned(),
                    occurred_at: "2026-05-01T10:00:00Z".to_owned(),
                },
                crate::domain::types::ExecutionStageTransition {
                    status: "completed".to_owned(),
                    occurred_at: "2026-05-01T10:00:00Z".to_owned(),
                },
            ],
            cancellation_reason: None,
        },
    )
    .await
    .unwrap();

    assert_eq!(updated.execution_status, "completed");
    assert_eq!(
        updated.start_at.as_deref(),
        Some("2026-05-01T10:00:00+00:00")
    );
    assert_eq!(
        updated.ready_at.as_deref(),
        Some("2026-05-01T10:00:00+00:00")
    );
    assert_eq!(
        updated.completed_at.as_deref(),
        Some("2026-05-01T10:00:00+00:00")
    );

    // Cancel with reason persists cancellationReason in metadata_json
    let cancelled = operations::task_transition_execution(
        &pool,
        crate::domain::types::TransitionTaskExecutionInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
            target_status: "cancelled".to_owned(),
            stages: vec![crate::domain::types::ExecutionStageTransition {
                status: "cancelled".to_owned(),
                occurred_at: "2026-05-01T11:00:00Z".to_owned(),
            }],
            cancellation_reason: Some("Scope changed".to_owned()),
        },
    )
    .await
    .unwrap();
    assert_eq!(cancelled.execution_status, "cancelled");

    let events = operations::task_events(
        &pool,
        TaskInput {
            workspace_id: ws.id.clone(),
            task_id: created.task.id.clone(),
        },
    )
    .await
    .unwrap();
    let cancel_event = events
        .iter()
        .find(|e| e.to_execution_status.as_deref() == Some("cancelled"))
        .unwrap();
    assert!(cancel_event.metadata_json.contains("Scope changed"));

    pool.close().await;
}

fn new_task(workspace_id: &str, status: &str) -> QuickCreateTaskInput {
    QuickCreateTaskInput {
        workspace_id: workspace_id.to_owned(),
        name: "Stage times".to_owned(),
        description: None,
        checklist_template_id: None,
        assignee_id: None,
        assignee_ids: None,
        labels: None,
        start_at: None,
        qa_at: None,
        ready_at: None,
        due_at: "2026-05-20T09:00:00Z".to_owned(),
        deadline_at: None,
        execution_status: Some(status.to_owned()),
        importance: None,
        outcome_visibility: None,
        created_at: Some("2026-05-01T08:00:00Z".to_owned()),
        completed_at: None,
    }
}

async fn status_moves(
    pool: &sqlx::SqlitePool,
    task_id: &str,
) -> Vec<(Option<String>, String, String)> {
    sqlx::query_as(
        "SELECT from_execution_status, to_execution_status, occurred_at FROM task_events
         WHERE task_instance_id = ? AND event_type = 'execution_status_changed'
         ORDER BY julianday(occurred_at), rowid",
    )
    .bind(task_id)
    .fetch_all(pool)
    .await
    .unwrap()
}

#[tokio::test]
async fn a_task_created_as_done_does_not_invent_the_stages_before_it() {
    let pool = temp_pool().await;
    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Unknown stages".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();
    let mut input = new_task(&ws.id, "completed");
    input.completed_at = Some("2026-05-10T08:00:00Z".to_owned());
    let created = operations::quick_create_task(&pool, input).await.unwrap();

    assert_eq!(created.task.start_at, None);
    assert_eq!(created.task.ready_at, None);
    let moves = status_moves(&pool, &created.task.id).await;
    assert_eq!(moves.len(), 1);
    assert_eq!(moves[0].1, "completed");
    assert_eq!(moves[0].2, "2026-05-10T08:00:00+00:00");
    pool.close().await;
}

#[tokio::test]
async fn rework_keeps_every_round_and_a_correction_replaces_one_entry() {
    let pool = temp_pool().await;
    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Rework".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();
    let task = operations::quick_create_task(&pool, new_task(&ws.id, "pending"))
        .await
        .unwrap()
        .task;
    let go = |target: &str, stages: &[(&str, &str)]| {
        operations::task_transition_execution(
            &pool,
            crate::domain::types::TransitionTaskExecutionInput {
                workspace_id: ws.id.clone(),
                task_id: task.id.clone(),
                target_status: target.to_owned(),
                stages: stages
                    .iter()
                    .map(
                        |(status, at)| crate::domain::types::ExecutionStageTransition {
                            status: (*status).to_owned(),
                            occurred_at: (*at).to_owned(),
                        },
                    )
                    .collect(),
                cancellation_reason: None,
            },
        )
    };
    const START: (&str, &str) = ("in_progress", "2026-05-02T08:00:00Z");
    go("in_progress", &[START]).await.unwrap();
    go(
        "ready_for_deploy",
        &[START, ("ready_for_deploy", "2026-05-03T08:00:00Z")],
    )
    .await
    .unwrap();
    // Sent back, then ready again.
    let reworked = go("in_progress", &[("in_progress", "2026-05-04T08:00:00Z")])
        .await
        .unwrap();
    assert_eq!(
        reworked.start_at.as_deref(),
        Some("2026-05-02T08:00:00+00:00")
    );
    let ready = go(
        "ready_for_deploy",
        &[START, ("ready_for_deploy", "2026-05-05T08:00:00Z")],
    )
    .await
    .unwrap();
    assert_eq!(ready.start_at.as_deref(), Some("2026-05-02T08:00:00+00:00"));

    let days = |moves: &[(Option<String>, String, String)]| {
        moves
            .iter()
            .map(|(_, to, at)| format!("{to} {}", &at[..10]))
            .collect::<Vec<_>>()
    };
    let mut expected = vec![
        "in_progress 2026-05-02",
        "ready_for_deploy 2026-05-03",
        "in_progress 2026-05-04",
        "ready_for_deploy 2026-05-05",
    ];
    assert_eq!(days(&status_moves(&pool, &task.id).await), expected);

    // Finishing with a corrected start changes that entry only.
    let done = go(
        "completed",
        &[
            ("in_progress", "2026-05-01T09:00:00Z"),
            ("completed", "2026-05-06T08:00:00Z"),
        ],
    )
    .await
    .unwrap();
    assert_eq!(done.start_at.as_deref(), Some("2026-05-01T09:00:00+00:00"));
    expected[0] = "in_progress 2026-05-01";
    expected.push("completed 2026-05-06");
    assert_eq!(days(&status_moves(&pool, &task.id).await), expected);
    pool.close().await;
}

#[tokio::test]
async fn a_task_can_be_blocked_and_unblocked_without_losing_its_start() {
    let pool = temp_pool().await;
    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Blocked".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();
    let task = operations::quick_create_task(&pool, new_task(&ws.id, "pending"))
        .await
        .unwrap()
        .task;
    let go = |status: &'static str, at: &'static str| {
        operations::task_transition_execution(
            &pool,
            crate::domain::types::TransitionTaskExecutionInput {
                workspace_id: ws.id.clone(),
                task_id: task.id.clone(),
                target_status: status.to_owned(),
                stages: vec![crate::domain::types::ExecutionStageTransition {
                    status: status.to_owned(),
                    occurred_at: at.to_owned(),
                }],
                cancellation_reason: None,
            },
        )
    };
    go("in_progress", "2026-05-02T08:00:00Z").await.unwrap();
    let blocked = go("blocked", "2026-05-03T08:00:00Z").await.unwrap();
    assert_eq!(blocked.execution_status, "blocked");
    // Another time for the same block corrects it.
    go("blocked", "2026-05-03T12:00:00Z").await.unwrap();
    go("in_progress", "2026-05-04T08:00:00Z").await.unwrap();
    go("blocked", "2026-05-05T08:00:00Z").await.unwrap();
    let corrected = go("blocked", "2026-05-06T08:00:00Z").await.unwrap();
    assert_eq!(
        corrected.start_at.as_deref(),
        Some("2026-05-02T08:00:00+00:00")
    );
    let moves: Vec<String> = status_moves(&pool, &task.id)
        .await
        .iter()
        .map(|(from, to, at)| format!("{} {to} {}", from.as_deref().unwrap_or("-"), &at[..13]))
        .collect();
    assert_eq!(
        moves,
        [
            "pending in_progress 2026-05-02T08",
            "in_progress blocked 2026-05-03T12",
            "blocked in_progress 2026-05-04T08",
            "in_progress blocked 2026-05-06T08",
        ]
    );

    // A new task can be blocked from the start; nobody said since when.
    let created = operations::quick_create_task(&pool, new_task(&ws.id, "blocked"))
        .await
        .unwrap()
        .task;
    assert_eq!(created.execution_status, "blocked");
    assert_eq!(created.start_at, None);
    let moves = status_moves(&pool, &created.id).await;
    assert_eq!(moves.len(), 1);
    assert_eq!(moves[0].1, "blocked");
    assert!(moves[0].2 > created.created_at);
    pool.close().await;
}

#[tokio::test]
async fn template_usage_counts_generated_tasks_and_used_templates_cannot_be_deleted() {
    let pool = temp_pool().await;
    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Templates".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();
    let template = |name: &str| CreateTaskTemplateInput {
        workspace_id: ws.id.clone(),
        checklist_template_id: None,
        name: name.to_owned(),
        description: None,
        default_assignee_id: None,
        default_assignee_ids: None,
        recurrence_type: "weekly".to_owned(),
        recurrence_rule: None,
        importance: None,
        outcome_visibility: None,
    };
    let used = operations::task_template_create(&pool, template("Weekly 1:1 prep"))
        .await
        .unwrap();
    let unused = operations::task_template_create(&pool, template("Quarterly review"))
        .await
        .unwrap();
    let tasks = operations::task_generate(
        &pool,
        GenerateTasksInput {
            workspace_id: ws.id.clone(),
            template_id: used.id.clone(),
            first_due_at: "2026-12-21T14:00:00Z".to_owned(),
            count: 3,
        },
    )
    .await
    .unwrap();
    operations::task_set_execution_status(
        &pool,
        SetTaskExecutionStatusInput {
            workspace_id: ws.id.clone(),
            task_id: tasks[0].id.clone(),
            status: "completed".to_owned(),
            completed_at: None,
            start_at: None,
            occurred_at: None,
        },
    )
    .await
    .unwrap();

    let usage = operations::task_template_usage(
        &pool,
        WorkspaceIdInput {
            workspace_id: ws.id.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(usage.len(), 1);
    assert_eq!(usage[0].template_id, used.id);
    assert_eq!(usage[0].task_count, 3);
    assert_eq!(usage[0].open_count, 2);
    assert!(usage[0]
        .last_due_at
        .as_deref()
        .is_some_and(|due| due.starts_with("2027-01-04")));

    let refused = operations::task_template_delete(
        &pool,
        WorkspaceResourceInput {
            workspace_id: ws.id.clone(),
            id: used.id.clone(),
        },
    )
    .await;
    assert!(refused.is_err(), "a template with tasks is kept");
    operations::task_template_delete(
        &pool,
        WorkspaceResourceInput {
            workspace_id: ws.id.clone(),
            id: unused.id,
        },
    )
    .await
    .unwrap();
}
