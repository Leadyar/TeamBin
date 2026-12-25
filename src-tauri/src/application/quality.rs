use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use chrono::Utc;
use sqlx::SqlitePool;
use std::path::Path;
use uuid::Uuid;

use crate::application::operations::ensure_task;
use crate::application::workspace::{ensure_person, ensure_workspace};
use crate::domain::types::{
    CreateEvidenceInput, CreateLinkEvidenceInput, CreateObservationInput, CreateReviewInput,
    CreateTextEvidenceInput, DeleteReviewInput, Evidence, EvidenceContent, EvidenceListInput,
    EvidenceVerificationReport, Observation, Review, TaskInput, UpdateReviewInput,
    WorkspaceIdInput, WorkspaceResourceInput,
};
use crate::domain::{
    attachment_digest, normalize_optional, required, safe_attachment_name, validate_entry_kind,
    validate_evidence_url, validate_importance, validate_quality_score,
};
use crate::error::AppError;

pub async fn ensure_observation(
    pool: &SqlitePool,
    workspace_id: &str,
    observation_id: &str,
) -> Result<(), AppError> {
    let exists = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM observations WHERE id = ? AND workspace_id = ?",
    )
    .bind(observation_id)
    .bind(workspace_id)
    .fetch_one(pool)
    .await?;
    if exists == 0 {
        return Err(AppError::not_found("observation", observation_id));
    }
    Ok(())
}

const OBSERVATION_COLS: &str = "id, workspace_id, task_instance_id, author_person_id, subject_person_id, entry_kind, importance, resolved_at, title, detail, category, created_at";
const EVIDENCE_COLS: &str = "id, workspace_id, task_instance_id, observation_id, evidence_kind, title, url, text_content, sha256, relative_path, original_name, mime_type, size_bytes, created_at";

async fn validate_evidence_target(
    pool: &SqlitePool,
    workspace_id: &str,
    task_instance_id: Option<&str>,
    observation_id: Option<&str>,
) -> Result<(), AppError> {
    ensure_workspace(pool, workspace_id).await?;
    if task_instance_id.is_none() && observation_id.is_none() {
        return Err(AppError::InvalidInput(
            "evidence must be linked to a task or observation".to_owned(),
        ));
    }
    if let Some(task_id) = task_instance_id {
        ensure_task(pool, workspace_id, task_id).await?;
    }
    if let Some(obs_id) = observation_id {
        ensure_observation(pool, workspace_id, obs_id).await?;
    }
    Ok(())
}

pub async fn observation_list(
    pool: &SqlitePool,
    input: WorkspaceIdInput,
) -> Result<Vec<Observation>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let sql = format!(
        "SELECT {OBSERVATION_COLS} FROM observations WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 500"
    );
    Ok(sqlx::query_as::<_, Observation>(sqlx::AssertSqlSafe(sql))
        .bind(&input.workspace_id)
        .fetch_all(pool)
        .await?)
}

pub async fn observation_create(
    pool: &SqlitePool,
    input: CreateObservationInput,
) -> Result<Observation, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    if let Some(task_id) = input.task_instance_id.as_deref() {
        ensure_task(pool, &input.workspace_id, task_id).await?;
    }
    if let Some(person_id) = input.author_person_id.as_deref() {
        ensure_person(pool, &input.workspace_id, person_id).await?;
    }
    if let Some(person_id) = input.subject_person_id.as_deref() {
        ensure_person(pool, &input.workspace_id, person_id).await?;
    }
    let title = required(input.title, "observation title")?;
    let detail = required(input.detail, "observation detail")?;
    let entry_kind = validate_entry_kind(input.entry_kind)?;
    let importance = validate_importance(input.importance)?;
    let category = input
        .category
        .and_then(|value| normalize_optional(Some(value)))
        .unwrap_or_else(|| {
            if entry_kind == "problem" {
                "incident".to_owned()
            } else {
                "general".to_owned()
            }
        });
    let id = Uuid::new_v4().to_string();
    let created_at = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO observations
         (id, workspace_id, task_instance_id, author_person_id, subject_person_id,
          entry_kind, importance, resolved_at, title, detail, category, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&input.workspace_id)
    .bind(&input.task_instance_id)
    .bind(&input.author_person_id)
    .bind(&input.subject_person_id)
    .bind(&entry_kind)
    .bind(&importance)
    .bind(&title)
    .bind(&detail)
    .bind(&category)
    .bind(&created_at)
    .execute(pool)
    .await?;
    Ok(Observation {
        id,
        workspace_id: input.workspace_id,
        task_instance_id: input.task_instance_id,
        author_person_id: input.author_person_id,
        subject_person_id: input.subject_person_id,
        entry_kind,
        importance,
        resolved_at: None,
        title,
        detail,
        category,
        created_at,
    })
}

