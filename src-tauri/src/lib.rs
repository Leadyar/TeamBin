#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod application;
mod commands;
mod domain;
mod error;
mod infrastructure;
mod state;
#[cfg(desktop)]
mod teampulse_import;
#[cfg(desktop)]
mod tray;

use tauri::{Emitter, Manager};

/// The app cannot work without its data: says why in the user's language and
/// quits once the message is closed. No state is managed, so the hidden
/// window's commands fail without touching anything.
fn show_startup_failure(app: &tauri::AppHandle, error: &error::AppError) {
    use crate::infrastructure::i18n::{current_locale, translate};
    use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

    #[cfg(desktop)]
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
    let message = match error {
        error::AppError::Localized(error) => error.render(current_locale()),
        other => translate(
            current_locale(),
            "errors.startupFailed",
            &[("detail", other.to_string())],
        ),
    };
    let handle = app.clone();
    app.dialog()
        .message(message)
        .title("TeamBin")
        .kind(MessageDialogKind::Error)
        .show(move |_| handle.exit(1));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }

    #[cfg(target_os = "macos")]
    {
        use objc2_foundation::{NSProcessInfo, NSString};
        let info = NSProcessInfo::processInfo();
        let name = NSString::from_str("TeamBin");
        info.setProcessName(&name);
    }

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init());
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    let builder = builder.setup(|app| {
        let state = match tauri::async_runtime::block_on(state::AppState::initialize(app)) {
            Ok(s) => s,
            Err(error) => {
                eprintln!("TeamBin fatal initialization error: {error:?}");
                show_startup_failure(app.handle(), &error);
                return Ok(());
            }
        };
        let sync_http = state.http_client.clone();
        let sync_runtime = state.sync_runtime.clone();
        let sync_notify = state.sync_notify.clone();
        let notif_notify = state.notification_notify.clone();
        let notif_notify_for_sync = notif_notify.clone();
        let on_sync_applied = commands::sync::build_sync_applied_callback(app.handle().clone());
        app.manage(state);
        #[cfg(desktop)]
        tray::setup_tray(app.handle())?;
        crate::infrastructure::notifications::ensure_platform_channels();

        let app_handle_tls = app.handle().clone();
        tauri::async_runtime::spawn(async move {
            let store = crate::infrastructure::tls::trust_store().clone();
            loop {
                store.rejection_seen().await;
                let _ = app_handle_tls.emit("teambin://tls-certificate-rejected", ());
            }
        });

        // The loops ask for the pool every time: restoring a backup replaces it.
        let app_handle_notif = app.handle().clone();
        tauri::async_runtime::spawn(async move {
            let _ =
                crate::application::notifications::reconcile_calendar_meeting_notifications(
                    &app_handle_notif.state::<state::AppState>().pool().await,
                    None,
                )
                .await;
            let mut interval = tokio::time::interval(std::time::Duration::from_secs(2));
            let mut ticks: u64 = 0;
            loop {
                tokio::select! {
                    _ = interval.tick() => {
                        ticks = ticks.wrapping_add(1);
                        if ticks.is_multiple_of(150) {
                            let _ = crate::application::notifications::reconcile_calendar_meeting_notifications(
                                &app_handle_notif.state::<state::AppState>().pool().await,
                                None,
                            )
                            .await;
                        }
                    }
                    _ = notif_notify.notified() => {
                        tokio::time::sleep(std::time::Duration::from_millis(80)).await;
                    }
                }
                let _ = crate::application::notifications::dispatch_due_notifications(
                    &app_handle_notif,
                    &app_handle_notif.state::<state::AppState>().pool().await,
                )
                .await;
            }
        });

        let app_handle_sync = app.handle().clone();
        tauri::async_runtime::spawn(async move {
            let mut interval = tokio::time::interval(std::time::Duration::from_secs(15));
            loop {
                tokio::select! {
                    _ = interval.tick() => {}
                    _ = sync_notify.notified() => {
                        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
                    }
                }
                let sync_pool = app_handle_sync.state::<state::AppState>().pool().await;
                let _ = crate::application::sync::reconcile_sync_network(
                    &sync_pool,
                    &sync_runtime,
                    &sync_notify,
                    &on_sync_applied,
                )
                .await;
                if let Ok(applied) = crate::application::sync::run_sync_cycle_with_progress(
                    &sync_pool,
                    &sync_http,
                    &sync_runtime,
                    |progress| {
                        let _ = app_handle_sync.emit("sync://progress", &progress);
                    },
                )
                .await
                {
                    if applied {
                        let _ = crate::application::notifications::reconcile_calendar_meeting_notifications(
                            &sync_pool,
                            None,
                        )
                        .await;
                        notif_notify_for_sync.notify_one();
                        let _ = app_handle_sync.emit("teambin://notifications-updated", ());
                        let _ = app_handle_sync.emit("sync://updated", ());
                    }
                }
                if let Ok(snapshot) =
                    crate::application::sync::get_sync_status(&sync_pool, &sync_runtime).await
                {
                    let _ = app_handle_sync.emit("sync://status-changed", &snapshot);
                }
            }
        });

        Ok(())
    });

    #[cfg(desktop)]
    let builder = builder.on_window_event(|window, event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            if window.label() == "main" {
                let _ = window.hide();
                api.prevent_close();
            }
        }
    });

    builder
        .invoke_handler(tauri::generate_handler![
            commands::system::health_check,
            commands::system::migration_status,
            commands::system::app_locale_set,
            commands::updates::update_check,
            commands::updates::update_install,
            commands::meetings::meeting_note_list,
            commands::meetings::meeting_note_get,
            commands::meetings::meeting_note_save,
            commands::meetings::meeting_note_delete,
            commands::meetings::post_mortem_list,
            commands::meetings::post_mortem_get,
            commands::meetings::post_mortem_save,
            commands::meetings::meeting_attachment_list,
            commands::meetings::meeting_attachment_create,
            commands::meetings::meeting_attachment_update,
            commands::meetings::meeting_attachment_delete,
            commands::meetings::meeting_attachment_read,
            commands::meetings::one_on_one_analysis_run,
            commands::meetings::one_on_one_analysis_list,
            commands::meetings::one_on_one_analysis_delete,
            commands::meetings::one_on_one_analysis_cancel,
            commands::meetings::one_on_one_analysis_running,
            commands::meetings::one_on_one_analysis_progress,
            commands::meetings::meeting_note_action_items,
            commands::meetings::meeting_transcript_get,
            commands::meetings::meeting_transcript_clear,
            commands::meetings::transcription_languages,
            commands::meetings::transcription_start,
            commands::meetings::transcription_can_separate_voices,
            commands::meetings::transcription_audio,
            commands::meetings::transcription_stop,
            commands::meetings::one_on_one_open_items,
            commands::meetings::one_on_one_overview,
            commands::meetings::one_on_one_cadence_set,
            commands::competencies::competency_list,
            commands::competencies::competency_save,
            commands::competencies::competency_reorder,
            commands::competencies::competency_archive,
            commands::competencies::competency_reset_defaults,
            commands::competencies::one_on_one_scores_get,
            commands::competencies::one_on_one_score_save,
            commands::availability::time_off_list,
            commands::availability::time_off_save,
            commands::availability::time_off_delete,
            commands::availability::hour_leave_list,
            commands::availability::hour_leave_save,
            commands::availability::hour_leave_delete,
            commands::availability::work_location_list,
            commands::availability::work_location_save,
            commands::availability::work_location_delete,
            commands::availability::location_plan_set,
            commands::availability::holiday_list,
            commands::availability::holiday_save,
            commands::availability::holiday_delete,
            commands::availability::person_schedule_set,
            commands::availability::availability_overview,
            commands::preferences::workspace_preferences_get,
            commands::preferences::workspace_my_team_set,
            commands::system::tls_certificates,
            commands::system::tls_certificate_trust,
            commands::system::tls_certificate_remove,
            commands::workspace::workspace_list,
            commands::workspace::workspace_get,
            commands::workspace::workspace_create,
            commands::workspace::workspace_update,
            commands::workspace::workspace_delete,
            commands::workspace::workspace_seed_sample,
            commands::workspace::team_list,
            commands::workspace::team_create,
            commands::workspace::team_update,
            commands::workspace::team_delete,
            commands::workspace::person_list,
            commands::workspace::person_create,
            commands::workspace::person_update,
            commands::workspace::person_delete,
            commands::operations::checklist_template_list,
            commands::operations::checklist_template_create,
            commands::operations::checklist_template_update,
            commands::operations::checklist_template_delete,
            commands::operations::checklist_instance_list,
            commands::operations::checklist_generate,
            commands::operations::task_template_list,
            commands::operations::task_template_usage,
            commands::operations::task_template_create,
            commands::operations::task_template_update,
            commands::operations::task_template_delete,
            commands::operations::task_list,
            commands::operations::task_label_list,
            commands::operations::task_label_create,
            commands::operations::task_label_update,
            commands::operations::task_label_delete,
            commands::operations::task_delete,
            commands::operations::task_list_range,
            commands::operations::task_get,
            commands::operations::task_generate,
            commands::operations::task_quick_create,
            commands::operations::task_update_meta,
            commands::operations::task_set_execution_status,
            commands::operations::task_transition_execution,
            commands::operations::task_set_verification_status,
            commands::operations::task_postpone,
            commands::operations::task_events,
            commands::operations::postponement_events,
            commands::operations::task_history_event_delete,
            commands::operations::task_history_clear,
            commands::jira::task_jira_link_list,
            commands::jira::workspace_task_jira_links_list,
            commands::jira::task_jira_link_create,
            commands::jira::task_jira_link_delete,
            commands::quality::observation_list,
            commands::quality::observation_create,
            commands::quality::observation_resolve,
            commands::quality::follow_up_action_list,
            commands::quality::follow_ups_overview,
            commands::quality::follow_up_action_create,
            commands::quality::follow_up_action_update,
            commands::quality::follow_up_action_delete,
            commands::quality::follow_up_action_set_status,
            commands::quality::follow_up_action_create_task,
            commands::quality::follow_up_add_update,
            commands::quality::follow_up_delete_update,
            commands::quality::follow_up_list_updates,
            commands::quality::flagged_blocker_resolve,
            commands::quality::review_list,
            commands::quality::review_list_workspace,
            commands::quality::review_create,
            commands::quality::review_update,
            commands::quality::review_delete,
            commands::quality::evidence_list,
            commands::quality::evidence_create,
            commands::quality::evidence_create_link,
            commands::quality::evidence_create_text,
            commands::quality::evidence_read,
            commands::quality::evidence_verify,
            commands::jira::jira_connection_list,
            commands::jira::jira_connection_create,
            commands::jira::jira_connection_delete,
            commands::jira::jira_connection_set_project,
            commands::jira::jira_connection_update_settings,
            commands::jira::jira_connection_update_pat,
            commands::jira::jira_connection_test,
            commands::jira::jira_board_list,
            commands::jira::jira_board_columns,
            commands::jira::jira_status_mapping_settings,
            commands::jira::jira_status_mapping_settings_save,
            commands::jira::jira_project_list,
            commands::jira::jira_project_discover,
            commands::jira::jira_user_list,
            commands::jira::jira_user_discover,
            commands::jira::jira_user_map,
            commands::jira::jira_user_download_avatar,
            commands::jira::jira_search,
            commands::jira::jira_issue_list,
            commands::jira::jira_issue_links_list,
            commands::jira::jira_issue_import,
            commands::jira::jira_get_issue_for_task,
            commands::jira::jira_issue_changelog,
            commands::jira::jira_sync,
            commands::jira::jira_sync_run_list,
            commands::jira::sync_linked_jira_tasks,
            commands::jira::jira_time_repair_preview,
            commands::jira::jira_time_repair_apply,
            commands::jira::jira_create_issue_from_task,
            commands::analytics::kpi_definition_list,
            commands::analytics::kpi_definition_create,
            commands::analytics::kpi_snapshot_generate,
            commands::analytics::kpi_snapshot_list,
            commands::analytics::report_snapshot_generate,
            commands::analytics::report_snapshot_list,
            commands::analytics::team_effectiveness_breakdown,
            commands::analytics::personal_kpi_analysis,
            commands::analytics::saved_report_save,
            commands::analytics::saved_report_list,
            commands::analytics::saved_report_get,
            commands::analytics::saved_report_delete,
            commands::analytics::analytics_settings_get,
            commands::analytics::analytics_settings_save,
            commands::backup::backup_create,
            commands::backup::backup_list,
            commands::backup::backup_validate,
            commands::backup::backup_restore,
            commands::backup::global_search,
            commands::desktop::widget_open_main,
            commands::desktop::widget_hide_window,
            commands::desktop::widget_show_hud,
            commands::desktop::widget_toggle_popover,
            commands::desktop::widget_toggle_mini,
            commands::desktop::print_webview,
            commands::desktop::save_text_file,
            commands::desktop::save_one_on_one_pdf,
            commands::desktop::save_post_mortem_pdf,
            commands::desktop::preview_post_mortem_pdf,
            commands::operations::task_reorder,
            commands::calendars::calendar_connection_list,
            commands::calendars::calendar_connection_create,
            commands::calendars::calendar_connection_update,
            commands::calendars::calendar_connection_toggle,
            commands::calendars::calendar_connection_delete,
            commands::calendars::calendar_connection_sync,
            commands::calendars::calendar_connection_test,
            commands::calendars::calendar_connection_username,
            commands::calendars::calendar_connection_diagnostics,
            commands::calendars::calendar_import_ics,
            commands::mail::mail_accounts,
            commands::mail::mail_inbox,
            commands::mail::mail_message_body,
            commands::mail::mail_attachment_data,
            commands::mail::mail_attachment_save,
            commands::documents::documents_settings_get,
            commands::documents::documents_library_set,
            commands::documents::documents_recordings_folder_set,
            commands::documents::documents_category_save,
            commands::documents::documents_category_delete,
            commands::documents::documents_source_add,
            commands::documents::documents_source_update,
            commands::documents::documents_source_remove,
            commands::documents::documents_scan,
            commands::documents::documents_library_sync,
            commands::documents::documents_import_paths,
            commands::documents::documents_search,
            commands::documents::documents_facets,
            commands::documents::documents_item_get,
            commands::documents::documents_item_create,
            commands::documents::documents_item_update,
            commands::documents::documents_item_delete,
            commands::documents::documents_item_link_add,
            commands::documents::documents_item_link_remove,
            commands::documents::documents_for_target,
            commands::documents::documents_tags,
            commands::documents::documents_folders_list,
            commands::documents::documents_folder_save,
            commands::documents::documents_folder_delete,
            commands::documents::documents_items_move,
            commands::documents::documents_items_copy,
            commands::documents::documents_folder_copy,
            commands::documents::documents_folder_links,
            commands::documents::documents_archive_list,
            commands::documents::documents_archive_copy,
            commands::documents::documents_sheet_preview,
            commands::documents::documents_file_read,
            commands::documents::documents_markdown_read,
            commands::documents::documents_markdown_save,
            commands::documents::documents_file_open,
            commands::documents::documents_folder_open,
            commands::documents::documents_pick_folder,
            commands::documents::documents_ai_export,
            commands::documents::documents_ai_import,
            commands::documents::documents_agent_settings_get,
            commands::documents::documents_agent_settings_save,
            commands::documents::documents_agent_status,
            commands::documents::documents_agent_test,
            commands::documents::documents_agent_run,
            commands::documents::documents_folder_proposals_list,
            commands::documents::documents_folder_proposals_apply,
            commands::documents::documents_folder_proposals_dismiss,
            commands::documents::documents_agent_cancel,
            commands::documents::documents_agent_current,
            commands::calendars::calendar_event_list,
            commands::calendars::calendar_event_control,
            commands::calendars::calendar_event_create_task,
            commands::desktop::open_external_url,
            commands::desktop::open_app_settings,
            commands::sync::sync_status_get,
            commands::sync::sync_peers_list,
            commands::sync::sync_now,
            commands::sync::sync_pair_create,
            commands::sync::sync_pair_accept,
            commands::sync::sync_device_rename,
            commands::sync::sync_preview_peer,
            commands::sync::sync_peer_revoke,
            commands::sync::sync_relay_config_save,
            commands::sync::sync_p2p_config_save,
            commands::notifications::notification_list,
            commands::notifications::notification_counts,
            commands::notifications::notification_mark_read,
            commands::notifications::notification_mark_all_read,
            commands::notifications::notification_cancel,
            commands::notifications::notification_cancel_all_scheduled,
            commands::notifications::notification_reschedule,
            commands::notifications::notification_delete,
            commands::notifications::notification_clear_history,
            commands::notifications::notification_create_custom,
            commands::notifications::notification_group_preferences_list,
            commands::notifications::notification_group_preference_update,
            commands::notifications::notification_reconcile_calendar,
            commands::notifications::notification_platform_status,
            commands::notifications::notification_request_platform_permission,
            commands::notifications::notification_open_android_channel_settings,
            commands::notifications::notification_consume_pending_open,
            commands::notifications::notification_send_test
        ])
        .build(tauri::generate_context!())
        .expect("error while building TeamBin")
        .run(|_app_handle, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen {
                has_visible_windows,
                ..
            } = _event
            {
                if !has_visible_windows {
                    tray::show_main_window(_app_handle);
                }
            }
        });
}

#[cfg(test)]
mod tests;
