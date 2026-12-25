use std::collections::{BTreeMap, HashMap, HashSet};

use chrono::{DateTime, Duration, Utc};
use sqlx::SqlitePool;
use tauri::{Emitter, Manager};
use uuid::Uuid;

use crate::application::workspace::ensure_workspace;
use crate::domain::notifications::{
    validate_alert_at, validate_android_importance, validate_group_key,
    validate_notification_status, validate_os_notification_mode, validate_platform,
    AppNotification, CreateCustomNotificationInput, NotificationBulkFilterInput,
    NotificationCounts, NotificationGroupPreference, NotificationIdInput, NotificationListInput,
    NotificationMarkReadInput, NotificationRescheduleInput, UpdateNotificationGroupPreferenceInput,
    GROUP_CALENDAR_MEETING, GROUP_JIRA_STATUS, STATUS_CANCELLED, STATUS_NOTIFIED, STATUS_SCHEDULED,
};
use crate::domain::parse_due_at;
use crate::error::AppError;
use crate::infrastructure::i18n::{self, translate, DEFAULT_LOCALE};
use crate::infrastructure::notifications as infra;

// Notification text is stored in the canonical locale (English) so devices with
// different UI languages never rewrite each other's rows during sync. It is
// localized at presentation: by the frontend for in-app lists and by
// `localize_notification` for OS notifications and alarms.
fn canonical(key: &str, params: &[(&str, String)]) -> String {
    translate(DEFAULT_LOCALE, key, params)
}

fn execution_status_label(locale: &str, status: &str) -> String {
    let key = format!("badges.execution.{status}");
    let label = translate(locale, &key, &[]);
    if label == key {
        translate(locale, "notifications.messages.statusUpdated", &[])
    } else {
        label
    }
}

fn payload_str<'a>(payload: &'a serde_json::Value, key: &str) -> Option<&'a str> {
    payload
        .get(key)
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

/// Returns a copy of `notif` with title and body rendered in `locale` from the
/// structured payload. Custom notifications and payloads from older versions
/// keep their stored text.
pub fn localize_notification(notif: &AppNotification, locale: &str) -> AppNotification {
    let mut out = notif.clone();
    let Ok(payload) = serde_json::from_str::<serde_json::Value>(&notif.payload_json) else {
        return out;
    };
    let t = |key: &str, params: &[(&str, String)]| translate(locale, key, params);
    match notif.group_key.as_str() {
        GROUP_CALENDAR_MEETING => {
            if let Some(lead) = payload
                .get("leadMinutes")
                .and_then(serde_json::Value::as_i64)
            {
                let mut parts = vec![if lead > 0 {
                    t(
                        "notifications.messages.meetingStartsIn",
                        &[("minutes", lead.to_string())],
                    )
                } else {
                    t("notifications.messages.meetingStartingNow", &[])
                }];
                for key in ["location", "organizer"] {
                    if let Some(value) = payload_str(&payload, key) {
                        parts.push(value.to_owned());
                    }
                }
                out.body = parts.join(&t("notifications.messages.bodySeparator", &[]));
            }
        }
        GROUP_JIRA_STATUS if is_batch_payload(&payload) => {
            let changes = batch_changes(&payload);
            if !changes.is_empty() {
                out.title = t(
                    "notifications.messages.jiraBatchTitle",
                    &[("count", changes.len().to_string())],
                );
                out.body = jira_batch_body(locale, changes);
            }
        }
        GROUP_JIRA_STATUS => {
            if payload
                .get("issueDeleted")
                .and_then(serde_json::Value::as_bool)
                == Some(true)
            {
                if let (Some(issue_key), Some(task_title)) = (
                    payload_str(&payload, "issueKey"),
                    payload_str(&payload, "taskTitle"),
                ) {
                    out.title = t(
                        "notifications.messages.jiraDeletedTitle",
                        &[
                            ("issueKey", issue_key.to_owned()),
                            ("taskTitle", task_title.to_owned()),
                        ],
                    );
                }
                out.body = t("notifications.messages.jiraDeletedBody", &[]);
            } else if let (Some(from), Some(to), Some(jira_status)) = (
                payload_str(&payload, "fromExecutionStatus"),
                payload_str(&payload, "toExecutionStatus"),
                payload_str(&payload, "jiraStatus"),
            ) {
                out.body = t(
                    "notifications.messages.jiraStatusChanged",
                    &[
                        ("from", execution_status_label(locale, from)),
                        ("to", execution_status_label(locale, to)),
                        ("jiraStatus", jira_status.to_owned()),
                    ],
                );
            }
        }
        _ => {}
    }
    out
}

pub async fn notification_list(
    pool: &SqlitePool,
    input: NotificationListInput,
) -> Result<Vec<AppNotification>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;

    let status_filter = input
        .status
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(validate_notification_status)
        .transpose()?;

    let group_filter = input
        .group_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(validate_group_key)
        .transpose()?;

    let unread_only = input.unread_only.unwrap_or(false);
    let limit = input.limit.unwrap_or(200).clamp(1, 500);
    let offset = input.offset.unwrap_or(0).max(0);

    let order_clause = if status_filter == Some(STATUS_SCHEDULED) {
        "ORDER BY alert_at ASC, created_at ASC"
    } else {
        "ORDER BY alert_at DESC, created_at DESC"
    };

    let sql = format!(
        "SELECT id, workspace_id, group_key, source_type, source_id, title, body, payload_json,
                alert_at, status, is_read, read_at, notified_at, cancelled_at, created_at, updated_at
         FROM notifications
         WHERE workspace_id = ?
           AND (? IS NULL OR status = ?)
           AND (? IS NULL OR group_key = ?)
           AND (? = 0 OR is_read = 0)
         {order_clause}
         LIMIT ? OFFSET ?"
    );

    Ok(
        sqlx::query_as::<_, AppNotification>(sqlx::AssertSqlSafe(sql))
            .bind(&input.workspace_id)
            .bind(status_filter)
            .bind(status_filter)
            .bind(group_filter)
            .bind(group_filter)
            .bind(if unread_only { 1_i64 } else { 0_i64 })
            .bind(limit)
            .bind(offset)
            .fetch_all(pool)
            .await?,
    )
}

