mod description;
mod status_mapping;

pub use status_mapping::{
    jira_board_columns, jira_board_list, jira_status_mapping_settings,
    jira_status_mapping_settings_save, resolve_jira_execution_status,
};

use description::{convert_markdown_code_blocks_to_jira, extract_jira_description};
use status_mapping::{load_status_mappings, map_jira_status_with_mappings};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use chrono::Utc;
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::application::notifications::{
    record_jira_status_change_notifications, JiraStatusChange,
};
use crate::application::workspace::{ensure_person, ensure_workspace};
use crate::domain::required;
use crate::domain::types::{
    CreateJiraConnectionInput, CreateJiraIssueFromTaskInput, CreateJiraIssueFromTaskResult,
    JiraConnection, JiraConnectionInput, JiraConnectionTest, JiraGetIssueForTaskInput,
    JiraIssueForTask, JiraIssueInput, JiraIssueLinkRecord, JiraIssueListInput, JiraIssuePreview,
    JiraIssueRecord, JiraProjectInput, JiraProjectRecord, JiraSearchInput, JiraStatusMapping,
    JiraSyncInput, JiraSyncRunRecord, JiraUserDownloadAvatarInput, JiraUserMapInput,
    JiraUserRecord, SetJiraConnectionProjectInput, SyncLinkedJiraTasksInput,
    SyncLinkedJiraTasksResult, TaskInstance, TaskListInput, UpdateJiraConnectionPatInput,
    UpdateJiraConnectionSettingsInput, WorkspaceIdInput,
};
use crate::error::AppError;
use crate::infrastructure::credentials::CredentialStore;
use crate::infrastructure::jira::{
    normalize_base_url, DataCenterJiraClient, JiraClient, JiraError, JiraIssue, JiraUser,
};

pub fn safe_jira_error(error: JiraError) -> AppError {
    AppError::Integration(error.to_string())
}

pub async fn load_jira_connection(
    pool: &SqlitePool,
    credentials: &dyn CredentialStore,
    workspace_id: &str,
    connection_id: &str,
) -> Result<(JiraConnection, String), AppError> {
    let connection = sqlx::query_as::<_, JiraConnection>(
        "SELECT id, workspace_id, name, base_url, credential_ref, auth_type, api_version,
                enabled, created_at, updated_at, selected_project_key,
                default_issue_type, default_labels, default_target_status
         FROM jira_connections WHERE id = ? AND workspace_id = ?",
    )
    .bind(connection_id)
    .bind(workspace_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Jira connection", connection_id))?;
    if connection.enabled == 0 {
        return Err(AppError::Integration(
            "Jira connection is disabled".to_owned(),
        ));
    }
    let token = credentials.get_secret(&connection.credential_ref)?;
    Ok((connection, token))
}

fn jira_issue_preview(issue: &JiraIssue) -> JiraIssuePreview {
    JiraIssuePreview {
        jira_issue_id: issue.id.clone(),
        issue_key: issue.key.clone(),
        project_key: issue
            .fields
            .project
            .as_ref()
            .and_then(|value| value.key.clone().or_else(|| value.name.clone())),
        summary: issue
            .fields
            .summary
            .clone()
            .unwrap_or_else(|| "(no summary)".to_owned()),
        status: issue
            .fields
            .status
            .as_ref()
            .and_then(|value| value.name.clone()),
        issue_type: issue
            .fields
            .issuetype
            .as_ref()
            .and_then(|value| value.name.clone()),
        assignee_display_name: issue
            .fields
            .assignee
            .as_ref()
            .and_then(|value| value.display_name.clone().or_else(|| value.name.clone())),
        parent_issue_key: issue
            .fields
            .parent
            .as_ref()
            .and_then(|value| value.key.clone()),
        labels: issue.fields.labels.clone(),
        jira_updated_at: issue.fields.updated.clone(),
    }
}

pub fn is_jira_user_inactive(user: &JiraUser) -> bool {
    if let Some(false) = user.active {
        return true;
    }
    let display_name = user.display_name.as_deref().unwrap_or("");
    let username = user.name.as_deref().unwrap_or("");
    is_jira_name_inactive(display_name, username)
}

pub fn is_jira_name_inactive(display_name: &str, username: &str) -> bool {
    let d = display_name.to_lowercase();
    let u = username.to_lowercase();

    d.contains("غیرفعال")
        || d.contains("غیر فعال")
        || d.contains("قطع همکاری")
        || d.contains("خارج شده")
        || d.contains("(inactive)")
        || d.contains("[inactive]")
        || d.contains("- inactive")
        || d.contains("(disabled)")
        || d.contains("[disabled]")
        || d.contains("(deactivated)")
        || d.contains("[deactivated]")
        || u.contains("_disabled")
        || u.contains("_inactive")
        || u.contains("_deactivated")
}

async fn upsert_jira_user(
    pool: &SqlitePool,
    connection_id: &str,
    user: &JiraUser,
) -> Result<Option<String>, AppError> {
    let account_id = user.account_id.clone();
    let username = user.name.clone();
    let Some(identifier) = account_id.clone().or_else(|| username.clone()) else {
        return Ok(None);
    };
    let existing = if let Some(account_id) = account_id.as_deref() {
        sqlx::query_scalar::<_, String>(
            "SELECT id FROM jira_users WHERE connection_id = ? AND jira_account_id = ?",
        )
        .bind(connection_id)
        .bind(account_id)
        .fetch_optional(pool)
        .await?
    } else {
        sqlx::query_scalar::<_, String>(
            "SELECT id FROM jira_users WHERE connection_id = ? AND jira_username = ?",
        )
        .bind(connection_id)
        .bind(username.as_deref().unwrap_or(&identifier))
        .fetch_optional(pool)
        .await?
    };
    let id = existing.unwrap_or_else(|| Uuid::new_v4().to_string());
    let display_name = user
        .display_name
        .clone()
        .or_else(|| user.name.clone())
        .unwrap_or_else(|| identifier.clone());
    let normalized_email = user
        .email_address
        .as_ref()
        .map(|e| e.trim().to_lowercase())
        .filter(|e| !e.is_empty());
    let now = Utc::now().to_rfc3339();

    // Check if there is a person in the workspace with matching lowercased email
    let matched_person_id = if let Some(ref em) = normalized_email {
        sqlx::query_scalar::<_, String>(
            "SELECT p.id FROM people p
             JOIN jira_connections c ON c.workspace_id = p.workspace_id
             WHERE c.id = ? AND p.email IS NOT NULL AND LOWER(TRIM(p.email)) = ?
             LIMIT 1",
        )
        .bind(connection_id)
        .bind(em)
        .fetch_optional(pool)
        .await?
    } else {
        None
    };

    let is_inactive = is_jira_user_inactive(user);
    let active_val: i64 = if is_inactive { 0 } else { 1 };
    let avatar_url = user.best_avatar_url().map(|s| s.to_string());

    sqlx::query(
        "INSERT INTO jira_users
         (id, connection_id, jira_account_id, jira_username, display_name, email, avatar_url, person_id, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET jira_account_id = excluded.jira_account_id,
           jira_username = excluded.jira_username, display_name = excluded.display_name,
           email = excluded.email,
           avatar_url = COALESCE(jira_users.avatar_url, excluded.avatar_url),
           person_id = COALESCE(jira_users.person_id, excluded.person_id),
           active = excluded.active,
           updated_at = excluded.updated_at",
    )
    .bind(&id)
    .bind(connection_id)
    .bind(&account_id)
    .bind(&username)
    .bind(&display_name)
    .bind(&normalized_email)
    .bind(&avatar_url)
    .bind(&matched_person_id)
    .bind(active_val)
    .bind(&now)
    .bind(&now)
    .execute(pool)
    .await?;
    Ok(Some(id))
}

pub async fn sync_linked_tasks_for_issue(
    pool: &SqlitePool,
    jira_issue_db_id: &str,
    issue: &JiraIssue,
    changelog: Option<&serde_json::Value>,
    mut status_changes: Option<&mut Vec<JiraStatusChange>>,
) -> Result<u32, AppError> {
    let connection_id =
        sqlx::query_scalar::<_, String>("SELECT connection_id FROM jira_issues WHERE id = ?")
            .bind(jira_issue_db_id)
            .fetch_optional(pool)
            .await?
            .ok_or_else(|| AppError::not_found("Jira issue", jira_issue_db_id))?;
    let mappings = load_status_mappings(pool, &connection_id).await?;
    let (transition_start_at, transition_completed_at) = changelog
        .map(|value| extract_status_transitions_from_changelog_with_mappings(value, &mappings))
        .unwrap_or((None, None));

    let resolution_at = issue
        .fields
        .resolutiondate
        .as_deref()
        .and_then(parse_jira_iso_to_utc);
    let updated_at_utc = issue
        .fields
        .updated
        .as_deref()
        .and_then(parse_jira_iso_to_utc);
    let created_at_utc = issue
        .fields
        .created
        .as_deref()
        .and_then(parse_jira_iso_to_utc);

    let mapped_status = issue
        .fields
        .status
        .as_ref()
        .and_then(|s| s.name.as_deref())
        .map(|name| {
            map_jira_status_with_mappings(
                name,
                issue
                    .fields
                    .status
                    .as_ref()
                    .and_then(|status| status.id.as_deref()),
                &mappings,
            )
        })
        .unwrap_or_else(|| "pending".to_owned());

    let now = Utc::now().to_rfc3339();

    // Determine target completed_at:
    let target_completed_at = if mapped_status == "completed" {
        transition_completed_at
            .clone()
            .or_else(|| resolution_at.clone())
            .or_else(|| updated_at_utc.clone())
            .or_else(|| Some(now.clone()))
    } else {
        None
    };

    // Determine target start_at:
    let target_start_at = if transition_start_at.is_some() {
        transition_start_at.clone()
    } else if mapped_status == "in_progress"
        || mapped_status == "ready_for_deploy"
        || mapped_status == "completed"
    {
        created_at_utc.clone().or_else(|| updated_at_utc.clone())
    } else {
        None
    };

    let linked_tasks = sqlx::query_as::<
        _,
        (
            String,
            String,
            String,
            Option<String>,
            Option<String>,
            String,
        ),
    >(
        "SELECT t.id, t.workspace_id, t.execution_status, t.start_at, t.completed_at, t.created_at
         FROM task_instances t
         JOIN task_jira_links l ON l.task_instance_id = t.id
         WHERE l.jira_issue_id = ?",
    )
    .bind(jira_issue_db_id)
    .fetch_all(pool)
    .await?;

    let mut updated_count = 0u32;

    for (t_id, ws_id, cur_st, cur_start_at, cur_comp_at, cur_created_at) in linked_tasks {
        // Completion is authoritative in TeamBin so users can correct the
        // exact completion timestamp for KPI calculations after finishing a task.
        // Jira must not reopen it or replace any of its timestamps during sync.
        if cur_st == "completed" {
            continue;
        }

        let status_changed = cur_st != mapped_status;

        let final_completed_at = if mapped_status == "completed" {
            target_completed_at.clone().or(cur_comp_at.clone())
        } else {
            None
        };
        let completed_changed = final_completed_at != cur_comp_at;

        let final_start_at = if target_start_at.is_some() {
            target_start_at.clone()
        } else {
            cur_start_at.clone()
        };
        let start_changed = final_start_at != cur_start_at;

        // Jira never rewrites the planned date (`due_at`/`original_due_at`):
        // analytics measure on-time delivery against that plan.

        // Align created_at if Jira issue has an earlier creation date
        let final_created_at = if let Some(ref c_ts) = created_at_utc {
            if c_ts < &cur_created_at {
                c_ts.clone()
            } else {
                cur_created_at.clone()
            }
        } else {
            cur_created_at.clone()
        };
        let created_changed = final_created_at != cur_created_at;

        if status_changed || completed_changed || start_changed || created_changed {
            let transition_occurred_at = final_completed_at
                .as_deref()
                .or(final_start_at.as_deref())
                .unwrap_or(&now);

            sqlx::query(
                "UPDATE task_instances
                 SET execution_status = ?,
                     start_at = ?,
                     completed_at = ?,
                     created_at = ?,
                     updated_at = ?
                 WHERE id = ? AND workspace_id = ?",
            )
            .bind(&mapped_status)
            .bind(&final_start_at)
            .bind(&final_completed_at)
            .bind(&final_created_at)
            .bind(&now)
            .bind(&t_id)
            .bind(&ws_id)
            .execute(pool)
            .await?;

            if status_changed {
                let _ = sqlx::query(
                    "INSERT INTO task_events (
                        id, workspace_id, task_instance_id, event_type,
                        from_execution_status, to_execution_status,
                        from_verification_status, to_verification_status,
                        from_due_at, to_due_at, metadata_json, occurred_at
                    ) VALUES (?, ?, ?, 'execution_status_changed', ?, ?, NULL, NULL, NULL, NULL, '{}', ?)",
                )
                .bind(Uuid::new_v4().to_string())
                .bind(&ws_id)
                .bind(&t_id)
                .bind(&cur_st)
                .bind(&mapped_status)
                .bind(transition_occurred_at)
                .execute(pool)
                .await;
            }

            // Collected for the caller, which announces the whole sync at once.
            if let Some(changes) = status_changes.as_deref_mut().filter(|_| status_changed) {
                let task_title: String = sqlx::query_scalar(
                    "SELECT tt.name
                     FROM task_instances ti
                     JOIN task_templates tt ON tt.id = ti.template_id
                     WHERE ti.id = ?",
                )
                .bind(&t_id)
                .fetch_optional(pool)
                .await
                .ok()
                .flatten()
                .unwrap_or_else(|| issue.key.clone());

                let issue_url: Option<String> = sqlx::query_scalar(
                    "SELECT RTRIM(base_url, '/') || '/browse/' || ?
                     FROM jira_connections WHERE id = ?",
                )
                .bind(&issue.key)
                .bind(&connection_id)
                .fetch_optional(pool)
                .await
                .ok()
                .flatten();

                let jira_status_name = issue
                    .fields
                    .status
                    .as_ref()
                    .and_then(|s| s.name.as_deref())
                    .unwrap_or(&mapped_status);

                changes.push(JiraStatusChange {
                    workspace_id: ws_id.clone(),
                    task_instance_id: t_id.clone(),
                    task_title,
                    issue_key: issue.key.clone(),
                    jira_status: jira_status_name.to_owned(),
                    from_execution_status: cur_st.clone(),
                    to_execution_status: mapped_status.clone(),
                    issue_url,
                });
            }

            updated_count += 1;
        }
    }

    Ok(updated_count)
}

// Persist only the Jira aggregate. Linked TeamBin tasks are synchronized by
// the caller after it has had a chance to load the changelog, so completion
// timestamps are applied once and then remain locally authoritative.
async fn upsert_jira_issue(
    pool: &SqlitePool,
    connection_id: &str,
    issue: &JiraIssue,
) -> Result<(JiraIssueRecord, bool), AppError> {
    let existing = sqlx::query_scalar::<_, String>(
        "SELECT id FROM jira_issues WHERE connection_id = ? AND jira_issue_id = ?",
    )
    .bind(connection_id)
    .bind(&issue.id)
    .fetch_optional(pool)
    .await?;
    let assignee_id = if let Some(user) = issue.fields.assignee.as_ref() {
        upsert_jira_user(pool, connection_id, user).await?
    } else {
        None
    };
    let id = existing
        .clone()
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let preview = jira_issue_preview(issue);
    let description = extract_jira_description(&issue.fields.description);
    let priority = issue.fields.priority.as_ref().and_then(|p| p.name.clone());
    let labels_json =
        serde_json::to_string(&issue.fields.labels).unwrap_or_else(|_| "[]".to_owned());
    let now = Utc::now().to_rfc3339();
    let created_at = issue
        .fields
        .created
        .as_deref()
        .and_then(parse_jira_iso_to_utc)
        .unwrap_or_else(|| now.clone());
    sqlx::query(
        "INSERT INTO jira_issues
         (id, connection_id, jira_issue_id, issue_key, project_key, summary, description, priority, status, issue_type,
          assignee_jira_user_id, parent_issue_key, labels_json, jira_updated_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET issue_key = excluded.issue_key,
           project_key = excluded.project_key, summary = excluded.summary,
           description = excluded.description, priority = excluded.priority,
           status = excluded.status,
           issue_type = excluded.issue_type, assignee_jira_user_id = excluded.assignee_jira_user_id,
           parent_issue_key = excluded.parent_issue_key,
           labels_json = excluded.labels_json,
           jira_updated_at = excluded.jira_updated_at,
           created_at = excluded.created_at,
           updated_at = excluded.updated_at",
    )
    .bind(&id)
    .bind(connection_id)
    .bind(&issue.id)
    .bind(&issue.key)
    .bind(&preview.project_key)
    .bind(&preview.summary)
    .bind(&description)
    .bind(&priority)
    .bind(&preview.status)
    .bind(&preview.issue_type)
    .bind(&assignee_id)
    .bind(&preview.parent_issue_key)
    .bind(&labels_json)
    .bind(&preview.jira_updated_at)
    .bind(&created_at)
    .bind(&now)
    .bind(&now)
    .execute(pool)
    .await?;
    let record = sqlx::query_as::<_, JiraIssueRecord>(
        "SELECT id, connection_id, jira_issue_id, issue_key, project_key, summary, description, priority, status, issue_type,
                assignee_jira_user_id, parent_issue_key, labels_json, jira_updated_at, created_at, updated_at
         FROM jira_issues WHERE id = ?",
    )
    .bind(&id)
    .fetch_one(pool)
    .await?;

    sqlx::query("DELETE FROM jira_issue_links WHERE jira_issue_id = ?")
        .bind(&record.id)
        .execute(pool)
        .await?;
    if let Some(links) = issue.fields.issuelinks.as_ref() {
        for link in links {
            let Some(linked_issue_key) = link
                .inward_issue
                .as_ref()
                .and_then(|value| value.key.clone())
                .or_else(|| {
                    link.outward_issue
                        .as_ref()
                        .and_then(|value| value.key.clone())
                })
            else {
                continue;
            };
            let link_type = link
                .link_type
                .as_ref()
                .and_then(|value| value.name.clone())
                .or_else(|| {
                    link.link_type
                        .as_ref()
                        .and_then(|value| value.outward.clone())
                })
                .unwrap_or_else(|| "related".to_owned());
            sqlx::query(
                "INSERT OR IGNORE INTO jira_issue_links
                 (id, connection_id, jira_issue_id, link_type, linked_issue_key, created_at)
                 VALUES (?, ?, ?, ?, ?, ?)",
            )
            .bind(Uuid::new_v4().to_string())
            .bind(connection_id)
            .bind(&record.id)
            .bind(&link_type)
            .bind(&linked_issue_key)
            .bind(&now)
            .execute(pool)
            .await?;
        }
    }
    Ok((record, existing.is_none()))
}

pub async fn jira_connection_list(
    pool: &SqlitePool,
    input: WorkspaceIdInput,
) -> Result<Vec<JiraConnection>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    Ok(sqlx::query_as::<_, JiraConnection>(
        "SELECT id, workspace_id, name, base_url, credential_ref, auth_type, api_version,
                enabled, created_at, updated_at, selected_project_key,
                default_issue_type, default_labels, default_target_status
         FROM jira_connections WHERE workspace_id = ? ORDER BY name",
    )
    .bind(&input.workspace_id)
    .fetch_all(pool)
    .await?)
}

pub async fn jira_connection_create(
    pool: &SqlitePool,
    credentials: &dyn CredentialStore,
    input: CreateJiraConnectionInput,
) -> Result<JiraConnection, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let name = required(input.name, "Jira connection name")?;
    let base_url = normalize_base_url(&input.base_url).map_err(safe_jira_error)?;
    let token = required(input.personal_access_token, "Jira personal access token")?;
    let id = Uuid::new_v4().to_string();
    let credential_ref = Uuid::new_v4().to_string();
    credentials.set_secret(&credential_ref, &token)?;
    let created_at = Utc::now().to_rfc3339();
    let result = sqlx::query(
        "INSERT INTO jira_connections
         (id, workspace_id, name, base_url, credential_ref, auth_type, api_version, enabled, created_at, updated_at, selected_project_key, default_labels)
         VALUES (?, ?, ?, ?, ?, 'pat', '2', 1, ?, ?, ?, '')",
    )
    .bind(&id)
    .bind(&input.workspace_id)
    .bind(&name)
    .bind(&base_url)
    .bind(&credential_ref)
    .bind(&created_at)
    .bind(&created_at)
    .bind(&input.selected_project_key)
    .execute(pool)
    .await;
    if let Err(error) = result {
        let _ = credentials.delete_secret(&credential_ref);
        return Err(AppError::Database(error));
    }
    Ok(JiraConnection {
        id,
        workspace_id: input.workspace_id,
        name,
        base_url,
        credential_ref,
        auth_type: "pat".to_owned(),
        api_version: "2".to_owned(),
        enabled: 1,
        created_at: created_at.clone(),
        updated_at: created_at,
        selected_project_key: input.selected_project_key,
        default_issue_type: Some("Task".to_string()),
        default_labels: Some(String::new()),
        default_target_status: Some("ready to develop".to_string()),
    })
}

