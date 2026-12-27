use chrono::Utc;
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

use crate::application::operations::{ensure_task, quick_create_task};
use crate::application::workspace::{ensure_person, ensure_workspace};
use crate::domain::types::{
    AddFollowUpUpdateInput, CreateFollowUpActionInput, CreateTaskFromFollowUpInput,
    DeleteFollowUpActionInput, DeleteFollowUpUpdateInput, FlaggedBlockerItem, FollowUpAction,
    FollowUpActionItem, FollowUpUpdate, FollowUpsOverview, QuickCreateTaskInput,
    ResolveBlockerInput, SetFollowUpActionStatusInput, TaskInput, UpdateFollowUpActionInput,
};
use crate::domain::{parse_due_at, required};
use crate::error::AppError;

const FOLLOW_UP_COLS: &str = "id, workspace_id, task_instance_id, title, description, owner_type, assignee_person_id, due_at, status, priority, resolution_notes, resulting_task_instance_id, completed_at, created_at, updated_at, meeting_note_id";

fn validate_owner(owner_type: &str, assignee_person_id: Option<&str>) -> Result<(), AppError> {
    match owner_type {
        "self" if assignee_person_id.is_none() => Ok(()),
        "person" if assignee_person_id.is_some_and(|value| !value.trim().is_empty()) => Ok(()),
        "self" => Err(AppError::InvalidInput(
            "self-owned follow-up actions cannot have a team-member assignee".to_owned(),
        )),
        "person" => Err(AppError::InvalidInput(
            "team-member follow-up actions require an assignee".to_owned(),
        )),
        _ => Err(AppError::InvalidInput(
            "follow-up owner must be self or person".to_owned(),
        )),
    }
}

fn validate_status(status: &str) -> Result<&'static str, AppError> {
    match status.trim() {
        "open" => Ok("open"),
        "in_progress" => Ok("in_progress"),
        "completed" => Ok("completed"),
        "cancelled" => Ok("cancelled"),
        _ => Err(AppError::InvalidInput(
            "follow-up status must be open, in_progress, completed, or cancelled".to_owned(),
        )),
    }
}

fn validate_priority(priority: &str) -> Result<&'static str, AppError> {
    match priority.trim().to_lowercase().as_str() {
        "low" => Ok("low"),
        "medium" | "" => Ok("medium"),
        "high" => Ok("high"),
        "urgent" => Ok("urgent"),
        _ => Err(AppError::InvalidInput(
            "follow-up priority must be low, medium, high, or urgent".to_owned(),
        )),
    }
}

pub async fn follow_up_action_list(
    pool: &SqlitePool,
    input: TaskInput,
) -> Result<Vec<FollowUpAction>, AppError> {
    ensure_task(pool, &input.workspace_id, &input.task_id).await?;
    let sql = format!(
        "SELECT {FOLLOW_UP_COLS} FROM follow_up_actions
         WHERE workspace_id = ? AND task_instance_id = ?
         ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END,
                  due_at, created_at"
    );
    Ok(
        sqlx::query_as::<_, FollowUpAction>(sqlx::AssertSqlSafe(sql))
            .bind(&input.workspace_id)
            .bind(&input.task_id)
            .fetch_all(pool)
            .await?,
    )
}

