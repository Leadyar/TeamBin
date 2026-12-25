//! Post-mortems: a meeting note (kind `meeting`) plus structured sections.
//! The note keeps the topic, the date held and the calendar link; action
//! items are the note's follow-ups, so they show up in Follow-ups. An action
//! can become a task instead: its follow-up is closed and points to the task.

use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, SqlitePool};

use crate::application::meetings::{self, MeetingNote, MeetingNoteSaveInput};
use crate::application::workspace::{ensure_person, ensure_workspace};
use crate::domain::types::{WorkspaceIdInput, WorkspaceResourceInput};
use crate::domain::{normalize_optional, parse_due_at};
use crate::error::AppError;

const STATUSES: [&str; 3] = ["draft", "in_review", "final"];
const SEVERITIES: [&str; 4] = ["critical", "high", "medium", "low"];

/// One line of the incident timeline.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TimelineEntry {
    #[serde(default)]
    pub at: Option<String>,
    #[serde(default)]
    pub text: String,
}

/// A piece of documentation: a link, or an item of the Documents library.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DocumentRef {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub document_id: Option<String>,
}

/// The sections of a post-mortem.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct PostMortemSections {
    pub status: String,
    pub severity: Option<String>,
    pub facilitator_person_id: Option<String>,
    pub participant_ids: Vec<String>,
    /// People outside the workspace, free text.
    pub guests: String,
    /// Affected services, systems or customers.
    pub affected: String,
    pub started_at: Option<String>,
    pub detected_at: Option<String>,
    pub resolved_at: Option<String>,
    pub summary: String,
    pub impact: String,
    pub issues: String,
    pub timeline: Vec<TimelineEntry>,
    pub detection: String,
    pub response: String,
    pub root_causes: String,
    pub contributing_factors: String,
    pub went_well: String,
    pub went_wrong: String,
    pub lucky: String,
    pub documents: Vec<DocumentRef>,
    pub lessons: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PostMortem {
    pub note: MeetingNote,
    #[serde(flatten)]
    pub sections: PostMortemSections,
    pub updated_at: String,
}

/// A row of the post-mortem list.
#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct PostMortemSummary {
    pub id: String,
    pub title: String,
    pub held_at: String,
    pub status: String,
    pub severity: Option<String>,
    pub affected: String,
    pub started_at: Option<String>,
    pub resolved_at: Option<String>,
    pub action_item_count: i64,
    pub open_action_item_count: i64,
    pub updated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PostMortemSaveInput {
    pub workspace_id: String,
    /// Updates this post-mortem when set, otherwise creates one.
    #[serde(default)]
    pub id: Option<String>,
    /// The meeting topic.
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub held_at: Option<String>,
    #[serde(default)]
    pub calendar_event_id: Option<String>,
    /// Anything else said in the meeting.
    #[serde(default)]
    pub notes: String,
    #[serde(flatten)]
    pub sections: PostMortemSections,
}

#[derive(FromRow)]
struct SectionsRow {
    status: String,
    severity: Option<String>,
    facilitator_person_id: Option<String>,
    participant_ids: String,
    guests: String,
    affected: String,
    started_at: Option<String>,
    detected_at: Option<String>,
    resolved_at: Option<String>,
    summary: String,
    impact: String,
    issues: String,
    timeline: String,
    detection: String,
    response: String,
    root_causes: String,
    contributing_factors: String,
    went_well: String,
    went_wrong: String,
    lucky: String,
    documents: String,
    lessons: String,
    updated_at: String,
}