pub async fn observation_resolve(
    pool: &SqlitePool,
    input: WorkspaceResourceInput,
) -> Result<Observation, AppError> {
    ensure_observation(pool, &input.workspace_id, &input.id).await?;
    let resolved_at = Utc::now().to_rfc3339();
    sqlx::query(
        "UPDATE observations SET resolved_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
    )
    .bind(&resolved_at)
    .bind(&resolved_at)
    .bind(&input.id)
    .bind(&input.workspace_id)
    .execute(pool)
    .await?;
    let sql =
        format!("SELECT {OBSERVATION_COLS} FROM observations WHERE id = ? AND workspace_id = ?");
    sqlx::query_as::<_, Observation>(sqlx::AssertSqlSafe(sql))
        .bind(&input.id)
        .bind(&input.workspace_id)
        .fetch_one(pool)
        .await
        .map_err(AppError::from)
}

pub async fn review_list(pool: &SqlitePool, input: TaskInput) -> Result<Vec<Review>, AppError> {
    ensure_task(pool, &input.workspace_id, &input.task_id).await?;
    Ok(sqlx::query_as::<_, Review>(
        "SELECT id, workspace_id, task_instance_id, reviewer_person_id, outcome, quality_score, issue_flag, notes, created_at
         FROM reviews WHERE workspace_id = ? AND task_instance_id = ? ORDER BY created_at DESC",
    )
    .bind(&input.workspace_id)
    .bind(&input.task_id)
    .fetch_all(pool)
    .await?)
}

/// Every review in the workspace, newest first. The task list uses this to
/// show which tasks carry reviews without opening each task.
pub async fn review_list_workspace(
    pool: &SqlitePool,
    input: WorkspaceIdInput,
) -> Result<Vec<Review>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    Ok(sqlx::query_as::<_, Review>(
        "SELECT id, workspace_id, task_instance_id, reviewer_person_id, outcome, quality_score, issue_flag, notes, created_at
         FROM reviews WHERE workspace_id = ? ORDER BY created_at DESC",
    )
    .bind(&input.workspace_id)
    .fetch_all(pool)
    .await?)
}

fn validate_review_fields(
    outcome: &str,
    quality_score: Option<i64>,
    issue_flag: Option<bool>,
    notes: String,
) -> Result<(Option<i64>, i64, String), AppError> {
    if !matches!(outcome, "approved" | "needs_follow_up" | "rejected") {
        return Err(AppError::InvalidInput(
            "unsupported review outcome".to_owned(),
        ));
    }
    let quality_score = validate_quality_score(quality_score)?;
    let issue_flag = if issue_flag.unwrap_or(false) {
        1i64
    } else {
        0i64
    };
    let notes = required(notes, "review notes")?;
    Ok((quality_score, issue_flag, notes))
}