pub async fn follow_up_action_create(
    pool: &SqlitePool,
    input: CreateFollowUpActionInput,
) -> Result<FollowUpAction, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let task_instance_id = input
        .task_instance_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    if let Some(ref tid) = task_instance_id {
        ensure_task(pool, &input.workspace_id, tid).await?;
    }

    let title = required(input.title, "follow-up title")?;
    let description = input.description.trim().to_owned();
    let owner_type = input.owner_type.trim().to_lowercase();
    let assignee_person_id = input
        .assignee_person_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    validate_owner(&owner_type, assignee_person_id.as_deref())?;
    if let Some(person_id) = assignee_person_id.as_deref() {
        ensure_person(pool, &input.workspace_id, person_id).await?;
    }
    let due_at = parse_due_at(&input.due_at)?.to_rfc3339();
    let priority = validate_priority(input.priority.as_deref().unwrap_or("medium"))?;
    let meeting_note_id = input
        .meeting_note_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    if let Some(note_id) = meeting_note_id.as_deref() {
        crate::application::meetings::ensure_meeting_note(pool, &input.workspace_id, note_id)
            .await?;
    }
    let id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();

    sqlx::query(
        "INSERT INTO follow_up_actions
         (id, workspace_id, task_instance_id, title, description, owner_type,
          assignee_person_id, due_at, status, priority, resolution_notes, resulting_task_instance_id, completed_at, created_at, updated_at,
          meeting_note_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, NULL, NULL, NULL, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&input.workspace_id)
    .bind(&task_instance_id)
    .bind(&title)
    .bind(&description)
    .bind(&owner_type)
    .bind(&assignee_person_id)
    .bind(&due_at)
    .bind(priority)
    .bind(&now)
    .bind(&now)
    .bind(&meeting_note_id)
    .execute(pool)
    .await?;

    Ok(FollowUpAction {
        id,
        workspace_id: input.workspace_id,
        task_instance_id,
        title,
        description,
        owner_type,
        assignee_person_id,
        due_at,
        status: "open".to_owned(),
        priority: priority.to_owned(),
        resolution_notes: None,
        resulting_task_instance_id: None,
        completed_at: None,
        created_at: now.clone(),
        updated_at: now,
        meeting_note_id,
    })
}

pub async fn follow_up_action_update(
    pool: &SqlitePool,
    input: UpdateFollowUpActionInput,
) -> Result<FollowUpAction, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let title = required(input.title, "follow-up title")?;
    let description = input.description.trim().to_owned();
    let owner_type = input.owner_type.trim().to_lowercase();
    let assignee_person_id = input
        .assignee_person_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    validate_owner(&owner_type, assignee_person_id.as_deref())?;
    if let Some(person_id) = assignee_person_id.as_deref() {
        ensure_person(pool, &input.workspace_id, person_id).await?;
    }
    let due_at = parse_due_at(&input.due_at)?.to_rfc3339();
    let priority = validate_priority(&input.priority)?;
    let now = Utc::now().to_rfc3339();

    let result = sqlx::query(
        "UPDATE follow_up_actions
         SET title = ?, description = ?, owner_type = ?, assignee_person_id = ?, due_at = ?, priority = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(&title)
    .bind(&description)
    .bind(&owner_type)
    .bind(&assignee_person_id)
    .bind(&due_at)
    .bind(priority)
    .bind(&now)
    .bind(&input.id)
    .bind(&input.workspace_id)
    .execute(pool)
    .await?;

    if result.rows_affected() == 0 {
        return Err(AppError::not_found("follow-up action", &input.id));
    }

    let sql =
        format!("SELECT {FOLLOW_UP_COLS} FROM follow_up_actions WHERE id = ? AND workspace_id = ?");
    Ok(
        sqlx::query_as::<_, FollowUpAction>(sqlx::AssertSqlSafe(sql))
            .bind(&input.id)
            .bind(&input.workspace_id)
            .fetch_one(pool)
            .await?,
    )
}

fn build_follow_up_quick_create_input(
    workspace_id: String,
    title: String,
    description: Option<String>,
    assignee_person_id: Option<String>,
    due_at: Option<String>,
    importance: Option<String>,
) -> Result<QuickCreateTaskInput, AppError> {
    let name = required(title, "task name")?;
    Ok(QuickCreateTaskInput {
        workspace_id,
        name,
        description,
        checklist_template_id: None,
        assignee_id: assignee_person_id.clone(),
        assignee_ids: assignee_person_id.map(|id| vec![id]),
        labels: None,
        start_at: None,
        qa_at: None,
        ready_at: None,
        due_at: due_at.unwrap_or_else(|| Utc::now().to_rfc3339()),
        deadline_at: None,
        execution_status: Some("pending".to_string()),
        importance: Some(importance.unwrap_or_else(|| "medium".to_string())),
        outcome_visibility: None,
        created_at: None,
        completed_at: None,
    })
}