pub async fn notification_counts(
    pool: &SqlitePool,
    workspace_id: &str,
) -> Result<NotificationCounts, AppError> {
    ensure_workspace(pool, workspace_id).await?;
    let row: (i64, i64, i64, i64, i64) = sqlx::query_as(
        "SELECT
            COUNT(*),
            COALESCE(SUM(CASE WHEN is_read = 0 AND status = 'notified' THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN status = 'scheduled' THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN status = 'notified' THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END), 0)
         FROM notifications
         WHERE workspace_id = ?",
    )
    .bind(workspace_id)
    .fetch_one(pool)
    .await?;

    Ok(NotificationCounts {
        total: row.0,
        unread: row.1,
        scheduled: row.2,
        notified: row.3,
        cancelled: row.4,
    })
}

async fn fetch_notification(
    pool: &SqlitePool,
    workspace_id: &str,
    notification_id: &str,
) -> Result<AppNotification, AppError> {
    sqlx::query_as::<_, AppNotification>(
        "SELECT id, workspace_id, group_key, source_type, source_id, title, body, payload_json,
                alert_at, status, is_read, read_at, notified_at, cancelled_at, created_at, updated_at
         FROM notifications
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(notification_id)
    .bind(workspace_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("notification", notification_id))
}

pub async fn notification_mark_read(
    pool: &SqlitePool,
    input: NotificationMarkReadInput,
) -> Result<AppNotification, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let now = Utc::now().to_rfc3339();
    let read_at = if input.is_read {
        Some(now.clone())
    } else {
        None
    };

    let res = sqlx::query(
        "UPDATE notifications
         SET is_read = ?, read_at = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(if input.is_read { 1_i64 } else { 0_i64 })
    .bind(&read_at)
    .bind(&now)
    .bind(&input.notification_id)
    .bind(&input.workspace_id)
    .execute(pool)
    .await?;

    if res.rows_affected() == 0 {
        return Err(AppError::not_found("notification", &input.notification_id));
    }

    if input.is_read {
        infra::cancel_platform_notification(&input.notification_id);
    }

    fetch_notification(pool, &input.workspace_id, &input.notification_id).await
}

pub async fn notification_mark_all_read(
    pool: &SqlitePool,
    input: NotificationBulkFilterInput,
) -> Result<u64, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let group_filter = input
        .group_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(validate_group_key)
        .transpose()?;

    let ids: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM notifications
         WHERE workspace_id = ? AND is_read = 0 AND (? IS NULL OR group_key = ?)",
    )
    .bind(&input.workspace_id)
    .bind(group_filter)
    .bind(group_filter)
    .fetch_all(pool)
    .await?;

    let now = Utc::now().to_rfc3339();
    let res = sqlx::query(
        "UPDATE notifications
         SET is_read = 1, read_at = COALESCE(read_at, ?), updated_at = ?
         WHERE workspace_id = ? AND is_read = 0 AND (? IS NULL OR group_key = ?)",
    )
    .bind(&now)
    .bind(&now)
    .bind(&input.workspace_id)
    .bind(group_filter)
    .bind(group_filter)
    .execute(pool)
    .await?;

    for id in ids {
        infra::cancel_platform_notification(&id);
    }

    Ok(res.rows_affected())
}

pub async fn notification_cancel(
    pool: &SqlitePool,
    input: NotificationIdInput,
) -> Result<AppNotification, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let existing = fetch_notification(pool, &input.workspace_id, &input.notification_id).await?;

    if existing.status == STATUS_CANCELLED {
        infra::cancel_platform_notification(&existing.id);
        return Ok(existing);
    }
    if existing.status == STATUS_NOTIFIED {
        return Err(AppError::InvalidTransition(
            "cannot cancel a notification after it has already notified".to_owned(),
        ));
    }

    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "UPDATE notifications
         SET status = 'cancelled', cancelled_at = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(&now)
    .bind(&now)
    .bind(&input.notification_id)
    .bind(&input.workspace_id)
    .execute(pool)
    .await?;

    infra::cancel_platform_notification(&input.notification_id);
    fetch_notification(pool, &input.workspace_id, &input.notification_id).await
}

pub async fn notification_cancel_all_scheduled(
    pool: &SqlitePool,
    input: NotificationBulkFilterInput,
) -> Result<u64, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let group_filter = input
        .group_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(validate_group_key)
        .transpose()?;

    let ids: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM notifications
         WHERE workspace_id = ? AND status = 'scheduled' AND (? IS NULL OR group_key = ?)",
    )
    .bind(&input.workspace_id)
    .bind(group_filter)
    .bind(group_filter)
    .fetch_all(pool)
    .await?;

    let now = Utc::now().to_rfc3339();
    let res = sqlx::query(
        "UPDATE notifications
         SET status = 'cancelled', cancelled_at = ?, updated_at = ?
         WHERE workspace_id = ? AND status = 'scheduled' AND (? IS NULL OR group_key = ?)",
    )
    .bind(&now)
    .bind(&now)
    .bind(&input.workspace_id)
    .bind(group_filter)
    .bind(group_filter)
    .execute(pool)
    .await?;

    for id in ids {
        infra::cancel_platform_notification(&id);
    }

    Ok(res.rows_affected())
}

