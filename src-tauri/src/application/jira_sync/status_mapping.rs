use chrono::Utc;
use sqlx::SqlitePool;
use uuid::Uuid;

use super::{ensure_jira_connection_exists, open_jira_client, safe_jira_error};
use crate::application::workspace::ensure_workspace;
use crate::domain::types::{
    JiraBoard, JiraBoardColumn, JiraBoardInput, JiraConnectionInput, JiraStatusMapping,
    JiraStatusMappingSettings, SaveJiraStatusMappingSettingsInput,
};
use crate::error::AppError;
use crate::infrastructure::credentials::CredentialStore;
use crate::infrastructure::jira::JiraClient;

fn valid_execution_status(raw: &str) -> Result<&'static str, AppError> {
    match raw.trim() {
        "pending" => Ok("pending"),
        "in_progress" => Ok("in_progress"),
        "ready_for_deploy" => Ok("ready_for_deploy"),
        "completed" => Ok("completed"),
        "cancelled" => Ok("cancelled"),
        _ => Err(AppError::InvalidInput(format!(
            "Unsupported TeamBin task status '{}'; use pending, in_progress, ready_for_deploy, completed, or cancelled",
            raw.trim()
        ))),
    }
}

pub async fn jira_board_list(
    pool: &SqlitePool,
    http_client: &reqwest::Client,
    credentials: &dyn CredentialStore,
    input: JiraConnectionInput,
) -> Result<Vec<JiraBoard>, AppError> {
    let (_, client) = open_jira_client(
        pool,
        http_client,
        credentials,
        &input.workspace_id,
        &input.connection_id,
    )
    .await?;
    client
        .boards()
        .await
        .map(|boards| {
            boards
                .into_iter()
                .map(|board| JiraBoard {
                    id: board.id,
                    name: board.name,
                })
                .collect()
        })
        .map_err(safe_jira_error)
}

pub async fn jira_board_columns(
    pool: &SqlitePool,
    http_client: &reqwest::Client,
    credentials: &dyn CredentialStore,
    input: JiraBoardInput,
) -> Result<Vec<JiraBoardColumn>, AppError> {
    let (_, client) = open_jira_client(
        pool,
        http_client,
        credentials,
        &input.workspace_id,
        &input.connection_id,
    )
    .await?;
    client
        .board_columns(input.board_id.trim())
        .await
        .map(|columns| {
            columns
                .into_iter()
                .map(|column| JiraBoardColumn {
                    name: column.name,
                    statuses: column
                        .statuses
                        .into_iter()
                        .map(|status| crate::domain::types::JiraBoardStatus {
                            id: status.id,
                            name: status.name,
                        })
                        .collect(),
                })
                .collect()
        })
        .map_err(safe_jira_error)
}

pub async fn jira_status_mapping_settings(
    pool: &SqlitePool,
    input: JiraConnectionInput,
) -> Result<JiraStatusMappingSettings, AppError> {
    ensure_jira_connection_exists(pool, &input.workspace_id, &input.connection_id).await?;
    let board = sqlx::query_as::<_, (Option<String>, Option<String>)>(
        "SELECT board_id, board_name FROM jira_connection_status_settings WHERE connection_id = ?",
    )
    .bind(&input.connection_id)
    .fetch_optional(pool)
    .await?;
    let mappings = sqlx::query_as::<_, JiraStatusMapping>(
        "SELECT id, connection_id, jira_status_id, jira_status_name, execution_status, created_at, updated_at
         FROM jira_status_mappings WHERE connection_id = ? ORDER BY jira_status_name COLLATE NOCASE",
    )
    .bind(&input.connection_id)
    .fetch_all(pool)
    .await?;
    Ok(JiraStatusMappingSettings {
        connection_id: input.connection_id,
        board_id: board.as_ref().and_then(|value| value.0.clone()),
        board_name: board.and_then(|value| value.1),
        mappings,
    })
}

