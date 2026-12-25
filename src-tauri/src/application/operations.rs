use chrono::Utc;
use sqlx::{Sqlite, SqlitePool, Transaction};
use std::path::Path;
use uuid::Uuid;

use crate::application::workspace::{ensure_person, ensure_workspace};
use crate::domain::timezone::{next_due_at_in_timezone, period_bounds_in_timezone};
use crate::domain::types::{
    ChecklistInstance, ChecklistTemplate, CreateChecklistTemplateInput, CreateTaskJiraLinkInput,
    CreateTaskTemplateInput, DeleteTaskHistoryEventInput, DeleteTaskJiraLinkInput,
    GenerateChecklistInput, GenerateTasksInput, PostponeTaskInput, PostponementEvent,
    QuickCreateTaskInput, QuickCreatedTask, ReorderTasksInput, SetTaskExecutionStatusInput,
    SetTaskVerificationStatusInput, TaskEvent, TaskInput, TaskInstance, TaskJiraLink,
    TaskListInput, TaskRangeListInput, TaskTemplate, TaskTemplateUsage,
    TransitionTaskExecutionInput, UpdateChecklistTemplateInput, UpdateTaskInstanceMetaInput,
    UpdateTaskTemplateInput, WorkspaceIdInput, WorkspaceResourceInput,
};
use crate::domain::{
    importance_rank, normalize_optional, parse_due_at, required, validate_execution_transition,
    validate_importance, validate_outcome_visibility, validate_recurrence,
    validate_verification_transition,
};
use crate::error::AppError;

pub async fn ensure_checklist_template(
    pool: &SqlitePool,
    workspace_id: &str,
    checklist_id: &str,
) -> Result<(), AppError> {
    let exists = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM checklist_templates WHERE id = ? AND workspace_id = ?",
    )
    .bind(checklist_id)
    .bind(workspace_id)
    .fetch_one(pool)
    .await?;
    if exists == 0 {
        return Err(AppError::not_found("checklist template", checklist_id));
    }
    Ok(())
}

pub async fn ensure_task(
    pool: &SqlitePool,
    workspace_id: &str,
    task_id: &str,
) -> Result<(), AppError> {
    let exists = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM task_instances WHERE id = ? AND workspace_id = ?",
    )
    .bind(task_id)
    .bind(workspace_id)
    .fetch_one(pool)
    .await?;
    if exists == 0 {
        return Err(AppError::not_found("task", task_id));
    }
    Ok(())
}

/// Resolve the multi-assignee representation while keeping the legacy primary
/// assignee column in sync. An explicitly supplied empty list clears all
/// assignees; when the list is omitted, the legacy single id is preserved.
fn resolve_assignee_ids(
    legacy_id: Option<String>,
    ids: Option<Vec<String>>,
) -> (Option<String>, Vec<String>) {
    let raw_ids = ids.unwrap_or_else(|| legacy_id.clone().into_iter().collect());
    let mut resolved = Vec::with_capacity(raw_ids.len());
    for id in raw_ids {
        if !id.is_empty() && !resolved.contains(&id) {
            resolved.push(id);
        }
    }
    (resolved.first().cloned(), resolved)
}

fn decode_assignee_ids(raw: &str, legacy_id: Option<&str>) -> Vec<String> {
    crate::domain::decode_assignee_ids(raw, legacy_id)
}

async fn ensure_task_label_palette(
    tx: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    name: &str,
    created_at: &str,
) -> Result<(), AppError> {
    const PALETTE: [&str; 6] = [
        "#2563eb", "#7c3aed", "#db2777", "#ea580c", "#16a34a", "#0891b2",
    ];
    let label_id = Uuid::new_v4();
    let color = PALETTE[label_id.as_bytes()[0] as usize % PALETTE.len()];
    sqlx::query(
        "INSERT OR IGNORE INTO task_labels (id, workspace_id, name, color, created_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(label_id.to_string())
    .bind(workspace_id)
    .bind(name)
    .bind(color)
    .bind(created_at)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn append_task_event_with_metadata(
    tx: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    task_instance_id: &str,
    event_type: &str,
    from_execution_status: Option<&str>,
    to_execution_status: Option<&str>,
    from_verification_status: Option<&str>,
    to_verification_status: Option<&str>,
    from_due_at: Option<&str>,
    to_due_at: Option<&str>,
    metadata_json: &str,
    occurred_at: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO task_events (
            id, workspace_id, task_instance_id, event_type,
            from_execution_status, to_execution_status,
            from_verification_status, to_verification_status,
            from_due_at, to_due_at, metadata_json, occurred_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(Uuid::new_v4().to_string())
    .bind(workspace_id)
    .bind(task_instance_id)
    .bind(event_type)
    .bind(from_execution_status)
    .bind(to_execution_status)
    .bind(from_verification_status)
    .bind(to_verification_status)
    .bind(from_due_at)
    .bind(to_due_at)
    .bind(metadata_json)
    .bind(occurred_at)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn append_task_event(
    tx: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    task_instance_id: &str,
    event_type: &str,
    from_execution_status: Option<&str>,
    to_execution_status: Option<&str>,
    from_verification_status: Option<&str>,
    to_verification_status: Option<&str>,
    from_due_at: Option<&str>,
    to_due_at: Option<&str>,
    occurred_at: &str,
) -> Result<(), AppError> {
    append_task_event_with_metadata(
        tx,
        workspace_id,
        task_instance_id,
        event_type,
        from_execution_status,
        to_execution_status,
        from_verification_status,
        to_verification_status,
        from_due_at,
        to_due_at,
        "{}",
        occurred_at,
    )
    .await
}

pub async fn checklist_template_list(
    pool: &SqlitePool,
    input: WorkspaceIdInput,
) -> Result<Vec<ChecklistTemplate>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    Ok(sqlx::query_as::<_, ChecklistTemplate>(
        "SELECT id, workspace_id, name, recurrence_type, recurrence_rule, active, created_at
         FROM checklist_templates WHERE workspace_id = ? ORDER BY name",
    )
    .bind(&input.workspace_id)
    .fetch_all(pool)
    .await?)
}

pub async fn checklist_template_create(
    pool: &SqlitePool,
    input: CreateChecklistTemplateInput,
) -> Result<ChecklistTemplate, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let name = required(input.name, "checklist name")?;
    let recurrence_rule = normalize_optional(input.recurrence_rule);
    validate_recurrence(&input.recurrence_type, recurrence_rule.as_deref())?;
    let id = Uuid::new_v4().to_string();
    let created_at = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO checklist_templates (id, workspace_id, name, recurrence_type, recurrence_rule, active, created_at)
         VALUES (?, ?, ?, ?, ?, 1, ?)",
    )
    .bind(&id)
    .bind(&input.workspace_id)
    .bind(&name)
    .bind(&input.recurrence_type)
    .bind(&recurrence_rule)
    .bind(&created_at)
    .execute(pool)
    .await?;
    Ok(ChecklistTemplate {
        id,
        workspace_id: input.workspace_id,
        name,
        recurrence_type: input.recurrence_type,
        recurrence_rule,
        active: 1,
        created_at,
    })
}

pub async fn checklist_template_update(
    pool: &SqlitePool,
    input: UpdateChecklistTemplateInput,
) -> Result<ChecklistTemplate, AppError> {
    let name = required(input.name, "checklist name")?;
    let recurrence_rule = normalize_optional(input.recurrence_rule);
    validate_recurrence(&input.recurrence_type, recurrence_rule.as_deref())?;
    let active = i64::from(input.active);
    let result = sqlx::query(
        "UPDATE checklist_templates
         SET name = ?, recurrence_type = ?, recurrence_rule = ?, active = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(&name)
    .bind(&input.recurrence_type)
    .bind(&recurrence_rule)
    .bind(active)
    .bind(Utc::now().to_rfc3339())
    .bind(&input.id)
    .bind(&input.workspace_id)
    .execute(pool)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("checklist template", &input.id));
    }
    sqlx::query_as::<_, ChecklistTemplate>(
        "SELECT id, workspace_id, name, recurrence_type, recurrence_rule, active, created_at
         FROM checklist_templates WHERE id = ?",
    )
    .bind(&input.id)
    .fetch_one(pool)
    .await
    .map_err(AppError::from)
}

pub async fn checklist_template_delete(
    pool: &SqlitePool,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    let result = sqlx::query("DELETE FROM checklist_templates WHERE id = ? AND workspace_id = ?")
        .bind(&input.id)
        .bind(&input.workspace_id)
        .execute(pool)
        .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("checklist template", &input.id));
    }
    Ok(())
}

pub async fn checklist_instance_list(
    pool: &SqlitePool,
    input: WorkspaceIdInput,
) -> Result<Vec<ChecklistInstance>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    Ok(sqlx::query_as::<_, ChecklistInstance>(
        "SELECT id, workspace_id, template_id, period_start, period_end, created_at
         FROM checklist_instances WHERE workspace_id = ? ORDER BY period_start DESC LIMIT 200",
    )
    .bind(&input.workspace_id)
    .fetch_all(pool)
    .await?)
}

