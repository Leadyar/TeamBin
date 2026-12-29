# Command reference

The frontend talks to Rust only through Tauri commands. Each handler lives in
`src-tauri/src/commands/<module>.rs`, is registered in `src-tauri/src/lib.rs`,
and its Tauri name is the function name. Frontend clients live in
`src/lib/tauri.ts` (core) and `src/lib/tauri/<area>.ts`.

## Conventions

- Names are `<aggregate>_<verb>` (`task_postpone`, `jira_issue_import`).
- Requests and responses are explicit DTOs, never raw database rows.
- List commands define their filtering, pagination, and stable sort order.
- Errors are returned as `AppError` (`src-tauri/src/error.rs`) with a safe
  message; secrets and full remote payloads are never included.
- Commands that mutate data call `commands::notify_changed` (emits
  `teambin://data-changed` and wakes sync) or `notify_sync` (wakes sync only).

## Commands by module

203 commands are registered. When you add, rename, or remove one, update this
table.

| Module | Commands |
| --- | --- |
| `meetings` | `meeting_note_{list,get,save,delete}`, `meeting_note_action_items`, `one_on_one_open_items`, `one_on_one_overview`, `one_on_one_cadence_set`, `meeting_transcript_{get,clear}`, `transcription_{languages,can_separate_voices,start,audio,stop}` |
| `availability` | `time_off_{list,save,delete}`, `hour_leave_{list,save,delete}`, `work_location_{list,save,delete}`, `location_plan_set`, `holiday_{list,save,delete}`, `person_schedule_set`, `availability_overview` |
| `preferences` | `workspace_preferences_get`, `workspace_my_team_set` |
| `system` | `health_check`, `migration_status`, `app_locale_set`, `tls_certificates`, `tls_certificate_trust`, `tls_certificate_remove` |
| `workspace` | `workspace_list`, `workspace_get`, `workspace_create`, `workspace_update`, `workspace_delete`, `workspace_seed_sample`, `team_list`, `team_create`, `team_update`, `team_delete`, `person_list`, `person_create`, `person_update`, `person_delete` |
| `operations` | `checklist_template_{list,create,update,delete}`, `checklist_instance_list`, `checklist_generate`, `task_template_{list,create,update,delete}`, `task_template_usage`, `task_list`, `task_list_range`, `task_get`, `task_generate`, `task_quick_create`, `task_update_meta`, `task_set_execution_status`, `task_transition_execution`, `task_set_verification_status`, `task_postpone`, `task_reorder`, `task_delete`, `task_events`, `postponement_events`, `task_history_event_delete`, `task_history_clear`, `task_label_{list,create,update,delete}` |
| `quality` | `observation_{list,create,resolve}`, `review_{list,create,update,delete}`, `evidence_{list,create,create_link,create_text,read,verify}`, `follow_up_action_{list,create,update,delete,set_status,create_task}`, `follow_ups_overview`, `follow_up_add_update`, `follow_up_delete_update`, `follow_up_list_updates`, `flagged_blocker_resolve` |
| `jira` | `jira_connection_{list,create,delete,test,set_project,update_settings,update_pat}`, `jira_project_{list,discover}`, `jira_board_list`, `jira_board_columns`, `jira_status_mapping_settings`, `jira_status_mapping_settings_save`, `jira_user_{list,discover,map,download_avatar}`, `jira_search`, `jira_issue_list`, `jira_issue_links_list`, `jira_issue_import`, `jira_issue_changelog`, `jira_get_issue_for_task`, `jira_create_issue_from_task`, `jira_sync`, `jira_sync_run_list`, `sync_linked_jira_tasks`, `jira_time_repair_{preview,apply}`, `task_jira_link_{list,create,delete}`, `workspace_task_jira_links_list` |
| `calendars` | `calendar_connection_{list,create,update,toggle,delete,sync,diagnostics}`, `calendar_import_ics`, `calendar_event_list`, `calendar_event_control`, `calendar_event_create_task` |
| `analytics` | `kpi_definition_{list,create}`, `kpi_snapshot_{generate,list}`, `report_snapshot_{generate,list}`, `team_effectiveness_breakdown`, `personal_kpi_analysis`, `saved_report_{save,list,get,delete,open_folder}` |
| `backup` | `backup_create`, `backup_list`, `backup_validate`, `backup_restore`, `global_search` |
| `sync` | `sync_status_get`, `sync_peers_list`, `sync_now`, `sync_pair_create`, `sync_pair_accept`, `sync_preview_peer`, `sync_peer_revoke`, `sync_relay_config_save`, `sync_p2p_config_save` |
| `notifications` | `notification_{list,counts,mark_read,mark_all_read,cancel,cancel_all_scheduled,reschedule,delete,clear_history,create_custom,send_test}`, `notification_group_preferences_list`, `notification_group_preference_update`, `notification_reconcile_calendar`, `notification_platform_status`, `notification_request_platform_permission`, `notification_open_android_channel_settings`, `notification_consume_pending_open` |
| `mail` | `mail_accounts`, `mail_inbox`, `mail_message_body`, `mail_attachment_data`, `mail_attachment_save` |
| `documents` | `documents_settings_get`, `documents_library_set`, `documents_recordings_folder_set` (where recordings without a meeting are stored), `documents_category_{save,delete}`, `documents_source_{add,update,remove}`, `documents_scan`, `documents_library_sync` (picks up changes made in the library folder outside the app; ADR 0016), `documents_import_paths` (copies dropped files and folders; ADR 0012), `documents_search`, `documents_facets`, `documents_item_{get,create,update,delete}`, `documents_item_link_{add,remove}` (a document `id` or a `folderId`), `documents_for_target` (returns `{ items, folders }`), `documents_folders_list`, `documents_folder_{save,delete}`, `documents_items_{move,copy}`, `documents_folder_copy`, `documents_folder_links`, `documents_archive_{list,copy}` (task evidence, meeting images, post-mortems, and meeting notes; ADR 0014), `documents_sheet_preview`, `documents_tags`, `documents_file_{read,open}`, `documents_markdown_{read,save}` (whole text of a Markdown file; ADR 0019), `documents_pick_folder`, `documents_ai_{export,import}`, `documents_agent_{settings_get,settings_save,status,test,run,cancel,current}` (`run` takes `mode`: `categories` or `folders`), `documents_folder_proposals_{list,apply,dismiss}` (ADR 0013) |
| `desktop` | `widget_open_main`, `widget_hide_window`, `widget_show_hud`, `widget_toggle_popover`, `widget_toggle_mini`, `print_webview`, `open_external_url`, `open_app_settings` |

`{a,b}` is shorthand: `review_{list,create}` means `review_list` and
`review_create`.

## Events emitted to the frontend

| Event | Payload | Emitted when |
| --- | --- | --- |
| `teambin://data-changed` | workspace ID | A local mutation changed workspace data (keeps windows and widgets in step). |
| `sync://updated` | none | Remote changes were applied locally. |
| `sync://status-changed` | `SyncStatusSnapshot` | Connection mode, pending count, or peers changed. |
| `sync://progress` | `SyncProgressEvent` | A sync cycle reports progress. |
| `teambin://notifications-updated` | none | Notifications were created, delivered, or reconciled. |
| `teambin://tls-certificate-rejected` | none | A server presented a certificate that failed verification and is not trusted (once per certificate per session). |
| `documents://scan-progress` | `{ sourceId, processed, total }` | A document scan checked another 10 files of a source folder; an import of dropped files reports with `sourceId: "import"`. |
| `documents://agent-progress` | `{ workspaceId, processed, total, inFlight, finished }` | An AI agent run sent or applied a batch of documents (`inFlight` is the batch Claude is reading), and once more with `finished: true` when the run ends for any reason. |
