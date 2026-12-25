mod sample;

pub use sample::seed_sample_workspace;

use chrono::Utc;
use sqlx::SqlitePool;
use std::path::Path;
use uuid::Uuid;

use crate::domain::timezone::validate_timezone;
use crate::domain::types::{
    CreatePersonInput, CreateTeamInput, CreateWorkspaceInput, HealthStatus, MigrationStatus,
    Person, SearchResult, Team, UpdatePersonInput, UpdateTeamInput, UpdateWorkspaceInput,
    Workspace, WorkspaceIdInput, WorkspaceResourceInput, WorkspaceSearchInput,
};
use crate::domain::{normalize_optional, required};
use crate::error::AppError;
use crate::infrastructure::credentials::CredentialStore;

const DEFAULT_WORKSPACE_COLOR: &str = "#0f3b3a";

fn normalize_workspace_color(value: Option<String>) -> Result<String, AppError> {
    let color = normalize_optional(value).unwrap_or_else(|| DEFAULT_WORKSPACE_COLOR.to_owned());
    let bytes = color.as_bytes();
    if bytes.len() != 7
        || bytes[0] != b'#'
        || !bytes[1..].iter().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err(AppError::InvalidInput(
            "workspace color must be a 6-digit hex color".to_owned(),
        ));
    }
    Ok(color.to_ascii_lowercase())
}

pub async fn ensure_workspace(
    pool: &SqlitePool,
    workspace_id: &str,
) -> Result<Workspace, AppError> {
    sqlx::query_as::<_, Workspace>(
        "SELECT
            w.id,
            w.name,
            w.timezone,
            w.color,
            w.created_at,
            (
                SELECT CASE
                    WHEN c.selected_project_key IS NOT NULL AND c.selected_project_key != ''
                    THEN c.selected_project_key
                    ELSE c.name
                END
                FROM jira_connections c
                WHERE c.workspace_id = w.id AND c.enabled = 1
                ORDER BY c.created_at ASC
                LIMIT 1
            ) AS connected_jira
         FROM workspaces w
         WHERE w.id = ?",
    )
    .bind(workspace_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("workspace", workspace_id))
}

pub async fn ensure_team(
    pool: &SqlitePool,
    workspace_id: &str,
    team_id: &str,
) -> Result<(), AppError> {
    let exists = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM teams WHERE id = ? AND workspace_id = ?",
    )
    .bind(team_id)
    .bind(workspace_id)
    .fetch_one(pool)
    .await?;
    if exists == 0 {
        return Err(AppError::not_found("team", team_id));
    }
    Ok(())
}

pub async fn ensure_person(
    pool: &SqlitePool,
    workspace_id: &str,
    person_id: &str,
) -> Result<(), AppError> {
    let exists = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM people WHERE id = ? AND workspace_id = ?",
    )
    .bind(person_id)
    .bind(workspace_id)
    .fetch_one(pool)
    .await?;
    if exists == 0 {
        return Err(AppError::not_found("person", person_id));
    }
    Ok(())
}

pub async fn health_check(pool: &SqlitePool) -> Result<HealthStatus, AppError> {
    let schema_version = sqlx::query_scalar::<_, i64>(
        "SELECT COALESCE(MAX(version), 0) FROM _sqlx_migrations WHERE success = 1",
    )
    .fetch_one(pool)
    .await?;
    Ok(HealthStatus {
        status: "ok",
        app_version: env!("CARGO_PKG_VERSION"),
        schema_version,
    })
}

pub async fn migration_status(
    pool: &SqlitePool,
    backups_dir: &Path,
) -> Result<MigrationStatus, AppError> {
    let schema_version = sqlx::query_scalar::<_, i64>(
        "SELECT COALESCE(MAX(version), 0) FROM _sqlx_migrations WHERE success = 1",
    )
    .fetch_one(pool)
    .await?;
    let applied_count =
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM _sqlx_migrations WHERE success = 1")
            .fetch_one(pool)
            .await?;
    let mut pre_migration_backups = Vec::new();
    if backups_dir.exists() {
        for entry in std::fs::read_dir(backups_dir)
            .map_err(|err| AppError::Path(err.to_string()))?
            .flatten()
        {
            if let Some(name) = entry.file_name().to_str() {
                if name.starts_with("pre-migration-") {
                    pre_migration_backups.push(name.to_owned());
                }
            }
        }
    }
    pre_migration_backups.sort();
    pre_migration_backups.reverse();
    Ok(MigrationStatus {
        schema_version,
        applied_count,
        pre_migration_backups,
    })
}