pub async fn checklist_generate(
    pool: &SqlitePool,
    input: GenerateChecklistInput,
) -> Result<ChecklistInstance, AppError> {
    let workspace = ensure_workspace(pool, &input.workspace_id).await?;
    let template = sqlx::query_as::<_, ChecklistTemplate>(
        "SELECT id, workspace_id, name, recurrence_type, recurrence_rule, active, created_at
         FROM checklist_templates WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.template_id)
    .bind(&input.workspace_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("checklist template", &input.template_id))?;
    if template.active == 0 {
        return Err(AppError::InvalidInput(
            "cannot generate an instance for an inactive checklist template".to_owned(),
        ));
    }
    let (period_start, period_end) = period_bounds_in_timezone(
        &input.period_date_utc,
        &workspace.timezone,
        &template.recurrence_type,
        template.recurrence_rule.as_deref(),
    )?;

    if let Some(existing) = sqlx::query_as::<_, ChecklistInstance>(
        "SELECT id, workspace_id, template_id, period_start, period_end, created_at
         FROM checklist_instances WHERE template_id = ? AND period_start = ? AND workspace_id = ?",
    )
    .bind(&template.id)
    .bind(&period_start)
    .bind(&input.workspace_id)
    .fetch_optional(pool)
    .await?
    {
        return Ok(existing);
    }

    let task_templates = sqlx::query_as::<_, TaskTemplate>(
        "SELECT id, workspace_id, checklist_template_id, name, description, default_assignee_id,
                default_assignee_ids, recurrence_type, recurrence_rule, importance, outcome_visibility, created_at
         FROM task_templates WHERE workspace_id = ? AND checklist_template_id = ? ORDER BY name",
    )
    .bind(&input.workspace_id)
    .bind(&template.id)
    .fetch_all(pool)
    .await?;

    let mut tx = pool.begin().await?;
    let checklist_instance_id = Uuid::new_v4().to_string();
    let created_at = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO checklist_instances (id, workspace_id, template_id, period_start, period_end, created_at)
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(&checklist_instance_id)
    .bind(&input.workspace_id)
    .bind(&template.id)
    .bind(&period_start)
    .bind(&period_end)
    .bind(&created_at)
    .execute(&mut *tx)
    .await?;

    for task_template in task_templates {
        let task_id = Uuid::new_v4().to_string();
        let assignee_ids = decode_assignee_ids(
            &task_template.default_assignee_ids,
            task_template.default_assignee_id.as_deref(),
        );
        let assignee_id = assignee_ids.first().cloned();
        let assignee_ids_json =
            serde_json::to_string(&assignee_ids).unwrap_or_else(|_| "[]".to_owned());
        sqlx::query(
            "INSERT INTO task_instances
             (id, workspace_id, template_id, checklist_instance_id, assignee_id, assignee_ids, original_due_at,
              due_at, execution_status, verification_status, importance, outcome_visibility, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'unverified', ?, ?, ?)",
        )
        .bind(&task_id)
        .bind(&input.workspace_id)
        .bind(&task_template.id)
        .bind(&checklist_instance_id)
        .bind(&assignee_id)
        .bind(&assignee_ids_json)
        .bind(&period_end)
        .bind(&period_end)
        .bind(&task_template.importance)
        .bind(&task_template.outcome_visibility)
        .bind(&created_at)
        .execute(&mut *tx)
        .await?;
        append_task_event(
            &mut tx,
            &input.workspace_id,
            &task_id,
            "created",
            None,
            Some("pending"),
            None,
            Some("unverified"),
            None,
            Some(&period_end),
            &created_at,
        )
        .await?;
    }
    tx.commit().await?;
    Ok(ChecklistInstance {
        id: checklist_instance_id,
        workspace_id: input.workspace_id,
        template_id: template.id,
        period_start,
        period_end,
        created_at,
    })
}

pub async fn task_template_list(
    pool: &SqlitePool,
    input: WorkspaceIdInput,
) -> Result<Vec<TaskTemplate>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    Ok(sqlx::query_as::<_, TaskTemplate>(
        "SELECT id, workspace_id, checklist_template_id, name, description, default_assignee_id,
                default_assignee_ids, recurrence_type, recurrence_rule, importance, outcome_visibility, created_at
         FROM task_templates WHERE workspace_id = ? ORDER BY name",
    )
    .bind(&input.workspace_id)
    .fetch_all(pool)
    .await?)
}

/// Generated-task counts per template (templates with no tasks are omitted).
pub async fn task_template_usage(
    pool: &SqlitePool,
    input: WorkspaceIdInput,
) -> Result<Vec<TaskTemplateUsage>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    Ok(sqlx::query_as::<_, TaskTemplateUsage>(
        "SELECT template_id,
                COUNT(*) AS task_count,
                COALESCE(SUM(CASE WHEN execution_status IN ('pending', 'in_progress', 'ready_for_deploy')
                                  THEN 1 ELSE 0 END), 0) AS open_count,
                MAX(due_at) AS last_due_at
         FROM task_instances WHERE workspace_id = ?
         GROUP BY template_id",
    )
    .bind(&input.workspace_id)
    .fetch_all(pool)
    .await?)
}

pub async fn task_template_create(
    pool: &SqlitePool,
    input: CreateTaskTemplateInput,
) -> Result<TaskTemplate, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    if let Some(checklist_id) = input.checklist_template_id.as_deref() {
        ensure_checklist_template(pool, &input.workspace_id, checklist_id).await?;
    }
    let (default_assignee_id, default_assignee_ids) = resolve_assignee_ids(
        input.default_assignee_id.clone(),
        input.default_assignee_ids.clone(),
    );
    for person_id in &default_assignee_ids {
        ensure_person(pool, &input.workspace_id, person_id).await?;
    }
    let name = required(input.name, "task template name")?;
    let description = normalize_optional(input.description);
    let recurrence_rule = normalize_optional(input.recurrence_rule);
    validate_recurrence(&input.recurrence_type, recurrence_rule.as_deref())?;
    let importance = validate_importance(input.importance)?;
    let outcome_visibility = validate_outcome_visibility(input.outcome_visibility)?;
    let id = Uuid::new_v4().to_string();
    let created_at = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO task_templates
         (id, workspace_id, checklist_template_id, name, description, default_assignee_id, default_assignee_ids,
          recurrence_type, recurrence_rule, importance, outcome_visibility, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&input.workspace_id)
    .bind(&input.checklist_template_id)
    .bind(&name)
    .bind(&description)
    .bind(&default_assignee_id)
    .bind(serde_json::to_string(&default_assignee_ids).unwrap_or_else(|_| "[]".to_owned()))
    .bind(&input.recurrence_type)
    .bind(&recurrence_rule)
    .bind(&importance)
    .bind(&outcome_visibility)
    .bind(&created_at)
    .execute(pool)
    .await?;
    Ok(TaskTemplate {
        id,
        workspace_id: input.workspace_id,
        checklist_template_id: input.checklist_template_id,
        name,
        description,
        default_assignee_id,
        default_assignee_ids: serde_json::to_string(&default_assignee_ids)
            .unwrap_or_else(|_| "[]".to_owned()),
        recurrence_type: input.recurrence_type,
        recurrence_rule,
        importance,
        outcome_visibility,
        created_at,
    })
}

pub async fn task_template_update(
    pool: &SqlitePool,
    input: UpdateTaskTemplateInput,
) -> Result<TaskTemplate, AppError> {
    if let Some(checklist_id) = input.checklist_template_id.as_deref() {
        ensure_checklist_template(pool, &input.workspace_id, checklist_id).await?;
    }
    let (default_assignee_id, default_assignee_ids) = resolve_assignee_ids(
        input.default_assignee_id.clone(),
        input.default_assignee_ids.clone(),
    );
    for person_id in &default_assignee_ids {
        ensure_person(pool, &input.workspace_id, person_id).await?;
    }
    let name = required(input.name, "task template name")?;
    let description = normalize_optional(input.description);
    let recurrence_rule = normalize_optional(input.recurrence_rule);
    validate_recurrence(&input.recurrence_type, recurrence_rule.as_deref())?;
    let importance = validate_importance(input.importance)?;
    let outcome_visibility = validate_outcome_visibility(input.outcome_visibility)?;
    let result = sqlx::query(
        "UPDATE task_templates
         SET checklist_template_id = ?, name = ?, description = ?, default_assignee_id = ?, default_assignee_ids = ?,
             recurrence_type = ?, recurrence_rule = ?, importance = ?, outcome_visibility = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.checklist_template_id)
    .bind(&name)
    .bind(&description)
    .bind(&default_assignee_id)
    .bind(serde_json::to_string(&default_assignee_ids).unwrap_or_else(|_| "[]".to_owned()))
    .bind(&input.recurrence_type)
    .bind(&recurrence_rule)
    .bind(&importance)
    .bind(&outcome_visibility)
    .bind(Utc::now().to_rfc3339())
    .bind(&input.id)
    .bind(&input.workspace_id)
    .execute(pool)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("task template", &input.id));
    }
    sqlx::query_as::<_, TaskTemplate>(
        "SELECT id, workspace_id, checklist_template_id, name, description, default_assignee_id,
                default_assignee_ids, recurrence_type, recurrence_rule, importance, outcome_visibility, created_at
         FROM task_templates WHERE id = ?",
    )
    .bind(&input.id)
    .fetch_one(pool)
    .await
    .map_err(AppError::from)
}

pub async fn task_template_delete(
    pool: &SqlitePool,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    // Tasks keep their template (it holds their name), so a used template stays.
    let used: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM task_instances WHERE template_id = ? AND workspace_id = ?",
    )
    .bind(&input.id)
    .bind(&input.workspace_id)
    .fetch_one(pool)
    .await?;
    if used > 0 {
        return Err(AppError::invalid("errors.invalid.templateHasTasks"));
    }
    let result = sqlx::query("DELETE FROM task_templates WHERE id = ? AND workspace_id = ?")
        .bind(&input.id)
        .bind(&input.workspace_id)
        .execute(pool)
        .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("task template", &input.id));
    }
    Ok(())
}