pub async fn notification_reschedule(
    pool: &SqlitePool,
    input: NotificationRescheduleInput,
) -> Result<AppNotification, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let _ = fetch_notification(pool, &input.workspace_id, &input.notification_id).await?;
    let alert_at = validate_alert_at(&input.alert_at)?;
    let now = Utc::now().to_rfc3339();

    sqlx::query(
        "UPDATE notifications
         SET alert_at = ?, status = 'scheduled', cancelled_at = NULL, notified_at = NULL, updated_at = ?
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(&alert_at)
    .bind(&now)
    .bind(&input.notification_id)
    .bind(&input.workspace_id)
    .execute(pool)
    .await?;

    sqlx::query("DELETE FROM notification_device_deliveries WHERE notification_id = ?")
        .bind(&input.notification_id)
        .execute(pool)
        .await?;

    infra::cancel_platform_notification(&input.notification_id);
    fetch_notification(pool, &input.workspace_id, &input.notification_id).await
}

pub async fn notification_delete(
    pool: &SqlitePool,
    input: NotificationIdInput,
) -> Result<(), AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let res = sqlx::query("DELETE FROM notifications WHERE id = ? AND workspace_id = ?")
        .bind(&input.notification_id)
        .bind(&input.workspace_id)
        .execute(pool)
        .await?;
    if res.rows_affected() == 0 {
        return Err(AppError::not_found("notification", &input.notification_id));
    }
    infra::cancel_platform_notification(&input.notification_id);
    Ok(())
}

pub async fn notification_clear_history(
    pool: &SqlitePool,
    workspace_id: &str,
) -> Result<u64, AppError> {
    ensure_workspace(pool, workspace_id).await?;
    let ids: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM notifications WHERE workspace_id = ? AND status IN ('notified', 'cancelled')",
    )
    .bind(workspace_id)
    .fetch_all(pool)
    .await?;

    let res = sqlx::query(
        "DELETE FROM notifications WHERE workspace_id = ? AND status IN ('notified', 'cancelled')",
    )
    .bind(workspace_id)
    .execute(pool)
    .await?;

    for id in ids {
        infra::cancel_platform_notification(&id);
    }

    Ok(res.rows_affected())
}

pub async fn notification_create_custom(
    pool: &SqlitePool,
    input: CreateCustomNotificationInput,
) -> Result<AppNotification, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let title = input.title.trim().to_owned();
    if title.is_empty() {
        return Err(AppError::invalid("errors.invalid.titleRequired"));
    }
    let group_key = input
        .group_key
        .as_deref()
        .map(validate_group_key)
        .transpose()?
        .unwrap_or(GROUP_CALENDAR_MEETING);
    let alert_at = validate_alert_at(&input.alert_at)?;
    let body = input.body.unwrap_or_default().trim().to_owned();
    let now = Utc::now().to_rfc3339();
    let id = Uuid::new_v4().to_string();

    sqlx::query(
        "INSERT INTO notifications (
            id, workspace_id, group_key, source_type, source_id, title, body, payload_json,
            alert_at, status, is_read, read_at, notified_at, cancelled_at, created_at, updated_at
         ) VALUES (?, ?, ?, 'custom', ?, ?, ?, '{}', ?, 'scheduled', 0, NULL, NULL, NULL, ?, ?)",
    )
    .bind(&id)
    .bind(&input.workspace_id)
    .bind(group_key)
    .bind(&id)
    .bind(&title)
    .bind(&body)
    .bind(&alert_at)
    .bind(&now)
    .bind(&now)
    .execute(pool)
    .await?;

    fetch_notification(pool, &input.workspace_id, &id).await
}

pub async fn notification_group_preferences_list(
    pool: &SqlitePool,
) -> Result<Vec<NotificationGroupPreference>, AppError> {
    Ok(sqlx::query_as::<_, NotificationGroupPreference>(
        "SELECT id, platform, group_key, enabled, lead_minutes, delay_seconds,
                os_notification_mode, android_importance, updated_at
         FROM notification_group_preferences
         ORDER BY platform ASC, group_key ASC",
    )
    .fetch_all(pool)
    .await?)
}