pub async fn jira_connection_delete(
    pool: &SqlitePool,
    credentials: &dyn CredentialStore,
    input: JiraConnectionInput,
) -> Result<(), AppError> {
    let connection = sqlx::query_as::<_, JiraConnection>(
        "SELECT id, workspace_id, name, base_url, credential_ref, auth_type, api_version,
                enabled, created_at, updated_at, selected_project_key,
                default_issue_type, default_labels, default_target_status
         FROM jira_connections WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.connection_id)
    .bind(&input.workspace_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Jira connection", &input.connection_id))?;

    let mut tx = pool.begin().await?;

    // 1. Delete all task Jira links referencing issues belonging to this connection
    sqlx::query(
        "DELETE FROM task_jira_links WHERE jira_issue_id IN (
             SELECT id FROM jira_issues WHERE connection_id = ?
         )",
    )
    .bind(&input.connection_id)
    .execute(&mut *tx)
    .await?;

    // 2. Delete all issue links for this connection
    sqlx::query("DELETE FROM jira_issue_links WHERE connection_id = ?")
        .bind(&input.connection_id)
        .execute(&mut *tx)
        .await?;

    // 3. Delete all issues for this connection
    sqlx::query("DELETE FROM jira_issues WHERE connection_id = ?")
        .bind(&input.connection_id)
        .execute(&mut *tx)
        .await?;

    // 4. Delete all Jira users discovered or mapped under this connection
    sqlx::query("DELETE FROM jira_users WHERE connection_id = ?")
        .bind(&input.connection_id)
        .execute(&mut *tx)
        .await?;

    // 5. Delete all Jira projects discovered under this connection
    sqlx::query("DELETE FROM jira_projects WHERE connection_id = ?")
        .bind(&input.connection_id)
        .execute(&mut *tx)
        .await?;

    // 6. Delete all sync runs for this connection
    sqlx::query("DELETE FROM jira_sync_runs WHERE connection_id = ?")
        .bind(&input.connection_id)
        .execute(&mut *tx)
        .await?;

    // 7. Delete the connection record itself
    sqlx::query("DELETE FROM jira_connections WHERE id = ? AND workspace_id = ?")
        .bind(&input.connection_id)
        .bind(&input.workspace_id)
        .execute(&mut *tx)
        .await?;

    tx.commit().await?;

    let _ = credentials.delete_secret(&connection.credential_ref);
    Ok(())
}