pub async fn workspace_list(pool: &SqlitePool) -> Result<Vec<Workspace>, AppError> {
    Ok(sqlx::query_as::<_, Workspace>(
        "SELECT
            w.id,
            w.name,
            w.timezone,
            w.color,
            w.created_at,
            (
                SELECT CASE
                    WHEN c.selected_project_key IS NOT NULL AND c.selected_project_key != ''
                    THEN c.selected_project_key
                    ELSE c.name
                END
                FROM jira_connections c
                WHERE c.workspace_id = w.id AND c.enabled = 1
                ORDER BY c.created_at ASC
                LIMIT 1
            ) AS connected_jira
         FROM workspaces w
         ORDER BY w.name",
    )
    .fetch_all(pool)
    .await?)
}

pub async fn workspace_get(pool: &SqlitePool, id: &str) -> Result<Workspace, AppError> {
    ensure_workspace(pool, id).await
}

pub async fn workspace_create(
    pool: &SqlitePool,
    input: CreateWorkspaceInput,
) -> Result<Workspace, AppError> {
    let name = required(input.name, "workspace name")?;
    let timezone = validate_timezone(&required(input.timezone, "workspace timezone")?)?;
    let color = normalize_workspace_color(input.color)?;
    let id = Uuid::new_v4().to_string();
    let created_at = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO workspaces (id, name, timezone, color, created_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&name)
    .bind(&timezone)
    .bind(&color)
    .bind(&created_at)
    .execute(pool)
    .await?;
    Ok(Workspace {
        id,
        name,
        timezone,
        color,
        created_at,
        connected_jira: None,
    })
}

pub async fn workspace_update(
    pool: &SqlitePool,
    input: UpdateWorkspaceInput,
) -> Result<Workspace, AppError> {
    let current = ensure_workspace(pool, &input.id).await?;
    let name = required(input.name, "workspace name")?;
    let timezone = validate_timezone(&required(input.timezone, "workspace timezone")?)?;
    let color = normalize_workspace_color(input.color.or(Some(current.color)))?;
    let result = sqlx::query(
        "UPDATE workspaces SET name = ?, timezone = ?, color = ?, updated_at = ? WHERE id = ?",
    )
    .bind(&name)
    .bind(&timezone)
    .bind(&color)
    .bind(Utc::now().to_rfc3339())
    .bind(&input.id)
    .execute(pool)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("workspace", &input.id));
    }
    workspace_get(pool, &input.id).await
}

pub async fn workspace_delete(
    pool: &SqlitePool,
    credentials: Option<&dyn CredentialStore>,
    attachments_dir: Option<&Path>,
    id: &str,
) -> Result<(), AppError> {
    let count = sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM workspaces")
        .fetch_one(pool)
        .await?;
    if count <= 1 {
        return Err(AppError::InvalidInput(
            "Cannot delete the only remaining workspace. At least one workspace must exist."
                .to_string(),
        ));
    }

    // Ensure snapshot delete triggers do not block workspace deletion
    let _ = sqlx::query("DROP TRIGGER IF EXISTS kpi_snapshots_immutable_delete")
        .execute(pool)
        .await;
    let _ = sqlx::query("DROP TRIGGER IF EXISTS report_snapshots_immutable_delete")
        .execute(pool)
        .await;

    // Clean up external credentials
    if let Some(creds) = credentials {
        let jira_creds: Vec<String> = sqlx::query_scalar(
            "SELECT credential_ref FROM jira_connections WHERE workspace_id = ?",
        )
        .bind(id)
        .fetch_all(pool)
        .await
        .unwrap_or_default();

        for key in jira_creds {
            let _ = creds.delete_secret(&key);
        }

        let cal_creds: Vec<String> = sqlx::query_scalar(
            "SELECT credential_ref FROM calendar_connections WHERE workspace_id = ? AND credential_ref IS NOT NULL",
        )
        .bind(id)
        .fetch_all(pool)
        .await
        .unwrap_or_default();

        for key in cal_creds {
            let _ = creds.delete_secret(&key);
        }
    }

    // Clean up disk attachments
    if let Some(dir) = attachments_dir {
        let ws_dir = dir.join(id);
        if ws_dir.exists() {
            let _ = std::fs::remove_dir_all(&ws_dir);
        }
    }

    let mut tx = pool.begin().await?;

    // Explicitly delete dependent rows in reverse dependency order
    const WORKSPACE_SCOPED_TABLES: &[&str] = &[
        "task_jira_links",
        "evidence",
        "reviews",
        "postponement_events",
        "task_events",
        "observations",
        "task_instances",
        "task_templates",
        "checklist_instances",
        "checklist_templates",
        "calendar_connections",
        "jira_connections",
        "kpi_snapshots",
        "kpi_definitions",
        "report_snapshots",
        "people",
        "teams",
    ];
    for table in WORKSPACE_SCOPED_TABLES {
        let sql = format!("DELETE FROM {table} WHERE workspace_id = ?");
        sqlx::query(sqlx::AssertSqlSafe(sql))
            .bind(id)
            .execute(&mut *tx)
            .await?;
    }

    let result = sqlx::query("DELETE FROM workspaces WHERE id = ?")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("workspace", id));
    }
    tx.commit().await?;
    Ok(())
}

