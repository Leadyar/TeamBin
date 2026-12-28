pub mod documents;
pub mod notifications;
pub mod sync;
pub mod timezone;
pub mod types;
pub mod work_calendar;

use chrono::{DateTime, Utc};
use sha2::{Digest, Sha256};

use crate::error::AppError;

pub fn required(value: String, field: &str) -> Result<String, AppError> {
    let value = value.trim().to_owned();
    if value.is_empty() {
        return Err(AppError::required(field));
    }
    Ok(value)
}

pub fn normalize_optional(value: Option<String>) -> Option<String> {
    value
        .map(|item| item.trim().to_owned())
        .filter(|item| !item.is_empty())
}

pub fn validate_recurrence(
    recurrence_type: &str,
    recurrence_rule: Option<&str>,
) -> Result<(), AppError> {
    match recurrence_type {
        "daily" | "weekly" | "monthly" | "one_time" => Ok(()),
        "custom" => {
            let Some(rule) = recurrence_rule else {
                return Err(AppError::InvalidInput(
                    "custom recurrence requires a days:N rule".to_owned(),
                ));
            };
            let days = rule
                .strip_prefix("days:")
                .and_then(|value| value.parse::<u32>().ok());
            if days.is_some_and(|value| value > 0 && value <= 365) {
                Ok(())
            } else {
                Err(AppError::InvalidInput(
                    "custom recurrence requires a days:N rule from 1 to 365".to_owned(),
                ))
            }
        }
        _ => Err(AppError::InvalidInput(format!(
            "unsupported recurrence type: {recurrence_type}"
        ))),
    }
}

pub fn parse_due_at(value: &str) -> Result<DateTime<Utc>, AppError> {
    DateTime::parse_from_rfc3339(value)
        .map(|value| value.with_timezone(&Utc))
        .map_err(|_| AppError::invalid("errors.invalid.dueDates"))
}

pub fn validate_execution_transition(from: &str, to: &str) -> Result<(), AppError> {
    let valid = matches!(
        to,
        "pending"
            | "in_progress"
            | "ready_for_qa"
            | "ready_for_deploy"
            | "blocked"
            | "completed"
            | "cancelled"
    );
    if !valid {
        return Err(AppError::InvalidInput(format!(
            "unsupported execution status: {to}"
        )));
    }
    let allowed = matches!(
        from,
        "pending"
            | "in_progress"
            | "ready_for_qa"
            | "ready_for_deploy"
            | "blocked"
            | "completed"
            | "cancelled"
    );
    if allowed {
        Ok(())
    } else {
        Err(AppError::InvalidTransition(format!(
            "execution status cannot change from {from} to {to}"
        )))
    }
}

pub fn validate_verification_transition(from: &str, to: &str) -> Result<(), AppError> {
    let valid = matches!(to, "unverified" | "approved" | "rejected");
    if !valid {
        return Err(AppError::InvalidInput(format!(
            "unsupported verification status: {to}"
        )));
    }
    let allowed = matches!(from, "unverified" | "approved" | "rejected");
    if allowed {
        Ok(())
    } else {
        Err(AppError::InvalidTransition(format!(
            "verification status cannot change from {from} to {to}"
        )))
    }
}

pub fn validate_period(period_start: &str, period_end: &str) -> Result<(), AppError> {
    let start = parse_due_at(period_start)?;
    let end = parse_due_at(period_end)?;
    if start >= end {
        return Err(AppError::InvalidInput(
            "period end must be after period start".to_owned(),
        ));
    }
    Ok(())
}

pub fn validate_metric_type(metric_type: &str) -> Result<(), AppError> {
    if matches!(
        metric_type,
        "completed_task_count" | "completion_rate" | "verified_task_count" | "observation_count"
    ) {
        Ok(())
    } else {
        Err(AppError::InvalidInput(
            "unsupported KPI metric type".to_owned(),
        ))
    }
}

pub fn attachment_digest(content: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(content);
    hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

pub fn safe_attachment_name(name: String) -> Result<String, AppError> {
    let trimmed = name.trim();
    if trimmed.ends_with('/') || trimmed.ends_with('\\') {
        return Err(AppError::InvalidInput(
            "evidence file name is required".to_owned(),
        ));
    }
    let file_name = trimmed
        .rsplit(['/', '\\'])
        .next()
        .map(str::trim)
        .filter(|value| !value.is_empty() && *value != "." && *value != "..")
        .ok_or_else(|| AppError::invalid("errors.invalid.evidenceFileName"))?;
    Ok(file_name.to_owned())
}

fn normalize_allowed_value(
    value: Option<String>,
    default: &str,
    allowed: &[&str],
    label: &str,
) -> Result<String, AppError> {
    let normalized = value
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .unwrap_or(default)
        .to_lowercase();
    if allowed.contains(&normalized.as_str()) {
        Ok(normalized)
    } else {
        Err(AppError::InvalidInput(format!(
            "unsupported {label}: {normalized}"
        )))
    }
}

pub fn validate_importance(value: Option<String>) -> Result<String, AppError> {
    normalize_allowed_value(
        value,
        "medium",
        &["low", "medium", "high", "critical"],
        "importance level",
    )
}

pub fn importance_rank(level: &str) -> i64 {
    match level {
        "critical" => 4,
        "high" => 3,
        "medium" => 2,
        "low" => 1,
        _ => 2,
    }
}

pub fn validate_outcome_visibility(value: Option<String>) -> Result<String, AppError> {
    normalize_allowed_value(
        value,
        "observable",
        &["observable", "non_observable"],
        "outcome visibility",
    )
}

pub fn validate_entry_kind(value: Option<String>) -> Result<String, AppError> {
    normalize_allowed_value(
        value,
        "note",
        &["note", "problem", "recognition"],
        "observation entry kind",
    )
}

pub fn validate_quality_score(value: Option<i64>) -> Result<Option<i64>, AppError> {
    match value {
        None => Ok(None),
        Some(score) if (1..=5).contains(&score) => Ok(Some(score)),
        Some(_) => Err(AppError::InvalidInput(
            "quality score must be between 1 and 5".to_owned(),
        )),
    }
}

pub fn validate_evidence_url(raw: String) -> Result<String, AppError> {
    let trimmed = raw.trim().to_owned();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput(
            "evidence URL is required".to_owned(),
        ));
    }
    if trimmed.len() > 2048 || trimmed.chars().any(char::is_whitespace) {
        return Err(AppError::InvalidInput(
            "evidence URL must be a valid single-line link".to_owned(),
        ));
    }
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err(AppError::InvalidInput(
            "evidence URL must start with http:// or https://".to_owned(),
        ));
    }
    Ok(trimmed)
}

pub fn decode_assignee_ids(raw: &str, legacy_id: Option<&str>) -> Vec<String> {
    let parsed = serde_json::from_str::<Vec<String>>(raw).unwrap_or_default();
    if parsed.is_empty() {
        legacy_id.into_iter().map(str::to_owned).collect()
    } else {
        parsed
    }
}
