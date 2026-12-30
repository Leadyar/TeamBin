use super::support::{temp_pool, TempDirGuard};
use crate::application::documents::categorize::RuleCategorizer;
use crate::application::documents::library_sync::{self, LibrarySyncInput, LibrarySyncSummary};
use crate::application::documents::{
    self, export, scan, DocumentSearchInput, ItemCreateInput, ItemUpdateInput, LibrarySetInput,
    SourceAddInput,
};
use crate::error::AppError;
use sqlx::SqlitePool;
use std::path::Path;

const WS: &str = "w";

async fn workspace(pool: &SqlitePool) {
    sqlx::query(
        "INSERT INTO workspaces (id, name, timezone, created_at) VALUES (?, 'Core', 'UTC', '2026-01-01T00:00:00Z')",
    )
    .bind(WS)
    .execute(pool)
    .await
    .unwrap();
}

fn write(root: &Path, relative: &str, contents: &str) {
    let path = root.join(relative);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, contents).unwrap();
}

fn no_progress(_: scan::ScanProgress) {}

async fn run_scan(pool: &SqlitePool) -> documents::ScanSummary {
    scan::scan(pool, WS, None, &RuleCategorizer, &no_progress)
        .await
        .unwrap()
}

fn search_input(query: Option<&str>) -> DocumentSearchInput {
    DocumentSearchInput {
        workspace_id: WS.into(),
        query: query.map(str::to_owned),
        kind: None,
        category_id: None,
        needs_review: None,
        limit: None,
        offset: None,
        ..Default::default()
    }
}

/// The agent's "run in progress" state is process-wide and keyed by workspace
/// id, and every test here uses the same workspace id. A run in one test would
/// freeze manual categorization in another running in parallel, so tests built
/// on `setup` hold this lock for their whole body and run one at a time.
static AGENT_STATE_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

type AgentStateGuard = tokio::sync::MutexGuard<'static, ()>;