pub async fn jira_connection_set_project(
    pool: &SqlitePool,
    input: SetJiraConnectionProjectInput,
) -> Result<JiraConnection, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let now = Utc::now().to_rfc3339();
    let rows_affected = sqlx::query(
        "UPDATE jira_connections SET selected_project_key = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.project_key)
    .bind(&now)
    .bind(&input.connection_id)
    .bind(&input.workspace_id)
    .execute(pool)
    .await?
    .rows_affected();

    if rows_affected == 0 {
        return Err(AppError::not_found("Jira connection", &input.connection_id));
    }

    sqlx::query_as::<_, JiraConnection>(
        "SELECT id, workspace_id, name, base_url, credential_ref, auth_type, api_version,
                enabled, created_at, updated_at, selected_project_key,
                default_issue_type, default_labels, default_target_status
         FROM jira_connections WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.connection_id)
    .bind(&input.workspace_id)
    .fetch_one(pool)
    .await
    .map_err(AppError::from)
}

pub async fn jira_connection_update_settings(
    pool: &SqlitePool,
    input: UpdateJiraConnectionSettingsInput,
) -> Result<JiraConnection, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let now = Utc::now().to_rfc3339();
    let rows_affected = sqlx::query(
        "UPDATE jira_connections
         SET selected_project_key = ?,
             default_issue_type = ?,
             default_labels = COALESCE(?, default_labels),
             default_target_status = ?,
             updated_at = ?
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.selected_project_key)
    .bind(input.default_issue_type.as_deref().unwrap_or("Task"))
    .bind(&input.default_labels)
    .bind(
        input
            .default_target_status
            .as_deref()
            .unwrap_or("ready to develop"),
    )
    .bind(&now)
    .bind(&input.connection_id)
    .bind(&input.workspace_id)
    .execute(pool)
    .await?
    .rows_affected();

    if rows_affected == 0 {
        return Err(AppError::not_found("Jira connection", &input.connection_id));
    }

    sqlx::query_as::<_, JiraConnection>(
        "SELECT id, workspace_id, name, base_url, credential_ref, auth_type, api_version,
                enabled, created_at, updated_at, selected_project_key,
                default_issue_type, default_labels, default_target_status
         FROM jira_connections WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.connection_id)
    .bind(&input.workspace_id)
    .fetch_one(pool)
    .await
    .map_err(AppError::from)
}

pub async fn jira_connection_update_pat(
    pool: &SqlitePool,
    credentials: &dyn CredentialStore,
    input: UpdateJiraConnectionPatInput,
) -> Result<JiraConnection, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let token = input.token.trim();
    if token.is_empty() {
        return Err(AppError::InvalidInput(
            "Personal Access Token cannot be empty".to_owned(),
        ));
    }

    let connection = sqlx::query_as::<_, JiraConnection>(
        "SELECT id, workspace_id, name, base_url, credential_ref, auth_type, api_version,
                enabled, created_at, updated_at, selected_project_key,
                default_issue_type, default_labels, default_target_status
         FROM jira_connections WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.connection_id)
    .bind(&input.workspace_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Jira connection", &input.connection_id))?;

    // Store the updated token in the credential store (encrypted vault)
    credentials.set_secret(&connection.credential_ref, token)?;

    let now = Utc::now().to_rfc3339();
    sqlx::query("UPDATE jira_connections SET updated_at = ? WHERE id = ? AND workspace_id = ?")
        .bind(&now)
        .bind(&input.connection_id)
        .bind(&input.workspace_id)
        .execute(pool)
        .await?;

    let mut updated = connection;
    updated.updated_at = now;
    Ok(updated)
}

pub async fn jira_connection_test_with_client(
    connection_id: &str,
    client: &dyn JiraClient,
) -> Result<JiraConnectionTest, AppError> {
    let user = client.current_user().await.map_err(safe_jira_error)?;
    Ok(JiraConnectionTest {
        connection_id: connection_id.to_owned(),
        display_name: user.display_name.or(user.name),
        status: "ok".to_owned(),
    })
}

pub(super) async fn ensure_jira_connection_exists(
    pool: &SqlitePool,
    workspace_id: &str,
    connection_id: &str,
) -> Result<(), AppError> {
    let exists = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM jira_connections WHERE id = ? AND workspace_id = ?",
    )
    .bind(connection_id)
    .bind(workspace_id)
    .fetch_one(pool)
    .await?;
    if exists == 0 {
        return Err(AppError::not_found("Jira connection", connection_id));
    }
    Ok(())
}

pub(super) async fn open_jira_client<'a>(
    pool: &SqlitePool,
    http_client: &'a reqwest::Client,
    credentials: &dyn CredentialStore,
    workspace_id: &str,
    connection_id: &str,
) -> Result<(JiraConnection, DataCenterJiraClient<'a>), AppError> {
    let (connection, token) =
        load_jira_connection(pool, credentials, workspace_id, connection_id).await?;
    let client = DataCenterJiraClient::new(http_client, &connection.base_url, &token)
        .map_err(safe_jira_error)?;
    Ok((connection, client))
}

pub async fn jira_connection_test(
    pool: &SqlitePool,
    http_client: &reqwest::Client,
    credentials: &dyn CredentialStore,
    input: JiraConnectionInput,
) -> Result<JiraConnectionTest, AppError> {
    let (connection, client) = open_jira_client(
        pool,
        http_client,
        credentials,
        &input.workspace_id,
        &input.connection_id,
    )
    .await?;
    jira_connection_test_with_client(&connection.id, &client).await
}

pub async fn jira_project_list(
    pool: &SqlitePool,
    input: JiraConnectionInput,
) -> Result<Vec<JiraProjectRecord>, AppError> {
    ensure_jira_connection_exists(pool, &input.workspace_id, &input.connection_id).await?;
    Ok(sqlx::query_as::<_, JiraProjectRecord>(
        "SELECT id, connection_id, jira_project_id, project_key, name, created_at, updated_at
         FROM jira_projects WHERE connection_id = ? ORDER BY project_key",
    )
    .bind(&input.connection_id)
    .fetch_all(pool)
    .await?)
}

pub async fn jira_project_discover_with_client(
    pool: &SqlitePool,
    workspace_id: &str,
    connection_id: &str,
    client: &dyn JiraClient,
) -> Result<Vec<JiraProjectRecord>, AppError> {
    let projects = client.projects().await.map_err(safe_jira_error)?;
    let now = Utc::now().to_rfc3339();
    for project in projects {
        let id = sqlx::query_scalar::<_, String>(
            "SELECT id FROM jira_projects WHERE connection_id = ? AND jira_project_id = ?",
        )
        .bind(connection_id)
        .bind(&project.id)
        .fetch_optional(pool)
        .await?
        .unwrap_or_else(|| Uuid::new_v4().to_string());
        sqlx::query(
            "INSERT INTO jira_projects
             (id, connection_id, jira_project_id, project_key, name, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET project_key = excluded.project_key,
               name = excluded.name, updated_at = excluded.updated_at",
        )
        .bind(&id)
        .bind(connection_id)
        .bind(&project.id)
        .bind(&project.key)
        .bind(&project.name)
        .bind(&now)
        .bind(&now)
        .execute(pool)
        .await?;
    }
    jira_project_list(
        pool,
        JiraConnectionInput {
            workspace_id: workspace_id.to_owned(),
            connection_id: connection_id.to_owned(),
        },
    )
    .await
}

pub async fn jira_project_discover(
    pool: &SqlitePool,
    http_client: &reqwest::Client,
    credentials: &dyn CredentialStore,
    input: JiraConnectionInput,
) -> Result<Vec<JiraProjectRecord>, AppError> {
    let (connection, client) = open_jira_client(
        pool,
        http_client,
        credentials,
        &input.workspace_id,
        &input.connection_id,
    )
    .await?;
    jira_project_discover_with_client(pool, &input.workspace_id, &connection.id, &client).await
}

pub async fn jira_user_list(
    pool: &SqlitePool,
    input: JiraConnectionInput,
) -> Result<Vec<JiraUserRecord>, AppError> {
    ensure_jira_connection_exists(pool, &input.workspace_id, &input.connection_id).await?;

    // Auto-link any unmapped users where lowercased email matches a workspace person
    let now = Utc::now().to_rfc3339();
    let _ = sqlx::query(
        "UPDATE jira_users
         SET person_id = (
             SELECT p.id FROM people p
             JOIN jira_connections c ON c.workspace_id = p.workspace_id
             WHERE c.id = jira_users.connection_id
               AND p.email IS NOT NULL
               AND LOWER(TRIM(p.email)) = LOWER(TRIM(jira_users.email))
             LIMIT 1
         ),
         updated_at = ?
         WHERE connection_id = ?
           AND person_id IS NULL
           AND email IS NOT NULL
           AND TRIM(email) != ''
           AND EXISTS (
               SELECT 1 FROM people p
               JOIN jira_connections c ON c.workspace_id = p.workspace_id
               WHERE c.id = jira_users.connection_id
                 AND p.email IS NOT NULL
                 AND LOWER(TRIM(p.email)) = LOWER(TRIM(jira_users.email))
           )",
    )
    .bind(&now)
    .bind(&input.connection_id)
    .execute(pool)
    .await;

    Ok(sqlx::query_as::<_, JiraUserRecord>(
        "SELECT id, connection_id, jira_account_id, jira_username, display_name, email, avatar_url,
                person_id, active, created_at, updated_at
         FROM jira_users WHERE connection_id = ? AND active = 1 ORDER BY display_name",
    )
    .bind(&input.connection_id)
    .fetch_all(pool)
    .await?)
}

pub async fn jira_user_discover_with_client(
    pool: &SqlitePool,
    connection_id: &str,
    project_key: &str,
    client: &dyn JiraClient,
) -> Result<Vec<JiraUserRecord>, AppError> {
    let users = client
        .assignable_users(project_key)
        .await
        .map_err(safe_jira_error)?;

    let mut active_identities: std::collections::HashSet<String> = std::collections::HashSet::new();

    for user in &users {
        if let Some(ref acc) = user.account_id {
            active_identities.insert(acc.clone());
        }
        if let Some(ref uname) = user.name {
            active_identities.insert(uname.clone());
        }
        let _ = upsert_jira_user(pool, connection_id, user).await?;
    }

    // Check all existing jira_users in the database for this connection that are marked active = 1
    let existing_active_rows: Vec<(String, Option<String>, Option<String>, String)> = sqlx::query_as(
        "SELECT id, jira_account_id, jira_username, display_name FROM jira_users WHERE connection_id = ? AND active = 1",
    )
    .bind(connection_id)
    .fetch_all(pool)
    .await?;

    let now = Utc::now().to_rfc3339();

    for (db_id, acc_id, uname, dname) in existing_active_rows {
        let is_in_assignable = acc_id
            .as_ref()
            .is_some_and(|a| active_identities.contains(a))
            || uname
                .as_ref()
                .is_some_and(|u| active_identities.contains(u));

        if !is_in_assignable {
            // User was previously active, but is no longer in Jira's assignable users list
            let fetched = client.user(uname.as_deref(), acc_id.as_deref()).await;

            match fetched {
                Ok(remote_user) => {
                    let is_inactive = is_jira_user_inactive(&remote_user);
                    if is_inactive {
                        let updated_dname = remote_user.display_name.unwrap_or(dname);
                        let _ = sqlx::query(
                            "UPDATE jira_users SET active = 0, display_name = ?, updated_at = ? WHERE id = ?",
                        )
                        .bind(&updated_dname)
                        .bind(&now)
                        .bind(&db_id)
                        .execute(pool)
                        .await;
                    }
                }
                Err(JiraError::Remote { status: 404, .. }) => {
                    // User was deleted/deactivated from Jira directory entirely
                    let _ = sqlx::query(
                        "UPDATE jira_users SET active = 0, updated_at = ? WHERE id = ?",
                    )
                    .bind(&now)
                    .bind(&db_id)
                    .execute(pool)
                    .await;
                }
                Err(_) => {
                    if is_jira_name_inactive(&dname, uname.as_deref().unwrap_or("")) {
                        let _ = sqlx::query(
                            "UPDATE jira_users SET active = 0, updated_at = ? WHERE id = ?",
                        )
                        .bind(&now)
                        .bind(&db_id)
                        .execute(pool)
                        .await;
                    }
                }
            }
        }
    }

    Ok(sqlx::query_as::<_, JiraUserRecord>(
        "SELECT id, connection_id, jira_account_id, jira_username, display_name, email, avatar_url,
                person_id, active, created_at, updated_at
         FROM jira_users WHERE connection_id = ? AND active = 1 ORDER BY display_name",
    )
    .bind(connection_id)
    .fetch_all(pool)
    .await?)
}

pub async fn jira_user_discover(
    pool: &SqlitePool,
    http_client: &reqwest::Client,
    credentials: &dyn CredentialStore,
    input: JiraProjectInput,
) -> Result<Vec<JiraUserRecord>, AppError> {
    let (connection, client) = open_jira_client(
        pool,
        http_client,
        credentials,
        &input.workspace_id,
        &input.connection_id,
    )
    .await?;
    jira_user_discover_with_client(pool, &connection.id, &input.project_key, &client).await
}

pub async fn jira_user_map(
    pool: &SqlitePool,
    input: JiraUserMapInput,
) -> Result<JiraUserRecord, AppError> {
    if let Some(person_id) = input.person_id.as_deref() {
        ensure_person(pool, &input.workspace_id, person_id).await?;
    }
    let result = sqlx::query(
        "UPDATE jira_users SET person_id = ?, updated_at = ?
         WHERE id = ? AND connection_id IN (SELECT id FROM jira_connections WHERE id = ? AND workspace_id = ?)",
    )
    .bind(&input.person_id)
    .bind(Utc::now().to_rfc3339())
    .bind(&input.jira_user_id)
    .bind(&input.connection_id)
    .bind(&input.workspace_id)
    .execute(pool)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("Jira user", &input.jira_user_id));
    }
    sqlx::query_as::<_, JiraUserRecord>(
        "SELECT id, connection_id, jira_account_id, jira_username, display_name, email, avatar_url,
                person_id, active, created_at, updated_at FROM jira_users WHERE id = ?",
    )
    .bind(&input.jira_user_id)
    .fetch_one(pool)
    .await
    .map_err(AppError::from)
}

