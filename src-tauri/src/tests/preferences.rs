use super::support::temp_pool;
use crate::application::preferences::{self, MyTeamInput};
use crate::application::workspace;
use crate::domain::types::*;

#[tokio::test]
async fn my_team_is_saved_synced_validated_and_cleared_with_its_team() {
    let pool = temp_pool().await;
    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Platform".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();
    let get = |pool: sqlx::SqlitePool, ws: String| async move {
        preferences::workspace_preferences_get(&pool, WorkspaceIdInput { workspace_id: ws })
            .await
            .unwrap()
    };
    assert_eq!(get(pool.clone(), ws.id.clone()).await.my_team_id, None);

    let team = workspace::team_create(
        &pool,
        CreateTeamInput {
            workspace_id: ws.id.clone(),
            name: "Backend".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();

    // A team from another workspace (or a made-up id) is refused.
    assert!(preferences::workspace_my_team_set(
        &pool,
        MyTeamInput {
            workspace_id: ws.id.clone(),
            team_id: Some("nope".to_owned()),
        },
    )
    .await
    .is_err());

    preferences::workspace_my_team_set(
        &pool,
        MyTeamInput {
            workspace_id: ws.id.clone(),
            team_id: Some(team.id.clone()),
        },
    )
    .await
    .unwrap();
    assert_eq!(
        get(pool.clone(), ws.id.clone()).await.my_team_id,
        Some(team.id.clone())
    );
    let synced: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM sync_changelog WHERE table_name = 'workspace_preferences'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(synced >= 1, "the preference replicates");

    // Deleting the team clears the preference.
    workspace::team_delete(
        &pool,
        WorkspaceResourceInput {
            workspace_id: ws.id.clone(),
            id: team.id.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(get(pool.clone(), ws.id.clone()).await.my_team_id, None);

    // Clearing explicitly works too.
    preferences::workspace_my_team_set(
        &pool,
        MyTeamInput {
            workspace_id: ws.id.clone(),
            team_id: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(get(pool, ws.id).await.my_team_id, None);
}
