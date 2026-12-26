use chrono::{Duration, Utc};

use super::support::temp_pool;
use crate::application::{calendars, jira_sync, notifications, operations, workspace};
use crate::domain::notifications::{
    CreateCustomNotificationInput, NotificationBulkFilterInput, NotificationIdInput,
    NotificationListInput, NotificationMarkReadInput, NotificationRescheduleInput,
    UpdateNotificationGroupPreferenceInput, GROUP_CALENDAR_MEETING, GROUP_JIRA_STATUS,
    PLATFORM_ANDROID, PLATFORM_DESKTOP, STATUS_CANCELLED, STATUS_NOTIFIED, STATUS_SCHEDULED,
};
use crate::domain::types::{
    ControlCalendarEventInput, CreateCalendarConnectionInput, CreateJiraConnectionInput,
    CreateTaskJiraLinkInput, CreateWorkspaceInput, ImportCalendarIcsInput, QuickCreateTaskInput,
};
use crate::infrastructure::credentials::MemoryCredentialStore;
use crate::infrastructure::jira::{
    BoxFuture, JiraClient, JiraError, JiraIssue, JiraIssueCreateResponse, JiraIssueFields,
    JiraNamedValue, JiraProject, JiraSearchResponse, JiraSelf, JiraTransition, JiraUser,
};
use crate::infrastructure::sync::{apply_remote_batch, collect_unsynced_batch};

struct MockJiraStatusClient {
    issue: JiraIssue,
}

impl JiraClient for MockJiraStatusClient {
    fn current_user(&self) -> BoxFuture<'_, Result<JiraSelf, JiraError>> {
        Box::pin(async {
            Ok(JiraSelf {
                account_id: None,
                name: None,
                display_name: None,
                email_address: None,
            })
        })
    }
    fn projects(&self) -> BoxFuture<'_, Result<Vec<JiraProject>, JiraError>> {
        Box::pin(async { Ok(vec![]) })
    }
    fn assignable_users(
        &self,
        _project_key: &str,
    ) -> BoxFuture<'_, Result<Vec<JiraUser>, JiraError>> {
        Box::pin(async { Ok(vec![]) })
    }
    fn user(
        &self,
        _username: Option<&str>,
        _account_id: Option<&str>,
    ) -> BoxFuture<'_, Result<JiraUser, JiraError>> {
        Box::pin(async {
            Err(JiraError::Remote {
                status: 404,
                detail: None,
            })
        })
    }
    fn download_avatar(
        &self,
        _avatar_url: &str,
    ) -> BoxFuture<'_, Result<(Vec<u8>, String), JiraError>> {
        Box::pin(async {
            Err(JiraError::Remote {
                status: 404,
                detail: None,
            })
        })
    }
    fn search_issues(
        &self,
        _jql: &str,
        start_at: i64,
        max_results: i64,
    ) -> BoxFuture<'_, Result<JiraSearchResponse, JiraError>> {
        Box::pin(async move {
            Ok(JiraSearchResponse {
                start_at,
                max_results,
                total: 0,
                issues: vec![],
            })
        })
    }
    fn issue(&self, _issue_key: &str) -> BoxFuture<'_, Result<JiraIssue, JiraError>> {
        let issue = self.issue.clone();
        Box::pin(async move { Ok(issue) })
    }
    fn create_issue(
        &self,
        _payload: &serde_json::Value,
    ) -> BoxFuture<'_, Result<JiraIssueCreateResponse, JiraError>> {
        Box::pin(async {
            Err(JiraError::Remote {
                status: 501,
                detail: None,
            })
        })
    }
    fn transitions(
        &self,
        _issue_key: &str,
    ) -> BoxFuture<'_, Result<Vec<JiraTransition>, JiraError>> {
        Box::pin(async { Ok(vec![]) })
    }
    fn transition_issue(
        &self,
        _issue_key: &str,
        _transition_id: &str,
    ) -> BoxFuture<'_, Result<(), JiraError>> {
        Box::pin(async { Ok(()) })
    }
    fn changelog(
        &self,
        _issue_key: &str,
        _start_at: i64,
        _max_results: i64,
    ) -> BoxFuture<'_, Result<serde_json::Value, JiraError>> {
        Box::pin(async { Ok(serde_json::json!({ "histories": [] })) })
    }
}

