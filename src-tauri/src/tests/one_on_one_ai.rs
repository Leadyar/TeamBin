use std::sync::atomic::AtomicBool;
use std::sync::Mutex;

use super::support::temp_pool;
use crate::application::ai::AgentRunner;
use crate::application::documents::agent::{self, AgentSettingsInput};
use crate::application::meetings::{self, MeetingNoteSaveInput};
use crate::application::one_on_one_ai::{self, AnalysisNoteInput, AnalysisRunInput};
use crate::infrastructure::claude_cli::{CliError, CliOutput};

/// Answers with one issue for T1, one for an unknown ref, and records what it
/// was sent.
struct FakeRunner {
    prompts: Mutex<Vec<(String, String)>>,
    /// The note to look up while Claude "runs", and the progress seen then.
    watch: Mutex<Option<String>>,
    seen: Mutex<Option<one_on_one_ai::AnalysisProgress>>,
}

impl AgentRunner for FakeRunner {
    fn classify<'a>(
        &'a self,
        system_prompt: &'a str,
        json_schema: &'a str,
        prompt: &'a str,
        _cancel: &'a AtomicBool,
    ) -> futures::future::BoxFuture<'a, Result<CliOutput, CliError>> {
        Box::pin(async move {
            self.prompts
                .lock()
                .unwrap()
                .push((system_prompt.to_owned(), prompt.to_owned()));
            if let Some(note_id) = self.watch.lock().unwrap().clone() {
                *self.seen.lock().unwrap() = one_on_one_ai::progress(&note_id);
            }
            let schema: serde_json::Value = serde_json::from_str(json_schema).unwrap();
            let refs =
                &schema["properties"]["dataIssues"]["items"]["properties"]["taskRef"]["enum"];
            assert_eq!(refs, &serde_json::json!(["T1", "T2"]));
            assert_eq!(
                schema["properties"]["talkingPoints"]["maxItems"], 5,
                "lists are kept short"
            );
            Ok(CliOutput {
                structured: serde_json::json!({
                    "summary": "Delivered the release work.",
                    "strengths": ["Clear review notes"],
                    "concerns": [],
                    "dataIssues": [
                        { "taskRef": "T1", "issue": "Completed before it started", "effectOnScore": "No work time", "confidence": "high" },
                        { "taskRef": "T9", "issue": "Invented", "effectOnScore": "", "confidence": "low" }
                    ],
                    "talkingPoints": ["Release retro"],
                    "questions": ["What slowed the rollout?"],
                    "followUps": [{ "title": "Fix the task dates", "detail": "T1" }]
                }),
                cost_usd: 0.12,
            })
        })
    }
}

async fn setup() -> sqlx::SqlitePool {
    let pool = temp_pool().await;
    for sql in [
        "INSERT INTO workspaces (id, name, timezone, created_at) VALUES ('w', 'Platform', 'UTC', '2026-01-01T00:00:00+00:00')",
        "INSERT INTO people (id, workspace_id, display_name, email, created_at) VALUES ('ana', 'w', 'Ana Secret', 'ana@example.com', '2026-01-01T00:00:00+00:00')",
        "INSERT INTO people (id, workspace_id, display_name, created_at) VALUES ('rev', 'w', 'Reza Reviewer', '2026-01-01T00:00:00+00:00')",
        "INSERT INTO task_templates (id, workspace_id, name, recurrence_type, created_at) VALUES ('tpl', 'w', 'Ship feature', 'one_time', '2026-01-01T00:00:00+00:00')",
        // Completed before it started: a wrong stored date.
        "INSERT INTO task_instances (id, workspace_id, template_id, assignee_id, assignee_ids, original_due_at, due_at, start_at, completed_at, execution_status, created_at, updated_at)
         VALUES ('bad', 'w', 'tpl', 'ana', '[\"ana\"]', '2026-03-12T18:00:00+00:00', '2026-03-12T18:00:00+00:00', '2026-03-10T09:00:00+00:00', '2026-03-09T09:00:00+00:00', 'completed', '2026-03-05T09:00:00+00:00', '2026-03-10T09:00:00+00:00')",
        "INSERT INTO task_instances (id, workspace_id, template_id, assignee_id, assignee_ids, original_due_at, due_at, start_at, execution_status, created_at, updated_at)
         VALUES ('open', 'w', 'tpl', 'ana', '[\"ana\"]', '2026-03-14T18:00:00+00:00', '2026-03-14T18:00:00+00:00', '2026-03-11T09:00:00+00:00', 'in_progress', '2026-03-06T09:00:00+00:00', '2026-03-11T09:00:00+00:00')",
        "INSERT INTO reviews (id, workspace_id, task_instance_id, reviewer_person_id, outcome, notes, quality_score, created_at)
         VALUES ('r1', 'w', 'bad', 'rev', 'approved', 'Solid work', 4, '2026-03-11T09:00:00+00:00')",
        "INSERT INTO observations (id, workspace_id, subject_person_id, title, detail, entry_kind, created_at)
         VALUES ('o1', 'w', 'ana', 'Helped QA', 'Paired on the release checklist', 'recognition', '2026-03-08T09:00:00+00:00')",
    ] {
        sqlx::query(sql).execute(&pool).await.unwrap();
    }
    pool
}