fn map_flagged_blocker_row(r: &sqlx::sqlite::SqliteRow) -> FlaggedBlockerItem {
    FlaggedBlockerItem {
        id: r.get("id"),
        item_kind: r.get("item_kind"),
        task_instance_id: r
            .get::<Option<String>, _>("task_instance_id")
            .unwrap_or_default(),
        task_title: r.get("task_title"),
        task_importance: r
            .get::<Option<String>, _>("task_importance")
            .unwrap_or_else(|| "medium".to_string()),
        task_execution_status: r
            .get::<Option<String>, _>("task_execution_status")
            .unwrap_or_else(|| "pending".to_string()),
        task_due_at: r
            .get::<Option<String>, _>("task_due_at")
            .unwrap_or_default(),
        reporter_name: r.get("reporter_name"),
        reporter_avatar_url: r.get("reporter_avatar_url"),
        notes: r.get("notes"),
        quality_score: r.get("quality_score"),
        importance: r.get("importance"),
        created_at: r.get("created_at"),
        resolved_at: r.get("resolved_at"),
        resolution_notes: r.get("resolution_notes"),
        linked_follow_up_count: r.get("linked_follow_up_count"),
    }
}

pub async fn follow_up_action_set_status(
    pool: &SqlitePool,
    input: SetFollowUpActionStatusInput,
) -> Result<FollowUpAction, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let status = validate_status(&input.status)?;
    let completed_at = (status == "completed").then(|| Utc::now().to_rfc3339());
    let updated_at = Utc::now().to_rfc3339();
    // Without notes the earlier ones stay; empty notes clear them.
    let changes_notes = input.resolution_notes.is_some();
    let resolution_notes = input
        .resolution_notes
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);

    // If completing the action and a resulting task is requested, create it
    let mut resulting_task_id: Option<String> = None;
    if status == "completed" {
        if let Some(task_input) = input.create_task {
            let quick_input = build_follow_up_quick_create_input(
                input.workspace_id.clone(),
                task_input.title,
                task_input.description,
                task_input.assignee_person_id,
                task_input.due_at,
                task_input.importance,
            )?;
            let created = quick_create_task(pool, quick_input).await?;
            resulting_task_id = Some(created.task.id);
        }
    }

    let result = sqlx::query(
        "UPDATE follow_up_actions
         SET status = ?,
             completed_at = ?,
             resolution_notes = CASE WHEN ? THEN ? ELSE resolution_notes END,
             resulting_task_instance_id = CASE WHEN ? IS NOT NULL THEN ? ELSE resulting_task_instance_id END,
             updated_at = ?
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(status)
    .bind(&completed_at)
    .bind(changes_notes)
    .bind(&resolution_notes)
    .bind(&resulting_task_id)
    .bind(&resulting_task_id)
    .bind(&updated_at)
    .bind(&input.id)
    .bind(&input.workspace_id)
    .execute(pool)
    .await?;

    if result.rows_affected() == 0 {
        return Err(AppError::not_found("follow-up action", &input.id));
    }

    let sql =
        format!("SELECT {FOLLOW_UP_COLS} FROM follow_up_actions WHERE id = ? AND workspace_id = ?");
    Ok(
        sqlx::query_as::<_, FollowUpAction>(sqlx::AssertSqlSafe(sql))
            .bind(&input.id)
            .bind(&input.workspace_id)
            .fetch_one(pool)
            .await?,
    )
}

pub async fn follow_up_action_create_resulting_task(
    pool: &SqlitePool,
    input: CreateTaskFromFollowUpInput,
) -> Result<FollowUpAction, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let quick_input = build_follow_up_quick_create_input(
        input.workspace_id.clone(),
        input.title,
        input.description,
        input.assignee_person_id,
        input.due_at,
        input.importance,
    )?;
    let created = quick_create_task(pool, quick_input).await?;

    let now = Utc::now().to_rfc3339();
    let res = sqlx::query(
        "UPDATE follow_up_actions
         SET resulting_task_instance_id = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(&created.task.id)
    .bind(&now)
    .bind(&input.follow_up_action_id)
    .bind(&input.workspace_id)
    .execute(pool)
    .await?;

    if res.rows_affected() == 0 {
        return Err(AppError::not_found(
            "follow-up action",
            &input.follow_up_action_id,
        ));
    }

    let sql =
        format!("SELECT {FOLLOW_UP_COLS} FROM follow_up_actions WHERE id = ? AND workspace_id = ?");
    Ok(
        sqlx::query_as::<_, FollowUpAction>(sqlx::AssertSqlSafe(sql))
            .bind(&input.follow_up_action_id)
            .bind(&input.workspace_id)
            .fetch_one(pool)
            .await?,
    )
}