pub async fn notification_group_preference_update(
    pool: &SqlitePool,
    input: UpdateNotificationGroupPreferenceInput,
) -> Result<NotificationGroupPreference, AppError> {
    let platform = validate_platform(&input.platform)?;
    let group_key = validate_group_key(&input.group_key)?;
    let id = format!("{platform}:{group_key}");

    let existing = sqlx::query_as::<_, NotificationGroupPreference>(
        "SELECT id, platform, group_key, enabled, lead_minutes, delay_seconds,
                os_notification_mode, android_importance, updated_at
         FROM notification_group_preferences WHERE id = ?",
    )
    .bind(&id)
    .fetch_optional(pool)
    .await?;

    let lead_minutes = input
        .lead_minutes
        .unwrap_or_else(|| existing.as_ref().map(|p| p.lead_minutes).unwrap_or(10))
        .clamp(0, 1440);
    let delay_seconds = input
        .delay_seconds
        .unwrap_or_else(|| existing.as_ref().map(|p| p.delay_seconds).unwrap_or(0))
        .clamp(0, 3600);
    let os_notification_mode = match input.os_notification_mode.as_deref() {
        Some(mode) => validate_os_notification_mode(mode)?.to_owned(),
        None => existing
            .as_ref()
            .map(|p| p.os_notification_mode.clone())
            .unwrap_or_else(|| "always".to_owned()),
    };
    let android_importance = match input.android_importance.as_deref() {
        Some(imp) => validate_android_importance(imp)?.to_owned(),
        None => existing
            .as_ref()
            .map(|p| p.android_importance.clone())
            .unwrap_or_else(|| "high".to_owned()),
    };

    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO notification_group_preferences (
            id, platform, group_key, enabled, lead_minutes, delay_seconds,
            os_notification_mode, android_importance, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
            enabled = excluded.enabled,
            lead_minutes = excluded.lead_minutes,
            delay_seconds = excluded.delay_seconds,
            os_notification_mode = excluded.os_notification_mode,
            android_importance = excluded.android_importance,
            updated_at = excluded.updated_at",
    )
    .bind(&id)
    .bind(platform)
    .bind(group_key)
    .bind(if input.enabled { 1_i64 } else { 0_i64 })
    .bind(lead_minutes)
    .bind(delay_seconds)
    .bind(&os_notification_mode)
    .bind(&android_importance)
    .bind(&now)
    .execute(pool)
    .await?;

    if group_key == GROUP_CALENDAR_MEETING && platform == infra::current_notification_platform() {
        let _ = reconcile_calendar_meeting_notifications(pool, None).await;
    }

    sqlx::query_as::<_, NotificationGroupPreference>(
        "SELECT id, platform, group_key, enabled, lead_minutes, delay_seconds,
                os_notification_mode, android_importance, updated_at
         FROM notification_group_preferences WHERE id = ?",
    )
    .bind(&id)
    .fetch_one(pool)
    .await
    .map_err(AppError::from)
}

async fn get_group_preference(
    pool: &SqlitePool,
    platform: &str,
    group_key: &str,
) -> Option<NotificationGroupPreference> {
    sqlx::query_as::<_, NotificationGroupPreference>(
        "SELECT id, platform, group_key, enabled, lead_minutes, delay_seconds,
                os_notification_mode, android_importance, updated_at
         FROM notification_group_preferences
         WHERE platform = ? AND group_key = ?",
    )
    .bind(platform)
    .bind(group_key)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten()
}

async fn is_group_enabled_anywhere(pool: &SqlitePool, group_key: &str) -> bool {
    let count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM notification_group_preferences WHERE group_key = ? AND enabled = 1",
    )
    .bind(group_key)
    .fetch_one(pool)
    .await
    .unwrap_or(1);
    count > 0
}