async fn note(pool: &sqlx::SqlitePool, kind: &str, person: Option<&str>) -> String {
    meetings::meeting_note_save(
        pool,
        MeetingNoteSaveInput {
            workspace_id: "w".into(),
            id: None,
            kind: kind.into(),
            person_id: person.map(str::to_owned),
            calendar_event_id: None,
            title: Some("1:1".into()),
            held_at: Some("2026-03-15T09:00:00Z".into()),
            agenda: String::new(),
            notes: String::new(),
        },
    )
    .await
    .unwrap()
    .id
}

async fn consent(pool: &sqlx::SqlitePool, people: Option<bool>) {
    agent::settings_save(
        pool,
        AgentSettingsInput {
            workspace_id: "w".into(),
            cli_path: None,
            model: "sonnet".into(),
            effort: "low".into(),
            max_budget_usd: 0.5,
            batch_size: 10,
            consent: false,
            people_consent: people,
        },
    )
    .await
    .unwrap();
}

fn run_input(note_id: &str) -> AnalysisRunInput {
    AnalysisRunInput {
        workspace_id: "w".into(),
        meeting_note_id: note_id.into(),
        period_start: "2026-03-01T00:00:00Z".into(),
        period_end: "2026-03-16T00:00:00Z".into(),
        locale: Some("fa".into()),
    }
}

fn fake() -> FakeRunner {
    FakeRunner {
        prompts: Mutex::new(Vec::new()),
        watch: Mutex::new(None),
        seen: Mutex::new(None),
    }
}

#[tokio::test]
async fn analysis_needs_people_consent_and_a_one_on_one() {
    let pool = setup().await;
    let note_id = note(&pool, "one_on_one", Some("ana")).await;
    let runner = fake();
    // No consent yet.
    assert!(
        one_on_one_ai::run(&pool, &run_input(&note_id), &runner, "sonnet")
            .await
            .is_err()
    );
    // Saving the document settings without the field keeps people consent off.
    consent(&pool, None).await;
    assert!(
        one_on_one_ai::run(&pool, &run_input(&note_id), &runner, "sonnet")
            .await
            .is_err()
    );
    assert!(
        runner.prompts.lock().unwrap().is_empty(),
        "nothing is sent without consent"
    );

    consent(&pool, Some(true)).await;
    let meeting = note(&pool, "meeting", None).await;
    assert!(
        one_on_one_ai::run(&pool, &run_input(&meeting), &runner, "sonnet")
            .await
            .is_err()
    );

    // A later save from the Documents screen (None) does not withdraw it.
    consent(&pool, None).await;
    assert!(agent::settings_get(&pool, "w")
        .await
        .unwrap()
        .people_consented_at
        .is_some());
    consent(&pool, Some(false)).await;
    assert!(agent::settings_get(&pool, "w")
        .await
        .unwrap()
        .people_consented_at
        .is_none());
}