pub async fn jira_user_download_avatar_with_client(
    pool: &SqlitePool,
    connection_id: &str,
    jira_user_id: &str,
    client: &dyn JiraClient,
) -> Result<Option<String>, AppError> {
    let user_row: Option<(Option<String>, Option<String>, Option<String>)> = sqlx::query_as(
        "SELECT jira_username, jira_account_id, avatar_url FROM jira_users WHERE id = ? AND connection_id = ?",
    )
    .bind(jira_user_id)
    .bind(connection_id)
    .fetch_optional(pool)
    .await?;

    let Some((username, account_id, avatar_url)) = user_row else {
        return Err(AppError::not_found("Jira user", jira_user_id));
    };

    // If already a base64 data URI, return cached version
    if let Some(ref av) = avatar_url {
        if av.starts_with("data:image/") {
            return Ok(Some(av.clone()));
        }
    }

    // Determine avatar URL to fetch
    let target_avatar_url = if let Some(ref av) = avatar_url {
        Some(av.clone())
    } else {
        // Query user details from Jira if avatar_url is not in DB yet
        let fetched_user = client
            .user(username.as_deref(), account_id.as_deref())
            .await
            .ok();
        fetched_user.and_then(|u| u.best_avatar_url().map(|s| s.to_string()))
    };

    let Some(url_to_download) = target_avatar_url else {
        return Ok(None);
    };

    // Download the avatar image
    let (bytes, mime) = client
        .download_avatar(&url_to_download)
        .await
        .map_err(safe_jira_error)?;

    if bytes.is_empty() {
        return Ok(None);
    }

    let data_uri = format!("data:{};base64,{}", mime, BASE64.encode(&bytes));

    // Cache the data URI in DB
    let now = Utc::now().to_rfc3339();
    let _ = sqlx::query(
        "UPDATE jira_users SET avatar_url = ?, updated_at = ? WHERE id = ? AND connection_id = ?",
    )
    .bind(&data_uri)
    .bind(&now)
    .bind(jira_user_id)
    .bind(connection_id)
    .execute(pool)
    .await;

    // If this Jira user is already mapped to a person without an avatar, update person too
    let _ = sqlx::query(
        "UPDATE people SET avatar_url = ? WHERE id = (
            SELECT person_id FROM jira_users WHERE id = ? AND connection_id = ?
         ) AND (avatar_url IS NULL OR avatar_url = '')",
    )
    .bind(&data_uri)
    .bind(jira_user_id)
    .bind(connection_id)
    .execute(pool)
    .await;

    Ok(Some(data_uri))
}

pub async fn jira_user_download_avatar(
    pool: &SqlitePool,
    http_client: &reqwest::Client,
    credentials: &dyn CredentialStore,
    input: JiraUserDownloadAvatarInput,
) -> Result<Option<String>, AppError> {
    let (connection, client) = open_jira_client(
        pool,
        http_client,
        credentials,
        &input.workspace_id,
        &input.connection_id,
    )
    .await?;
    jira_user_download_avatar_with_client(pool, &connection.id, &input.jira_user_id, &client).await
}

pub async fn jira_search_with_client(
    input: &JiraSearchInput,
    client: &dyn JiraClient,
) -> Result<Vec<JiraIssuePreview>, AppError> {
    let jql = required(input.jql.clone(), "JQL")?;
    let start_at = input.start_at.unwrap_or(0).max(0);
    let max_results = input.max_results.unwrap_or(50).clamp(1, 100);
    Ok(client
        .search_issues(&jql, start_at, max_results)
        .await
        .map_err(safe_jira_error)?
        .issues
        .iter()
        .map(jira_issue_preview)
        .collect())
}

pub async fn jira_search(
    pool: &SqlitePool,
    http_client: &reqwest::Client,
    credentials: &dyn CredentialStore,
    input: JiraSearchInput,
) -> Result<Vec<JiraIssuePreview>, AppError> {
    let (_, client) = open_jira_client(
        pool,
        http_client,
        credentials,
        &input.workspace_id,
        &input.connection_id,
    )
    .await?;
    jira_search_with_client(&input, &client).await
}

pub async fn jira_issue_import_with_client(
    pool: &SqlitePool,
    connection_id: &str,
    issue_key: &str,
    client: &dyn JiraClient,
) -> Result<JiraIssueRecord, AppError> {
    let issue_key = required(issue_key.to_owned(), "Jira issue key")?;
    let issue = match client.issue(&issue_key).await {
        Ok(issue) => issue,
        Err(JiraError::Remote { status: 404, .. }) => {
            return Err(AppError::Localized(crate::error::LocalizedError {
                code: "not_found",
                key: "errors.jiraIssueMissing",
                params: vec![("issueKey", issue_key.to_string())],
            }));
        }
        Err(err) => return Err(safe_jira_error(err)),
    };
    let (rec, _) = upsert_jira_issue(pool, connection_id, &issue).await?;
    let changelog = client.changelog(&issue_key, 0, 100).await.ok();
    let _ = sync_linked_tasks_for_issue(pool, &rec.id, &issue, changelog.as_ref(), None).await;
    Ok(rec)
}

pub async fn jira_issue_import(
    pool: &SqlitePool,
    http_client: &reqwest::Client,
    credentials: &dyn CredentialStore,
    input: JiraIssueInput,
) -> Result<JiraIssueRecord, AppError> {
    let (connection, client) = open_jira_client(
        pool,
        http_client,
        credentials,
        &input.workspace_id,
        &input.connection_id,
    )
    .await?;
    jira_issue_import_with_client(pool, &connection.id, &input.issue_key, &client).await
}

pub async fn jira_issue_list(
    pool: &SqlitePool,
    input: JiraIssueListInput,
) -> Result<Vec<JiraIssueRecord>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    Ok(sqlx::query_as::<_, JiraIssueRecord>(
        "SELECT i.id, i.connection_id, i.jira_issue_id, i.issue_key, i.project_key, i.summary,
                i.description, i.priority,
                i.status, i.issue_type, i.assignee_jira_user_id, i.parent_issue_key,
                i.labels_json,
                i.jira_updated_at, i.created_at, i.updated_at
         FROM jira_issues i
         JOIN jira_connections c ON c.id = i.connection_id
         WHERE c.workspace_id = ? AND (? IS NULL OR i.connection_id = ?)
         ORDER BY COALESCE(i.jira_updated_at, i.updated_at) DESC LIMIT 500",
    )
    .bind(&input.workspace_id)
    .bind(&input.connection_id)
    .bind(&input.connection_id)
    .fetch_all(pool)
    .await?)
}

pub async fn jira_issue_links_list(
    pool: &SqlitePool,
    input: JiraIssueInput,
) -> Result<Vec<JiraIssueLinkRecord>, AppError> {
    let issue_id = sqlx::query_scalar::<_, String>(
        "SELECT i.id FROM jira_issues i
         JOIN jira_connections c ON c.id = i.connection_id
         WHERE c.workspace_id = ? AND i.connection_id = ? AND i.issue_key = ?",
    )
    .bind(&input.workspace_id)
    .bind(&input.connection_id)
    .bind(input.issue_key.trim())
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Jira issue", &input.issue_key))?;
    Ok(sqlx::query_as::<_, JiraIssueLinkRecord>(
        "SELECT id, connection_id, jira_issue_id, link_type, linked_issue_key, created_at
         FROM jira_issue_links WHERE jira_issue_id = ? ORDER BY link_type, linked_issue_key",
    )
    .bind(&issue_id)
    .fetch_all(pool)
    .await?)
}

pub async fn jira_issue_changelog(
    pool: &SqlitePool,
    http_client: &reqwest::Client,
    credentials: &dyn CredentialStore,
    input: JiraIssueInput,
) -> Result<serde_json::Value, AppError> {
    let (_, client) = open_jira_client(
        pool,
        http_client,
        credentials,
        &input.workspace_id,
        &input.connection_id,
    )
    .await?;
    let issue_key = required(input.issue_key, "Jira issue key")?;
    client
        .changelog(&issue_key, 0, 100)
        .await
        .map_err(safe_jira_error)
}

