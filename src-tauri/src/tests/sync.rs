use super::support::temp_pool;
use crate::domain::sync::{SyncBatch, SyncDeltaRecord, SyncOperation};
use crate::infrastructure::crypto::generate_random_key;
use crate::infrastructure::sync::{
    apply_remote_batch, collect_unsynced_batch, decrypt_sync_batch, encode_hex, encrypt_sync_batch,
    ensure_device_identity, ensure_peer_push_cursor, get_p2p_identity, get_peer_secret,
    get_relay_credentials, is_sealed_secret, list_pending_pairing_secrets, open_secret,
    pending_changes_count, prune_synced_changelog, save_pending_pairing_secret, save_relay_config,
    seal_legacy_sync_secrets, update_peer_sync_progress, upsert_peer,
};

#[tokio::test]
async fn delta_capture_deduplicates_and_applies_with_lww_and_no_echo() {
    let pool_a = temp_pool().await;
    let pool_b = temp_pool().await;

    let dev_a = ensure_device_identity(&pool_a, "Laptop").await.unwrap();
    let dev_b = ensure_device_identity(&pool_b, "Android").await.unwrap();
    assert_ne!(dev_a.device_id, dev_b.device_id);

    // Mutate workspace twice on device A -> should deduplicate into 1 upsert record
    sqlx::query(
        "INSERT INTO workspaces (id, name, timezone, created_at)
         VALUES ('ws-1', 'Alpha', 'UTC', '2026-11-30T00:00:00Z')",
    )
    .execute(&pool_a)
    .await
    .unwrap();
    sqlx::query("UPDATE workspaces SET name = 'Alpha Updated' WHERE id = 'ws-1'")
        .execute(&pool_a)
        .await
        .unwrap();

    assert_eq!(pending_changes_count(&pool_a).await.unwrap(), 2);

    let batch = collect_unsynced_batch(&pool_a, 0, 100).await.unwrap();
    assert_eq!(batch.records.len(), 1);
    assert_eq!(batch.records[0].table_name, "workspaces");
    assert_eq!(batch.records[0].operation, SyncOperation::Upsert);
    assert_eq!(
        batch.records[0].payload.as_ref().unwrap()["name"],
        "Alpha Updated"
    );

    // Encrypt and decrypt round-trip
    let key = generate_random_key().unwrap();
    let encrypted = encrypt_sync_batch(&batch, &key).unwrap();
    let decrypted = decrypt_sync_batch(&encrypted, &key).unwrap();

    // Apply on device B
    let report = apply_remote_batch(&pool_b, &decrypted).await.unwrap();
    assert_eq!(report.applied_upserts, 1);
    assert_eq!(report.skipped_older, 0);

    // Verify no echo into device B's changelog
    assert_eq!(pending_changes_count(&pool_b).await.unwrap(), 0);

    let ws_name: String = sqlx::query_scalar("SELECT name FROM workspaces WHERE id = 'ws-1'")
        .fetch_one(&pool_b)
        .await
        .unwrap();
    assert_eq!(ws_name, "Alpha Updated");

    // Older HLC record from another device must be skipped (LWW)
    let older_batch = SyncBatch {
        source_device_id: "stale-dev".to_string(),
        source_device_name: "Old Phone".to_string(),
        source_platform: "android".to_string(),
        max_seq: 1,
        created_at: "2026-01-01T00:00:00Z".to_string(),
        schema_version: 0,
        records: vec![SyncDeltaRecord {
            seq: 1,
            event_id: "evt-old".to_string(),
            origin_device_id: "stale-dev".to_string(),
            table_name: "workspaces".to_string(),
            row_id: "ws-1".to_string(),
            operation: SyncOperation::Upsert,
            payload: Some(serde_json::json!({
                "id": "ws-1",
                "name": "Stale Name",
                "color": "#0d9488",
                "timezone": "UTC",
                "created_at": "2026-01-01T00:00:00Z",
                "updated_at": "2026-01-01T00:00:00Z"
            })),
            hlc_utc: "2020-01-01T00:00:00.000Z".to_string(),
        }],
    };
    let stale_report = apply_remote_batch(&pool_b, &older_batch).await.unwrap();
    assert_eq!(stale_report.skipped_older, 1);
    assert_eq!(stale_report.applied_upserts, 0);

    // With no paired peer left to wait for, clearing empties device A's queue
    prune_synced_changelog(&pool_a).await.unwrap();
    assert_eq!(pending_changes_count(&pool_a).await.unwrap(), 0);
}

#[tokio::test]
async fn pairing_bundle_round_trip_and_revoke_work_offline() {
    use std::sync::Arc;
    use tokio::sync::RwLock;

    let pool_a = temp_pool().await;
    let pool_b = temp_pool().await;

    ensure_device_identity(&pool_a, "MacBook").await.unwrap();
    ensure_device_identity(&pool_b, "Pixel").await.unwrap();

    let rt_a = Arc::new(RwLock::new(
        crate::infrastructure::sync_transport::SyncRuntimeState::default(),
    ));
    let rt_b = Arc::new(RwLock::new(
        crate::infrastructure::sync_transport::SyncRuntimeState::default(),
    ));

    let code = crate::application::sync::create_pairing_bundle(&pool_a, &rt_a)
        .await
        .unwrap();
    assert!(code.starts_with("TPSYNC1:"));

    // Self-pairing must be rejected
    assert!(
        crate::application::sync::accept_pairing_bundle(&pool_a, &code)
            .await
            .is_err()
    );

    // Device B reads the code; nothing is stored until A confirms it.
    let bundle = crate::application::sync::accept_pairing_bundle(&pool_b, &code)
        .await
        .unwrap();
    assert!(crate::application::sync::list_sync_peers(&pool_b, &rt_b)
        .await
        .unwrap()
        .is_empty());
    upsert_peer(
        &pool_b,
        &bundle.device_id,
        &bundle.device_name,
        &bundle.platform,
        &bundle.shared_secret_hex,
        None,
        None,
    )
    .await
    .unwrap();
    let peers_b = crate::application::sync::list_sync_peers(&pool_b, &rt_b)
        .await
        .unwrap();
    assert_eq!(peers_b.len(), 1);
    assert_eq!(peers_b[0].peer_name, "MacBook");

    // Revoke removes peer from active list
    crate::application::sync::revoke_sync_peer(&pool_b, &bundle.device_id)
        .await
        .unwrap();
    let peers_after = crate::application::sync::list_sync_peers(&pool_b, &rt_b)
        .await
        .unwrap();
    assert!(peers_after.is_empty());
}