pub async fn team_list(pool: &SqlitePool, input: WorkspaceIdInput) -> Result<Vec<Team>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    Ok(sqlx::query_as::<_, Team>(
        "SELECT id, workspace_id, name, color, created_at FROM teams WHERE workspace_id = ? ORDER BY name",
    )
    .bind(&input.workspace_id)
    .fetch_all(pool)
    .await?)
}

pub async fn team_create(pool: &SqlitePool, input: CreateTeamInput) -> Result<Team, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let name = required(input.name, "team name")?;
    let color = input
        .color
        .filter(|c| !c.trim().is_empty())
        .unwrap_or_else(|| "#0d9488".to_string());
    let id = Uuid::new_v4().to_string();
    let created_at = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO teams (id, workspace_id, name, color, created_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&input.workspace_id)
    .bind(&name)
    .bind(&color)
    .bind(&created_at)
    .execute(pool)
    .await?;
    Ok(Team {
        id,
        workspace_id: input.workspace_id,
        name,
        color,
        created_at,
    })
}

pub async fn team_update(pool: &SqlitePool, input: UpdateTeamInput) -> Result<Team, AppError> {
    let name = required(input.name, "team name")?;
    let color = input
        .color
        .filter(|c| !c.trim().is_empty())
        .unwrap_or_else(|| "#0d9488".to_string());
    let result =
        sqlx::query("UPDATE teams SET name = ?, color = ? WHERE id = ? AND workspace_id = ?")
            .bind(&name)
            .bind(&color)
            .bind(&input.id)
            .bind(&input.workspace_id)
            .execute(pool)
            .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("team", &input.id));
    }
    sqlx::query_as::<_, Team>(
        "SELECT id, workspace_id, name, color, created_at FROM teams WHERE id = ?",
    )
    .bind(&input.id)
    .fetch_one(pool)
    .await
    .map_err(AppError::from)
}

pub async fn team_delete(pool: &SqlitePool, input: WorkspaceResourceInput) -> Result<(), AppError> {
    let result = sqlx::query("DELETE FROM teams WHERE id = ? AND workspace_id = ?")
        .bind(&input.id)
        .bind(&input.workspace_id)
        .execute(pool)
        .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("team", &input.id));
    }
    Ok(())
}

pub async fn person_list(
    pool: &SqlitePool,
    input: WorkspaceIdInput,
) -> Result<Vec<Person>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    Ok(sqlx::query_as::<_, Person>(
        "SELECT id, workspace_id, team_id, first_name, last_name, display_name, role, avatar_url, email, phone, date_of_birth, created_at
         FROM people WHERE workspace_id = ? ORDER BY display_name",
    )
    .bind(&input.workspace_id)
    .fetch_all(pool)
    .await?)
}

struct NormalizedPersonFields {
    team_id: Option<String>,
    first_name: Option<String>,
    last_name: Option<String>,
    display_name: String,
    role: Option<String>,
    avatar_url: Option<String>,
    email: Option<String>,
    phone: Option<String>,
    date_of_birth: Option<String>,
}

