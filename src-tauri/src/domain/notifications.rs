use sqlx::FromRow;

use crate::domain::parse_due_at;
use crate::error::AppError;

pub const GROUP_CALENDAR_MEETING: &str = "calendar_meeting";
pub const GROUP_JIRA_STATUS: &str = "jira_status";

pub const PLATFORM_DESKTOP: &str = "desktop";
pub const PLATFORM_ANDROID: &str = "android";

pub const STATUS_SCHEDULED: &str = "scheduled";
pub const STATUS_NOTIFIED: &str = "notified";
pub const STATUS_CANCELLED: &str = "cancelled";

pub fn validate_group_key(value: &str) -> Result<&'static str, AppError> {
    match value.trim() {
        GROUP_CALENDAR_MEETING => Ok(GROUP_CALENDAR_MEETING),
        GROUP_JIRA_STATUS => Ok(GROUP_JIRA_STATUS),
        other => Err(AppError::InvalidInput(format!(
            "unsupported notification group: {other}"
        ))),
    }
}

pub fn validate_platform(value: &str) -> Result<&'static str, AppError> {
    match value.trim() {
        PLATFORM_DESKTOP => Ok(PLATFORM_DESKTOP),
        PLATFORM_ANDROID => Ok(PLATFORM_ANDROID),
        other => Err(AppError::InvalidInput(format!(
            "unsupported notification platform: {other}"
        ))),
    }
}

pub fn validate_notification_status(value: &str) -> Result<&'static str, AppError> {
    match value.trim() {
        STATUS_SCHEDULED => Ok(STATUS_SCHEDULED),
        STATUS_NOTIFIED => Ok(STATUS_NOTIFIED),
        STATUS_CANCELLED => Ok(STATUS_CANCELLED),
        other => Err(AppError::InvalidInput(format!(
            "unsupported notification status: {other}"
        ))),
    }
}

pub fn validate_os_notification_mode(value: &str) -> Result<&'static str, AppError> {
    match value.trim() {
        "always" => Ok("always"),
        "when_unfocused" => Ok("when_unfocused"),
        "never" => Ok("never"),
        other => Err(AppError::InvalidInput(format!(
            "unsupported OS notification mode: {other}"
        ))),
    }
}

pub fn validate_android_importance(value: &str) -> Result<&'static str, AppError> {
    match value.trim() {
        "high" => Ok("high"),
        "default" => Ok("default"),
        "low" => Ok("low"),
        other => Err(AppError::InvalidInput(format!(
            "unsupported Android importance: {other}"
        ))),
    }
}

pub fn validate_alert_at(value: &str) -> Result<String, AppError> {
    let dt = parse_due_at(value.trim()).map_err(|_| AppError::invalid("errors.invalid.alertAt"))?;
    Ok(dt.to_rfc3339())
}

#[derive(Debug, Clone, serde::Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct AppNotification {
    pub id: String,
    pub workspace_id: String,
    pub group_key: String,
    pub source_type: String,
    pub source_id: String,
    pub title: String,
    pub body: String,
    pub payload_json: String,
    pub alert_at: String,
    pub status: String,
    pub is_read: bool,
    pub read_at: Option<String>,
    pub notified_at: Option<String>,
    pub cancelled_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, serde::Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct NotificationCounts {
    pub total: i64,
    pub unread: i64,
    pub scheduled: i64,
    pub notified: i64,
    pub cancelled: i64,
}

#[derive(Debug, Clone, serde::Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct NotificationGroupPreference {
    pub id: String,
    pub platform: String,
    pub group_key: String,
    pub enabled: bool,
    pub lead_minutes: i64,
    pub delay_seconds: i64,
    pub os_notification_mode: String,
    pub android_importance: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationPlatformStatus {
    pub platform: String,
    pub permission_granted: bool,
    pub supports_channels: bool,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationListInput {
    pub workspace_id: String,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub group_key: Option<String>,
    #[serde(default)]
    pub unread_only: Option<bool>,
    #[serde(default)]
    pub limit: Option<i64>,
    #[serde(default)]
    pub offset: Option<i64>,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationIdInput {
    pub workspace_id: String,
    pub notification_id: String,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationMarkReadInput {
    pub workspace_id: String,
    pub notification_id: String,
    pub is_read: bool,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationBulkFilterInput {
    pub workspace_id: String,
    #[serde(default)]
    pub group_key: Option<String>,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationRescheduleInput {
    pub workspace_id: String,
    pub notification_id: String,
    pub alert_at: String,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateNotificationGroupPreferenceInput {
    pub platform: String,
    pub group_key: String,
    pub enabled: bool,
    #[serde(default)]
    pub lead_minutes: Option<i64>,
    #[serde(default)]
    pub delay_seconds: Option<i64>,
    #[serde(default)]
    pub os_notification_mode: Option<String>,
    #[serde(default)]
    pub android_importance: Option<String>,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateCustomNotificationInput {
    pub workspace_id: String,
    #[serde(default)]
    pub group_key: Option<String>,
    pub title: String,
    #[serde(default)]
    pub body: Option<String>,
    pub alert_at: String,
}

#[derive(Debug, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendTestNotificationInput {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub subtitle: Option<String>,
    #[serde(default)]
    pub group_key: Option<String>,
}