async fn setup() -> (SqlitePool, TempDirGuard, TempDirGuard, AgentStateGuard) {
    let agent_state = AGENT_STATE_LOCK.lock().await;
    let pool = temp_pool().await;
    workspace(&pool).await;
    let source = TempDirGuard::new("tp-docs-source");
    let library = TempDirGuard::new("tp-docs-library");
    let library_path = library.0.join("Library");
    documents::library_set(
        &pool,
        LibrarySetInput {
            workspace_id: WS.into(),
            path: library_path.to_string_lossy().into_owned(),
        },
    )
    .await
    .unwrap();
    documents::source_add(
        &pool,
        SourceAddInput {
            workspace_id: WS.into(),
            path: source.0.to_string_lossy().into_owned(),
            name: Some("Team docs".into()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    (pool, source, library, agent_state)
}

#[tokio::test]
async fn scan_copies_files_into_category_folders_and_indexes_text() {
    let (pool, source, library, _agent_state) = setup().await;
    let lib = library.0.join("Library");
    write(
        &source.0,
        "Meetings/2026/retro-notes.md",
        "Retro: the deploy pipeline is slow",
    );
    write(&source.0, "Data/velocity.csv", "sprint,points\n42,31\n");
    write(&source.0, "Design/logo.webp", "binary");
    write(
        &source.0,
        "Z-Copies/velocity copy.csv",
        "sprint,points\n42,31\n",
    );
    write(&source.0, "misc/random.bin", "zzz");
    write(&source.0, ".hidden/secret.md", "skip me");

    let summary = run_scan(&pool).await;
    assert_eq!(summary.scanned, 5);
    assert_eq!(summary.added, 4);
    assert_eq!(summary.duplicates, 1);
    assert_eq!(summary.failed, 0);

    // Library layout: category folder, then the folder the file came from.
    assert!(lib
        .join("04-Meetings-and-Notes/Meetings/2026/retro-notes.md")
        .is_file());
    assert!(lib.join("05-Reports-and-Data/Data/velocity.csv").is_file());
    assert!(lib.join("07-Design-and-Media/Design/logo.webp").is_file());
    assert!(lib.join("99-Unsorted/misc/random.bin").is_file());
    // Sources are never modified.
    assert!(source.0.join("Data/velocity.csv").is_file());

    let hits = documents::search(&pool, search_input(Some("pipeline")))
        .await
        .unwrap();
    assert_eq!(hits.total, 1);
    assert_eq!(hits.items[0].title, "retro-notes");
    assert!(hits.items[0]
        .snippet
        .as_deref()
        .unwrap()
        .contains("pipeline"));
    // Prefix and folder-name search.
    assert_eq!(
        documents::search(&pool, search_input(Some("veloc")))
            .await
            .unwrap()
            .total,
        1
    );
    assert_eq!(
        documents::search(&pool, search_input(Some("Z-Copies")))
            .await
            .unwrap()
            .total,
        1
    );

    let review = documents::search(
        &pool,
        DocumentSearchInput {
            needs_review: Some(true),
            ..search_input(None)
        },
    )
    .await
    .unwrap();
    assert!(review.items.iter().any(|i| i.title == "random"));

    // Nothing changed: no file is read again.
    let again = run_scan(&pool).await;
    assert_eq!((again.added, again.updated, again.unchanged), (0, 0, 5));

    // An edited file refreshes its library copy and index in place.
    std::thread::sleep(std::time::Duration::from_millis(20));
    write(
        &source.0,
        "Meetings/2026/retro-notes.md",
        "Retro: flaky integration tests and more words",
    );
    let edited = run_scan(&pool).await;
    assert_eq!(edited.updated, 1);
    assert_eq!(
        std::fs::read_to_string(lib.join("04-Meetings-and-Notes/Meetings/2026/retro-notes.md"))
            .unwrap(),
        "Retro: flaky integration tests and more words"
    );
    assert_eq!(
        documents::search(&pool, search_input(Some("pipeline")))
            .await
            .unwrap()
            .total,
        0
    );
    assert_eq!(
        documents::search(&pool, search_input(Some("flaky")))
            .await
            .unwrap()
            .total,
        1
    );

    // A file removed from the source stays archived in the library.
    std::fs::remove_file(source.0.join("Design/logo.webp")).unwrap();
    let removed = run_scan(&pool).await;
    assert_eq!(removed.removed, 1);
    assert!(lib.join("07-Design-and-Media/Design/logo.webp").is_file());
    assert_eq!(
        documents::search(&pool, search_input(Some("logo")))
            .await
            .unwrap()
            .total,
        1
    );
}

#[tokio::test]
async fn deleting_a_file_item_removes_the_copy_and_later_scans_skip_it() {
    let (pool, source, library, _agent_state) = setup().await;
    write(&source.0, "Specs/api-spec.md", "API requirements");
    run_scan(&pool).await;
    let item = documents::search(&pool, search_input(None))
        .await
        .unwrap()
        .items
        .remove(0);
    let copy = library
        .0
        .join("Library")
        .join(item.library_path.as_ref().unwrap());
    assert!(copy.is_file());

    documents::item_delete(&pool, WS, &item.id).await.unwrap();
    assert!(!copy.exists());
    assert!(source.0.join("Specs/api-spec.md").is_file());

    let summary = run_scan(&pool).await;
    assert_eq!((summary.added, summary.skipped), (0, 1));
    assert_eq!(
        documents::search(&pool, search_input(None))
            .await
            .unwrap()
            .total,
        0
    );
}

#[tokio::test]
async fn decisions_notes_and_links_are_written_as_markdown() {
    let (pool, _source, library, _agent_state) = setup().await;
    let lib = library.0.join("Library");
    let create = |kind: &str, title: &str| ItemCreateInput {
        workspace_id: WS.into(),
        kind: kind.into(),
        title: title.into(),
        url: None,
        body: None,
        category_id: None,
        subfolder: None,
        tags: None,
        decision_status: None,
        decision_context: None,
        decision_consequences: None,
        decided_on: None,
        ..Default::default()
    };
    let first = documents::item_create(
        &pool,
        &RuleCategorizer,
        ItemCreateInput {
            body: Some("We store everything in SQLite.".into()),
            decision_context: Some("Local-first app.".into()),
            decision_status: Some("accepted".into()),
            decided_on: Some("2026-12-01".into()),
            tags: Some(vec!["Storage".into(), "#storage".into()]),
            ..create("decision", "Use SQLite")
        },
    )
    .await
    .unwrap();
    let second = documents::item_create(&pool, &RuleCategorizer, create("decision", "Use iroh"))
        .await
        .unwrap();
    assert_eq!(first.item.decision_number, Some(1));
    assert_eq!(second.item.decision_number, Some(2));
    assert_eq!(first.item.tags, ["storage"]);
    assert_eq!(
        first.item.library_path.as_deref(),
        Some("01-Architecture-and-Decisions/ADR-0001 Use SQLite.md")
    );
    let markdown =
        std::fs::read_to_string(lib.join(first.item.library_path.as_ref().unwrap())).unwrap();
    assert!(markdown.starts_with("# ADR-0001: Use SQLite"));
    assert!(markdown.contains("## Context\n\nLocal-first app."));
    assert!(markdown.contains("- Status: accepted"));

    let link = documents::item_create(
        &pool,
        &RuleCategorizer,
        ItemCreateInput {
            url: Some("https://grafana.example.com".into()),
            ..create("link", "Grafana")
        },
    )
    .await
    .unwrap();
    assert_eq!(
        link.item.library_path.as_deref(),
        Some("08-Links/Grafana.md")
    );
    let bad_link = documents::item_create(
        &pool,
        &RuleCategorizer,
        ItemCreateInput {
            url: Some("not a url".into()),
            ..create("link", "Bad")
        },
    )
    .await;
    assert!(bad_link.is_err());

    // Moving to another category moves the Markdown copy and settles review.
    let settings = documents::settings_get(&pool, WS).await.unwrap();
    let processes = settings
        .categories
        .iter()
        .find(|c| c.slug == "processes")
        .unwrap();
    let moved = documents::item_update(
        &pool,
        ItemUpdateInput {
            workspace_id: WS.into(),
            id: first.item.id.clone(),
            title: None,
            url: None,
            body: None,
            category_id: Some(processes.id.clone()),
            subfolder: Some("Storage".into()),
            tags: None,
            needs_review: None,
            decision_status: None,
            decision_context: None,
            decision_consequences: None,
            decided_on: None,
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(
        moved.item.library_path.as_deref(),
        Some("03-Processes-and-Runbooks/Storage/ADR-0001 Use SQLite.md")
    );
    assert_eq!(moved.decided_on.as_deref(), Some("2026-12-01"));
    assert_eq!(moved.item.category_source, "manual");
    assert!(!lib
        .join("01-Architecture-and-Decisions/ADR-0001 Use SQLite.md")
        .exists());

    let by_tag = documents::search(
        &pool,
        DocumentSearchInput {
            tags: vec!["storage".into()],
            ..search_input(None)
        },
    )
    .await
    .unwrap();
    assert_eq!(by_tag.total, 1);
    let by_body = documents::search(&pool, search_input(Some("sqlite local")))
        .await
        .unwrap();
    assert_eq!(by_body.total, 1);
}

#[tokio::test]
async fn library_and_sources_cannot_overlap() {
    let (pool, source, _library, _agent_state) = setup().await;
    let nested = source.0.join("library");
    let result = documents::library_set(
        &pool,
        LibrarySetInput {
            workspace_id: WS.into(),
            path: nested.to_string_lossy().into_owned(),
        },
    )
    .await;
    assert!(result.is_err());
    std::fs::create_dir_all(source.0.join("sub")).unwrap();
    let inner_source = documents::source_add(
        &pool,
        SourceAddInput {
            workspace_id: WS.into(),
            path: source.0.join("sub").to_string_lossy().into_owned(),
            name: None,
            ..Default::default()
        },
    )
    .await;
    assert!(inner_source.is_err());
    let relative = documents::source_add(
        &pool,
        SourceAddInput {
            workspace_id: WS.into(),
            path: "docs".into(),
            name: None,
            ..Default::default()
        },
    )
    .await;
    assert!(relative.is_err());
}

#[tokio::test]
async fn library_cannot_move_once_it_holds_documents() {
    let (pool, source, library, _agent_state) = setup().await;
    write(&source.0, "a.md", "hello");
    run_scan(&pool).await;
    let other = library.0.join("Other");
    let result = documents::library_set(
        &pool,
        LibrarySetInput {
            workspace_id: WS.into(),
            path: other.to_string_lossy().into_owned(),
        },
    )
    .await;
    assert!(result.is_err());
}

#[tokio::test]
async fn ai_categorization_round_trip_keeps_manual_choices() {
    let (pool, source, library, _agent_state) = setup().await;
    let lib = library.0.join("Library");
    write(&source.0, "x/alpha.txt", "nothing obvious here");
    write(&source.0, "x/beta.txt", "also nothing obvious");
    run_scan(&pool).await;
    let items = documents::search(&pool, search_input(None))
        .await
        .unwrap()
        .items;
    let alpha = items.iter().find(|i| i.title == "alpha").unwrap();
    let beta = items.iter().find(|i| i.title == "beta").unwrap();
    let settings = documents::settings_get(&pool, WS).await.unwrap();
    let team = settings
        .categories
        .iter()
        .find(|c| c.slug == "team")
        .unwrap();
    documents::item_update(
        &pool,
        ItemUpdateInput {
            workspace_id: WS.into(),
            id: beta.id.clone(),
            title: None,
            url: None,
            body: None,
            category_id: Some(team.id.clone()),
            subfolder: None,
            tags: None,
            needs_review: None,
            decision_status: None,
            decision_context: None,
            decision_consequences: None,
            decided_on: None,
            ..Default::default()
        },
    )
    .await
    .unwrap();

    let exported = export::export_manifest(&pool, WS, false).await.unwrap();
    assert_eq!(exported.item_count, 2);
    let manifest: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(&exported.path).unwrap()).unwrap();
    assert_eq!(manifest["categories"].as_array().unwrap().len(), 9);
    assert!(manifest["items"][0]["excerpt"]
        .as_str()
        .unwrap()
        .contains("nothing obvious"));

    let response = serde_json::json!({ "assignments": [
        { "id": alpha.id, "category": "specs", "subfolder": "Payments", "tags": ["payment"] },
        { "id": beta.id, "category": "specs" },
        { "id": "missing", "category": "specs" },
        { "id": alpha.id, "category": "no-such-category" }
    ]});
    std::fs::write(lib.join(export::RESPONSE_FILE), response.to_string()).unwrap();
    let applied = export::import_categorization(&pool, WS).await.unwrap();
    assert_eq!(
        (applied.applied, applied.kept_manual, applied.ignored),
        (1, 1, 2)
    );

    let alpha = documents::item_get(&pool, WS, &alpha.id).await.unwrap();
    assert_eq!(alpha.item.category_source, "ai");
    assert!(!alpha.item.needs_review);
    assert_eq!(alpha.item.tags, ["payment"]);
    assert_eq!(
        alpha.item.library_path.as_deref(),
        Some("02-Specs-and-Requirements/Payments/alpha.txt")
    );
    assert!(lib
        .join("02-Specs-and-Requirements/Payments/alpha.txt")
        .is_file());
}

#[tokio::test]
async fn deleting_the_workspace_clears_documents_and_their_index() {
    let (pool, source, _library, _agent_state) = setup().await;
    write(&source.0, "a.md", "unique-word-zebra");
    run_scan(&pool).await;
    let fts_rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM document_fts")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(fts_rows, 1);
    sqlx::query("DELETE FROM workspaces WHERE id = ?")
        .bind(WS)
        .execute(&pool)
        .await
        .unwrap();
    let fts_rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM document_fts")
        .fetch_one(&pool)
        .await
        .unwrap();
    let items: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM document_items")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!((fts_rows, items), (0, 0));
}

#[tokio::test]
async fn document_tables_are_local_only() {
    let pool = temp_pool().await;
    for table in [
        "document_settings",
        "document_categories",
        "document_sources",
        "document_items",
        "document_origins",
        "document_agent_settings",
        "document_folders",
        "document_links",
        "document_folder_proposals",
    ] {
        assert!(!crate::infrastructure::sync::SYNCED_TABLES.contains(&table));
        let triggers: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ? AND name LIKE 'trg_sync_%'",
        )
        .bind(table)
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(triggers, 0, "{table} must not have sync triggers");
    }
}

// ---------------------------------------------------------------------------
// AI agent runs (fake runner; the real one runs the Claude Code CLI)
// ---------------------------------------------------------------------------

use crate::application::documents::agent::{self, AgentRunInput, AgentRunner, AgentSettingsInput};
use crate::infrastructure::claude_cli::{CliError, CliOutput};
use std::sync::atomic::AtomicBool;
use std::sync::Mutex;

/// Answers by title: `alpha` is a confident spec, `gamma` an unsure team doc,
/// and every batch also gets an answer for an item that does not exist.
struct FakeAgent {
    prompts: Mutex<Vec<String>>,
    fail_with: Option<fn() -> CliError>,
}

impl FakeAgent {
    fn new() -> Self {
        Self {
            prompts: Mutex::new(Vec::new()),
            fail_with: None,
        }
    }
}

impl AgentRunner for FakeAgent {
    fn classify<'a>(
        &'a self,
        _system_prompt: &'a str,
        json_schema: &'a str,
        prompt: &'a str,
        _cancel: &'a AtomicBool,
    ) -> futures::future::BoxFuture<'a, Result<CliOutput, CliError>> {
        Box::pin(async move {
            self.prompts.lock().unwrap().push(prompt.to_owned());
            if let Some(fail) = self.fail_with {
                return Err(fail());
            }
            let schema: serde_json::Value = serde_json::from_str(json_schema).unwrap();
            assert_eq!(
                schema["properties"]["assignments"]["items"]["properties"]["category"]["enum"]
                    .as_array()
                    .unwrap()
                    .len(),
                9
            );
            let input: serde_json::Value = serde_json::from_str(prompt).unwrap();
            let mut answers: Vec<serde_json::Value> = input["items"]
                .as_array()
                .unwrap()
                .iter()
                .map(|item| {
                    let (category, confidence) = match item["title"].as_str().unwrap() {
                        "alpha" => ("specs", "high"),
                        _ => ("team", "low"),
                    };
                    serde_json::json!({
                        "ref": item["ref"], "category": category, "subfolder": "Agent",
                        "tags": ["ai"], "confidence": confidence
                    })
                })
                .collect();
            answers.push(serde_json::json!({
                "ref": 99, "category": "specs", "subfolder": "", "tags": [], "confidence": "high"
            }));
            Ok(CliOutput {
                structured: serde_json::json!({ "assignments": answers }),
                cost_usd: 0.01,
            })
        })
    }
}

fn agent_settings(consent: bool) -> AgentSettingsInput {
    AgentSettingsInput {
        workspace_id: WS.into(),
        cli_path: None,
        model: "sonnet".into(),
        effort: "low".into(),
        max_budget_usd: 0.5,
        batch_size: 2,
        consent,
        people_consent: None,
    }
}

fn run_input(scope: &str, source_id: Option<String>) -> AgentRunInput {
    AgentRunInput {
        workspace_id: WS.into(),
        scope: scope.into(),
        source_id,
        mode: Default::default(),
    }
}

fn no_agent_progress(_: agent::AgentProgress) {}

#[tokio::test]
async fn agent_run_needs_consent_and_applies_answers_except_manual_ones() {
    let (pool, source, _library, _agent_state) = setup().await;
    write(&source.0, "x/alpha.txt", "nothing obvious here");
    write(&source.0, "x/beta.txt", "also nothing obvious");
    write(&source.0, "x/gamma.txt", "still nothing obvious");
    run_scan(&pool).await;
    let items = documents::search(&pool, search_input(None))
        .await
        .unwrap()
        .items;
    let id_of = |title: &str| items.iter().find(|i| i.title == title).unwrap().id.clone();
    let settings = documents::settings_get(&pool, WS).await.unwrap();
    let architecture = settings
        .categories
        .iter()
        .find(|c| c.slug == "architecture")
        .unwrap();
    documents::item_update(
        &pool,
        ItemUpdateInput {
            workspace_id: WS.into(),
            id: id_of("beta"),
            title: None,
            url: None,
            body: None,
            category_id: Some(architecture.id.clone()),
            subfolder: None,
            tags: None,
            needs_review: None,
            decision_status: None,
            decision_context: None,
            decision_consequences: None,
            decided_on: None,
            ..Default::default()
        },
    )
    .await
    .unwrap();

    // Nothing is sent before the user agrees.
    let fake = FakeAgent::new();
    let refused = agent::run(&pool, &run_input("all", None), &fake, &no_agent_progress).await;
    assert!(refused.is_err());
    assert!(fake.prompts.lock().unwrap().is_empty());

    let saved = agent::settings_save(&pool, agent_settings(true))
        .await
        .unwrap();
    assert!(saved.consented_at.is_some());
    let result = agent::run(&pool, &run_input("all", None), &fake, &no_agent_progress)
        .await
        .unwrap();
    // beta (manual) is never sent; alpha and gamma fit in one batch of two.
    let prompts = fake.prompts.lock().unwrap().clone();
    assert_eq!(prompts.len(), 1);
    assert!(!prompts[0].contains("\"beta\""));
    assert!(prompts[0].contains("nothing obvious here"));
    assert_eq!(
        (
            result.total,
            result.applied,
            result.low_confidence,
            result.ignored
        ),
        (2, 2, 1, 1)
    );
    assert!((result.cost_usd - 0.01).abs() < 1e-9);

    let alpha = documents::item_get(&pool, WS, &id_of("alpha"))
        .await
        .unwrap();
    assert_eq!(alpha.item.category_source, "ai");
    assert!(!alpha.item.needs_review);
    assert_eq!(
        alpha.item.library_path.as_deref(),
        Some("02-Specs-and-Requirements/Agent/alpha.txt")
    );
    let gamma = documents::item_get(&pool, WS, &id_of("gamma"))
        .await
        .unwrap();
    assert!(gamma.item.needs_review, "unsure answers stay in review");
    let beta = documents::item_get(&pool, WS, &id_of("beta"))
        .await
        .unwrap();
    assert_eq!(beta.item.category_source, "manual");

    // Scope by source folder, and a review-only run sends just gamma.
    let source_id = documents::settings_get(&pool, WS).await.unwrap().sources[0]
        .id
        .clone();
    let by_source = FakeAgent::new();
    let result = agent::run(
        &pool,
        &run_input("source", Some(source_id)),
        &by_source,
        &no_agent_progress,
    )
    .await
    .unwrap();
    assert_eq!(result.total, 2);
    let review = FakeAgent::new();
    let result = agent::run(
        &pool,
        &run_input("review", None),
        &review,
        &no_agent_progress,
    )
    .await
    .unwrap();
    assert_eq!(result.total, 1);

    // A failed call surfaces as a localized error; a cancelled one stops quietly.
    let mut failing = FakeAgent::new();
    failing.fail_with = Some(|| CliError::NotSignedIn);
    assert!(
        agent::run(&pool, &run_input("all", None), &failing, &no_agent_progress)
            .await
            .is_err()
    );
    let mut cancelled = FakeAgent::new();
    cancelled.fail_with = Some(|| CliError::Cancelled);
    let result = agent::run(
        &pool,
        &run_input("all", None),
        &cancelled,
        &no_agent_progress,
    )
    .await
    .unwrap();
    assert!(result.cancelled);
}

#[tokio::test]
async fn agent_settings_reject_unsafe_values() {
    let (pool, _source, _library, _agent_state) = setup().await;
    let defaults = agent::settings_get(&pool, WS).await.unwrap();
    assert_eq!(
        (defaults.model.as_str(), defaults.effort.as_str()),
        ("opus", "low")
    );
    assert!(defaults.consented_at.is_none());
    for bad in [
        AgentSettingsInput {
            model: "--tools".into(),
            ..agent_settings(true)
        },
        AgentSettingsInput {
            effort: "extreme".into(),
            ..agent_settings(true)
        },
        AgentSettingsInput {
            max_budget_usd: 0.0,
            ..agent_settings(true)
        },
        AgentSettingsInput {
            batch_size: 500,
            ..agent_settings(true)
        },
        AgentSettingsInput {
            cli_path: Some("/bin/sh".into()),
            ..agent_settings(true)
        },
    ] {
        assert!(agent::settings_save(&pool, bad).await.is_err());
    }
    let saved = agent::settings_save(&pool, agent_settings(true))
        .await
        .unwrap();
    let again = agent::settings_save(&pool, agent_settings(true))
        .await
        .unwrap();
    assert_eq!(
        saved.consented_at, again.consented_at,
        "consent time is kept"
    );
    let withdrawn = agent::settings_save(&pool, agent_settings(false))
        .await
        .unwrap();
    assert!(withdrawn.consented_at.is_none());
}

fn update_input(id: &str, category_id: Option<&str>, title: Option<&str>) -> ItemUpdateInput {
    ItemUpdateInput {
        workspace_id: WS.into(),
        id: id.into(),
        title: title.map(str::to_owned),
        url: None,
        body: None,
        category_id: category_id.map(str::to_owned),
        subfolder: None,
        tags: None,
        needs_review: None,
        decision_status: None,
        decision_context: None,
        decision_consequences: None,
        decided_on: None,
        ..Default::default()
    }
}

/// Tries manual changes while its call is in flight.
struct ProbeAgent {
    pool: SqlitePool,
    item_id: String,
    category_id: String,
    observed: Mutex<Vec<String>>,
}

impl AgentRunner for ProbeAgent {
    fn classify<'a>(
        &'a self,
        _system_prompt: &'a str,
        _json_schema: &'a str,
        _prompt: &'a str,
        _cancel: &'a AtomicBool,
    ) -> futures::future::BoxFuture<'a, Result<CliOutput, CliError>> {
        Box::pin(async move {
            let mut observed = self.observed.lock().unwrap().clone();
            let progress = agent::current(WS).expect("run is visible while in flight");
            observed.push(format!(
                "progress {}/{} in flight {}",
                progress.processed, progress.total, progress.in_flight
            ));
            let blocked = documents::item_update(
                &self.pool,
                update_input(&self.item_id, Some(&self.category_id), None),
            )
            .await
            .is_err();
            observed.push(format!("category change blocked: {blocked}"));
            let allowed = documents::item_update(
                &self.pool,
                update_input(&self.item_id, None, Some("renamed")),
            )
            .await
            .is_ok();
            observed.push(format!("title change allowed: {allowed}"));
            *self.observed.lock().unwrap() = observed;
            Ok(CliOutput {
                structured: serde_json::json!({ "assignments": [] }),
                cost_usd: 0.0,
            })
        })
    }
}