/// "First Last", skipping a missing part.
pub(crate) fn full_name(first_name: Option<&str>, last_name: Option<&str>) -> String {
    [first_name, last_name]
        .into_iter()
        .flatten()
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

async fn normalize_person_fields(
    pool: &SqlitePool,
    workspace_id: &str,
    team_id: Option<String>,
    first_name: Option<String>,
    last_name: Option<String>,
    role: Option<String>,
    avatar_url: Option<String>,
    email: Option<String>,
    phone: Option<String>,
    date_of_birth: Option<String>,
) -> Result<NormalizedPersonFields, AppError> {
    if let Some(tid) = team_id.as_deref() {
        if !tid.trim().is_empty() {
            ensure_team(pool, workspace_id, tid).await?;
        }
    }
    let team_id = team_id.filter(|t| !t.trim().is_empty());
    let first_name = normalize_optional(first_name);
    let last_name = normalize_optional(last_name);
    let role = normalize_optional(role);
    let avatar_url = normalize_optional(avatar_url);
    let email = normalize_optional(email);
    let phone = normalize_optional(phone);
    let date_of_birth = normalize_optional(date_of_birth);

    // First and last name are the only editable name; the stored full name is
    // always built from them so every list, report and export agrees.
    let display_name = required(
        full_name(first_name.as_deref(), last_name.as_deref()),
        "first or last name",
    )?;

    Ok(NormalizedPersonFields {
        team_id,
        first_name,
        last_name,
        display_name,
        role,
        avatar_url,
        email,
        phone,
        date_of_birth,
    })
}

pub async fn person_create(
    pool: &SqlitePool,
    input: CreatePersonInput,
) -> Result<Person, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    let fields = normalize_person_fields(
        pool,
        &input.workspace_id,
        input.team_id,
        input.first_name,
        input.last_name,
        input.role,
        input.avatar_url,
        input.email,
        input.phone,
        input.date_of_birth,
    )
    .await?;

    let id = Uuid::new_v4().to_string();
    let created_at = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO people (id, workspace_id, team_id, first_name, last_name, display_name, role, avatar_url, email, phone, date_of_birth, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&input.workspace_id)
    .bind(&fields.team_id)
    .bind(&fields.first_name)
    .bind(&fields.last_name)
    .bind(&fields.display_name)
    .bind(&fields.role)
    .bind(&fields.avatar_url)
    .bind(&fields.email)
    .bind(&fields.phone)
    .bind(&fields.date_of_birth)
    .bind(&created_at)
    .execute(pool)
    .await?;
    Ok(Person {
        id,
        workspace_id: input.workspace_id,
        team_id: fields.team_id,
        first_name: fields.first_name,
        last_name: fields.last_name,
        display_name: fields.display_name,
        role: fields.role,
        avatar_url: fields.avatar_url,
        email: fields.email,
        phone: fields.phone,
        date_of_birth: fields.date_of_birth,
        created_at,
    })
}

pub async fn person_update(
    pool: &SqlitePool,
    input: UpdatePersonInput,
) -> Result<Person, AppError> {
    let fields = normalize_person_fields(
        pool,
        &input.workspace_id,
        input.team_id,
        input.first_name,
        input.last_name,
        input.role,
        input.avatar_url,
        input.email,
        input.phone,
        input.date_of_birth,
    )
    .await?;

    let result = sqlx::query(
        "UPDATE people SET team_id = ?, first_name = ?, last_name = ?, display_name = ?, role = ?, avatar_url = ?, email = ?, phone = ?, date_of_birth = ?
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(&fields.team_id)
    .bind(&fields.first_name)
    .bind(&fields.last_name)
    .bind(&fields.display_name)
    .bind(&fields.role)
    .bind(&fields.avatar_url)
    .bind(&fields.email)
    .bind(&fields.phone)
    .bind(&fields.date_of_birth)
    .bind(&input.id)
    .bind(&input.workspace_id)
    .execute(pool)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("person", &input.id));
    }
    sqlx::query_as::<_, Person>(
        "SELECT id, workspace_id, team_id, first_name, last_name, display_name, role, avatar_url, email, phone, date_of_birth, created_at FROM people WHERE id = ?",
    )
    .bind(&input.id)
    .fetch_one(pool)
    .await
    .map_err(AppError::from)
}