pub async fn review_create(
    pool: &SqlitePool,
    input: CreateReviewInput,
) -> Result<Review, AppError> {
    ensure_task(pool, &input.workspace_id, &input.task_instance_id).await?;
    if let Some(person_id) = input.reviewer_person_id.as_deref() {
        ensure_person(pool, &input.workspace_id, person_id).await?;
    }
    let (quality_score, issue_flag, notes) = validate_review_fields(
        &input.outcome,
        input.quality_score,
        input.issue_flag,
        input.notes,
    )?;
    let id = Uuid::new_v4().to_string();
    let created_at = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO reviews
         (id, workspace_id, task_instance_id, reviewer_person_id, outcome, quality_score, issue_flag, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&input.workspace_id)
    .bind(&input.task_instance_id)
    .bind(&input.reviewer_person_id)
    .bind(&input.outcome)
    .bind(quality_score)
    .bind(issue_flag)
    .bind(&notes)
    .bind(&created_at)
    .execute(pool)
    .await?;
    Ok(Review {
        id,
        workspace_id: input.workspace_id,
        task_instance_id: input.task_instance_id,
        reviewer_person_id: input.reviewer_person_id,
        outcome: input.outcome,
        quality_score,
        issue_flag,
        notes,
        created_at,
    })
}

pub async fn review_update(
    pool: &SqlitePool,
    input: UpdateReviewInput,
) -> Result<Review, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    if let Some(person_id) = input.reviewer_person_id.as_deref() {
        ensure_person(pool, &input.workspace_id, person_id).await?;
    }
    let (quality_score, issue_flag, notes) = validate_review_fields(
        &input.outcome,
        input.quality_score,
        input.issue_flag,
        input.notes,
    )?;

    let result = sqlx::query(
        "UPDATE reviews
         SET reviewer_person_id = ?, outcome = ?, quality_score = ?, issue_flag = ?, notes = ?
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.reviewer_person_id)
    .bind(&input.outcome)
    .bind(quality_score)
    .bind(issue_flag)
    .bind(&notes)
    .bind(&input.id)
    .bind(&input.workspace_id)
    .execute(pool)
    .await?;

    if result.rows_affected() == 0 {
        return Err(AppError::not_found("review", &input.id));
    }

    Ok(sqlx::query_as::<_, Review>(
        "SELECT id, workspace_id, task_instance_id, reviewer_person_id, outcome, quality_score, issue_flag, notes, created_at
         FROM reviews WHERE id = ?",
    )
    .bind(&input.id)
    .fetch_one(pool)
    .await?)
}

pub async fn review_delete(pool: &SqlitePool, input: DeleteReviewInput) -> Result<(), AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let result = sqlx::query("DELETE FROM reviews WHERE id = ? AND workspace_id = ?")
        .bind(&input.id)
        .bind(&input.workspace_id)
        .execute(pool)
        .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("review", &input.id));
    }
    Ok(())
}