#[tokio::test]
async fn end_to_end_lan_pairing_preview_and_sync_work_across_restart() {
    use std::sync::Arc;
    use tokio::sync::{Notify, RwLock};

    let pool_desktop = temp_pool().await;
    let pool_android = temp_pool().await;

    ensure_device_identity(&pool_desktop, "MacBook")
        .await
        .unwrap();
    ensure_device_identity(&pool_android, "Pixel")
        .await
        .unwrap();

    // Seed pre-existing workspace on desktop
    sqlx::query(
        "INSERT INTO workspaces (id, name, timezone, created_at)
         VALUES ('ws-desk', 'Engineering', 'UTC', '2026-11-30T00:00:00Z')",
    )
    .execute(&pool_desktop)
    .await
    .unwrap();

    let rt_desktop = Arc::new(RwLock::new(
        crate::infrastructure::sync_transport::SyncRuntimeState::default(),
    ));
    let notify_desktop = Arc::new(Notify::new());
    crate::infrastructure::sync_transport::start_lan_sync_services(
        pool_desktop.clone(),
        rt_desktop.clone(),
        notify_desktop,
        Arc::new(|| {}),
    )
    .await;

    let port = rt_desktop.read().await.lan_port.unwrap();
    let mut bundle_code =
        crate::application::sync::create_pairing_bundle(&pool_desktop, &rt_desktop)
            .await
            .unwrap();

    // Pending codes live in the database, so they survive a desktop restart.
    {
        let mut rt = rt_desktop.write().await;
        rt.local_ip = Some("127.0.0.1".to_string());
    }
    // Re-create bundle or override lan_url to 127.0.0.1:port for localhost test
    let raw_json = {
        use base64::Engine as _;
        let b64 = bundle_code.strip_prefix("TPSYNC1:").unwrap();
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(b64)
            .unwrap();
        let mut b: crate::domain::sync::SyncPairingBundle = serde_json::from_slice(&bytes).unwrap();
        b.lan_url = Some(format!("http://127.0.0.1:{port}"));
        b.lan_urls = vec![format!("http://127.0.0.1:{port}")];
        let j = serde_json::to_vec(&b).unwrap();
        format!(
            "TPSYNC1:{}",
            base64::engine::general_purpose::STANDARD.encode(j)
        )
    };
    bundle_code = raw_json;

    let rt_android = Arc::new(RwLock::new(
        crate::infrastructure::sync_transport::SyncRuntimeState::default(),
    ));
    let client = reqwest::Client::new();

    let bundle = crate::application::sync::accept_pairing_bundle(&pool_android, &bundle_code)
        .await
        .unwrap();
    crate::application::sync::complete_lan_pairing(&client, &pool_android, &rt_android, &bundle)
        .await
        .unwrap();

    // Preview must succeed without 403 and announce desktop's workspace
    let preview = crate::application::sync::preview_peer_sync(
        &client,
        &pool_android,
        &rt_android,
        &bundle.device_id,
    )
    .await
    .unwrap();
    assert_eq!(preview.workspaces.len(), 1);
    assert_eq!(preview.workspaces[0].name, "Engineering");

    // Desktop must also now have Android in its peers list
    let desktop_peers = crate::application::sync::list_sync_peers(&pool_desktop, &rt_desktop)
        .await
        .unwrap();
    assert_eq!(desktop_peers.len(), 1);

    // Run sync cycle and verify workspace is transferred to Android
    let applied = crate::application::sync::run_sync_cycle(&pool_android, &client, &rt_android)
        .await
        .unwrap();
    assert!(applied);

    let ws_name: String = sqlx::query_scalar("SELECT name FROM workspaces WHERE id = 'ws-desk'")
        .fetch_one(&pool_android)
        .await
        .unwrap();
    assert_eq!(ws_name, "Engineering");

    // After a successful sync both queues are cleared: the final round
    // acknowledges what Android received so the desktop can clear its queue.
    assert_eq!(changelog_len(&pool_desktop).await, 0);
    assert_eq!(changelog_len(&pool_android).await, 0);
    assert_eq!(pending_changes_count(&pool_desktop).await.unwrap(), 0);
}

#[tokio::test]
async fn apply_remote_batch_handles_out_of_order_jira_foreign_keys_cleanly() {
    let pool = temp_pool().await;
    ensure_device_identity(&pool, "Android").await.unwrap();

    // Seed workspace, template, task
    sqlx::query(
        "INSERT INTO workspaces (id, name, timezone, created_at)
         VALUES ('w1', 'Core', 'UTC', '2026-11-30T00:00:00Z')",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO task_templates (id, workspace_id, name, recurrence_type, created_at)
         VALUES ('tt1', 'w1', 'Task', 'one_time', '2026-11-30T00:00:00Z')",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO task_instances (id, workspace_id, template_id, original_due_at, due_at, created_at)
         VALUES ('ti1', 'w1', 'tt1', '2026-11-30T00:00:00Z', '2026-11-30T00:00:00Z', '2026-11-30T00:00:00Z')",
    )
    .execute(&pool)
    .await
    .unwrap();

    // Batch 1 arrives with task_jira_links BEFORE jira_issues / jira_connections
    let batch1 = SyncBatch {
        source_device_id: "desk".to_string(),
        source_device_name: "Mac".to_string(),
        source_platform: "macos".to_string(),
        max_seq: 1,
        created_at: "2026-11-30T00:00:00Z".to_string(),
        schema_version: 0,
        records: vec![SyncDeltaRecord {
            seq: 1,
            event_id: "e1".to_string(),
            origin_device_id: "desk".to_string(),
            table_name: "task_jira_links".to_string(),
            row_id: "tjl1".to_string(),
            operation: SyncOperation::Upsert,
            payload: Some(serde_json::json!({
                "id": "tjl1",
                "workspace_id": "w1",
                "task_instance_id": "ti1",
                "jira_issue_id": "ji1",
                "note": null,
                "created_at": "2026-11-30T00:00:00Z"
            })),
            hlc_utc: "2026-11-30T00:00:00.000Z".to_string(),
        }],
    };
    let rep1 = apply_remote_batch(&pool, &batch1).await.unwrap();
    assert_eq!(rep1.applied_upserts, 1);

    // Batch 2 arrives with jira_connections + jira_issues
    let batch2 = SyncBatch {
        source_device_id: "desk".to_string(),
        source_device_name: "Mac".to_string(),
        source_platform: "macos".to_string(),
        max_seq: 3,
        created_at: "2026-11-30T00:01:00Z".to_string(),
        schema_version: 0,
        records: vec![
            SyncDeltaRecord {
                seq: 2,
                event_id: "e2".to_string(),
                origin_device_id: "desk".to_string(),
                table_name: "jira_connections".to_string(),
                row_id: "jc1".to_string(),
                operation: SyncOperation::Upsert,
                payload: Some(serde_json::json!({
                    "id": "jc1",
                    "workspace_id": "w1",
                    "name": "Jira",
                    "base_url": "https://jira.example.com",
                    "credential_ref": "cred-1",
                    "auth_type": "pat",
                    "api_version": "2",
                    "selected_project_key": null,
                    "enabled": 1,
                    "created_at": "2026-11-30T00:00:00Z",
                    "updated_at": "2026-11-30T00:00:00Z"
                })),
                hlc_utc: "2026-11-30T00:00:01.000Z".to_string(),
            },
            SyncDeltaRecord {
                seq: 3,
                event_id: "e3".to_string(),
                origin_device_id: "desk".to_string(),
                table_name: "jira_issues".to_string(),
                row_id: "ji1".to_string(),
                operation: SyncOperation::Upsert,
                payload: Some(serde_json::json!({
                    "id": "ji1",
                    "connection_id": "jc1",
                    "jira_issue_id": "1001",
                    "issue_key": "CORE-1",
                    "project_key": "CORE",
                    "summary": "Sync test",
                    "status": "Open",
                    "issue_type": "Task",
                    "assignee_jira_user_id": null,
                    "parent_issue_key": null,
                    "labels_json": "[]",
                    "jira_updated_at": null,
                    "created_at": "2026-11-30T00:00:00Z",
                    "updated_at": "2026-11-30T00:00:00Z"
                })),
                hlc_utc: "2026-11-30T00:00:02.000Z".to_string(),
            },
        ],
    };
    let rep2 = apply_remote_batch(&pool, &batch2).await.unwrap();
    assert_eq!(rep2.applied_upserts, 2);

    let fk_rows = sqlx::query("PRAGMA foreign_key_check")
        .fetch_all(&pool)
        .await
        .unwrap();
    assert!(fk_rows.is_empty());
}