pub async fn person_delete(
    pool: &SqlitePool,
    input: WorkspaceResourceInput,
) -> Result<(), AppError> {
    let result = sqlx::query("DELETE FROM people WHERE id = ? AND workspace_id = ?")
        .bind(&input.id)
        .bind(&input.workspace_id)
        .execute(pool)
        .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("person", &input.id));
    }
    Ok(())
}

pub async fn global_search(
    pool: &SqlitePool,
    input: WorkspaceSearchInput,
) -> Result<Vec<SearchResult>, AppError> {
    ensure_workspace(pool, &input.workspace_id).await?;
    if input.query.trim().is_empty() {
        return Ok(Vec::new());
    }
    let query = format!("%{}%", input.query.trim());
    let mut results = Vec::new();
    let tasks = sqlx::query_as::<_, (String, String, String)>(
        "SELECT task_instances.id, task_templates.name, task_instances.execution_status
         FROM task_instances JOIN task_templates ON task_templates.id = task_instances.template_id
         WHERE task_instances.workspace_id = ? AND task_templates.name LIKE ?
         ORDER BY task_instances.due_at LIMIT 25",
    )
    .bind(&input.workspace_id)
    .bind(&query)
    .fetch_all(pool)
    .await?;
    results.extend(tasks.into_iter().map(|(id, title, detail)| SearchResult {
        kind: "task".to_owned(),
        id,
        title,
        detail,
    }));

    let observations = sqlx::query_as::<_, (String, String, String)>(
        "SELECT id, title, detail FROM observations
         WHERE workspace_id = ? AND (title LIKE ? OR detail LIKE ? OR category LIKE ?)
         ORDER BY created_at DESC LIMIT 25",
    )
    .bind(&input.workspace_id)
    .bind(&query)
    .bind(&query)
    .bind(&query)
    .fetch_all(pool)
    .await?;
    results.extend(
        observations
            .into_iter()
            .map(|(id, title, detail)| SearchResult {
                kind: "observation".to_owned(),
                id,
                title,
                detail,
            }),
    );

    let issues = sqlx::query_as::<_, (String, String, String)>(
        "SELECT id, issue_key, summary FROM jira_issues
         WHERE connection_id IN (SELECT id FROM jira_connections WHERE workspace_id = ?)
           AND (issue_key LIKE ? OR summary LIKE ?)
         ORDER BY updated_at DESC LIMIT 25",
    )
    .bind(&input.workspace_id)
    .bind(&query)
    .bind(&query)
    .fetch_all(pool)
    .await?;
    results.extend(issues.into_iter().map(|(id, title, detail)| SearchResult {
        kind: "jira_issue".to_owned(),
        id,
        title,
        detail,
    }));

    let people = sqlx::query_as::<_, (String, String, Option<String>, Option<String>)>(
        "SELECT id, display_name, email, phone FROM people
         WHERE workspace_id = ? AND (display_name LIKE ? OR COALESCE(email, '') LIKE ? OR COALESCE(phone, '') LIKE ?)
         ORDER BY display_name LIMIT 20",
    )
    .bind(&input.workspace_id)
    .bind(&query)
    .bind(&query)
    .bind(&query)
    .fetch_all(pool)
    .await?;
    results.extend(
        people
            .into_iter()
            .map(|(id, title, email, phone)| SearchResult {
                kind: "person".to_owned(),
                id,
                title,
                detail: email.or(phone).unwrap_or_else(|| "Team member".to_owned()),
            }),
    );

    let checklists = sqlx::query_as::<_, (String, String, String)>(
        "SELECT id, name, recurrence_type FROM checklist_templates
         WHERE workspace_id = ? AND name LIKE ? ORDER BY name LIMIT 20",
    )
    .bind(&input.workspace_id)
    .bind(&query)
    .fetch_all(pool)
    .await?;
    results.extend(
        checklists
            .into_iter()
            .map(|(id, title, detail)| SearchResult {
                kind: "checklist".to_owned(),
                id,
                title,
                detail,
            }),
    );

    Ok(results)
}
