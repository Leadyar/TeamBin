//! Workspace preferences shared by the lead's devices (synced, one row per
//! workspace whose id is the workspace id).

use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;

use crate::application::workspace::{ensure_team, ensure_workspace};
use crate::domain::types::WorkspaceIdInput;
use crate::error::AppError;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspacePreferences {
    /// The lead's own team; screens listing people open on it.
    pub my_team_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MyTeamInput {
    pub workspace_id: String,
    /// `None` clears it: screens show every team.
    #[serde(default)]
    pub team_id: Option<String>,
}

pub async fn workspace_preferences_get(
    pool: &SqlitePool,
    input: WorkspaceIdInput,
) -> Result<WorkspacePreferences, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let my_team_id = sqlx::query_scalar::<_, Option<String>>(
        "SELECT my_team_id FROM workspace_preferences WHERE id = ?",
    )
    .bind(&input.workspace_id)
    .fetch_optional(pool)
    .await?
    .flatten();
    Ok(WorkspacePreferences { my_team_id })
}

pub async fn workspace_my_team_set(
    pool: &SqlitePool,
    input: MyTeamInput,
) -> Result<WorkspacePreferences, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    if let Some(team_id) = &input.team_id {
        ensure_team(pool, &input.workspace_id, team_id).await?;
    }
    sqlx::query(
        "INSERT INTO workspace_preferences (id, my_team_id, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET my_team_id = excluded.my_team_id,
                                       updated_at = excluded.updated_at",
    )
    .bind(&input.workspace_id)
    .bind(&input.team_id)
    .bind(Utc::now().to_rfc3339())
    .execute(pool)
    .await?;
    Ok(WorkspacePreferences {
        my_team_id: input.team_id,
    })
}