pub fn format_jql_date(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_matches('\'').trim_matches('"');
    if trimmed.is_empty() {
        return None;
    }

    // 1. Try parsing RFC 3339 with timezone (e.g. "2026-11-14T17:08:47.312+03:30", "2026-11-14T17:08:47Z")
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(trimmed) {
        return Some(dt.format("%Y-%m-%d %H:%M").to_string());
    }

    // 2. Try parsing Jira's non-standard ISO offset without colon (e.g. "2026-10-07T13:51:49.000+0330")
    if let Ok(dt) = chrono::DateTime::parse_from_str(trimmed, "%Y-%m-%dT%H:%M:%S%.f%z") {
        return Some(dt.format("%Y-%m-%d %H:%M").to_string());
    }
    if let Ok(dt) = chrono::DateTime::parse_from_str(trimmed, "%Y-%m-%dT%H:%M:%S%z") {
        return Some(dt.format("%Y-%m-%d %H:%M").to_string());
    }

    // 3. Try parsing naive ISO formats (e.g. "2026-10-07T13:51:49.000", "2026-10-07T13:51:49", "2026-10-07 13:51:49")
    if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%dT%H:%M:%S%.f") {
        return Some(dt.format("%Y-%m-%d %H:%M").to_string());
    }
    if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%dT%H:%M:%S") {
        return Some(dt.format("%Y-%m-%d %H:%M").to_string());
    }
    if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%d %H:%M:%S") {
        return Some(dt.format("%Y-%m-%d %H:%M").to_string());
    }

    // 4. Check if already in valid Jira format: "YYYY-MM-DD HH:mm" or "YYYY/MM/DD HH:mm"
    if trimmed.len() == 16
        && (trimmed.chars().nth(4) == Some('-') || trimmed.chars().nth(4) == Some('/'))
        && (trimmed.chars().nth(7) == Some('-') || trimmed.chars().nth(7) == Some('/'))
        && (trimmed.chars().nth(10) == Some(' ') || trimmed.chars().nth(10) == Some('T'))
        && trimmed.chars().nth(13) == Some(':')
    {
        let date_part = trimmed[0..10].replace('/', "-");
        let time_part = &trimmed[11..16];
        return Some(format!("{date_part} {time_part}"));
    }

    // 5. Check if in date-only format: "YYYY-MM-DD" or "YYYY/MM/DD"
    if trimmed.len() == 10
        && (trimmed.chars().nth(4) == Some('-') || trimmed.chars().nth(4) == Some('/'))
        && (trimmed.chars().nth(7) == Some('-') || trimmed.chars().nth(7) == Some('/'))
    {
        return Some(trimmed.replace('/', "-"));
    }

    // 6. Substring fallback if starting with YYYY-MM-DD
    if trimmed.len() >= 10 {
        let b = trimmed.as_bytes();
        let is_digit = |c: u8| c.is_ascii_digit();
        if is_digit(b[0])
            && is_digit(b[1])
            && is_digit(b[2])
            && is_digit(b[3])
            && (b[4] == b'-' || b[4] == b'/')
            && is_digit(b[5])
            && is_digit(b[6])
            && (b[7] == b'-' || b[7] == b'/')
            && is_digit(b[8])
            && is_digit(b[9])
        {
            let date_part = trimmed[0..10].replace('/', "-");
            if trimmed.len() >= 16
                && (b[10] == b'T' || b[10] == b' ')
                && is_digit(b[11])
                && is_digit(b[12])
                && b[13] == b':'
                && is_digit(b[14])
                && is_digit(b[15])
            {
                let time_part = &trimmed[11..16];
                return Some(format!("{date_part} {time_part}"));
            }
            return Some(date_part);
        }
    }

    None
}

pub fn parse_jira_iso_to_utc(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(trimmed) {
        return Some(dt.with_timezone(&Utc).to_rfc3339());
    }
    if let Ok(dt) = chrono::DateTime::parse_from_str(trimmed, "%Y-%m-%dT%H:%M:%S%.f%z") {
        return Some(dt.with_timezone(&Utc).to_rfc3339());
    }
    if let Ok(dt) = chrono::DateTime::parse_from_str(trimmed, "%Y-%m-%dT%H:%M:%S%z") {
        return Some(dt.with_timezone(&Utc).to_rfc3339());
    }
    if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%dT%H:%M:%S%.f") {
        return Some(dt.and_utc().to_rfc3339());
    }
    if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%dT%H:%M:%S") {
        return Some(dt.and_utc().to_rfc3339());
    }
    None
}

pub fn extract_status_transitions_from_changelog_with_mappings(
    changelog: &serde_json::Value,
    mappings: &[JiraStatusMapping],
) -> (Option<String>, Option<String>) {
    let mut transitions: Vec<(String, String)> = Vec::new();

    let histories = changelog
        .get("histories")
        .or_else(|| changelog.get("values"))
        .and_then(|h| h.as_array());

    if let Some(histories_arr) = histories {
        for hist in histories_arr {
            let created_raw = hist.get("created").and_then(|c| c.as_str());
            let utc_ts = match created_raw.and_then(parse_jira_iso_to_utc) {
                Some(ts) => ts,
                None => continue,
            };

            let items = hist.get("items").and_then(|i| i.as_array());
            if let Some(items_arr) = items {
                for item in items_arr {
                    let field = item.get("field").and_then(|f| f.as_str()).unwrap_or("");
                    if field.eq_ignore_ascii_case("status") {
                        let to_str = item.get("toString").and_then(|s| s.as_str()).unwrap_or("");
                        let to_id = item.get("to").and_then(|s| s.as_str());
                        let mapped = map_jira_status_with_mappings(to_str, to_id, mappings);
                        transitions.push((utc_ts.clone(), mapped));
                    }
                }
            }
        }
    }

    transitions.sort_by(|a, b| a.0.cmp(&b.0));

    let mut start_at: Option<String> = None;
    let mut completed_at: Option<String> = None;

    for (ts, mapped) in transitions {
        if mapped == "in_progress" || mapped == "ready_for_deploy" {
            if start_at.is_none() {
                start_at = Some(ts);
            }
        } else if mapped == "completed" {
            completed_at = Some(ts);
        }
    }

    (start_at, completed_at)
}

pub async fn jira_sync_with_client(
    pool: &SqlitePool,
    connection_id: &str,
    jql_input: &str,
    client: &dyn JiraClient,
) -> Result<JiraSyncRunRecord, AppError> {
    let started_at = Utc::now().to_rfc3339();
    let run_id = Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO jira_sync_runs (id, connection_id, started_at, status)
         VALUES (?, ?, ?, 'running')",
    )
    .bind(&run_id)
    .bind(connection_id)
    .bind(&started_at)
    .execute(pool)
    .await?;

    let cursor_prev = sqlx::query_scalar::<_, String>(
        "SELECT cursor FROM jira_sync_runs
         WHERE connection_id = ? AND status = 'succeeded' AND cursor IS NOT NULL
         ORDER BY started_at DESC LIMIT 1",
    )
    .bind(connection_id)
    .fetch_optional(pool)
    .await?;

    let selected_project = sqlx::query_scalar::<_, Option<String>>(
        "SELECT selected_project_key FROM jira_connections WHERE id = ?",
    )
    .bind(connection_id)
    .fetch_optional(pool)
    .await?
    .flatten()
    .map(|p| p.trim().trim_matches('"').to_owned())
    .filter(|p| !p.is_empty());

    let jql = if jql_input.trim().is_empty() {
        let formatted_cursor = cursor_prev.as_deref().and_then(format_jql_date);

        match (formatted_cursor, selected_project.as_deref()) {
            (Some(jql_date), Some(p)) => {
                format!("project = \"{p}\" AND updated >= \"{jql_date}\" ORDER BY updated ASC")
            }
            (Some(jql_date), None) => {
                format!("updated >= \"{jql_date}\" ORDER BY updated ASC")
            }
            (None, Some(p)) => {
                format!("project = \"{p}\" ORDER BY updated ASC")
            }
            (None, None) => {
                return Err(AppError::InvalidInput(
                    "JQL or a selected Jira project is required for the first sync".to_owned(),
                ));
            }
        }
    } else {
        jql_input.to_owned()
    };

    let result = async {
        // Automatically sync and refresh users for the selected project as part of sync
        let project_to_sync = if let Some(ref p) = selected_project {
            Some(p.clone())
        } else {
            sqlx::query_scalar::<_, String>(
                "SELECT project_key FROM jira_projects WHERE connection_id = ? ORDER BY created_at ASC LIMIT 1",
            )
            .bind(connection_id)
            .fetch_optional(pool)
            .await
            .ok()
            .flatten()
        };

        if let Some(ref project_key) = project_to_sync {
            let _ = jira_user_discover_with_client(pool, connection_id, project_key, client).await;
        }

        let mut start_at = 0i64;
        let mut imported = 0i64;
        let mut updated = 0i64;
        let mut max_cursor: Option<String> = None;
        loop {
            let page = client
                .search_issues(&jql, start_at, 50)
                .await
                .map_err(safe_jira_error)?;
            for issue in &page.issues {
                let (record, was_imported) =
                    upsert_jira_issue(pool, connection_id, issue).await?;
                // Fetch the changelog before applying Jira's status/timestamps
                // to linked TeamBin tasks. This keeps the first completion
                // update precise and avoids a second, no-changelog update
                // being blocked by the completed-task local ownership rule.
                let linked_task_count = sqlx::query_scalar::<_, i64>(
                    "SELECT COUNT(*) FROM task_jira_links WHERE jira_issue_id = ?",
                )
                .bind(&record.id)
                .fetch_one(pool)
                .await?;
                let changelog = if linked_task_count > 0 {
                    client.changelog(&issue.key, 0, 100).await.ok()
                } else {
                    None
                };
                let _ = sync_linked_tasks_for_issue(
                    pool,
                    &record.id,
                    issue,
                    changelog.as_ref(),
                    None,
                )
                .await;
                if was_imported {
                    imported += 1;
                } else {
                    updated += 1;
                }
                if let Some(ref upd) = record.jira_updated_at {
                    match &max_cursor {
                        None => max_cursor = Some(upd.clone()),
                        Some(prev) => {
                            if upd > prev {
                                max_cursor = Some(upd.clone());
                            }
                        }
                    }
                }
            }
            start_at += page.issues.len() as i64;
            if page.issues.is_empty()
                || start_at >= page.total
                || page.issues.len() < page.max_results as usize
            {
                break;
            }
        }
        let final_cursor = max_cursor
            .or(cursor_prev)
            .unwrap_or_else(|| Utc::now().to_rfc3339());
        Ok::<_, AppError>((imported, updated, final_cursor))
    }
    .await;

    match result {
        Ok((imported, updated, cursor)) => {
            let finished_at = Utc::now().to_rfc3339();
            sqlx::query(
                "UPDATE jira_sync_runs SET finished_at = ?, status = 'succeeded',
                 cursor = ?, imported_count = ?, updated_count = ? WHERE id = ?",
            )
            .bind(&finished_at)
            .bind(&cursor)
            .bind(imported)
            .bind(updated)
            .bind(&run_id)
            .execute(pool)
            .await?;
        }
        Err(error) => {
            let finished_at = Utc::now().to_rfc3339();
            sqlx::query(
                "UPDATE jira_sync_runs SET finished_at = ?, status = 'failed', error_summary = ? WHERE id = ?",
            )
            .bind(&finished_at)
            .bind(error.to_string())
            .bind(&run_id)
            .execute(pool)
            .await?;
        }
    }
    sqlx::query_as::<_, JiraSyncRunRecord>(
        "SELECT id, connection_id, started_at, finished_at, status, cursor,
                imported_count, updated_count, error_summary
         FROM jira_sync_runs WHERE id = ?",
    )
    .bind(&run_id)
    .fetch_one(pool)
    .await
    .map_err(AppError::from)
}

pub async fn jira_sync(
    pool: &SqlitePool,
    http_client: &reqwest::Client,
    credentials: &dyn CredentialStore,
    input: JiraSyncInput,
) -> Result<JiraSyncRunRecord, AppError> {
    let (connection, client) = open_jira_client(
        pool,
        http_client,
        credentials,
        &input.workspace_id,
        &input.connection_id,
    )
    .await?;
    jira_sync_with_client(pool, &connection.id, &input.jql, &client).await
}

pub async fn jira_sync_run_list(
    pool: &SqlitePool,
    input: JiraConnectionInput,
) -> Result<Vec<JiraSyncRunRecord>, AppError> {
    ensure_jira_connection_exists(pool, &input.workspace_id, &input.connection_id).await?;
    Ok(sqlx::query_as::<_, JiraSyncRunRecord>(
        "SELECT id, connection_id, started_at, finished_at, status, cursor,
                imported_count, updated_count, error_summary
         FROM jira_sync_runs WHERE connection_id = ? ORDER BY started_at DESC LIMIT 50",
    )
    .bind(&input.connection_id)
    .fetch_all(pool)
    .await?)
}

type TaskSyncSnapshot =
    std::collections::HashMap<String, (String, Option<String>, Option<String>, String)>;

async fn load_linked_jira_issue_rows(
    pool: &SqlitePool,
    workspace_id: &str,
    task_instance_id: Option<&str>,
) -> Result<Vec<(String, String, String, String, String)>, AppError> {
    let query_str = if task_instance_id.is_some() {
        "SELECT l.id, l.task_instance_id, l.jira_issue_id, j.issue_key, j.connection_id
         FROM task_jira_links l
         JOIN jira_issues j ON j.id = l.jira_issue_id
         WHERE l.workspace_id = ? AND l.task_instance_id = ?"
    } else {
        "SELECT l.id, l.task_instance_id, l.jira_issue_id, j.issue_key, j.connection_id
         FROM task_jira_links l
         JOIN jira_issues j ON j.id = l.jira_issue_id
         WHERE l.workspace_id = ?"
    };

    let mut q =
        sqlx::query_as::<_, (String, String, String, String, String)>(query_str).bind(workspace_id);
    if let Some(t_id) = task_instance_id {
        q = q.bind(t_id);
    }
    Ok(q.fetch_all(pool).await?)
}

