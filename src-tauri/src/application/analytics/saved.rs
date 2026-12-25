//! Saved personal reports: immutable `report_snapshots` rows with
//! `report_kind = 'personal'`.
//!
//! Earlier versions wrote each saved report to a JSON file in the app data
//! `reports` folder. Listing imports those files once (keeping their ids) and
//! moves each imported file into `reports/imported/`, so nothing is deleted.

use std::path::Path;

use chrono::Utc;
use sqlx::{FromRow, SqlitePool};
use uuid::Uuid;

use crate::domain::types::{
    PersonalKpiAnalysis, SaveReportInput, SavedReportDetail, SavedReportHeader,
};
use crate::error::AppError;

/// Layout of a personal snapshot's report data: 1 = before personal report v2,
/// 2 = with scorecard, blockers, and improvements.
const PERSONAL_SCHEMA_VERSION: i64 = 2;

/// `snapshot_json` of a personal snapshot.
#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersonalPayload<T> {
    granularity: String,
    #[serde(default)]
    target_names: Vec<String>,
    report_data: T,
}

#[derive(FromRow)]
struct HeaderRow {
    id: String,
    workspace_id: String,
    name: String,
    period_start: String,
    period_end: String,
    granularity: Option<String>,
    target_names: Option<String>,
    size_bytes: i64,
    finalized_at: String,
}

impl HeaderRow {
    fn into_header(self) -> SavedReportHeader {
        SavedReportHeader {
            id: self.id,
            workspace_id: self.workspace_id,
            name: self.name,
            period_start: self.period_start,
            period_end: self.period_end,
            granularity: self.granularity.unwrap_or_default(),
            target_names: self
                .target_names
                .and_then(|json| serde_json::from_str(&json).ok())
                .unwrap_or_default(),
            size_bytes: self.size_bytes,
            created_at: self.finalized_at,
        }
    }
}

fn report_locale(locale: Option<&str>) -> &'static str {
    match locale {
        Some(value) if value.starts_with("fa") => "fa",
        _ => "en",
    }
}

#[allow(clippy::too_many_arguments)]
async fn insert_snapshot(
    pool: &SqlitePool,
    id: &str,
    workspace_id: &str,
    name: &str,
    period_start: &str,
    period_end: &str,
    snapshot_json: &str,
    watermark: &str,
    finalized_at: &str,
    schema_version: i64,
    locale: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO report_snapshots
            (id, workspace_id, name, period_start, period_end, snapshot_json, input_watermark,
             finalized_at, report_kind, schema_version, locale, team_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'personal', ?, ?, NULL)",
    )
    .bind(id)
    .bind(workspace_id)
    .bind(name)
    .bind(period_start)
    .bind(period_end)
    .bind(snapshot_json)
    .bind(watermark)
    .bind(finalized_at)
    .bind(schema_version)
    .bind(locale)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn saved_report_save(
    pool: &SqlitePool,
    input: SaveReportInput,
) -> Result<SavedReportHeader, AppError> {
    if input.name.trim().is_empty() {
        return Err(AppError::required("report name"));
    }
    let id = Uuid::new_v4().to_string();
    let created_at = Utc::now().to_rfc3339();
    // The analysis was measured at `asOf`; reports saved before v2 lack it.
    let watermark = if input.report_data.as_of.is_empty() {
        input.period_end.clone()
    } else {
        input.report_data.as_of.clone()
    };
    let payload = PersonalPayload {
        granularity: input.granularity,
        target_names: input.target_names,
        report_data: input.report_data,
    };
    let json =
        serde_json::to_string(&payload).map_err(|e| AppError::InvalidInput(e.to_string()))?;
    insert_snapshot(
        pool,
        &id,
        &input.workspace_id,
        input.name.trim(),
        &input.period_start,
        &input.period_end,
        &json,
        &watermark,
        &created_at,
        PERSONAL_SCHEMA_VERSION,
        report_locale(input.locale.as_deref()),
    )
    .await?;
    saved_header(pool, &id).await
}