pub async fn follow_up_action_delete(
    pool: &SqlitePool,
    input: DeleteFollowUpActionInput,
) -> Result<(), AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let mut tx = pool.begin().await?;

    sqlx::query("DELETE FROM follow_up_updates WHERE follow_up_action_id = ? AND workspace_id = ?")
        .bind(&input.id)
        .bind(&input.workspace_id)
        .execute(&mut *tx)
        .await?;

    let res = sqlx::query("DELETE FROM follow_up_actions WHERE id = ? AND workspace_id = ?")
        .bind(&input.id)
        .bind(&input.workspace_id)
        .execute(&mut *tx)
        .await?;

    if res.rows_affected() == 0 {
        return Err(AppError::not_found("follow-up action", &input.id));
    }

    tx.commit().await?;
    Ok(())
}

pub async fn follow_up_add_update(
    pool: &SqlitePool,
    input: AddFollowUpUpdateInput,
) -> Result<FollowUpUpdate, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let notes = required(input.notes, "update note")?;
    let id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();

    if let Some(author_id) = input.author_person_id.as_deref() {
        if !author_id.trim().is_empty() {
            ensure_person(pool, &input.workspace_id, author_id).await?;
        }
    }

    sqlx::query(
        "INSERT INTO follow_up_updates (id, workspace_id, follow_up_action_id, author_person_id, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&input.workspace_id)
    .bind(&input.follow_up_action_id)
    .bind(&input.author_person_id)
    .bind(&notes)
    .bind(&now)
    .execute(pool)
    .await?;

    sqlx::query("UPDATE follow_up_actions SET updated_at = ? WHERE id = ? AND workspace_id = ?")
        .bind(&now)
        .bind(&input.follow_up_action_id)
        .bind(&input.workspace_id)
        .execute(pool)
        .await?;

    Ok(FollowUpUpdate {
        id,
        workspace_id: input.workspace_id,
        follow_up_action_id: input.follow_up_action_id,
        author_person_id: input.author_person_id,
        notes,
        created_at: now,
    })
}

pub async fn follow_up_delete_update(
    pool: &SqlitePool,
    input: DeleteFollowUpUpdateInput,
) -> Result<(), AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let res = sqlx::query("DELETE FROM follow_up_updates WHERE id = ? AND workspace_id = ?")
        .bind(&input.id)
        .bind(&input.workspace_id)
        .execute(pool)
        .await?;

    if res.rows_affected() == 0 {
        return Err(AppError::not_found("follow-up update", &input.id));
    }
    Ok(())
}

pub async fn follow_up_list_updates(
    pool: &SqlitePool,
    workspace_id: &str,
    follow_up_action_id: &str,
) -> Result<Vec<FollowUpUpdate>, AppError> {
    ensure_workspace(pool, workspace_id).await?;
    Ok(sqlx::query_as::<_, FollowUpUpdate>(
        "SELECT id, workspace_id, follow_up_action_id, author_person_id, notes, created_at
         FROM follow_up_updates
         WHERE workspace_id = ? AND follow_up_action_id = ?
         ORDER BY created_at DESC",
    )
    .bind(workspace_id)
    .bind(follow_up_action_id)
    .fetch_all(pool)
    .await?)
}

