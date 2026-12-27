use super::support::temp_pool;
use crate::application::meetings::{
    self, MeetingNoteListInput, MeetingNoteSaveInput, OneOnOneCadenceInput,
};
use crate::application::{followups, workspace};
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

fn one_on_one(workspace_id: &str, person_id: &str, held_at: &str) -> MeetingNoteSaveInput {
    MeetingNoteSaveInput {
        workspace_id: workspace_id.to_owned(),
        id: None,
        kind: "one_on_one".to_owned(),
        person_id: Some(person_id.to_owned()),
        calendar_event_id: None,
        title: None,
        held_at: Some(held_at.to_owned()),
        agenda: "- Release plan".to_owned(),
        notes: String::new(),
    }
}

#[tokio::test]
async fn one_on_ones_track_cadence_and_carry_open_action_items() {
    let (pool, ws, person) = setup().await;

    let mut no_person = one_on_one(&ws, &person, "2026-12-01T09:00:00Z");
    no_person.person_id = None;
    assert!(meetings::meeting_note_save(&pool, no_person).await.is_err());

    let first =
        meetings::meeting_note_save(&pool, one_on_one(&ws, &person, "2026-12-01T09:00:00Z"))
            .await
            .unwrap();
    assert_eq!(first.title, "1:1 · Sara");
    assert_eq!(first.kind, "one_on_one");

    let action = followups::follow_up_action_create(
        &pool,
        CreateFollowUpActionInput {
            workspace_id: ws.clone(),
            task_instance_id: None,
            title: "Share the on-call rota".to_owned(),
            description: String::new(),
            owner_type: "person".to_owned(),
            assignee_person_id: Some(person.clone()),
            due_at: "2026-12-05T17:00:00Z".to_owned(),
            priority: None,
            meeting_note_id: Some(first.id.clone()),
        },
    )
    .await
    .unwrap();
    assert_eq!(action.meeting_note_id.as_deref(), Some(first.id.as_str()));

    let items = meetings::meeting_note_action_items(
        &pool,
        WorkspaceResourceInput {
            workspace_id: ws.clone(),
            id: first.id.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(items.len(), 1);
    let carried = meetings::one_on_one_open_items(
        &pool,
        WorkspaceResourceInput {
            workspace_id: ws.clone(),
            id: person.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(carried.len(), 1, "open items carry into the next 1:1");

    meetings::one_on_one_cadence_set(
        &pool,
        OneOnOneCadenceInput {
            workspace_id: ws.clone(),
            person_id: person.clone(),
            cadence_days: Some(14),
        },
    )
    .await
    .unwrap();
    let overview = meetings::one_on_one_overview(
        &pool,
        WorkspaceIdInput {
            workspace_id: ws.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(overview.len(), 1);
    assert_eq!(overview[0].cadence_days, Some(14));
    assert_eq!(overview[0].one_on_one_count, 1);
    assert_eq!(overview[0].open_action_items, 1);
    assert!(overview[0]
        .next_due_at
        .as_deref()
        .is_some_and(|due| due.starts_with("2026-12-15")));
    assert!(overview[0].overdue, "the 15th has passed");

    let cadence_rows: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM sync_changelog WHERE table_name IN ('meeting_notes', 'one_on_one_cadences')",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(cadence_rows >= 2, "notes and cadences replicate");

    meetings::one_on_one_cadence_set(
        &pool,
        OneOnOneCadenceInput {
            workspace_id: ws.clone(),
            person_id: person.clone(),
            cadence_days: None,
        },
    )
    .await
    .unwrap();

    // Deleting the note keeps its action item in Follow-ups.
    meetings::meeting_note_delete(
        &pool,
        WorkspaceResourceInput {
            workspace_id: ws.clone(),
            id: first.id.clone(),
        },
    )
    .await
    .unwrap();
    let kept: Option<String> =
        sqlx::query_scalar("SELECT meeting_note_id FROM follow_up_actions WHERE id = ?")
            .bind(&action.id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(kept, None);
}

#[tokio::test]
async fn meeting_notes_default_to_their_calendar_event_and_survive_person_deletion() {
    let (pool, ws, person) = setup().await;
    sqlx::query(
        "INSERT INTO calendar_connections (id, workspace_id, name, provider, calendar_url, created_at)
         VALUES ('c1', ?, 'Work', 'ics', 'https://example.test/cal.ics', '2026-12-01T00:00:00Z')",
    )
    .bind(&ws)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO calendar_events (id, workspace_id, connection_id, external_uid, title, starts_at, ends_at, created_at)
         VALUES ('e1', ?, 'c1', 'uid-1', 'Sprint planning', '2026-12-22T10:00:00Z', '2026-12-22T11:00:00Z', '2026-12-01T00:00:00Z')",
    )
    .bind(&ws)
    .execute(&pool)
    .await
    .unwrap();

    let note = meetings::meeting_note_save(
        &pool,
        MeetingNoteSaveInput {
            workspace_id: ws.clone(),
            id: None,
            kind: "meeting".to_owned(),
            person_id: None,
            calendar_event_id: Some("e1".to_owned()),
            title: None,
            held_at: None,
            agenda: String::new(),
            notes: "Scope agreed".to_owned(),
        },
    )
    .await
    .unwrap();
    assert_eq!(note.title, "Sprint planning");
    assert!(note.held_at.starts_with("2026-12-22T10:00:00"));

    let by_event = meetings::meeting_note_list(
        &pool,
        MeetingNoteListInput {
            workspace_id: ws.clone(),
            person_id: None,
            kind: None,
            calendar_event_id: Some("e1".to_owned()),
            limit: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(by_event.len(), 1);

    let edited = meetings::meeting_note_save(
        &pool,
        MeetingNoteSaveInput {
            workspace_id: ws.clone(),
            id: Some(note.id.clone()),
            kind: "meeting".to_owned(),
            person_id: None,
            calendar_event_id: Some("e1".to_owned()),
            title: Some("Sprint 42 planning".to_owned()),
            held_at: Some(note.held_at.clone()),
            agenda: String::new(),
            notes: "Scope agreed; QA joins on day 2".to_owned(),
        },
    )
    .await
    .unwrap();
    assert_eq!(edited.id, note.id);
    assert_eq!(edited.title, "Sprint 42 planning");

    let one = meetings::meeting_note_save(&pool, one_on_one(&ws, &person, "2026-12-10T09:00:00Z"))
        .await
        .unwrap();
    workspace::person_delete(
        &pool,
        WorkspaceResourceInput {
            workspace_id: ws.clone(),
            id: person.clone(),
        },
    )
    .await
    .unwrap();
    let kept = meetings::meeting_note_get(
        &pool,
        WorkspaceResourceInput {
            workspace_id: ws.clone(),
            id: one.id,
        },
    )
    .await
    .unwrap();
    assert_eq!(kept.person_id, None, "history outlives the person record");
}

#[tokio::test]
async fn a_transcript_grows_on_its_own_and_saving_the_note_keeps_it() {
    use crate::application::transcription;
    let (pool, ws, person) = setup().await;
    let note = meetings::meeting_note_save(&pool, one_on_one(&ws, &person, "2026-12-01T09:00:00Z"))
        .await
        .unwrap();
    for line in ["[00:00:01] Hello.\n", "[00:00:04] سلام.\n"] {
        transcription::append(&pool, &ws, &note.id, line)
            .await
            .unwrap();
    }
    let mut edited = one_on_one(&ws, &person, "2026-12-01T09:00:00Z");
    edited.id = Some(note.id.clone());
    edited.notes = "Typed while recording".to_owned();
    meetings::meeting_note_save(&pool, edited).await.unwrap();
    assert_eq!(
        transcription::transcript(&pool, &ws, &note.id)
            .await
            .unwrap(),
        "[00:00:01] Hello.\n[00:00:04] سلام.\n"
    );

    let listed = meetings::meeting_note_get(
        &pool,
        WorkspaceResourceInput {
            workspace_id: ws.clone(),
            id: note.id.clone(),
        },
    )
    .await
    .unwrap();
    assert!(!note.has_transcript && listed.has_transcript);

    // Another workspace can neither read nor change it.
    assert!(transcription::transcript(&pool, "other", &note.id)
        .await
        .is_err());
    assert!(transcription::append(&pool, "other", &note.id, "x")
        .await
        .is_err());

    transcription::clear(&pool, &ws, &note.id).await.unwrap();
    assert_eq!(
        transcription::transcript(&pool, &ws, &note.id)
            .await
            .unwrap(),
        ""
    );
}
