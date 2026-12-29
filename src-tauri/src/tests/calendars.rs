use super::support::temp_pool;
use crate::application::{calendars, workspace};
use crate::domain::types::*;
use crate::infrastructure::calendars::{
    CalendarClient, CalendarFetch, CalendarSyncError, ParsedCalendarEvent,
};
use crate::infrastructure::credentials::{CredentialStore, MemoryCredentialStore};
use crate::infrastructure::jira::BoxFuture;
use chrono::{Duration, Utc};
use std::sync::Mutex;

/// Returns a fixed outcome and records the secret and URL it was called with.
struct FakeClient {
    outcome: Mutex<Option<Result<CalendarFetch, CalendarSyncError>>>,
    seen: Mutex<Vec<(String, Option<String>)>>,
}

impl FakeClient {
    fn new(outcome: Result<CalendarFetch, CalendarSyncError>) -> Self {
        Self {
            outcome: Mutex::new(Some(outcome)),
            seen: Mutex::new(Vec::new()),
        }
    }
}

impl CalendarClient for FakeClient {
    fn fetch_events<'a>(
        &'a self,
        _provider: &'a str,
        calendar_url: &'a str,
        token: Option<&'a str>,
        _time_min_utc: &'a str,
        _time_max_utc: &'a str,
    ) -> BoxFuture<'a, Result<CalendarFetch, CalendarSyncError>> {
        self.seen
            .lock()
            .unwrap()
            .push((calendar_url.to_owned(), token.map(str::to_owned)));
        let outcome = self.outcome.lock().unwrap().take().expect("called once");
        Box::pin(async move { outcome })
    }
}