#[tokio::test]
async fn manual_categorization_is_frozen_while_the_agent_runs() {
    let (pool, source, _library, _agent_state) = setup().await;
    write(&source.0, "x/alpha.txt", "nothing obvious here");
    run_scan(&pool).await;
    let item_id = documents::search(&pool, search_input(None))
        .await
        .unwrap()
        .items[0]
        .id
        .clone();
    let settings = documents::settings_get(&pool, WS).await.unwrap();
    let team = settings
        .categories
        .iter()
        .find(|c| c.slug == "team")
        .unwrap();
    agent::settings_save(&pool, agent_settings(true))
        .await
        .unwrap();
    let probe = ProbeAgent {
        pool: pool.clone(),
        item_id: item_id.clone(),
        category_id: team.id.clone(),
        observed: Mutex::new(Vec::new()),
    };
    let events = Mutex::new(Vec::new());
    let record = |p: agent::AgentProgress| {
        events
            .lock()
            .unwrap()
            .push((p.processed, p.total, p.in_flight, p.finished))
    };
    agent::run(&pool, &run_input("all", None), &probe, &record)
        .await
        .unwrap();
    assert_eq!(
        *probe.observed.lock().unwrap(),
        [
            "progress 0/1 in flight 1",
            "category change blocked: true",
            "title change allowed: true"
        ]
    );
    assert_eq!(
        *events.lock().unwrap(),
        [(0, 1, 1, false), (1, 1, 0, false), (1, 1, 0, true)]
    );
    // After the run, manual changes work again and no run is reported.
    assert!(agent::current(WS).is_none());
    documents::item_update(&pool, update_input(&item_id, Some(&team.id), None))
        .await
        .unwrap();
}

// ---------------------------------------------------------------------------
// Folders (ADR 0012)
// ---------------------------------------------------------------------------

use crate::application::documents::folders::{self, FolderSaveInput, ItemsMoveInput};

async fn save_folder(
    pool: &SqlitePool,
    title: &str,
    parent: Option<&str>,
    section: Option<&str>,
) -> folders::FolderSaveResult {
    folders::folder_save(
        pool,
        FolderSaveInput {
            workspace_id: WS.into(),
            title: title.into(),
            parent_id: parent.map(str::to_owned),
            section: section.map(str::to_owned),
            ..Default::default()
        },
    )
    .await
    .unwrap()
}

async fn item_by_title(pool: &SqlitePool, title: &str) -> documents::DocumentItem {
    documents::search(pool, search_input(None))
        .await
        .unwrap()
        .items
        .into_iter()
        .find(|i| i.title == title)
        .unwrap_or_else(|| panic!("no document titled {title}"))
}

#[tokio::test]
async fn folders_keep_persian_titles_and_number_sibling_collisions() {
    let (pool, _source, library, _agent_state) = setup().await;
    let first = save_folder(&pool, "درگاه پرداخت", None, Some("third_party")).await;
    assert_eq!(first.folder.folder_name, "درگاه پرداخت");
    assert_eq!(first.folder.section, "third_party");
    let second = save_folder(&pool, "درگاه پرداخت", None, Some("third_party")).await;
    assert_eq!(second.folder.folder_name, "درگاه پرداخت (2)");
    // Same name in the other section is fine.
    let subject = save_folder(&pool, "درگاه پرداخت", None, Some("subject")).await;
    assert_eq!(subject.folder.folder_name, "درگاه پرداخت");
    let child = save_folder(&pool, "API: v2?", Some(&first.folder.id), None).await;
    assert_eq!(child.folder.folder_name, "API- v2-");
    assert_eq!(child.folder.section, "third_party");
    assert!(library
        .0
        .join("Library/Third-Party Services/درگاه پرداخت/API- v2-")
        .is_dir());

    // A folder cannot move under itself or its descendants.
    let cycle = folders::folder_save(
        &pool,
        FolderSaveInput {
            workspace_id: WS.into(),
            id: Some(first.folder.id.clone()),
            title: "درگاه پرداخت".into(),
            parent_id: Some(child.folder.id.clone()),
            ..Default::default()
        },
    )
    .await;
    assert!(cycle.is_err());
    let bad_section = folders::folder_save(
        &pool,
        FolderSaveInput {
            workspace_id: WS.into(),
            title: "x".into(),
            section: Some("elsewhere".into()),
            ..Default::default()
        },
    )
    .await;
    assert!(bad_section.is_err());
}