pub async fn evidence_list(
    pool: &SqlitePool,
    input: EvidenceListInput,
) -> Result<Vec<Evidence>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    if let Some(task_id) = input.task_instance_id.as_deref() {
        ensure_task(pool, &input.workspace_id, task_id).await?;
    }
    if let Some(observation_id) = input.observation_id.as_deref() {
        ensure_observation(pool, &input.workspace_id, observation_id).await?;
    }
    let rows = match (
        input.task_instance_id.as_deref(),
        input.observation_id.as_deref(),
    ) {
        (Some(task_id), Some(observation_id)) => {
            let sql = format!(
                "SELECT {EVIDENCE_COLS} FROM evidence
                 WHERE workspace_id = ? AND task_instance_id = ? AND observation_id = ?
                 ORDER BY created_at DESC"
            );
            sqlx::query_as::<_, Evidence>(sqlx::AssertSqlSafe(sql))
                .bind(&input.workspace_id)
                .bind(task_id)
                .bind(observation_id)
                .fetch_all(pool)
                .await?
        }
        (Some(task_id), None) => {
            let sql = format!(
                "SELECT {EVIDENCE_COLS} FROM evidence
                 WHERE workspace_id = ? AND task_instance_id = ? ORDER BY created_at DESC"
            );
            sqlx::query_as::<_, Evidence>(sqlx::AssertSqlSafe(sql))
                .bind(&input.workspace_id)
                .bind(task_id)
                .fetch_all(pool)
                .await?
        }
        (None, Some(observation_id)) => {
            let sql = format!(
                "SELECT {EVIDENCE_COLS} FROM evidence
                 WHERE workspace_id = ? AND observation_id = ? ORDER BY created_at DESC"
            );
            sqlx::query_as::<_, Evidence>(sqlx::AssertSqlSafe(sql))
                .bind(&input.workspace_id)
                .bind(observation_id)
                .fetch_all(pool)
                .await?
        }
        (None, None) => {
            let sql = format!(
                "SELECT {EVIDENCE_COLS} FROM evidence
                 WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 500"
            );
            sqlx::query_as::<_, Evidence>(sqlx::AssertSqlSafe(sql))
                .bind(&input.workspace_id)
                .fetch_all(pool)
                .await?
        }
    };
    Ok(rows)
}

