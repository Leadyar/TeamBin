//! Per-workspace analytics settings and saved personal reports, both stored in
//! the database.

use super::analytics_dataset::seed;
use super::support::{temp_pool, TempDirGuard};
use crate::application::analytics;
use crate::domain::types::{
    AnalyticsSettingsInput, PersonalKpiAnalysis, PersonalKpiAnalysisInput,
    PersonalReportThresholds, SaveReportInput, WorkspaceIdInput,
};
use sqlx::SqlitePool;

fn settings(thresholds: Option<PersonalReportThresholds>) -> AnalyticsSettingsInput {
    AnalyticsSettingsInput {
        workspace_id: "w".to_owned(),
        working_hours_enabled: false,
        working_start_hour: "08:30".to_owned(),
        working_end_hour: "17:00".to_owned(),
        working_days: vec![6, 0, 1, 2, 3, 0],
        personal_thresholds: thresholds,
    }
}

/// The seed's period and team, with nothing about the schedule or thresholds
/// in the request, so stored settings apply.
async fn personal(pool: &SqlitePool) -> PersonalKpiAnalysis {
    analytics::personal_kpi_analysis(
        pool,
        PersonalKpiAnalysisInput {
            workspace_id: "w".to_owned(),
            period_start: "2026-03-07T00:00:00Z".to_owned(),
            period_end: "2026-03-14T00:00:00Z".to_owned(),
            granularity: "custom".to_owned(),
            person_id: None,
            person_ids: None,
            team_id: Some("core".to_owned()),
            working_days: None,
            working_start_hour: None,
            working_end_hour: None,
            working_hours_enabled: None,
            thresholds: None,
        },
    )
    .await
    .unwrap()
}

fn workspace() -> WorkspaceIdInput {
    WorkspaceIdInput {
        workspace_id: "w".to_owned(),
    }
}

#[tokio::test]
async fn settings_round_trip_and_are_synced() {
    let pool = temp_pool().await;
    seed(&pool).await;
    assert!(analytics::analytics_settings_get(&pool, workspace())
        .await
        .unwrap()
        .is_none());

    let saved = analytics::analytics_settings_save(&pool, settings(None))
        .await
        .unwrap();
    assert_eq!(saved.working_days, vec![6, 0, 1, 2, 3]);
    assert_eq!(saved.working_start_hour, "08:30");
    assert!(!saved.working_hours_enabled);
    assert_eq!(saved.personal_thresholds, None);

    let relaxed = PersonalReportThresholds {
        wip_limit: 5,
        ..PersonalReportThresholds::default()
    };
    let updated = analytics::analytics_settings_save(&pool, settings(Some(relaxed.clone())))
        .await
        .unwrap();
    assert_eq!(updated.personal_thresholds, Some(relaxed));
    let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM analytics_settings")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(rows, 1);
    let changes: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM sync_changelog WHERE table_name = 'analytics_settings' AND row_id = 'w'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(changes, 2);
}

#[tokio::test]
async fn invalid_settings_are_rejected() {
    let pool = temp_pool().await;
    seed(&pool).await;
    let cases = [
        AnalyticsSettingsInput {
            working_start_hour: "18:00".to_owned(),
            working_end_hour: "09:00".to_owned(),
            ..settings(None)
        },
        AnalyticsSettingsInput {
            working_start_hour: "9:00".to_owned(),
            ..settings(None)
        },
        AnalyticsSettingsInput {
            working_days: vec![7],
            ..settings(None)
        },
        AnalyticsSettingsInput {
            working_hours_enabled: true,
            working_days: vec![],
            ..settings(None)
        },
        settings(Some(PersonalReportThresholds {
            on_time_target: 1.5,
            ..PersonalReportThresholds::default()
        })),
        settings(Some(PersonalReportThresholds {
            min_sample: 0,
            ..PersonalReportThresholds::default()
        })),
        AnalyticsSettingsInput {
            workspace_id: "missing".to_owned(),
            ..settings(None)
        },
    ];
    for input in cases {
        assert!(analytics::analytics_settings_save(&pool, input)
            .await
            .is_err());
    }
}

#[tokio::test]
async fn reports_use_stored_thresholds_and_schedule_unless_the_request_overrides() {
    let pool = temp_pool().await;
    seed(&pool).await;
    let default = personal(&pool).await;
    assert!(default.people[0]
        .blockers
        .iter()
        .any(|b| b.kind == "stalled_in_progress"));

    let relaxed = PersonalReportThresholds {
        stalled_working_days: 30.0,
        ..PersonalReportThresholds::default()
    };
    analytics::analytics_settings_save(&pool, settings(Some(relaxed.clone())))
        .await
        .unwrap();
    let stored = personal(&pool).await;
    assert_eq!(stored.thresholds, relaxed);
    assert!(stored.people[0]
        .blockers
        .iter()
        .all(|b| b.kind != "stalled_in_progress"));
    // Working hours are stored as off, so the 27-hour deploy wait is in
    // calendar minutes, matching the request-driven personal report test.
    assert_eq!(
        stored.people[0].flow.deploy_wait_median_minutes,
        Some(27.0 * 60.0)
    );

    let requested = analytics::personal_kpi_analysis(
        &pool,
        PersonalKpiAnalysisInput {
            workspace_id: "w".to_owned(),
            period_start: "2026-03-07T00:00:00Z".to_owned(),
            period_end: "2026-03-14T00:00:00Z".to_owned(),
            granularity: "custom".to_owned(),
            person_id: None,
            person_ids: None,
            team_id: Some("core".to_owned()),
            working_days: None,
            working_start_hour: None,
            working_end_hour: None,
            working_hours_enabled: None,
            thresholds: Some(PersonalReportThresholds::default()),
        },
    )
    .await
    .unwrap();
    assert_eq!(requested.thresholds, PersonalReportThresholds::default());
}