impl SectionsRow {
    /// Lists that fail to parse (a newer peer's shape) read as empty.
    fn into_parts(self) -> (PostMortemSections, String) {
        (
            PostMortemSections {
                status: self.status,
                severity: self.severity,
                facilitator_person_id: self.facilitator_person_id,
                participant_ids: serde_json::from_str(&self.participant_ids).unwrap_or_default(),
                guests: self.guests,
                affected: self.affected,
                started_at: self.started_at,
                detected_at: self.detected_at,
                resolved_at: self.resolved_at,
                summary: self.summary,
                impact: self.impact,
                issues: self.issues,
                timeline: serde_json::from_str(&self.timeline).unwrap_or_default(),
                detection: self.detection,
                response: self.response,
                root_causes: self.root_causes,
                contributing_factors: self.contributing_factors,
                went_well: self.went_well,
                went_wrong: self.went_wrong,
                lucky: self.lucky,
                documents: serde_json::from_str(&self.documents).unwrap_or_default(),
                lessons: self.lessons,
            },
            self.updated_at,
        )
    }
}

/// Serializes a list column; plain data, so it cannot fail.
fn json<T: Serialize>(value: &T) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| "[]".to_owned())
}

fn optional_time(value: Option<String>) -> Result<Option<String>, AppError> {
    match normalize_optional(value) {
        Some(raw) => parse_due_at(&raw)
            .map(|at| Some(at.to_rfc3339()))
            .map_err(|_| AppError::invalid("errors.invalid.postMortemTime")),
        None => Ok(None),
    }
}

/// Checks and tidies the sections: known status and severity, people of the
/// workspace, valid times, and no empty timeline or documentation rows.
async fn clean(
    pool: &SqlitePool,
    workspace_id: &str,
    sections: PostMortemSections,
) -> Result<PostMortemSections, AppError> {
    let status = match sections.status.trim() {
        "" => "draft".to_owned(),
        value if STATUSES.contains(&value) => value.to_owned(),
        _ => return Err(AppError::invalid("errors.invalid.postMortemStatus")),
    };
    let severity = match normalize_optional(sections.severity) {
        Some(value) if SEVERITIES.contains(&value.as_str()) => Some(value),
        Some(_) => return Err(AppError::invalid("errors.invalid.postMortemSeverity")),
        None => None,
    };
    let facilitator = normalize_optional(sections.facilitator_person_id);
    if let Some(person) = facilitator.as_deref() {
        ensure_person(pool, workspace_id, person).await?;
    }
    let mut participants: Vec<String> = Vec::new();
    for person in sections.participant_ids {
        let person = person.trim().to_owned();
        if person.is_empty() || participants.contains(&person) {
            continue;
        }
        ensure_person(pool, workspace_id, &person).await?;
        participants.push(person);
    }
    let mut timeline = Vec::new();
    for entry in sections.timeline {
        let text = entry.text.trim().to_owned();
        if text.is_empty() {
            continue;
        }
        timeline.push(TimelineEntry {
            at: optional_time(entry.at)?,
            text,
        });
    }
    let documents = sections
        .documents
        .into_iter()
        .map(|doc| DocumentRef {
            title: doc.title.trim().to_owned(),
            url: normalize_optional(doc.url),
            document_id: normalize_optional(doc.document_id),
        })
        .filter(|doc| !doc.title.is_empty() || doc.url.is_some() || doc.document_id.is_some())
        .collect();
    let text = |value: String| value.trim().to_owned();
    Ok(PostMortemSections {
        status,
        severity,
        facilitator_person_id: facilitator,
        participant_ids: participants,
        guests: text(sections.guests),
        affected: text(sections.affected),
        started_at: optional_time(sections.started_at)?,
        detected_at: optional_time(sections.detected_at)?,
        resolved_at: optional_time(sections.resolved_at)?,
        summary: text(sections.summary),
        impact: text(sections.impact),
        issues: text(sections.issues),
        timeline,
        detection: text(sections.detection),
        response: text(sections.response),
        root_causes: text(sections.root_causes),
        contributing_factors: text(sections.contributing_factors),
        went_well: text(sections.went_well),
        went_wrong: text(sections.went_wrong),
        lucky: text(sections.lucky),
        documents,
        lessons: text(sections.lessons),
    })
}