async fn saved_header(pool: &SqlitePool, id: &str) -> Result<SavedReportHeader, AppError> {
    sqlx::query_as::<_, HeaderRow>(
        "SELECT id, workspace_id, name, period_start, period_end,
                json_extract(snapshot_json, '$.granularity') AS granularity,
                json_extract(snapshot_json, '$.targetNames') AS target_names,
                length(CAST(snapshot_json AS BLOB)) AS size_bytes, finalized_at
         FROM report_snapshots WHERE id = ? AND report_kind = 'personal'",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?
    .map(HeaderRow::into_header)
    .ok_or_else(|| AppError::not_found("report", id))
}

pub async fn saved_report_list(
    pool: &SqlitePool,
    legacy_dir: &Path,
    workspace_id: &str,
) -> Result<Vec<SavedReportHeader>, AppError> {
    import_legacy_files(pool, legacy_dir).await;
    let rows = sqlx::query_as::<_, HeaderRow>(
        "SELECT id, workspace_id, name, period_start, period_end,
                json_extract(snapshot_json, '$.granularity') AS granularity,
                json_extract(snapshot_json, '$.targetNames') AS target_names,
                length(CAST(snapshot_json AS BLOB)) AS size_bytes, finalized_at
         FROM report_snapshots
         WHERE workspace_id = ? AND report_kind = 'personal'
         ORDER BY finalized_at DESC",
    )
    .bind(workspace_id)
    .fetch_all(pool)
    .await?;
    Ok(rows.into_iter().map(HeaderRow::into_header).collect())
}

pub async fn saved_report_get(pool: &SqlitePool, id: &str) -> Result<SavedReportDetail, AppError> {
    let header = saved_header(pool, id).await?;
    let json: String = sqlx::query_scalar(
        "SELECT snapshot_json FROM report_snapshots WHERE id = ? AND report_kind = 'personal'",
    )
    .bind(id)
    .fetch_one(pool)
    .await?;
    let payload: PersonalPayload<PersonalKpiAnalysis> =
        serde_json::from_str(&json).map_err(|e| AppError::InvalidInput(e.to_string()))?;
    Ok(SavedReportDetail {
        header,
        report_data: payload.report_data,
    })
}

pub async fn saved_report_delete(pool: &SqlitePool, id: &str) -> Result<bool, AppError> {
    let result =
        sqlx::query("DELETE FROM report_snapshots WHERE id = ? AND report_kind = 'personal'")
            .bind(id)
            .execute(pool)
            .await?;
    Ok(result.rows_affected() > 0)
}

/// Header of a report file written by earlier versions.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct LegacyHeader {
    id: String,
    workspace_id: String,
    name: String,
    period_start: String,
    period_end: String,
    #[serde(default)]
    granularity: String,
    #[serde(default)]
    target_names: Vec<String>,
    created_at: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct LegacyFile {
    header: LegacyHeader,
    report_data: serde_json::Value,
}

/// Imports `report-*.json` files from the old reports folder. Best effort: a
/// file that cannot be read, parsed, or stored (for example, its workspace
/// was deleted) stays where it is and is tried again next time.
async fn import_legacy_files(pool: &SqlitePool, dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let imported_dir = dir.join("imported");
    for path in entries.flatten().map(|entry| entry.path()) {
        if !path.is_file() || path.extension().and_then(|ext| ext.to_str()) != Some("json") {
            continue;
        }
        let Ok(bytes) = std::fs::read(&path) else {
            continue;
        };
        let Ok(file) = serde_json::from_slice::<LegacyFile>(&bytes) else {
            continue;
        };
        if import_legacy_file(pool, file).await.is_err() {
            continue;
        }
        if std::fs::create_dir_all(&imported_dir).is_ok() {
            if let Some(name) = path.file_name() {
                let _ = std::fs::rename(&path, imported_dir.join(name));
            }
        }
    }
}

async fn import_legacy_file(pool: &SqlitePool, file: LegacyFile) -> Result<(), AppError> {
    let exists: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM report_snapshots WHERE id = ?")
        .bind(&file.header.id)
        .fetch_one(pool)
        .await?;
    if exists > 0 {
        return Ok(());
    }
    let as_of = file
        .report_data
        .get("asOf")
        .and_then(|value| value.as_str())
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    let schema_version = if as_of.is_some() {
        PERSONAL_SCHEMA_VERSION
    } else {
        1
    };
    let header = file.header;
    let payload = PersonalPayload {
        granularity: header.granularity,
        target_names: header.target_names,
        report_data: file.report_data,
    };
    let json =
        serde_json::to_string(&payload).map_err(|e| AppError::InvalidInput(e.to_string()))?;
    insert_snapshot(
        pool,
        &header.id,
        &header.workspace_id,
        &header.name,
        &header.period_start,
        &header.period_end,
        &json,
        as_of.as_deref().unwrap_or(&header.period_end),
        &header.created_at,
        schema_version,
        "en",
    )
    .await
}