pub async fn reconcile_calendar_meeting_notifications(
    pool: &SqlitePool,
    workspace_id: Option<&str>,
) -> Result<u32, AppError> {
    let now_dt = Utc::now();
    let now_iso = now_dt.to_rfc3339();
    if !is_group_enabled_anywhere(pool, GROUP_CALENDAR_MEETING).await {
        let res = sqlx::query(
            "UPDATE notifications
             SET status = 'cancelled', cancelled_at = ?, updated_at = ?
             WHERE group_key = 'calendar_meeting'
               AND source_type = 'calendar_event'
               AND status = 'scheduled'
               AND (? IS NULL OR workspace_id = ?)",
        )
        .bind(&now_iso)
        .bind(&now_iso)
        .bind(workspace_id)
        .bind(workspace_id)
        .execute(pool)
        .await?;
        return Ok(res.rows_affected() as u32);
    }

    let window_end_dt = now_dt + Duration::hours(24);
    let platform = infra::current_notification_platform();
    let lead_minutes = get_group_preference(pool, platform, GROUP_CALENDAR_MEETING)
        .await
        .map(|p| p.lead_minutes)
        .unwrap_or(10)
        .clamp(0, 1440);

    #[derive(sqlx::FromRow)]
    struct EventRow {
        id: String,
        workspace_id: String,
        title: String,
        location: Option<String>,
        meeting_url: Option<String>,
        starts_at: String,
        ends_at: String,
        all_day: i64,
        organizer: Option<String>,
        control_status: String,
    }

    let events = sqlx::query_as::<_, EventRow>(
        "SELECT e.id, e.workspace_id, e.title, e.location, e.meeting_url, e.starts_at, e.ends_at,
                e.all_day, e.organizer, e.control_status
         FROM calendar_events e
         INNER JOIN calendar_connections c ON c.id = e.connection_id
         WHERE c.is_active = 1
           AND (? IS NULL OR e.workspace_id = ?)
         ORDER BY e.starts_at ASC",
    )
    .bind(workspace_id)
    .bind(workspace_id)
    .fetch_all(pool)
    .await?;

    let mut active_event_ids = std::collections::HashSet::with_capacity(events.len());
    let mut touched = 0u32;

    for ev in events {
        if ev.all_day != 0 {
            continue;
        }
        let Ok(starts_dt) = parse_due_at(&ev.starts_at) else {
            continue;
        };
        if starts_dt > window_end_dt {
            continue;
        }
        active_event_ids.insert(ev.id.clone());

        let notif_id = format!("cal_meeting:{}", ev.id);
        let existing = sqlx::query_as::<_, AppNotification>(
            "SELECT id, workspace_id, group_key, source_type, source_id, title, body, payload_json,
                    alert_at, status, is_read, read_at, notified_at, cancelled_at, created_at, updated_at
             FROM notifications WHERE id = ?",
        )
        .bind(&notif_id)
        .fetch_optional(pool)
        .await?;

        let is_skipped_or_done = ev.control_status == "skipped" || ev.control_status == "done";
        if is_skipped_or_done {
            if let Some(ref cur) = existing {
                if cur.status == STATUS_SCHEDULED {
                    sqlx::query(
                        "UPDATE notifications
                         SET status = 'cancelled', cancelled_at = ?, updated_at = ?
                         WHERE id = ?",
                    )
                    .bind(&now_iso)
                    .bind(&now_iso)
                    .bind(&notif_id)
                    .execute(pool)
                    .await?;
                    infra::cancel_platform_notification(&notif_id);
                    touched += 1;
                }
            }
            continue;
        }

        // Do not schedule brand-new reminders for meetings that already started
        if starts_dt <= now_dt && existing.is_none() {
            continue;
        }

        let computed_alert = starts_dt - Duration::minutes(lead_minutes);
        let effective_alert = if computed_alert < now_dt && starts_dt > now_dt {
            now_dt
        } else {
            computed_alert
        };
        let alert_iso = effective_alert.to_rfc3339();

        let mut body_parts: Vec<String> = Vec::new();
        if lead_minutes > 0 {
            body_parts.push(canonical(
                "notifications.messages.meetingStartsIn",
                &[("minutes", lead_minutes.to_string())],
            ));
        } else {
            body_parts.push(canonical("notifications.messages.meetingStartingNow", &[]));
        }
        if let Some(ref loc) = ev.location {
            let trimmed = loc.trim();
            if !trimmed.is_empty() {
                body_parts.push(trimmed.to_owned());
            }
        }
        if let Some(ref org) = ev.organizer {
            let trimmed = org.trim();
            if !trimmed.is_empty() {
                body_parts.push(trimmed.to_owned());
            }
        }
        let body = body_parts.join(" · ");

        let payload_json = serde_json::json!({
            "eventId": ev.id,
            "startsAt": ev.starts_at,
            "endsAt": ev.ends_at,
            "meetingUrl": ev.meeting_url,
            "location": ev.location,
            "organizer": ev.organizer,
            "leadMinutes": lead_minutes,
        })
        .to_string();

        match existing {
            None => {
                if starts_dt > now_dt {
                    sqlx::query(
                        "INSERT INTO notifications (
                            id, workspace_id, group_key, source_type, source_id, title, body, payload_json,
                            alert_at, status, is_read, read_at, notified_at, cancelled_at, created_at, updated_at
                         ) VALUES (?, ?, 'calendar_meeting', 'calendar_event', ?, ?, ?, ?, ?, 'scheduled', 0, NULL, NULL, NULL, ?, ?)",
                    )
                    .bind(&notif_id)
                    .bind(&ev.workspace_id)
                    .bind(&ev.id)
                    .bind(&ev.title)
                    .bind(&body)
                    .bind(&payload_json)
                    .bind(&alert_iso)
                    .bind(&now_iso)
                    .bind(&now_iso)
                    .execute(pool)
                    .await?;
                    touched += 1;
                }
            }
            Some(cur) => {
                let prev_starts_at = serde_json::from_str::<serde_json::Value>(&cur.payload_json)
                    .ok()
                    .and_then(|v| {
                        v.get("startsAt")
                            .and_then(|s| s.as_str())
                            .map(str::to_owned)
                    });
                let start_changed = prev_starts_at.as_deref() != Some(ev.starts_at.as_str());

                if cur.status == STATUS_SCHEDULED {
                    if cur.title != ev.title
                        || cur.body != body
                        || cur.alert_at != alert_iso
                        || cur.payload_json != payload_json
                    {
                        sqlx::query(
                            "UPDATE notifications
                             SET title = ?, body = ?, payload_json = ?, alert_at = ?, updated_at = ?
                             WHERE id = ?",
                        )
                        .bind(&ev.title)
                        .bind(&body)
                        .bind(&payload_json)
                        .bind(&alert_iso)
                        .bind(&now_iso)
                        .bind(&notif_id)
                        .execute(pool)
                        .await?;
                        touched += 1;
                    }
                } else if start_changed && starts_dt > now_dt {
                    // Meeting time moved into the future; reschedule even if previously notified/cancelled
                    sqlx::query(
                        "UPDATE notifications
                         SET title = ?, body = ?, payload_json = ?, alert_at = ?,
                             status = 'scheduled', cancelled_at = NULL, notified_at = NULL,
                             is_read = 0, read_at = NULL, updated_at = ?
                         WHERE id = ?",
                    )
                    .bind(&ev.title)
                    .bind(&body)
                    .bind(&payload_json)
                    .bind(&alert_iso)
                    .bind(&now_iso)
                    .bind(&notif_id)
                    .execute(pool)
                    .await?;
                    sqlx::query(
                        "DELETE FROM notification_device_deliveries WHERE notification_id = ?",
                    )
                    .bind(&notif_id)
                    .execute(pool)
                    .await?;
                    touched += 1;
                }
            }
        }
    }

    // Cancel scheduled calendar_meeting notifications whose event disappeared or connection became inactive
    let scheduled_cal_notifs: Vec<(String, String)> = sqlx::query_as(
        "SELECT id, source_id FROM notifications
         WHERE group_key = 'calendar_meeting'
           AND source_type = 'calendar_event'
           AND status = 'scheduled'
           AND (? IS NULL OR workspace_id = ?)",
    )
    .bind(workspace_id)
    .bind(workspace_id)
    .fetch_all(pool)
    .await?;

    for (notif_id, source_id) in scheduled_cal_notifs {
        if !active_event_ids.contains(&source_id) {
            sqlx::query(
                "UPDATE notifications
                 SET status = 'cancelled', cancelled_at = ?, updated_at = ?
                 WHERE id = ?",
            )
            .bind(&now_iso)
            .bind(&now_iso)
            .bind(&notif_id)
            .execute(pool)
            .await?;
            infra::cancel_platform_notification(&notif_id);
            touched += 1;
        }
    }

    Ok(touched)
}