#[tokio::test]
async fn p2p_identity_persists_mode_and_survives_restart() {
    use std::sync::Arc;
    use tokio::sync::RwLock;

    let pool = temp_pool().await;
    let first = ensure_device_identity(&pool, "Laptop").await.unwrap();
    let second = ensure_device_identity(&pool, "Laptop").await.unwrap();

    assert!(first.p2p_endpoint_id.is_some());
    assert_eq!(first.p2p_endpoint_id, second.p2p_endpoint_id);
    assert_eq!(
        first.p2p_mode,
        crate::domain::sync::SyncP2pMode::DirectWithRelayFallback
    );

    let rt = Arc::new(RwLock::new(
        crate::infrastructure::sync_transport::SyncRuntimeState::default(),
    ));
    crate::application::sync::save_p2p_configuration(
        &pool,
        &rt,
        crate::domain::sync::SyncP2pConfigInput {
            p2p_mode: crate::domain::sync::SyncP2pMode::DirectOnly,
        },
    )
    .await
    .unwrap();
    let snap = crate::application::sync::get_sync_status(&pool, &rt)
        .await
        .unwrap();
    assert_eq!(
        snap.device.p2p_mode,
        crate::domain::sync::SyncP2pMode::DirectOnly
    );

    crate::application::sync::save_p2p_configuration(
        &pool,
        &rt,
        crate::domain::sync::SyncP2pConfigInput {
            p2p_mode: crate::domain::sync::SyncP2pMode::Disabled,
        },
    )
    .await
    .unwrap();
    let snap2 = crate::application::sync::get_sync_status(&pool, &rt)
        .await
        .unwrap();
    assert_eq!(
        snap2.device.p2p_mode,
        crate::domain::sync::SyncP2pMode::Disabled
    );
}

#[tokio::test]
async fn end_to_end_offline_iroh_p2p_pairing_preview_and_bidirectional_sync() {
    use std::sync::Arc;
    use tokio::sync::{Notify, RwLock};

    let pool_desktop = temp_pool().await;
    let pool_android = temp_pool().await;

    ensure_device_identity(&pool_desktop, "MacBook")
        .await
        .unwrap();
    ensure_device_identity(&pool_android, "Pixel")
        .await
        .unwrap();

    sqlx::query(
        "INSERT INTO workspaces (id, name, timezone, created_at)
         VALUES ('ws-p2p-1', 'Remote Ops', 'UTC', '2026-11-30T10:00:00Z')",
    )
    .execute(&pool_desktop)
    .await
    .unwrap();

    let (sk_desktop, _) = crate::infrastructure::sync::get_p2p_identity(&pool_desktop)
        .await
        .unwrap();
    let (sk_android, _) = crate::infrastructure::sync::get_p2p_identity(&pool_android)
        .await
        .unwrap();

    let ep_desktop =
        crate::infrastructure::sync_p2p::bind_offline_test_p2p_endpoint(sk_desktop.clone())
            .await
            .unwrap();
    let ep_android =
        crate::infrastructure::sync_p2p::bind_offline_test_p2p_endpoint(sk_android.clone())
            .await
            .unwrap();

    let rt_desktop = Arc::new(RwLock::new(
        crate::infrastructure::sync_transport::SyncRuntimeState {
            p2p_endpoint_id: Some(ep_desktop.id().to_string()),
            p2p_mode: crate::domain::sync::SyncP2pMode::DirectOnly,
            p2p_endpoint: Some(ep_desktop.clone()),
            ..Default::default()
        },
    ));
    let rt_android = Arc::new(RwLock::new(
        crate::infrastructure::sync_transport::SyncRuntimeState {
            p2p_endpoint_id: Some(ep_android.id().to_string()),
            p2p_mode: crate::domain::sync::SyncP2pMode::DirectOnly,
            p2p_endpoint: Some(ep_android.clone()),
            ..Default::default()
        },
    ));

    let notify_desktop = Arc::new(Notify::new());
    crate::infrastructure::sync_p2p::spawn_p2p_accept_loop(
        ep_desktop.clone(),
        pool_desktop.clone(),
        rt_desktop.clone(),
        notify_desktop,
        Arc::new(|| {}),
    );

    // Generate pairing bundle on desktop and strip LAN URLs so pairing & sync must use iroh P2P
    let raw_code = crate::application::sync::create_pairing_bundle(&pool_desktop, &rt_desktop)
        .await
        .unwrap();
    let p2p_only_code = {
        use base64::Engine as _;
        let b64 = raw_code.strip_prefix("TPSYNC1:").unwrap();
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(b64)
            .unwrap();
        let mut bundle: crate::domain::sync::SyncPairingBundle =
            serde_json::from_slice(&bytes).unwrap();
        assert_eq!(
            bundle.p2p_endpoint_id.as_deref(),
            Some(ep_desktop.id().to_string().as_str())
        );
        bundle.lan_url = None;
        bundle.lan_urls.clear();
        let encoded = serde_json::to_vec(&bundle).unwrap();
        format!(
            "TPSYNC1:{}",
            base64::engine::general_purpose::STANDARD.encode(encoded)
        )
    };

    let bundle = crate::application::sync::accept_pairing_bundle(&pool_android, &p2p_only_code)
        .await
        .unwrap();

    // Provide localhost EndpointAddr hint so test runs 100% offline without DNS/Pkarr lookup
    {
        let mut rt = rt_android.write().await;
        rt.p2p_peer_addrs
            .insert(bundle.device_id.clone(), direct_addr(&ep_desktop).await);
    }

    let client = reqwest::Client::new();
    crate::application::sync::complete_lan_pairing(&client, &pool_android, &rt_android, &bundle)
        .await
        .unwrap();

    // Preview over iroh QUIC
    let preview = crate::application::sync::preview_peer_sync(
        &client,
        &pool_android,
        &rt_android,
        &bundle.device_id,
    )
    .await
    .unwrap();
    assert_eq!(preview.connection_mode, "p2p_direct");
    assert_eq!(preview.workspaces.len(), 1);
    assert_eq!(preview.workspaces[0].name, "Remote Ops");

    // Bidirectional sync: Android creates a new workspace, then pulls Desktop's and pushes its own
    sqlx::query(
        "INSERT INTO workspaces (id, name, timezone, created_at)
         VALUES ('ws-p2p-2', 'Mobile Capture', 'UTC', '2026-11-30T10:05:00Z')",
    )
    .execute(&pool_android)
    .await
    .unwrap();

    let applied = crate::application::sync::run_sync_cycle(&pool_android, &client, &rt_android)
        .await
        .unwrap();
    assert!(applied);

    let ws_on_android: String =
        sqlx::query_scalar("SELECT name FROM workspaces WHERE id = 'ws-p2p-1'")
            .fetch_one(&pool_android)
            .await
            .unwrap();
    assert_eq!(ws_on_android, "Remote Ops");

    let ws_on_desktop: String =
        sqlx::query_scalar("SELECT name FROM workspaces WHERE id = 'ws-p2p-2'")
            .fetch_one(&pool_desktop)
            .await
            .unwrap();
    assert_eq!(ws_on_desktop, "Mobile Capture");

    let snap = crate::application::sync::get_sync_status(&pool_android, &rt_android)
        .await
        .unwrap();
    assert_eq!(
        snap.mode,
        crate::domain::sync::SyncConnectionMode::P2pDirect
    );
    assert_eq!(snap.peers[0].last_p2p_path.as_deref(), Some("direct"));

    ep_android.close().await;
    ep_desktop.close().await;
}