async fn snapshot_task_states(
    pool: &SqlitePool,
    workspace_id: &str,
) -> Result<TaskSyncSnapshot, AppError> {
    let prev_tasks = sqlx::query_as::<_, (String, String, Option<String>, Option<String>, String)>(
        "SELECT id, execution_status, start_at, completed_at, due_at FROM task_instances WHERE workspace_id = ?",
    )
    .bind(workspace_id)
    .fetch_all(pool)
    .await?;
    Ok(prev_tasks
        .into_iter()
        .map(|(id, st, s, c, d)| (id, (st, s, c, d)))
        .collect())
}

async fn count_changed_tasks(
    pool: &SqlitePool,
    workspace_id: &str,
    prev_snapshot: &TaskSyncSnapshot,
) -> Result<u32, AppError> {
    let current_tasks = sqlx::query_as::<_, (String, String, Option<String>, Option<String>, String)>(
        "SELECT id, execution_status, start_at, completed_at, due_at FROM task_instances WHERE workspace_id = ?",
    )
    .bind(workspace_id)
    .fetch_all(pool)
    .await?;
    let mut updated_tasks_count = 0u32;
    for (id, cur_st, cur_s, cur_c, cur_d) in current_tasks {
        if let Some((old_st, old_s, old_c, old_d)) = prev_snapshot.get(&id) {
            if old_st != &cur_st || old_s != &cur_s || old_c != &cur_c || old_d != &cur_d {
                updated_tasks_count += 1;
            }
        }
    }
    Ok(updated_tasks_count)
}

fn is_jira_issue_not_found(err: &JiraError) -> bool {
    match err {
        JiraError::Remote { status: 404, .. } => true,
        JiraError::Remote {
            detail: Some(d), ..
        } => d.to_ascii_lowercase().contains("issue does not exist"),
        _ => false,
    }
}

async fn handle_deleted_jira_issue(
    pool: &SqlitePool,
    workspace_id: &str,
    connection_id: &str,
    issue_key: &str,
) {
    let now = Utc::now().to_rfc3339();
    let _ = sqlx::query(
        "UPDATE jira_issues
         SET status = 'Deleted in Jira', updated_at = ?
         WHERE connection_id = ? AND UPPER(issue_key) = UPPER(?)",
    )
    .bind(&now)
    .bind(connection_id)
    .bind(issue_key)
    .execute(pool)
    .await;

    #[derive(sqlx::FromRow)]
    struct LinkedTaskRow {
        link_id: String,
        task_id: String,
        task_title: String,
        execution_status: String,
        issue_url: Option<String>,
    }

    let linked_tasks = sqlx::query_as::<_, LinkedTaskRow>(
        "SELECT l.id AS link_id,
                ti.id AS task_id,
                tt.name AS task_title,
                ti.execution_status,
                (RTRIM(c.base_url, '/') || '/browse/' || j.issue_key) AS issue_url
         FROM task_jira_links l
         JOIN jira_issues j ON j.id = l.jira_issue_id
         JOIN jira_connections c ON c.id = j.connection_id
         JOIN task_instances ti ON ti.id = l.task_instance_id
         JOIN task_templates tt ON tt.id = ti.template_id
         WHERE l.workspace_id = ?
           AND j.connection_id = ?
           AND UPPER(j.issue_key) = UPPER(?)",
    )
    .bind(workspace_id)
    .bind(connection_id)
    .bind(issue_key)
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    for row in linked_tasks {
        if row.execution_status == "completed" || row.execution_status == "cancelled" {
            continue;
        }
        let _ = crate::application::notifications::record_jira_issue_deleted_notification(
            pool,
            workspace_id,
            &row.task_id,
            &row.link_id,
            &row.task_title,
            issue_key,
            &row.execution_status,
            row.issue_url.as_deref(),
        )
        .await;
    }
}

async fn sync_keys_with_client(
    pool: &SqlitePool,
    workspace_id: &str,
    connection_id: &str,
    keys: std::collections::HashSet<String>,
    client: &dyn JiraClient,
    status_changes: &mut Vec<JiraStatusChange>,
) -> (u32, Vec<String>, Option<String>) {
    let mut updated_issues_count = 0u32;
    let mut deleted_issue_keys = Vec::new();
    let mut fetch_error: Option<String> = None;
    let mut keys: Vec<String> = keys.into_iter().collect();
    keys.sort();
    for key in keys {
        match client.issue(&key).await {
            Ok(issue) => {
                if let Ok((rec, _)) = upsert_jira_issue(pool, connection_id, &issue).await {
                    updated_issues_count += 1;
                    let changelog = client.changelog(&key, 0, 100).await.ok();
                    let _ = sync_linked_tasks_for_issue(
                        pool,
                        &rec.id,
                        &issue,
                        changelog.as_ref(),
                        Some(status_changes),
                    )
                    .await;
                }
            }
            Err(err) if is_jira_issue_not_found(&err) => {
                handle_deleted_jira_issue(pool, workspace_id, connection_id, &key).await;
                deleted_issue_keys.push(key);
            }
            Err(err) => {
                // Freeze the loop: any non-404 failure (e.g. Forbidden) aborts the
                // remaining updates so the caller can pause automatic sync.
                eprintln!("Failed to fetch issue {} from Jira: {:?}", key, err);
                fetch_error = Some(format!("Failed to fetch issue {key} from Jira: {err}"));
                break;
            }
        }
    }
    deleted_issue_keys.sort();
    (updated_issues_count, deleted_issue_keys, fetch_error)
}

async fn fetch_sync_linked_result(
    pool: &SqlitePool,
    workspace_id: &str,
    updated_tasks_count: u32,
    updated_issues_count: u32,
    deleted_issue_keys: Vec<String>,
) -> Result<SyncLinkedJiraTasksResult, AppError> {
    let tasks = crate::application::operations::task_list(
        pool,
        TaskListInput {
            workspace_id: workspace_id.to_string(),
            execution_status: None,
            verification_status: None,
            assignee_id: None,
            limit: None,
            offset: None,
        },
    )
    .await?;
    let issues = jira_issue_list(
        pool,
        JiraIssueListInput {
            workspace_id: workspace_id.to_string(),
            connection_id: None,
        },
    )
    .await?;
    let links = crate::application::operations::workspace_task_jira_links_list(
        pool,
        WorkspaceIdInput {
            workspace_id: workspace_id.to_string(),
        },
    )
    .await?;
    Ok(SyncLinkedJiraTasksResult {
        updated_tasks_count,
        updated_issues_count,
        deleted_issue_keys,
        tasks,
        issues,
        links,
    })
}

#[allow(dead_code)]
pub async fn sync_linked_jira_tasks_with_client(
    pool: &SqlitePool,
    workspace_id: &str,
    task_instance_id: Option<&str>,
    connection_id: &str,
    client: &dyn JiraClient,
) -> Result<SyncLinkedJiraTasksResult, AppError> {
    ensure_workspace(pool, workspace_id).await?;
    let rows = load_linked_jira_issue_rows(pool, workspace_id, task_instance_id).await?;
    if rows.is_empty() {
        return fetch_sync_linked_result(pool, workspace_id, 0, 0, Vec::new()).await;
    }

    let prev_snapshot = snapshot_task_states(pool, workspace_id).await?;
    let keys: std::collections::HashSet<String> = rows
        .into_iter()
        .filter(|(_, _, _, _, conn_id)| conn_id == connection_id)
        .map(|(_, _, _, issue_key, _)| issue_key)
        .collect();
    let mut status_changes = Vec::new();
    let (updated_issues_count, deleted_issue_keys, fetch_error) = sync_keys_with_client(
        pool,
        workspace_id,
        connection_id,
        keys,
        client,
        &mut status_changes,
    )
    .await;
    // Tasks updated before a fetch error keep their new status, so they are
    // announced even when the sync fails; the next sync sees no change.
    let _ = record_jira_status_change_notifications(pool, status_changes).await;
    if let Some(message) = fetch_error {
        return Err(AppError::Integration(message));
    }
    let updated_tasks_count = count_changed_tasks(pool, workspace_id, &prev_snapshot).await?;
    fetch_sync_linked_result(
        pool,
        workspace_id,
        updated_tasks_count,
        updated_issues_count,
        deleted_issue_keys,
    )
    .await
}