/// A linked task whose execution status a Jira sync changed. Syncs collect
/// these and hand them to `record_jira_status_change_notifications` once, so a
/// sync that moves many tasks raises a single notification.
#[derive(Debug, Clone)]
pub struct JiraStatusChange {
    pub workspace_id: String,
    pub task_instance_id: String,
    pub task_title: String,
    pub issue_key: String,
    pub jira_status: String,
    pub from_execution_status: String,
    pub to_execution_status: String,
    pub issue_url: Option<String>,
}

impl JiraStatusChange {
    fn payload(&self) -> serde_json::Value {
        serde_json::json!({
            "taskInstanceId": self.task_instance_id,
            "taskTitle": self.task_title,
            "issueKey": self.issue_key,
            "jiraStatus": self.jira_status,
            "fromExecutionStatus": self.from_execution_status,
            "toExecutionStatus": self.to_execution_status,
            "issueUrl": self.issue_url,
        })
    }
}

fn is_batch_payload(payload: &serde_json::Value) -> bool {
    payload.get("batch").and_then(serde_json::Value::as_bool) == Some(true)
}

fn batch_changes(payload: &serde_json::Value) -> &[serde_json::Value] {
    payload
        .get("changes")
        .and_then(serde_json::Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
}

/// "Done: 3 · In progress: 2" — target statuses by count, most frequent first.
fn jira_batch_body(locale: &str, changes: &[serde_json::Value]) -> String {
    let mut counts: Vec<(&str, usize)> = Vec::new();
    for to in changes
        .iter()
        .filter_map(|c| payload_str(c, "toExecutionStatus"))
    {
        match counts.iter_mut().find(|(status, _)| *status == to) {
            Some((_, n)) => *n += 1,
            None => counts.push((to, 1)),
        }
    }
    // Stable sort keeps first-seen order among equal counts.
    counts.sort_by_key(|&(_, n)| std::cmp::Reverse(n));
    counts
        .into_iter()
        .map(|(status, count)| {
            translate(
                locale,
                "notifications.messages.jiraBatchStatusCount",
                &[
                    ("status", execution_status_label(locale, status)),
                    ("amount", count.to_string()),
                ],
            )
        })
        .collect::<Vec<_>>()
        .join(&translate(
            locale,
            "notifications.messages.bodySeparator",
            &[],
        ))
}

/// (task, target status) pairs already announced in the last minute, whether in
/// a single notification or inside a batch. Two devices syncing the same Jira
/// change before their databases converge must not announce it twice.
async fn recently_announced_jira_changes(
    pool: &SqlitePool,
    workspace_id: &str,
    since: &str,
) -> HashSet<(String, String)> {
    let payloads: Vec<String> = sqlx::query_scalar(
        "SELECT payload_json FROM notifications
         WHERE workspace_id = ?
           AND group_key = 'jira_status'
           AND status != 'cancelled'
           AND created_at >= ?",
    )
    .bind(workspace_id)
    .bind(since)
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let mut seen = HashSet::new();
    for raw in payloads {
        let Ok(payload) = serde_json::from_str::<serde_json::Value>(&raw) else {
            continue;
        };
        let entries = if is_batch_payload(&payload) {
            batch_changes(&payload).to_vec()
        } else {
            vec![payload]
        };
        for entry in entries {
            if let (Some(task), Some(to)) = (
                payload_str(&entry, "taskInstanceId"),
                payload_str(&entry, "toExecutionStatus"),
            ) {
                seen.insert((task.to_owned(), to.to_owned()));
            }
        }
    }
    seen
}

async fn jira_status_alert_at(pool: &SqlitePool, now_dt: DateTime<Utc>) -> String {
    let platform = infra::current_notification_platform();
    let delay_seconds = get_group_preference(pool, platform, GROUP_JIRA_STATUS)
        .await
        .map(|p| p.delay_seconds)
        .unwrap_or(0)
        .clamp(0, 3600);
    (now_dt + Duration::seconds(delay_seconds)).to_rfc3339()
}

async fn insert_jira_status_notification(
    pool: &SqlitePool,
    workspace_id: &str,
    source_type: &str,
    source_id: Option<&str>,
    title: &str,
    body: &str,
    payload_json: &str,
) -> Result<AppNotification, AppError> {
    let now_dt = Utc::now();
    let now_iso = now_dt.to_rfc3339();
    let alert_at = jira_status_alert_at(pool, now_dt).await;
    let id = Uuid::new_v4().to_string();

    sqlx::query(
        "INSERT INTO notifications (
            id, workspace_id, group_key, source_type, source_id, title, body, payload_json,
            alert_at, status, is_read, read_at, notified_at, cancelled_at, created_at, updated_at
         ) VALUES (?, ?, 'jira_status', ?, ?, ?, ?, ?, ?, 'scheduled', 0, NULL, NULL, NULL, ?, ?)",
    )
    .bind(&id)
    .bind(workspace_id)
    .bind(source_type)
    .bind(source_id.unwrap_or(&id))
    .bind(title)
    .bind(body)
    .bind(payload_json)
    .bind(&alert_at)
    .bind(&now_iso)
    .bind(&now_iso)
    .execute(pool)
    .await?;

    fetch_notification(pool, workspace_id, &id).await
}