async fn fetch_sections(
    pool: &SqlitePool,
    workspace_id: &str,
    id: &str,
) -> Result<Option<SectionsRow>, AppError> {
    Ok(sqlx::query_as::<_, SectionsRow>(
        "SELECT status, severity, facilitator_person_id, participant_ids, guests, affected,
                started_at, detected_at, resolved_at, summary, impact, issues, timeline,
                detection, response, root_causes, contributing_factors, went_well, went_wrong,
                lucky, documents, lessons, updated_at
         FROM post_mortems WHERE id = ? AND workspace_id = ?",
    )
    .bind(id)
    .bind(workspace_id)
    .fetch_optional(pool)
    .await?)
}

/// Post-mortems of a workspace, most recent first.
pub async fn post_mortem_list(
    pool: &SqlitePool,
    input: WorkspaceIdInput,
) -> Result<Vec<PostMortemSummary>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let sql = format!(
        "SELECT n.id, n.title, n.held_at, p.status, p.severity, p.affected, p.started_at,
                p.resolved_at, p.updated_at,
                (SELECT COUNT(*) FROM follow_up_actions f WHERE f.meeting_note_id = n.id)
                    AS action_item_count,
                {} AS open_action_item_count
         FROM post_mortems p JOIN meeting_notes n ON n.id = p.id
         WHERE p.workspace_id = ?
         ORDER BY n.held_at DESC, n.created_at DESC",
        meetings::open_action_item_count_sql()
    );
    Ok(
        sqlx::query_as::<_, PostMortemSummary>(sqlx::AssertSqlSafe(sql))
            .bind(&input.workspace_id)
            .fetch_all(pool)
            .await?,
    )
}

pub async fn post_mortem_get(
    pool: &SqlitePool,
    input: WorkspaceResourceInput,
) -> Result<PostMortem, AppError> {
    let row = fetch_sections(pool, &input.workspace_id, &input.id)
        .await?
        .ok_or_else(|| AppError::not_found("post-mortem", &input.id))?;
    let note = meetings::meeting_note_get(pool, input).await?;
    let (sections, updated_at) = row.into_parts();
    Ok(PostMortem {
        note,
        sections,
        updated_at,
    })
}

/// Creates or updates a post-mortem: its meeting note, then its sections.
/// The sections are checked before anything is written.
pub async fn post_mortem_save(
    pool: &SqlitePool,
    input: PostMortemSaveInput,
) -> Result<PostMortem, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let id = normalize_optional(input.id);
    if let Some(id) = id.as_deref() {
        if fetch_sections(pool, &input.workspace_id, id)
            .await?
            .is_none()
        {
            return Err(AppError::not_found("post-mortem", id));
        }
    }
    if normalize_optional(input.title.clone()).is_none() {
        return Err(AppError::required("meeting title"));
    }
    let sections = clean(pool, &input.workspace_id, input.sections).await?;
    let note = meetings::meeting_note_save(
        pool,
        MeetingNoteSaveInput {
            workspace_id: input.workspace_id.clone(),
            id,
            kind: "meeting".to_owned(),
            person_id: None,
            calendar_event_id: input.calendar_event_id,
            title: input.title,
            held_at: input.held_at,
            agenda: String::new(),
            notes: input.notes,
        },
    )
    .await?;
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO post_mortems (id, workspace_id, status, severity, facilitator_person_id,
                participant_ids, guests, affected, started_at, detected_at, resolved_at, summary,
                impact, issues, timeline, detection, response, root_causes, contributing_factors,
                went_well, went_wrong, lucky, documents, lessons, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET status = excluded.status, severity = excluded.severity,
                facilitator_person_id = excluded.facilitator_person_id,
                participant_ids = excluded.participant_ids, guests = excluded.guests,
                affected = excluded.affected, started_at = excluded.started_at,
                detected_at = excluded.detected_at, resolved_at = excluded.resolved_at,
                summary = excluded.summary, impact = excluded.impact, issues = excluded.issues,
                timeline = excluded.timeline, detection = excluded.detection,
                response = excluded.response, root_causes = excluded.root_causes,
                contributing_factors = excluded.contributing_factors,
                went_well = excluded.went_well, went_wrong = excluded.went_wrong,
                lucky = excluded.lucky, documents = excluded.documents,
                lessons = excluded.lessons, updated_at = excluded.updated_at",
    )
    .bind(&note.id)
    .bind(&input.workspace_id)
    .bind(&sections.status)
    .bind(&sections.severity)
    .bind(&sections.facilitator_person_id)
    .bind(json(&sections.participant_ids))
    .bind(&sections.guests)
    .bind(&sections.affected)
    .bind(&sections.started_at)
    .bind(&sections.detected_at)
    .bind(&sections.resolved_at)
    .bind(&sections.summary)
    .bind(&sections.impact)
    .bind(&sections.issues)
    .bind(json(&sections.timeline))
    .bind(&sections.detection)
    .bind(&sections.response)
    .bind(&sections.root_causes)
    .bind(&sections.contributing_factors)
    .bind(&sections.went_well)
    .bind(&sections.went_wrong)
    .bind(&sections.lucky)
    .bind(json(&sections.documents))
    .bind(&sections.lessons)
    .bind(&now)
    .execute(pool)
    .await?;
    post_mortem_get(
        pool,
        WorkspaceResourceInput {
            workspace_id: input.workspace_id,
            id: note.id,
        },
    )
    .await
}