pub async fn jira_create_issue_from_task_with_client(
    pool: &SqlitePool,
    credentials: &dyn CredentialStore,
    client: &dyn JiraClient,
    input: CreateJiraIssueFromTaskInput,
) -> Result<CreateJiraIssueFromTaskResult, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;

    // 1. Load task instance
    let task = sqlx::query_as::<_, TaskInstance>(
        "SELECT id, workspace_id, template_id, checklist_instance_id, assignee_id, assignee_ids, labels_json,
                start_at, original_due_at, due_at, deadline_at, completed_at, execution_status, verification_status,
                importance, outcome_visibility, sort_order, created_at
         FROM task_instances WHERE id = ? AND workspace_id = ?",
    )
    .bind(&input.task_instance_id)
    .bind(&input.workspace_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("task", &input.task_instance_id))?;

    // 2. Load task template
    #[derive(sqlx::FromRow)]
    struct TemplateInfo {
        name: String,
        description: Option<String>,
        importance: String,
    }
    let template = sqlx::query_as::<_, TemplateInfo>(
        "SELECT name, description, importance FROM task_templates WHERE id = ? AND workspace_id = ?",
    )
    .bind(&task.template_id)
    .bind(&input.workspace_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("task template", &task.template_id))?;

    // 3. Resolve connection
    let connection_id = match input.connection_id {
        Some(cid) if !cid.trim().is_empty() => cid,
        _ => {
            sqlx::query_scalar::<_, String>(
                "SELECT id FROM jira_connections WHERE workspace_id = ? AND enabled = 1 ORDER BY created_at ASC LIMIT 1",
            )
            .bind(&input.workspace_id)
            .fetch_optional(pool)
            .await?
            .ok_or_else(|| AppError::invalid("errors.invalid.noJiraConnection"))?
        }
    };

    let (connection, _token) =
        load_jira_connection(pool, credentials, &input.workspace_id, &connection_id).await?;

    // 4. Resolve project key
    let project_key = input
        .project_key
        .filter(|k| !k.trim().is_empty())
        .or_else(|| connection.selected_project_key.clone())
        .ok_or_else(|| AppError::invalid("errors.invalid.noJiraProject"))?;

    // 5. Resolve summary & description
    let summary = input
        .summary
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(template.name);

    let raw_description = input
        .description
        .or(template.description)
        .unwrap_or_default();
    let description = convert_markdown_code_blocks_to_jira(&raw_description);

    // 6. Resolve issue type
    let issue_type = input
        .issue_type
        .filter(|t| !t.trim().is_empty())
        .or_else(|| connection.default_issue_type.clone())
        .unwrap_or_else(|| "Task".to_string());

    // 7. Resolve priority
    let task_importance = if !task.importance.is_empty() {
        task.importance
    } else {
        template.importance
    };
    let lower_importance = task_importance.to_ascii_lowercase();
    let mapped_priority = match lower_importance.as_str() {
        "critical" => "Highest",
        "high" => "High",
        "medium" => "Medium",
        "low" => "Low",
        other => other,
    };
    let priority = input
        .priority
        .filter(|p| !p.trim().is_empty())
        .unwrap_or_else(|| mapped_priority.to_string());

    // 8. Resolve labels
    let mut labels_set: Vec<String> = Vec::new();
    if let Some(user_labels) = input.labels {
        for l in user_labels {
            let trimmed = l.trim().replace(' ', "-");
            if !trimmed.is_empty() && !labels_set.contains(&trimmed) {
                labels_set.push(trimmed);
            }
        }
    } else if let Some(ref def) = connection.default_labels {
        for l in def.split([',', ' ']) {
            let trimmed = l.trim().replace(' ', "-");
            if !trimmed.is_empty() && !labels_set.contains(&trimmed) {
                labels_set.push(trimmed);
            }
        }
    }

    // 9. Resolve first assignee
    let assignee_ids: Vec<String> = serde_json::from_str(&task.assignee_ids).unwrap_or_default();
    let first_person_id = assignee_ids.first().cloned().or(task.assignee_id);

    #[derive(sqlx::FromRow)]
    struct MappedJiraUser {
        jira_username: Option<String>,
        jira_account_id: Option<String>,
    }

    let mut mapped_assignee: Option<serde_json::Value> = None;
    if let Some(ref pid) = first_person_id {
        let user_record = sqlx::query_as::<_, MappedJiraUser>(
            "SELECT jira_username, jira_account_id
             FROM jira_users
             WHERE connection_id = ? AND person_id = ? AND active = 1
             LIMIT 1",
        )
        .bind(&connection_id)
        .bind(pid)
        .fetch_optional(pool)
        .await?;

        if let Some(ju) = user_record {
            if let Some(name) = ju.jira_username.filter(|n| !n.trim().is_empty()) {
                mapped_assignee = Some(serde_json::json!({ "name": name }));
            } else if let Some(acc) = ju.jira_account_id.filter(|a| !a.trim().is_empty()) {
                mapped_assignee = Some(serde_json::json!({ "accountId": acc }));
            }
        }
    }

    // 10. Build fields object
    let mut fields = serde_json::json!({
        "project": { "key": project_key },
        "summary": summary,
        "description": description,
        "issuetype": { "name": issue_type },
        "labels": labels_set,
    });

    if !priority.trim().is_empty() {
        fields["priority"] = serde_json::json!({ "name": priority });
    }

    if let Some(assignee_val) = mapped_assignee {
        fields["assignee"] = assignee_val;
    }

    // 11. Create issue in Jira
    let payload = serde_json::json!({ "fields": fields });
    let create_result = client.create_issue(&payload).await;

    let created = match create_result {
        Ok(res) => res,
        Err(JiraError::Remote { ref detail, .. }) => {
            let detail_str = detail.as_deref().unwrap_or("").to_lowercase();
            let mut retry_fields = fields.clone();
            let mut should_retry = false;
            if detail_str.contains("priority") {
                if let Some(obj) = retry_fields.as_object_mut() {
                    obj.remove("priority");
                    should_retry = true;
                }
            }
            if detail_str.contains("assignee") {
                if let Some(obj) = retry_fields.as_object_mut() {
                    obj.remove("assignee");
                    should_retry = true;
                }
            }
            if should_retry {
                client
                    .create_issue(&serde_json::json!({ "fields": retry_fields }))
                    .await
                    .map_err(safe_jira_error)?
            } else {
                return Err(safe_jira_error(JiraError::Remote {
                    status: 400,
                    detail: detail.clone(),
                }));
            }
        }
        Err(e) => return Err(safe_jira_error(e)),
    };

    // 12. Transition issue to target status if specified
    let target_status = input
        .target_status
        .filter(|s| !s.trim().is_empty())
        .or_else(|| connection.default_target_status.clone())
        .unwrap_or_else(|| "ready to develop".to_string());

    if !target_status.trim().is_empty() {
        if let Ok(transitions) = client.transitions(&created.key).await {
            let matched_transition = transitions.iter().find(|t| {
                t.name.trim().eq_ignore_ascii_case(target_status.trim())
                    || t.to
                        .as_ref()
                        .and_then(|to| to.name.as_deref())
                        .map(|n| n.trim().eq_ignore_ascii_case(target_status.trim()))
                        .unwrap_or(false)
            });
            if let Some(tr) = matched_transition {
                let _ = client.transition_issue(&created.key, &tr.id).await;
            }
        }
    }

    // 13. Fetch created issue from Jira to ensure complete fields and upsert locally
    let issue_details = client.issue(&created.key).await.map_err(safe_jira_error)?;
    let (issue_record, _) = upsert_jira_issue(pool, &connection_id, &issue_details).await?;

    // 14. Create Task-Jira link
    let link = crate::application::operations::task_jira_link_create(
        pool,
        crate::domain::types::CreateTaskJiraLinkInput {
            workspace_id: input.workspace_id,
            task_instance_id: input.task_instance_id,
            jira_issue_id: issue_record.id.clone(),
            note: None,
        },
    )
    .await?;

    Ok(CreateJiraIssueFromTaskResult {
        link,
        issue: issue_record,
        jira_issue_key: created.key,
    })
}

pub async fn sync_linked_jira_tasks(
    pool: &SqlitePool,
    http_client: &reqwest::Client,
    credentials: &dyn CredentialStore,
    input: SyncLinkedJiraTasksInput,
) -> Result<SyncLinkedJiraTasksResult, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let rows =
        load_linked_jira_issue_rows(pool, &input.workspace_id, input.task_instance_id.as_deref())
            .await?;
    if rows.is_empty() {
        return fetch_sync_linked_result(pool, &input.workspace_id, 0, 0, Vec::new()).await;
    }

    let prev_snapshot = snapshot_task_states(pool, &input.workspace_id).await?;

    let mut conn_to_keys: std::collections::HashMap<String, std::collections::HashSet<String>> =
        std::collections::HashMap::new();
    for (_, _, _, issue_key, connection_id) in rows {
        conn_to_keys
            .entry(connection_id)
            .or_default()
            .insert(issue_key);
    }

    let mut updated_issues_count = 0u32;
    let mut deleted_issue_keys = Vec::new();
    // Status changes from every connection, announced together after the loop
    // so one sync raises one notification however many tasks it moved.
    let mut status_changes = Vec::new();
    let mut opened_any = false;
    let mut open_errors: Vec<String> = Vec::new();
    for (connection_id, keys) in conn_to_keys {
        let (_, client) = match open_jira_client(
            pool,
            http_client,
            credentials,
            &input.workspace_id,
            &connection_id,
        )
        .await
        {
            Ok(pair) => {
                opened_any = true;
                pair
            }
            Err(AppError::Credential) => {
                let conn_name: Option<String> = sqlx::query_scalar(
                    "SELECT name FROM jira_connections WHERE id = ? AND workspace_id = ?",
                )
                .bind(&connection_id)
                .bind(&input.workspace_id)
                .fetch_optional(pool)
                .await
                .ok()
                .flatten();
                let label = conn_name.unwrap_or_else(|| connection_id.clone());
                let msg = format!(
                    "Missing Jira API token on this device for connection \"{label}\". Open Jira Integrations and update the Personal Access Token (PAT)."
                );
                eprintln!("Could not open Jira client for {connection_id}: Credential");
                open_errors.push(msg);
                continue;
            }
            Err(e) => {
                eprintln!("Could not open Jira client for {}: {:?}", connection_id, e);
                open_errors.push(e.to_string());
                continue;
            }
        };
        let (updated, deleted, fetch_error) = sync_keys_with_client(
            pool,
            &input.workspace_id,
            &connection_id,
            keys,
            &client,
            &mut status_changes,
        )
        .await;
        if let Some(message) = fetch_error {
            // Tasks updated before the error keep their new status; announce
            // them now because the next sync will see no change.
            let _ = record_jira_status_change_notifications(pool, status_changes).await;
            return Err(AppError::Integration(message));
        }
        updated_issues_count += updated;
        deleted_issue_keys.extend(deleted);
    }
    let _ = record_jira_status_change_notifications(pool, status_changes).await;
    if !opened_any && !open_errors.is_empty() {
        return Err(AppError::Integration(open_errors.join("; ")));
    }
    deleted_issue_keys.sort();
    deleted_issue_keys.dedup();

    let updated_tasks_count =
        count_changed_tasks(pool, &input.workspace_id, &prev_snapshot).await?;
    fetch_sync_linked_result(
        pool,
        &input.workspace_id,
        updated_tasks_count,
        updated_issues_count,
        deleted_issue_keys,
    )
    .await
}

pub async fn jira_create_issue_from_task(
    pool: &SqlitePool,
    http_client: &reqwest::Client,
    credentials: &dyn CredentialStore,
    input: CreateJiraIssueFromTaskInput,
) -> Result<CreateJiraIssueFromTaskResult, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;

    let connection_id = match input.connection_id.as_deref() {
        Some(cid) if !cid.trim().is_empty() => cid.to_string(),
        _ => {
            sqlx::query_scalar::<_, String>(
                "SELECT id FROM jira_connections WHERE workspace_id = ? AND enabled = 1 ORDER BY created_at ASC LIMIT 1",
            )
            .bind(&input.workspace_id)
            .fetch_optional(pool)
            .await?
            .ok_or_else(|| AppError::invalid("errors.invalid.noJiraConnection"))?
        }
    };

    let (_, client) = open_jira_client(
        pool,
        http_client,
        credentials,
        &input.workspace_id,
        &connection_id,
    )
    .await?;

    jira_create_issue_from_task_with_client(pool, credentials, &client, input).await
}

