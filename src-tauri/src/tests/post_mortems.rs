use super::support::{temp_pool, TempDirGuard};
use crate::application::meeting_attachments::{
    self, MeetingAttachmentCreateInput, MeetingAttachmentListInput, MeetingAttachmentUpdateInput,
};
use crate::application::meetings::{self, MeetingNoteListInput};
use crate::application::post_mortems::{
    self, DocumentRef, PostMortemSaveInput, PostMortemSections, TimelineEntry,
};
use crate::application::{followups, operations, workspace};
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

fn input(ws: &str, person: &str) -> PostMortemSaveInput {
    PostMortemSaveInput {
        workspace_id: ws.to_owned(),
        id: None,
        title: Some("Checkout outage".to_owned()),
        held_at: Some("2026-12-10T10:00:00Z".to_owned()),
        calendar_event_id: None,
        notes: String::new(),
        sections: PostMortemSections {
            status: String::new(),
            severity: Some("high".to_owned()),
            facilitator_person_id: Some(person.to_owned()),
            participant_ids: vec![person.to_owned(), person.to_owned(), " ".to_owned()],
            affected: "  Payments API ".to_owned(),
            started_at: Some("2026-12-09T08:00:00+03:30".to_owned()),
            resolved_at: Some("2026-12-09T09:30:00Z".to_owned()),
            root_causes: "Retry storm after a config change".to_owned(),
            timeline: vec![
                TimelineEntry {
                    at: Some("2026-12-09T05:00:00Z".to_owned()),
                    text: "Alert fired".to_owned(),
                },
                TimelineEntry {
                    at: None,
                    text: "  ".to_owned(),
                },
            ],
            documents: vec![
                DocumentRef {
                    title: "Runbook".to_owned(),
                    url: Some("https://wiki.example/runbook".to_owned()),
                    document_id: None,
                },
                DocumentRef::default(),
            ],
            ..Default::default()
        },
    }
}