pub async fn task_delete(
    pool: &SqlitePool,
    attachments_dir: &Path,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let mut tx = pool.begin().await?;

    // 1. Verify task exists and get template_id
    let task_row: Option<(String,)> =
        sqlx::query_as("SELECT template_id FROM task_instances WHERE id = ? AND workspace_id = ?")
            .bind(&input.id)
            .bind(&input.workspace_id)
            .fetch_optional(&mut *tx)
            .await?;

    let (template_id,) = match task_row {
        Some(row) => row,
        None => return Err(AppError::not_found("task", &input.id)),
    };

    // 2. Find all observations linked to this task
    let observation_rows: Vec<(String,)> = sqlx::query_as(
        "SELECT id FROM observations WHERE task_instance_id = ? AND workspace_id = ?",
    )
    .bind(&input.id)
    .bind(&input.workspace_id)
    .fetch_all(&mut *tx)
    .await?;

    let obs_ids: Vec<String> = observation_rows.into_iter().map(|(id,)| id).collect();

    // 3. Find file evidence for task and observations to track for disk removal
    let file_evidence_candidates: Vec<(Option<String>, Option<String>)> = if obs_ids.is_empty() {
        sqlx::query_as(
            "SELECT sha256, relative_path FROM evidence WHERE workspace_id = ? AND task_instance_id = ? AND evidence_kind = 'file'",
        )
        .bind(&input.workspace_id)
        .bind(&input.id)
        .fetch_all(&mut *tx)
        .await?
    } else {
        let mut query_str = "SELECT sha256, relative_path FROM evidence WHERE workspace_id = ? AND (task_instance_id = ?".to_string();
        for _ in 0..obs_ids.len() {
            query_str.push_str(" OR observation_id = ?");
        }
        query_str.push_str(") AND evidence_kind = 'file'");

        let mut q = sqlx::query_as(sqlx::AssertSqlSafe(query_str))
            .bind(&input.workspace_id)
            .bind(&input.id);
        for obs_id in &obs_ids {
            q = q.bind(obs_id);
        }
        q.fetch_all(&mut *tx).await?
    };

    // 4. Delete all evidence rows for task and observations
    if obs_ids.is_empty() {
        sqlx::query("DELETE FROM evidence WHERE workspace_id = ? AND task_instance_id = ?")
            .bind(&input.workspace_id)
            .bind(&input.id)
            .execute(&mut *tx)
            .await?;
    } else {
        let mut query_str =
            "DELETE FROM evidence WHERE workspace_id = ? AND (task_instance_id = ?".to_string();
        for _ in 0..obs_ids.len() {
            query_str.push_str(" OR observation_id = ?");
        }
        query_str.push(')');

        let mut q = sqlx::query(sqlx::AssertSqlSafe(query_str))
            .bind(&input.workspace_id)
            .bind(&input.id);
        for obs_id in &obs_ids {
            q = q.bind(obs_id);
        }
        q.execute(&mut *tx).await?;
    }

    // 5. Delete observations for this task
    sqlx::query("DELETE FROM observations WHERE task_instance_id = ? AND workspace_id = ?")
        .bind(&input.id)
        .bind(&input.workspace_id)
        .execute(&mut *tx)
        .await?;

    // 6. Delete reviews for this task
    sqlx::query("DELETE FROM reviews WHERE task_instance_id = ? AND workspace_id = ?")
        .bind(&input.id)
        .bind(&input.workspace_id)
        .execute(&mut *tx)
        .await?;

    // 7. Delete postponement events for this task
    sqlx::query("DELETE FROM postponement_events WHERE task_instance_id = ? AND workspace_id = ?")
        .bind(&input.id)
        .bind(&input.workspace_id)
        .execute(&mut *tx)
        .await?;

    // 8. Delete task events for this task
    sqlx::query("DELETE FROM task_events WHERE task_instance_id = ? AND workspace_id = ?")
        .bind(&input.id)
        .bind(&input.workspace_id)
        .execute(&mut *tx)
        .await?;

    // 9. Delete Jira links for this task
    sqlx::query("DELETE FROM task_jira_links WHERE task_instance_id = ? AND workspace_id = ?")
        .bind(&input.id)
        .bind(&input.workspace_id)
        .execute(&mut *tx)
        .await?;

    // 10. Unlink any calendar events
    sqlx::query(
        "UPDATE calendar_events SET linked_task_id = NULL WHERE linked_task_id = ? AND workspace_id = ?",
    )
    .bind(&input.id)
    .bind(&input.workspace_id)
    .execute(&mut *tx)
    .await?;

    // 11. A post-mortem action that became this task is a follow-up again when
    // the task was not finished; otherwise it would read as done.
    sqlx::query(
        "UPDATE follow_up_actions
         SET status = 'open', completed_at = NULL, resulting_task_instance_id = NULL, updated_at = ?
         WHERE resulting_task_instance_id = ? AND workspace_id = ?
           AND status = 'completed' AND resolution_notes IS NULL
           AND meeting_note_id IN (SELECT id FROM post_mortems)
           AND EXISTS (SELECT 1 FROM task_instances t WHERE t.id = resulting_task_instance_id
                       AND t.execution_status NOT IN ('completed', 'cancelled'))",
    )
    .bind(Utc::now().to_rfc3339())
    .bind(&input.id)
    .bind(&input.workspace_id)
    .execute(&mut *tx)
    .await?;

    // 12. Delete the task instance itself
    let result = sqlx::query("DELETE FROM task_instances WHERE id = ? AND workspace_id = ?")
        .bind(&input.id)
        .bind(&input.workspace_id)
        .execute(&mut *tx)
        .await?;

    if result.rows_affected() == 0 {
        return Err(AppError::not_found("task", &input.id));
    }

    // 13. Delete one_time template if no other task instances use it
    let template_usage: (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM task_instances WHERE template_id = ?")
            .bind(&template_id)
            .fetch_one(&mut *tx)
            .await?;

    if template_usage.0 == 0 {
        sqlx::query(
            "DELETE FROM task_templates WHERE id = ? AND workspace_id = ? AND recurrence_type = 'one_time'",
        )
        .bind(&template_id)
        .bind(&input.workspace_id)
        .execute(&mut *tx)
        .await?;
    }

    // 14. Determine physical files that are no longer referenced by any evidence in this workspace
    let mut files_to_remove = Vec::new();
    for (sha, rel) in file_evidence_candidates {
        if let (Some(sha), Some(rel)) = (sha, rel) {
            let remaining: (i64,) = sqlx::query_as(
                "SELECT COUNT(*) FROM evidence WHERE workspace_id = ? AND sha256 = ?",
            )
            .bind(&input.workspace_id)
            .bind(&sha)
            .fetch_one(&mut *tx)
            .await?;

            if remaining.0 == 0 {
                files_to_remove.push(attachments_dir.join(rel));
            }
        }
    }

    // 14. Commit transaction
    tx.commit().await?;

    // 15. Physically remove unreferenced files on disk
    for path in files_to_remove {
        if path.is_file() {
            let _ = std::fs::remove_file(path);
        }
    }

    Ok(())
}

pub async fn task_list(
    pool: &SqlitePool,
    input: TaskListInput,
) -> Result<Vec<TaskInstance>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let limit = input.limit.unwrap_or(500).clamp(1, 1000);
    let offset = input.offset.unwrap_or(0).max(0);
    Ok(sqlx::query_as::<_, TaskInstance>(
        "SELECT id, workspace_id, template_id, checklist_instance_id, assignee_id, assignee_ids, labels_json,
                start_at, original_due_at, due_at, deadline_at, completed_at, execution_status, verification_status,
                importance, outcome_visibility, sort_order, created_at,
                (SELECT occurred_at FROM task_events WHERE task_instance_id = task_instances.id AND to_execution_status = 'ready_for_deploy' ORDER BY occurred_at ASC LIMIT 1) AS ready_at
         FROM task_instances
         WHERE workspace_id = ?
           AND (? IS NULL OR execution_status = ?)
           AND (? IS NULL OR verification_status = ?)
           AND (? IS NULL OR assignee_id = ? OR EXISTS (
                SELECT 1 FROM json_each(task_instances.assignee_ids)
                WHERE json_each.value = ?
           ))
         ORDER BY sort_order ASC, due_at ASC, id ASC
         LIMIT ? OFFSET ?",
    )
    .bind(&input.workspace_id)
    .bind(&input.execution_status)
    .bind(&input.execution_status)
    .bind(&input.verification_status)
    .bind(&input.verification_status)
    .bind(&input.assignee_id)
    .bind(&input.assignee_id)
    .bind(&input.assignee_id)
    .bind(limit)
    .bind(offset)
    .fetch_all(pool)
    .await?)
}

pub async fn task_label_list(
    pool: &SqlitePool,
    workspace_id: &str,
) -> Result<Vec<crate::domain::types::TaskLabel>, AppError> {
    ensure_workspace(pool, workspace_id).await?;
    Ok(sqlx::query_as("SELECT l.id, l.workspace_id, l.name, l.color, l.created_at, (SELECT COUNT(*) FROM task_instances t WHERE t.workspace_id = l.workspace_id AND EXISTS (SELECT 1 FROM json_each(t.labels_json) WHERE json_each.value = l.name)) AS assigned_task_count FROM task_labels l WHERE l.workspace_id = ? ORDER BY l.name")
        .bind(workspace_id).fetch_all(pool).await?)
}

pub async fn task_label_create(
    pool: &SqlitePool,
    input: crate::domain::types::TaskLabelInput,
) -> Result<crate::domain::types::TaskLabel, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let name = input.name.trim();
    if name.is_empty() {
        return Err(AppError::invalid("errors.invalid.labelNameRequired"));
    }
    let id = uuid::Uuid::new_v4().to_string();
    let created_at = Utc::now().to_rfc3339();
    let color = input.color.unwrap_or_else(|| "#2563eb".into());
    sqlx::query("INSERT INTO task_labels (id, workspace_id, name, color, created_at) VALUES (?, ?, ?, ?, ?)")
        .bind(&id).bind(&input.workspace_id).bind(name).bind(&color).bind(&created_at).execute(pool).await?;
    Ok(crate::domain::types::TaskLabel {
        id,
        workspace_id: input.workspace_id,
        name: name.into(),
        color,
        created_at,
        assigned_task_count: 0,
    })
}