pub async fn evidence_create(
    pool: &SqlitePool,
    attachments_dir: &Path,
    input: CreateEvidenceInput,
) -> Result<Evidence, AppError> {
    validate_evidence_target(
        pool,
        &input.workspace_id,
        input.task_instance_id.as_deref(),
        input.observation_id.as_deref(),
    )
    .await?;
    let original_name = safe_attachment_name(input.original_name)?;
    let mime_type = required(input.mime_type, "evidence MIME type")?;
    if input.content.is_empty() {
        return Err(AppError::InvalidInput(
            "evidence content cannot be empty".to_owned(),
        ));
    }
    let sha256 = attachment_digest(&input.content);
    let workspace_dir = attachments_dir.join(&input.workspace_id);
    std::fs::create_dir_all(&workspace_dir).map_err(|error| AppError::Path(error.to_string()))?;
    let destination = workspace_dir.join(&sha256);
    let relative_path = format!("{}/{sha256}", input.workspace_id);
    let mut wrote_file = false;
    if !destination.exists() {
        let temporary = workspace_dir.join(format!(".tmp-{}", Uuid::new_v4()));
        std::fs::write(&temporary, &input.content)
            .map_err(|error| AppError::Path(error.to_string()))?;
        if let Err(error) = std::fs::rename(&temporary, &destination) {
            let _ = std::fs::remove_file(&temporary);
            return Err(AppError::Path(error.to_string()));
        }
        wrote_file = true;
    }
    let id = Uuid::new_v4().to_string();
    let created_at = Utc::now().to_rfc3339();
    let title = Some(original_name.clone());
    let size_bytes = input.content.len() as i64;
    let result = sqlx::query(
        "INSERT INTO evidence
         (id, workspace_id, task_instance_id, observation_id, evidence_kind, title, url,
          text_content, sha256, relative_path, original_name, mime_type, size_bytes, created_at)
         VALUES (?, ?, ?, ?, 'file', ?, NULL, NULL, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&input.workspace_id)
    .bind(&input.task_instance_id)
    .bind(&input.observation_id)
    .bind(&title)
    .bind(&sha256)
    .bind(&relative_path)
    .bind(&original_name)
    .bind(&mime_type)
    .bind(size_bytes)
    .bind(&created_at)
    .execute(pool)
    .await;
    if let Err(error) = result {
        if wrote_file {
            let _ = std::fs::remove_file(&destination);
        }
        return Err(AppError::Database(error));
    }
    Ok(Evidence {
        id,
        workspace_id: input.workspace_id,
        task_instance_id: input.task_instance_id,
        observation_id: input.observation_id,
        evidence_kind: "file".to_owned(),
        title,
        url: None,
        text_content: None,
        sha256: Some(sha256),
        relative_path: Some(relative_path),
        original_name,
        mime_type,
        size_bytes,
        created_at,
    })
}

pub async fn evidence_create_link(
    pool: &SqlitePool,
    input: CreateLinkEvidenceInput,
) -> Result<Evidence, AppError> {
    validate_evidence_target(
        pool,
        &input.workspace_id,
        input.task_instance_id.as_deref(),
        input.observation_id.as_deref(),
    )
    .await?;
    let url = validate_evidence_url(input.url)?;
    let title_text = normalize_optional(input.title).unwrap_or_else(|| url.clone());
    let id = Uuid::new_v4().to_string();
    let created_at = Utc::now().to_rfc3339();
    let size_bytes = url.len() as i64;
    sqlx::query(
        "INSERT INTO evidence
         (id, workspace_id, task_instance_id, observation_id, evidence_kind, title, url,
          text_content, sha256, relative_path, original_name, mime_type, size_bytes, created_at)
         VALUES (?, ?, ?, ?, 'link', ?, ?, NULL, NULL, NULL, ?, 'text/uri-list', ?, ?)",
    )
    .bind(&id)
    .bind(&input.workspace_id)
    .bind(&input.task_instance_id)
    .bind(&input.observation_id)
    .bind(&title_text)
    .bind(&url)
    .bind(&title_text)
    .bind(size_bytes)
    .bind(&created_at)
    .execute(pool)
    .await?;
    Ok(Evidence {
        id,
        workspace_id: input.workspace_id,
        task_instance_id: input.task_instance_id,
        observation_id: input.observation_id,
        evidence_kind: "link".to_owned(),
        title: Some(title_text.clone()),
        url: Some(url),
        text_content: None,
        sha256: None,
        relative_path: None,
        original_name: title_text,
        mime_type: "text/uri-list".to_owned(),
        size_bytes,
        created_at,
    })
}

pub async fn evidence_create_text(
    pool: &SqlitePool,
    input: CreateTextEvidenceInput,
) -> Result<Evidence, AppError> {
    validate_evidence_target(
        pool,
        &input.workspace_id,
        input.task_instance_id.as_deref(),
        input.observation_id.as_deref(),
    )
    .await?;
    let title_text = required(input.title, "evidence title")?;
    let text_content = required(input.text_content, "evidence text")?;
    let id = Uuid::new_v4().to_string();
    let created_at = Utc::now().to_rfc3339();
    let size_bytes = text_content.len() as i64;
    sqlx::query(
        "INSERT INTO evidence
         (id, workspace_id, task_instance_id, observation_id, evidence_kind, title, url,
          text_content, sha256, relative_path, original_name, mime_type, size_bytes, created_at)
         VALUES (?, ?, ?, ?, 'text', ?, NULL, ?, NULL, NULL, ?, 'text/plain', ?, ?)",
    )
    .bind(&id)
    .bind(&input.workspace_id)
    .bind(&input.task_instance_id)
    .bind(&input.observation_id)
    .bind(&title_text)
    .bind(&text_content)
    .bind(&title_text)
    .bind(size_bytes)
    .bind(&created_at)
    .execute(pool)
    .await?;
    Ok(Evidence {
        id,
        workspace_id: input.workspace_id,
        task_instance_id: input.task_instance_id,
        observation_id: input.observation_id,
        evidence_kind: "text".to_owned(),
        title: Some(title_text.clone()),
        url: None,
        text_content: Some(text_content),
        sha256: None,
        relative_path: None,
        original_name: title_text,
        mime_type: "text/plain".to_owned(),
        size_bytes,
        created_at,
    })
}

pub async fn evidence_read(
    pool: &SqlitePool,
    attachments_dir: &Path,
    input: WorkspaceResourceInput,
) -> Result<EvidenceContent, AppError> {
    let sql = format!("SELECT {EVIDENCE_COLS} FROM evidence WHERE id = ? AND workspace_id = ?");
    let item = sqlx::query_as::<_, Evidence>(sqlx::AssertSqlSafe(sql))
        .bind(&input.id)
        .bind(&input.workspace_id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::not_found("evidence", &input.id))?;

    match item.evidence_kind.as_str() {
        "link" => Ok(EvidenceContent {
            id: item.id,
            evidence_kind: item.evidence_kind,
            title: item.title,
            url: item.url.clone(),
            original_name: item.original_name,
            mime_type: item.mime_type,
            sha256: None,
            verified: true,
            content_base64: String::new(),
            text_preview: item.url,
        }),
        "text" => Ok(EvidenceContent {
            id: item.id,
            evidence_kind: item.evidence_kind,
            title: item.title,
            url: None,
            original_name: item.original_name,
            mime_type: item.mime_type,
            sha256: None,
            verified: true,
            content_base64: String::new(),
            text_preview: item.text_content,
        }),
        _ => {
            let rel = item
                .relative_path
                .as_deref()
                .ok_or_else(|| AppError::not_found("attachment", &item.original_name))?;
            let expected_sha = item
                .sha256
                .clone()
                .ok_or_else(|| AppError::not_found("attachment", &item.original_name))?;
            let file_path = attachments_dir.join(rel);
            if !file_path.is_file() {
                return Err(AppError::not_found("attachment", &item.original_name));
            }
            let bytes = std::fs::read(&file_path).map_err(|err| AppError::Path(err.to_string()))?;
            let actual_digest = attachment_digest(&bytes);
            let verified = actual_digest == expected_sha && bytes.len() as i64 == item.size_bytes;
            let text_preview = if item.mime_type.starts_with("text/")
                || item.mime_type == "application/json"
                || item.mime_type == "application/xml"
            {
                String::from_utf8(bytes.iter().copied().take(32_768).collect()).ok()
            } else {
                None
            };

            Ok(EvidenceContent {
                id: item.id,
                evidence_kind: item.evidence_kind,
                title: item.title,
                url: None,
                original_name: item.original_name,
                mime_type: item.mime_type,
                sha256: Some(expected_sha),
                verified,
                content_base64: BASE64.encode(&bytes),
                text_preview,
            })
        }
    }
}

pub async fn evidence_verify(
    pool: &SqlitePool,
    attachments_dir: &Path,
    input: WorkspaceIdInput,
) -> Result<EvidenceVerificationReport, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let sql = format!(
        "SELECT {EVIDENCE_COLS} FROM evidence WHERE workspace_id = ? AND evidence_kind = 'file'"
    );
    let items = sqlx::query_as::<_, Evidence>(sqlx::AssertSqlSafe(sql))
        .bind(&input.workspace_id)
        .fetch_all(pool)
        .await?;

    let mut valid_count = 0i64;
    let mut missing_count = 0i64;
    let mut corrupted_count = 0i64;
    let mut issues = Vec::new();
    for item in &items {
        let Some(rel) = item.relative_path.as_deref() else {
            missing_count += 1;
            issues.push(format!("Missing attachment path: {}", item.original_name));
            continue;
        };
        let path = attachments_dir.join(rel);
        if !path.is_file() {
            missing_count += 1;
            issues.push(format!("Missing attachment file: {}", item.original_name));
            continue;
        }
        let bytes = std::fs::read(&path).map_err(|err| AppError::Path(err.to_string()))?;
        if Some(attachment_digest(&bytes)) != item.sha256 || bytes.len() as i64 != item.size_bytes {
            corrupted_count += 1;
            issues.push(format!(
                "Checksum or size mismatch for {}",
                item.original_name
            ));
        } else {
            valid_count += 1;
        }
    }
    Ok(EvidenceVerificationReport {
        checked_count: items.len() as i64,
        valid_count,
        missing_count,
        corrupted_count,
        issues,
    })
}