pub async fn jira_status_mapping_settings_save(
    pool: &SqlitePool,
    input: SaveJiraStatusMappingSettingsInput,
) -> Result<JiraStatusMappingSettings, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    ensure_jira_connection_exists(pool, &input.workspace_id, &input.connection_id).await?;

    let now = Utc::now().to_rfc3339();
    let board_id = input
        .board_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let board_name = input
        .board_name
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let mut seen_ids = std::collections::HashSet::new();
    let mut tx = pool.begin().await?;
    sqlx::query(
        "INSERT INTO jira_connection_status_settings (connection_id, board_id, board_name, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(connection_id) DO UPDATE SET board_id = excluded.board_id, board_name = excluded.board_name, updated_at = excluded.updated_at",
    )
    .bind(&input.connection_id)
    .bind(board_id)
    .bind(board_name)
    .bind(&now)
    .execute(&mut *tx)
    .await?;
    sqlx::query("DELETE FROM jira_status_mappings WHERE connection_id = ?")
        .bind(&input.connection_id)
        .execute(&mut *tx)
        .await?;
    for mapping in input.mappings {
        let status_id = mapping.jira_status_id.trim();
        let status_name = mapping.jira_status_name.trim();
        if status_id.is_empty() || status_name.is_empty() || !seen_ids.insert(status_id.to_owned())
        {
            continue;
        }
        let execution_status = valid_execution_status(&mapping.execution_status)?;
        sqlx::query(
            "INSERT INTO jira_status_mappings (id, connection_id, jira_status_id, jira_status_name, execution_status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(Uuid::new_v4().to_string())
        .bind(&input.connection_id)
        .bind(status_id)
        .bind(status_name)
        .bind(execution_status)
        .bind(&now)
        .bind(&now)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    jira_status_mapping_settings(
        pool,
        JiraConnectionInput {
            workspace_id: input.workspace_id,
            connection_id: input.connection_id,
        },
    )
    .await
}

pub(super) async fn load_status_mappings(
    pool: &SqlitePool,
    connection_id: &str,
) -> Result<Vec<JiraStatusMapping>, AppError> {
    Ok(sqlx::query_as::<_, JiraStatusMapping>(
        "SELECT id, connection_id, jira_status_id, jira_status_name, execution_status, created_at, updated_at
         FROM jira_status_mappings WHERE connection_id = ?",
    )
    .bind(connection_id)
    .fetch_all(pool)
    .await?)
}

pub(super) fn map_jira_status_with_mappings(
    raw_name: &str,
    raw_id: Option<&str>,
    mappings: &[JiraStatusMapping],
) -> String {
    let id = raw_id.map(str::trim).filter(|value| !value.is_empty());
    let name = raw_name.split_whitespace().collect::<Vec<_>>().join(" ");
    let normalized_name = name.to_lowercase();
    // A Jira status ID is stable even when an administrator renames the
    // status, so it is the authoritative match. The name match keeps cached
    // issues and changelog payloads without a status ID resolvable as well.
    if let Some(mapping) = id.and_then(|status_id| {
        mappings
            .iter()
            .find(|mapping| mapping.jira_status_id == status_id)
    }) {
        return mapping.execution_status.clone();
    }
    if let Some(mapping) = mappings.iter().find(|mapping| {
        mapping
            .jira_status_name
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .to_lowercase()
            == normalized_name
    }) {
        return mapping.execution_status.clone();
    }

    // Never infer a Jira status from a hard-coded name. A newly introduced or
    // not-yet-configured status stays pending until the settings panel maps it.
    "pending".to_owned()
}

pub async fn resolve_jira_execution_status(
    pool: &SqlitePool,
    connection_id: &str,
    status_name: &str,
) -> Result<String, AppError> {
    let mappings = load_status_mappings(pool, connection_id).await?;
    Ok(map_jira_status_with_mappings(status_name, None, &mappings))
}
