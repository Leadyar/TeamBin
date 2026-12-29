use super::support::temp_pool;
use crate::application::availability::hour_leave::{self, HourLeaveSaveInput};
use crate::application::availability::work_location::{
    self, LocationPlanInput, WorkLocationSaveInput,
};
use crate::application::availability::{
    self, AvailabilityOverviewInput, HolidaySaveInput, PersonListInput, PersonScheduleInput,
    TimeOffListInput, TimeOffSaveInput,
};
use crate::application::workspace;
use crate::domain::types::*;

async fn setup(timezone: &str) -> (sqlx::SqlitePool, String, String) {
    let pool = temp_pool().await;
    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Platform".to_owned(),
            timezone: timezone.to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();
    let person = workspace::person_create(
        &pool,
        CreatePersonInput {
            workspace_id: ws.id.clone(),
            team_id: None,
            first_name: Some("Sara".to_owned()),
            last_name: None,
            role: None,
            avatar_url: None,
            email: None,
            phone: None,
            date_of_birth: None,
        },
    )
    .await
    .unwrap();
    (pool, ws.id, person.id)
}

fn leave(ws: &str, person: &str, start: &str, end: &str) -> TimeOffSaveInput {
    TimeOffSaveInput {
        workspace_id: ws.to_owned(),
        id: None,
        person_id: person.to_owned(),
        kind: "vacation".to_owned(),
        start_date: start.to_owned(),
        end_date: end.to_owned(),
        note: Some("  Family trip ".to_owned()),
    }
}