pub async fn task_label_update(
    pool: &SqlitePool,
    input: crate::domain::types::TaskLabelUpdateInput,
) -> Result<crate::domain::types::TaskLabel, AppError> {
    let name = input.name.trim();
    if name.is_empty() {
        return Err(AppError::invalid("errors.invalid.labelNameRequired"));
    }
    sqlx::query("UPDATE task_labels SET name = ?, color = ? WHERE id = ? AND workspace_id = ?")
        .bind(name)
        .bind(&input.color)
        .bind(&input.id)
        .bind(&input.workspace_id)
        .execute(pool)
        .await?;
    sqlx::query_as("SELECT l.id, l.workspace_id, l.name, l.color, l.created_at, (SELECT COUNT(*) FROM task_instances t WHERE t.workspace_id = l.workspace_id AND EXISTS (SELECT 1 FROM json_each(t.labels_json) WHERE json_each.value = l.name)) AS assigned_task_count FROM task_labels l WHERE l.id = ? AND l.workspace_id = ?")
        .bind(&input.id).bind(&input.workspace_id).fetch_optional(pool).await?.ok_or_else(|| AppError::not_found("task label", &input.id))
}

pub async fn task_label_delete(
    pool: &SqlitePool,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    sqlx::query("DELETE FROM task_labels WHERE id = ? AND workspace_id = ?")
        .bind(&input.id)
        .bind(&input.workspace_id)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn task_list_range(
    pool: &SqlitePool,
    input: TaskRangeListInput,
) -> Result<Vec<TaskInstance>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let min_rank = match input.min_importance.as_deref() {
        Some(level) => importance_rank(&validate_importance(Some(level.to_owned()))?),
        None => 1,
    };
    let include_completed = input.include_completed.unwrap_or(true);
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
    let rows = sqlx::query_as::<_, TaskInstance>(
        "SELECT id, workspace_id, template_id, checklist_instance_id, assignee_id, assignee_ids, labels_json,
                start_at, original_due_at, due_at, deadline_at, completed_at, execution_status, verification_status,
                importance, outcome_visibility, sort_order, created_at,
                (SELECT occurred_at FROM task_events WHERE task_instance_id = task_instances.id AND to_execution_status = 'ready_for_deploy' ORDER BY occurred_at ASC LIMIT 1) AS ready_at
         FROM task_instances
         WHERE workspace_id = ?
           AND (? IS NULL OR COALESCE(NULLIF(due_at, ''), created_at) >= ?)
           AND (? IS NULL OR COALESCE(NULLIF(due_at, ''), created_at) < ?)
           AND (? IS NULL OR assignee_id = ? OR EXISTS (
                SELECT 1 FROM json_each(task_instances.assignee_ids)
                WHERE json_each.value = ?
           ))
           AND (? = 1 OR execution_status NOT IN ('completed', 'cancelled'))
         ORDER BY sort_order ASC, due_at DESC, id ASC
         LIMIT 1000",
    )
    .bind(&input.workspace_id)
    .bind(&start_utc)
    .bind(&start_utc)
    .bind(&end_utc)
    .bind(&end_utc)
    .bind(&input.assignee_id)
    .bind(&input.assignee_id)
    .bind(&input.assignee_id)
    .bind(if include_completed { 1i64 } else { 0i64 })
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .filter(|task| importance_rank(&task.importance) >= min_rank)
        .collect())
}

pub async fn quick_create_task(
    pool: &SqlitePool,
    input: QuickCreateTaskInput,
) -> Result<QuickCreatedTask, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    if let Some(checklist_id) = input.checklist_template_id.as_deref() {
        ensure_checklist_template(pool, &input.workspace_id, checklist_id).await?;
    }
    let assignee_ids = input.assignee_ids.unwrap_or_else(|| {
        if let Some(ref aid) = input.assignee_id {
            vec![aid.clone()]
        } else {
            vec![]
        }
    });
    for person_id in &assignee_ids {
        ensure_person(pool, &input.workspace_id, person_id).await?;
    }
    let assignee_id = assignee_ids.first().cloned().or(input.assignee_id);
    let assignee_ids_json =
        serde_json::to_string(&assignee_ids).unwrap_or_else(|_| "[]".to_owned());

    let name = required(input.name, "task name")?;
    let description = normalize_optional(input.description);
    let due_at = parse_due_at(&input.due_at)?.to_rfc3339();
    let deadline_at = input
        .deadline_at
        .as_deref()
        .map(parse_due_at)
        .transpose()?
        .map(|dt| dt.to_rfc3339());
    let execution_status = match input.execution_status.as_deref() {
        Some(status) => {
            if status != "pending"
                && status != "in_progress"
                && status != "ready_for_deploy"
                && status != "completed"
            {
                return Err(AppError::InvalidInput(format!(
                    "unsupported initial execution status: {status}"
                )));
            }
            status.to_owned()
        }
        None => "pending".to_owned(),
    };
    let importance = validate_importance(input.importance)?;
    let outcome_visibility = validate_outcome_visibility(input.outcome_visibility)?;
    let created_at = if let Some(ref cat) = input.created_at {
        parse_due_at(cat)?.to_rfc3339()
    } else {
        Utc::now().to_rfc3339()
    };

    let start_at = if let Some(ref sat) = input.start_at {
        Some(parse_due_at(sat)?.to_rfc3339())
    } else if execution_status == "in_progress"
        || execution_status == "ready_for_deploy"
        || execution_status == "completed"
    {
        Some(created_at.clone())
    } else {
        None
    };
    let ready_at = if execution_status == "ready_for_deploy" || execution_status == "completed" {
        input
            .ready_at
            .as_deref()
            .map(parse_due_at)
            .transpose()?
            .map(|dt| dt.to_rfc3339())
            .or_else(|| start_at.clone())
    } else {
        None
    };

    let completed_at = if execution_status == "completed" {
        if let Some(ref cat) = input.completed_at {
            Some(parse_due_at(cat)?.to_rfc3339())
        } else {
            Some(created_at.clone())
        }
    } else {
        None
    };

    let ordered_times = [
        Some(created_at.clone()),
        start_at.clone(),
        ready_at.clone(),
        completed_at.clone(),
    ];
    let mut previous_time = None;
    for value in ordered_times.into_iter().flatten() {
        let parsed = parse_due_at(&value)?;
        if let Some(previous) = previous_time {
            if parsed < previous {
                return Err(AppError::InvalidInput(
                    "task timestamps must be in increasing order".to_owned(),
                ));
            }
        }
        previous_time = Some(parsed);
    }

    let template_id = Uuid::new_v4().to_string();
    let task_id = Uuid::new_v4().to_string();
    let label_name = input
        .labels
        .as_ref()
        .and_then(|labels| {
            labels
                .iter()
                .map(|label| label.trim())
                .find(|label| !label.is_empty())
        })
        .map(str::to_owned);
    let labels_json = serde_json::to_string(&label_name.iter().collect::<Vec<_>>())
        .unwrap_or_else(|_| "[]".to_owned());

    let mut tx = pool.begin().await?;
    sqlx::query(
        "INSERT INTO task_templates
         (id, workspace_id, checklist_template_id, name, description, default_assignee_id, default_assignee_ids,
          recurrence_type, recurrence_rule, importance, outcome_visibility, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'one_time', NULL, ?, ?, ?)",
    )
    .bind(&template_id)
    .bind(&input.workspace_id)
    .bind(&input.checklist_template_id)
    .bind(&name)
    .bind(&description)
    .bind(&assignee_id)
    .bind(&assignee_ids_json)
    .bind(&importance)
    .bind(&outcome_visibility)
    .bind(&created_at)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO task_instances
         (id, workspace_id, template_id, checklist_instance_id, assignee_id, assignee_ids, labels_json, start_at, completed_at, original_due_at,
          due_at, deadline_at, execution_status, verification_status, importance, outcome_visibility, created_at)
         VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unverified', ?, ?, ?)",
    )
    .bind(&task_id)
    .bind(&input.workspace_id)
    .bind(&template_id)
    .bind(&assignee_id)
    .bind(&assignee_ids_json)
    .bind(&labels_json)
    .bind(&start_at)
    .bind(&completed_at)
    .bind(&due_at)
    .bind(&due_at)
    .bind(&deadline_at)
    .bind(&execution_status)
    .bind(&importance)
    .bind(&outcome_visibility)
    .bind(&created_at)
    .execute(&mut *tx)
    .await?;

    if let Some(label) = label_name {
        ensure_task_label_palette(&mut tx, &input.workspace_id, &label, &created_at).await?;
    }

    append_task_event(
        &mut tx,
        &input.workspace_id,
        &task_id,
        "created",
        None,
        Some(&execution_status),
        None,
        Some("unverified"),
        None,
        Some(&due_at),
        &created_at,
    )
    .await?;

    if execution_status == "in_progress" {
        let occ = start_at.as_ref().unwrap_or(&created_at);
        append_task_event(
            &mut tx,
            &input.workspace_id,
            &task_id,
            "execution_status_changed",
            Some("pending"),
            Some(&execution_status),
            None,
            None,
            None,
            None,
            occ,
        )
        .await?;
    } else if execution_status == "ready_for_deploy" {
        let start_occ = start_at.as_ref().unwrap_or(&created_at);
        append_task_event(
            &mut tx,
            &input.workspace_id,
            &task_id,
            "execution_status_changed",
            Some("pending"),
            Some("in_progress"),
            None,
            None,
            None,
            None,
            start_occ,
        )
        .await?;
        let ready_occ = ready_at.as_ref().unwrap_or(start_occ);
        append_task_event(
            &mut tx,
            &input.workspace_id,
            &task_id,
            "execution_status_changed",
            Some("in_progress"),
            Some("ready_for_deploy"),
            None,
            None,
            None,
            None,
            ready_occ,
        )
        .await?;
    } else if execution_status == "completed" {
        if let Some(ref sat) = start_at {
            if sat != completed_at.as_ref().unwrap_or(&created_at) {
                append_task_event(
                    &mut tx,
                    &input.workspace_id,
                    &task_id,
                    "execution_status_changed",
                    Some("pending"),
                    Some("in_progress"),
                    None,
                    None,
                    None,
                    None,
                    sat,
                )
                .await?;
            }
        }
        let ready_occ = ready_at
            .as_ref()
            .or(start_at.as_ref())
            .unwrap_or(&created_at);
        append_task_event(
            &mut tx,
            &input.workspace_id,
            &task_id,
            "execution_status_changed",
            Some("in_progress"),
            Some("ready_for_deploy"),
            None,
            None,
            None,
            None,
            ready_occ,
        )
        .await?;
        let comp_occ = completed_at.as_ref().unwrap_or(&created_at);
        append_task_event(
            &mut tx,
            &input.workspace_id,
            &task_id,
            "execution_status_changed",
            Some("ready_for_deploy"),
            Some("completed"),
            None,
            None,
            None,
            None,
            comp_occ,
        )
        .await?;
    }

    tx.commit().await?;

    Ok(QuickCreatedTask {
        template: TaskTemplate {
            id: template_id.clone(),
            workspace_id: input.workspace_id.clone(),
            checklist_template_id: input.checklist_template_id,
            name,
            description,
            default_assignee_id: assignee_id.clone(),
            default_assignee_ids: assignee_ids_json.clone(),
            recurrence_type: "one_time".to_owned(),
            recurrence_rule: None,
            importance: importance.clone(),
            outcome_visibility: outcome_visibility.clone(),
            created_at: created_at.clone(),
        },
        task: TaskInstance {
            id: task_id,
            workspace_id: input.workspace_id,
            template_id,
            checklist_instance_id: None,
            assignee_id,
            assignee_ids: assignee_ids_json,
            labels_json: "[]".to_owned(),
            start_at,
            ready_at,
            original_due_at: due_at.clone(),
            due_at,
            deadline_at,
            completed_at,
            execution_status,
            verification_status: "unverified".to_owned(),
            importance,
            outcome_visibility,
            sort_order: 0,
            created_at,
        },
    })
}

