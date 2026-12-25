use super::support::temp_pool;
use crate::application::competencies::{
    self, CompetencyReorderInput, CompetencySaveInput, CompetencyScoreSaveInput, BUILTIN,
};
use crate::application::meetings::{self, MeetingNoteSaveInput};
use crate::application::workspace;
use crate::domain::types::*;

async fn setup() -> (sqlx::SqlitePool, String, String) {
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

async fn note(
    pool: &sqlx::SqlitePool,
    ws: &str,
    person: &str,
    held_at: &str,
    kind: &str,
) -> String {
    meetings::meeting_note_save(
        pool,
        MeetingNoteSaveInput {
            workspace_id: ws.to_owned(),
            id: None,
            kind: kind.to_owned(),
            person_id: Some(person.to_owned()),
            calendar_event_id: None,
            title: Some("Talk".to_owned()),
            held_at: Some(held_at.to_owned()),
            agenda: String::new(),
            notes: String::new(),
        },
    )
    .await
    .unwrap()
    .id
}

fn list_input(ws: &str) -> WorkspaceIdInput {
    WorkspaceIdInput {
        workspace_id: ws.to_owned(),
    }
}

fn score(
    ws: &str,
    note: &str,
    competency: &str,
    own: Option<i64>,
    lead: Option<i64>,
) -> CompetencyScoreSaveInput {
    CompetencyScoreSaveInput {
        workspace_id: ws.to_owned(),
        meeting_note_id: note.to_owned(),
        competency_id: competency.to_owned(),
        self_score: own,
        lead_score: lead,
        note: String::new(),
    }
}

#[tokio::test]
async fn builtins_are_seeded_once_with_stable_ids_and_can_be_edited_and_reset() {
    let (pool, ws, _) = setup().await;
    let list = competencies::competency_list(&pool, list_input(&ws))
        .await
        .unwrap();
    assert_eq!(list.len(), BUILTIN.len());
    assert_eq!(list[0].id, format!("{ws}:ownership"));
    assert_eq!(list.iter().filter(|c| c.enabled).count(), 13);
    assert!(list.iter().all(|c| c.name.is_none()));
    // Listing again does not add duplicates.
    let again = competencies::competency_list(&pool, list_input(&ws))
        .await
        .unwrap();
    assert_eq!(again.len(), BUILTIN.len());

    // Rename a built-in, add one, archive one and move the new one first.
    let edited = competencies::competency_save(
        &pool,
        CompetencySaveInput {
            workspace_id: ws.clone(),
            id: Some(list[0].id.clone()),
            name: Some("  Ownership of outcomes ".to_owned()),
            definition: Some(" ".to_owned()),
            band_low: None,
            band_mid: None,
            band_good: None,
            band_top: None,
            enabled: false,
        },
    )
    .await
    .unwrap();
    assert_eq!(edited.name.as_deref(), Some("Ownership of outcomes"));
    assert_eq!(edited.definition, None);
    assert!(!edited.enabled);

    let blank = CompetencySaveInput {
        workspace_id: ws.clone(),
        id: None,
        name: Some("  ".to_owned()),
        definition: None,
        band_low: None,
        band_mid: None,
        band_good: None,
        band_top: None,
        enabled: true,
    };
    assert!(competencies::competency_save(&pool, blank).await.is_err());
    let custom = competencies::competency_save(
        &pool,
        CompetencySaveInput {
            workspace_id: ws.clone(),
            id: None,
            name: Some("Security mindset".to_owned()),
            definition: Some("Thinks about abuse cases.".to_owned()),
            band_low: None,
            band_mid: None,
            band_good: None,
            band_top: None,
            enabled: true,
        },
    )
    .await
    .unwrap();
    assert_eq!(custom.position, BUILTIN.len() as i64);
    assert!(custom.builtin_key.is_none());

    competencies::competency_archive(
        &pool,
        WorkspaceResourceInput {
            workspace_id: ws.clone(),
            id: list[1].id.clone(),
        },
    )
    .await
    .unwrap();
    let mut order = vec![custom.id.clone()];
    order.extend(list.iter().map(|c| c.id.clone()));
    competencies::competency_reorder(
        &pool,
        CompetencyReorderInput {
            workspace_id: ws.clone(),
            ids: order,
        },
    )
    .await
    .unwrap();
    let moved = competencies::competency_list(&pool, list_input(&ws))
        .await
        .unwrap();
    assert_eq!(moved[0].id, custom.id);
    assert!(moved
        .iter()
        .find(|c| c.id == list[1].id)
        .unwrap()
        .archived_at
        .is_some());

    // Reset restores the built-ins and keeps the custom one after them.
    let reset = competencies::competency_reset_defaults(&pool, list_input(&ws))
        .await
        .unwrap();
    assert_eq!(reset[0].id, format!("{ws}:ownership"));
    assert!(reset[0].enabled && reset[0].name.is_none());
    assert!(reset.iter().all(|c| c.archived_at.is_none()));
    assert_eq!(reset.last().unwrap().id, custom.id);

    let synced: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM sync_changelog WHERE table_name = 'competencies'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(synced > 0);
}

#[tokio::test]
async fn scores_are_validated_kept_per_note_and_compared_with_the_previous_one_on_one() {
    let (pool, ws, person) = setup().await;
    let list = competencies::competency_list(&pool, list_input(&ws))
        .await
        .unwrap();
    let (a, b) = (list[0].id.clone(), list[1].id.clone());
    let first = note(&pool, &ws, &person, "2026-11-01T09:00:00Z", "one_on_one").await;
    let second = note(&pool, &ws, &person, "2026-12-01T09:00:00Z", "one_on_one").await;
    let meeting = note(&pool, &ws, &person, "2026-12-02T09:00:00Z", "meeting").await;

    // Range and kind are checked.
    assert!(
        competencies::one_on_one_score_save(&pool, score(&ws, &first, &a, Some(11), None))
            .await
            .is_err()
    );
    assert!(
        competencies::one_on_one_score_save(&pool, score(&ws, &first, &a, Some(0), None))
            .await
            .is_err()
    );
    assert!(
        competencies::one_on_one_score_save(&pool, score(&ws, &meeting, &a, Some(5), None))
            .await
            .is_err()
    );

    competencies::one_on_one_score_save(&pool, score(&ws, &first, &a, Some(8), Some(4)))
        .await
        .unwrap();
    // Saving again updates the same row.
    let saved =
        competencies::one_on_one_score_save(&pool, score(&ws, &first, &a, Some(8), Some(5)))
            .await
            .unwrap()
            .unwrap();
    assert_eq!(saved.lead_score, Some(5));
    competencies::one_on_one_score_save(&pool, score(&ws, &second, &b, None, Some(7)))
        .await
        .unwrap();

    let got = competencies::one_on_one_scores_get(
        &pool,
        WorkspaceResourceInput {
            workspace_id: ws.clone(),
            id: second.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(got.scores.len(), 1);
    assert_eq!(got.previous_note_id.as_deref(), Some(first.as_str()));
    assert_eq!(got.previous.len(), 1);
    assert_eq!(got.previous[0].lead_score, Some(5));

    // The first 1:1 has nothing before it.
    let earliest = competencies::one_on_one_scores_get(
        &pool,
        WorkspaceResourceInput {
            workspace_id: ws.clone(),
            id: first.clone(),
        },
    )
    .await
    .unwrap();
    assert!(earliest.previous_note_id.is_none());

    // Clearing both scores removes the row.
    assert!(
        competencies::one_on_one_score_save(&pool, score(&ws, &second, &b, None, None))
            .await
            .unwrap()
            .is_none()
    );
    let count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM one_on_one_scores WHERE meeting_note_id = ?")
            .bind(&second)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(count, 0);

    // Deleting the note deletes its scores.
    meetings::meeting_note_delete(
        &pool,
        WorkspaceResourceInput {
            workspace_id: ws.clone(),
            id: first.clone(),
        },
    )
    .await
    .unwrap();
    let left: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM one_on_one_scores")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(left, 0);
    let synced: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM sync_changelog WHERE table_name = 'one_on_one_scores'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(synced >= 3);
}
