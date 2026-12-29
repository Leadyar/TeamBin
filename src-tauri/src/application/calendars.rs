use chrono::{DateTime, Duration, Utc};
use serde::Serialize;
use sqlx::SqlitePool;
use std::collections::HashSet;
use uuid::Uuid;

use crate::application::operations::quick_create_task;
use crate::application::workspace::ensure_workspace;
use crate::domain::types::{
    CalendarConnection, CalendarConnectionInput, CalendarEvent, CalendarEventListInput,
    CalendarSyncResult, CalendarTestResult, ControlCalendarEventInput,
    CreateCalendarConnectionInput, CreateTaskFromCalendarEventInput, ImportCalendarIcsInput,
    QuickCreateTaskInput, QuickCreatedTask, TestCalendarConnectionInput,
    ToggleCalendarConnectionInput, UpdateCalendarConnectionInput,
};
use crate::domain::{parse_due_at, required};
use crate::error::AppError;
use crate::infrastructure::activesync_calendar::{self, device_type};
use crate::infrastructure::calendars::{
    normalize_calendar_source, parse_auth_credentials, parse_ics_events_within_window, user_agents,
    CalendarClient, HttpCalendarClient, ParsedCalendarEvent,
};
use crate::infrastructure::credentials::CredentialStore;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatedCalendarTaskResult {
    pub event: CalendarEvent,
    pub created_task: QuickCreatedTask,
}

fn validate_provider(raw: &str) -> Result<String, AppError> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "ics" => Ok("ics".to_owned()),
        "google" => Ok("google".to_owned()),
        "outlook" => Ok("outlook".to_owned()),
        "caldav" => Ok("caldav".to_owned()),
        "exchange" => Ok("exchange".to_owned()),
        "imap" => Ok("imap".to_owned()),
        "activesync" => Ok("activesync".to_owned()),
        _ => Err(AppError::InvalidInput(format!(
            "unsupported calendar provider: {raw}"
        ))),
    }
}

fn validate_color(raw: Option<String>) -> String {
    match raw.as_deref().map(str::trim) {
        Some(hex)
            if hex.len() == 7
                && hex.starts_with('#')
                && hex[1..].chars().all(|c| c.is_ascii_hexdigit()) =>
        {
            hex.to_owned()
        }
        _ => "#0d9488".to_owned(),
    }
}

fn validate_control_status(raw: &str) -> Result<String, AppError> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "planned" => Ok("planned".to_owned()),
        "attending" => Ok("attending".to_owned()),
        "prepared" => Ok("prepared".to_owned()),
        "done" => Ok("done".to_owned()),
        "skipped" => Ok("skipped".to_owned()),
        _ => Err(AppError::InvalidInput(format!(
            "unsupported calendar event control status: {raw}"
        ))),
    }
}

pub async fn calendar_connection_list(
    pool: &SqlitePool,
    workspace_id: &str,
) -> Result<Vec<CalendarConnection>, AppError> {
    ensure_workspace(pool, workspace_id).await?;
    Ok(sqlx::query_as::<_, CalendarConnection>(
        "SELECT id, workspace_id, name, provider, calendar_url, color, is_active, last_synced_at, created_at
         FROM calendar_connections
         WHERE workspace_id = ?
         ORDER BY created_at ASC, name ASC",
    )
    .bind(workspace_id)
    .fetch_all(pool)
    .await?)
}