/// Records the status changes of one Jira sync. Changes already announced in
/// the last minute are dropped; one remaining change gets the usual per-task
/// notification, and two or more are combined into a single batch notification
/// per workspace whose payload lists every change.
pub async fn record_jira_status_change_notifications(
    pool: &SqlitePool,
    changes: Vec<JiraStatusChange>,
) -> Result<Vec<AppNotification>, AppError> {
    if changes.is_empty() || !is_group_enabled_anywhere(pool, GROUP_JIRA_STATUS).await {
        return Ok(Vec::new());
    }

    let mut by_workspace: BTreeMap<String, Vec<JiraStatusChange>> = BTreeMap::new();
    for change in changes {
        by_workspace
            .entry(change.workspace_id.clone())
            .or_default()
            .push(change);
    }

    let dedupe_since = (Utc::now() - Duration::seconds(60)).to_rfc3339();
    let mut recorded = Vec::new();
    for (workspace_id, changes) in by_workspace {
        let mut seen = recently_announced_jira_changes(pool, &workspace_id, &dedupe_since).await;
        let fresh: Vec<JiraStatusChange> = changes
            .into_iter()
            .filter(|c| seen.insert((c.task_instance_id.clone(), c.to_execution_status.clone())))
            .collect();

        let notification = match fresh.as_slice() {
            [] => continue,
            [change] => {
                let title = format!("{}: {}", change.issue_key, change.task_title);
                let body = canonical(
                    "notifications.messages.jiraStatusChanged",
                    &[
                        (
                            "from",
                            execution_status_label(DEFAULT_LOCALE, &change.from_execution_status),
                        ),
                        (
                            "to",
                            execution_status_label(DEFAULT_LOCALE, &change.to_execution_status),
                        ),
                        ("jiraStatus", change.jira_status.clone()),
                    ],
                );
                insert_jira_status_notification(
                    pool,
                    &workspace_id,
                    "task_instance",
                    Some(&change.task_instance_id),
                    &title,
                    &body,
                    &change.payload().to_string(),
                )
                .await?
            }
            many => {
                let entries: Vec<serde_json::Value> =
                    many.iter().map(JiraStatusChange::payload).collect();
                let title = canonical(
                    "notifications.messages.jiraBatchTitle",
                    &[("count", many.len().to_string())],
                );
                let body = jira_batch_body(DEFAULT_LOCALE, &entries);
                let payload = serde_json::json!({ "batch": true, "changes": entries });
                // A batch has no single source entity; `custom` is the only
                // source type the schema allows for that.
                insert_jira_status_notification(
                    pool,
                    &workspace_id,
                    "custom",
                    None,
                    &title,
                    &body,
                    &payload.to_string(),
                )
                .await?
            }
        };
        recorded.push(notification);
    }
    Ok(recorded)
}

#[allow(clippy::too_many_arguments)]
pub async fn record_jira_issue_deleted_notification(
    pool: &SqlitePool,
    workspace_id: &str,
    task_instance_id: &str,
    link_id: &str,
    task_title: &str,
    issue_key: &str,
    from_execution_status: &str,
    issue_url: Option<&str>,
) -> Result<Option<AppNotification>, AppError> {
    if !is_group_enabled_anywhere(pool, GROUP_JIRA_STATUS).await {
        return Ok(None);
    }

    let existing_payloads: Vec<String> = sqlx::query_scalar(
        "SELECT payload_json FROM notifications
         WHERE workspace_id = ?
           AND group_key = 'jira_status'
           AND source_type = 'task_instance'
           AND source_id = ?
           AND status != 'cancelled'
         ORDER BY created_at DESC
         LIMIT 10",
    )
    .bind(workspace_id)
    .bind(task_instance_id)
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    for payload_str in existing_payloads {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&payload_str) {
            let same_key = val
                .get("issueKey")
                .and_then(|s| s.as_str())
                .is_some_and(|k| k.eq_ignore_ascii_case(issue_key));
            let is_deleted = val
                .get("issueDeleted")
                .and_then(|b| b.as_bool())
                .unwrap_or(false);
            if same_key && is_deleted {
                return Ok(None);
            }
        }
    }

    let title = canonical(
        "notifications.messages.jiraDeletedTitle",
        &[
            ("issueKey", issue_key.to_owned()),
            ("taskTitle", task_title.to_owned()),
        ],
    );
    let body = canonical("notifications.messages.jiraDeletedBody", &[]);
    let payload_json = serde_json::json!({
        "taskInstanceId": task_instance_id,
        "taskTitle": task_title,
        "linkId": link_id,
        "issueKey": issue_key,
        "jiraStatus": "Deleted in Jira",
        "issueDeleted": true,
        "fromExecutionStatus": from_execution_status,
        "issueUrl": issue_url,
    })
    .to_string();

    insert_jira_status_notification(
        pool,
        workspace_id,
        "task_instance",
        Some(task_instance_id),
        &title,
        &body,
        &payload_json,
    )
    .await
    .map(Some)
}

fn is_stale_notification(notif: &AppNotification, now: DateTime<Utc>) -> bool {
    if notif.is_read {
        return true;
    }
    if notif.group_key == GROUP_CALENDAR_MEETING {
        if let Some(ends_at) = serde_json::from_str::<serde_json::Value>(&notif.payload_json)
            .ok()
            .and_then(|v| {
                v.get("endsAt")
                    .and_then(|s| s.as_str())
                    .and_then(|s| parse_due_at(s).ok())
            })
        {
            return ends_at < now;
        }
    }
    if let Ok(alert_dt) = parse_due_at(&notif.alert_at) {
        return alert_dt < now - Duration::hours(24);
    }
    false
}