#[tokio::test]
async fn sync_cycle_drains_more_than_250_outgoing_records_in_one_cycle() {
    use std::sync::Arc;
    use tokio::sync::{Notify, RwLock};

    let pool_sender = temp_pool().await;
    let pool_receiver = temp_pool().await;
    ensure_device_identity(&pool_sender, "Sender")
        .await
        .unwrap();
    ensure_device_identity(&pool_receiver, "Receiver")
        .await
        .unwrap();

    sqlx::query(
        "INSERT INTO workspaces (id, name, timezone, created_at)
         VALUES ('ws-bulk', 'Bulk Space', 'UTC', '2026-11-30T00:00:00Z')",
    )
    .execute(&pool_sender)
    .await
    .unwrap();

    for i in 0..260 {
        sqlx::query(
            "INSERT INTO task_labels (id, workspace_id, name, color, created_at)
             VALUES (?, 'ws-bulk', ?, '#0d9488', '2026-11-30T00:00:00Z')",
        )
        .bind(format!("lbl-{i}"))
        .bind(format!("Label {i}"))
        .execute(&pool_sender)
        .await
        .unwrap();
    }

    let (sk_sender, _) = crate::infrastructure::sync::get_p2p_identity(&pool_sender)
        .await
        .unwrap();
    let (sk_receiver, _) = crate::infrastructure::sync::get_p2p_identity(&pool_receiver)
        .await
        .unwrap();

    let ep_sender = crate::infrastructure::sync_p2p::bind_offline_test_p2p_endpoint(sk_sender)
        .await
        .unwrap();
    let ep_receiver = crate::infrastructure::sync_p2p::bind_offline_test_p2p_endpoint(sk_receiver)
        .await
        .unwrap();

    let rt_sender = Arc::new(RwLock::new(
        crate::infrastructure::sync_transport::SyncRuntimeState {
            p2p_endpoint_id: Some(ep_sender.id().to_string()),
            p2p_mode: crate::domain::sync::SyncP2pMode::DirectOnly,
            p2p_endpoint: Some(ep_sender.clone()),
            ..Default::default()
        },
    ));
    let rt_receiver = Arc::new(RwLock::new(
        crate::infrastructure::sync_transport::SyncRuntimeState {
            p2p_endpoint_id: Some(ep_receiver.id().to_string()),
            p2p_mode: crate::domain::sync::SyncP2pMode::DirectOnly,
            p2p_endpoint: Some(ep_receiver.clone()),
            ..Default::default()
        },
    ));

    crate::infrastructure::sync_p2p::spawn_p2p_accept_loop(
        ep_receiver.clone(),
        pool_receiver.clone(),
        rt_receiver.clone(),
        Arc::new(Notify::new()),
        Arc::new(|| {}),
    );

    let raw_code = crate::application::sync::create_pairing_bundle(&pool_receiver, &rt_receiver)
        .await
        .unwrap();
    let bundle = crate::application::sync::accept_pairing_bundle(&pool_sender, &raw_code)
        .await
        .unwrap();
    {
        let mut rt = rt_sender.write().await;
        rt.p2p_peer_addrs
            .insert(bundle.device_id.clone(), direct_addr(&ep_receiver).await);
    }

    let client = reqwest::Client::new();
    crate::application::sync::complete_lan_pairing(&client, &pool_sender, &rt_sender, &bundle)
        .await
        .unwrap();

    // Single sync cycle must drain all 260 labels (>250 batch size) even though receiver returns 0 rows
    crate::application::sync::run_sync_cycle(&pool_sender, &client, &rt_sender)
        .await
        .unwrap();

    let count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM task_labels WHERE workspace_id = 'ws-bulk'")
            .fetch_one(&pool_receiver)
            .await
            .unwrap();
    assert_eq!(count, 260);

    ep_sender.close().await;
    ep_receiver.close().await;
}

async fn raw_sync_secrets(pool: &sqlx::SqlitePool) -> Vec<String> {
    let mut values: Vec<String> = sqlx::query_scalar(
        "SELECT p2p_secret_key_hex FROM sync_device_state
         UNION ALL SELECT relay_token FROM sync_device_state WHERE relay_token IS NOT NULL
         UNION ALL SELECT shared_secret_hex FROM sync_peers
         UNION ALL SELECT shared_secret_hex FROM sync_pending_pairings",
    )
    .fetch_all(pool)
    .await
    .unwrap();
    values.sort();
    values
}

#[tokio::test]
async fn sync_secrets_are_sealed_at_rest_and_readable_through_accessors() {
    let pool = temp_pool().await;
    ensure_device_identity(&pool, "Laptop").await.unwrap();
    let peer_secret = encode_hex(&generate_random_key().unwrap());
    let pending_secret = encode_hex(&generate_random_key().unwrap());
    upsert_peer(
        &pool,
        "peer-1",
        "Phone",
        "android",
        &peer_secret,
        None,
        None,
    )
    .await
    .unwrap();
    save_pending_pairing_secret(&pool, &pending_secret)
        .await
        .unwrap();
    save_relay_config(
        &pool,
        Some("https://relay.example/"),
        Some("relay-token-123"),
    )
    .await
    .unwrap();

    let raw = raw_sync_secrets(&pool).await;
    assert_eq!(raw.len(), 4);
    for value in &raw {
        assert!(is_sealed_secret(value), "secret stored unsealed: {value}");
        assert!(!value.contains(&peer_secret));
        assert!(!value.contains(&pending_secret));
        assert!(!value.contains("relay-token-123"));
    }

    assert_eq!(
        encode_hex(&get_peer_secret(&pool, "peer-1").await.unwrap().unwrap()),
        peer_secret
    );
    assert_eq!(
        list_pending_pairing_secrets(&pool).await.unwrap(),
        vec![pending_secret]
    );
    assert_eq!(
        get_relay_credentials(&pool).await.unwrap(),
        (
            Some("https://relay.example".to_owned()),
            Some("relay-token-123".to_owned())
        )
    );
    let device = ensure_device_identity(&pool, "Laptop").await.unwrap();
    let (p2p_key, _) = get_p2p_identity(&pool).await.unwrap();
    assert_eq!(device.p2p_endpoint_id, Some(p2p_key.public().to_string()));
}

#[tokio::test]
async fn legacy_plaintext_sync_secrets_are_sealed_without_changing_identity() {
    let pool = temp_pool().await;
    let p2p_hex = encode_hex(&generate_random_key().unwrap());
    let peer_secret = encode_hex(&generate_random_key().unwrap());
    let pending_secret = encode_hex(&generate_random_key().unwrap());
    sqlx::query(
        "INSERT INTO sync_device_state (id, device_id, device_name, platform, relay_url,
             relay_token, p2p_secret_key_hex, created_at)
         VALUES (1, 'dev-legacy', 'Legacy', 'macos', 'https://relay.example', 'tok', ?, '2026-11-30T00:00:00Z')",
    )
    .bind(&p2p_hex)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO sync_peers (peer_device_id, peer_name, platform, shared_secret_hex, created_at)
         VALUES ('peer-1', 'Phone', 'android', ?, '2026-11-30T00:00:00Z')",
    )
    .bind(&peer_secret)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO sync_pending_pairings (shared_secret_hex, created_at)
         VALUES (?, ?)",
    )
    .bind(&pending_secret)
    .bind(chrono::Utc::now().to_rfc3339())
    .execute(&pool)
    .await
    .unwrap();

    // Legacy plaintext stays readable before conversion.
    let endpoint_before = ensure_device_identity(&pool, "Legacy")
        .await
        .unwrap()
        .p2p_endpoint_id;

    assert_eq!(seal_legacy_sync_secrets(&pool).await.unwrap(), 4);
    assert!(raw_sync_secrets(&pool)
        .await
        .iter()
        .all(|value| is_sealed_secret(value)));
    assert_eq!(seal_legacy_sync_secrets(&pool).await.unwrap(), 0);

    let endpoint_after = ensure_device_identity(&pool, "Legacy")
        .await
        .unwrap()
        .p2p_endpoint_id;
    assert_eq!(endpoint_before, endpoint_after);
    assert_eq!(
        encode_hex(&get_peer_secret(&pool, "peer-1").await.unwrap().unwrap()),
        peer_secret
    );
    assert_eq!(
        list_pending_pairing_secrets(&pool).await.unwrap(),
        vec![pending_secret]
    );
    assert_eq!(
        get_relay_credentials(&pool).await.unwrap().1.as_deref(),
        Some("tok")
    );
}

#[tokio::test]
async fn unreadable_sealed_secrets_require_re_pairing_instead_of_failing() {
    let pool = temp_pool().await;
    let original = ensure_device_identity(&pool, "Laptop").await.unwrap();
    // Simulate a database restored on another device whose vault holds a
    // different sealing key: the ciphertext no longer opens.
    let foreign = "sealed:v1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    assert!(open_secret(foreign).is_err());
    sqlx::query(
        "UPDATE sync_device_state SET p2p_secret_key_hex = ?, relay_token = ? WHERE id = 1",
    )
    .bind(foreign)
    .bind(foreign)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO sync_peers (peer_device_id, peer_name, platform, shared_secret_hex, created_at)
         VALUES ('peer-1', 'Phone', 'android', ?, '2026-11-30T00:00:00Z')",
    )
    .bind(foreign)
    .execute(&pool)
    .await
    .unwrap();

    assert_eq!(get_peer_secret(&pool, "peer-1").await.unwrap(), None);
    assert_eq!(get_relay_credentials(&pool).await.unwrap().1, None);
    let regenerated = ensure_device_identity(&pool, "Laptop").await.unwrap();
    assert!(regenerated.p2p_endpoint_id.is_some());
    assert_ne!(regenerated.p2p_endpoint_id, original.p2p_endpoint_id);
    get_p2p_identity(&pool).await.unwrap();
}