#[tokio::test]
async fn moving_items_into_a_folder_relocates_files_and_keeps_names() {
    let (pool, source, library, _agent_state) = setup().await;
    let lib = library.0.join("Library");
    write(&source.0, "inbox/Payments Guide v1.pdf", "pdf bytes");
    run_scan(&pool).await;
    let vendor = save_folder(&pool, "Vendor", None, Some("third_party")).await;
    let service = save_folder(&pool, "Service", Some(&vendor.folder.id), None).await;
    let item = item_by_title(&pool, "Payments Guide v1").await;
    let old_path = lib.join(item.library_path.as_deref().unwrap());
    let result = folders::items_move(
        &pool,
        ItemsMoveInput {
            workspace_id: WS.into(),
            ids: vec![item.id.clone()],
            folder_id: Some(service.folder.id.clone()),
            subfolder: None,
        },
    )
    .await
    .unwrap();
    assert_eq!((result.moved, result.relocation_failures), (1, 0));
    let moved = documents::item_get(&pool, WS, &item.id).await.unwrap();
    assert_eq!(
        moved.item.library_path.as_deref(),
        Some("Third-Party Services/Vendor/Service/Payments Guide v1.pdf")
    );
    assert_eq!(
        moved.item.folder_id.as_deref(),
        Some(service.folder.id.as_str())
    );
    assert_eq!(moved.item.subfolder, "");
    assert!(lib
        .join("Third-Party Services/Vendor/Service/Payments Guide v1.pdf")
        .is_file());
    assert!(!old_path.exists());
    // The source stays untouched.
    assert!(source.0.join("inbox/Payments Guide v1.pdf").is_file());

    // item_update with folderId null makes it unfiled again (category layout).
    let unfiled = documents::item_update(
        &pool,
        ItemUpdateInput {
            workspace_id: WS.into(),
            id: item.id.clone(),
            folder_id: Some(None),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(unfiled.item.folder_id, None);
    assert!(!unfiled
        .item
        .library_path
        .as_deref()
        .unwrap()
        .starts_with("Third-Party Services"));
    let counts = folders::folders_list(&pool, WS).await.unwrap();
    assert!(counts.iter().all(|f| f.total_count == 0));
}

#[tokio::test]
async fn renaming_a_folder_relocates_its_subtree_and_text_copies() {
    let (pool, source, library, _agent_state) = setup().await;
    let lib = library.0.join("Library");
    write(&source.0, "spec.md", "spec");
    run_scan(&pool).await;
    let vendor = save_folder(&pool, "vendor", None, Some("third_party")).await;
    let service = save_folder(&pool, "Payouts", Some(&vendor.folder.id), None).await;
    let file = item_by_title(&pool, "spec").await;
    folders::items_move(
        &pool,
        ItemsMoveInput {
            workspace_id: WS.into(),
            ids: vec![file.id.clone()],
            folder_id: Some(service.folder.id.clone()),
            subfolder: None,
        },
    )
    .await
    .unwrap();
    let note = documents::item_create(
        &pool,
        &RuleCategorizer,
        ItemCreateInput {
            workspace_id: WS.into(),
            kind: "note".into(),
            title: "Contacts".into(),
            body: Some("Support: ops@example.com".into()),
            folder_id: Some(vendor.folder.id.clone()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(
        note.item.library_path.as_deref(),
        Some("Third-Party Services/vendor/Contacts.md")
    );

    // A case-only rename must not number the files.
    let renamed = folders::folder_save(
        &pool,
        FolderSaveInput {
            workspace_id: WS.into(),
            id: Some(vendor.folder.id.clone()),
            title: "Vendor".into(),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(renamed.relocation_failures, 0);
    let file_after = documents::item_get(&pool, WS, &file.id).await.unwrap();
    assert_eq!(
        file_after.item.library_path.as_deref(),
        Some("Third-Party Services/Vendor/Payouts/spec.md")
    );
    let on_disk: Vec<String> = std::fs::read_dir(lib.join("Third-Party Services"))
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(on_disk, ["Vendor"]);
    assert!(lib
        .join("Third-Party Services/Vendor/Payouts/spec.md")
        .is_file());

    // Renaming a child by title alone keeps it under its parent.
    let child = folders::folder_save(
        &pool,
        FolderSaveInput {
            workspace_id: WS.into(),
            id: Some(service.folder.id.clone()),
            title: "Payouts API".into(),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(
        child.folder.parent_id.as_deref(),
        Some(vendor.folder.id.as_str())
    );
    let file_after = documents::item_get(&pool, WS, &file.id).await.unwrap();
    assert_eq!(
        file_after.item.library_path.as_deref(),
        Some("Third-Party Services/Vendor/Payouts API/spec.md")
    );
    assert!(!lib.join("Third-Party Services/Vendor/Payouts").exists());
    // An empty folder's directory follows its renamed parent.
    save_folder(&pool, "Empty", Some(&vendor.folder.id), None).await;
    let renamed = folders::folder_save(
        &pool,
        FolderSaveInput {
            workspace_id: WS.into(),
            id: Some(vendor.folder.id.clone()),
            title: "Acme Corp".into(),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(renamed.folder.folder_name, "Acme Corp");
    let file_after = documents::item_get(&pool, WS, &file.id).await.unwrap();
    let note_after = documents::item_get(&pool, WS, &note.item.id).await.unwrap();
    assert_eq!(
        file_after.item.library_path.as_deref(),
        Some("Third-Party Services/Acme Corp/Payouts API/spec.md")
    );
    assert!(lib.join("Third-Party Services/Acme Corp/Empty").is_dir());
    assert_eq!(
        note_after.item.library_path.as_deref(),
        Some("Third-Party Services/Acme Corp/Contacts.md")
    );
    assert!(lib
        .join("Third-Party Services/Acme Corp/Payouts API/spec.md")
        .is_file());
    assert!(lib
        .join("Third-Party Services/Acme Corp/Contacts.md")
        .is_file());
    assert!(!lib.join("Third-Party Services/Vendor").exists());
}

#[tokio::test]
async fn deleting_a_folder_moves_its_contents_up_without_deleting_files() {
    let (pool, source, library, _agent_state) = setup().await;
    let lib = library.0.join("Library");
    write(&source.0, "a.txt", "alpha");
    write(&source.0, "b.txt", "beta");
    run_scan(&pool).await;
    let root = save_folder(&pool, "Payments", None, Some("subject")).await;
    let middle = save_folder(&pool, "Gateway", Some(&root.folder.id), None).await;
    let leaf = save_folder(&pool, "Webhooks", Some(&middle.folder.id), None).await;
    let a = item_by_title(&pool, "a").await;
    let b = item_by_title(&pool, "b").await;
    for (item, folder) in [(&a, &middle.folder.id), (&b, &leaf.folder.id)] {
        folders::items_move(
            &pool,
            ItemsMoveInput {
                workspace_id: WS.into(),
                ids: vec![item.id.clone()],
                folder_id: Some(folder.clone()),
                subfolder: None,
            },
        )
        .await
        .unwrap();
    }
    let deleted = folders::folder_delete(&pool, WS, &middle.folder.id)
        .await
        .unwrap();
    assert_eq!(deleted.relocation_failures, 0);
    let leaf_after = deleted
        .folders
        .iter()
        .find(|f| f.id == leaf.folder.id)
        .unwrap();
    assert_eq!(
        leaf_after.parent_id.as_deref(),
        Some(root.folder.id.as_str())
    );
    let a_after = documents::item_get(&pool, WS, &a.id).await.unwrap();
    let b_after = documents::item_get(&pool, WS, &b.id).await.unwrap();
    assert_eq!(
        a_after.item.folder_id.as_deref(),
        Some(root.folder.id.as_str())
    );
    assert_eq!(
        a_after.item.library_path.as_deref(),
        Some("Subjects/Payments/a.txt")
    );
    assert_eq!(
        b_after.item.library_path.as_deref(),
        Some("Subjects/Payments/Webhooks/b.txt")
    );
    assert!(lib.join("Subjects/Payments/a.txt").is_file());
    assert!(lib.join("Subjects/Payments/Webhooks/b.txt").is_file());
    assert!(!lib.join("Subjects/Payments/Gateway").exists());

    // Deleting a root: documents become unfiled, children become roots.
    let deleted = folders::folder_delete(&pool, WS, &root.folder.id)
        .await
        .unwrap();
    let leaf_after = deleted
        .folders
        .iter()
        .find(|f| f.id == leaf.folder.id)
        .unwrap();
    assert_eq!(leaf_after.parent_id, None);
    assert_eq!(leaf_after.section, "subject");
    let a_after = documents::item_get(&pool, WS, &a.id).await.unwrap();
    assert_eq!(a_after.item.folder_id, None);
    assert!(lib.join(a_after.item.library_path.unwrap()).is_file());
    let b_after = documents::item_get(&pool, WS, &b.id).await.unwrap();
    assert_eq!(
        b_after.item.library_path.as_deref(),
        Some("Subjects/Webhooks/b.txt")
    );
}

#[tokio::test]
async fn sources_mapped_to_a_folder_mirror_subfolders_and_rescans_keep_user_moves() {
    let (pool, source, library, _agent_state) = setup().await;
    let lib = library.0.join("Library");
    let vendor = save_folder(&pool, "Acme", None, Some("third_party")).await;
    let sources = documents::settings_get(&pool, WS).await.unwrap().sources;
    let source_id = sources[0].id.clone();
    // An earlier scan, before the source had a target.
    write(&source.0, "readme.md", "Acme overview");
    run_scan(&pool).await;
    let readme = item_by_title(&pool, "readme").await;
    assert_eq!(readme.folder_id, None);

    let settings = documents::source_update(
        &pool,
        documents::SourceUpdateInput {
            workspace_id: WS.into(),
            id: source_id.clone(),
            target_folder_id: Some(Some(vendor.folder.id.clone())),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(
        settings.sources[0].target_folder_id.as_deref(),
        Some(vendor.folder.id.as_str())
    );
    let readme = documents::item_get(&pool, WS, &readme.id).await.unwrap();
    assert_eq!(
        readme.item.library_path.as_deref(),
        Some("Third-Party Services/Acme/readme.md")
    );

    // Windows cannot have a source folder with a character that needs cleaning.
    let beta_title = if cfg!(windows) { "v1-beta" } else { "v1:beta" };
    let auth_path = format!("Payments API/{beta_title}/auth.md");
    write(&source.0, &auth_path, "OAuth flow");
    write(&source.0, "Payments API/limits.md", "Rate limits");
    run_scan(&pool).await;
    let all = folders::folders_list(&pool, WS).await.unwrap();
    let payments = all.iter().find(|f| f.title == "Payments API").unwrap();
    assert_eq!(
        payments.parent_id.as_deref(),
        Some(vendor.folder.id.as_str())
    );
    let beta = all.iter().find(|f| f.title == beta_title).unwrap();
    assert_eq!(beta.folder_name, "v1-beta");
    assert_eq!(beta.parent_id.as_deref(), Some(payments.id.as_str()));
    assert_eq!(payments.total_count, 2);
    assert!(lib
        .join("Third-Party Services/Acme/Payments API/v1-beta/auth.md")
        .is_file());
    let auth = item_by_title(&pool, "auth").await;
    assert_eq!(auth.folder_id.as_deref(), Some(beta.id.as_str()));

    // The user moves a document elsewhere; a rescan (even after an edit) keeps it there.
    let other = save_folder(&pool, "Security", None, Some("subject")).await;
    folders::items_move(
        &pool,
        ItemsMoveInput {
            workspace_id: WS.into(),
            ids: vec![auth.id.clone()],
            folder_id: Some(other.folder.id.clone()),
            subfolder: None,
        },
    )
    .await
    .unwrap();
    write(&source.0, &auth_path, "OAuth flow, edited");
    run_scan(&pool).await;
    let auth = documents::item_get(&pool, WS, &auth.id).await.unwrap();
    assert_eq!(
        auth.item.folder_id.as_deref(),
        Some(other.folder.id.as_str())
    );
    assert_eq!(
        auth.item.library_path.as_deref(),
        Some("Subjects/Security/auth.md")
    );
    assert_eq!(
        std::fs::read_to_string(lib.join("Subjects/Security/auth.md")).unwrap(),
        "OAuth flow, edited"
    );
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM document_folders")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count, 4);
}

#[tokio::test]
async fn search_scoped_by_folder_includes_descendants() {
    let (pool, source, _library, _agent_state) = setup().await;
    write(&source.0, "top.md", "ledger reconciliation");
    write(&source.0, "deep.md", "ledger webhooks");
    write(&source.0, "outside.md", "ledger elsewhere");
    run_scan(&pool).await;
    let root = save_folder(&pool, "Accounting", None, Some("subject")).await;
    let child = save_folder(&pool, "Webhooks", Some(&root.folder.id), None).await;
    for (title, folder) in [("top", &root.folder.id), ("deep", &child.folder.id)] {
        let item = item_by_title(&pool, title).await;
        folders::items_move(
            &pool,
            ItemsMoveInput {
                workspace_id: WS.into(),
                ids: vec![item.id],
                folder_id: Some(folder.clone()),
                subfolder: None,
            },
        )
        .await
        .unwrap();
    }
    let scoped = |folder: &str| DocumentSearchInput {
        folder_id: Some(folder.to_owned()),
        ..search_input(Some("ledger"))
    };
    let mut found: Vec<String> = documents::search(&pool, scoped(&root.folder.id))
        .await
        .unwrap()
        .items
        .into_iter()
        .map(|i| i.title)
        .collect();
    found.sort();
    assert_eq!(found, ["deep", "top"]);
    let found = documents::search(&pool, scoped(&child.folder.id))
        .await
        .unwrap();
    assert_eq!(found.total, 1);
    let by_section = documents::search(
        &pool,
        DocumentSearchInput {
            section: Some("subject".into()),
            ..search_input(None)
        },
    )
    .await
    .unwrap();
    assert_eq!(by_section.total, 2);
    let direct = documents::search(
        &pool,
        DocumentSearchInput {
            direct_only: true,
            ..scoped(&root.folder.id)
        },
    )
    .await
    .unwrap();
    assert_eq!(
        direct
            .items
            .iter()
            .map(|i| i.title.as_str())
            .collect::<Vec<_>>(),
        ["top"]
    );
}

#[tokio::test]
async fn items_and_folders_link_to_a_meeting() {
    let (pool, source, _library, _agent_state) = setup().await;
    write(&source.0, "agenda.md", "agenda");
    run_scan(&pool).await;
    let item = item_by_title(&pool, "agenda").await;
    let folder = save_folder(&pool, "Quarterly review", None, Some("subject")).await;
    let link = |id: Option<String>, folder_id: Option<String>| documents::ItemLinkInput {
        workspace_id: WS.into(),
        id,
        folder_id,
        target_type: "meeting".into(),
        target_id: "m1".into(),
    };
    let links = documents::item_link_add(&pool, link(Some(item.id.clone()), None))
        .await
        .unwrap();
    assert_eq!(links.len(), 1);
    documents::item_link_add(&pool, link(Some(item.id.clone()), None))
        .await
        .unwrap();
    let links = documents::item_link_add(&pool, link(None, Some(folder.folder.id.clone())))
        .await
        .unwrap();
    assert_eq!(links[0].target_type, "meeting");
    assert!(documents::item_link_add(
        &pool,
        link(Some(item.id.clone()), Some(folder.folder.id.clone()))
    )
    .await
    .is_err());
    let linked = documents::items_for_target(&pool, WS, "meeting", "m1")
        .await
        .unwrap();
    assert_eq!(linked.items.len(), 1);
    assert_eq!(linked.items[0].id, item.id);
    assert_eq!(linked.folders.len(), 1);
    assert_eq!(linked.folders[0].id, folder.folder.id);
    let detail = documents::item_get(&pool, WS, &item.id).await.unwrap();
    assert_eq!(detail.links.len(), 1);

    let remaining = documents::item_link_remove(&pool, link(None, Some(folder.folder.id.clone())))
        .await
        .unwrap();
    assert!(remaining.is_empty());
    // Deleting the folder drops its links.
    documents::item_link_add(&pool, link(None, Some(folder.folder.id.clone())))
        .await
        .unwrap();
    folders::folder_delete(&pool, WS, &folder.folder.id)
        .await
        .unwrap();
    let linked = documents::items_for_target(&pool, WS, "meeting", "m1")
        .await
        .unwrap();
    assert!(linked.folders.is_empty());
}

#[tokio::test]
async fn deleting_the_workspace_clears_nested_folders() {
    let (pool, source, _library, _agent_state) = setup().await;
    write(&source.0, "a.md", "alpha");
    run_scan(&pool).await;
    let root = save_folder(&pool, "Root", None, Some("subject")).await;
    let child = save_folder(&pool, "Child", Some(&root.folder.id), None).await;
    save_folder(&pool, "Grandchild", Some(&child.folder.id), None).await;
    let item = item_by_title(&pool, "a").await;
    folders::items_move(
        &pool,
        ItemsMoveInput {
            workspace_id: WS.into(),
            ids: vec![item.id],
            folder_id: Some(child.folder.id.clone()),
            subfolder: None,
        },
    )
    .await
    .unwrap();
    sqlx::query("DELETE FROM workspaces WHERE id = ?")
        .bind(WS)
        .execute(&pool)
        .await
        .unwrap();
    let left: i64 = sqlx::query_scalar(
        "SELECT (SELECT COUNT(*) FROM document_folders) + (SELECT COUNT(*) FROM document_items)",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(left, 0);
}

#[tokio::test]
async fn sheet_preview_reads_csv_documents() {
    let (pool, source, _library, _agent_state) = setup().await;
    write(
        &source.0,
        "rates.csv",
        "service,fee\n\"Payouts, instant\",1.5%\nدرگاه,۲٪\n",
    );
    write(&source.0, "notes.md", "not a sheet");
    run_scan(&pool).await;
    let sheet = item_by_title(&pool, "rates").await;
    let preview = documents::sheet_preview(&pool, WS, &sheet.id, None)
        .await
        .unwrap();
    assert!(!preview.truncated);
    assert_eq!(preview.rows.len(), 3);
    assert_eq!(preview.rows[1], ["Payouts, instant", "1.5%"]);
    assert_eq!(preview.rows[2], ["درگاه", "۲٪"]);
    let notes = item_by_title(&pool, "notes").await;
    assert!(documents::sheet_preview(&pool, WS, &notes.id, None)
        .await
        .is_err());
}

// ---------------------------------------------------------------------------
// AI folder proposals (ADR 0013)
// ---------------------------------------------------------------------------

use crate::application::documents::agent::AgentMode;
use crate::application::documents::proposals::{
    self, group_of, ProposalApplyRow, ProposalsApplyInput,
};

#[test]
fn proposal_groups_fold_deep_directories_into_two_levels() {
    assert_eq!(
        group_of("Benchmark/SummerSale 1404/scenario-1/run/result.json"),
        ("Benchmark/SummerSale 1404".into(), "scenario-1/run".into())
    );
    assert_eq!(
        group_of("Training/flash-sale/intro.pdf"),
        ("Training/flash-sale".into(), String::new())
    );
    assert_eq!(
        group_of("Meridian/guide.pdf"),
        ("Meridian".into(), String::new())
    );
    assert_eq!(
        group_of("collection.postman.json"),
        ("collection.postman.json".into(), String::new())
    );
}

/// Proposes by directory: Meridian is a bank (vendor/service), the benchmark a
/// subject, the loose root file is left unfiled. Low confidence for the root file.
struct FolderAgent {
    prompts: Mutex<Vec<String>>,
}

impl AgentRunner for FolderAgent {
    fn classify<'a>(
        &'a self,
        _system_prompt: &'a str,
        json_schema: &'a str,
        prompt: &'a str,
        _cancel: &'a AtomicBool,
    ) -> futures::future::BoxFuture<'a, Result<CliOutput, CliError>> {
        Box::pin(async move {
            self.prompts.lock().unwrap().push(prompt.to_owned());
            let schema: serde_json::Value = serde_json::from_str(json_schema).unwrap();
            assert!(schema["properties"]["proposals"].is_object());
            let input: serde_json::Value = serde_json::from_str(prompt).unwrap();
            let answers: Vec<serde_json::Value> = input["groups"]
                .as_array()
                .unwrap()
                .iter()
                .map(|group| {
                    let (section, path, confidence) = match group["directory"].as_str().unwrap() {
                        "Meridian" => (
                            "third_party",
                            vec!["meridian bank", "Payment Gateway"],
                            "high",
                        ),
                        "Benchmark/SummerSale" => {
                            ("subject", vec!["Black Friday Benchmark"], "high")
                        }
                        _ => ("none", vec![], "low"),
                    };
                    serde_json::json!({
                        "ref": group["ref"], "section": section, "path": path,
                        "description": "About it.", "confidence": confidence
                    })
                })
                .collect();
            Ok(CliOutput {
                structured: serde_json::json!({ "proposals": answers }),
                cost_usd: 0.02,
            })
        })
    }
}

fn folder_run(scope: &str) -> AgentRunInput {
    AgentRunInput {
        mode: AgentMode::Folders,
        ..run_input(scope, None)
    }
}

async fn folder_fixture(pool: &SqlitePool, source: &TempDirGuard) {
    write(&source.0, "Meridian/guide.pdf", "pdf");
    write(&source.0, "Meridian/api.md", "Meridian payment gateway API");
    write(
        &source.0,
        "Benchmark/SummerSale/s1/run/result.json",
        "{\"p95\": 120}",
    );
    write(
        &source.0,
        "Benchmark/SummerSale/s2/result.json",
        "{\"p95\": 340}",
    );
    write(
        &source.0,
        "Benchmark/SummerSale/summary.md",
        "load test summary",
    );
    write(&source.0, "loose.postman_collection.json", "{\"info\": 1}");
    run_scan(pool).await;
    agent::settings_save(pool, agent_settings(true))
        .await
        .unwrap();
}

#[tokio::test]
async fn folders_run_groups_by_directory_and_replaces_pending_proposals() {
    let (pool, source, _library, _agent_state) = setup().await;
    folder_fixture(&pool, &source).await;
    // A file the user already filed is never proposed.
    write(&source.0, "Meridian/filed.md", "filed by hand");
    run_scan(&pool).await;
    let items = documents::search(&pool, search_input(None))
        .await
        .unwrap()
        .items;
    let filed = items
        .iter()
        .find(|i| i.title == "filed")
        .unwrap()
        .id
        .clone();
    let mine = folders::folder_save(
        &pool,
        folders::FolderSaveInput {
            workspace_id: WS.into(),
            title: "Mine".into(),
            section: Some("subject".into()),
            ..Default::default()
        },
    )
    .await
    .unwrap()
    .folder
    .id;
    folders::items_move(
        &pool,
        folders::ItemsMoveInput {
            workspace_id: WS.into(),
            ids: vec![filed.clone()],
            folder_id: Some(mine.clone()),
            subfolder: None,
        },
    )
    .await
    .unwrap();

    let groups = proposals::unfiled_groups(&pool, WS, None).await.unwrap();
    let summary: Vec<(String, usize)> = groups
        .iter()
        .map(|g| (g.group_path.clone(), g.files.len()))
        .collect();
    assert_eq!(
        summary,
        vec![
            ("Benchmark/SummerSale".to_string(), 3),
            ("Meridian".to_string(), 2),
            ("loose.postman_collection.json".to_string(), 1),
        ]
    );

    let fake = FolderAgent {
        prompts: Mutex::new(Vec::new()),
    };
    let result = agent::run(&pool, &folder_run("all"), &fake, &no_agent_progress)
        .await
        .unwrap();
    assert_eq!(
        (result.total, result.proposals, result.low_confidence),
        (6, 3, 1)
    );
    // batch_size 2 groups per call; the second call sees the first's proposals.
    let prompts = fake.prompts.lock().unwrap().clone();
    assert_eq!(prompts.len(), 2);
    assert!(prompts[0].contains("\"existingFolders\":[{\"path\":[\"Mine\"]"));
    assert!(prompts[0].contains("load test summary"));
    assert!(prompts[1].contains("Black Friday Benchmark"));
    assert!(!prompts.concat().contains("filed.md"));

    let pending = proposals::proposals_list(&pool, WS).await.unwrap();
    assert_eq!(pending.len(), 3);
    let meridian = pending.iter().find(|p| p.group_path == "Meridian").unwrap();
    assert_eq!(meridian.section, "third_party");
    assert_eq!(meridian.path, vec!["meridian bank", "Payment Gateway"]);
    assert_eq!(meridian.source_name, "Team docs");

    // Folders mode never takes the review scope; a rerun replaces pending rows.
    assert!(
        agent::run(&pool, &folder_run("review"), &fake, &no_agent_progress)
            .await
            .is_err()
    );
    agent::run(&pool, &folder_run("all"), &fake, &no_agent_progress)
        .await
        .unwrap();
    let again = proposals::proposals_list(&pool, WS).await.unwrap();
    assert_eq!(again.len(), 3);
    assert!(again
        .iter()
        .all(|p| pending.iter().all(|old| old.id != p.id)));
}

#[tokio::test]
async fn applying_proposals_builds_vendor_chain_and_keeps_subfolders() {
    let (pool, source, library, _agent_state) = setup().await;
    folder_fixture(&pool, &source).await;
    // An existing vendor folder is reused by title, case-insensitively.
    let bank = folders::folder_save(
        &pool,
        folders::FolderSaveInput {
            workspace_id: WS.into(),
            title: "Meridian Bank".into(),
            description: Some("Kept".into()),
            section: Some("third_party".into()),
            ..Default::default()
        },
    )
    .await
    .unwrap()
    .folder
    .id;
    let fake = FolderAgent {
        prompts: Mutex::new(Vec::new()),
    };
    agent::run(&pool, &folder_run("all"), &fake, &no_agent_progress)
        .await
        .unwrap();
    let pending = proposals::proposals_list(&pool, WS).await.unwrap();
    let id_of = |dir: &str| {
        pending
            .iter()
            .find(|p| p.group_path == dir)
            .unwrap()
            .id
            .clone()
    };
    let row = |dir: &str, section: &str, path: &[&str]| ProposalApplyRow {
        id: id_of(dir),
        section: section.into(),
        path: path.iter().map(|s| s.to_string()).collect(),
        description: Some("Gateway docs".into()),
    };
    let result = proposals::proposals_apply(
        &pool,
        ProposalsApplyInput {
            workspace_id: WS.into(),
            rows: vec![
                row(
                    "Meridian",
                    "third_party",
                    &["MERIDIAN BANK", "Payment Gateway"],
                ),
                row(
                    "Benchmark/SummerSale",
                    "subject",
                    &["Black Friday Benchmark"],
                ),
                row("loose.postman_collection.json", "none", &[]),
            ],
        },
    )
    .await
    .unwrap();
    assert_eq!(
        (
            result.applied_groups,
            result.moved_items,
            result.relocation_failures
        ),
        (2, 5, 0)
    );

    let all = folders::folders_list(&pool, WS).await.unwrap();
    assert_eq!(
        all.iter()
            .filter(|f| f.title.eq_ignore_ascii_case("meridian bank"))
            .count(),
        1
    );
    let bank_folder = all.iter().find(|f| f.id == bank).unwrap();
    assert_eq!(bank_folder.description, "Kept");
    let gateway = all.iter().find(|f| f.title == "Payment Gateway").unwrap();
    assert_eq!(gateway.parent_id.as_deref(), Some(bank.as_str()));
    assert_eq!(gateway.description, "Gateway docs");

    let lib = library.0.join("Library");
    assert!(lib
        .join("Third-Party Services/Meridian Bank/Payment Gateway/guide.pdf")
        .is_file());
    let items = documents::search(&pool, search_input(None))
        .await
        .unwrap()
        .items;
    let result_json: Vec<_> = items.iter().filter(|i| i.title == "result").collect();
    let mut subfolders: Vec<&str> = result_json.iter().map(|i| i.subfolder.as_str()).collect();
    subfolders.sort();
    assert_eq!(subfolders, vec!["s1/run", "s2"]);
    let benchmark = all
        .iter()
        .find(|f| f.title == "Black Friday Benchmark")
        .unwrap();
    assert!(result_json
        .iter()
        .all(|i| i.folder_id.as_deref() == Some(benchmark.id.as_str())));
    let loose = items.iter().find(|i| i.title.starts_with("loose")).unwrap();
    assert!(loose.folder_id.is_none());
    // Nothing is left pending: two applied, the root file dismissed.
    assert!(proposals::proposals_list(&pool, WS)
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn applying_a_proposal_leaves_user_filed_items_and_dismiss_clears_rows() {
    let (pool, source, _library, _agent_state) = setup().await;
    folder_fixture(&pool, &source).await;
    let fake = FolderAgent {
        prompts: Mutex::new(Vec::new()),
    };
    agent::run(&pool, &folder_run("all"), &fake, &no_agent_progress)
        .await
        .unwrap();
    // After the run the user files one Meridian document by hand.
    let items = documents::search(&pool, search_input(None))
        .await
        .unwrap()
        .items;
    let api = items.iter().find(|i| i.title == "api").unwrap().id.clone();
    let mine = folders::folder_save(
        &pool,
        folders::FolderSaveInput {
            workspace_id: WS.into(),
            title: "Mine".into(),
            section: Some("subject".into()),
            ..Default::default()
        },
    )
    .await
    .unwrap()
    .folder
    .id;
    folders::items_move(
        &pool,
        folders::ItemsMoveInput {
            workspace_id: WS.into(),
            ids: vec![api.clone()],
            folder_id: Some(mine.clone()),
            subfolder: Some("keep".into()),
        },
    )
    .await
    .unwrap();
    let pending = proposals::proposals_list(&pool, WS).await.unwrap();
    let meridian = pending.iter().find(|p| p.group_path == "Meridian").unwrap();
    let result = proposals::proposals_apply(
        &pool,
        ProposalsApplyInput {
            workspace_id: WS.into(),
            rows: vec![ProposalApplyRow {
                id: meridian.id.clone(),
                section: "third_party".into(),
                path: vec!["Meridian".into()],
                description: None,
            }],
        },
    )
    .await
    .unwrap();
    assert_eq!(result.moved_items, 1);
    let api_item = documents::item_get(&pool, WS, &api).await.unwrap().item;
    assert_eq!(api_item.folder_id.as_deref(), Some(mine.as_str()));
    assert_eq!(api_item.subfolder, "keep");

    let rest: Vec<String> = proposals::proposals_list(&pool, WS)
        .await
        .unwrap()
        .into_iter()
        .map(|p| p.id)
        .collect();
    assert_eq!(rest.len(), 2);
    assert_eq!(
        proposals::proposals_dismiss(&pool, WS, &rest)
            .await
            .unwrap(),
        2
    );
    assert!(proposals::proposals_list(&pool, WS)
        .await
        .unwrap()
        .is_empty());
    // Applying a dismissed proposal does nothing.
    let again = proposals::proposals_apply(
        &pool,
        ProposalsApplyInput {
            workspace_id: WS.into(),
            rows: vec![ProposalApplyRow {
                id: rest[0].clone(),
                section: "subject".into(),
                path: vec!["X".into()],
                description: None,
            }],
        },
    )
    .await
    .unwrap();
    assert_eq!(again.applied_groups, 0);
}

#[tokio::test]
async fn categories_run_sends_folder_context_and_resorts_rule_items() {
    let (pool, source, _library, _agent_state) = setup().await;
    write(&source.0, "Bench/run/alpha.json", "{\"rps\": 1}");
    write(&source.0, "Bench/run/gamma.png", "png");
    run_scan(&pool).await;
    let items = documents::search(&pool, search_input(None))
        .await
        .unwrap()
        .items;
    let alpha = items.iter().find(|i| i.title == "alpha").unwrap().clone();
    assert_eq!(alpha.category_source, "rule");
    let vendor = folders::folder_save(
        &pool,
        folders::FolderSaveInput {
            workspace_id: WS.into(),
            title: "Bench Vendor".into(),
            section: Some("third_party".into()),
            ..Default::default()
        },
    )
    .await
    .unwrap()
    .folder
    .id;
    folders::items_move(
        &pool,
        folders::ItemsMoveInput {
            workspace_id: WS.into(),
            ids: vec![alpha.id.clone()],
            folder_id: Some(vendor),
            subfolder: None,
        },
    )
    .await
    .unwrap();
    agent::settings_save(&pool, agent_settings(true))
        .await
        .unwrap();
    let fake = FakeAgent::new();
    agent::run(&pool, &run_input("all", None), &fake, &no_agent_progress)
        .await
        .unwrap();
    let prompts = fake.prompts.lock().unwrap().clone();
    assert_eq!(prompts.len(), 1);
    assert!(prompts[0].contains("\"folder\":\"Third-party / Bench Vendor\""));
    assert!(prompts[0].contains("\"sourceDirectory\":\"Team docs/Bench/run\""));
    // The rule-sorted item is re-sorted by the AI.
    let after = documents::item_get(&pool, WS, &alpha.id)
        .await
        .unwrap()
        .item;
    assert_eq!(after.category_source, "ai");
}

// ---------------------------------------------------------------------------
// Importing dropped files and folders
// ---------------------------------------------------------------------------

use crate::application::documents::import::{self, ImportPathsInput, ImportSummary};

async fn run_import(
    pool: &SqlitePool,
    paths: &[&Path],
    folder_id: Option<&str>,
    section: Option<&str>,
) -> Result<ImportSummary, crate::error::AppError> {
    import::import_paths(
        pool,
        ImportPathsInput {
            workspace_id: WS.into(),
            paths: paths
                .iter()
                .map(|p| p.to_string_lossy().into_owned())
                .collect(),
            folder_id: folder_id.map(str::to_owned),
            section: section.map(str::to_owned),
        },
        &RuleCategorizer,
        &no_progress,
    )
    .await
}

async fn origin_count(pool: &SqlitePool) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM document_origins")
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn import_copies_a_file_into_the_target_folder_and_leaves_it_in_place() {
    let (pool, _source, library, _agent_state) = setup().await;
    let outside = TempDirGuard::new("tp-docs-drop");
    write(&outside.0, "contract.md", "Signed contract for Acme");
    let acme = save_folder(&pool, "Acme", None, Some("third_party")).await;

    let summary = run_import(
        &pool,
        &[&outside.0.join("contract.md")],
        Some(&acme.folder.id),
        None,
    )
    .await
    .unwrap();
    assert_eq!(summary.imported, 1);
    assert_eq!(summary.failed, 0);

    let item = item_by_title(&pool, "contract").await;
    assert_eq!(item.folder_id.as_deref(), Some(acme.folder.id.as_str()));
    assert_eq!(
        item.library_path.as_deref(),
        Some("Third-Party Services/Acme/contract.md")
    );
    assert!(library
        .0
        .join("Library/Third-Party Services/Acme/contract.md")
        .is_file());
    // The original stays, and imports have no source origin.
    assert_eq!(
        std::fs::read_to_string(outside.0.join("contract.md")).unwrap(),
        "Signed contract for Acme"
    );
    assert_eq!(origin_count(&pool).await, 0);
    // Imported text is searchable.
    let hits = documents::search(&pool, search_input(Some("Acme")))
        .await
        .unwrap();
    assert!(hits.items.iter().any(|i| i.id == item.id));
}

#[tokio::test]
async fn import_of_a_directory_mirrors_its_folders() {
    let (pool, _source, library, _agent_state) = setup().await;
    let outside = TempDirGuard::new("tp-docs-drop");
    let dropped = outside.0.join("Payments API");
    write(&dropped, "v1/auth.md", "OAuth flow");
    write(&dropped, "limits.md", "Rate limits");
    write(&dropped, ".DS_Store", "junk");
    std::fs::create_dir_all(dropped.join("empty")).unwrap();
    let acme = save_folder(&pool, "Acme", None, Some("third_party")).await;

    // Into a folder: the dropped directory becomes a child folder.
    let summary = run_import(&pool, &[&dropped], Some(&acme.folder.id), None)
        .await
        .unwrap();
    assert_eq!(summary.imported, 2);
    let lib = library.0.join("Library");
    assert!(lib
        .join("Third-Party Services/Acme/Payments API/v1/auth.md")
        .is_file());
    assert!(lib
        .join("Third-Party Services/Acme/Payments API/limits.md")
        .is_file());
    let all = folders::folders_list(&pool, WS).await.unwrap();
    let api = all
        .iter()
        .find(|f| f.title == "Payments API")
        .expect("folder for the dropped directory");
    assert_eq!(api.parent_id.as_deref(), Some(acme.folder.id.as_str()));
    let v1 = all.iter().find(|f| f.title == "v1").unwrap();
    assert_eq!(v1.parent_id.as_deref(), Some(api.id.as_str()));
    let auth = item_by_title(&pool, "auth").await;
    assert_eq!(auth.folder_id.as_deref(), Some(v1.id.as_str()));
    assert!(dropped.join("v1/auth.md").is_file());

    // Without a target: a new root folder of the chosen section.
    let other = outside.0.join("Onboarding");
    write(&other, "welcome.md", "Welcome aboard");
    let summary = run_import(&pool, &[&other], None, None).await.unwrap();
    assert_eq!(summary.imported, 1);
    let all = folders::folders_list(&pool, WS).await.unwrap();
    let root = all.iter().find(|f| f.title == "Onboarding").unwrap();
    assert_eq!(root.parent_id, None);
    assert_eq!(root.section, "subject");
    assert!(lib.join("Subjects/Onboarding/welcome.md").is_file());
    assert_eq!(
        item_by_title(&pool, "welcome").await.folder_id.as_deref(),
        Some(root.id.as_str())
    );
}

#[tokio::test]
async fn import_reports_duplicates_and_files_loose_ones_by_category() {
    let (pool, _source, library, _agent_state) = setup().await;
    let outside = TempDirGuard::new("tp-docs-drop");
    write(&outside.0, "velocity.csv", "sprint,points\n42,31\n");
    write(&outside.0, "velocity copy.csv", "sprint,points\n42,31\n");

    let summary = run_import(
        &pool,
        &[
            &outside.0.join("velocity.csv"),
            &outside.0.join("velocity copy.csv"),
            &outside.0.join("missing.pdf"),
        ],
        None,
        None,
    )
    .await
    .unwrap();
    assert_eq!(summary.imported, 1);
    assert_eq!(summary.duplicates, 1);
    assert_eq!(summary.skipped, 1);

    let item = item_by_title(&pool, "velocity").await;
    assert_eq!(item.folder_id, None);
    assert!(item.category_id.is_some());
    assert!(library
        .0
        .join("Library/05-Reports-and-Data/velocity.csv")
        .is_file());
    // Dropping the same file again copies nothing.
    let again = run_import(&pool, &[&outside.0.join("velocity.csv")], None, None)
        .await
        .unwrap();
    assert_eq!((again.imported, again.duplicates), (0, 1));
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM document_items")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count, 1);
}

#[tokio::test]
async fn import_refuses_paths_inside_the_library_and_relative_paths() {
    let (pool, _source, library, _agent_state) = setup().await;
    let lib = library.0.join("Library");
    write(&lib, "Subjects/note.md", "already here");
    let inside = run_import(&pool, &[&lib.join("Subjects/note.md")], None, None).await;
    assert!(inside.is_err());
    // A parent of the library would import the library too.
    assert!(run_import(&pool, &[&library.0], None, None).await.is_err());
    assert!(
        run_import(&pool, &[Path::new("relative/file.md")], None, None)
            .await
            .is_err()
    );
    assert!(run_import(&pool, &[], None, None).await.is_err());
}

#[tokio::test]
async fn import_of_several_directories_without_a_target_makes_a_root_for_each() {
    let (pool, _source, library, _agent_state) = setup().await;
    let outside = TempDirGuard::new("tp-docs-drop");
    let alpha = outside.0.join("Alpha");
    let beta = outside.0.join("Beta");
    write(&alpha, "notes/one.md", "Alpha notes");
    write(&beta, "two.md", "Beta notes");

    let summary = run_import(&pool, &[&alpha, &beta], None, Some("third_party"))
        .await
        .unwrap();
    assert_eq!(summary.imported, 2);
    let lib = library.0.join("Library");
    assert!(lib
        .join("Third-Party Services/Alpha/notes/one.md")
        .is_file());
    assert!(lib.join("Third-Party Services/Beta/two.md").is_file());
    let all = folders::folders_list(&pool, WS).await.unwrap();
    let notes = all.iter().find(|f| f.title == "notes").unwrap();
    let beta_folder = all.iter().find(|f| f.title == "Beta").unwrap();
    assert_eq!(beta_folder.section, "third_party");
    assert_eq!(
        item_by_title(&pool, "one").await.folder_id.as_deref(),
        Some(notes.id.as_str())
    );
    assert_eq!(
        item_by_title(&pool, "two").await.folder_id.as_deref(),
        Some(beta_folder.id.as_str())
    );
}

// ---------------------------------------------------------------------------
// References, copies, and the app archive (ADR 0014)
// ---------------------------------------------------------------------------

use crate::application::documents::archive::{
    self, ArchiveCopyInput, ArchiveListInput, ArchiveRef,
};
use crate::application::documents::copy::{self, FolderCopyInput, ItemsCopyInput};

async fn note(pool: &SqlitePool, title: &str, folder_id: Option<&str>) -> documents::DocumentItem {
    documents::item_create(
        pool,
        &RuleCategorizer,
        ItemCreateInput {
            workspace_id: WS.into(),
            kind: "note".into(),
            title: title.into(),
            folder_id: folder_id.map(str::to_owned),
            ..Default::default()
        },
    )
    .await
    .unwrap()
    .item
}

async fn titles(pool: &SqlitePool, query: &str) -> Vec<String> {
    let mut titles: Vec<String> = documents::search(pool, search_input(Some(query)))
        .await
        .unwrap()
        .items
        .into_iter()
        .map(|i| i.title)
        .collect();
    titles.sort();
    titles
}

#[tokio::test]
async fn references_are_searchable_and_never_reused() {
    let (pool, _source, _library, _agent_state) = setup().await;
    let first = note(&pool, "First", None).await;
    let second = note(&pool, "Second", None).await;
    assert_eq!((first.ref_no, second.ref_no), (1, 2));
    documents::item_delete(&pool, WS, &second.id).await.unwrap();
    let third = note(&pool, "Third", None).await;
    assert_eq!(third.ref_no, 3);
    assert_eq!(titles(&pool, "DOC-3").await, ["Third"]);
    assert_eq!(titles(&pool, "#1").await, ["First"]);
    assert!(titles(&pool, "DOC-2").await.is_empty());
}

#[tokio::test]
async fn documents_are_found_by_their_folder_path_after_renames_and_deletes() {
    let (pool, _source, _library, _agent_state) = setup().await;
    let root = save_folder(&pool, "Payments", None, Some("subject"))
        .await
        .folder;
    let child = save_folder(&pool, "Webhooks", Some(&root.id), None)
        .await
        .folder;
    note(&pool, "Retry rules", Some(&child.id)).await;
    assert_eq!(titles(&pool, "payments webhooks").await, ["Retry rules"]);

    folders::folder_save(
        &pool,
        FolderSaveInput {
            workspace_id: WS.into(),
            id: Some(root.id.clone()),
            title: "Billing".into(),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert!(titles(&pool, "payments").await.is_empty());
    assert_eq!(titles(&pool, "billing").await, ["Retry rules"]);

    folders::folder_delete(&pool, WS, &root.id).await.unwrap();
    assert!(titles(&pool, "billing").await.is_empty());
    assert_eq!(titles(&pool, "webhooks").await, ["Retry rules"]);
}

#[tokio::test]
async fn copying_documents_makes_independent_files() {
    let (pool, source, library, _agent_state) = setup().await;
    write(&source.0, "spec.md", "gateway contract");
    run_scan(&pool).await;
    let original = item_by_title(&pool, "spec").await;
    let folder = save_folder(&pool, "Gateway", None, Some("subject"))
        .await
        .folder;
    let copy_to = |folder_id: Option<String>| ItemsCopyInput {
        workspace_id: WS.into(),
        ids: vec![original.id.clone()],
        folder_id,
    };
    let result = copy::items_copy(&pool, copy_to(Some(folder.id.clone())))
        .await
        .unwrap();
    assert_eq!((result.copied, result.failed), (1, 0));
    let copied = documents::item_get(&pool, WS, &result.ids[0])
        .await
        .unwrap();
    assert_eq!(copied.item.title, "spec");
    assert_ne!(copied.item.ref_no, original.ref_no);
    assert_eq!(titles(&pool, "contract").await, ["spec", "spec"]);

    let root = library.0.join("Library");
    let original_path = root.join(original.library_path.as_ref().unwrap());
    let copy_path = root.join(copied.item.library_path.as_ref().unwrap());
    assert_ne!(original_path, copy_path);
    documents::item_delete(&pool, WS, &copied.item.id)
        .await
        .unwrap();
    assert!(original_path.is_file());
    assert!(!copy_path.exists());

    // A copy next to the original gets its own title.
    let result = copy::items_copy(&pool, copy_to(None)).await.unwrap();
    let beside = documents::item_get(&pool, WS, &result.ids[0])
        .await
        .unwrap();
    assert_eq!(beside.item.title, "spec (2)");
}

#[tokio::test]
async fn copying_a_folder_copies_its_tree_and_refuses_its_own_subtree() {
    let (pool, _source, _library, _agent_state) = setup().await;
    let root = save_folder(&pool, "Payments", None, Some("subject"))
        .await
        .folder;
    let child = save_folder(&pool, "Webhooks", Some(&root.id), None)
        .await
        .folder;
    note(&pool, "Overview", Some(&root.id)).await;
    note(&pool, "Retry rules", Some(&child.id)).await;
    let input = |parent_id: Option<String>, section: Option<&str>| FolderCopyInput {
        workspace_id: WS.into(),
        id: root.id.clone(),
        parent_id,
        section: section.map(str::to_owned),
    };
    assert!(
        copy::folder_copy(&pool, input(Some(child.id.clone()), None))
            .await
            .is_err()
    );

    let result = copy::folder_copy(&pool, input(None, Some("subject")))
        .await
        .unwrap();
    assert_eq!((result.copied, result.failed), (2, 0));
    let all = folders::folders_list(&pool, WS).await.unwrap();
    let copied = all
        .iter()
        .find(|f| Some(&f.id) == result.folder_id.as_ref())
        .unwrap();
    assert_eq!(copied.title, "Payments (2)");
    assert_eq!(copied.total_count, 2);
    assert!(all
        .iter()
        .any(|f| f.title == "Webhooks" && f.parent_id.as_ref() == Some(&copied.id)));
}

#[tokio::test]
async fn archive_lists_app_records_and_copies_them_once_with_a_link() {
    let (pool, _source, library, _agent_state) = setup().await;
    let attachments = TempDirGuard::new("tp-docs-attachments");
    std::fs::create_dir_all(attachments.0.join(WS)).unwrap();
    std::fs::write(attachments.0.join(WS).join("img"), b"diagram").unwrap();
    let sha = crate::domain::attachment_digest(b"diagram");
    for (id, kind, title) in [
        ("m1", "meeting", "Outage review"),
        ("p1", "one_on_one", "Private talk"),
    ] {
        sqlx::query(
            "INSERT INTO meeting_notes (id, workspace_id, kind, title, held_at, notes, created_at)
             VALUES (?, ?, ?, ?, '2026-05-01T10:00:00Z', 'Gateway was down', '2026-05-01T10:00:00Z')",
        )
        .bind(id)
        .bind(WS)
        .bind(kind)
        .bind(title)
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO meeting_attachments (id, workspace_id, meeting_note_id, caption, sha256,
                relative_path, original_name, mime_type, size_bytes, position, created_at, updated_at)
             VALUES ('a-' || ?1, ?2, ?1, 'Error graph', ?3, 'w/img', 'image.png', 'image/png', 7, 0,
                '2026-05-01T10:00:00Z', '2026-05-01T10:00:00Z')",
        )
        .bind(id)
        .bind(WS)
        .bind(&sha)
        .execute(&pool)
        .await
        .unwrap();
    }
    let list = |query: Option<&str>| ArchiveListInput {
        workspace_id: WS.into(),
        query: query.map(str::to_owned),
    };
    let entries = archive::archive_list(&pool, list(None)).await.unwrap();
    let mut found: Vec<&str> = entries.iter().map(|e| e.id.as_str()).collect();
    found.sort();
    assert_eq!(found, ["a-m1", "m1"], "1:1 notes and images stay private");
    let hits = archive::archive_list(&pool, list(Some("outage GRAPH")))
        .await
        .unwrap();
    assert_eq!(hits.len(), 1);

    let folder = save_folder(&pool, "Incidents", None, Some("subject"))
        .await
        .folder;
    let copy_input = || ArchiveCopyInput {
        workspace_id: WS.into(),
        entries: vec![
            ArchiveRef {
                source: "meeting_image".into(),
                id: "a-m1".into(),
            },
            ArchiveRef {
                source: "meeting_note".into(),
                id: "m1".into(),
            },
        ],
        folder_id: Some(folder.id.clone()),
    };
    let first = archive::archive_copy(&pool, &attachments.0, copy_input(), &RuleCategorizer)
        .await
        .unwrap();
    assert_eq!((first.copied, first.existing, first.failed), (2, 0, 0));
    let image = documents::item_get(&pool, WS, &first.ids[0]).await.unwrap();
    assert_eq!(image.item.title, "Error graph");
    assert_eq!(image.links[0].label.as_deref(), Some("Outage review"));
    assert!(library
        .0
        .join("Library")
        .join(image.item.library_path.unwrap())
        .is_file());
    assert!(attachments.0.join(WS).join("img").is_file());

    let again = archive::archive_copy(&pool, &attachments.0, copy_input(), &RuleCategorizer)
        .await
        .unwrap();
    assert_eq!((again.copied, again.existing), (0, 2));
    assert_eq!(again.ids, first.ids);

    let private = ArchiveCopyInput {
        workspace_id: WS.into(),
        entries: vec![ArchiveRef {
            source: "meeting_image".into(),
            id: "a-p1".into(),
        }],
        folder_id: None,
    };
    assert!(
        archive::archive_copy(&pool, &attachments.0, private, &RuleCategorizer)
            .await
            .is_err()
    );
}

#[tokio::test]
async fn facets_count_matches_for_the_tree_and_for_further_filters() {
    let (pool, source, _library, _agent_state) = setup().await;
    write(&source.0, "fees.csv", "gateway,1");
    run_scan(&pool).await;
    let root = save_folder(&pool, "Payments", None, Some("subject"))
        .await
        .folder;
    let child = save_folder(&pool, "Webhooks", Some(&root.id), None)
        .await
        .folder;
    let mut ids = Vec::new();
    for (title, folder, tags) in [
        ("Gateway overview", &root.id, vec!["gateway", "draft"]),
        ("Gateway retries", &child.id, vec!["gateway"]),
        ("Holiday plan", &child.id, vec!["draft"]),
    ] {
        let item = note(&pool, title, Some(folder)).await;
        documents::item_update(
            &pool,
            ItemUpdateInput {
                workspace_id: WS.into(),
                id: item.id.clone(),
                tags: Some(tags.into_iter().map(str::to_owned).collect()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        ids.push(item.id);
    }
    let count = |list: &[documents::FacetCount], id: &str| {
        list.iter().find(|f| f.id == id).map_or(0, |f| f.count)
    };

    // Text search inside the child folder: the tree still sees every match.
    let found = documents::facets(
        &pool,
        DocumentSearchInput {
            folder_id: Some(child.id.clone()),
            ..search_input(Some("gateway"))
        },
    )
    .await
    .unwrap();
    assert_eq!((found.total, found.unfiled), (3, 1));
    assert_eq!(
        (
            count(&found.folders, &root.id),
            count(&found.folders, &child.id)
        ),
        (1, 1)
    );
    assert_eq!(
        (count(&found.tags, "gateway"), count(&found.tags, "draft")),
        (1, 0)
    );
    assert_eq!(
        (count(&found.kinds, "note"), count(&found.kinds, "file")),
        (1, 0)
    );

    // Several tags narrow together; a facet's count is what choosing it returns.
    let both = DocumentSearchInput {
        tags: vec!["gateway".into(), "#Draft".into()],
        ..search_input(None)
    };
    let hits = documents::search(&pool, both).await.unwrap();
    assert_eq!(
        hits.items.iter().map(|i| &i.id).collect::<Vec<_>>(),
        [&ids[0]]
    );

    let all = documents::facets(&pool, search_input(None)).await.unwrap();
    assert_eq!(count(&all.extensions, "csv"), 1);
    let unfiled = documents::search(
        &pool,
        DocumentSearchInput {
            unfiled: true,
            extension: Some("csv".into()),
            ..search_input(None)
        },
    )
    .await
    .unwrap();
    assert_eq!(unfiled.total, 1);
}

// Library sync: changes made in the library folder outside the app (ADR 0016).

async fn sync_with(
    pool: &SqlitePool,
    workspace_id: &str,
    loose: &[&str],
    section: Option<&str>,
    settle: std::time::Duration,
) -> LibrarySyncSummary {
    library_sync::sync_library(
        pool,
        LibrarySyncInput {
            workspace_id: workspace_id.into(),
            loose: loose.iter().map(|name| (*name).to_owned()).collect(),
            section: section.map(str::to_owned),
        },
        &RuleCategorizer,
        settle,
        &no_progress,
    )
    .await
    .unwrap()
}

async fn sync(pool: &SqlitePool) -> LibrarySyncSummary {
    sync_with(pool, WS, &[], None, std::time::Duration::ZERO).await
}

fn sync_counts(s: &LibrarySyncSummary) -> [u32; 6] {
    [s.folders, s.added, s.updated, s.moved, s.missing, s.failed]
}

/// `Section/Folder/...` paths of every folder, sorted.
async fn folder_paths(pool: &SqlitePool, workspace_id: &str) -> Vec<String> {
    let rows = folders::load_folders(pool, workspace_id).await.unwrap();
    let mut paths: Vec<String> = rows
        .iter()
        .map(|f| folders::folder_dir(&rows, &f.id, "").unwrap())
        .collect();
    paths.sort();
    paths
}

#[tokio::test]
async fn sync_adds_a_copied_folder_structure_in_place() {
    let (pool, _source, library, _agent_state) = setup().await;
    let root = library.0.join("Library");
    let known = save_folder(&pool, "Payments", None, Some("subject"))
        .await
        .folder;
    write(&root, "Subjects/Payments/Gateway/fees.csv", "gateway,1");
    write(
        &root,
        "Subjects/Payments/overview.md",
        "Settlement overview",
    );
    write(
        &root,
        "Third-Party Services/Stripe/API/keys.txt",
        "rotation",
    );
    write(
        &root,
        "02-Specs-and-Requirements/Checkout/flow.txt",
        "checkout",
    );
    write(&root, "Subjects/Payments/.DS_Store", "x");
    std::fs::create_dir_all(root.join("Subjects/Onboarding/Week 1")).unwrap();

    let summary = sync(&pool).await;
    assert_eq!(sync_counts(&summary), [5, 4, 0, 0, 0, 0]);
    assert!(!summary.settling && summary.loose.is_empty());
    assert_eq!(
        folder_paths(&pool, WS).await,
        [
            "Subjects/Onboarding",
            "Subjects/Onboarding/Week 1",
            "Subjects/Payments",
            "Subjects/Payments/Gateway",
            "Third-Party Services/Stripe",
            "Third-Party Services/Stripe/API",
        ]
    );
    let overview = item_by_title(&pool, "overview").await;
    assert_eq!(overview.folder_id.as_deref(), Some(known.id.as_str()));
    // Files stay where they were put, under their own names.
    for path in [
        "Subjects/Payments/Gateway/fees.csv",
        "Subjects/Payments/overview.md",
        "Third-Party Services/Stripe/API/keys.txt",
        "02-Specs-and-Requirements/Checkout/flow.txt",
    ] {
        assert!(root.join(path).is_file(), "{path}");
    }
    let flow = item_by_title(&pool, "flow").await;
    assert_eq!(
        (flow.folder_id, flow.subfolder.as_str()),
        (None, "Checkout")
    );
    assert_eq!(
        (flow.category_source.as_str(), flow.needs_review),
        ("manual", false)
    );
    // Text and folder names are searchable.
    assert_eq!(titles(&pool, "rotation").await, ["keys"]);
    assert_eq!(titles(&pool, "stripe").await, ["keys"]);

    assert_eq!(sync_counts(&sync(&pool).await), [0; 6]);
}

#[tokio::test]
async fn sync_follows_edits_moves_and_renames_and_never_deletes() {
    let (pool, _source, library, _agent_state) = setup().await;
    let root = library.0.join("Library");
    write(&root, "Subjects/Payments/fees.txt", "old text");
    write(&root, "Subjects/Payments/draft.txt", "draft");
    sync(&pool).await;
    let folder = item_by_title(&pool, "fees").await.folder_id.unwrap();
    let plan = note(&pool, "Launch plan", Some(&folder)).await;
    let fees = item_by_title(&pool, "fees").await;
    documents::item_update(
        &pool,
        ItemUpdateInput {
            workspace_id: WS.into(),
            id: fees.id.clone(),
            tags: Some(vec!["money".into()]),
            ..Default::default()
        },
    )
    .await
    .unwrap();

    // Same size and replaced by a copy with an old modification time.
    let path = root.join("Subjects/Payments/fees.txt");
    write(&root, "Subjects/Payments/fees.txt", "new text");
    std::fs::File::options()
        .write(true)
        .open(&path)
        .unwrap()
        .set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_000_000))
        .unwrap();
    assert_eq!(sync_counts(&sync(&pool).await), [0, 0, 1, 0, 0, 0]);
    assert_eq!(titles(&pool, "new").await, ["fees"]);

    // Moved with a note's Markdown copy, one file renamed on the way.
    std::fs::create_dir_all(root.join("Subjects/Billing")).unwrap();
    std::fs::rename(&path, root.join("Subjects/Billing/fees 2027.txt")).unwrap();
    let note_path = plan.library_path.unwrap();
    let note_name = note_path.rsplit('/').next().unwrap();
    std::fs::rename(
        root.join(&note_path),
        root.join("Subjects/Billing").join(note_name),
    )
    .unwrap();
    assert_eq!(sync_counts(&sync(&pool).await), [1, 0, 0, 2, 0, 0]);
    let moved = item_by_title(&pool, "fees 2027").await;
    assert_eq!(
        (&moved.id, moved.ref_no, &moved.tags),
        (&fees.id, fees.ref_no, &vec!["money".to_owned()])
    );
    assert_ne!(moved.folder_id, fees.folder_id);
    let plan_now = item_by_title(&pool, "Launch plan").await;
    assert_eq!((plan_now.id, plan_now.kind.as_str()), (plan.id, "note"));
    assert_eq!(plan_now.folder_id, moved.folder_id);

    // A deleted file is reported; its document stays.
    std::fs::remove_file(root.join("Subjects/Payments/draft.txt")).unwrap();
    assert_eq!(sync_counts(&sync(&pool).await), [0, 0, 0, 0, 1, 0]);
    item_by_title(&pool, "draft").await;
}

#[tokio::test]
async fn sync_keeps_folders_renamed_or_moved_on_disk() {
    let (pool, _source, library, _agent_state) = setup().await;
    let root = library.0.join("Library");
    write(
        &root,
        "Subjects/02-Specs/Checkout/flow.txt",
        "checkout flow",
    );
    write(&root, "Subjects/02-Specs/Checkout/API/keys.txt", "rotation");
    std::fs::create_dir_all(root.join("Subjects/02-Specs/Drafts")).unwrap();
    sync(&pool).await;
    let rows = folders::load_folders(&pool, WS).await.unwrap();
    let id_of = |title: &str| rows.iter().find(|f| f.title == title).unwrap().id.clone();
    let specs = id_of("02-Specs");
    let plan = note(&pool, "Launch plan", Some(&id_of("Checkout"))).await;
    sqlx::query("UPDATE document_folders SET description = 'What we build' WHERE id = ?")
        .bind(&specs)
        .execute(&pool)
        .await
        .unwrap();
    let mut before: Vec<String> = rows.iter().map(|f| f.id.clone()).collect();
    before.sort();

    // Renamed: the same folders, the empty one included.
    std::fs::rename(root.join("Subjects/02-Specs"), root.join("Subjects/Specs")).unwrap();
    assert_eq!(sync_counts(&sync(&pool).await), [0, 0, 0, 3, 0, 0]);
    assert_eq!(
        folder_paths(&pool, WS).await,
        [
            "Subjects/Specs",
            "Subjects/Specs/Checkout",
            "Subjects/Specs/Checkout/API",
            "Subjects/Specs/Drafts",
        ]
    );
    let rows = folders::load_folders(&pool, WS).await.unwrap();
    let mut after: Vec<String> = rows.iter().map(|f| f.id.clone()).collect();
    after.sort();
    assert_eq!(after, before);
    let renamed = rows.iter().find(|f| f.id == specs).unwrap();
    assert_eq!(
        (renamed.title.as_str(), renamed.description.as_str()),
        ("Specs", "What we build")
    );
    let plan_now = item_by_title(&pool, "Launch plan").await;
    assert_eq!((plan_now.id, plan_now.folder_id), (plan.id, plan.folder_id));

    // Moved to another section, below a folder that is new.
    std::fs::create_dir_all(root.join("Third-Party Services/Vendor")).unwrap();
    std::fs::rename(
        root.join("Subjects/Specs"),
        root.join("Third-Party Services/Vendor/Specs"),
    )
    .unwrap();
    assert_eq!(sync_counts(&sync(&pool).await), [1, 0, 0, 3, 0, 0]);
    let rows = folders::load_folders(&pool, WS).await.unwrap();
    assert_eq!(
        folders::folder_dir(&rows, &specs, "").as_deref(),
        Some("Third-Party Services/Vendor/Specs")
    );
    assert_eq!(
        crate::application::documents::library_folder_path(&pool, WS, Some(&specs), None)
            .await
            .unwrap(),
        root.join("Third-Party Services/Vendor/Specs")
    );
    assert_eq!(
        crate::application::documents::library_folder_path(&pool, WS, None, Some("third_party"))
            .await
            .unwrap(),
        root.join("Third-Party Services")
    );
    assert_eq!(rows.len(), before.len() + 1);
    // Documents are found by the new folder names.
    assert_eq!(titles(&pool, "vendor").await.len(), 3);
    assert_eq!(sync_counts(&sync(&pool).await), [0; 6]);
}

#[tokio::test]
async fn sync_follows_a_folder_and_its_sub_folder_that_changed_places() {
    let (pool, _source, library, _agent_state) = setup().await;
    let root = library.0.join("Library");
    let outer = save_folder(&pool, "Q1: plans", None, Some("subject")).await;
    let outer_dir = root.join("Subjects").join(&outer.folder.folder_name);
    std::fs::create_dir_all(outer_dir.join("Inner")).unwrap();
    std::fs::write(outer_dir.join("a.txt"), "alpha").unwrap();
    std::fs::write(outer_dir.join("Inner/b.txt"), "beta").unwrap();
    sync(&pool).await;
    let inner = item_by_title(&pool, "b").await.folder_id.unwrap();

    // The sub-folder went up under a new name, its old parent went below it.
    std::fs::rename(outer_dir.join("Inner"), root.join("Subjects/Top")).unwrap();
    let below = root.join("Subjects/Top").join(&outer.folder.folder_name);
    std::fs::rename(&outer_dir, below).unwrap();
    assert_eq!(sync_counts(&sync(&pool).await), [0, 0, 0, 2, 0, 0]);
    let rows = folders::load_folders(&pool, WS).await.unwrap();
    assert_eq!(rows.len(), 2);
    let row = |id: &str| rows.iter().find(|f| f.id == id).unwrap();
    assert_eq!(
        (row(&inner).title.as_str(), &row(&inner).parent_id),
        ("Top", &None)
    );
    // Only moved, so the title the user wrote stays.
    let outer = row(&outer.folder.id);
    assert_eq!(
        (outer.title.as_str(), &outer.parent_id),
        ("Q1: plans", &Some(inner))
    );
    assert_eq!(sync_counts(&sync(&pool).await), [0; 6]);
}

#[tokio::test]
async fn sync_does_not_take_another_folder_for_a_renamed_one() {
    let (pool, _source, library, _agent_state) = setup().await;
    let root = library.0.join("Library");
    for name in ["one", "two", "three"] {
        write(&root, &format!("Subjects/Old/{name}.txt"), name);
    }
    sync(&pool).await;
    let old = item_by_title(&pool, "one").await.folder_id.unwrap();

    // Most of it was deleted and a single file went to a new folder, next to a
    // file that only has the same name as a deleted one.
    write(&root, "Subjects/New/two.txt", "something else");
    std::fs::rename(
        root.join("Subjects/Old/one.txt"),
        root.join("Subjects/New/one.txt"),
    )
    .unwrap();
    std::fs::remove_dir_all(root.join("Subjects/Old")).unwrap();
    assert_eq!(sync_counts(&sync(&pool).await), [1, 1, 0, 1, 2, 0]);
    assert_eq!(
        folder_paths(&pool, WS).await,
        ["Subjects/New", "Subjects/Old"]
    );
    assert_ne!(item_by_title(&pool, "one").await.folder_id, Some(old));
}

#[tokio::test]
async fn sync_waits_for_a_copy_in_progress() {
    let (pool, _source, library, _agent_state) = setup().await;
    let root = library.0.join("Library");
    write(&root, "Subjects/Payments/fees.txt", "fees");
    write(&root, "Legal/contract.txt", "contract");
    let hour = std::time::Duration::from_secs(3600);
    let summary = sync_with(&pool, WS, &["Legal"], Some("subject"), hour).await;
    assert!(summary.settling && summary.loose.is_empty());
    assert_eq!(sync_counts(&summary), [0; 6]);
    assert!(root.join("Legal/contract.txt").is_file());
    assert!(folder_paths(&pool, WS).await.is_empty());
}

#[tokio::test]
async fn loose_library_entries_move_only_into_the_section_the_user_picks() {
    let (pool, _source, library, _agent_state) = setup().await;
    let root = library.0.join("Library");
    save_folder(&pool, "Stripe", None, Some("third_party")).await;
    write(&root, "Third-Party Services/Stripe/keys.txt", "first");
    write(&root, "Stripe/keys.txt", "second");
    write(&root, "Stripe/API/hooks.txt", "hooks");
    write(&root, "Stripe/.DS_Store", "x");
    write(&root, "Private/diary.txt", "diary");
    write(&root, "budget report.txt", "budget report");

    let summary = sync(&pool).await;
    assert_eq!(summary.loose, ["Private", "Stripe", "budget report.txt"]);
    assert_eq!(sync_counts(&summary), [0, 1, 0, 0, 0, 0]);

    let picked = ["Stripe", "budget report.txt", "../outside", "Subjects"];
    let zero = std::time::Duration::ZERO;
    let summary = sync_with(&pool, WS, &picked, Some("third_party"), zero).await;
    assert_eq!(summary.loose, ["Private"]);
    assert_eq!(sync_counts(&summary), [1, 3, 0, 0, 0, 0]);
    let read = |path: &str| std::fs::read_to_string(root.join(path)).unwrap();
    assert_eq!(read("Third-Party Services/Stripe/keys.txt"), "first");
    assert_eq!(read("Third-Party Services/Stripe/keys (2).txt"), "second");
    assert_eq!(read("Third-Party Services/Stripe/API/hooks.txt"), "hooks");
    assert_eq!(read("Private/diary.txt"), "diary");
    assert!(!root.join("Stripe").exists());
    // A single file has no folder, so it is sorted like any unfiled document.
    let budget = item_by_title(&pool, "budget report").await;
    assert_eq!(budget.folder_id, None);
    assert_eq!(
        budget.library_path.as_deref(),
        Some("05-Reports-and-Data/budget report.txt")
    );
}

#[tokio::test]
async fn sync_leaves_the_documents_of_another_workspace_alone() {
    let (pool, _source, library, _agent_state) = setup().await;
    let root = library.0.join("Library");
    sqlx::query("INSERT INTO workspaces (id, name, timezone, created_at) VALUES ('other', 'Other', 'UTC', '2026-01-01T00:00:00Z')")
        .execute(&pool)
        .await
        .unwrap();
    write(&root, "Subjects/Payments/fees.txt", "fees");
    sync(&pool).await;
    documents::library_set(
        &pool,
        LibrarySetInput {
            workspace_id: "other".into(),
            path: root.to_string_lossy().into_owned(),
        },
    )
    .await
    .unwrap();
    write(&root, "Subjects/Payments/new.txt", "new");
    let zero = std::time::Duration::ZERO;
    let summary = sync_with(&pool, "other", &[], None, zero).await;
    assert_eq!(sync_counts(&summary), [0; 6]);
    assert!(folder_paths(&pool, "other").await.is_empty());
    assert_eq!(sync_counts(&sync(&pool).await), [0, 1, 0, 0, 0, 0]);
}

#[tokio::test]
async fn sync_does_not_bring_back_folders_removed_in_the_app() {
    let (pool, _source, library, _agent_state) = setup().await;
    let root = library.0.join("Library");
    let old = save_folder(&pool, "Old", None, Some("subject"))
        .await
        .folder;
    let item = note(&pool, "Plan", Some(&old.id)).await;
    // Finder leaves this behind in every folder that was opened.
    write(&root, "Subjects/Old/.DS_Store", "x");
    folders::folder_delete(&pool, WS, &old.id).await.unwrap();
    assert!(!root.join("Subjects/Old").exists());
    assert_eq!(sync_counts(&sync(&pool).await), [0; 6]);
    assert!(folder_paths(&pool, WS).await.is_empty());
    assert_eq!(item_by_title(&pool, "Plan").await.id, item.id);
}

#[tokio::test]
async fn sync_recognizes_other_spellings_of_the_same_name() {
    let (pool, _source, library, _agent_state) = setup().await;
    let root = library.0.join("Library");
    // "Résumé" composed in the app; decomposed on disk, as some disks store it.
    let composed = "R\u{e9}sum\u{e9}";
    let decomposed = "Re\u{301}sume\u{301}";
    write(&root, &format!("Subjects/{decomposed}/a.txt"), "a");
    if !root.join("Subjects").join(composed).exists() {
        return; // This disk treats the two spellings as different names.
    }
    save_folder(&pool, composed, None, Some("subject")).await;
    assert_eq!(sync_counts(&sync(&pool).await), [0, 1, 0, 0, 0, 0]);
    assert_eq!(folder_paths(&pool, WS).await.len(), 1);
    assert_eq!(sync_counts(&sync(&pool).await), [0; 6]);
    assert!(root.join("Subjects").join(composed).join("a.txt").is_file());
}

// Markdown editing (ADR 0019)
// ----------------------------------------------------------------------------

async fn save_markdown(
    pool: &SqlitePool,
    id: &str,
    text: &str,
    revision: &str,
) -> Result<documents::DocumentDetail, AppError> {
    documents::markdown::save(
        pool,
        documents::markdown::MarkdownSaveInput {
            workspace_id: WS.into(),
            id: id.into(),
            text: text.into(),
            revision: revision.into(),
        },
    )
    .await
}

#[tokio::test]
async fn an_edited_markdown_file_is_saved_indexed_and_never_overwritten() {
    let (pool, source, library, _agent) = setup().await;
    write(
        &source.0,
        "guide.md",
        "# Guide\r\n\r\n- one\r\n    - nested",
    );
    write(&source.0, "plain.txt", "not markdown");
    run_scan(&pool).await;
    let guide = item_by_title(&pool, "guide").await;
    let path = library
        .0
        .join("Library")
        .join(guide.library_path.as_deref().unwrap());

    // The whole text, with its indentation.
    let file = documents::markdown::read(&pool, WS, &guide.id)
        .await
        .unwrap();
    assert_eq!(file.text, "# Guide\n\n- one\n    - nested");

    let saved = save_markdown(&pool, &guide.id, "# راهنما\n\nzebra", &file.revision)
        .await
        .unwrap();
    assert!(saved.extracted_text.unwrap().contains("zebra"));
    assert_eq!(
        std::fs::read_to_string(&path).unwrap(),
        "# راهنما\r\n\r\nzebra"
    );
    // The original in the source folder is untouched.
    assert!(std::fs::read_to_string(source.0.join("guide.md"))
        .unwrap()
        .contains("nested"));
    let hits = documents::search(&pool, search_input(Some("zebra")))
        .await
        .unwrap();
    assert_eq!(hits.total, 1);

    // The first revision is out of date now.
    let stale = save_markdown(&pool, &guide.id, "lost", &file.revision).await;
    assert_eq!(
        stale.unwrap_err().to_string(),
        AppError::invalid("errors.invalid.documentChangedOnDisk").to_string()
    );

    // A changed source becomes a document of its own; the edit stays.
    std::thread::sleep(std::time::Duration::from_millis(20));
    write(&source.0, "guide.md", "# Guide, second edition");
    let summary = run_scan(&pool).await;
    assert_eq!((summary.added, summary.updated), (1, 0));
    assert_eq!(
        std::fs::read_to_string(&path).unwrap(),
        "# راهنما\r\n\r\nzebra"
    );

    let plain = item_by_title(&pool, "plain").await;
    assert!(documents::markdown::read(&pool, WS, &plain.id)
        .await
        .is_err());
}

#[tokio::test]
async fn markdown_that_is_not_utf8_is_not_edited() {
    let (pool, source, _library, _agent) = setup().await;
    std::fs::write(source.0.join("legacy.md"), [0x23, 0x20, 0xe3, 0xe1]).unwrap();
    run_scan(&pool).await;
    let legacy = item_by_title(&pool, "legacy").await;
    let error = documents::markdown::read(&pool, WS, &legacy.id)
        .await
        .unwrap_err();
    assert_eq!(
        error.to_string(),
        AppError::invalid("errors.invalid.documentNotUtf8").to_string()
    );
}

#[tokio::test]
async fn a_recording_becomes_a_note_in_the_chosen_folder() {
    use documents::folders::{self, FolderSaveInput};
    use documents::recordings::{self, RecordingsFolderInput};
    let (pool, _source, library, _guard) = setup().await;
    let choose = |folder_id: &str| RecordingsFolderInput {
        workspace_id: WS.into(),
        folder_id: folder_id.into(),
    };
    let missing = recordings::create(&pool, WS, "Talk".into()).await;
    assert!(
        matches!(missing, Err(error) if format!("{error:?}").contains("recordingsFolderMissing"))
    );
    assert!(recordings::folder_set(&pool, choose("nope")).await.is_err());

    let folder = folders::folder_save(
        &pool,
        FolderSaveInput {
            workspace_id: WS.into(),
            id: None,
            title: "Talks".into(),
            description: None,
            parent_id: None,
            section: Some("subject".into()),
            sort_order: None,
        },
    )
    .await
    .unwrap()
    .folder;
    let settings = recordings::folder_set(&pool, choose(&folder.id))
        .await
        .unwrap();
    assert_eq!(settings.recordings_folder_id, Some(folder.id.clone()));

    let id = recordings::create(&pool, WS, "Recording 29 Dec, 13:05".into())
        .await
        .unwrap();
    for paragraphs in [
        vec!["**00:00:07 Meeting:** Pineapple.".to_owned()],
        vec!["**00:00:05 Mic:** Status?".to_owned()],
    ] {
        recordings::append(&pool, WS, &id, paragraphs)
            .await
            .unwrap();
    }
    recordings::finish(&pool, WS, &id).await.unwrap();
    let saved = documents::item_get(&pool, WS, &id).await.unwrap();
    assert_eq!(saved.item.folder_id, Some(folder.id.clone()));
    let path = library
        .0
        .join("Library")
        .join(saved.item.library_path.as_deref().unwrap());
    let text = std::fs::read_to_string(&path).unwrap();
    assert!(
        text.ends_with("**00:00:05 Mic:** Status?\n\n**00:00:07 Meeting:** Pineapple.\n"),
        "{text}"
    );
    let found = documents::search(&pool, search_input(Some("pineapple")))
        .await
        .unwrap();
    assert_eq!(found.items.len(), 1);

    // Nothing was said: neither the document nor its file stays.
    let silent = recordings::create(&pool, WS, "Silence".into())
        .await
        .unwrap();
    let file = documents::item_get(&pool, WS, &silent)
        .await
        .unwrap()
        .item
        .library_path
        .unwrap();
    recordings::finish(&pool, WS, &silent).await.unwrap();
    assert!(documents::item_get(&pool, WS, &silent).await.is_err());
    assert!(!library.0.join("Library").join(file).exists());

    // Without its folder, the next recording asks for one again.
    folders::folder_delete(&pool, WS, &folder.id).await.unwrap();
    let settings = documents::settings_get(&pool, WS).await.unwrap();
    assert_eq!(settings.recordings_folder_id, None);
}