/// The payload with the post-mortem's stored screenshots filled in, and their
/// bytes in the order the payload names them.
pub async fn pdf_inputs(
    pool: &SqlitePool,
    attachments_dir: &std::path::Path,
    workspace_id: &str,
    meeting_note_id: &str,
    mut payload: serde_json::Value,
) -> Result<(serde_json::Value, Vec<Vec<u8>>), AppError> {
    let images = crate::application::meeting_attachments::note_images(
        pool,
        attachments_dir,
        workspace_id,
        meeting_note_id,
    )
    .await?;
    if let Some(section) = payload.get_mut("screenshots") {
        section["items"] = images
            .iter()
            .enumerate()
            .map(|(index, (item, _))| {
                serde_json::json!({ "path": format!("/img/{index}"), "caption": item.caption })
            })
            .collect();
    }
    let mut bytes: Vec<Vec<u8>> = images.into_iter().map(|(_, bytes)| bytes).collect();

    // Library documents linked under "Available documentation": images are
    // printed in full, videos are marked as left out (a PDF cannot play them).
    let video_label = payload["documents"]["videoLabel"].clone();
    if let Some(rows) = payload["documents"]["rows"].as_array_mut() {
        for row in rows {
            let Some(document_id) = row["documentId"].as_str().map(str::to_owned) else {
                continue;
            };
            let mime: Option<Option<String>> = sqlx::query_scalar(
                "SELECT mime_type FROM document_items WHERE id = ? AND workspace_id = ?",
            )
            .bind(&document_id)
            .bind(workspace_id)
            .fetch_optional(pool)
            .await?;
            let mime = mime.flatten().unwrap_or_default();
            if mime.starts_with("video/") {
                row["note"] = video_label.clone();
            } else if mime.starts_with("image/") {
                let Ok(path) = crate::application::documents::library_file_path(
                    pool,
                    workspace_id,
                    &document_id,
                )
                .await
                else {
                    continue;
                };
                let Ok(image) = std::fs::read(&path) else {
                    continue;
                };
                if image.len() > crate::application::meeting_attachments::MAX_ATTACHMENT_BYTES {
                    continue;
                }
                row["image"] = serde_json::json!(format!("/img/{}", bytes.len()));
                bytes.push(image);
            }
        }
    }
    Ok((payload, bytes))
}