/// Address of a loopback-only test endpoint (see
/// `bind_offline_test_p2p_endpoint`), so tests never depend on DNS lookup.
async fn direct_addr(endpoint: &iroh::Endpoint) -> iroh::EndpointAddr {
    let port = endpoint
        .bound_sockets()
        .into_iter()
        .find(|addr| addr.ip().is_loopback())
        .expect("test endpoint is bound to loopback")
        .port();
    iroh::EndpointAddr::new(endpoint.id()).with_ip_addr(std::net::SocketAddr::from((
        std::net::Ipv4Addr::LOCALHOST,
        port,
    )))
}

async fn changelog_len(pool: &sqlx::SqlitePool) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM sync_changelog")
        .fetch_one(pool)
        .await
        .unwrap()
}

/// Pushes everything `from` has queued for `to_device_id` into `to`, the way a
/// successful exchange does, and records the peer's progress.
async fn push_queue(from: &sqlx::SqlitePool, to: &sqlx::SqlitePool, to_device_id: &str) -> usize {
    let since = ensure_peer_push_cursor(from, to_device_id).await.unwrap();
    let batch = collect_unsynced_batch(from, since, 10_000).await.unwrap();
    apply_remote_batch(to, &batch).await.unwrap();
    update_peer_sync_progress(from, to_device_id, None, Some(batch.max_seq), None)
        .await
        .unwrap();
    batch.records.len()
}

#[tokio::test]
async fn queue_is_cleared_after_sync_and_refilled_for_a_newly_paired_device() {
    let pool_a = temp_pool().await;
    let pool_b = temp_pool().await;
    let pool_c = temp_pool().await;
    ensure_device_identity(&pool_a, "Laptop").await.unwrap();
    let dev_b = ensure_device_identity(&pool_b, "Phone").await.unwrap();
    let dev_c = ensure_device_identity(&pool_c, "Tablet").await.unwrap();
    let secret = encode_hex(&generate_random_key().unwrap());

    upsert_peer(
        &pool_a,
        &dev_b.device_id,
        "Phone",
        "android",
        &secret,
        None,
        None,
    )
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO workspaces (id, name, timezone, created_at)
         VALUES ('ws-1', 'Alpha', 'UTC', '2026-11-30T00:00:00Z')",
    )
    .execute(&pool_a)
    .await
    .unwrap();
    assert_eq!(pending_changes_count(&pool_a).await.unwrap(), 1);

    // Successful sync with the only peer clears the queue.
    assert_eq!(push_queue(&pool_a, &pool_b, &dev_b.device_id).await, 1);
    assert!(prune_synced_changelog(&pool_a).await.unwrap() >= 1);
    assert_eq!(changelog_len(&pool_a).await, 0);
    assert_eq!(pending_changes_count(&pool_a).await.unwrap(), 0);

    // A device paired after the queue was cleared gets the full current state
    // (the workspace plus rows seeded by migrations, e.g. notification groups).
    upsert_peer(
        &pool_a,
        &dev_c.device_id,
        "Tablet",
        "ios",
        &secret,
        None,
        None,
    )
    .await
    .unwrap();
    assert!(push_queue(&pool_a, &pool_c, &dev_c.device_id).await > 1);
    let name: String = sqlx::query_scalar("SELECT name FROM workspaces WHERE id = 'ws-1'")
        .fetch_one(&pool_c)
        .await
        .unwrap();
    assert_eq!(name, "Alpha");

    // The snapshot is queued once; once every peer has it the queue is clear again.
    push_queue(&pool_a, &pool_b, &dev_b.device_id).await;
    prune_synced_changelog(&pool_a).await.unwrap();
    assert_eq!(changelog_len(&pool_a).await, 0);

    // Edits made after clearing still follow LWW on the receiver.
    sqlx::query("UPDATE workspaces SET name = 'Alpha 2' WHERE id = 'ws-1'")
        .execute(&pool_a)
        .await
        .unwrap();
    push_queue(&pool_a, &pool_c, &dev_c.device_id).await;
    let name: String = sqlx::query_scalar("SELECT name FROM workspaces WHERE id = 'ws-1'")
        .fetch_one(&pool_c)
        .await
        .unwrap();
    assert_eq!(name, "Alpha 2");
}