pub async fn calendar_connection_create(
    pool: &SqlitePool,
    creds: &dyn CredentialStore,
    input: CreateCalendarConnectionInput,
) -> Result<CalendarConnection, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let name = required(input.name, "calendar name")?;
    let provider = validate_provider(&input.provider)?;
    let source = normalize_calendar_source(&provider, &input.calendar_url)
        .map_err(|_| AppError::invalid("errors.invalid.calendarUrl"))?;
    let color = validate_color(input.color);
    let id = Uuid::new_v4().to_string();
    let created_at = Utc::now().to_rfc3339();

    let username_clean = input
        .username
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let password_clean = input
        .password
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let token_clean = input
        .token
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let credential_ref = if let (Some(u), Some(p)) = (username_clean, password_clean) {
        let auth_json = serde_json::json!({
            "username": u,
            "password": p,
        })
        .to_string();
        let key = format!("teambin:cal:{id}");
        creds.set_secret(&key, &auth_json)?;
        Some(key)
    } else if let Some(secret) = token_clean {
        let key = format!("teambin:cal:{id}");
        creds.set_secret(&key, secret)?;
        Some(key)
    } else {
        None
    };

    if matches!(provider.as_str(), "exchange" | "activesync" | "imap") && credential_ref.is_none() {
        return Err(AppError::InvalidInput(
            "username and password are required for Exchange and IMAP calendars".to_owned(),
        ));
    }
    if matches!(provider.as_str(), "google" | "outlook") && credential_ref.is_none() {
        return Err(AppError::InvalidInput(
            "access token or credentials are required for Google or Outlook calendars".to_owned(),
        ));
    }

    let is_active_val = if input.is_active.unwrap_or(true) {
        1i64
    } else {
        0i64
    };

    if let Err(err) = sqlx::query(
        "INSERT INTO calendar_connections
         (id, workspace_id, name, provider, calendar_url, credential_ref, color, is_active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&input.workspace_id)
    .bind(&name)
    .bind(&provider)
    .bind(&source)
    .bind(&credential_ref)
    .bind(&color)
    .bind(is_active_val)
    .bind(&created_at)
    .execute(pool)
    .await
    {
        if let Some(key) = credential_ref {
            let _ = creds.delete_secret(&key);
        }
        let err_str = err.to_string();
        if err_str.contains("UNIQUE constraint failed") {
            return Err(AppError::InvalidInput(format!(
                "a calendar connection with the name '{name}' already exists"
            )));
        }
        return Err(err.into());
    }

    Ok(CalendarConnection {
        id,
        workspace_id: input.workspace_id,
        name,
        provider,
        calendar_url: source,
        color,
        is_active: is_active_val,
        last_synced_at: None,
        created_at,
    })
}