pub async fn follow_ups_overview(
    pool: &SqlitePool,
    workspace_id: &str,
) -> Result<FollowUpsOverview, AppError> {
    ensure_workspace(pool, workspace_id).await?;

    // 1. Fetch all follow up actions with parent task info, resulting task info, and assignee info
    let actions_sql = "SELECT fa.id, fa.workspace_id, fa.task_instance_id, fa.title, fa.description,
               fa.owner_type, fa.assignee_person_id, fa.due_at, fa.status, fa.priority,
               fa.resolution_notes, fa.resulting_task_instance_id, fa.completed_at, fa.created_at, fa.updated_at,
               fa.meeting_note_id,
               tt.name AS task_title,
               ti.importance AS task_importance,
               ti.execution_status AS task_execution_status,
               ti.due_at AS task_due_at,
               rtt.name AS resulting_task_title,
               rti.execution_status AS resulting_task_execution_status,
               p.display_name AS assignee_name,
               p.avatar_url AS assignee_avatar_url,
               (SELECT COUNT(*) FROM follow_up_updates WHERE follow_up_action_id = fa.id) AS updates_count
        FROM follow_up_actions fa
        LEFT JOIN task_instances ti ON fa.task_instance_id = ti.id
        LEFT JOIN task_templates tt ON ti.template_id = tt.id
        LEFT JOIN task_instances rti ON fa.resulting_task_instance_id = rti.id
        LEFT JOIN task_templates rtt ON rti.template_id = rtt.id
        LEFT JOIN people p ON fa.assignee_person_id = p.id
        WHERE fa.workspace_id = ?
        ORDER BY
            CASE fa.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END,
            CASE fa.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
            fa.due_at ASC";

    let rows = sqlx::query(actions_sql)
        .bind(workspace_id)
        .fetch_all(pool)
        .await?;

    let follow_up_actions: Vec<FollowUpActionItem> = rows
        .into_iter()
        .map(|r| FollowUpActionItem {
            action: FollowUpAction {
                id: r.get("id"),
                workspace_id: r.get("workspace_id"),
                task_instance_id: r.get("task_instance_id"),
                title: r.get("title"),
                description: r.get("description"),
                owner_type: r.get("owner_type"),
                assignee_person_id: r.get("assignee_person_id"),
                due_at: r.get("due_at"),
                status: r.get("status"),
                priority: r.get("priority"),
                resolution_notes: r.get("resolution_notes"),
                resulting_task_instance_id: r.get("resulting_task_instance_id"),
                completed_at: r.get("completed_at"),
                created_at: r.get("created_at"),
                updated_at: r.get("updated_at"),
                meeting_note_id: r.get("meeting_note_id"),
            },
            task_title: r.get("task_title"),
            task_importance: r.get("task_importance"),
            task_execution_status: r.get("task_execution_status"),
            task_due_at: r.get("task_due_at"),
            resulting_task_title: r.get("resulting_task_title"),
            resulting_task_execution_status: r.get("resulting_task_execution_status"),
            assignee_name: r.get("assignee_name"),
            assignee_avatar_url: r.get("assignee_avatar_url"),
            updates_count: r.get("updates_count"),
        })
        .collect();

    // 2. Fetch all flagged blockers:
    // a) Problem observations
    let problem_obs_sql = "SELECT o.id, 'problem_observation' AS item_kind, o.task_instance_id,
               COALESCE(tt.name, '') AS task_title,
               ti.importance AS task_importance, ti.execution_status AS task_execution_status,
               ti.due_at AS task_due_at,
               p.display_name AS reporter_name, p.avatar_url AS reporter_avatar_url,
               o.detail AS notes, NULL AS quality_score, o.importance AS importance,
               o.created_at, o.resolved_at, o.resolution_notes,
               (SELECT COUNT(*) FROM follow_up_actions WHERE task_instance_id = o.task_instance_id AND workspace_id = o.workspace_id) AS linked_follow_up_count
        FROM observations o
        LEFT JOIN task_instances ti ON o.task_instance_id = ti.id
        LEFT JOIN task_templates tt ON ti.template_id = tt.id
        LEFT JOIN people p ON o.author_person_id = p.id
        WHERE o.workspace_id = ? AND o.entry_kind = 'problem'
        ORDER BY CASE WHEN o.resolved_at IS NULL THEN 0 ELSE 1 END, o.created_at DESC";

    let obs_rows = sqlx::query(problem_obs_sql)
        .bind(workspace_id)
        .fetch_all(pool)
        .await?;

    let mut flagged_blockers: Vec<FlaggedBlockerItem> =
        obs_rows.iter().map(map_flagged_blocker_row).collect();

    // b) Reviews flagged with issue_flag = 1 or outcome = 'needs_follow_up'
    // A flag is resolved when it was explicitly resolved, or when a later
    // clean approval exists for the same task.
    let reviews_sql = "SELECT * FROM (
        SELECT r.id, 'review_flag' AS item_kind, r.task_instance_id,
               COALESCE(tt.name, '') AS task_title,
               ti.importance AS task_importance, ti.execution_status AS task_execution_status,
               ti.due_at AS task_due_at,
               p.display_name AS reporter_name, p.avatar_url AS reporter_avatar_url,
               r.notes AS notes, r.quality_score, NULL AS importance,
               r.created_at,
               COALESCE(r.resolved_at, (
                   SELECT MIN(r2.created_at) FROM reviews r2
                   WHERE r2.task_instance_id = r.task_instance_id
                     AND r2.outcome = 'approved' AND r2.issue_flag = 0
                     AND r2.created_at > r.created_at
               )) AS resolved_at,
               CASE WHEN r.resolved_at IS NOT NULL THEN r.resolution_notes ELSE (
                   SELECT r2.notes FROM reviews r2
                   WHERE r2.task_instance_id = r.task_instance_id
                     AND r2.outcome = 'approved' AND r2.issue_flag = 0
                     AND r2.created_at > r.created_at
                   ORDER BY r2.created_at ASC LIMIT 1
               ) END AS resolution_notes,
               (SELECT COUNT(*) FROM follow_up_actions WHERE task_instance_id = r.task_instance_id AND workspace_id = r.workspace_id) AS linked_follow_up_count
        FROM reviews r
        JOIN task_instances ti ON r.task_instance_id = ti.id
        LEFT JOIN task_templates tt ON ti.template_id = tt.id
        LEFT JOIN people p ON r.reviewer_person_id = p.id
        WHERE r.workspace_id = ? AND (r.issue_flag = 1 OR r.outcome = 'needs_follow_up')
        ) flagged
        ORDER BY CASE WHEN flagged.resolved_at IS NULL THEN 0 ELSE 1 END, flagged.created_at DESC";

    let rev_rows = sqlx::query(reviews_sql)
        .bind(workspace_id)
        .fetch_all(pool)
        .await?;

    for r in &rev_rows {
        flagged_blockers.push(map_flagged_blocker_row(r));
    }

    // 3. Fetch recent updates across workspace
    let updates = sqlx::query_as::<_, FollowUpUpdate>(
        "SELECT id, workspace_id, follow_up_action_id, author_person_id, notes, created_at
         FROM follow_up_updates
         WHERE workspace_id = ?
         ORDER BY created_at DESC",
    )
    .bind(workspace_id)
    .fetch_all(pool)
    .await?;

    Ok(FollowUpsOverview {
        follow_up_actions,
        flagged_blockers,
        updates,
    })
}