fn save_input(name: &str, report_data: PersonalKpiAnalysis) -> SaveReportInput {
    SaveReportInput {
        workspace_id: "w".to_owned(),
        name: name.to_owned(),
        period_start: report_data.period_start.clone(),
        period_end: report_data.period_end.clone(),
        granularity: "custom".to_owned(),
        target_names: vec!["آنا".to_owned()],
        locale: Some("fa".to_owned()),
        report_data,
    }
}

#[tokio::test]
async fn personal_reports_are_saved_as_snapshots() {
    let pool = temp_pool().await;
    seed(&pool).await;
    let dir = TempDirGuard::new("tp-saved-reports");
    let analysis = personal(&pool).await;

    let header = analytics::saved_report_save(&pool, save_input("Ana, week 10", analysis.clone()))
        .await
        .unwrap();
    assert_eq!(header.target_names, vec!["آنا"]);
    assert_eq!(header.granularity, "custom");
    assert!(header.size_bytes > 0);
    let (kind, version, locale, watermark): (String, i64, String, String) = sqlx::query_as(
        "SELECT report_kind, schema_version, locale, input_watermark FROM report_snapshots WHERE id = ?",
    )
    .bind(&header.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        (kind.as_str(), version, locale.as_str()),
        ("personal", 2, "fa")
    );
    assert_eq!(watermark, analysis.as_of);

    let listed = analytics::saved_report_list(&pool, &dir.0, "w")
        .await
        .unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].id, header.id);
    // Personal snapshots stay out of the weekly report list.
    assert!(analytics::report_snapshot_list(&pool, workspace())
        .await
        .unwrap()
        .is_empty());

    let detail = analytics::saved_report_get(&pool, &header.id)
        .await
        .unwrap();
    assert_eq!(detail.header.name, "Ana, week 10");
    assert_eq!(detail.report_data.people.len(), analysis.people.len());
    assert_eq!(detail.report_data.as_of, analysis.as_of);

    assert!(analytics::saved_report_delete(&pool, &header.id)
        .await
        .unwrap());
    assert!(!analytics::saved_report_delete(&pool, &header.id)
        .await
        .unwrap());
    assert!(analytics::saved_report_get(&pool, &header.id)
        .await
        .is_err());
}

#[tokio::test]
async fn report_files_from_earlier_versions_are_imported_once() {
    let pool = temp_pool().await;
    seed(&pool).await;
    let dir = TempDirGuard::new("tp-legacy-reports");
    let analysis = personal(&pool).await;
    let legacy = serde_json::json!({
        "header": {
            "id": "legacy-1",
            "workspaceId": "w",
            "name": "Old report",
            "periodStart": analysis.period_start,
            "periodEnd": analysis.period_end,
            "granularity": "weekly",
            "targetNames": ["Ana"],
            "fileName": "report-legacy-1.json",
            "filePath": "/somewhere/report-legacy-1.json",
            "fileSizeBytes": 10,
            "createdAt": "2026-03-14T10:00:00+00:00"
        },
        "reportData": analysis,
    });
    let orphan = serde_json::json!({
        "header": {
            "id": "orphan-1", "workspaceId": "gone", "name": "Deleted workspace",
            "periodStart": "a", "periodEnd": "b", "granularity": "weekly",
            "targetNames": [], "createdAt": "2026-03-14T10:00:00+00:00"
        },
        "reportData": {}
    });
    std::fs::write(dir.0.join("report-legacy-1.json"), legacy.to_string()).unwrap();
    std::fs::write(dir.0.join("report-orphan-1.json"), orphan.to_string()).unwrap();
    std::fs::write(dir.0.join("notes.txt"), "not a report").unwrap();

    let listed = analytics::saved_report_list(&pool, &dir.0, "w")
        .await
        .unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].id, "legacy-1");
    assert_eq!(listed[0].created_at, "2026-03-14T10:00:00+00:00");
    assert_eq!(listed[0].granularity, "weekly");
    // The imported file is moved aside, not deleted; the orphan stays put.
    assert!(dir.0.join("imported/report-legacy-1.json").exists());
    assert!(!dir.0.join("report-legacy-1.json").exists());
    assert!(dir.0.join("report-orphan-1.json").exists());

    // Listing again does not duplicate, even if the file comes back.
    std::fs::copy(
        dir.0.join("imported/report-legacy-1.json"),
        dir.0.join("report-legacy-1.json"),
    )
    .unwrap();
    let again = analytics::saved_report_list(&pool, &dir.0, "w")
        .await
        .unwrap();
    assert_eq!(again.len(), 1);
    let detail = analytics::saved_report_get(&pool, "legacy-1")
        .await
        .unwrap();
    assert_eq!(detail.report_data.people.len(), analysis.people.len());
}