#[tokio::test]
async fn availability_counts_holidays_time_off_and_part_time_in_the_workspace_timezone() {
    let (pool, ws, person) = setup("Asia/Tehran").await;

    // Invalid input is refused.
    let mut bad_kind = leave(&ws, &person, "2026-12-20", "2026-12-21");
    bad_kind.kind = "party".to_owned();
    assert!(availability::time_off_save(&pool, bad_kind).await.is_err());
    assert!(
        availability::time_off_save(&pool, leave(&ws, &person, "2026-12-22", "2026-12-20"))
            .await
            .is_err()
    );

    let saved = availability::time_off_save(&pool, leave(&ws, &person, "2026-12-20", "2026-12-22"))
        .await
        .unwrap();
    assert_eq!(saved.note, "Family trip");
    let mut edit = leave(&ws, &person, "2026-12-20", "2026-12-23");
    edit.id = Some(saved.id.clone());
    let edited = availability::time_off_save(&pool, edit).await.unwrap();
    assert_eq!(edited.id, saved.id);
    assert_eq!(edited.end_date, "2026-12-23");

    // The same day saved twice is one holiday, renamed.
    availability::holiday_save(
        &pool,
        HolidaySaveInput {
            workspace_id: ws.clone(),
            date: "2026-12-21".to_owned(),
            name: "Yalda".to_owned(),
        },
    )
    .await
    .unwrap();
    let renamed = availability::holiday_save(
        &pool,
        HolidaySaveInput {
            workspace_id: ws.clone(),
            date: "2026-12-21".to_owned(),
            name: "Shab-e Yalda".to_owned(),
        },
    )
    .await
    .unwrap();
    let holidays = availability::holiday_list(
        &pool,
        WorkspaceIdInput {
            workspace_id: ws.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(holidays.len(), 1);
    assert_eq!(renamed.name, "Shab-e Yalda");

    // 2026-12-18T21:00Z is already 2026-12-19 (Saturday) in Tehran, and
    // 2026-12-25T19:00Z is still the 25th. Default days are Saturday–Wednesday.
    let overview = |pool: sqlx::SqlitePool, ws: String| async move {
        availability::availability_overview(
            &pool,
            AvailabilityOverviewInput {
                workspace_id: ws,
                since: "2026-12-18T21:00:00Z".to_owned(),
                until: "2026-12-25T19:00:00Z".to_owned(),
            },
        )
        .await
        .unwrap()
    };
    let result = overview(pool.clone(), ws.clone()).await;
    assert_eq!(result.start_date, "2026-12-19");
    assert_eq!(result.end_date, "2026-12-25");
    let sara = &result.people[0];
    assert_eq!(sara.working_days, None);
    assert_eq!(
        (
            sara.days.scheduled,
            sara.days.holidays,
            sara.days.time_off,
            sara.days.available
        ),
        (5, 1, 3, 1)
    );

    // A period ending exactly at local midnight (2026-12-26 00:00 Tehran)
    // does not count the 26th.
    let midnight_end = availability::availability_overview(
        &pool,
        AvailabilityOverviewInput {
            workspace_id: ws.clone(),
            since: "2026-12-18T20:30:00Z".to_owned(),
            until: "2026-12-25T20:30:00Z".to_owned(),
        },
    )
    .await
    .unwrap();
    assert_eq!(midnight_end.start_date, "2026-12-19");
    assert_eq!(midnight_end.end_date, "2026-12-25");

    // Part-time: Saturday and Sunday only.
    availability::person_schedule_set(
        &pool,
        PersonScheduleInput {
            workspace_id: ws.clone(),
            person_id: person.clone(),
            working_days: Some(vec![0, 6]),
        },
    )
    .await
    .unwrap();
    let result = overview(pool.clone(), ws.clone()).await;
    let sara = &result.people[0];
    assert_eq!(sara.working_days, Some(vec![0, 6]));
    assert_eq!(
        (sara.days.scheduled, sara.days.time_off, sara.days.available),
        (2, 1, 1)
    );
    assert!(availability::person_schedule_set(
        &pool,
        PersonScheduleInput {
            workspace_id: ws.clone(),
            person_id: person.clone(),
            working_days: Some(vec![])
        },
    )
    .await
    .is_err());

    let synced: i64 = sqlx::query_scalar(
        "SELECT COUNT(DISTINCT table_name) FROM sync_changelog
         WHERE table_name IN ('person_time_off', 'workspace_holidays', 'person_work_schedules')",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(synced, 3, "all availability tables replicate");

    // Deleting the person removes their time off and schedule.
    workspace::person_delete(
        &pool,
        WorkspaceResourceInput {
            workspace_id: ws.clone(),
            id: person.clone(),
        },
    )
    .await
    .unwrap();
    let left = availability::time_off_list(
        &pool,
        TimeOffListInput {
            workspace_id: ws.clone(),
            person_id: None,
        },
    )
    .await
    .unwrap();
    assert!(left.is_empty());
    let schedules: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM person_work_schedules")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(schedules, 0);
}

#[tokio::test]
async fn away_now_and_next_time_off_follow_today() {
    let (pool, ws, person) = setup("UTC").await;
    let today = chrono::Utc::now().date_naive();
    let key = |offset: i64| (today + chrono::Duration::days(offset)).to_string();
    availability::time_off_save(&pool, leave(&ws, &person, &key(-1), &key(1)))
        .await
        .unwrap();
    availability::time_off_save(&pool, leave(&ws, &person, &key(10), &key(12)))
        .await
        .unwrap();
    availability::time_off_save(&pool, leave(&ws, &person, &key(-30), &key(-20)))
        .await
        .unwrap();

    let now = chrono::Utc::now();
    let result = availability::availability_overview(
        &pool,
        AvailabilityOverviewInput {
            workspace_id: ws.clone(),
            since: (now - chrono::Duration::days(7)).to_rfc3339(),
            until: now.to_rfc3339(),
        },
    )
    .await
    .unwrap();
    let sara = &result.people[0];
    assert_eq!(
        sara.away_now.as_ref().map(|entry| entry.end_date.clone()),
        Some(key(1))
    );
    assert_eq!(
        sara.next_time_off
            .as_ref()
            .map(|entry| entry.start_date.clone()),
        Some(key(10))
    );

    let entry = &availability::time_off_list(
        &pool,
        TimeOffListInput {
            workspace_id: ws.clone(),
            person_id: Some(person.clone()),
        },
    )
    .await
    .unwrap()[0];
    availability::time_off_delete(
        &pool,
        WorkspaceResourceInput {
            workspace_id: ws.clone(),
            id: entry.id.clone(),
        },
    )
    .await
    .unwrap();
    assert!(availability::time_off_delete(
        &pool,
        WorkspaceResourceInput {
            workspace_id: ws,
            id: entry.id.clone()
        }
    )
    .await
    .is_err());
}

/// Seed week (UTC, Mon–Fri 09:00–18:00): leave on Monday 03-09 and a holiday
/// on Wednesday 03-11 come out of measured time in both reports.
#[tokio::test]
async fn reports_count_time_off_and_holidays() {
    use super::analytics_dataset::seed;
    use crate::application::analytics;
    use crate::domain::types::{PersonalKpiAnalysisInput, ReportGenerateInput};

    let pool = temp_pool().await;
    seed(&pool).await;
    let personal = |pool: sqlx::SqlitePool| async move {
        analytics::personal_kpi_analysis(
            &pool,
            PersonalKpiAnalysisInput {
                workspace_id: "w".to_owned(),
                period_start: "2026-03-07T00:00:00Z".to_owned(),
                period_end: "2026-03-14T00:00:00Z".to_owned(),
                granularity: "custom".to_owned(),
                person_id: None,
                person_ids: None,
                team_id: Some("core".to_owned()),
                working_days: Some(vec![1, 2, 3, 4, 5]),
                working_start_hour: None,
                working_end_hour: None,
                working_hours_enabled: Some(true),
                thresholds: None,
            },
        )
        .await
        .unwrap()
        .people
        .remove(0)
    };
    let weekly_done_on_time = |pool: sqlx::SqlitePool, name: &'static str| async move {
        let snapshot = analytics::report_snapshot_generate(
            &pool,
            ReportGenerateInput {
                workspace_id: "w".to_owned(),
                name: name.to_owned(),
                period_start: "2026-03-07T00:00:00Z".to_owned(),
                period_end: "2026-03-14T00:00:00Z".to_owned(),
                min_importance: Some("low".to_owned()),
                include_non_observable: Some(true),
                team_id: Some("core".to_owned()),
                working_days: Some(vec![1, 2, 3, 4, 5]),
                working_hours_enabled: Some(true),
                ..ReportGenerateInput::default()
            },
        )
        .await
        .unwrap();
        let json: serde_json::Value = serde_json::from_str(&snapshot.snapshot_json).unwrap();
        json["delivered"][0].clone()
    };

    // Without availability: ten working days stalled, Monday-due task late.
    let before = personal(pool.clone()).await;
    let stalled = |ana: &crate::domain::types::PersonalKpiPersonSummary| {
        ana.blockers
            .iter()
            .find(|b| b.kind == "stalled_in_progress")
            .map(|b| b.age_minutes)
    };
    assert_eq!(stalled(&before), Some(10 * 540));
    let done = before
        .tasks
        .iter()
        .find(|t| t.task_id == "done-in")
        .unwrap();
    assert_eq!(done.is_on_time, Some(false));
    assert_eq!(done.effective_commitment_at, None);
    assert_eq!(done.dev_time_minutes, Some(180));
    assert_eq!(done.deploy_time_minutes, Some(720));
    let weekly = weekly_done_on_time(pool.clone(), "Before").await;
    assert_eq!(weekly["onTime"], serde_json::json!(false));
    assert!(weekly.get("effectiveCommitmentAt").is_none());

    availability::time_off_save(&pool, leave("w", "ana", "2026-03-09", "2026-03-09"))
        .await
        .unwrap();
    availability::holiday_save(
        &pool,
        HolidaySaveInput {
            workspace_id: "w".to_owned(),
            date: "2026-03-11".to_owned(),
            name: "Holiday".to_owned(),
        },
    )
    .await
    .unwrap();

    let after = personal(pool.clone()).await;
    // Monday (leave) and Wednesday (holiday) no longer age the blocker.
    assert_eq!(stalled(&after), Some(8 * 540));
    let done = after.tasks.iter().find(|t| t.task_id == "done-in").unwrap();
    // Due Monday 18:00 while on leave: moves to Tuesday 18:00, and the
    // Tuesday 15:00 finish is on time, three hours early.
    assert_eq!(done.is_on_time, Some(true));
    assert_eq!(done.slip_minutes, Some(-180));
    assert_eq!(
        done.commitment_at.as_deref(),
        Some("2026-03-09T18:00:00+00:00")
    );
    assert_eq!(
        done.effective_commitment_at.as_deref(),
        Some("2026-03-10T18:00:00+00:00")
    );
    // Development ran Sunday–Monday, both off days; deploy wait is Tuesday only.
    assert_eq!(done.dev_time_minutes, Some(0));
    assert_eq!(done.deploy_time_minutes, Some(360));
    // The weekly report uses the same rule.
    let weekly = weekly_done_on_time(pool.clone(), "After").await;
    assert_eq!(weekly["onTime"], serde_json::json!(true));
    assert_eq!(weekly["effectiveCommitmentAt"], "2026-03-10T18:00:00+00:00");
}

fn hours(ws: &str, person: &str, date: &str, start: &str, end: &str) -> HourLeaveSaveInput {
    HourLeaveSaveInput {
        workspace_id: ws.to_owned(),
        id: None,
        person_id: person.to_owned(),
        kind: "vacation".to_owned(),
        date: date.to_owned(),
        start_time: start.to_owned(),
        end_time: end.to_owned(),
        note: None,
    }
}

fn place(ws: &str, person: &str, location: &str, start: &str, end: &str) -> WorkLocationSaveInput {
    WorkLocationSaveInput {
        workspace_id: ws.to_owned(),
        id: None,
        person_id: person.to_owned(),
        location: location.to_owned(),
        start_date: start.to_owned(),
        end_date: end.to_owned(),
        note: None,
    }
}

#[tokio::test]
async fn hourly_leave_and_work_location_are_logged_without_taking_days_away() {
    let (pool, ws, person) = setup("Asia/Tehran").await;
    // Saturday 2026-12-19 to Friday 2026-12-25; works Saturday to Wednesday.
    let week = || async {
        availability::availability_overview(
            &pool,
            AvailabilityOverviewInput {
                workspace_id: ws.clone(),
                since: "2026-12-18T21:00:00Z".to_owned(),
                until: "2026-12-25T19:00:00Z".to_owned(),
            },
        )
        .await
        .unwrap()
        .people
        .remove(0)
    };
    let sara = week().await;
    assert_eq!((sara.on_site, sara.remote), (0, 0), "nothing is guessed");
    assert_eq!(sara.remote_days, None);

    // Hourly leave: 1:30 and 2:00, and one on a weekend that does not count.
    let first =
        hour_leave::hour_leave_save(&pool, hours(&ws, &person, "2026-12-19", "9:00", "10:30"))
            .await
            .unwrap();
    assert_eq!(first.start_time, "09:00");
    for (date, start, end) in [
        ("2026-12-20", "14:00", "16:00"),
        ("2026-12-25", "10:00", "12:00"),
        // Right after the first one: no overlap.
        ("2026-12-19", "10:30", "10:45"),
    ] {
        hour_leave::hour_leave_save(&pool, hours(&ws, &person, date, start, end))
            .await
            .unwrap();
    }
    for (start, end) in [("10:00", "11:00"), ("12:00", "12:00"), ("13:00", "25:00")] {
        assert!(
            hour_leave::hour_leave_save(&pool, hours(&ws, &person, "2026-12-19", start, end))
                .await
                .is_err(),
            "{start}-{end}"
        );
    }
    // An entry does not overlap itself.
    let mut edit = hours(&ws, &person, "2026-12-19", "09:15", "10:30");
    edit.id = Some(first.id.clone());
    hour_leave::hour_leave_save(&pool, edit).await.unwrap();
    let sara = week().await;
    assert_eq!(sara.hour_leave_minutes, 75 + 15 + 120);
    assert_eq!((sara.days.time_off, sara.days.available), (0, 5));

    // Usually remote on Monday (1) and Wednesday (3), but on site this Monday.
    work_location::location_plan_set(
        &pool,
        LocationPlanInput {
            workspace_id: ws.clone(),
            person_id: person.clone(),
            remote_days: Some(vec![3, 1, 1]),
        },
    )
    .await
    .unwrap();
    let sara = week().await;
    assert_eq!(sara.remote_days, Some(vec![1, 3]));
    assert_eq!((sara.on_site, sara.remote), (3, 2));
    work_location::work_location_save(
        &pool,
        place(&ws, &person, "on_site", "2026-12-21", "2026-12-21"),
    )
    .await
    .unwrap();
    let sara = week().await;
    assert_eq!((sara.on_site, sara.remote), (4, 1));
    // A day off is worked nowhere.
    availability::time_off_save(&pool, leave(&ws, &person, "2026-12-23", "2026-12-23"))
        .await
        .unwrap();
    let sara = week().await;
    assert_eq!((sara.on_site, sara.remote), (4, 0));
    assert!(work_location::work_location_save(
        &pool,
        place(&ws, &person, "moon", "2026-12-21", "2026-12-21"),
    )
    .await
    .is_err());

    let synced: i64 = sqlx::query_scalar(
        "SELECT COUNT(DISTINCT table_name) FROM sync_changelog WHERE table_name IN
         ('person_hour_leave', 'person_location_plans', 'person_work_locations')",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(synced, 3);

    workspace::person_delete(
        &pool,
        WorkspaceResourceInput {
            workspace_id: ws.clone(),
            id: person.clone(),
        },
    )
    .await
    .unwrap();
    let person = || PersonListInput {
        workspace_id: ws.clone(),
        person_id: person.clone(),
    };
    assert!(hour_leave::hour_leave_list(&pool, person())
        .await
        .unwrap()
        .is_empty());
    assert!(work_location::work_location_list(&pool, person())
        .await
        .unwrap()
        .is_empty());
}