#[tokio::test]
async fn post_mortems_save_sections_on_a_meeting_note() {
    let (pool, ws, person) = setup().await;
    let saved = post_mortems::post_mortem_save(&pool, input(&ws, &person))
        .await
        .unwrap();

    assert_eq!(saved.note.kind, "meeting");
    assert!(saved.note.is_post_mortem);
    assert_eq!(saved.note.title, "Checkout outage");
    let s = &saved.sections;
    assert_eq!(s.status, "draft");
    assert_eq!(s.participant_ids, vec![person.clone()]);
    assert_eq!(s.affected, "Payments API");
    assert_eq!(s.started_at.as_deref(), Some("2026-12-09T04:30:00+00:00"));
    assert_eq!(s.timeline.len(), 1);
    assert_eq!(
        s.timeline[0].at.as_deref(),
        Some("2026-12-09T05:00:00+00:00")
    );
    assert_eq!(s.documents.len(), 1);

    // Updating keeps the same note; the list and the note list see it.
    let mut update = input(&ws, &person);
    update.id = Some(saved.note.id.clone());
    update.sections.status = "final".to_owned();
    update.sections.lessons = "Canary config changes".to_owned();
    let updated = post_mortems::post_mortem_save(&pool, update).await.unwrap();
    assert_eq!(updated.note.id, saved.note.id);
    assert_eq!(updated.sections.status, "final");

    let list = post_mortems::post_mortem_list(
        &pool,
        WorkspaceIdInput {
            workspace_id: ws.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].severity.as_deref(), Some("high"));

    // Action items are the note's follow-ups.
    followups::follow_up_action_create(
        &pool,
        CreateFollowUpActionInput {
            workspace_id: ws.clone(),
            task_instance_id: None,
            title: "Add a retry budget".to_owned(),
            description: String::new(),
            owner_type: "person".to_owned(),
            assignee_person_id: Some(person.clone()),
            due_at: "2026-12-20T17:00:00Z".to_owned(),
            priority: None,
            meeting_note_id: Some(saved.note.id.clone()),
        },
    )
    .await
    .unwrap();
    let list = post_mortems::post_mortem_list(
        &pool,
        WorkspaceIdInput {
            workspace_id: ws.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(list[0].open_action_item_count, 1);

    // Deleting the note removes the post-mortem and records it for sync.
    meetings::meeting_note_delete(
        &pool,
        WorkspaceResourceInput {
            workspace_id: ws.clone(),
            id: saved.note.id.clone(),
        },
    )
    .await
    .unwrap();
    let left: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM post_mortems")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(left, 0);
    let changes: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM sync_changelog WHERE table_name = 'post_mortems'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(changes, 3);
}

#[tokio::test]
async fn post_mortems_reject_bad_values_before_writing() {
    let (pool, ws, person) = setup().await;
    let mut bad = input(&ws, &person);
    bad.sections.severity = Some("sev0".to_owned());
    assert!(post_mortems::post_mortem_save(&pool, bad).await.is_err());
    let mut bad = input(&ws, &person);
    bad.sections.status = "done".to_owned();
    assert!(post_mortems::post_mortem_save(&pool, bad).await.is_err());
    let mut bad = input(&ws, &person);
    bad.sections.detected_at = Some("yesterday".to_owned());
    assert!(post_mortems::post_mortem_save(&pool, bad).await.is_err());
    let mut bad = input(&ws, &person);
    bad.title = Some("  ".to_owned());
    assert!(post_mortems::post_mortem_save(&pool, bad).await.is_err());
    let mut bad = input(&ws, &person);
    bad.id = Some("missing".to_owned());
    assert!(post_mortems::post_mortem_save(&pool, bad).await.is_err());

    // Nothing was written: no stray meeting notes.
    let notes = meetings::meeting_note_list(
        &pool,
        MeetingNoteListInput {
            workspace_id: ws.clone(),
            person_id: None,
            kind: None,
            calendar_event_id: None,
            limit: None,
        },
    )
    .await
    .unwrap();
    assert!(notes.is_empty());
}

fn image_input(ws: &str, note: &str, bytes: &[u8]) -> MeetingAttachmentCreateInput {
    MeetingAttachmentCreateInput {
        workspace_id: ws.to_owned(),
        meeting_note_id: note.to_owned(),
        original_name: "/tmp/error-rate.png".to_owned(),
        mime_type: "IMAGE/PNG".to_owned(),
        caption: "  Error rate ".to_owned(),
        content: bytes.to_vec(),
    }
}

#[tokio::test]
async fn post_mortem_screenshots_are_stored_listed_and_removed() {
    let (pool, ws, person) = setup().await;
    let dir = TempDirGuard::new("teambin-meeting-attachments");
    let note = post_mortems::post_mortem_save(&pool, input(&ws, &person))
        .await
        .unwrap()
        .note
        .id;
    let png = include_bytes!("fixtures/screenshot_wide.png");

    let first =
        meeting_attachments::meeting_attachment_create(&pool, &dir.0, image_input(&ws, &note, png))
            .await
            .unwrap();
    assert_eq!(first.original_name, "error-rate.png");
    assert_eq!(first.mime_type, "image/png");
    assert_eq!(first.caption, "Error rate");
    assert!(dir.0.join(&first.relative_path).is_file());
    // The same image twice shares one stored file.
    let second =
        meeting_attachments::meeting_attachment_create(&pool, &dir.0, image_input(&ws, &note, png))
            .await
            .unwrap();
    assert_eq!(second.relative_path, first.relative_path);
    assert_eq!(second.position, 1);

    let renamed = meeting_attachments::meeting_attachment_update(
        &pool,
        MeetingAttachmentUpdateInput {
            workspace_id: ws.clone(),
            id: first.id.clone(),
            caption: "Errors at 08:10".to_owned(),
        },
    )
    .await
    .unwrap();
    assert_eq!(renamed.caption, "Errors at 08:10");

    let read = meeting_attachments::meeting_attachment_read(
        &pool,
        &dir.0,
        WorkspaceResourceInput {
            workspace_id: ws.clone(),
            id: first.id.clone(),
        },
    )
    .await
    .unwrap();
    assert!(!read.content_base64.is_empty());
    let images = meeting_attachments::note_images(&pool, &dir.0, &ws, &note)
        .await
        .unwrap();
    assert_eq!(images.len(), 2);
    assert_eq!(images[0].0.caption, "Errors at 08:10");

    // The file stays while the second attachment still uses it.
    meeting_attachments::meeting_attachment_delete(
        &pool,
        &dir.0,
        WorkspaceResourceInput {
            workspace_id: ws.clone(),
            id: first.id.clone(),
        },
    )
    .await
    .unwrap();
    assert!(dir.0.join(&first.relative_path).is_file());
    meeting_attachments::meeting_attachment_delete(
        &pool,
        &dir.0,
        WorkspaceResourceInput {
            workspace_id: ws.clone(),
            id: second.id.clone(),
        },
    )
    .await
    .unwrap();
    assert!(!dir.0.join(&first.relative_path).exists());

    // Deleting the post-mortem removes its screenshots.
    meeting_attachments::meeting_attachment_create(&pool, &dir.0, image_input(&ws, &note, png))
        .await
        .unwrap();
    meetings::meeting_note_delete(
        &pool,
        WorkspaceResourceInput {
            workspace_id: ws.clone(),
            id: note.clone(),
        },
    )
    .await
    .unwrap();
    let left = meeting_attachments::meeting_attachment_list(
        &pool,
        MeetingAttachmentListInput {
            workspace_id: ws.clone(),
            meeting_note_id: note,
        },
    )
    .await
    .unwrap();
    assert!(left.is_empty());
}

#[tokio::test]
async fn post_mortem_screenshots_reject_non_images_and_empty_files() {
    let (pool, ws, person) = setup().await;
    let dir = TempDirGuard::new("teambin-meeting-attachments");
    let note = post_mortems::post_mortem_save(&pool, input(&ws, &person))
        .await
        .unwrap()
        .note
        .id;
    let mut pdf = image_input(&ws, &note, b"%PDF");
    pdf.mime_type = "application/pdf".to_owned();
    assert!(
        meeting_attachments::meeting_attachment_create(&pool, &dir.0, pdf)
            .await
            .is_err()
    );
    assert!(meeting_attachments::meeting_attachment_create(
        &pool,
        &dir.0,
        image_input(&ws, &note, b"")
    )
    .await
    .is_err());
    assert!(meeting_attachments::meeting_attachment_create(
        &pool,
        &dir.0,
        image_input(&ws, "missing-note", b"png")
    )
    .await
    .is_err());
}

#[tokio::test]
async fn pdf_prints_library_images_and_marks_videos() {
    use crate::application::documents::{self, categorize::RuleCategorizer, scan};
    let (pool, ws, person) = setup().await;
    let attachments = TempDirGuard::new("teambin-meeting-attachments");
    let source = TempDirGuard::new("tp-pm-docs-source");
    let library = TempDirGuard::new("tp-pm-docs-library");
    documents::library_set(
        &pool,
        documents::LibrarySetInput {
            workspace_id: ws.clone(),
            path: library.0.join("Library").to_string_lossy().into_owned(),
        },
    )
    .await
    .unwrap();
    documents::source_add(
        &pool,
        documents::SourceAddInput {
            workspace_id: ws.clone(),
            path: source.0.to_string_lossy().into_owned(),
            name: None,
            ..Default::default()
        },
    )
    .await
    .unwrap();
    std::fs::write(
        source.0.join("IMG_4980.png"),
        include_bytes!("fixtures/screenshot_wide.png"),
    )
    .unwrap();
    std::fs::write(source.0.join("IMG_4991.mov"), b"not really a movie").unwrap();
    scan::scan(&pool, &ws, None, &RuleCategorizer, &|_| {})
        .await
        .unwrap();
    let found = documents::search(
        &pool,
        documents::DocumentSearchInput {
            workspace_id: ws.clone(),
            query: None,
            kind: None,
            category_id: None,
            needs_review: None,
            limit: None,
            offset: None,
            ..Default::default()
        },
    )
    .await
    .unwrap()
    .items;
    let id_of = |ext: &str| {
        found
            .iter()
            .find(|item| item.extension.as_deref() == Some(ext))
            .map(|item| item.id.clone())
            .unwrap()
    };
    let (image_id, video_id) = (id_of("png"), id_of("mov"));

    let note = post_mortems::post_mortem_save(&pool, input(&ws, &person))
        .await
        .unwrap()
        .note
        .id;
    let payload = serde_json::json!({
        "screenshots": { "title": "Screenshots", "items": [] },
        "documents": {
            "title": "Documentation",
            "videoLabel": "Video, not included in the PDF",
            "rows": [
                { "title": "IMG_4980", "url": "", "note": "From Documents", "documentId": image_id },
                { "title": "IMG_4991", "url": "", "note": "From Documents", "documentId": video_id },
                { "title": "Grafana", "url": "https://grafana.example.com", "note": "", "documentId": null }
            ]
        }
    });
    let (payload, images) = post_mortems::pdf_inputs(&pool, &attachments.0, &ws, &note, payload)
        .await
        .unwrap();
    let rows = &payload["documents"]["rows"];
    assert_eq!(rows[0]["image"], "/img/0");
    assert_eq!(images.len(), 1);
    assert_eq!(images[0], include_bytes!("fixtures/screenshot_wide.png"));
    assert_eq!(rows[1]["note"], "Video, not included in the PDF");
    assert!(rows[1].get("image").is_none());
    assert!(rows[2].get("image").is_none());
}

#[tokio::test]
async fn post_mortem_actions_that_became_tasks_follow_the_task() {
    let (pool, ws, person) = setup().await;
    let note = post_mortems::post_mortem_save(&pool, input(&ws, &person))
        .await
        .unwrap()
        .note;
    let mut ids = Vec::new();
    for title in ["Add a canary stage", "Ask the vendor for the report"] {
        let action = followups::follow_up_action_create(
            &pool,
            CreateFollowUpActionInput {
                workspace_id: ws.clone(),
                task_instance_id: None,
                title: title.to_owned(),
                description: String::new(),
                owner_type: "person".to_owned(),
                assignee_person_id: Some(person.clone()),
                due_at: "2026-12-20T17:00:00Z".to_owned(),
                priority: None,
                meeting_note_id: Some(note.id.clone()),
            },
        )
        .await
        .unwrap();
        ids.push(action.id);
    }
    let resource = |id: &str| WorkspaceResourceInput {
        workspace_id: ws.clone(),
        id: id.to_owned(),
    };
    let make_task = || {
        followups::follow_up_action_set_status(
            &pool,
            SetFollowUpActionStatusInput {
                workspace_id: ws.clone(),
                id: ids[0].clone(),
                status: "completed".to_owned(),
                resolution_notes: None,
                create_task: Some(CreateTaskOnResolveInput {
                    title: "Add a canary stage".to_owned(),
                    description: None,
                    importance: None,
                    due_at: Some("2026-12-20T17:00:00Z".to_owned()),
                    assignee_person_id: Some(person.clone()),
                }),
            },
        )
    };
    // Open items as the post-mortem list and the note list count them.
    let open = || async {
        let list = post_mortems::post_mortem_list(
            &pool,
            WorkspaceIdInput {
                workspace_id: ws.clone(),
            },
        )
        .await
        .unwrap();
        let note = meetings::meeting_note_get(&pool, resource(&note.id))
            .await
            .unwrap();
        assert_eq!(list[0].open_action_item_count, note.open_action_item_count);
        assert_eq!(list[0].action_item_count, 2);
        note.open_action_item_count
    };
    assert_eq!(open().await, 2);

    let task_id = make_task()
        .await
        .unwrap()
        .resulting_task_instance_id
        .unwrap();
    assert_eq!(open().await, 2, "the task still has to be done");
    let items = meetings::meeting_note_action_items(&pool, resource(&note.id))
        .await
        .unwrap();
    let item = items.iter().find(|item| item.action.id == ids[0]).unwrap();
    assert_eq!(
        item.resulting_task_execution_status.as_deref(),
        Some("pending")
    );
    assert_eq!(item.action.status, "completed", "not tracked twice");

    // Deleting the unfinished task makes the action a follow-up again.
    let files = TempDirGuard::new("post-mortem-task");
    operations::task_delete(&pool, &files.0, resource(&task_id))
        .await
        .unwrap();
    let items = meetings::meeting_note_action_items(&pool, resource(&note.id))
        .await
        .unwrap();
    let item = items.iter().find(|item| item.action.id == ids[0]).unwrap();
    assert_eq!(item.action.status, "open");
    assert_eq!(item.action.resulting_task_instance_id, None);

    // A finished task finishes the action, also after the task is deleted.
    let task_id = make_task()
        .await
        .unwrap()
        .resulting_task_instance_id
        .unwrap();
    sqlx::query("UPDATE task_instances SET execution_status = 'completed' WHERE id = ?")
        .bind(&task_id)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(open().await, 1);
    operations::task_delete(&pool, &files.0, resource(&task_id))
        .await
        .unwrap();
    assert_eq!(open().await, 1);
}