#[tokio::test]
async fn older_remote_change_does_not_overwrite_newer_local_edit() {
    let pool = temp_pool().await;
    ensure_device_identity(&pool, "Laptop").await.unwrap();
    sqlx::query(
        "INSERT INTO workspaces (id, name, timezone, created_at)
         VALUES ('ws-1', 'Local Edit', 'UTC', '2026-11-30T00:00:00Z')",
    )
    .execute(&pool)
    .await
    .unwrap();

    let stale = SyncBatch {
        source_device_id: "other".into(),
        source_device_name: "Other".into(),
        source_platform: "android".into(),
        max_seq: 1,
        created_at: "2020-01-01T00:00:00Z".into(),
        schema_version: 0,
        records: vec![SyncDeltaRecord {
            seq: 1,
            event_id: "evt-1".into(),
            origin_device_id: "other".into(),
            table_name: "workspaces".into(),
            row_id: "ws-1".into(),
            operation: SyncOperation::Upsert,
            payload: Some(serde_json::json!({
                "id": "ws-1", "name": "Remote Old", "timezone": "UTC",
                "created_at": "2026-11-30T00:00:00Z"
            })),
            hlc_utc: "2020-01-01T00:00:00.000Z".into(),
        }],
    };
    let report = apply_remote_batch(&pool, &stale).await.unwrap();
    assert_eq!(report.skipped_older, 1);
    let name: String = sqlx::query_scalar("SELECT name FROM workspaces WHERE id = 'ws-1'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(name, "Local Edit");
}

async fn seed_calendar(pool: &sqlx::SqlitePool, event_id: &str, status: &str) {
    for sql in [
        "INSERT INTO workspaces (id, name, timezone, created_at)
         VALUES ('ws-1', 'Alpha', 'UTC', '2026-11-30T00:00:00Z')",
        "INSERT INTO calendar_connections (id, workspace_id, name, provider, calendar_url, created_at)
         VALUES ('conn-1', 'ws-1', 'Work', 'ics', 'https://example.com/cal.ics', '2026-11-30T00:00:00Z')",
    ] {
        sqlx::query(sql).execute(pool).await.unwrap();
    }
    sqlx::query(
        "INSERT INTO calendar_events
            (id, workspace_id, connection_id, external_uid, title, starts_at, ends_at,
             control_status, created_at)
         VALUES (?, 'ws-1', 'conn-1', 'uid-1', 'Standup', '2026-12-09T09:00:00Z',
                 '2026-12-09T09:15:00Z', ?, '2026-11-30T00:00:00Z')",
    )
    .bind(event_id)
    .bind(status)
    .execute(pool)
    .await
    .unwrap();
}

async fn meetings(pool: &sqlx::SqlitePool) -> Vec<(String, String)> {
    sqlx::query_as("SELECT id, control_status FROM calendar_events ORDER BY id")
        .fetch_all(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn duplicated_calendar_meetings_converge_and_keep_meeting_state() {
    let pool_a = temp_pool().await;
    let pool_b = temp_pool().await;
    let dev_a = ensure_device_identity(&pool_a, "Laptop").await.unwrap();
    let dev_b = ensure_device_identity(&pool_b, "Phone").await.unwrap();
    let secret = encode_hex(&generate_random_key().unwrap());
    upsert_peer(
        &pool_a,
        &dev_b.device_id,
        "Phone",
        "android",
        &secret,
        None,
        None,
    )
    .await
    .unwrap();
    upsert_peer(
        &pool_b,
        &dev_a.device_id,
        "Laptop",
        "macos",
        &secret,
        None,
        None,
    )
    .await
    .unwrap();

    // Both devices fetched the same meeting under different ids; the user
    // marked it done on device A.
    seed_calendar(&pool_b, "evt-a", "planned").await;
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    seed_calendar(&pool_a, "evt-z", "done").await;
    sqlx::query("UPDATE calendar_events SET cancelled_at = '2026-12-08T00:00:00Z'")
        .execute(&pool_a)
        .await
        .unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;

    // Used to fail the whole batch on UNIQUE(connection_id, external_uid).
    push_queue(&pool_b, &pool_a, &dev_a.device_id).await;
    push_queue(&pool_a, &pool_b, &dev_b.device_id).await;
    push_queue(&pool_b, &pool_a, &dev_a.device_id).await;

    let expected = vec![("evt-a".to_string(), "done".to_string())];
    assert_eq!(meetings(&pool_a).await, expected);
    assert_eq!(meetings(&pool_b).await, expected);
    for pool in [&pool_a, &pool_b] {
        let cancelled_at: Option<String> =
            sqlx::query_scalar("SELECT cancelled_at FROM calendar_events")
                .fetch_one(pool)
                .await
                .unwrap();
        assert_eq!(cancelled_at.as_deref(), Some("2026-12-08T00:00:00Z"));
    }
}

// ---------------------------------------------------------------------------
// Pairing codes, device identity and naming
// ---------------------------------------------------------------------------

/// Starts a LAN sync listener for `pool` and returns its runtime and a
/// pairing code whose addresses point at localhost.
async fn lan_host_with_code(
    pool: &sqlx::SqlitePool,
) -> (
    std::sync::Arc<tokio::sync::RwLock<crate::infrastructure::sync_transport::SyncRuntimeState>>,
    String,
) {
    use base64::Engine as _;
    use std::sync::Arc;
    use tokio::sync::{Notify, RwLock};
    let rt = Arc::new(RwLock::new(
        crate::infrastructure::sync_transport::SyncRuntimeState::default(),
    ));
    crate::infrastructure::sync_transport::start_lan_sync_services(
        pool.clone(),
        rt.clone(),
        Arc::new(Notify::new()),
        Arc::new(|| {}),
    )
    .await;
    let port = rt.read().await.lan_port.unwrap();
    rt.write().await.local_ip = Some("127.0.0.1".to_string());
    let code = crate::application::sync::create_pairing_bundle(pool, &rt)
        .await
        .unwrap();
    let engine = base64::engine::general_purpose::STANDARD;
    let bytes = engine
        .decode(code.strip_prefix("TPSYNC1:").unwrap())
        .unwrap();
    let mut bundle: crate::domain::sync::SyncPairingBundle =
        serde_json::from_slice(&bytes).unwrap();
    bundle.lan_url = Some(format!("http://127.0.0.1:{port}"));
    bundle.lan_urls = vec![format!("http://127.0.0.1:{port}")];
    bundle.p2p_endpoint_id = None;
    let code = format!(
        "TPSYNC1:{}",
        engine.encode(serde_json::to_vec(&bundle).unwrap())
    );
    (rt, code)
}

async fn pair_with_code(
    pool: &sqlx::SqlitePool,
    code: &str,
) -> Result<crate::domain::sync::SyncPairingBundle, crate::error::AppError> {
    let rt = std::sync::Arc::new(tokio::sync::RwLock::new(
        crate::infrastructure::sync_transport::SyncRuntimeState::default(),
    ));
    let bundle = crate::application::sync::accept_pairing_bundle(pool, code).await?;
    crate::application::sync::complete_lan_pairing(&reqwest::Client::new(), pool, &rt, &bundle)
        .await?;
    Ok(bundle)
}

fn localized_key(err: &crate::error::AppError) -> Option<&'static str> {
    match err {
        crate::error::AppError::Localized(e) => Some(e.key),
        _ => None,
    }
}

#[tokio::test]
async fn pairing_code_pairs_exactly_one_device_and_tolerates_a_retry() {
    let desktop = temp_pool().await;
    let phone = temp_pool().await;
    let intruder = temp_pool().await;
    ensure_device_identity(&desktop, "MacBook").await.unwrap();
    ensure_device_identity(&phone, "Pixel").await.unwrap();
    ensure_device_identity(&intruder, "Other").await.unwrap();
    let (rt_desktop, code) = lan_host_with_code(&desktop).await;

    pair_with_code(&phone, &code).await.unwrap();
    let peers = crate::application::sync::list_sync_peers(&desktop, &rt_desktop)
        .await
        .unwrap();
    assert_eq!(peers.len(), 1);
    assert_eq!(peers[0].peer_name, "Pixel");
    // The code is consumed by the first device that used it.
    assert!(list_pending_pairing_secrets(&desktop)
        .await
        .unwrap()
        .is_empty());

    // The same phone retrying (its first reply was lost) still succeeds.
    pair_with_code(&phone, &code).await.unwrap();

    // Anyone else holding the old code is refused, and keeps nothing.
    let err = pair_with_code(&intruder, &code).await.unwrap_err();
    assert_eq!(
        localized_key(&err),
        Some("errors.invalid.pairingCodeExpired")
    );
    let intruder_rt = std::sync::Arc::new(tokio::sync::RwLock::new(
        crate::infrastructure::sync_transport::SyncRuntimeState::default(),
    ));
    assert!(
        crate::application::sync::list_sync_peers(&intruder, &intruder_rt)
            .await
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        crate::application::sync::list_sync_peers(&desktop, &rt_desktop)
            .await
            .unwrap()
            .len(),
        1
    );
}

#[tokio::test]
async fn pairing_codes_expire_after_the_validity_window() {
    let pool = temp_pool().await;
    ensure_device_identity(&pool, "MacBook").await.unwrap();
    let fresh = encode_hex(&generate_random_key().unwrap());
    let stale = encode_hex(&generate_random_key().unwrap());
    save_pending_pairing_secret(&pool, &fresh).await.unwrap();
    save_pending_pairing_secret(&pool, &stale).await.unwrap();
    // Age one code past the window (rows are sealed, so match on order).
    sqlx::query(
        "UPDATE sync_pending_pairings SET created_at = ?
         WHERE rowid = (SELECT MAX(rowid) FROM sync_pending_pairings)",
    )
    .bind((chrono::Utc::now() - chrono::Duration::minutes(16)).to_rfc3339())
    .execute(&pool)
    .await
    .unwrap();
    assert_eq!(
        list_pending_pairing_secrets(&pool).await.unwrap(),
        vec![fresh]
    );
    let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sync_pending_pairings")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(rows, 1);
}

#[tokio::test]
async fn failed_pairing_leaves_no_half_paired_device() {
    let phone = temp_pool().await;
    let desktop = temp_pool().await;
    ensure_device_identity(&phone, "Pixel").await.unwrap();
    ensure_device_identity(&desktop, "MacBook").await.unwrap();
    let rt = std::sync::Arc::new(tokio::sync::RwLock::new(
        crate::infrastructure::sync_transport::SyncRuntimeState::default(),
    ));
    // A code whose device is not listening anywhere.
    let mut code = crate::application::sync::create_pairing_bundle(&desktop, &rt)
        .await
        .unwrap();
    {
        use base64::Engine as _;
        let engine = base64::engine::general_purpose::STANDARD;
        let bytes = engine
            .decode(code.strip_prefix("TPSYNC1:").unwrap())
            .unwrap();
        let mut bundle: crate::domain::sync::SyncPairingBundle =
            serde_json::from_slice(&bytes).unwrap();
        bundle.lan_url = Some("http://127.0.0.1:9".to_string());
        bundle.lan_urls = vec!["http://127.0.0.1:9".to_string()];
        bundle.p2p_endpoint_id = None;
        code = format!(
            "TPSYNC1:{}",
            engine.encode(serde_json::to_vec(&bundle).unwrap())
        );
    }
    assert!(pair_with_code(&phone, &code).await.is_err());
    assert!(crate::application::sync::list_sync_peers(&phone, &rt)
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn copied_database_gets_its_own_identity_and_keeps_user_data() {
    let guard = super::support::TempDirGuard::new("tp-sync-marker");
    let marker = guard.0.join("sync-device-id");
    let pool = temp_pool().await;
    sqlx::query(
        "INSERT INTO workspaces (id, name, timezone, created_at)
         VALUES ('ws-1', 'Core', 'UTC', '2026-11-30T00:00:00Z')",
    )
    .execute(&pool)
    .await
    .unwrap();
    let original = ensure_device_identity(&pool, "MacBook").await.unwrap();
    upsert_peer(
        &pool,
        "peer-1",
        "Phone",
        "android",
        &encode_hex(&[1; 32]),
        None,
        None,
    )
    .await
    .unwrap();

    // Same installation: identity is kept and the marker is written.
    assert!(
        !crate::infrastructure::sync::reconcile_device_identity(&pool, &marker)
            .await
            .unwrap()
    );
    assert_eq!(
        std::fs::read_to_string(&marker).unwrap(),
        original.device_id
    );
    assert!(
        !crate::infrastructure::sync::reconcile_device_identity(&pool, &marker)
            .await
            .unwrap()
    );

    // The database now claims to be a different installation (restored copy).
    std::fs::write(&marker, "another-installation").unwrap();
    assert!(
        crate::infrastructure::sync::reconcile_device_identity(&pool, &marker)
            .await
            .unwrap()
    );
    let renewed = ensure_device_identity(&pool, "MacBook").await.unwrap();
    assert_ne!(renewed.device_id, original.device_id);
    assert_ne!(renewed.p2p_endpoint_id, original.p2p_endpoint_id);
    assert_eq!(std::fs::read_to_string(&marker).unwrap(), renewed.device_id);
    // Pairings of the original device are deactivated, not deleted.
    let (peers, revoked): (i64, i64) =
        sqlx::query_as("SELECT COUNT(*), SUM(revoked) FROM sync_peers")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!((peers, revoked), (1, 1));
    // User data is untouched.
    let ws: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM workspaces")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(ws, 1);
}

#[tokio::test]
async fn database_from_another_platform_is_detected_without_a_marker() {
    let guard = super::support::TempDirGuard::new("tp-sync-platform");
    let marker = guard.0.join("sync-device-id");
    let pool = temp_pool().await;
    let original = ensure_device_identity(&pool, "Phone").await.unwrap();
    sqlx::query("UPDATE sync_device_state SET platform = 'not-this-platform' WHERE id = 1")
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        crate::infrastructure::sync::reconcile_device_identity(&pool, &marker)
            .await
            .unwrap()
    );
    let renewed = ensure_device_identity(&pool, "Phone").await.unwrap();
    assert_ne!(renewed.device_id, original.device_id);
    assert_eq!(
        renewed.platform,
        crate::infrastructure::sync::current_platform()
    );
}

#[tokio::test]
async fn devices_get_a_real_name_and_renames_reach_paired_devices() {
    let pool = temp_pool().await;
    sqlx::query(
        "INSERT INTO sync_device_state (id, device_id, device_name, platform, created_at)
         VALUES (1, 'dev-1', 'TeamBin Device', ?, '2026-11-30T00:00:00Z')",
    )
    .bind(crate::infrastructure::sync::current_platform())
    .execute(&pool)
    .await
    .unwrap();
    let device = ensure_device_identity(&pool, "TeamBin Device")
        .await
        .unwrap();
    assert_eq!(
        device.device_name,
        crate::infrastructure::sync::default_device_name()
    );

    assert!(crate::infrastructure::sync::rename_device(&pool, "   ")
        .await
        .is_err());
    let name = crate::infrastructure::sync::rename_device(&pool, "  Work laptop \n")
        .await
        .unwrap();
    assert_eq!(name, "Work laptop");
    assert_eq!(
        ensure_device_identity(&pool, "TeamBin Device")
            .await
            .unwrap()
            .device_name,
        "Work laptop"
    );

    // The other side learns the new name from the next exchange.
    let other = temp_pool().await;
    ensure_device_identity(&other, "Pixel").await.unwrap();
    upsert_peer(
        &other,
        "dev-1",
        "Old name",
        "macos",
        &encode_hex(&[2; 32]),
        None,
        None,
    )
    .await
    .unwrap();
    crate::infrastructure::sync::refresh_peer_name(&other, "dev-1", "Work laptop")
        .await
        .unwrap();
    let peer_name: String =
        sqlx::query_scalar("SELECT peer_name FROM sync_peers WHERE peer_device_id = 'dev-1'")
            .fetch_one(&other)
            .await
            .unwrap();
    assert_eq!(peer_name, "Work laptop");
}

#[tokio::test]
async fn last_synced_is_only_reported_after_a_real_exchange() {
    let pool = temp_pool().await;
    ensure_device_identity(&pool, "MacBook").await.unwrap();
    let rt = std::sync::Arc::new(tokio::sync::RwLock::new(
        crate::infrastructure::sync_transport::SyncRuntimeState::default(),
    ));
    // No devices: a cycle runs but nothing was synced.
    crate::application::sync::run_sync_cycle(&pool, &reqwest::Client::new(), &rt)
        .await
        .unwrap();
    let status = crate::application::sync::get_sync_status(&pool, &rt)
        .await
        .unwrap();
    assert!(status.last_synced_at.is_none());
    assert!(status.last_error.is_none());

    // A paired device that is simply offline is not an error either.
    upsert_peer(
        &pool,
        "peer-off",
        "Phone",
        "android",
        &encode_hex(&[3; 32]),
        Some("http://127.0.0.1:9"),
        None,
    )
    .await
    .unwrap();
    crate::application::sync::run_sync_cycle(&pool, &reqwest::Client::new(), &rt)
        .await
        .unwrap();
    let status = crate::application::sync::get_sync_status(&pool, &rt)
        .await
        .unwrap();
    assert!(status.last_synced_at.is_none());
    assert!(status.last_error.is_none(), "{:?}", status.last_error);
}

#[tokio::test]
async fn safety_snapshots_copy_the_database_and_keep_only_recent_ones() {
    let guard = super::support::TempDirGuard::new("tp-sync-safety");
    let pool = temp_pool().await;
    sqlx::query(
        "INSERT INTO workspaces (id, name, timezone, created_at)
         VALUES ('ws-1', 'Core', 'UTC', '2026-11-30T00:00:00Z')",
    )
    .execute(&pool)
    .await
    .unwrap();
    // Unrelated folders in the backups directory are never touched.
    std::fs::create_dir_all(guard.0.join("pre-migration-x")).unwrap();
    let mut last = None;
    for _ in 0..7 {
        last = crate::infrastructure::sync::write_safety_snapshot(&pool, &guard.0).await;
        tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    }
    let copy = last.expect("snapshot written");
    let snap_pool = sqlx::SqlitePool::connect(&format!("sqlite://{}", copy.display()))
        .await
        .unwrap();
    let ws: String = sqlx::query_scalar("SELECT name FROM workspaces WHERE id = 'ws-1'")
        .fetch_one(&snap_pool)
        .await
        .unwrap();
    assert_eq!(ws, "Core");
    let names: Vec<String> = std::fs::read_dir(&guard.0)
        .unwrap()
        .flatten()
        .filter_map(|e| e.file_name().to_str().map(str::to_owned))
        .collect();
    assert_eq!(
        names.iter().filter(|n| n.starts_with("pre-sync-")).count(),
        5
    );
    assert!(names.iter().any(|n| n == "pre-migration-x"));
}

#[tokio::test]
async fn a_fresh_device_does_not_overwrite_real_settings_with_its_defaults() {
    use crate::infrastructure::sync::backfill_existing_rows_for_sync;
    let desktop = temp_pool().await;
    let phone = temp_pool().await;
    ensure_device_identity(&desktop, "MacBook").await.unwrap();
    ensure_device_identity(&phone, "Pixel").await.unwrap();

    // The desktop has been in use: its seeded defaults were tracked long ago
    // and the user then turned Jira alerts off.
    backfill_existing_rows_for_sync(&desktop).await.unwrap();
    sqlx::query(
        "UPDATE notification_group_preferences SET enabled = 0 WHERE id = 'desktop:jira_status'",
    )
    .execute(&desktop)
    .await
    .unwrap();

    // A newly installed phone only has the migration defaults.
    backfill_existing_rows_for_sync(&phone).await.unwrap();

    let from_phone = collect_unsynced_batch(&phone, 0, 1000).await.unwrap();
    apply_remote_batch(&desktop, &from_phone).await.unwrap();
    let from_desktop = collect_unsynced_batch(&desktop, 0, 1000).await.unwrap();
    apply_remote_batch(&phone, &from_desktop).await.unwrap();

    for pool in [&desktop, &phone] {
        let enabled: i64 = sqlx::query_scalar(
            "SELECT enabled FROM notification_group_preferences WHERE id = 'desktop:jira_status'",
        )
        .fetch_one(pool)
        .await
        .unwrap();
        assert_eq!(
            enabled, 0,
            "the user's setting must survive pairing a new device"
        );
    }
}

#[tokio::test]
async fn data_from_a_newer_app_waits_until_this_one_is_updated() {
    let pool = temp_pool().await;
    let mut batch = SyncBatch {
        source_device_id: "phone".into(),
        source_device_name: "Phone".into(),
        source_platform: "android".into(),
        max_seq: 1,
        created_at: "2026-12-24T00:00:00Z".into(),
        schema_version: crate::state::schema_version() + 1,
        records: vec![SyncDeltaRecord {
            seq: 1,
            event_id: "e1".into(),
            origin_device_id: "phone".into(),
            table_name: "workspaces".into(),
            row_id: "w1".into(),
            operation: SyncOperation::Upsert,
            payload: Some(serde_json::json!({
                "id": "w1", "name": "From the phone", "timezone": "UTC",
                "created_at": "2026-12-24T00:00:00Z"
            })),
            hlc_utc: "2026-12-24T00:00:00.000Z".into(),
        }],
    };
    let error = apply_remote_batch(&pool, &batch).await.unwrap_err();
    assert!(error.to_string().contains("Update"), "{error}");
    let count = || async {
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM workspaces WHERE id = 'w1'")
            .fetch_one(&pool)
            .await
            .unwrap()
    };
    assert_eq!(count().await, 0);

    // The same data is taken once both run the same version.
    batch.schema_version = crate::state::schema_version();
    apply_remote_batch(&pool, &batch).await.unwrap();
    assert_eq!(count().await, 1);
}

#[tokio::test]
async fn a_failed_batch_leaves_foreign_keys_on() {
    let pool = temp_pool().await;
    let batch = SyncBatch {
        source_device_id: "phone".into(),
        source_device_name: "Phone".into(),
        source_platform: "android".into(),
        max_seq: 1,
        created_at: "2026-12-24T00:00:00Z".into(),
        schema_version: 0,
        records: vec![SyncDeltaRecord {
            seq: 1,
            event_id: "e1".into(),
            origin_device_id: "phone".into(),
            table_name: "workspaces".into(),
            row_id: "w1".into(),
            operation: SyncOperation::Upsert,
            // No name: the row cannot be stored.
            payload: Some(serde_json::json!({ "id": "w1", "timezone": "UTC" })),
            hlc_utc: "2026-12-24T00:00:00.000Z".into(),
        }],
    };
    assert!(apply_remote_batch(&pool, &batch).await.is_err());
    // The test pool has one connection, so this is the one the batch used.
    let foreign_keys: i64 = sqlx::query_scalar("PRAGMA foreign_keys")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(foreign_keys, 1);
}

// ---------------------------------------------------------------------------
// The network services run only while there is someone to sync with
// ---------------------------------------------------------------------------

struct NetworkHarness {
    pool: sqlx::SqlitePool,
    runtime: std::sync::Arc<
        tokio::sync::RwLock<crate::infrastructure::sync_transport::SyncRuntimeState>,
    >,
    notify: std::sync::Arc<tokio::sync::Notify>,
    on_applied: std::sync::Arc<dyn Fn() + Send + Sync>,
}

impl NetworkHarness {
    async fn new() -> Self {
        let pool = temp_pool().await;
        ensure_device_identity(&pool, "MacBook").await.unwrap();
        Self {
            pool,
            runtime: Default::default(),
            notify: Default::default(),
            on_applied: std::sync::Arc::new(|| {}),
        }
    }

    /// Internet sync off, so that starting the services stays on this machine.
    async fn without_p2p(self) -> Self {
        crate::infrastructure::sync::save_p2p_mode(
            &self.pool,
            crate::domain::sync::SyncP2pMode::Disabled,
        )
        .await
        .unwrap();
        self
    }

    async fn reconcile(&self) {
        crate::application::sync::reconcile_sync_network(
            &self.pool,
            &self.runtime,
            &self.notify,
            &self.on_applied,
        )
        .await
        .unwrap();
    }

    async fn hold(&self) -> tokio::sync::OwnedMutexGuard<()> {
        crate::application::sync::hold_sync_network(
            &self.pool,
            &self.runtime,
            &self.notify,
            &self.on_applied,
        )
        .await
    }

    async fn lan_port(&self) -> Option<u16> {
        let rt = self.runtime.read().await;
        assert_eq!(rt.lan_port.is_some(), !rt.lan_tasks.is_empty());
        rt.lan_port
    }

    async fn add_peer(&self) {
        upsert_peer(
            &self.pool,
            "peer-1",
            "Pixel",
            "android",
            &"ab".repeat(32),
            None,
            None,
        )
        .await
        .unwrap();
    }
}

#[tokio::test]
async fn an_unpaired_device_opens_nothing_on_the_network() {
    // The default mode, in which starting would also register with n0.
    let device = NetworkHarness::new().await;
    device.reconcile().await;
    assert_eq!(device.lan_port().await, None);
    assert!(device.runtime.read().await.p2p_endpoint.is_none());
}

#[tokio::test]
async fn a_pairing_code_keeps_the_services_running_until_it_expires() {
    let device = NetworkHarness::new().await.without_p2p().await;
    let guard = device.hold().await;
    let port = device.lan_port().await.expect("listener for the code");
    crate::application::sync::create_pairing_bundle(&device.pool, &device.runtime)
        .await
        .unwrap();
    drop(guard);

    device.reconcile().await;
    assert_eq!(device.lan_port().await, Some(port), "not restarted");

    sqlx::query("UPDATE sync_pending_pairings SET created_at = '2020-01-01T00:00:00+00:00'")
        .execute(&device.pool)
        .await
        .unwrap();
    device.reconcile().await;
    assert_eq!(device.lan_port().await, None);
    std::net::TcpListener::bind(("0.0.0.0", port)).expect("the port is free again");
}

#[tokio::test]
async fn reconcile_leaves_a_running_pairing_alone() {
    let device = NetworkHarness::new().await.without_p2p().await;
    // The device that enters a code has nothing in its database yet.
    let guard = device.hold().await;
    device.reconcile().await;
    assert!(device.lan_port().await.is_some());

    drop(guard);
    device.reconcile().await;
    assert_eq!(device.lan_port().await, None, "the pairing failed");
}

#[tokio::test]
async fn a_paired_device_starts_the_services_and_stops_them_after_the_last_revoke() {
    let device = NetworkHarness::new().await.without_p2p().await;
    device.add_peer().await;
    device.reconcile().await;
    assert!(device.lan_port().await.is_some());

    crate::application::sync::revoke_sync_peer(&device.pool, "peer-1")
        .await
        .unwrap();
    device.reconcile().await;
    assert_eq!(device.lan_port().await, None);
}