pub async fn jira_get_issue_for_task(
    pool: &SqlitePool,
    http_client: &reqwest::Client,
    credentials: &dyn CredentialStore,
    input: JiraGetIssueForTaskInput,
) -> Result<JiraIssueForTask, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let raw_key = required(input.issue_key.trim().to_uppercase(), "Issue key")?;

    // 1. Find all active connections for this workspace
    let connections = sqlx::query_as::<_, JiraConnection>(
        "SELECT id, workspace_id, name, base_url, credential_ref, auth_type, api_version,
                enabled, created_at, updated_at, selected_project_key,
                default_issue_type, default_labels, default_target_status
         FROM jira_connections WHERE workspace_id = ?",
    )
    .bind(&input.workspace_id)
    .fetch_all(pool)
    .await?;

    if connections.is_empty() {
        return Err(AppError::InvalidInput(
            "هیچ اتصال فعال جیرا در این فضای کاری یافت نشد.".to_owned(),
        ));
    }

    // Determine target connection
    let connection = if let Some(ref conn_id) = input.connection_id {
        connections
            .iter()
            .find(|c| &c.id == conn_id)
            .ok_or_else(|| AppError::invalid("errors.invalid.jiraConnectionMissing"))?
    } else {
        // Try to match connection by project key prefix (e.g. SHOP from SHOP-123)
        let prefix = raw_key.split('-').next().unwrap_or("");
        if let Some(matched) = connections.iter().find(|c| {
            c.selected_project_key.as_deref().map(|s| s.eq_ignore_ascii_case(prefix)).unwrap_or(false)
        }) {
            matched
        } else if let Some(existing_conn_id) = sqlx::query_scalar::<_, String>(
            "SELECT connection_id FROM jira_issues
             WHERE UPPER(issue_key) = ? AND connection_id IN (SELECT id FROM jira_connections WHERE workspace_id = ?)
             LIMIT 1",
        )
        .bind(&raw_key)
        .bind(&input.workspace_id)
        .fetch_optional(pool)
        .await? {
            connections.iter().find(|c| c.id == existing_conn_id).unwrap_or(&connections[0])
        } else {
            &connections[0]
        }
    };

    // 2. Try importing / fetching fresh from Jira API if credential exists
    let mut fetched_record: Option<JiraIssueRecord> = None;
    let mut transition_start_at: Option<String> = None;
    let mut transition_completed_at: Option<String> = None;

    if let Ok(token) = credentials.get_secret(&connection.credential_ref) {
        if let Ok(client) = DataCenterJiraClient::new(http_client, &connection.base_url, &token) {
            if let Ok(rec) =
                jira_issue_import_with_client(pool, &connection.id, &raw_key, &client).await
            {
                fetched_record = Some(rec);
            }
            if let Ok(changelog_val) = client.changelog(&raw_key, 0, 100).await {
                let mappings = load_status_mappings(pool, &connection.id)
                    .await
                    .unwrap_or_default();
                let (s_at, c_at) = extract_status_transitions_from_changelog_with_mappings(
                    &changelog_val,
                    &mappings,
                );
                transition_start_at = s_at;
                transition_completed_at = c_at;
            }
        }
    }

    // 3. Fallback to local SQLite if API fetch did not occur or failed
    let issue_record = match fetched_record {
        Some(r) => r,
        None => {
            sqlx::query_as::<_, JiraIssueRecord>(
                "SELECT id, connection_id, jira_issue_id, issue_key, project_key, summary, description, priority, status, issue_type,
                        assignee_jira_user_id, parent_issue_key, labels_json, jira_updated_at, created_at, updated_at
                 FROM jira_issues
                 WHERE UPPER(issue_key) = ? AND connection_id = ? LIMIT 1",
            )
            .bind(&raw_key)
            .bind(&connection.id)
            .fetch_optional(pool)
            .await?
            .ok_or_else(|| {
                AppError::InvalidInput(format!(
                    "ایتم جیرا با کد '{}' در سامانه یا حافظه محلی یافت نشد.",
                    raw_key
                ))
            })?
        }
    };

    // 4. Resolve assignee to TeamBin person_id
    let mut assignee_name: Option<String> = None;
    let mut assignee_email: Option<String> = None;
    let mut assignee_username: Option<String> = None;
    let mut matched_person_id: Option<String> = None;
    let mut matched_person_name: Option<String> = None;

    if let Some(ref jira_user_id) = issue_record.assignee_jira_user_id {
        let user_info = sqlx::query_as::<
            _,
            (
                Option<String>,
                Option<String>,
                Option<String>,
                Option<String>,
                Option<String>,
            ),
        >(
            "SELECT u.person_id, u.display_name, u.email, u.jira_username, p.display_name
             FROM jira_users u
             LEFT JOIN people p ON p.id = u.person_id
             WHERE u.id = ? LIMIT 1",
        )
        .bind(jira_user_id)
        .fetch_optional(pool)
        .await?;

        if let Some((p_id, d_name, email, u_name, p_name)) = user_info {
            assignee_name = d_name;
            assignee_email = email;
            assignee_username = u_name;
            if let Some(pid) = p_id {
                matched_person_id = Some(pid);
                matched_person_name = p_name;
            }
        }
    }

    // If person_id was not explicitly mapped, try matching people table by email or display_name
    if matched_person_id.is_none() {
        if let Some(ref email) = assignee_email {
            if !email.trim().is_empty() {
                let found = sqlx::query_as::<_, (String, String)>(
                    "SELECT id, display_name FROM people WHERE workspace_id = ? AND LOWER(email) = LOWER(?) LIMIT 1",
                )
                .bind(&input.workspace_id)
                .bind(email.trim())
                .fetch_optional(pool)
                .await?;

                if let Some((pid, pname)) = found {
                    matched_person_id = Some(pid);
                    matched_person_name = Some(pname);
                }
            }
        }
    }

    if matched_person_id.is_none() {
        if let Some(ref aname) = assignee_name {
            if !aname.trim().is_empty() {
                let found = sqlx::query_as::<_, (String, String)>(
                    "SELECT id, display_name FROM people WHERE workspace_id = ? AND LOWER(display_name) = LOWER(?) LIMIT 1",
                )
                .bind(&input.workspace_id)
                .bind(aname.trim())
                .fetch_optional(pool)
                .await?;

                if let Some((pid, pname)) = found {
                    matched_person_id = Some(pid);
                    matched_person_name = Some(pname);
                }
            }
        }
    }

    // 5. Map priority to importance
    let importance = match issue_record
        .priority
        .as_deref()
        .unwrap_or("")
        .to_lowercase()
        .as_str()
    {
        "blocker" | "critical" | "بحرانی" => "critical",
        "highest" | "high" | "فوری" | "بالا" => "high",
        "lowest" | "low" | "پایین" => "low",
        _ => "medium",
    }
    .to_string();

    let mappings = load_status_mappings(pool, &connection.id)
        .await
        .unwrap_or_default();
    let mapped_execution_status = issue_record
        .status
        .as_deref()
        .map(|status| map_jira_status_with_mappings(status, None, &mappings))
        .unwrap_or_else(|| "pending".to_owned());

    if mapped_execution_status == "completed" {
        if transition_completed_at.is_none() {
            transition_completed_at = issue_record
                .jira_updated_at
                .as_deref()
                .and_then(parse_jira_iso_to_utc);
        }
        if transition_start_at.is_none() {
            transition_start_at = Some(issue_record.created_at.clone());
        }
    } else if (mapped_execution_status == "in_progress"
        || mapped_execution_status == "ready_for_deploy")
        && transition_start_at.is_none()
    {
        transition_start_at = issue_record
            .jira_updated_at
            .as_deref()
            .and_then(parse_jira_iso_to_utc)
            .or_else(|| Some(issue_record.created_at.clone()));
    }

    let labels = serde_json::from_str::<Vec<String>>(&issue_record.labels_json).unwrap_or_default();

    Ok(JiraIssueForTask {
        jira_issue_id: issue_record.id,
        issue_key: issue_record.issue_key,
        summary: issue_record.summary,
        description: issue_record.description,
        status: issue_record.status,
        issue_type: issue_record.issue_type,
        priority: issue_record.priority,
        assignee_name,
        assignee_email,
        assignee_username,
        matched_person_id,
        matched_person_name,
        importance,
        connection_id: connection.id.clone(),
        created_at: Some(issue_record.created_at),
        start_at: transition_start_at,
        completed_at: transition_completed_at,
        labels,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn jira_mapping(id: &str, name: &str, execution_status: &str) -> JiraStatusMapping {
        JiraStatusMapping {
            id: format!("mapping-{id}"),
            connection_id: "connection".to_owned(),
            jira_status_id: id.to_owned(),
            jira_status_name: name.to_owned(),
            execution_status: execution_status.to_owned(),
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    #[test]
    fn formats_various_timestamp_formats_for_jira_jql() {
        // Jira Server / Data Center non-standard timezone offset
        assert_eq!(
            format_jql_date("2026-10-07T13:51:49.000+0330"),
            Some("2026-10-07 13:51".to_string())
        );

        // Standard RFC 3339 with colon offset
        assert_eq!(
            format_jql_date("2026-10-07T13:51:49.000+03:30"),
            Some("2026-10-07 13:51".to_string())
        );

        // UTC with Z
        assert_eq!(
            format_jql_date("2026-10-07T10:21:49Z"),
            Some("2026-10-07 10:21".to_string())
        );

        // Utc::now() rfc3339 format
        assert_eq!(
            format_jql_date("2026-11-14T17:08:47.312065+00:00"),
            Some("2026-11-14 17:08".to_string())
        );

        // Already formatted with space
        assert_eq!(
            format_jql_date("2026-10-07 13:51"),
            Some("2026-10-07 13:51".to_string())
        );

        // Date-only
        assert_eq!(
            format_jql_date("2026-10-07"),
            Some("2026-10-07".to_string())
        );

        // Empty and invalid
        assert_eq!(format_jql_date(""), None);
        assert_eq!(format_jql_date("   "), None);
        assert_eq!(format_jql_date("not-a-date"), None);
    }

    #[test]
    fn explicit_board_mapping_is_authoritative_and_id_wins() {
        let mapping = JiraStatusMapping {
            id: "mapping".to_owned(),
            connection_id: "connection".to_owned(),
            jira_status_id: "17".to_owned(),
            jira_status_name: "Ready to Develop".to_owned(),
            execution_status: "in_progress".to_owned(),
            created_at: String::new(),
            updated_at: String::new(),
        };
        let same_name_different_id = JiraStatusMapping {
            id: "mapping-other".to_owned(),
            connection_id: "connection".to_owned(),
            jira_status_id: "other-id".to_owned(),
            jira_status_name: "Ready to Develop".to_owned(),
            execution_status: "completed".to_owned(),
            created_at: String::new(),
            updated_at: String::new(),
        };
        assert_eq!(
            map_jira_status_with_mappings(
                "Ready to Develop",
                Some("17"),
                &[mapping.clone(), same_name_different_id.clone()]
            ),
            "in_progress"
        );
        assert_eq!(
            map_jira_status_with_mappings(
                "Renamed status",
                Some("17"),
                std::slice::from_ref(&mapping)
            ),
            "in_progress"
        );
        assert_eq!(
            map_jira_status_with_mappings(
                "Ready to Develop",
                Some("other-id"),
                &[mapping, same_name_different_id]
            ),
            "completed"
        );
    }

    #[test]
    fn unknown_status_uses_pending_when_mapping_settings_exist() {
        let mapping = JiraStatusMapping {
            id: "mapping".to_owned(),
            connection_id: "connection".to_owned(),
            jira_status_id: "17".to_owned(),
            jira_status_name: "Ready to Develop".to_owned(),
            execution_status: "pending".to_owned(),
            created_at: String::new(),
            updated_at: String::new(),
        };
        assert_eq!(
            map_jira_status_with_mappings("Done", Some("99"), &[mapping]),
            "pending"
        );
    }

    #[test]
    fn explicit_mapping_controls_custom_done_timestamp() {
        let mapping = JiraStatusMapping {
            id: "mapping".to_owned(),
            connection_id: "connection".to_owned(),
            jira_status_id: "99".to_owned(),
            jira_status_name: "Released to Customer".to_owned(),
            execution_status: "completed".to_owned(),
            created_at: String::new(),
            updated_at: String::new(),
        };
        let changelog = serde_json::json!({
            "histories": [{
                "created": "2026-11-14T17:00:00Z",
                "items": [{ "field": "status", "to": "99", "toString": "Released to Customer" }]
            }]
        });
        let (_, completed_at) =
            extract_status_transitions_from_changelog_with_mappings(&changelog, &[mapping]);
        assert_eq!(completed_at.as_deref(), Some("2026-11-14T17:00:00+00:00"));
    }

    #[test]
    fn extracts_transitions_from_jira_changelog_for_done_issue() {
        let changelog = serde_json::json!({
            "histories": [
                {
                    "created": "2026-11-10T10:00:00.000+0330",
                    "items": [
                        { "field": "status", "fromString": "Open", "toString": "In Progress" }
                    ]
                },
                {
                    "created": "2026-11-12T15:30:00.000+0330",
                    "items": [
                        { "field": "status", "fromString": "In Progress", "toString": "Done" }
                    ]
                }
            ]
        });

        let mappings = [
            jira_mapping("1", "In Progress", "in_progress"),
            jira_mapping("2", "Done", "completed"),
        ];
        let (start_at, completed_at) =
            extract_status_transitions_from_changelog_with_mappings(&changelog, &mappings);
        assert!(start_at.is_some());
        assert!(completed_at.is_some());
        assert_eq!(start_at.unwrap(), "2026-11-10T06:30:00+00:00");
        assert_eq!(completed_at.unwrap(), "2026-11-12T12:00:00+00:00");
    }

    #[test]
    fn extracts_transitions_with_persian_and_values_format() {
        let changelog = serde_json::json!({
            "values": [
                {
                    "created": "2026-11-14T09:00:00Z",
                    "items": [
                        { "field": "status", "fromString": "باز", "toString": "در حال انجام" }
                    ]
                },
                {
                    "created": "2026-11-14T17:00:00Z",
                    "items": [
                        { "field": "status", "fromString": "در حال انجام", "toString": "تکمیل شده" }
                    ]
                }
            ]
        });

        let mappings = [
            jira_mapping("1", "در حال انجام", "in_progress"),
            jira_mapping("2", "تکمیل شده", "completed"),
        ];
        let (start_at, completed_at) =
            extract_status_transitions_from_changelog_with_mappings(&changelog, &mappings);
        assert_eq!(start_at.unwrap(), "2026-11-14T09:00:00+00:00");
        assert_eq!(completed_at.unwrap(), "2026-11-14T17:00:00+00:00");
    }
}
