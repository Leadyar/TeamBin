use super::support::temp_pool;
use crate::application::{calendars, workspace};
use crate::domain::types::*;
use crate::infrastructure::calendars::{CalendarClient, CalendarSyncError, ParsedCalendarEvent};
use crate::infrastructure::credentials::{CredentialStore, MemoryCredentialStore};
use crate::infrastructure::jira::BoxFuture;
use std::sync::Mutex;

/// Returns a fixed outcome and records the secret and URL it was called with.
struct FakeClient {
    outcome: Mutex<Option<Result<Vec<ParsedCalendarEvent>, CalendarSyncError>>>,
    seen: Mutex<Vec<(String, Option<String>)>>,
}

impl FakeClient {
    fn new(outcome: Result<Vec<ParsedCalendarEvent>, CalendarSyncError>) -> Self {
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
    ) -> BoxFuture<'a, Result<Vec<ParsedCalendarEvent>, CalendarSyncError>> {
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
    let client = FakeClient::new(Ok(Vec::new()));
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