#[tokio::test]
async fn calendar_meeting_notifications_schedule_cancel_and_reconcile() {
    let pool = temp_pool().await;
    let creds = MemoryCredentialStore::default();

    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Ops".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();

    let conn = calendars::calendar_connection_create(
        &pool,
        &creds,
        CreateCalendarConnectionInput {
            workspace_id: ws.id.clone(),
            name: "Team Calendar".to_owned(),
            provider: "ics".to_owned(),
            calendar_url: "local://ics".to_owned(),
            username: None,
            password: None,
            token: None,
            color: None,
            is_active: Some(true),
        },
    )
    .await
    .unwrap();

    let starts = Utc::now() + Duration::minutes(45);
    let ends = starts + Duration::minutes(30);
    let far_starts = Utc::now() + Duration::hours(72);
    let far_ends = far_starts + Duration::minutes(30);
    let fmt = |dt: chrono::DateTime<Utc>| dt.format("%Y%m%dT%H%M%SZ").to_string();
    let ics = format!(
        "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:standup-1\r\nSUMMARY:Daily Standup\r\nDTSTART:{}\r\nDTEND:{}\r\nLOCATION:Room B\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:far-1\r\nSUMMARY:Future Quarterly\r\nDTSTART:{}\r\nDTEND:{}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n",
        fmt(starts),
        fmt(ends),
        fmt(far_starts),
        fmt(far_ends)
    );

    calendars::calendar_import_ics(
        &pool,
        ImportCalendarIcsInput {
            workspace_id: ws.id.clone(),
            connection_id: conn.id.clone(),
            ics_content: ics.clone(),
        },
    )
    .await
    .unwrap();

    let items = notifications::notification_list(
        &pool,
        NotificationListInput {
            workspace_id: ws.id.clone(),
            status: Some(STATUS_SCHEDULED.to_owned()),
            group_key: Some(GROUP_CALENDAR_MEETING.to_owned()),
            unread_only: None,
            limit: None,
            offset: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(items.len(), 1);
    let notif = &items[0];
    assert_eq!(notif.title, "Daily Standup");
    assert_eq!(notif.status, STATUS_SCHEDULED);
    assert!(!notif.is_read);

    // Default lead_minutes = 10 -> alert_at should be ~10 minutes before starts
    let alert_dt = chrono::DateTime::parse_from_rfc3339(&notif.alert_at)
        .unwrap()
        .with_timezone(&Utc);
    let diff_min = (starts - alert_dt).num_minutes();
    assert!(
        (9..=11).contains(&diff_min),
        "expected ~10m lead, got {diff_min}m"
    );

    // Updating lead_minutes to 20 updates the scheduled alert_at
    notifications::notification_group_preference_update(
        &pool,
        UpdateNotificationGroupPreferenceInput {
            platform: PLATFORM_DESKTOP.to_owned(),
            group_key: GROUP_CALENDAR_MEETING.to_owned(),
            enabled: true,
            lead_minutes: Some(20),
            delay_seconds: None,
            os_notification_mode: None,
            android_importance: None,
        },
    )
    .await
    .unwrap();
    notifications::reconcile_calendar_meeting_notifications(&pool, Some(&ws.id))
        .await
        .unwrap();

    let updated_items = notifications::notification_list(
        &pool,
        NotificationListInput {
            workspace_id: ws.id.clone(),
            status: None,
            group_key: None,
            unread_only: None,
            limit: None,
            offset: None,
        },
    )
    .await
    .unwrap();
    let updated_alert = chrono::DateTime::parse_from_rfc3339(&updated_items[0].alert_at)
        .unwrap()
        .with_timezone(&Utc);
    let diff_min_20 = (starts - updated_alert).num_minutes();
    assert!(
        (19..=21).contains(&diff_min_20),
        "expected ~20m lead, got {diff_min_20}m"
    );

    // User cancels the notification before it notifies
    let cancelled = notifications::notification_cancel(
        &pool,
        NotificationIdInput {
            workspace_id: ws.id.clone(),
            notification_id: notif.id.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(cancelled.status, STATUS_CANCELLED);
    assert!(cancelled.cancelled_at.is_some());

    // Re-importing the same ICS event does NOT undo the user's cancellation
    calendars::calendar_import_ics(
        &pool,
        ImportCalendarIcsInput {
            workspace_id: ws.id.clone(),
            connection_id: conn.id.clone(),
            ics_content: ics,
        },
    )
    .await
    .unwrap();
    let after_reimport = notifications::notification_list(
        &pool,
        NotificationListInput {
            workspace_id: ws.id.clone(),
            status: None,
            group_key: None,
            unread_only: None,
            limit: None,
            offset: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(after_reimport[0].status, STATUS_CANCELLED);

    // Rescheduling restores it to scheduled
    let new_alert = (Utc::now() + Duration::minutes(15)).to_rfc3339();
    let rescheduled = notifications::notification_reschedule(
        &pool,
        NotificationRescheduleInput {
            workspace_id: ws.id.clone(),
            notification_id: notif.id.clone(),
            alert_at: new_alert,
        },
    )
    .await
    .unwrap();
    assert_eq!(rescheduled.status, STATUS_SCHEDULED);

    // Marking the calendar event 'skipped' auto-cancels its scheduled notification
    let events = calendars::calendar_event_list(
        &pool,
        crate::domain::types::CalendarEventListInput {
            workspace_id: ws.id.clone(),
            start_utc: None,
            end_utc: None,
        },
    )
    .await
    .unwrap();
    calendars::calendar_event_control(
        &pool,
        ControlCalendarEventInput {
            workspace_id: ws.id.clone(),
            event_id: events[0].id.clone(),
            control_status: "skipped".to_owned(),
            notes: None,
        },
    )
    .await
    .unwrap();

    let after_skip = notifications::notification_list(
        &pool,
        NotificationListInput {
            workspace_id: ws.id.clone(),
            status: None,
            group_key: None,
            unread_only: None,
            limit: None,
            offset: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(after_skip[0].status, STATUS_CANCELLED);
}

#[tokio::test]
async fn jira_sync_status_change_creates_notification_and_supports_individual_read_and_cancel() {
    let pool = temp_pool().await;
    let creds = MemoryCredentialStore::default();

    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Engineering".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();

    let conn = jira_sync::jira_connection_create(
        &pool,
        &creds,
        CreateJiraConnectionInput {
            workspace_id: ws.id.clone(),
            name: "Corp Jira".to_owned(),
            base_url: "https://jira.example.com".to_owned(),
            personal_access_token: "secret-pat".to_owned(),
            selected_project_key: Some("ENG".to_owned()),
        },
    )
    .await
    .unwrap();

    jira_sync::jira_status_mapping_settings_save(
        &pool,
        crate::domain::types::SaveJiraStatusMappingSettingsInput {
            workspace_id: ws.id.clone(),
            connection_id: conn.id.clone(),
            board_id: Some("1".to_owned()),
            board_name: Some("Engineering".to_owned()),
            mappings: vec![
                crate::domain::types::JiraStatusMappingInput {
                    jira_status_id: "3".to_owned(),
                    jira_status_name: "In Progress".to_owned(),
                    execution_status: "in_progress".to_owned(),
                },
                crate::domain::types::JiraStatusMappingInput {
                    jira_status_id: "10002".to_owned(),
                    jira_status_name: "Done".to_owned(),
                    execution_status: "completed".to_owned(),
                },
            ],
        },
    )
    .await
    .unwrap();

    // Seed initial Jira issue in "Open"
    let open_issue = JiraIssue {
        id: "1001".to_owned(),
        key: "ENG-42".to_owned(),
        fields: JiraIssueFields {
            summary: Some("Fix webhook retry".to_owned()),
            description: None,
            priority: Some(JiraNamedValue {
                id: None,
                key: None,
                name: Some("High".to_owned()),
            }),
            status: Some(JiraNamedValue {
                id: Some("1".to_owned()),
                key: None,
                name: Some("Open".to_owned()),
            }),
            issuetype: Some(JiraNamedValue {
                id: None,
                key: None,
                name: Some("Task".to_owned()),
            }),
            assignee: None,
            project: Some(JiraNamedValue {
                id: None,
                key: Some("ENG".to_owned()),
                name: Some("Engineering".to_owned()),
            }),
            parent: None,
            labels: vec![],
            issuelinks: None,
            updated: Some("2026-11-15T10:00:00Z".to_owned()),
            created: Some("2026-11-14T10:00:00Z".to_owned()),
            resolutiondate: None,
        },
    };
    let open_client = MockJiraStatusClient { issue: open_issue };
    let imported =
        jira_sync::jira_issue_import_with_client(&pool, &conn.id, "ENG-42", &open_client)
            .await
            .unwrap();

    // Create linked TeamBin task (status = pending)
    let created_task = operations::quick_create_task(
        &pool,
        QuickCreateTaskInput {
            workspace_id: ws.id.clone(),
            name: "Fix webhook retry".to_owned(),
            description: None,
            checklist_template_id: None,
            assignee_id: None,
            assignee_ids: None,
            labels: None,
            start_at: None,
            ready_at: None,
            due_at: "2026-12-01T18:00:00Z".to_owned(),
            deadline_at: None,
            execution_status: Some("pending".to_owned()),
            importance: Some("high".to_owned()),
            outcome_visibility: None,
            created_at: None,
            completed_at: None,
        },
    )
    .await
    .unwrap();

    operations::task_jira_link_create(
        &pool,
        CreateTaskJiraLinkInput {
            workspace_id: ws.id.clone(),
            task_instance_id: created_task.task.id.clone(),
            jira_issue_id: imported.id.clone(),
            note: None,
        },
    )
    .await
    .unwrap();

    // Now simulate Jira status changing to "In Progress" and sync linked tasks
    let in_progress_issue = JiraIssue {
        id: "1001".to_owned(),
        key: "ENG-42".to_owned(),
        fields: JiraIssueFields {
            summary: Some("Fix webhook retry".to_owned()),
            description: None,
            priority: Some(JiraNamedValue {
                id: None,
                key: None,
                name: Some("High".to_owned()),
            }),
            status: Some(JiraNamedValue {
                id: Some("3".to_owned()),
                key: None,
                name: Some("In Progress".to_owned()),
            }),
            issuetype: Some(JiraNamedValue {
                id: None,
                key: None,
                name: Some("Task".to_owned()),
            }),
            assignee: None,
            project: Some(JiraNamedValue {
                id: None,
                key: Some("ENG".to_owned()),
                name: Some("Engineering".to_owned()),
            }),
            parent: None,
            labels: vec![],
            issuelinks: None,
            updated: Some("2026-11-15T12:00:00Z".to_owned()),
            created: Some("2026-11-14T10:00:00Z".to_owned()),
            resolutiondate: None,
        },
    };
    let in_progress_client = MockJiraStatusClient {
        issue: in_progress_issue,
    };

    let sync_result = jira_sync::sync_linked_jira_tasks_with_client(
        &pool,
        &ws.id,
        Some(&created_task.task.id),
        &conn.id,
        &in_progress_client,
    )
    .await
    .unwrap();
    assert_eq!(sync_result.updated_tasks_count, 1);

    // Re-syncing when status did not change must NOT create another notification
    let repeat_sync = jira_sync::sync_linked_jira_tasks_with_client(
        &pool,
        &ws.id,
        Some(&created_task.task.id),
        &conn.id,
        &in_progress_client,
    )
    .await
    .unwrap();
    assert_eq!(repeat_sync.updated_tasks_count, 0);

    // Plain issue import (not the sync-status action) must NOT emit status notifications
    let done_issue = JiraIssue {
        id: "1001".to_owned(),
        key: "ENG-42".to_owned(),
        fields: JiraIssueFields {
            summary: Some("Fix webhook retry".to_owned()),
            description: None,
            priority: Some(JiraNamedValue {
                id: None,
                key: None,
                name: Some("High".to_owned()),
            }),
            status: Some(JiraNamedValue {
                id: Some("10002".to_owned()),
                key: None,
                name: Some("Done".to_owned()),
            }),
            issuetype: Some(JiraNamedValue {
                id: None,
                key: None,
                name: Some("Task".to_owned()),
            }),
            assignee: None,
            project: Some(JiraNamedValue {
                id: None,
                key: Some("ENG".to_owned()),
                name: Some("Engineering".to_owned()),
            }),
            parent: None,
            labels: vec![],
            issuelinks: None,
            updated: Some("2026-11-15T13:00:00Z".to_owned()),
            created: Some("2026-11-14T10:00:00Z".to_owned()),
            resolutiondate: None,
        },
    };
    let done_client = MockJiraStatusClient { issue: done_issue };
    let _ = jira_sync::jira_issue_import_with_client(&pool, &conn.id, "ENG-42", &done_client)
        .await
        .unwrap();

    // Add a second custom scheduled notification so we can test separate read & cancel
    let custom = notifications::notification_create_custom(
        &pool,
        CreateCustomNotificationInput {
            workspace_id: ws.id.clone(),
            group_key: Some(GROUP_CALENDAR_MEETING.to_owned()),
            title: "Prep sprint review".to_owned(),
            body: Some("Check metrics".to_owned()),
            alert_at: (Utc::now() + Duration::minutes(30)).to_rfc3339(),
        },
    )
    .await
    .unwrap();

    let all = notifications::notification_list(
        &pool,
        NotificationListInput {
            workspace_id: ws.id.clone(),
            status: None,
            group_key: None,
            unread_only: None,
            limit: None,
            offset: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(all.len(), 2);
    let jira_notif = all
        .iter()
        .find(|n| n.group_key == GROUP_JIRA_STATUS)
        .unwrap();
    assert!(jira_notif.title.contains("ENG-42"));
    assert!(jira_notif.body.contains("In progress"));
    assert!(!jira_notif.is_read);

    // Read ONLY jira_notif separately; custom must remain unread
    let read_jira = notifications::notification_mark_read(
        &pool,
        NotificationMarkReadInput {
            workspace_id: ws.id.clone(),
            notification_id: jira_notif.id.clone(),
            is_read: true,
        },
    )
    .await
    .unwrap();
    assert!(read_jira.is_read);
    assert!(read_jira.read_at.is_some());

    let counts = notifications::notification_counts(&pool, &ws.id)
        .await
        .unwrap();
    assert_eq!(counts.total, 2);
    // Scheduled notifications are not counted as unread until released (status = 'notified')
    assert_eq!(counts.unread, 0);
    assert_eq!(counts.scheduled, 2);

    // Cancelling an already-notified notification is rejected
    sqlx::query("UPDATE notifications SET status = ? WHERE id = ?")
        .bind(STATUS_NOTIFIED)
        .bind(&jira_notif.id)
        .execute(&pool)
        .await
        .unwrap();
    let cancel_notified_res = notifications::notification_cancel(
        &pool,
        NotificationIdInput {
            workspace_id: ws.id.clone(),
            notification_id: jira_notif.id.clone(),
        },
    )
    .await;
    assert!(cancel_notified_res.is_err());

    // Cancelling the still-scheduled custom notification succeeds
    let cancelled_custom = notifications::notification_cancel(
        &pool,
        NotificationIdInput {
            workspace_id: ws.id.clone(),
            notification_id: custom.id.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(cancelled_custom.status, STATUS_CANCELLED);

    // Mark all read clears remaining unread
    notifications::notification_mark_all_read(
        &pool,
        NotificationBulkFilterInput {
            workspace_id: ws.id.clone(),
            group_key: None,
        },
    )
    .await
    .unwrap();
    let counts_after = notifications::notification_counts(&pool, &ws.id)
        .await
        .unwrap();
    assert_eq!(counts_after.unread, 0);
}

#[tokio::test]
async fn per_platform_group_preferences_are_isolated_and_sync_cleanly() {
    let pool_desktop = temp_pool().await;
    let pool_android = temp_pool().await;

    // Seeded defaults exist for both platforms and both groups
    let prefs = notifications::notification_group_preferences_list(&pool_desktop)
        .await
        .unwrap();
    assert_eq!(prefs.len(), 4);

    // Disable Jira status group on Desktop ONLY; Android remains enabled
    let updated_desktop = notifications::notification_group_preference_update(
        &pool_desktop,
        UpdateNotificationGroupPreferenceInput {
            platform: PLATFORM_DESKTOP.to_owned(),
            group_key: GROUP_JIRA_STATUS.to_owned(),
            enabled: false,
            lead_minutes: None,
            delay_seconds: Some(15),
            os_notification_mode: Some("never".to_owned()),
            android_importance: None,
        },
    )
    .await
    .unwrap();
    assert!(!updated_desktop.enabled);
    assert_eq!(updated_desktop.delay_seconds, 15);
    assert_eq!(updated_desktop.os_notification_mode, "never");

    let prefs_after = notifications::notification_group_preferences_list(&pool_desktop)
        .await
        .unwrap();
    let android_jira = prefs_after
        .iter()
        .find(|p| p.platform == PLATFORM_ANDROID && p.group_key == GROUP_JIRA_STATUS)
        .unwrap();
    assert!(android_jira.enabled);

    // Verify preferences replicate to Android via Delta Sync
    let batch = collect_unsynced_batch(&pool_desktop, 0, 100).await.unwrap();
    let report = apply_remote_batch(&pool_android, &batch).await.unwrap();
    assert!(report.applied_upserts >= 1);

    let android_prefs = notifications::notification_group_preferences_list(&pool_android)
        .await
        .unwrap();
    let synced_desktop_jira = android_prefs
        .iter()
        .find(|p| p.platform == PLATFORM_DESKTOP && p.group_key == GROUP_JIRA_STATUS)
        .unwrap();
    assert!(!synced_desktop_jira.enabled);
    assert_eq!(synced_desktop_jira.delay_seconds, 15);

    // If both desktop and android disable jira_status, no unused notification is recorded
    notifications::notification_group_preference_update(
        &pool_desktop,
        UpdateNotificationGroupPreferenceInput {
            platform: PLATFORM_ANDROID.to_owned(),
            group_key: GROUP_JIRA_STATUS.to_owned(),
            enabled: false,
            lead_minutes: None,
            delay_seconds: None,
            os_notification_mode: None,
            android_importance: None,
        },
    )
    .await
    .unwrap();
    let ws = workspace::workspace_create(
        &pool_desktop,
        CreateWorkspaceInput {
            name: "Quiet WS".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();
    let skipped = notifications::record_jira_status_change_notifications(
        &pool_desktop,
        vec![jira_change(&ws.id, "task-1", "OPS-1", "completed")],
    )
    .await
    .unwrap();
    assert!(skipped.is_empty());
}

struct DeletedIssueJiraClient {
    missing_key: String,
}

impl JiraClient for DeletedIssueJiraClient {
    fn current_user(&self) -> BoxFuture<'_, Result<JiraSelf, JiraError>> {
        Box::pin(async {
            Ok(JiraSelf {
                account_id: None,
                name: None,
                display_name: None,
                email_address: None,
            })
        })
    }
    fn projects(&self) -> BoxFuture<'_, Result<Vec<JiraProject>, JiraError>> {
        Box::pin(async { Ok(vec![]) })
    }
    fn assignable_users(
        &self,
        _project_key: &str,
    ) -> BoxFuture<'_, Result<Vec<JiraUser>, JiraError>> {
        Box::pin(async { Ok(vec![]) })
    }
    fn user(
        &self,
        _username: Option<&str>,
        _account_id: Option<&str>,
    ) -> BoxFuture<'_, Result<JiraUser, JiraError>> {
        Box::pin(async {
            Err(JiraError::Remote {
                status: 404,
                detail: None,
            })
        })
    }
    fn download_avatar(
        &self,
        _avatar_url: &str,
    ) -> BoxFuture<'_, Result<(Vec<u8>, String), JiraError>> {
        Box::pin(async {
            Err(JiraError::Remote {
                status: 404,
                detail: None,
            })
        })
    }
    fn search_issues(
        &self,
        _jql: &str,
        start_at: i64,
        max_results: i64,
    ) -> BoxFuture<'_, Result<JiraSearchResponse, JiraError>> {
        Box::pin(async move {
            Ok(JiraSearchResponse {
                start_at,
                max_results,
                total: 0,
                issues: vec![],
            })
        })
    }
    fn issue(&self, issue_key: &str) -> BoxFuture<'_, Result<JiraIssue, JiraError>> {
        let missing = self.missing_key.clone();
        let req_key = issue_key.to_owned();
        Box::pin(async move {
            if req_key.eq_ignore_ascii_case(&missing) {
                Err(JiraError::Remote {
                    status: 404,
                    detail: Some(
                        "{\"errorMessages\":[\"Issue Does Not Exist\"],\"errors\":{}}".to_owned(),
                    ),
                })
            } else {
                Err(JiraError::Remote {
                    status: 404,
                    detail: None,
                })
            }
        })
    }
    fn create_issue(
        &self,
        _payload: &serde_json::Value,
    ) -> BoxFuture<'_, Result<JiraIssueCreateResponse, JiraError>> {
        Box::pin(async {
            Err(JiraError::Remote {
                status: 501,
                detail: None,
            })
        })
    }
    fn transitions(
        &self,
        _issue_key: &str,
    ) -> BoxFuture<'_, Result<Vec<JiraTransition>, JiraError>> {
        Box::pin(async { Ok(vec![]) })
    }
    fn transition_issue(
        &self,
        _issue_key: &str,
        _transition_id: &str,
    ) -> BoxFuture<'_, Result<(), JiraError>> {
        Box::pin(async { Ok(()) })
    }
    fn changelog(
        &self,
        _issue_key: &str,
        _start_at: i64,
        _max_results: i64,
    ) -> BoxFuture<'_, Result<serde_json::Value, JiraError>> {
        Box::pin(async { Ok(serde_json::json!({ "histories": [] })) })
    }
}

#[tokio::test]
async fn deleted_jira_issue_404_marks_link_and_emits_single_notification() {
    let pool = temp_pool().await;
    let creds = MemoryCredentialStore::default();

    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Support".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();

    let conn = jira_sync::jira_connection_create(
        &pool,
        &creds,
        CreateJiraConnectionInput {
            workspace_id: ws.id.clone(),
            name: "Support Jira".to_owned(),
            base_url: "https://jira.example.com".to_owned(),
            personal_access_token: "pat".to_owned(),
            selected_project_key: Some("APP".to_owned()),
        },
    )
    .await
    .unwrap();

    let initial_issue = JiraIssue {
        id: "222".to_owned(),
        key: "APP-222".to_owned(),
        fields: JiraIssueFields {
            summary: Some("Investigate payment failure".to_owned()),
            description: None,
            priority: None,
            status: Some(JiraNamedValue {
                id: Some("1".to_owned()),
                key: None,
                name: Some("Open".to_owned()),
            }),
            issuetype: None,
            assignee: None,
            project: None,
            parent: None,
            labels: vec![],
            issuelinks: None,
            updated: None,
            created: None,
            resolutiondate: None,
        },
    };
    let initial_client = MockJiraStatusClient {
        issue: initial_issue,
    };
    let imported =
        jira_sync::jira_issue_import_with_client(&pool, &conn.id, "APP-222", &initial_client)
            .await
            .unwrap();

    let created_task = operations::quick_create_task(
        &pool,
        QuickCreateTaskInput {
            workspace_id: ws.id.clone(),
            name: "Investigate payment failure".to_owned(),
            description: None,
            checklist_template_id: None,
            assignee_id: None,
            assignee_ids: None,
            labels: None,
            start_at: None,
            ready_at: None,
            due_at: "2026-12-01T18:00:00Z".to_owned(),
            deadline_at: None,
            execution_status: Some("in_progress".to_owned()),
            importance: Some("high".to_owned()),
            outcome_visibility: None,
            created_at: None,
            completed_at: None,
        },
    )
    .await
    .unwrap();

    let link = operations::task_jira_link_create(
        &pool,
        CreateTaskJiraLinkInput {
            workspace_id: ws.id.clone(),
            task_instance_id: created_task.task.id.clone(),
            jira_issue_id: imported.id.clone(),
            note: None,
        },
    )
    .await
    .unwrap();

    let deleted_client = DeletedIssueJiraClient {
        missing_key: "APP-222".to_owned(),
    };
    let sync_res = jira_sync::sync_linked_jira_tasks_with_client(
        &pool,
        &ws.id,
        Some(&created_task.task.id),
        &conn.id,
        &deleted_client,
    )
    .await
    .unwrap();

    assert_eq!(sync_res.deleted_issue_keys, vec!["APP-222".to_owned()]);
    assert_eq!(
        sync_res.links[0].issue_status.as_deref(),
        Some("Deleted in Jira")
    );

    let notifs = notifications::notification_list(
        &pool,
        NotificationListInput {
            workspace_id: ws.id.clone(),
            status: None,
            group_key: Some(GROUP_JIRA_STATUS.to_owned()),
            unread_only: None,
            limit: None,
            offset: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(notifs.len(), 1);
    assert!(notifs[0].title.contains("APP-222"));
    assert!(notifs[0].title.contains("Deleted in Jira"));
    let payload: serde_json::Value = serde_json::from_str(&notifs[0].payload_json).unwrap();
    assert_eq!(payload["issueDeleted"], serde_json::json!(true));
    assert_eq!(payload["issueKey"], serde_json::json!("APP-222"));
    assert_eq!(payload["linkId"], serde_json::json!(link.id));
    assert_eq!(
        payload["taskInstanceId"],
        serde_json::json!(created_task.task.id)
    );

    // Re-syncing must NOT create duplicate notifications for the same deleted issue
    let _ = jira_sync::sync_linked_jira_tasks_with_client(
        &pool,
        &ws.id,
        Some(&created_task.task.id),
        &conn.id,
        &deleted_client,
    )
    .await
    .unwrap();
    let notifs_after = notifications::notification_list(
        &pool,
        NotificationListInput {
            workspace_id: ws.id.clone(),
            status: None,
            group_key: Some(GROUP_JIRA_STATUS.to_owned()),
            unread_only: None,
            limit: None,
            offset: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(notifs_after.len(), 1);
}

#[test]
fn test_notification_input_and_command_builder_handle_defaults_and_custom_text() {
    let input: crate::domain::notifications::SendTestNotificationInput =
        serde_json::from_str(r#"{"title":"Custom Title","body":"Body line","subtitle":"Sub"}"#)
            .unwrap();
    assert_eq!(input.title.as_deref(), Some("Custom Title"));
    assert_eq!(input.body.as_deref(), Some("Body line"));
    assert_eq!(input.subtitle.as_deref(), Some("Sub"));

    // macOS uses the notification plugin instead of a command.
    #[cfg(not(any(target_os = "android", target_os = "macos")))]
    {
        let icon = std::path::Path::new("notification-icon.png");
        let cmd = crate::infrastructure::notifications::build_desktop_notification_command(
            "TeamBin Test Notification",
            "",
            "Settings Test",
            "com.teambin.desktop",
            Some(icon),
        )
        .expect("desktop notification command should be built on desktop targets");
        // Windows passes the text to PowerShell via env vars (avoids script injection);
        // Linux passes it as process arguments.
        #[cfg(windows)]
        for (name, expected) in [
            ("TP_NOTIF_TITLE", "TeamBin Test Notification"),
            ("TP_NOTIF_APP_ID", "com.teambin.desktop"),
            ("TP_NOTIF_ICON", "notification-icon.png"),
        ] {
            assert!(cmd
                .get_envs()
                .any(|(key, value)| key == name && value.is_some_and(|v| v == expected)));
        }
        #[cfg(not(windows))]
        {
            let args: Vec<String> = cmd
                .get_args()
                .map(|a| a.to_string_lossy().into_owned())
                .collect();
            assert!(args
                .iter()
                .any(|arg| arg.ends_with("TeamBin Test Notification")));
            assert!(args
                .windows(2)
                .any(|pair| pair == ["--icon", "notification-icon.png"]));
        }
    }
}

fn notification_fixture(
    group_key: &str,
    title: &str,
    body: &str,
    payload: serde_json::Value,
) -> crate::domain::notifications::AppNotification {
    crate::domain::notifications::AppNotification {
        id: "n-1".into(),
        workspace_id: "ws-1".into(),
        group_key: group_key.into(),
        source_type: "custom".into(),
        source_id: "s-1".into(),
        title: title.into(),
        body: body.into(),
        payload_json: payload.to_string(),
        alert_at: "2026-12-01T10:00:00Z".into(),
        status: STATUS_SCHEDULED.into(),
        is_read: false,
        read_at: None,
        notified_at: None,
        cancelled_at: None,
        created_at: "2026-12-01T09:00:00Z".into(),
        updated_at: "2026-12-01T09:00:00Z".into(),
    }
}

#[test]
fn os_notifications_are_localized_from_payload_while_stored_text_stays_canonical() {
    let meeting = notification_fixture(
        GROUP_CALENDAR_MEETING,
        "Weekly sync",
        "Starts in 10 min · Room 4",
        serde_json::json!({ "leadMinutes": 10, "location": "Room 4", "organizer": "Sara" }),
    );
    let en = notifications::localize_notification(&meeting, "en");
    assert_eq!(en.title, "Weekly sync");
    assert_eq!(en.body, "Starts in 10 min · Room 4 · Sara");
    let fa = notifications::localize_notification(&meeting, "fa");
    assert_eq!(fa.title, "Weekly sync", "user data is never translated");
    assert!(fa.body.starts_with("۱۰ دقیقه دیگر"), "{}", fa.body);
    assert!(fa.body.ends_with("Room 4 · Sara"));

    let status = notification_fixture(
        GROUP_JIRA_STATUS,
        "APP-1: Fix login",
        "Status changed from Open to Done (Jira: Closed)",
        serde_json::json!({ "fromExecutionStatus": "pending", "toExecutionStatus": "completed", "jiraStatus": "Closed" }),
    );
    assert_eq!(
        notifications::localize_notification(&status, "en").body,
        status.body
    );
    let fa = notifications::localize_notification(&status, "fa").body;
    assert!(
        fa.contains("Closed") && !fa.contains("Status changed"),
        "{fa}"
    );

    let deleted = notification_fixture(
        GROUP_JIRA_STATUS,
        "APP-2: Old task — Deleted in Jira",
        "stored",
        serde_json::json!({ "issueDeleted": true, "issueKey": "APP-2", "taskTitle": "Old task" }),
    );
    let fa = notifications::localize_notification(&deleted, "fa");
    assert!(fa.title.starts_with("APP-2: Old task — ") && !fa.title.contains("Deleted in Jira"));

    // Custom notifications and payloads without structured fields keep stored text.
    let custom = notification_fixture("custom", "Call Ali", "Before lunch", serde_json::json!({}));
    let fa = notifications::localize_notification(&custom, "fa");
    assert_eq!(
        (fa.title.as_str(), fa.body.as_str()),
        ("Call Ali", "Before lunch")
    );
}

fn jira_change(
    workspace_id: &str,
    task_id: &str,
    issue_key: &str,
    to: &str,
) -> notifications::JiraStatusChange {
    notifications::JiraStatusChange {
        workspace_id: workspace_id.to_owned(),
        task_instance_id: task_id.to_owned(),
        task_title: format!("Task {task_id}"),
        issue_key: issue_key.to_owned(),
        jira_status: "Done".to_owned(),
        from_execution_status: "in_progress".to_owned(),
        to_execution_status: to.to_owned(),
        issue_url: Some(format!("https://jira.example.com/browse/{issue_key}")),
    }
}

async fn jira_status_rows(
    pool: &sqlx::SqlitePool,
    workspace_id: &str,
) -> Vec<crate::domain::notifications::AppNotification> {
    notifications::notification_list(
        pool,
        NotificationListInput {
            workspace_id: workspace_id.to_owned(),
            status: None,
            group_key: Some(GROUP_JIRA_STATUS.to_owned()),
            unread_only: None,
            limit: None,
            offset: None,
        },
    )
    .await
    .unwrap()
}

#[tokio::test]
async fn jira_sync_with_many_status_changes_records_one_batch_notification() {
    let pool = temp_pool().await;
    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Batch WS".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();

    let recorded = notifications::record_jira_status_change_notifications(
        &pool,
        vec![
            jira_change(&ws.id, "t-1", "ENG-1", "completed"),
            jira_change(&ws.id, "t-2", "ENG-2", "completed"),
            jira_change(&ws.id, "t-3", "ENG-3", "ready_for_deploy"),
        ],
    )
    .await
    .unwrap();
    assert_eq!(recorded.len(), 1, "one sync, one notification");
    let batch = &recorded[0];
    assert_eq!(batch.title, "3 tasks changed status in Jira");
    assert_eq!(batch.body, "Done: 2 · Deployment: 1");
    assert_eq!(batch.source_type, "custom");
    let payload: serde_json::Value = serde_json::from_str(&batch.payload_json).unwrap();
    assert_eq!(payload["batch"], true);
    let changes = payload["changes"].as_array().unwrap();
    assert_eq!(changes.len(), 3);
    assert_eq!(changes[2]["taskInstanceId"], "t-3");
    assert_eq!(changes[2]["issueKey"], "ENG-3");
    assert_eq!(changes[2]["toExecutionStatus"], "ready_for_deploy");

    // Changes already announced (inside a batch) are not announced again; the
    // one new change falls back to a regular per-task notification.
    let again = notifications::record_jira_status_change_notifications(
        &pool,
        vec![
            jira_change(&ws.id, "t-1", "ENG-1", "completed"),
            jira_change(&ws.id, "t-2", "ENG-2", "completed"),
            jira_change(&ws.id, "t-4", "ENG-4", "completed"),
        ],
    )
    .await
    .unwrap();
    assert_eq!(again.len(), 1);
    assert_eq!(again[0].source_type, "task_instance");
    assert_eq!(again[0].source_id, "t-4");
    assert_eq!(again[0].title, "ENG-4: Task t-4");

    let repeat = notifications::record_jira_status_change_notifications(
        &pool,
        vec![jira_change(&ws.id, "t-4", "ENG-4", "completed")],
    )
    .await
    .unwrap();
    assert!(
        repeat.is_empty(),
        "single notifications are deduplicated too"
    );
    assert_eq!(jira_status_rows(&pool, &ws.id).await.len(), 2);
}

#[tokio::test]
async fn jira_linked_task_sync_batches_status_changes_of_all_tasks() {
    let pool = temp_pool().await;
    let creds = MemoryCredentialStore::default();
    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Engineering".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();
    let conn = jira_sync::jira_connection_create(
        &pool,
        &creds,
        CreateJiraConnectionInput {
            workspace_id: ws.id.clone(),
            name: "Corp Jira".to_owned(),
            base_url: "https://jira.example.com".to_owned(),
            personal_access_token: "secret-pat".to_owned(),
            selected_project_key: Some("ENG".to_owned()),
        },
    )
    .await
    .unwrap();
    jira_sync::jira_status_mapping_settings_save(
        &pool,
        crate::domain::types::SaveJiraStatusMappingSettingsInput {
            workspace_id: ws.id.clone(),
            connection_id: conn.id.clone(),
            board_id: Some("1".to_owned()),
            board_name: Some("Engineering".to_owned()),
            mappings: vec![crate::domain::types::JiraStatusMappingInput {
                jira_status_id: "3".to_owned(),
                jira_status_name: "In Progress".to_owned(),
                execution_status: "in_progress".to_owned(),
            }],
        },
    )
    .await
    .unwrap();

    let issue_with_status = |status_id: &str, status_name: &str| JiraIssue {
        id: "2001".to_owned(),
        key: "ENG-7".to_owned(),
        fields: JiraIssueFields {
            summary: Some("Release train".to_owned()),
            description: None,
            priority: None,
            status: Some(JiraNamedValue {
                id: Some(status_id.to_owned()),
                key: None,
                name: Some(status_name.to_owned()),
            }),
            issuetype: None,
            assignee: None,
            project: None,
            parent: None,
            labels: vec![],
            issuelinks: None,
            updated: Some("2026-11-15T10:00:00Z".to_owned()),
            created: Some("2026-11-14T10:00:00Z".to_owned()),
            resolutiondate: None,
        },
    };
    let imported = jira_sync::jira_issue_import_with_client(
        &pool,
        &conn.id,
        "ENG-7",
        &MockJiraStatusClient {
            issue: issue_with_status("1", "Open"),
        },
    )
    .await
    .unwrap();

    // Two pending tasks track the same Jira issue, so one sync moves both.
    let mut task_ids = Vec::new();
    for name in ["Backend part", "Frontend part"] {
        let created = operations::quick_create_task(
            &pool,
            QuickCreateTaskInput {
                workspace_id: ws.id.clone(),
                name: name.to_owned(),
                description: None,
                checklist_template_id: None,
                assignee_id: None,
                assignee_ids: None,
                labels: None,
                start_at: None,
                ready_at: None,
                due_at: "2026-12-01T18:00:00Z".to_owned(),
                deadline_at: None,
                execution_status: Some("pending".to_owned()),
                importance: None,
                outcome_visibility: None,
                created_at: None,
                completed_at: None,
            },
        )
        .await
        .unwrap();
        operations::task_jira_link_create(
            &pool,
            CreateTaskJiraLinkInput {
                workspace_id: ws.id.clone(),
                task_instance_id: created.task.id.clone(),
                jira_issue_id: imported.id.clone(),
                note: None,
            },
        )
        .await
        .unwrap();
        task_ids.push(created.task.id);
    }
    assert!(jira_status_rows(&pool, &ws.id).await.is_empty());

    let in_progress = MockJiraStatusClient {
        issue: issue_with_status("3", "In Progress"),
    };
    let result =
        jira_sync::sync_linked_jira_tasks_with_client(&pool, &ws.id, None, &conn.id, &in_progress)
            .await
            .unwrap();
    assert_eq!(result.updated_tasks_count, 2);

    let rows = jira_status_rows(&pool, &ws.id).await;
    assert_eq!(rows.len(), 1, "both status changes share one notification");
    assert_eq!(rows[0].title, "2 tasks changed status in Jira");
    assert_eq!(rows[0].body, "In progress: 2");
    let payload: serde_json::Value = serde_json::from_str(&rows[0].payload_json).unwrap();
    let mut announced: Vec<String> = payload["changes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| {
            assert_eq!(c["issueKey"], "ENG-7");
            assert_eq!(c["fromExecutionStatus"], "pending");
            assert_eq!(c["toExecutionStatus"], "in_progress");
            assert_eq!(c["jiraStatus"], "In Progress");
            assert_eq!(c["issueUrl"], "https://jira.example.com/browse/ENG-7");
            c["taskInstanceId"].as_str().unwrap().to_owned()
        })
        .collect();
    announced.sort();
    task_ids.sort();
    assert_eq!(announced, task_ids);

    // Nothing changed since, so a second sync stays silent.
    jira_sync::sync_linked_jira_tasks_with_client(&pool, &ws.id, None, &conn.id, &in_progress)
        .await
        .unwrap();
    assert_eq!(jira_status_rows(&pool, &ws.id).await.len(), 1);
}

#[test]
fn batch_jira_notifications_are_localized_from_their_change_list() {
    let batch = notification_fixture(
        GROUP_JIRA_STATUS,
        "stored title",
        "stored body",
        serde_json::json!({
            "batch": true,
            "changes": [
                { "taskInstanceId": "t-1", "issueKey": "ENG-1", "toExecutionStatus": "completed" },
                { "taskInstanceId": "t-2", "issueKey": "ENG-2", "toExecutionStatus": "in_progress" },
                { "taskInstanceId": "t-3", "issueKey": "ENG-3", "toExecutionStatus": "completed" },
            ],
        }),
    );
    let en = notifications::localize_notification(&batch, "en");
    assert_eq!(en.title, "3 tasks changed status in Jira");
    assert_eq!(en.body, "Done: 2 · In progress: 1");
    let fa = notifications::localize_notification(&batch, "fa");
    assert!(
        fa.title.contains('۳') && !fa.title.contains("tasks"),
        "{}",
        fa.title
    );
    assert!(
        fa.body.contains('۲') && !fa.body.contains("Done"),
        "{}",
        fa.body
    );
}