pub async fn flagged_blocker_resolve(
    pool: &SqlitePool,
    input: ResolveBlockerInput,
) -> Result<(), AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    // Empty notes are stored as NULL; the UI then shows no resolution text
    // instead of a backend-chosen default string.
    let notes = input
        .resolution_notes
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let now = Utc::now().to_rfc3339();

    if input.item_kind == "problem_observation" {
        let res = sqlx::query(
            "UPDATE observations SET resolved_at = ?, resolution_notes = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
        )
        .bind(&now)
        .bind(notes)
        .bind(&now)
        .bind(&input.item_id)
        .bind(&input.workspace_id)
        .execute(pool)
        .await?;

        if res.rows_affected() == 0 {
            return Err(AppError::not_found("observation", &input.item_id));
        }
    } else if input.item_kind == "review_flag" {
        // Record the resolution on the flagged review itself. Inserting a
        // synthetic approval would distort review and approval analytics.
        let res = sqlx::query(
            "UPDATE reviews SET resolved_at = ?, resolution_notes = ?
             WHERE id = ? AND workspace_id = ? AND (issue_flag = 1 OR outcome = 'needs_follow_up')",
        )
        .bind(&now)
        .bind(notes)
        .bind(&input.item_id)
        .bind(&input.workspace_id)
        .execute(pool)
        .await?;

        if res.rows_affected() == 0 {
            return Err(AppError::not_found("review", &input.item_id));
        }
    }
    Ok(())
}