pub async fn task_update_meta(
    pool: &SqlitePool,
    input: UpdateTaskInstanceMetaInput,
) -> Result<TaskInstance, AppError> {
    if let Some(person_id) = input.assignee_id.as_deref() {
        ensure_person(pool, &input.workspace_id, person_id).await?;
    }
    if let Some(ref ids) = input.assignee_ids {
        for person_id in ids {
            ensure_person(pool, &input.workspace_id, person_id).await?;
        }
    }
    let mut tx = pool.begin().await?;
    let task = sqlx::query_as::<_, TaskInstance>(
        "SELECT id, workspace_id, template_id, checklist_instance_id, assignee_id, assignee_ids, labels_json,
                start_at, original_due_at, due_at, deadline_at, completed_at, execution_status, verification_status,
                importance, outcome_visibility, sort_order, created_at,
                (SELECT occurred_at FROM task_events WHERE task_instance_id = task_instances.id AND to_execution_status = 'ready_for_deploy' ORDER BY occurred_at ASC LIMIT 1) AS ready_at
         FROM task_instances WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.task_id)
    .bind(&input.workspace_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("task", &input.task_id))?;

    let importance = match input.importance {
        Some(value) => validate_importance(Some(value))?,
        None => task.importance.clone(),
    };
    let outcome_visibility = match input.outcome_visibility {
        Some(value) => validate_outcome_visibility(Some(value))?,
        None => task.outcome_visibility.clone(),
    };
    let deadline_at = if input.clear_deadline.unwrap_or(false) {
        None
    } else if let Some(raw_deadline) = input.deadline_at.as_deref() {
        Some(parse_due_at(raw_deadline)?.to_rfc3339())
    } else {
        task.deadline_at.clone()
    };
    let start_at = if input.clear_start_at.unwrap_or(false) {
        None
    } else if let Some(raw_start) = input.start_at.as_deref() {
        Some(parse_due_at(raw_start)?.to_rfc3339())
    } else {
        task.start_at.clone()
    };
    let completed_at = if input.clear_completed_at.unwrap_or(false) {
        None
    } else if let Some(raw_completed) = input.completed_at.as_deref() {
        Some(parse_due_at(raw_completed)?.to_rfc3339())
    } else {
        task.completed_at.clone()
    };
    let created_at = if let Some(ref raw_created) = input.created_at {
        parse_due_at(raw_created)?.to_rfc3339()
    } else {
        task.created_at.clone()
    };
    let (assignee_id, assignee_ids) = if let Some(ref ids) = input.assignee_ids {
        let first = ids.first().cloned();
        let json = serde_json::to_string(ids).unwrap_or_else(|_| "[]".to_owned());
        (first, json)
    } else if input.assignee_id.is_some() {
        let id = input.assignee_id.clone();
        let json = serde_json::to_string(&id.as_ref().map(|s| vec![s.clone()]).unwrap_or_default())
            .unwrap_or_else(|_| "[]".to_owned());
        (id, json)
    } else {
        (task.assignee_id.clone(), task.assignee_ids.clone())
    };
    let labels_json = if let Some(labels) = input.labels.as_ref() {
        let labels: Vec<String> = labels
            .iter()
            .map(|label| label.trim())
            .find(|label| !label.is_empty())
            .map(|label| vec![label.to_owned()])
            .unwrap_or_default();
        serde_json::to_string(&labels).unwrap_or_else(|_| "[]".to_owned())
    } else {
        let label = serde_json::from_str::<Vec<String>>(&task.labels_json)
            .ok()
            .and_then(|labels| labels.into_iter().next());
        serde_json::to_string(&label.into_iter().collect::<Vec<_>>())
            .unwrap_or_else(|_| "[]".to_owned())
    };

    // The planned date (`due_at`) is a commitment; a corrected completion
    // timestamp must never rewrite it, or on-time and postponement analytics
    // lose the plan they are measured against.
    let final_due_at = if input.clear_due_at.unwrap_or(false) {
        String::new()
    } else {
        task.due_at.clone()
    };
    let final_orig_due_at = task.original_due_at.clone();

    let meta_changed = assignee_id != task.assignee_id
        || assignee_ids != task.assignee_ids
        || labels_json != task.labels_json
        || start_at != task.start_at
        || completed_at != task.completed_at
        || created_at != task.created_at
        || importance != task.importance
        || outcome_visibility != task.outcome_visibility
        || final_due_at != task.due_at;
    let deadline_changed = deadline_at != task.deadline_at;

    let occurred_at = Utc::now().to_rfc3339();
    sqlx::query(
        "UPDATE task_instances
         SET assignee_id = ?, assignee_ids = ?, labels_json = ?, start_at = ?, completed_at = ?, due_at = ?, original_due_at = ?, importance = ?, outcome_visibility = ?, deadline_at = ?, created_at = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(&assignee_id)
    .bind(&assignee_ids)
    .bind(&labels_json)
    .bind(&start_at)
    .bind(&completed_at)
    .bind(&final_due_at)
    .bind(&final_orig_due_at)
    .bind(&importance)
    .bind(&outcome_visibility)
    .bind(&deadline_at)
    .bind(&created_at)
    .bind(&occurred_at)
    .bind(&input.task_id)
    .bind(&input.workspace_id)
    .execute(&mut *tx)
    .await?;

    if let Ok(labels) = serde_json::from_str::<Vec<String>>(&labels_json) {
        for label in labels {
            let name = label.trim();
            if !name.is_empty() {
                ensure_task_label_palette(&mut tx, &input.workspace_id, name, &occurred_at).await?;
            }
        }
    }

    if created_at != task.created_at {
        sqlx::query("UPDATE task_templates SET created_at = ? WHERE id = ? AND workspace_id = ?")
            .bind(&created_at)
            .bind(&task.template_id)
            .bind(&input.workspace_id)
            .execute(&mut *tx)
            .await?;
    }

    if meta_changed {
        append_task_event(
            &mut tx,
            &input.workspace_id,
            &input.task_id,
            "metadata_updated",
            None,
            None,
            None,
            None,
            None,
            None,
            &occurred_at,
        )
        .await?;
    }
    if deadline_changed {
        append_task_event(
            &mut tx,
            &input.workspace_id,
            &input.task_id,
            "deadline_updated",
            None,
            None,
            None,
            None,
            task.deadline_at.as_deref(),
            deadline_at.as_deref(),
            &occurred_at,
        )
        .await?;
    }
    tx.commit().await?;

    Ok(TaskInstance {
        assignee_id,
        assignee_ids,
        start_at,
        completed_at,
        due_at: final_due_at,
        original_due_at: final_orig_due_at,
        deadline_at,
        importance,
        outcome_visibility,
        created_at,
        ..task
    })
}

pub async fn task_get(pool: &SqlitePool, input: TaskInput) -> Result<TaskInstance, AppError> {
    sqlx::query_as::<_, TaskInstance>(
        "SELECT id, workspace_id, template_id, checklist_instance_id, assignee_id, assignee_ids, labels_json,
                start_at, original_due_at, due_at, deadline_at, completed_at, execution_status, verification_status,
                importance, outcome_visibility, sort_order, created_at,
                (SELECT occurred_at FROM task_events WHERE task_instance_id = task_instances.id AND to_execution_status = 'ready_for_deploy' ORDER BY occurred_at ASC LIMIT 1) AS ready_at
         FROM task_instances WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.task_id)
    .bind(&input.workspace_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("task", &input.task_id))
}

pub async fn task_generate(
    pool: &SqlitePool,
    input: GenerateTasksInput,
) -> Result<Vec<TaskInstance>, AppError> {
    let workspace = ensure_workspace(pool, &input.workspace_id).await?;
    if !(1..=365).contains(&input.count) {
        return Err(AppError::InvalidInput(
            "count must be between 1 and 365".to_owned(),
        ));
    }
    let (recurrence_type, recurrence_rule, assignee_id, default_assignee_ids_json, importance, outcome_visibility): (
        String,
        Option<String>,
        Option<String>,
        String,
        String,
        String,
    ) = sqlx::query_as(
        "SELECT recurrence_type, recurrence_rule, default_assignee_id, default_assignee_ids, importance, outcome_visibility
         FROM task_templates WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.template_id)
    .bind(&input.workspace_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("task template", &input.template_id))?;
    validate_recurrence(&recurrence_type, recurrence_rule.as_deref())?;
    let assignee_ids = decode_assignee_ids(&default_assignee_ids_json, assignee_id.as_deref());
    let assignee_id = assignee_ids.first().cloned();
    let assignee_ids_json =
        serde_json::to_string(&assignee_ids).unwrap_or_else(|_| "[]".to_owned());
    for person_id in &assignee_ids {
        ensure_person(pool, &input.workspace_id, person_id).await?;
    }
    if recurrence_type == "one_time" && input.count != 1 {
        return Err(AppError::InvalidInput(
            "one-time templates can generate only one task".to_owned(),
        ));
    }
    let first_due_at = parse_due_at(&input.first_due_at)?.to_rfc3339();
    let mut tx = pool.begin().await?;
    let mut generated = Vec::with_capacity(input.count as usize);
    let mut due_at = first_due_at;
    for _ in 0..input.count {
        let id = Uuid::new_v4().to_string();
        let created_at = Utc::now().to_rfc3339();
        sqlx::query(
            "INSERT INTO task_instances
             (id, workspace_id, template_id, assignee_id, assignee_ids, original_due_at, due_at,
              execution_status, verification_status, importance, outcome_visibility, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 'unverified', ?, ?, ?)",
        )
        .bind(&id)
        .bind(&input.workspace_id)
        .bind(&input.template_id)
        .bind(&assignee_id)
        .bind(&assignee_ids_json)
        .bind(&due_at)
        .bind(&due_at)
        .bind(&importance)
        .bind(&outcome_visibility)
        .bind(&created_at)
        .execute(&mut *tx)
        .await?;
        append_task_event(
            &mut tx,
            &input.workspace_id,
            &id,
            "created",
            None,
            Some("pending"),
            None,
            Some("unverified"),
            None,
            Some(&due_at),
            &created_at,
        )
        .await?;
        generated.push(TaskInstance {
            id,
            workspace_id: input.workspace_id.clone(),
            template_id: input.template_id.clone(),
            checklist_instance_id: None,
            assignee_id: assignee_id.clone(),
            assignee_ids: assignee_ids_json.clone(),
            labels_json: "[]".to_owned(),
            start_at: None,
            ready_at: None,
            original_due_at: due_at.clone(),
            due_at: due_at.clone(),
            deadline_at: None,
            completed_at: None,
            execution_status: "pending".to_owned(),
            verification_status: "unverified".to_owned(),
            importance: importance.clone(),
            outcome_visibility: outcome_visibility.clone(),
            sort_order: 0,
            created_at,
        });
        if let Some(next) = next_due_at_in_timezone(
            &due_at,
            &workspace.timezone,
            &recurrence_type,
            recurrence_rule.as_deref(),
        )? {
            due_at = next;
        }
    }
    tx.commit().await?;
    Ok(generated)
}

pub async fn task_set_execution_status(
    pool: &SqlitePool,
    input: SetTaskExecutionStatusInput,
) -> Result<TaskInstance, AppError> {
    let mut tx = pool.begin().await?;
    let task = sqlx::query_as::<_, TaskInstance>(
        "SELECT id, workspace_id, template_id, checklist_instance_id, assignee_id, assignee_ids, labels_json,
                start_at, original_due_at, due_at, deadline_at, completed_at, execution_status, verification_status,
                importance, outcome_visibility, sort_order, created_at,
                (SELECT occurred_at FROM task_events WHERE task_instance_id = task_instances.id AND to_execution_status = 'ready_for_deploy' ORDER BY occurred_at ASC LIMIT 1) AS ready_at
         FROM task_instances WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.task_id)
    .bind(&input.workspace_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("task", &input.task_id))?;
    validate_execution_transition(&task.execution_status, &input.status)?;

    let occurred_at = if let Some(ref occ) = input.occurred_at {
        parse_due_at(occ)?.to_rfc3339()
    } else if let Some(done) = input
        .completed_at
        .as_ref()
        .filter(|_| input.status == "completed")
    {
        parse_due_at(done)?.to_rfc3339()
    } else if let Some(start) = input
        .start_at
        .as_ref()
        .filter(|_| input.status == "in_progress" || input.status == "ready_for_deploy")
    {
        parse_due_at(start)?.to_rfc3339()
    } else {
        Utc::now().to_rfc3339()
    };

    let completed_at = if input.status == "completed" {
        if let Some(ref cat) = input.completed_at {
            Some(parse_due_at(cat)?.to_rfc3339())
        } else {
            task.completed_at
                .clone()
                .or_else(|| Some(occurred_at.clone()))
        }
    } else {
        None
    };

    let start_at = if input.status == "in_progress" || input.status == "ready_for_deploy" {
        if let Some(ref sat) = input.start_at {
            Some(parse_due_at(sat)?.to_rfc3339())
        } else {
            task.start_at.clone().or_else(|| Some(occurred_at.clone()))
        }
    } else {
        task.start_at.clone()
    };

    // Completing a task never rewrites its planned date (`due_at`), even when
    // the completion timestamp is corrected; see `task_update_meta`.
    if task.execution_status == input.status
        && task.completed_at == completed_at
        && task.start_at == start_at
    {
        tx.commit().await?;
        return Ok(task);
    }
    sqlx::query(
        "UPDATE task_instances SET execution_status = ?, start_at = ?, completed_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.status)
    .bind(&start_at)
    .bind(&completed_at)
    .bind(&occurred_at)
    .bind(&input.task_id)
    .bind(&input.workspace_id)
    .execute(&mut *tx)
    .await?;
    append_task_event(
        &mut tx,
        &input.workspace_id,
        &input.task_id,
        "execution_status_changed",
        Some(&task.execution_status),
        Some(&input.status),
        None,
        None,
        None,
        None,
        &occurred_at,
    )
    .await?;
    tx.commit().await?;
    Ok(TaskInstance {
        execution_status: input.status,
        start_at,
        completed_at,
        ..task
    })
}

pub async fn task_transition_execution(
    pool: &SqlitePool,
    input: TransitionTaskExecutionInput,
) -> Result<TaskInstance, AppError> {
    if input.stages.is_empty() {
        return Err(AppError::InvalidInput(
            "at least one transition stage is required".to_owned(),
        ));
    }

    let mut tx = pool.begin().await?;
    let task = sqlx::query_as::<_, TaskInstance>(
        "SELECT id, workspace_id, template_id, checklist_instance_id, assignee_id, assignee_ids, labels_json,
                start_at, original_due_at, due_at, deadline_at, completed_at, execution_status, verification_status,
                importance, outcome_visibility, sort_order, created_at,
                (SELECT occurred_at FROM task_events WHERE task_instance_id = task_instances.id AND to_execution_status = 'ready_for_deploy' ORDER BY occurred_at ASC LIMIT 1) AS ready_at
         FROM task_instances WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.task_id)
    .bind(&input.workspace_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("task", &input.task_id))?;

    validate_execution_transition(&task.execution_status, &input.target_status)?;

    let last_stage_status = input
        .stages
        .last()
        .map(|s| s.status.as_str())
        .unwrap_or_default();
    if last_stage_status != input.target_status {
        return Err(AppError::InvalidInput(
            "final transition stage must match target status".to_owned(),
        ));
    }

    let min_gap = chrono::Duration::minutes(5);
    let mut resolved_stages: Vec<(String, chrono::DateTime<Utc>)> =
        Vec::with_capacity(input.stages.len());
    let mut prev_raw_dt: Option<chrono::DateTime<Utc>> = None;

    for (idx, stage) in input.stages.iter().enumerate() {
        validate_execution_transition(&task.execution_status, &stage.status)?;
        let raw_dt = parse_due_at(&stage.occurred_at)?;
        let mut dt = raw_dt;
        if idx > 0 {
            if let Some(prev_raw) = prev_raw_dt {
                if raw_dt < prev_raw {
                    return Err(AppError::InvalidInput(
                        "stage timestamps must be in chronological order".to_owned(),
                    ));
                }
            }
            let prev_resolved = resolved_stages[idx - 1].1;
            if dt < prev_resolved + min_gap {
                dt = prev_resolved + min_gap;
            }
        }
        prev_raw_dt = Some(raw_dt);
        resolved_stages.push((stage.status.clone(), dt));
    }

    let mut start_at = task.start_at.clone();
    let mut ready_at = task.ready_at.clone();
    let mut completed_at = if input.target_status == "completed" {
        task.completed_at.clone()
    } else {
        None
    };

    let cancellation_reason = normalize_optional(input.cancellation_reason);
    let cancel_metadata = cancellation_reason
        .as_deref()
        .map(|reason| serde_json::json!({ "cancellationReason": reason }).to_string());

    let stage_rank = |status: &str| -> Option<usize> {
        match status {
            "pending" => Some(0),
            "in_progress" => Some(1),
            "ready_for_deploy" => Some(2),
            "completed" => Some(3),
            _ => None,
        }
    };
    let is_forward_or_edit = matches!(
        (stage_rank(&task.execution_status), stage_rank(&input.target_status)),
        (Some(cur), Some(tgt)) if tgt >= cur
    );

    let mut from_status = task.execution_status.clone();
    let mut last_occurred_at = Utc::now().to_rfc3339();

    for (stage_status, dt) in &resolved_stages {
        let occurred_iso = dt.to_rfc3339();
        last_occurred_at = occurred_iso.clone();

        if stage_status == "in_progress" {
            start_at = Some(occurred_iso.clone());
        } else if stage_status == "ready_for_deploy" {
            ready_at = Some(occurred_iso.clone());
            if start_at.is_none() {
                start_at = Some(occurred_iso.clone());
            }
        } else if stage_status == "completed" {
            completed_at = Some(occurred_iso.clone());
            if start_at.is_none() {
                start_at = Some(occurred_iso.clone());
            }
        }

        let metadata = if stage_status == "cancelled" {
            cancel_metadata.as_deref().unwrap_or("{}")
        } else {
            "{}"
        };

        let existing_event: Option<(String, Option<String>, String)> = if is_forward_or_edit {
            sqlx::query_as(
                "SELECT id, from_execution_status, occurred_at
                 FROM task_events
                 WHERE task_instance_id = ? AND workspace_id = ? AND to_execution_status = ?
                 ORDER BY occurred_at DESC, id DESC
                 LIMIT 1",
            )
            .bind(&input.task_id)
            .bind(&input.workspace_id)
            .bind(stage_status)
            .fetch_optional(&mut *tx)
            .await?
        } else {
            None
        };

        if let Some((existing_id, existing_from, existing_occurred_at)) = existing_event {
            if existing_occurred_at != occurred_iso {
                sqlx::query(
                    "DELETE FROM task_events WHERE id = ? AND task_instance_id = ? AND workspace_id = ?",
                )
                .bind(&existing_id)
                .bind(&input.task_id)
                .bind(&input.workspace_id)
                .execute(&mut *tx)
                .await?;
                append_task_event_with_metadata(
                    &mut tx,
                    &input.workspace_id,
                    &input.task_id,
                    "execution_status_changed",
                    existing_from.as_deref().or(Some(&from_status)),
                    Some(stage_status),
                    None,
                    None,
                    None,
                    None,
                    metadata,
                    &occurred_iso,
                )
                .await?;
            }
        } else {
            append_task_event_with_metadata(
                &mut tx,
                &input.workspace_id,
                &input.task_id,
                "execution_status_changed",
                Some(&from_status),
                Some(stage_status),
                None,
                None,
                None,
                None,
                metadata,
                &occurred_iso,
            )
            .await?;
        }

        from_status = stage_status.clone();
    }

    sqlx::query(
        "UPDATE task_instances SET execution_status = ?, start_at = ?, completed_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.target_status)
    .bind(&start_at)
    .bind(&completed_at)
    .bind(&last_occurred_at)
    .bind(&input.task_id)
    .bind(&input.workspace_id)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(TaskInstance {
        execution_status: input.target_status,
        start_at,
        ready_at,
        completed_at,
        ..task
    })
}

pub async fn task_set_verification_status(
    pool: &SqlitePool,
    input: SetTaskVerificationStatusInput,
) -> Result<TaskInstance, AppError> {
    let mut tx = pool.begin().await?;
    let task = sqlx::query_as::<_, TaskInstance>(
        "SELECT id, workspace_id, template_id, checklist_instance_id, assignee_id, assignee_ids, labels_json,
                start_at, original_due_at, due_at, deadline_at, completed_at, execution_status, verification_status,
                importance, outcome_visibility, sort_order, created_at,
                (SELECT occurred_at FROM task_events WHERE task_instance_id = task_instances.id AND to_execution_status = 'ready_for_deploy' ORDER BY occurred_at ASC LIMIT 1) AS ready_at
         FROM task_instances WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.task_id)
    .bind(&input.workspace_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("task", &input.task_id))?;
    validate_verification_transition(&task.verification_status, &input.status)?;
    if task.verification_status == input.status {
        tx.commit().await?;
        return Ok(task);
    }
    let occurred_at = Utc::now().to_rfc3339();
    sqlx::query(
        "UPDATE task_instances SET verification_status = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.status)
    .bind(&occurred_at)
    .bind(&input.task_id)
    .bind(&input.workspace_id)
    .execute(&mut *tx)
    .await?;
    append_task_event(
        &mut tx,
        &input.workspace_id,
        &input.task_id,
        "verification_status_changed",
        None,
        None,
        Some(&task.verification_status),
        Some(&input.status),
        None,
        None,
        &occurred_at,
    )
    .await?;
    tx.commit().await?;
    Ok(TaskInstance {
        verification_status: input.status,
        ..task
    })
}

pub async fn task_postpone(
    pool: &SqlitePool,
    input: PostponeTaskInput,
) -> Result<TaskInstance, AppError> {
    let new_due_at = parse_due_at(&input.new_due_at)?.to_rfc3339();
    let mut tx = pool.begin().await?;
    let task = sqlx::query_as::<_, TaskInstance>(
        "SELECT id, workspace_id, template_id, checklist_instance_id, assignee_id, assignee_ids, labels_json,
                start_at, original_due_at, due_at, deadline_at, completed_at, execution_status, verification_status,
                importance, outcome_visibility, sort_order, created_at,
                (SELECT occurred_at FROM task_events WHERE task_instance_id = task_instances.id AND to_execution_status = 'ready_for_deploy' ORDER BY occurred_at ASC LIMIT 1) AS ready_at
         FROM task_instances WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.task_id)
    .bind(&input.workspace_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("task", &input.task_id))?;
    if !task.due_at.is_empty() && parse_due_at(&task.due_at)? >= parse_due_at(&new_due_at)? {
        return Err(AppError::InvalidInput(
            "postponed due date must be later than the current due date".to_owned(),
        ));
    }
    let occurred_at = Utc::now().to_rfc3339();
    sqlx::query(
        "UPDATE task_instances SET due_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
    )
    .bind(&new_due_at)
    .bind(&occurred_at)
    .bind(&input.task_id)
    .bind(&input.workspace_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO postponement_events
         (id, workspace_id, task_instance_id, previous_due_at, new_due_at, reason, occurred_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(Uuid::new_v4().to_string())
    .bind(&input.workspace_id)
    .bind(&input.task_id)
    .bind(&task.due_at)
    .bind(&new_due_at)
    .bind(&input.reason)
    .bind(&occurred_at)
    .execute(&mut *tx)
    .await?;
    append_task_event(
        &mut tx,
        &input.workspace_id,
        &input.task_id,
        "postponed",
        None,
        None,
        None,
        None,
        Some(&task.due_at),
        Some(&new_due_at),
        &occurred_at,
    )
    .await?;
    tx.commit().await?;
    Ok(TaskInstance {
        due_at: new_due_at,
        ..task
    })
}

pub async fn reorder_tasks(
    pool: &SqlitePool,
    input: ReorderTasksInput,
) -> Result<Vec<TaskInstance>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    if input.task_ids.is_empty() {
        return Ok(Vec::new());
    }
    let next_due_at = input
        .due_at
        .as_deref()
        .map(parse_due_at)
        .transpose()?
        .map(|dt| dt.to_rfc3339());
    let occurred_at = Utc::now().to_rfc3339();
    let mut tx = pool.begin().await?;
    let mut updated = Vec::with_capacity(input.task_ids.len());

    for (idx, task_id) in input.task_ids.iter().enumerate() {
        let task = sqlx::query_as::<_, TaskInstance>(
            "SELECT id, workspace_id, template_id, checklist_instance_id, assignee_id, assignee_ids, labels_json,
                    start_at, original_due_at, due_at, deadline_at, completed_at, execution_status, verification_status,
                    importance, outcome_visibility, sort_order, created_at
             FROM task_instances WHERE id = ? AND workspace_id = ?",
        )
        .bind(task_id)
        .bind(&input.workspace_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("task", task_id))?;

        let sort_order = idx as i64;
        let final_due_at = next_due_at.clone().unwrap_or_else(|| task.due_at.clone());
        let due_changed = final_due_at != task.due_at;

        sqlx::query(
            "UPDATE task_instances
             SET sort_order = ?, due_at = ?, updated_at = ?
             WHERE id = ? AND workspace_id = ?",
        )
        .bind(sort_order)
        .bind(&final_due_at)
        .bind(&occurred_at)
        .bind(task_id)
        .bind(&input.workspace_id)
        .execute(&mut *tx)
        .await?;

        if due_changed {
            append_task_event(
                &mut tx,
                &input.workspace_id,
                task_id,
                "rescheduled",
                None,
                None,
                None,
                None,
                Some(&task.due_at),
                Some(&final_due_at),
                &occurred_at,
            )
            .await?;
        }

        updated.push(TaskInstance {
            sort_order,
            due_at: final_due_at,
            ..task
        });
    }

    tx.commit().await?;
    Ok(updated)
}

pub async fn task_events(pool: &SqlitePool, input: TaskInput) -> Result<Vec<TaskEvent>, AppError> {
    ensure_task(pool, &input.workspace_id, &input.task_id).await?;
    Ok(sqlx::query_as::<_, TaskEvent>(
        "SELECT id, workspace_id, task_instance_id, event_type, from_execution_status,
                to_execution_status, from_verification_status, to_verification_status,
                from_due_at, to_due_at, metadata_json, occurred_at
         FROM task_events WHERE task_instance_id = ? AND workspace_id = ? ORDER BY occurred_at, id",
    )
    .bind(&input.task_id)
    .bind(&input.workspace_id)
    .fetch_all(pool)
    .await?)
}

pub async fn postponement_events(
    pool: &SqlitePool,
    input: TaskInput,
) -> Result<Vec<PostponementEvent>, AppError> {
    ensure_task(pool, &input.workspace_id, &input.task_id).await?;
    Ok(sqlx::query_as::<_, PostponementEvent>(
        "SELECT id, workspace_id, task_instance_id, previous_due_at, new_due_at, reason, occurred_at
         FROM postponement_events WHERE task_instance_id = ? AND workspace_id = ? ORDER BY occurred_at, id",
    )
    .bind(&input.task_id)
    .bind(&input.workspace_id)
    .fetch_all(pool)
    .await?)
}

pub async fn task_history_event_delete(
    pool: &SqlitePool,
    input: DeleteTaskHistoryEventInput,
) -> Result<(), AppError> {
    ensure_task(pool, &input.workspace_id, &input.task_id).await?;
    let event_id = required(input.event_id, "history event id")?;
    let mut tx = pool.begin().await?;
    let mut deleted = 0u64;

    if let Some(postponement_id) = event_id.strip_prefix("post-") {
        let res = sqlx::query(
            "DELETE FROM postponement_events WHERE id = ? AND task_instance_id = ? AND workspace_id = ?",
        )
        .bind(postponement_id)
        .bind(&input.task_id)
        .bind(&input.workspace_id)
        .execute(&mut *tx)
        .await?;
        deleted += res.rows_affected();
    } else {
        let res = sqlx::query(
            "DELETE FROM task_events WHERE id = ? AND task_instance_id = ? AND workspace_id = ?",
        )
        .bind(&event_id)
        .bind(&input.task_id)
        .bind(&input.workspace_id)
        .execute(&mut *tx)
        .await?;
        deleted += res.rows_affected();

        if let Some(postponement_id) = normalize_optional(input.postponement_id) {
            let post_res = sqlx::query(
                "DELETE FROM postponement_events WHERE id = ? AND task_instance_id = ? AND workspace_id = ?",
            )
            .bind(&postponement_id)
            .bind(&input.task_id)
            .bind(&input.workspace_id)
            .execute(&mut *tx)
            .await?;
            deleted += post_res.rows_affected();
        }
    }

    if deleted == 0 {
        return Err(AppError::not_found("history event", &event_id));
    }
    tx.commit().await?;
    Ok(())
}

pub async fn task_history_clear(pool: &SqlitePool, input: TaskInput) -> Result<(), AppError> {
    ensure_task(pool, &input.workspace_id, &input.task_id).await?;
    let mut tx = pool.begin().await?;
    sqlx::query("DELETE FROM task_events WHERE task_instance_id = ? AND workspace_id = ?")
        .bind(&input.task_id)
        .bind(&input.workspace_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM postponement_events WHERE task_instance_id = ? AND workspace_id = ?")
        .bind(&input.task_id)
        .bind(&input.workspace_id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

pub async fn task_jira_link_list(
    pool: &SqlitePool,
    input: TaskInput,
) -> Result<Vec<TaskJiraLink>, AppError> {
    ensure_task(pool, &input.workspace_id, &input.task_id).await?;
    Ok(sqlx::query_as::<_, TaskJiraLink>(
        "SELECT l.id, l.workspace_id, l.task_instance_id, l.jira_issue_id,
                j.issue_key, j.summary AS issue_summary, j.status AS issue_status,
                (RTRIM(c.base_url, '/') || '/browse/' || j.issue_key) AS issue_url,
                l.note, l.created_at
         FROM task_jira_links l
         JOIN jira_issues j ON j.id = l.jira_issue_id
         JOIN jira_connections c ON c.id = j.connection_id
         WHERE l.workspace_id = ? AND l.task_instance_id = ?
         ORDER BY l.created_at DESC",
    )
    .bind(&input.workspace_id)
    .bind(&input.task_id)
    .fetch_all(pool)
    .await?)
}

pub async fn workspace_task_jira_links_list(
    pool: &SqlitePool,
    input: WorkspaceIdInput,
) -> Result<Vec<TaskJiraLink>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    Ok(sqlx::query_as::<_, TaskJiraLink>(
        "SELECT l.id, l.workspace_id, l.task_instance_id, l.jira_issue_id,
                j.issue_key, j.summary AS issue_summary, j.status AS issue_status,
                (RTRIM(c.base_url, '/') || '/browse/' || j.issue_key) AS issue_url,
                l.note, l.created_at
         FROM task_jira_links l
         JOIN jira_issues j ON j.id = l.jira_issue_id
         JOIN jira_connections c ON c.id = j.connection_id
         WHERE l.workspace_id = ?
         ORDER BY l.created_at DESC",
    )
    .bind(&input.workspace_id)
    .fetch_all(pool)
    .await?)
}

pub async fn task_jira_link_create(
    pool: &SqlitePool,
    input: CreateTaskJiraLinkInput,
) -> Result<TaskJiraLink, AppError> {
    ensure_task(pool, &input.workspace_id, &input.task_instance_id).await?;
    let resolved_issue = sqlx::query_as::<_, (String, String, Option<String>, Option<String>, Option<String>)>(
        "SELECT j.id, j.connection_id, j.status, j.jira_updated_at, j.created_at
         FROM jira_issues j
         JOIN jira_connections c ON c.id = j.connection_id
         WHERE (j.id = ? OR j.jira_issue_id = ? OR UPPER(j.issue_key) = UPPER(?)) AND c.workspace_id = ?
         LIMIT 1",
    )
    .bind(&input.jira_issue_id)
    .bind(&input.jira_issue_id)
    .bind(&input.jira_issue_id)
    .bind(&input.workspace_id)
    .fetch_optional(pool)
    .await?;

    let (canonical_jira_issue_id, connection_id, issue_status, jira_updated_at, jira_created_at) =
        match resolved_issue {
            Some(row) => row,
            None => {
                return Err(AppError::not_found("Jira issue", &input.jira_issue_id));
            }
        };

    let id = Uuid::new_v4().to_string();
    let note = normalize_optional(input.note);
    let created_at = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO task_jira_links (id, workspace_id, task_instance_id, jira_issue_id, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(task_instance_id, jira_issue_id) DO UPDATE SET
            note = excluded.note",
    )
    .bind(&id)
    .bind(&input.workspace_id)
    .bind(&input.task_instance_id)
    .bind(&canonical_jira_issue_id)
    .bind(&note)
    .bind(&created_at)
    .execute(pool)
    .await?;

    let link = sqlx::query_as::<_, TaskJiraLink>(
        "SELECT l.id, l.workspace_id, l.task_instance_id, l.jira_issue_id,
                j.issue_key, j.summary AS issue_summary, j.status AS issue_status,
                (RTRIM(c.base_url, '/') || '/browse/' || j.issue_key) AS issue_url,
                l.note, l.created_at
         FROM task_jira_links l
         JOIN jira_issues j ON j.id = l.jira_issue_id
         JOIN jira_connections c ON c.id = j.connection_id
         WHERE l.task_instance_id = ? AND l.jira_issue_id = ?",
    )
    .bind(&input.task_instance_id)
    .bind(&canonical_jira_issue_id)
    .fetch_one(pool)
    .await?;

    if let Some(ref st) = issue_status {
        let mapped =
            crate::application::jira_sync::resolve_jira_execution_status(pool, &connection_id, st)
                .await?;
        let occurred_at = Utc::now().to_rfc3339();
        let current_task = sqlx::query_as::<_, (String, Option<String>, Option<String>, String, String)>(
                "SELECT execution_status, start_at, completed_at, due_at, original_due_at FROM task_instances WHERE id = ? AND workspace_id = ?",
            )
            .bind(&input.task_instance_id)
            .bind(&input.workspace_id)
            .fetch_optional(pool)
            .await?;

        if let Some((cur_st, cur_start_at, cur_completed_at, cur_due_at, cur_orig_due_at)) =
            current_task
        {
            // A completed TeamBin task is authoritative locally. Linking
            // Jira must not overwrite its status or dates, since the user
            // may have entered a more precise completion timestamp.
            if cur_st == "completed" {
                return Ok(link);
            }

            let status_changed = cur_st != mapped;
            let target_completed_at = if mapped == "completed" {
                cur_completed_at
                    .or(jira_updated_at.clone())
                    .or_else(|| Some(occurred_at.clone()))
            } else {
                None
            };
            let target_start_at = if mapped == "in_progress" || mapped == "completed" {
                cur_start_at
                    .or(jira_created_at.clone())
                    .or_else(|| Some(occurred_at.clone()))
            } else {
                cur_start_at
            };

            let (final_due_at, final_orig_due_at) = if mapped == "completed" {
                let due = target_completed_at
                    .clone()
                    .unwrap_or_else(|| cur_due_at.clone());
                (due, cur_orig_due_at)
            } else {
                (cur_due_at, cur_orig_due_at)
            };

            sqlx::query(
                    "UPDATE task_instances
                     SET execution_status = ?, start_at = ?, completed_at = ?, due_at = ?, original_due_at = ?, updated_at = ?
                     WHERE id = ? AND workspace_id = ?",
                )
                .bind(&mapped)
                .bind(&target_start_at)
                .bind(&target_completed_at)
                .bind(&final_due_at)
                .bind(&final_orig_due_at)
                .bind(&occurred_at)
                .bind(&input.task_instance_id)
                .bind(&input.workspace_id)
                .execute(pool)
                .await?;

            if status_changed {
                let mut tx = pool.begin().await?;
                append_task_event(
                    &mut tx,
                    &input.workspace_id,
                    &input.task_instance_id,
                    "execution_status_changed",
                    Some(&cur_st),
                    Some(&mapped),
                    None,
                    None,
                    None,
                    None,
                    &occurred_at,
                )
                .await?;
                tx.commit().await?;
            }
        }
    }

    Ok(link)
}

pub async fn task_jira_link_delete(
    pool: &SqlitePool,
    input: DeleteTaskJiraLinkInput,
) -> Result<(), AppError> {
    let result = sqlx::query("DELETE FROM task_jira_links WHERE id = ? AND workspace_id = ?")
        .bind(&input.id)
        .bind(&input.workspace_id)
        .execute(pool)
        .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("task Jira link", &input.id));
    }
    Ok(())
}