#[tokio::test]
async fn analysis_sends_pseudonyms_flags_dates_and_is_stored_with_the_note() {
    let pool = setup().await;
    consent(&pool, Some(true)).await;
    let note_id = note(&pool, "one_on_one", Some("ana")).await;
    let runner = fake();
    *runner.watch.lock().unwrap() = Some(note_id.clone());

    let analysis = one_on_one_ai::run(&pool, &run_input(&note_id), &runner, "sonnet")
        .await
        .unwrap();

    // While Claude runs, the editor sees the step and what was read.
    let seen = runner
        .seen
        .lock()
        .unwrap()
        .clone()
        .expect("progress while asking");
    assert_eq!(seen.step, "asking");
    let coverage = seen.coverage.expect("coverage while asking");
    assert_eq!((coverage.tasks, coverage.tasks_sent), (2, 2));
    assert!(coverage.date_findings >= 1);
    assert_eq!(analysis.result.coverage.as_ref(), Some(&coverage));
    assert!(
        one_on_one_ai::progress(&note_id).is_none(),
        "cleared when the run ends"
    );

    let (system, prompt) = runner.prompts.lock().unwrap()[0].clone();
    assert!(system.contains("Persian"));
    assert!(!prompt.contains("Ana Secret") && !prompt.contains("ana@example.com"));
    assert!(!prompt.contains("Reza Reviewer"));
    let sent: serde_json::Value = serde_json::from_str(&prompt).unwrap();
    assert_eq!(sent["member"], "P1");
    assert_eq!(sent["tasks"].as_array().unwrap().len(), 2);
    let reviewer = sent["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|t| t["reviews"].as_array().unwrap().clone())
        .map(|r| r["reviewer"].as_str().unwrap().to_owned())
        .next()
        .unwrap();
    assert_eq!(reviewer, "P2");
    assert_eq!(sent["leadNotes"][0]["kind"], "recognition");

    let bad_ref = analysis
        .task_refs
        .iter()
        .find(|(_, id)| id.as_str() == "bad")
        .map(|(r, _)| r.clone())
        .unwrap();
    assert!(analysis
        .result
        .date_checks
        .iter()
        .any(|f| f.task_ref == bad_ref && f.kind == "completed_before_start"));
    assert_eq!(
        analysis.result.data_issues.len(),
        1,
        "unknown refs are dropped"
    );
    assert_eq!(analysis.result.tasks_sent, 2);
    assert!((analysis.cost_usd - 0.12).abs() < 1e-9);

    let stored = one_on_one_ai::list(
        &pool,
        AnalysisNoteInput {
            workspace_id: "w".into(),
            meeting_note_id: note_id.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(stored.len(), 1);
    assert_eq!(stored[0].result, analysis.result);
    assert_eq!(stored[0].task_refs, analysis.task_refs);

    // The shape the frontend reads (src/lib/tauri/meetings.ts).
    let wire = serde_json::to_value(&stored[0]).unwrap();
    for key in [
        "id",
        "meetingNoteId",
        "personId",
        "periodStart",
        "periodEnd",
        "model",
        "costUsd",
        "result",
        "taskRefs",
        "createdAt",
    ] {
        assert!(wire.get(key).is_some(), "missing {key}");
    }
    for key in [
        "summary",
        "strengths",
        "concerns",
        "dataIssues",
        "talkingPoints",
        "questions",
        "followUps",
        "dateChecks",
        "taskCount",
        "tasksSent",
    ] {
        assert!(wire["result"].get(key).is_some(), "missing result.{key}");
    }
    let issue = &wire["result"]["dataIssues"][0];
    for key in ["taskRef", "issue", "effectOnScore", "confidence"] {
        assert!(issue.get(key).is_some(), "missing dataIssues.{key}");
    }
    assert_eq!(
        wire["result"]["dateChecks"][0]["kind"],
        "completed_before_start"
    );
    assert!(wire["result"]["dateChecks"][0].get("taskRef").is_some());

    // Synced like the note, and removed with it.
    let triggers: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'one_on_one_analyses'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(triggers, 3);
    one_on_one_ai::delete(&pool, "w", &stored[0].id)
        .await
        .unwrap();
    assert!(one_on_one_ai::delete(&pool, "w", &stored[0].id)
        .await
        .is_err());
}