pub async fn calendar_connection_update(
    pool: &SqlitePool,
    creds: &dyn CredentialStore,
    input: UpdateCalendarConnectionInput,
) -> Result<CalendarConnection, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let name = required(input.name, "calendar name")?;
    let provider = validate_provider(&input.provider)?;
    let source = normalize_calendar_source(&provider, &input.calendar_url)
        .map_err(|_| AppError::invalid("errors.invalid.calendarUrl"))?;
    let color = validate_color(input.color);

    let existing: Option<(Option<String>,)> = sqlx::query_as(
        "SELECT credential_ref FROM calendar_connections WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.connection_id)
    .bind(&input.workspace_id)
    .fetch_optional(pool)
    .await?;

    let Some((mut cred_ref,)) = existing else {
        return Err(AppError::not_found(
            "calendar connection",
            &input.connection_id,
        ));
    };

    let username_clean = input
        .username
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let password_clean = input
        .password
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let token_clean = input
        .token
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    if let (Some(u), Some(p)) = (username_clean, password_clean) {
        let auth_json = serde_json::json!({
            "username": u,
            "password": p,
        })
        .to_string();
        let key = cred_ref
            .clone()
            .unwrap_or_else(|| format!("teambin:cal:{}", input.connection_id));
        creds.set_secret(&key, &auth_json)?;
        cred_ref = Some(key);
    } else if let Some(secret) = token_clean {
        let key = cred_ref
            .clone()
            .unwrap_or_else(|| format!("teambin:cal:{}", input.connection_id));
        creds.set_secret(&key, secret)?;
        cred_ref = Some(key);
    }

    if matches!(provider.as_str(), "exchange" | "activesync" | "imap") && cred_ref.is_none() {
        return Err(AppError::InvalidInput(
            "username and password are required for Exchange and IMAP calendars".to_owned(),
        ));
    }
    if matches!(provider.as_str(), "google" | "outlook") && cred_ref.is_none() {
        return Err(AppError::InvalidInput(
            "access token or credentials are required for Google or Outlook calendars".to_owned(),
        ));
    }

    let updated_at = Utc::now().to_rfc3339();
    let is_active_val = input.is_active.map(|v| if v { 1i64 } else { 0i64 });

    if let Err(err) = sqlx::query(
        "UPDATE calendar_connections
         SET name = ?, provider = ?, calendar_url = ?, credential_ref = ?, color = ?,
             is_active = COALESCE(?, is_active), updated_at = ?
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(&name)
    .bind(&provider)
    .bind(&source)
    .bind(&cred_ref)
    .bind(&color)
    .bind(is_active_val)
    .bind(&updated_at)
    .bind(&input.connection_id)
    .bind(&input.workspace_id)
    .execute(pool)
    .await
    {
        let err_str = err.to_string();
        if err_str.contains("UNIQUE constraint failed") {
            return Err(AppError::InvalidInput(format!(
                "a calendar connection with the name '{name}' already exists"
            )));
        }
        return Err(err.into());
    }

    let conn = sqlx::query_as::<_, CalendarConnection>(
        "SELECT id, workspace_id, name, provider, calendar_url, color, is_active, last_synced_at, created_at
         FROM calendar_connections
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.connection_id)
    .bind(&input.workspace_id)
    .fetch_one(pool)
    .await?;
    let _ = crate::application::notifications::reconcile_calendar_meeting_notifications(
        pool,
        Some(&input.workspace_id),
    )
    .await;
    Ok(conn)
}

pub async fn calendar_connection_toggle(
    pool: &SqlitePool,
    input: ToggleCalendarConnectionInput,
) -> Result<CalendarConnection, AppError> {
    let updated = Utc::now().to_rfc3339();
    let is_active_val = if input.is_active.unwrap_or(true) {
        1i64
    } else {
        0i64
    };
    let res = sqlx::query(
        "UPDATE calendar_connections
         SET is_active = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(is_active_val)
    .bind(&updated)
    .bind(&input.connection_id)
    .bind(&input.workspace_id)
    .execute(pool)
    .await?;
    if res.rows_affected() == 0 {
        return Err(AppError::not_found(
            "calendar connection",
            &input.connection_id,
        ));
    }
    let conn = sqlx::query_as::<_, CalendarConnection>(
        "SELECT id, workspace_id, name, provider, calendar_url, color, is_active, last_synced_at, created_at
         FROM calendar_connections
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.connection_id)
    .bind(&input.workspace_id)
    .fetch_one(pool)
    .await?;
    let _ = crate::application::notifications::reconcile_calendar_meeting_notifications(
        pool,
        Some(&input.workspace_id),
    )
    .await;
    Ok(conn)
}

pub async fn calendar_connection_delete(
    pool: &SqlitePool,
    creds: &dyn CredentialStore,
    input: CalendarConnectionInput,
) -> Result<(), AppError> {
    let row: Option<(Option<String>,)> = sqlx::query_as(
        "SELECT credential_ref FROM calendar_connections WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.connection_id)
    .bind(&input.workspace_id)
    .fetch_optional(pool)
    .await?;
    let Some((cred_ref,)) = row else {
        return Err(AppError::not_found(
            "calendar connection",
            &input.connection_id,
        ));
    };
    sqlx::query("DELETE FROM calendar_connections WHERE id = ? AND workspace_id = ?")
        .bind(&input.connection_id)
        .bind(&input.workspace_id)
        .execute(pool)
        .await?;
    if let Some(key) = cred_ref {
        let _ = creds.delete_secret(&key);
    }
    let _ = crate::application::notifications::reconcile_calendar_meeting_notifications(
        pool,
        Some(&input.workspace_id),
    )
    .await;
    Ok(())
}

/// Id for a meeting first seen on this device. Derived from the meeting's
/// identity so every device that fetches the same calendar picks the same id
/// and synced copies merge instead of colliding.
fn calendar_event_id(connection_id: &str, external_uid: &str) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::new()
        .chain_update(connection_id.as_bytes())
        .chain_update([0u8])
        .chain_update(external_uid.as_bytes())
        .finalize();
    let mut bytes = [0u8; 16];
    bytes.copy_from_slice(&digest[..16]);
    Uuid::from_bytes(bytes).to_string()
}

/// Where parsed events come from.
enum EventSource {
    /// An `.ics` file the user imported.
    File,
    /// A calendar sync. `complete_until` is the end of the window when the answer holds every
    /// event up to it; upcoming meetings that are missing from it then count as cancelled.
    Calendar {
        complete_until: Option<DateTime<Utc>>,
    },
}

/// Moves a meeting that the calendar cancelled to `skipped`. A meeting the user already closed
/// stays as it is, and so does one the user reopened after the calendar cancelled it.
async fn cancel_event(
    conn: &mut sqlx::SqliteConnection,
    connection_id: &str,
    external_uid: &str,
    now: &str,
) -> Result<i64, AppError> {
    let result = sqlx::query(
        "UPDATE calendar_events
         SET control_status = 'skipped', cancelled_at = ?, updated_at = ?
         WHERE connection_id = ? AND external_uid = ? AND cancelled_at IS NULL
           AND control_status IN ('planned', 'attending', 'prepared')",
    )
    .bind(now)
    .bind(now)
    .bind(connection_id)
    .bind(external_uid)
    .execute(conn)
    .await?;
    Ok(result.rows_affected() as i64)
}

/// Synced meetings that have not ended, start before `window_end`, and are not in `listed`.
/// Past meetings are left alone: many calendars stop listing them after a while.
async fn unlisted_upcoming_events(
    conn: &mut sqlx::SqliteConnection,
    connection_id: &str,
    listed: &HashSet<String>,
    now: DateTime<Utc>,
    window_end: DateTime<Utc>,
) -> Result<Vec<String>, AppError> {
    let stored: Vec<(String, String, String)> = sqlx::query_as(
        "SELECT external_uid, starts_at, ends_at FROM calendar_events
         WHERE connection_id = ? AND cancelled_at IS NULL AND is_imported = 0",
    )
    .bind(connection_id)
    .fetch_all(conn)
    .await?;
    Ok(stored
        .into_iter()
        .filter(|(uid, starts_at, ends_at)| {
            !listed.contains(uid)
                && parse_due_at(ends_at).is_ok_and(|end| end > now)
                && parse_due_at(starts_at).is_ok_and(|start| start < window_end)
        })
        .map(|(uid, _, _)| uid)
        .collect())
}

async fn upsert_parsed_events(
    pool: &SqlitePool,
    workspace_id: &str,
    connection_id: &str,
    parsed: Vec<ParsedCalendarEvent>,
    source: EventSource,
) -> Result<CalendarSyncResult, AppError> {
    let now = Utc::now().to_rfc3339();
    let mut imported_count = 0i64;
    let mut updated_count = 0i64;
    let mut tx = pool.begin().await?;

    // If we have recurring instances with "{master_uid}_<timestamp>", clean up any legacy unexpanded master row
    for ev in &parsed {
        if let Some((master_uid, _)) = ev.external_uid.split_once('_') {
            sqlx::query("DELETE FROM calendar_events WHERE connection_id = ? AND external_uid = ?")
                .bind(connection_id)
                .bind(master_uid)
                .execute(&mut *tx)
                .await?;
        }
    }

    if let EventSource::Calendar {
        complete_until: Some(window_end),
    } = source
    {
        let listed = parsed.iter().map(|ev| ev.external_uid.clone()).collect();
        for uid in unlisted_upcoming_events(&mut tx, connection_id, &listed, Utc::now(), window_end)
            .await?
        {
            updated_count += cancel_event(&mut tx, connection_id, &uid, &now).await?;
        }
    }

    let is_imported = matches!(source, EventSource::File);
    for ev in parsed {
        if ev.cancelled {
            updated_count += cancel_event(&mut tx, connection_id, &ev.external_uid, &now).await?;
            continue;
        }

        let existing: Option<(String,)> = sqlx::query_as(
            "SELECT id FROM calendar_events WHERE connection_id = ? AND external_uid = ?",
        )
        .bind(connection_id)
        .bind(&ev.external_uid)
        .fetch_optional(&mut *tx)
        .await?;

        if existing.is_some() {
            updated_count += 1;
        } else {
            imported_count += 1;
        }

        let id = existing
            .map(|(existing_id,)| existing_id)
            .unwrap_or_else(|| calendar_event_id(connection_id, &ev.external_uid));

        sqlx::query(
            "INSERT INTO calendar_events
             (id, workspace_id, connection_id, external_uid, title, description, location,
              meeting_url, starts_at, ends_at, all_day, organizer, control_status, is_recurring, attendees, is_imported, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'planned', ?, ?, ?, ?, ?)
             ON CONFLICT(connection_id, external_uid) DO UPDATE SET
               title = excluded.title,
               description = excluded.description,
               location = excluded.location,
               meeting_url = excluded.meeting_url,
               starts_at = excluded.starts_at,
               ends_at = excluded.ends_at,
               all_day = excluded.all_day,
               organizer = excluded.organizer,
               is_recurring = excluded.is_recurring,
               attendees = excluded.attendees,
               control_status = CASE
                 WHEN calendar_events.cancelled_at IS NOT NULL
                  AND calendar_events.control_status = 'skipped' THEN 'planned'
                 ELSE calendar_events.control_status END,
               cancelled_at = NULL,
               is_imported = MIN(calendar_events.is_imported, excluded.is_imported),
               updated_at = excluded.updated_at
             WHERE calendar_events.cancelled_at IS NOT NULL
                OR calendar_events.is_imported > excluded.is_imported
                OR calendar_events.title IS NOT excluded.title
                OR calendar_events.description IS NOT excluded.description
                OR calendar_events.location IS NOT excluded.location
                OR calendar_events.meeting_url IS NOT excluded.meeting_url
                OR calendar_events.starts_at IS NOT excluded.starts_at
                OR calendar_events.ends_at IS NOT excluded.ends_at
                OR calendar_events.all_day IS NOT excluded.all_day
                OR calendar_events.organizer IS NOT excluded.organizer
                OR calendar_events.is_recurring IS NOT excluded.is_recurring
                OR calendar_events.attendees IS NOT excluded.attendees",
        )
        .bind(&id)
        .bind(workspace_id)
        .bind(connection_id)
        .bind(&ev.external_uid)
        .bind(&ev.title)
        .bind(&ev.description)
        .bind(&ev.location)
        .bind(&ev.meeting_url)
        .bind(&ev.starts_at)
        .bind(&ev.ends_at)
        .bind(if ev.all_day { 1i64 } else { 0i64 })
        .bind(&ev.organizer)
        .bind(if ev.is_recurring { 1i64 } else { 0i64 })
        .bind(&ev.attendees)
        .bind(is_imported)
        .bind(&now)
        .bind(&now)
        .execute(&mut *tx)
        .await?;
    }

    sqlx::query(
        "UPDATE calendar_connections
         SET last_synced_at = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(&now)
    .bind(&now)
    .bind(connection_id)
    .bind(workspace_id)
    .execute(&mut *tx)
    .await?;

    let connection = sqlx::query_as::<_, CalendarConnection>(
        "SELECT id, workspace_id, name, provider, calendar_url, color, is_active, last_synced_at, created_at
         FROM calendar_connections
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(connection_id)
    .bind(workspace_id)
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;
    let _ = crate::application::notifications::reconcile_calendar_meeting_notifications(
        pool,
        Some(workspace_id),
    )
    .await;
    Ok(CalendarSyncResult {
        connection,
        imported_count,
        updated_count,
    })
}

/// Syncs a connection and remembers why it failed, until a sync succeeds.
pub async fn calendar_connection_sync_with_client(
    pool: &SqlitePool,
    creds: &dyn CredentialStore,
    client: &dyn CalendarClient,
    input: CalendarConnectionInput,
) -> Result<CalendarSyncResult, AppError> {
    let connection_id = input.connection_id.clone();
    let workspace_id = input.workspace_id.clone();
    let result = sync_connection(pool, creds, client, input).await;
    let recorded = match &result {
        Ok(_) => {
            sqlx::query("DELETE FROM calendar_sync_errors WHERE connection_id = ?")
                .bind(&connection_id)
                .execute(pool)
                .await
        }
        // A connection that is gone or turned off was not synced at all.
        Err(error) => {
            sqlx::query(
                "INSERT INTO calendar_sync_errors (connection_id, error_json, failed_at)
                 SELECT id, ?, ? FROM calendar_connections
                 WHERE id = ? AND workspace_id = ? AND is_active = 1
                 ON CONFLICT(connection_id) DO UPDATE
                 SET error_json = excluded.error_json, failed_at = excluded.failed_at",
            )
            .bind(serde_json::to_string(error).unwrap_or_default())
            .bind(Utc::now().to_rfc3339())
            .bind(&connection_id)
            .bind(&workspace_id)
            .execute(pool)
            .await
        }
    };
    // The outcome of the sync matters more than its record.
    if let Err(error) = recorded {
        eprintln!("calendar sync outcome was not recorded: {error}");
    }
    result
}

async fn sync_connection(
    pool: &SqlitePool,
    creds: &dyn CredentialStore,
    client: &dyn CalendarClient,
    input: CalendarConnectionInput,
) -> Result<CalendarSyncResult, AppError> {
    let row: Option<(String, String, Option<String>, i64)> = sqlx::query_as(
        "SELECT provider, calendar_url, credential_ref, is_active
         FROM calendar_connections
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.connection_id)
    .bind(&input.workspace_id)
    .fetch_optional(pool)
    .await?;

    let Some((provider, calendar_url, cred_ref, is_active)) = row else {
        return Err(AppError::not_found(
            "calendar connection",
            &input.connection_id,
        ));
    };

    if is_active == 0 {
        return Err(AppError::InvalidInput(
            "cannot sync inactive calendar connection".to_owned(),
        ));
    }

    let token = match cred_ref.as_deref() {
        Some(key) => match creds.get_secret(key) {
            Ok(secret) => Some(secret),
            Err(_) => {
                return Err(AppError::InvalidInput(
                    "Calendar credentials not found. Please edit the calendar connection and enter your password.".to_owned(),
                ));
            }
        },
        None => None,
    };

    let now = Utc::now();
    let window_end = now + Duration::days(90);
    let time_min = (now - Duration::days(45)).to_rfc3339();
    let time_max = window_end.to_rfc3339();

    let fetch = client
        .fetch_events(
            &provider,
            &calendar_url,
            token.as_deref(),
            &time_min,
            &time_max,
        )
        .await
        .map_err(|err| AppError::InvalidInput(err.to_string()))?;

    upsert_parsed_events(
        pool,
        &input.workspace_id,
        &input.connection_id,
        fetch.events,
        EventSource::Calendar {
            complete_until: fetch.complete.then_some(window_end),
        },
    )
    .await
}

pub async fn calendar_connection_sync(
    pool: &SqlitePool,
    http: &reqwest::Client,
    creds: &dyn CredentialStore,
    input: CalendarConnectionInput,
) -> Result<CalendarSyncResult, AppError> {
    let client = HttpCalendarClient::new(http.clone())
        .with_device_seed(local_device_seed(pool).await)
        .with_device_type(stored_device_type(pool, Some(&input.connection_id)).await);
    calendar_connection_sync_with_client(pool, creds, &client, input).await
}

/// Fetches the feed once with the values typed in the form, without saving anything.
pub async fn calendar_connection_test_with_client(
    pool: &SqlitePool,
    creds: &dyn CredentialStore,
    client: &dyn CalendarClient,
    input: TestCalendarConnectionInput,
) -> Result<CalendarTestResult, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let provider = validate_provider(&input.provider)?;
    let source = normalize_calendar_source(&provider, &input.calendar_url)
        .map_err(|_| AppError::invalid("errors.invalid.calendarUrl"))?;
    let clean = |value: &Option<String>| {
        value
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
    };
    let secret = match (
        clean(&input.username),
        clean(&input.password),
        clean(&input.token),
    ) {
        (Some(u), Some(p), _) => {
            Some(serde_json::json!({ "username": u, "password": p }).to_string())
        }
        (_, _, Some(token)) => Some(token),
        _ => match &input.connection_id {
            Some(id) => {
                let stored: Option<(Option<String>,)> = sqlx::query_as(
                    "SELECT credential_ref FROM calendar_connections WHERE id = ? AND workspace_id = ?",
                )
                .bind(id)
                .bind(&input.workspace_id)
                .fetch_optional(pool)
                .await?;
                stored
                    .and_then(|(key,)| key)
                    .and_then(|key| creds.get_secret(&key).ok())
            }
            None => None,
        },
    };
    let now = Utc::now();
    let fetch = client
        .fetch_events(
            &provider,
            &source,
            secret.as_deref(),
            &(now - Duration::days(45)).to_rfc3339(),
            &(now + Duration::days(90)).to_rfc3339(),
        )
        .await
        .map_err(|err| AppError::InvalidInput(err.to_string()))?;
    Ok(CalendarTestResult {
        event_count: fetch.events.iter().filter(|ev| !ev.cancelled).count(),
        endpoint: source,
    })
}

pub async fn calendar_connection_test(
    pool: &SqlitePool,
    http: &reqwest::Client,
    creds: &dyn CredentialStore,
    input: TestCalendarConnectionInput,
) -> Result<CalendarTestResult, AppError> {
    let client = HttpCalendarClient::new(http.clone())
        .with_device_seed(local_device_seed(pool).await)
        .with_device_type(stored_device_type(pool, input.connection_id.as_deref()).await);
    calendar_connection_test_with_client(pool, creds, &client, input).await
}

/// The device type the mail server already knows this connection by.
async fn stored_device_type(pool: &SqlitePool, connection_id: Option<&str>) -> &'static str {
    let credential_ref: Option<String> =
        sqlx::query_scalar("SELECT credential_ref FROM calendar_connections WHERE id = ?")
            .bind(connection_id)
            .fetch_optional(pool)
            .await
            .ok()
            .flatten()
            .flatten();
    device_type(credential_ref.as_deref())
}

/// This installation's sync device id, so Exchange ActiveSync sees the same device every time.
pub(crate) async fn local_device_seed(pool: &SqlitePool) -> Option<String> {
    sqlx::query_scalar::<_, String>("SELECT device_id FROM sync_device_state WHERE id = 1")
        .fetch_optional(pool)
        .await
        .ok()
        .flatten()
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarSyncFailure {
    /// A serialized [`AppError`].
    pub error: serde_json::Value,
    pub failed_at: String,
}

/// What the mail server sees of this app, and why the last sync failed.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarDiagnostics {
    /// Exchange ActiveSync only.
    pub device_id: Option<String>,
    pub device_type: Option<&'static str>,
    /// In the order they are tried.
    pub user_agents: Vec<&'static str>,
    pub last_error: Option<CalendarSyncFailure>,
}

pub async fn calendar_connection_diagnostics(
    pool: &SqlitePool,
    creds: &dyn CredentialStore,
    input: CalendarConnectionInput,
) -> Result<CalendarDiagnostics, AppError> {
    let (provider, calendar_url): (String, String) = sqlx::query_as(
        "SELECT provider, calendar_url FROM calendar_connections WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.connection_id)
    .bind(&input.workspace_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("calendar connection", &input.connection_id))?;
    let last_error = sqlx::query_as::<_, (String, String)>(
        "SELECT error_json, failed_at FROM calendar_sync_errors WHERE connection_id = ?",
    )
    .bind(&input.connection_id)
    .fetch_optional(pool)
    .await?
    .map(|(error, failed_at)| CalendarSyncFailure {
        error: serde_json::from_str(&error).unwrap_or_default(),
        failed_at,
    });
    let (mut device_id, mut device_type) = (None, None);
    if provider == "activesync" {
        device_type = Some(stored_device_type(pool, Some(&input.connection_id)).await);
        if let (Some(seed), Some(username)) = (
            local_device_seed(pool).await,
            calendar_connection_username(pool, creds, input).await?,
        ) {
            device_id = Some(activesync_calendar::device_id(
                &seed,
                &calendar_url,
                &username,
            ));
        }
    }
    Ok(CalendarDiagnostics {
        device_id,
        device_type,
        user_agents: user_agents(&provider, &calendar_url),
        last_error,
    })
}

/// The sign-in name of a saved connection, so the edit form can show it. The password is never returned.
pub async fn calendar_connection_username(
    pool: &SqlitePool,
    creds: &dyn CredentialStore,
    input: CalendarConnectionInput,
) -> Result<Option<String>, AppError> {
    let stored: Option<(Option<String>,)> = sqlx::query_as(
        "SELECT credential_ref FROM calendar_connections WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.connection_id)
    .bind(&input.workspace_id)
    .fetch_optional(pool)
    .await?;
    let Some((Some(key),)) = stored else {
        return Ok(None);
    };
    Ok(creds
        .get_secret(&key)
        .ok()
        .and_then(|secret| parse_auth_credentials(Some(&secret)).ok())
        .map(|(username, _)| username))
}

pub async fn calendar_import_ics(
    pool: &SqlitePool,
    input: ImportCalendarIcsInput,
) -> Result<CalendarSyncResult, AppError> {
    let exists: Option<(String, i64)> = sqlx::query_as(
        "SELECT id, is_active FROM calendar_connections WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.connection_id)
    .bind(&input.workspace_id)
    .fetch_optional(pool)
    .await?;
    let Some((_, is_active)) = exists else {
        return Err(AppError::not_found(
            "calendar connection",
            &input.connection_id,
        ));
    };
    if is_active == 0 {
        return Err(AppError::InvalidInput(
            "cannot import into inactive calendar connection".to_owned(),
        ));
    }
    let now = Utc::now();
    let win_start = now - Duration::days(60);
    let win_end = now + Duration::days(180);
    let parsed = parse_ics_events_within_window(&input.ics_content, Some(win_start), Some(win_end));
    if parsed.is_empty() {
        return Err(AppError::InvalidInput(
            "no valid VEVENT entries found in ICS data".to_owned(),
        ));
    }
    upsert_parsed_events(
        pool,
        &input.workspace_id,
        &input.connection_id,
        parsed,
        EventSource::File,
    )
    .await
}

pub async fn calendar_event_list(
    pool: &SqlitePool,
    input: CalendarEventListInput,
) -> Result<Vec<CalendarEvent>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let start_utc = input
        .start_utc
        .as_deref()
        .map(parse_due_at)
        .transpose()?
        .map(|dt| dt.to_rfc3339());
    let end_utc = input
        .end_utc
        .as_deref()
        .map(parse_due_at)
        .transpose()?
        .map(|dt| dt.to_rfc3339());

    Ok(sqlx::query_as::<_, CalendarEvent>(
        "SELECT e.id, e.workspace_id, e.connection_id, e.external_uid, e.title, e.description,
                e.location, e.meeting_url, e.starts_at, e.ends_at, e.all_day, e.organizer,
                e.control_status, e.linked_task_id, e.notes, e.created_at, e.is_recurring, e.attendees
         FROM calendar_events e
         INNER JOIN calendar_connections c ON c.id = e.connection_id
         WHERE e.workspace_id = ?
           AND c.is_active = 1
           AND (? IS NULL OR e.starts_at >= ?)
           AND (? IS NULL OR e.starts_at < ?)
         ORDER BY e.starts_at ASC, e.title ASC
         LIMIT 1000",
    )
    .bind(&input.workspace_id)
    .bind(&start_utc)
    .bind(&start_utc)
    .bind(&end_utc)
    .bind(&end_utc)
    .fetch_all(pool)
    .await?)
}

pub async fn calendar_event_control(
    pool: &SqlitePool,
    input: ControlCalendarEventInput,
) -> Result<CalendarEvent, AppError> {
    let status = validate_control_status(&input.control_status)?;
    let notes = input
        .notes
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty());
    let updated_at = Utc::now().to_rfc3339();
    let res = sqlx::query(
        "UPDATE calendar_events
         SET control_status = ?, notes = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(&status)
    .bind(&notes)
    .bind(&updated_at)
    .bind(&input.event_id)
    .bind(&input.workspace_id)
    .execute(pool)
    .await?;
    if res.rows_affected() == 0 {
        return Err(AppError::not_found("calendar event", &input.event_id));
    }
    let updated = sqlx::query_as::<_, CalendarEvent>(
        "SELECT id, workspace_id, connection_id, external_uid, title, description,
                location, meeting_url, starts_at, ends_at, all_day, organizer,
                control_status, linked_task_id, notes, created_at, is_recurring, attendees
         FROM calendar_events
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.event_id)
    .bind(&input.workspace_id)
    .fetch_one(pool)
    .await?;
    let _ = crate::application::notifications::reconcile_calendar_meeting_notifications(
        pool,
        Some(&input.workspace_id),
    )
    .await;
    Ok(updated)
}

pub async fn calendar_event_create_task(
    pool: &SqlitePool,
    input: CreateTaskFromCalendarEventInput,
) -> Result<CreatedCalendarTaskResult, AppError> {
    let event = sqlx::query_as::<_, CalendarEvent>(
        "SELECT id, workspace_id, connection_id, external_uid, title, description,
                location, meeting_url, starts_at, ends_at, all_day, organizer,
                control_status, linked_task_id, notes, created_at, is_recurring, attendees
         FROM calendar_events
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.event_id)
    .bind(&input.workspace_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("calendar event", &input.event_id))?;

    let description_parts: Vec<String> = [
        event.meeting_url.clone(),
        event.location.clone(),
        event.notes.clone().or_else(|| event.description.clone()),
    ]
    .into_iter()
    .flatten()
    .collect();

    let created_task = quick_create_task(
        pool,
        QuickCreateTaskInput {
            workspace_id: input.workspace_id.clone(),
            name: event.title.clone(),
            description: if description_parts.is_empty() {
                None
            } else {
                Some(description_parts.join("\n"))
            },
            checklist_template_id: None,
            assignee_id: input.assignee_id,
            assignee_ids: None,
            labels: None,
            start_at: None,
            qa_at: None,
            ready_at: None,
            due_at: event.ends_at.clone(),
            deadline_at: None,
            execution_status: None,
            importance: input.importance.or_else(|| Some("medium".to_owned())),
            outcome_visibility: Some("observable".to_owned()),
            created_at: None,
            completed_at: None,
        },
    )
    .await?;

    let updated_at = Utc::now().to_rfc3339();
    sqlx::query(
        "UPDATE calendar_events SET linked_task_id = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
    )
    .bind(&created_task.task.id)
    .bind(&updated_at)
    .bind(&event.id)
    .bind(&input.workspace_id)
    .execute(pool)
    .await?;

    let updated_event = CalendarEvent {
        linked_task_id: Some(created_task.task.id.clone()),
        ..event
    };

    Ok(CreatedCalendarTaskResult {
        event: updated_event,
        created_task,
    })
}