pub async fn dispatch_due_notifications<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    pool: &SqlitePool,
) -> Result<Vec<AppNotification>, AppError> {
    let now_dt = Utc::now();
    let now_iso = now_dt.to_rfc3339();
    let platform = infra::current_notification_platform();

    let due = sqlx::query_as::<_, AppNotification>(
        "SELECT id, workspace_id, group_key, source_type, source_id, title, body, payload_json,
                alert_at, status, is_read, read_at, notified_at, cancelled_at, created_at, updated_at
         FROM notifications
         WHERE status IN ('scheduled', 'notified')
           AND alert_at <= ?
           AND id NOT IN (SELECT notification_id FROM notification_device_deliveries)
         ORDER BY alert_at ASC
         LIMIT 50",
    )
    .bind(&now_iso)
    .fetch_all(pool)
    .await?;

    let prefs_list = notification_group_preferences_list(pool).await?;
    let prefs_map: HashMap<(String, String), NotificationGroupPreference> = prefs_list
        .into_iter()
        .map(|p| ((p.platform.clone(), p.group_key.clone()), p))
        .collect();

    let mut delivered: Vec<AppNotification> = Vec::new();
    let mut updated_any = false;

    for mut notif in due {
        let pref = prefs_map.get(&(platform.to_owned(), notif.group_key.clone()));
        let group_enabled = pref.map(|p| p.enabled).unwrap_or(true);
        let any_platform_enabled = prefs_map
            .values()
            .any(|p| p.group_key == notif.group_key && p.enabled);
        let stale = is_stale_notification(&notif, now_dt);
        let suppressed = !group_enabled || stale;

        sqlx::query(
            "INSERT OR IGNORE INTO notification_device_deliveries (notification_id, delivered_at, suppressed)
             VALUES (?, ?, ?)",
        )
        .bind(&notif.id)
        .bind(&now_iso)
        .bind(if suppressed { 1_i64 } else { 0_i64 })
        .execute(pool)
        .await?;

        if stale || !any_platform_enabled {
            if notif.status == STATUS_SCHEDULED {
                sqlx::query(
                    "UPDATE notifications
                     SET status = 'cancelled',
                         cancelled_at = COALESCE(cancelled_at, ?),
                         is_read = 1,
                         read_at = COALESCE(read_at, ?),
                         updated_at = ?
                     WHERE id = ? AND status = 'scheduled'",
                )
                .bind(&now_iso)
                .bind(&now_iso)
                .bind(&now_iso)
                .bind(&notif.id)
                .execute(pool)
                .await?;
                updated_any = true;
            }
            continue;
        }

        if notif.status == STATUS_SCHEDULED {
            sqlx::query(
                "UPDATE notifications
                 SET status = 'notified', notified_at = COALESCE(notified_at, ?), updated_at = ?
                 WHERE id = ? AND status = 'scheduled'",
            )
            .bind(&now_iso)
            .bind(&now_iso)
            .bind(&notif.id)
            .execute(pool)
            .await?;
            notif.status = STATUS_NOTIFIED.to_owned();
            if notif.notified_at.is_none() {
                notif.notified_at = Some(now_iso.clone());
            }
            notif.updated_at = now_iso.clone();
            updated_any = true;
        }

        if suppressed {
            continue;
        }

        let locale = i18n::current_locale();
        let subtitle = i18n::translate(
            locale,
            if notif.group_key == GROUP_CALENDAR_MEETING {
                "notifications.messages.meetingReminder"
            } else {
                "notifications.messages.jiraStatusUpdate"
            },
            &[],
        );
        let android_importance = pref
            .map(|p| p.android_importance.as_str())
            .unwrap_or("default");
        let os_mode = pref
            .map(|p| p.os_notification_mode.as_str())
            .unwrap_or("always");

        let should_show_desktop_os_banner = if platform == "desktop" {
            match os_mode {
                "never" => false,
                "when_unfocused" => {
                    let is_visible_and_focused = app
                        .get_webview_window("main")
                        .map(|w| w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false))
                        .unwrap_or(false);
                    !is_visible_and_focused
                }
                _ => true,
            }
        } else {
            false
        };

        infra::dispatch_os_notification(
            app,
            &localize_notification(&notif, locale),
            &subtitle,
            android_importance,
            should_show_desktop_os_banner,
        );
        let _ = app.emit("teambin://notification-triggered", &notif);
        delivered.push(notif);
    }

    // Keep Android background alarms synced for upcoming scheduled alerts
    #[cfg(target_os = "android")]
    {
        let future_scheduled = sqlx::query_as::<_, AppNotification>(
            "SELECT id, workspace_id, group_key, source_type, source_id, title, body, payload_json,
                    alert_at, status, is_read, read_at, notified_at, cancelled_at, created_at, updated_at
             FROM notifications
             WHERE status = 'scheduled' AND alert_at > ?
             ORDER BY alert_at ASC
             LIMIT 30",
        )
        .bind(&now_iso)
        .fetch_all(pool)
        .await
        .unwrap_or_default();

        let with_importance: Vec<(AppNotification, String)> = future_scheduled
            .into_iter()
            .filter_map(|n| {
                let pref = prefs_map.get(&(platform.to_owned(), n.group_key.clone()));
                if pref.is_some_and(|p| !p.enabled) {
                    return None;
                }
                let imp = pref
                    .map(|p| p.android_importance.clone())
                    .unwrap_or_else(|| "default".to_owned());
                Some((localize_notification(&n, i18n::current_locale()), imp))
            })
            .collect();
        infra::sync_platform_scheduled_alarms(&with_importance);
    }

    if updated_any || !delivered.is_empty() {
        let _ = app.emit("teambin://notifications-updated", ());
    }

    Ok(delivered)
}