async fn workspace_id(pool: &sqlx::SqlitePool) -> String {
    workspace::workspace_create(
        pool,
        CreateWorkspaceInput {
            name: "Calendar test".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap()
    .id
}

fn test_input(workspace_id: &str, connection_id: Option<String>) -> TestCalendarConnectionInput {
    TestCalendarConnectionInput {
        workspace_id: workspace_id.to_owned(),
        connection_id,
        provider: "exchange".to_owned(),
        calendar_url: "mail.company.com/owa".to_owned(),
        token: None,
        username: Some("DOMAIN\\jane".to_owned()),
        password: Some("pw".to_owned()),
    }
}

#[tokio::test]
async fn test_connection_reports_the_server_reason_and_normalizes_the_endpoint() {
    let pool = temp_pool().await;
    let creds = MemoryCredentialStore::default();
    let ws = workspace_id(&pool).await;

    let fault = CalendarSyncError::Remote {
        status: 500,
        detail: " from mail.company.com: The specified server version is invalid.".to_owned(),
    };
    let client = FakeClient::new(Err(fault));
    let err = calendars::calendar_connection_test_with_client(
        &pool,
        &creds,
        &client,
        test_input(&ws, None),
    )
    .await
    .unwrap_err()
    .to_string();
    assert!(err.contains("HTTP 500"), "{err}");
    assert!(err.contains("server version is invalid"), "{err}");
    let seen = client.seen.lock().unwrap();
    assert_eq!(seen[0].0, "https://mail.company.com/EWS/Exchange.asmx");
    assert!(seen[0].1.as_deref().unwrap().contains("DOMAIN\\\\jane"));
}

#[tokio::test]
async fn test_connection_reuses_the_stored_secret_when_the_form_leaves_it_blank() {
    let pool = temp_pool().await;
    let creds = MemoryCredentialStore::default();
    let ws = workspace_id(&pool).await;
    let created = calendars::calendar_connection_create(
        &pool,
        &creds,
        CreateCalendarConnectionInput {
            workspace_id: ws.clone(),
            name: "Work".to_owned(),
            provider: "exchange".to_owned(),
            calendar_url: "mail.company.com".to_owned(),
            token: None,
            username: Some("jane".to_owned()),
            password: Some("stored-pw".to_owned()),
            color: None,
            is_active: None,
        },
    )
    .await
    .unwrap();

    let mut input = test_input(&ws, Some(created.id.clone()));
    input.username = None;
    input.password = None;
    let client = FakeClient::new(Ok(CalendarFetch::default()));
    let result = calendars::calendar_connection_test_with_client(&pool, &creds, &client, input)
        .await
        .unwrap();
    assert_eq!(result.event_count, 0);
    let seen = client.seen.lock().unwrap();
    assert!(seen[0].1.as_deref().unwrap().contains("stored-pw"));
    let _ = creds.delete_secret(&format!("teambin:cal:{}", created.id));
}

#[tokio::test]
async fn imap_connections_can_be_saved() {
    let pool = temp_pool().await;
    let creds = MemoryCredentialStore::default();
    let ws = workspace_id(&pool).await;
    let created = calendars::calendar_connection_create(
        &pool,
        &creds,
        CreateCalendarConnectionInput {
            workspace_id: ws,
            name: "Mailbox".to_owned(),
            provider: "imap".to_owned(),
            calendar_url: "imaps://mail.company.com".to_owned(),
            token: None,
            username: Some("COMPANY\\jane".to_owned()),
            password: Some("pw".to_owned()),
            color: None,
            is_active: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(created.provider, "imap");
    assert_eq!(created.calendar_url, "imaps://mail.company.com:993/INBOX");
}

#[tokio::test]
async fn activesync_connections_can_be_saved() {
    let pool = temp_pool().await;
    let creds = MemoryCredentialStore::default();
    let ws = workspace_id(&pool).await;
    let created = calendars::calendar_connection_create(
        &pool,
        &creds,
        CreateCalendarConnectionInput {
            workspace_id: ws.clone(),
            name: "Work phone account".to_owned(),
            provider: "activesync".to_owned(),
            calendar_url: "mail.company.com/owa/".to_owned(),
            token: None,
            username: Some("COMPANY\\jane".to_owned()),
            password: Some("pw".to_owned()),
            color: None,
            is_active: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(created.provider, "activesync");
    assert_eq!(
        created.calendar_url,
        "https://mail.company.com/Microsoft-Server-ActiveSync"
    );

    let without_password = calendars::calendar_connection_create(
        &pool,
        &creds,
        CreateCalendarConnectionInput {
            workspace_id: ws,
            name: "No password".to_owned(),
            provider: "activesync".to_owned(),
            calendar_url: "mail.company.com".to_owned(),
            token: None,
            username: None,
            password: None,
            color: None,
            is_active: None,
        },
    )
    .await;
    assert!(without_password.is_err());
}

// ---------------------------------------------------------------------------
// Meetings the calendar cancelled
// ---------------------------------------------------------------------------

struct SyncedCalendar {
    pool: sqlx::SqlitePool,
    creds: MemoryCredentialStore,
    workspace_id: String,
    connection_id: String,
}

impl SyncedCalendar {
    async fn new() -> Self {
        let pool = temp_pool().await;
        let creds = MemoryCredentialStore::default();
        let workspace_id = workspace_id(&pool).await;
        let connection = calendars::calendar_connection_create(
            &pool,
            &creds,
            CreateCalendarConnectionInput {
                workspace_id: workspace_id.clone(),
                name: "Work".to_owned(),
                provider: "ics".to_owned(),
                calendar_url: "https://example.com/work.ics".to_owned(),
                token: None,
                username: None,
                password: None,
                color: None,
                is_active: None,
            },
        )
        .await
        .unwrap();
        Self {
            pool,
            creds,
            workspace_id,
            connection_id: connection.id,
        }
    }

    async fn sync(&self, complete: bool, events: Vec<ParsedCalendarEvent>) {
        calendars::calendar_connection_sync_with_client(
            &self.pool,
            &self.creds,
            &FakeClient::new(Ok(CalendarFetch { events, complete })),
            CalendarConnectionInput {
                workspace_id: self.workspace_id.clone(),
                connection_id: self.connection_id.clone(),
            },
        )
        .await
        .unwrap();
    }

    async fn set_status(&self, uid: &str, status: &str) {
        let event_id: String =
            sqlx::query_scalar("SELECT id FROM calendar_events WHERE external_uid = ?")
                .bind(uid)
                .fetch_one(&self.pool)
                .await
                .unwrap();
        calendars::calendar_event_control(
            &self.pool,
            ControlCalendarEventInput {
                workspace_id: self.workspace_id.clone(),
                event_id,
                control_status: status.to_owned(),
                notes: None,
            },
        )
        .await
        .unwrap();
    }

    async fn status(&self, uid: &str) -> String {
        sqlx::query_scalar("SELECT control_status FROM calendar_events WHERE external_uid = ?")
            .bind(uid)
            .fetch_one(&self.pool)
            .await
            .unwrap()
    }
}

/// A one-hour meeting that starts `hours` from now.
fn meeting(uid: &str, hours: i64) -> ParsedCalendarEvent {
    let start = Utc::now() + Duration::hours(hours);
    ParsedCalendarEvent {
        external_uid: uid.to_owned(),
        title: uid.to_owned(),
        description: None,
        location: None,
        meeting_url: None,
        starts_at: start.to_rfc3339(),
        ends_at: (start + Duration::hours(1)).to_rfc3339(),
        all_day: false,
        organizer: None,
        is_recurring: false,
        attendees: None,
        cancelled: false,
    }
}

fn cancelled(uid: &str, hours: i64) -> ParsedCalendarEvent {
    ParsedCalendarEvent {
        cancelled: true,
        ..meeting(uid, hours)
    }
}

#[tokio::test]
async fn a_cancelled_meeting_is_skipped_and_comes_back_when_the_calendar_restores_it() {
    let calendar = SyncedCalendar::new().await;
    calendar
        .sync(true, vec![meeting("a", 5), meeting("b", 6)])
        .await;
    calendar.set_status("a", "attending").await;
    let reminder = "SELECT status FROM notifications WHERE id LIKE 'cal_meeting:%'
                    AND source_id = (SELECT id FROM calendar_events WHERE external_uid = 'a')";
    let reminder_status = || async {
        sqlx::query_scalar::<_, String>(reminder)
            .fetch_one(&calendar.pool)
            .await
            .unwrap()
    };
    assert_eq!(reminder_status().await, "scheduled");

    calendar
        .sync(
            true,
            vec![cancelled("a", 5), meeting("b", 6), cancelled("new", 7)],
        )
        .await;
    assert_eq!(calendar.status("a").await, "skipped");
    assert_eq!(calendar.status("b").await, "planned");
    assert_eq!(reminder_status().await, "cancelled");
    let stored: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM calendar_events")
        .fetch_one(&calendar.pool)
        .await
        .unwrap();
    assert_eq!(stored, 2, "a meeting first seen cancelled is not stored");

    calendar
        .sync(true, vec![meeting("a", 5), meeting("b", 6)])
        .await;
    assert_eq!(calendar.status("a").await, "planned");
    assert_eq!(reminder_status().await, "scheduled");
}

#[tokio::test]
async fn an_upcoming_meeting_missing_from_a_complete_answer_is_cancelled() {
    let calendar = SyncedCalendar::new().await;
    let all = || {
        vec![
            meeting("past", -5),
            meeting("soon", 5),
            meeting("beyond-window", 24 * 120),
        ]
    };
    calendar.sync(true, all()).await;

    calendar.sync(false, Vec::new()).await;
    assert_eq!(calendar.status("soon").await, "planned", "cut-off answer");

    calendar.sync(true, Vec::new()).await;
    assert_eq!(calendar.status("soon").await, "skipped");
    assert_eq!(calendar.status("past").await, "planned");
    assert_eq!(calendar.status("beyond-window").await, "planned");
}

#[tokio::test]
async fn sync_keeps_the_status_the_user_chose() {
    let calendar = SyncedCalendar::new().await;
    let all = || {
        vec![
            meeting("reopened", 5),
            meeting("done", 6),
            meeting("skipped", 7),
        ]
    };
    calendar.sync(true, all()).await;
    calendar.set_status("done", "done").await;
    calendar.set_status("skipped", "skipped").await;

    calendar.sync(true, Vec::new()).await;
    calendar.set_status("reopened", "attending").await;
    calendar.sync(true, Vec::new()).await;
    assert_eq!(calendar.status("reopened").await, "attending");
    assert_eq!(calendar.status("done").await, "done");

    calendar.sync(true, all()).await;
    assert_eq!(calendar.status("reopened").await, "attending");
    assert_eq!(calendar.status("done").await, "done");
    assert_eq!(calendar.status("skipped").await, "skipped");
}

#[tokio::test]
async fn meetings_imported_from_a_file_are_not_cancelled_by_a_sync() {
    let calendar = SyncedCalendar::new().await;
    let start = Utc::now() + Duration::hours(5);
    let ics = format!(
        "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:from-file\r\nSUMMARY:Offsite\r\nDTSTART:{}\r\nDTEND:{}\r\nEND:VEVENT\r\nEND:VCALENDAR",
        start.format("%Y%m%dT%H%M%SZ"),
        (start + Duration::hours(1)).format("%Y%m%dT%H%M%SZ"),
    );
    calendars::calendar_import_ics(
        &calendar.pool,
        ImportCalendarIcsInput {
            workspace_id: calendar.workspace_id.clone(),
            connection_id: calendar.connection_id.clone(),
            ics_content: ics,
        },
    )
    .await
    .unwrap();

    calendar.sync(true, Vec::new()).await;
    assert_eq!(calendar.status("from-file").await, "planned");

    // Once the calendar lists it, the calendar decides.
    calendar.sync(true, vec![meeting("from-file", 5)]).await;
    calendar.sync(true, Vec::new()).await;
    assert_eq!(calendar.status("from-file").await, "skipped");
}

#[tokio::test]
async fn diagnostics_keep_the_last_sync_error_until_a_sync_succeeds() {
    let pool = temp_pool().await;
    let creds = MemoryCredentialStore::default();
    let workspace_id = workspace_id(&pool).await;
    sqlx::query(
        "INSERT OR REPLACE INTO sync_device_state (id, device_id, device_name, platform, created_at)
         VALUES (1, 'seed', 'Mac', 'macos', '2026-12-29T00:00:00Z')",
    )
    .execute(&pool)
    .await
    .unwrap();
    let connection = calendars::calendar_connection_create(
        &pool,
        &creds,
        CreateCalendarConnectionInput {
            workspace_id: workspace_id.clone(),
            name: "Work".to_owned(),
            provider: "activesync".to_owned(),
            calendar_url: "mail.company.com".to_owned(),
            token: None,
            username: Some("CORP\\jane".to_owned()),
            password: Some("hunter2".to_owned()),
            color: None,
            is_active: None,
        },
    )
    .await
    .unwrap();
    let input = || CalendarConnectionInput {
        workspace_id: workspace_id.clone(),
        connection_id: connection.id.clone(),
    };
    let diagnostics = || calendars::calendar_connection_diagnostics(&pool, &creds, input());
    let sync = |outcome| {
        let client = FakeClient::new(outcome);
        let (pool, creds, input) = (&pool, &creds, input());
        async move { calendars::calendar_connection_sync_with_client(pool, creds, &client, input).await }
    };

    let before = diagnostics().await.unwrap();
    assert!(before.last_error.is_none());
    assert_eq!(before.device_id.map(|id| id.len()), Some(32));
    assert_eq!(before.device_type, Some("TeamBin"));
    assert_eq!(
        before.user_agents,
        ["TeamBin/0.1", "Apple-iPhone15C2/2105.77"]
    );

    let blocked = CalendarSyncError::FirewallBlocked("Attack ID: 20000008".to_owned());
    assert!(sync(Err(blocked)).await.is_err());
    let failed = diagnostics().await.unwrap();
    let shown = serde_json::to_value(&failed).unwrap();
    let message = shown["lastError"]["error"]["message"].as_str().unwrap();
    assert!(message.contains("Attack ID: 20000008"), "{message}");
    assert!(!shown.to_string().contains("hunter2"));

    sync(Ok(CalendarFetch::default())).await.unwrap();
    assert!(diagnostics().await.unwrap().last_error.is_none());

    // The error stays on this computer.
    let synced: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM sync_changelog WHERE table_name = 'calendar_sync_errors'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(synced, 0);
}
