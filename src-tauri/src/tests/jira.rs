use super::support::temp_pool;
use crate::application::{jira_sync, operations, workspace};
use crate::domain::types::*;
use crate::infrastructure::credentials::CredentialStore;
use crate::infrastructure::credentials::MemoryCredentialStore;
use crate::infrastructure::jira::{
    BoxFuture, JiraClient, JiraError, JiraIssue, JiraIssueCreateResponse, JiraIssueFields,
    JiraIssueLink, JiraLinkType, JiraLinkedIssue, JiraNamedValue, JiraParent, JiraProject,
    JiraSearchResponse, JiraSelf, JiraTransition, JiraUser,
};
use std::sync::atomic::{AtomicUsize, Ordering};

pub(super) struct FixtureJiraClient {
    unauthorized: bool,
    search_calls: AtomicUsize,
    last_jql: std::sync::Mutex<Option<String>>,
    deactivated_usernames: std::sync::Mutex<std::collections::HashSet<String>>,
    last_created_payload: std::sync::Mutex<Option<serde_json::Value>>,
    pub(super) custom_issues: std::sync::Mutex<std::collections::HashMap<String, JiraIssue>>,
    pub(super) changelogs: std::sync::Mutex<std::collections::HashMap<String, serde_json::Value>>,
}

impl FixtureJiraClient {
    pub(super) fn ok() -> Self {
        Self {
            unauthorized: false,
            search_calls: AtomicUsize::new(0),
            last_jql: std::sync::Mutex::new(None),
            deactivated_usernames: std::sync::Mutex::new(std::collections::HashSet::new()),
            last_created_payload: std::sync::Mutex::new(None),
            custom_issues: std::sync::Mutex::new(std::collections::HashMap::new()),
            changelogs: std::sync::Mutex::new(std::collections::HashMap::new()),
        }
    }
    fn unauthorized() -> Self {
        Self {
            unauthorized: true,
            search_calls: AtomicUsize::new(0),
            last_jql: std::sync::Mutex::new(None),
            deactivated_usernames: std::sync::Mutex::new(std::collections::HashSet::new()),
            last_created_payload: std::sync::Mutex::new(None),
            custom_issues: std::sync::Mutex::new(std::collections::HashMap::new()),
            changelogs: std::sync::Mutex::new(std::collections::HashMap::new()),
        }
    }
    pub(super) fn sample_issue(
        id: &str,
        key: &str,
        summary: &str,
        updated: &str,
        is_deact: bool,
    ) -> JiraIssue {
        JiraIssue {
            id: id.to_owned(),
            key: key.to_owned(),
            fields: JiraIssueFields {
                summary: Some(summary.to_owned()),
                description: Some(serde_json::json!("Sample description text")),
                priority: Some(JiraNamedValue {
                    id: None,
                    key: None,
                    name: Some("High".to_owned()),
                }),
                updated: Some(updated.to_owned()),
                created: Some("2026-10-01T08:00:00.000+0330".to_owned()),
                resolutiondate: None,
                status: Some(JiraNamedValue {
                    id: None,
                    key: None,
                    name: Some("In Progress".to_owned()),
                }),
                issuetype: Some(JiraNamedValue {
                    id: None,
                    key: None,
                    name: Some("Story".to_owned()),
                }),
                assignee: Some(JiraUser {
                    account_id: Some("jira-acc-1".to_owned()),
                    name: Some("jdoe".to_owned()),
                    display_name: if is_deact {
                        Some("Jane Doe (غیرفعال)".to_owned())
                    } else {
                        Some("Jane Doe".to_owned())
                    },
                    email_address: Some("jane@example.local".to_owned()),
                    active: Some(!is_deact),
                    avatar_urls: None,
                }),
                project: Some(JiraNamedValue {
                    id: None,
                    key: Some("OPS".to_owned()),
                    name: Some("Operations".to_owned()),
                }),
                parent: Some(JiraParent {
                    key: Some("OPS-1".to_owned()),
                }),
                labels: vec!["ops".to_owned(), "security".to_owned()],
                issuelinks: Some(vec![JiraIssueLink {
                    id: Some("link-1".to_owned()),
                    link_type: Some(JiraLinkType {
                        name: Some("Relates".to_owned()),
                        inward: Some("relates to".to_owned()),
                        outward: Some("relates to".to_owned()),
                    }),
                    inward_issue: Some(JiraLinkedIssue {
                        key: Some("OPS-2".to_owned()),
                    }),
                    outward_issue: None,
                }]),
            },
        }
    }
}

impl JiraClient for FixtureJiraClient {
    fn current_user(&self) -> BoxFuture<'_, Result<JiraSelf, JiraError>> {
        Box::pin(async move {
            if self.unauthorized {
                return Err(JiraError::Unauthorized);
            }
            Ok(JiraSelf {
                account_id: Some("jira-acc-1".to_owned()),
                name: Some("jdoe".to_owned()),
                display_name: Some("Jane Doe".to_owned()),
                email_address: Some("jane@example.local".to_owned()),
            })
        })
    }

    fn projects(&self) -> BoxFuture<'_, Result<Vec<JiraProject>, JiraError>> {
        Box::pin(async move {
            Ok(vec![JiraProject {
                id: "10000".to_owned(),
                key: "OPS".to_owned(),
                name: "Operations".to_owned(),
            }])
        })
    }

    fn assignable_users(
        &self,
        _project_key: &str,
    ) -> BoxFuture<'_, Result<Vec<JiraUser>, JiraError>> {
        let deact = self.deactivated_usernames.lock().unwrap().clone();
        Box::pin(async move {
            let mut avatar_map = std::collections::HashMap::new();
            avatar_map.insert(
                "48x48".to_owned(),
                "https://example.local/secure/useravatar?id=101".to_owned(),
            );
            let mut list = Vec::new();
            if !deact.contains("jdoe") {
                list.push(JiraUser {
                    account_id: Some("jira-acc-1".to_owned()),
                    name: Some("jdoe".to_owned()),
                    display_name: Some("Jane Doe".to_owned()),
                    email_address: Some("jane@example.local".to_owned()),
                    active: Some(true),
                    avatar_urls: Some(avatar_map.clone()),
                });
            }
            list.push(JiraUser {
                account_id: Some("jira-acc-inactive-1".to_owned()),
                name: Some("inactive_bob".to_owned()),
                display_name: Some("Bob (غیرفعال)".to_owned()),
                email_address: Some("bob@example.local".to_owned()),
                active: Some(false),
                avatar_urls: None,
            });
            Ok(list)
        })
    }

    fn user(
        &self,
        username: Option<&str>,
        _account_id: Option<&str>,
    ) -> BoxFuture<'_, Result<JiraUser, JiraError>> {
        let is_deact =
            username.is_some_and(|u| self.deactivated_usernames.lock().unwrap().contains(u));
        Box::pin(async move {
            let mut avatar_map = std::collections::HashMap::new();
            avatar_map.insert(
                "48x48".to_owned(),
                "https://example.local/secure/useravatar?id=101".to_owned(),
            );
            if is_deact {
                Ok(JiraUser {
                    account_id: Some("jira-acc-1".to_owned()),
                    name: Some("jdoe".to_owned()),
                    display_name: Some("Jane Doe (غیرفعال)".to_owned()),
                    email_address: Some("jane@example.local".to_owned()),
                    active: Some(false),
                    avatar_urls: Some(avatar_map),
                })
            } else {
                Ok(JiraUser {
                    account_id: Some("jira-acc-1".to_owned()),
                    name: Some("jdoe".to_owned()),
                    display_name: Some("Jane Doe".to_owned()),
                    email_address: Some("jane@example.local".to_owned()),
                    active: Some(true),
                    avatar_urls: Some(avatar_map),
                })
            }
        })
    }

    fn download_avatar(
        &self,
        _avatar_url: &str,
    ) -> BoxFuture<'_, Result<(Vec<u8>, String), JiraError>> {
        Box::pin(async move {
            Ok((
                vec![137, 80, 78, 71, 13, 10, 26, 10],
                "image/png".to_owned(),
            ))
        })
    }

    fn search_issues(
        &self,
        jql: &str,
        start_at: i64,
        max_results: i64,
    ) -> BoxFuture<'_, Result<JiraSearchResponse, JiraError>> {
        *self.last_jql.lock().unwrap() = Some(jql.to_owned());
        let is_deact = self.deactivated_usernames.lock().unwrap().contains("jdoe");
        Box::pin(async move {
            let call = self.search_calls.fetch_add(1, Ordering::SeqCst);
            let issues = if call == 0 && start_at == 0 {
                vec![
                    Self::sample_issue(
                        "101",
                        "OPS-10",
                        "Rotate API keys",
                        "2026-01-05T10:00:00.000+0000",
                        is_deact,
                    ),
                    Self::sample_issue(
                        "102",
                        "OPS-11",
                        "Verify backup restore",
                        "2026-01-06T12:00:00.000+0000",
                        is_deact,
                    ),
                ]
            } else {
                vec![Self::sample_issue(
                    "101",
                    "OPS-10",
                    "Rotate API keys (refreshed)",
                    "2026-01-07T08:00:00.000+0000",
                    is_deact,
                )]
            };
            let total = issues.len() as i64;
            Ok(JiraSearchResponse {
                start_at,
                max_results,
                total,
                issues,
            })
        })
    }

    fn issue(&self, issue_key: &str) -> BoxFuture<'_, Result<JiraIssue, JiraError>> {
        let key = issue_key.to_owned();
        let is_deact = self.deactivated_usernames.lock().unwrap().contains("jdoe");
        let custom = self.custom_issues.lock().unwrap().get(&key).cloned();
        Box::pin(async move {
            if let Some(ci) = custom {
                return Ok(ci);
            }
            Ok(Self::sample_issue(
                "101",
                &key,
                "Rotate API keys",
                "2026-01-05T10:00:00.000+0000",
                is_deact,
            ))
        })
    }

    fn create_issue(
        &self,
        payload: &serde_json::Value,
    ) -> BoxFuture<'_, Result<JiraIssueCreateResponse, JiraError>> {
        *self.last_created_payload.lock().unwrap() = Some(payload.clone());
        Box::pin(async move {
            Ok(JiraIssueCreateResponse {
                id: "10999".to_owned(),
                key: "OPS-99".to_owned(),
                self_url: Some("https://jira.local/rest/api/2/issue/10999".to_owned()),
            })
        })
    }

    fn transitions(
        &self,
        _issue_key: &str,
    ) -> BoxFuture<'_, Result<Vec<JiraTransition>, JiraError>> {
        Box::pin(async move {
            Ok(vec![JiraTransition {
                id: "21".to_owned(),
                name: "Ready to Develop".to_owned(),
                to: Some(JiraNamedValue {
                    id: Some("3".to_owned()),
                    key: None,
                    name: Some("ready to develop".to_owned()),
                }),
            }])
        })
    }

    fn transition_issue(
        &self,
        _issue_key: &str,
        _transition_id: &str,
    ) -> BoxFuture<'_, Result<(), JiraError>> {
        Box::pin(async move { Ok(()) })
    }

    fn changelog(&self, issue_key: &str) -> BoxFuture<'_, Result<serde_json::Value, JiraError>> {
        let key = issue_key.to_string();
        let custom = self.changelogs.lock().unwrap().get(&key).cloned();
        // A stored `null` stands for a history that Jira refuses to return.
        Box::pin(async move {
            match custom {
                Some(serde_json::Value::Null) => Err(JiraError::Remote {
                    status: 404,
                    detail: None,
                }),
                Some(value) => Ok(value),
                None => Ok(serde_json::json!({ "histories": [] })),
            }
        })
    }
}

#[tokio::test]
async fn jira_fixture_sync_is_idempotent_redacts_secrets_and_supports_user_and_task_links() {
    let pool = temp_pool().await;
    let creds = MemoryCredentialStore::default();
    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Core".to_owned(),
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
            first_name: Some("Jane Doe".to_owned()),
            last_name: None,
            role: None,
            avatar_url: None,
            email: Some("jane@example.local".to_owned()),
            phone: None,
            date_of_birth: None,
        },
    )
    .await
    .unwrap();
    let backup_person = workspace::person_create(
        &pool,
        CreatePersonInput {
            workspace_id: ws.id.clone(),
            team_id: None,
            first_name: Some("Backup reviewer".to_owned()),
            last_name: None,
            role: None,
            avatar_url: None,
            email: Some("backup@example.local".to_owned()),
            phone: None,
            date_of_birth: None,
        },
    )
    .await
    .unwrap();

    let connection = jira_sync::jira_connection_create(
        &pool,
        &creds,
        CreateJiraConnectionInput {
            workspace_id: ws.id.clone(),
            name: "DC Jira".to_owned(),
            base_url: "https://jira.example.local".to_owned(),
            personal_access_token: "super-secret-pat-value".to_owned(),
            selected_project_key: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(connection.selected_project_key, None);

    // Link connection to Jira project
    let linked_conn = jira_sync::jira_connection_set_project(
        &pool,
        crate::domain::types::SetJiraConnectionProjectInput {
            workspace_id: ws.id.clone(),
            connection_id: connection.id.clone(),
            project_key: Some("OPS".to_owned()),
        },
    )
    .await
    .unwrap();
    assert_eq!(linked_conn.selected_project_key.as_deref(), Some("OPS"));

    // Connected-task synchronization uses the saved Jira status mapping;
    // the fixture intentionally maps Jira's normal names explicitly.
    jira_sync::jira_status_mapping_settings_save(
        &pool,
        SaveJiraStatusMappingSettingsInput {
            workspace_id: ws.id.clone(),
            connection_id: connection.id.clone(),
            board_id: Some("42".to_owned()),
            board_name: Some("Engineering".to_owned()),
            mappings: vec![
                JiraStatusMappingInput {
                    jira_status_id: "10001".to_owned(),
                    jira_status_name: "In Progress".to_owned(),
                    // Deliberately use a non-default mapping to prove
                    // synchronization follows the settings panel.
                    execution_status: "ready_for_deploy".to_owned(),
                },
                JiraStatusMappingInput {
                    jira_status_id: "10002".to_owned(),
                    jira_status_name: "Done".to_owned(),
                    execution_status: "completed".to_owned(),
                },
            ],
        },
    )
    .await
    .unwrap();

    let serialized_conn = serde_json::to_string(&connection).unwrap();
    assert!(!serialized_conn.contains("super-secret-pat-value"));
    assert!(!serialized_conn.contains("credentialRef"));

    let unauth_client = FixtureJiraClient::unauthorized();
    assert!(
        jira_sync::jira_connection_test_with_client(&connection.id, &unauth_client)
            .await
            .is_err()
    );

    let client = FixtureJiraClient::ok();
    let projects =
        jira_sync::jira_project_discover_with_client(&pool, &ws.id, &connection.id, &client)
            .await
            .unwrap();
    assert_eq!(projects.len(), 1);
    assert_eq!(projects[0].project_key, "OPS");

    let users = jira_sync::jira_user_discover_with_client(&pool, &connection.id, "OPS", &client)
        .await
        .unwrap();
    assert_eq!(users.len(), 1);
    assert!(users[0].active);
    assert_eq!(users[0].display_name, "Jane Doe");

    let listed_users = jira_sync::jira_user_list(
        &pool,
        JiraConnectionInput {
            workspace_id: ws.id.clone(),
            connection_id: connection.id.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(listed_users.len(), 1);
    assert!(listed_users[0].active);

    let mapped = jira_sync::jira_user_map(
        &pool,
        JiraUserMapInput {
            workspace_id: ws.id.clone(),
            connection_id: connection.id.clone(),
            jira_user_id: users[0].id.clone(),
            person_id: Some(person.id.clone()),
        },
    )
    .await
    .unwrap();
    assert_eq!(mapped.person_id.as_deref(), Some(person.id.as_str()));

    let avatar_uri = jira_sync::jira_user_download_avatar_with_client(
        &pool,
        &connection.id,
        &users[0].id,
        &client,
    )
    .await
    .unwrap();
    assert!(avatar_uri.is_some());
    assert!(avatar_uri
        .as_ref()
        .unwrap()
        .starts_with("data:image/png;base64,"));

    let updated_people = workspace::person_list(
        &pool,
        WorkspaceIdInput {
            workspace_id: ws.id.clone(),
        },
    )
    .await
    .unwrap();
    let jane = updated_people.iter().find(|p| p.id == person.id).unwrap();
    assert_eq!(jane.avatar_url, avatar_uri);

    let run1 = jira_sync::jira_sync_with_client(&pool, &connection.id, "project = OPS", &client)
        .await
        .unwrap();
    assert_eq!(run1.status, "succeeded");
    assert_eq!(run1.imported_count, 2);
    assert_eq!(run1.updated_count, 0);

    // Incremental sync using previous cursor updates OPS-10 idempotently and formats date for Jira JQL.
    let run2 = jira_sync::jira_sync_with_client(&pool, &connection.id, "", &client)
        .await
        .unwrap();
    assert_eq!(run2.status, "succeeded");
    assert_eq!(run2.imported_count, 0);
    assert_eq!(run2.updated_count, 1);
    let jql_used = client.last_jql.lock().unwrap().clone().unwrap();
    assert!(jql_used.contains("updated >= \"2026-01-06 12:00\""));

    // Simulate Jira Data Center non-standard timezone offset cursor (e.g. Tehran timezone "+0330")
    sqlx::query("UPDATE jira_sync_runs SET cursor = '2026-10-07T13:51:49.000+0330' WHERE id = ?")
        .bind(&run2.id)
        .execute(&pool)
        .await
        .unwrap();
    let run3 = jira_sync::jira_sync_with_client(&pool, &connection.id, "", &client)
        .await
        .unwrap();
    assert_eq!(run3.status, "succeeded");
    let jql_used3 = client.last_jql.lock().unwrap().clone().unwrap();
    assert_eq!(
        jql_used3,
        "project = \"OPS\" AND updated >= \"2026-10-07 13:51\" ORDER BY updated ASC"
    );

    let stored_issues = jira_sync::jira_issue_list(
        &pool,
        JiraIssueListInput {
            workspace_id: ws.id.clone(),
            connection_id: Some(connection.id.clone()),
        },
    )
    .await
    .unwrap();
    assert_eq!(stored_issues.len(), 2);
    let ops10 = stored_issues
        .iter()
        .find(|i| i.issue_key == "OPS-10")
        .unwrap();
    assert_eq!(ops10.summary, "Rotate API keys (refreshed)");
    assert_eq!(ops10.parent_issue_key.as_deref(), Some("OPS-1"));
    assert_eq!(ops10.labels_json, "[\"ops\",\"security\"]");

    let links = jira_sync::jira_issue_links_list(
        &pool,
        JiraIssueInput {
            workspace_id: ws.id.clone(),
            connection_id: connection.id.clone(),
            issue_key: "OPS-10".to_owned(),
        },
    )
    .await
    .unwrap();
    assert_eq!(links.len(), 1);
    assert_eq!(links[0].linked_issue_key, "OPS-2");

    // Link imported Jira issue to a TeamBin task instance without merging aggregates.
    let tpl = operations::task_template_create(
        &pool,
        CreateTaskTemplateInput {
            workspace_id: ws.id.clone(),
            checklist_template_id: None,
            name: "Quarterly key rotation".to_owned(),
            description: None,
            default_assignee_id: None,
            default_assignee_ids: Some(vec![person.id.clone(), backup_person.id.clone()]),
            recurrence_type: "one_time".to_owned(),
            recurrence_rule: None,
            importance: None,
            outcome_visibility: None,
        },
    )
    .await
    .unwrap();
    let tasks = operations::task_generate(
        &pool,
        GenerateTasksInput {
            workspace_id: ws.id.clone(),
            template_id: tpl.id.clone(),
            first_due_at: "2026-01-10T09:00:00Z".to_owned(),
            count: 1,
        },
    )
    .await
    .unwrap();
    assert_eq!(tasks[0].assignee_id.as_deref(), Some(person.id.as_str()));
    assert_eq!(
        tasks[0].assignee_ids,
        serde_json::to_string(&vec![person.id.clone(), backup_person.id.clone()]).unwrap()
    );
    let task_link = operations::task_jira_link_create(
        &pool,
        CreateTaskJiraLinkInput {
            workspace_id: ws.id.clone(),
            task_instance_id: tasks[0].id.clone(),
            jira_issue_id: ops10.id.clone(),
            note: Some("Tracking ticket".to_owned()),
        },
    )
    .await
    .unwrap();
    assert_eq!(task_link.issue_key, "OPS-10");
    assert_eq!(
        task_link.issue_url.as_deref(),
        Some("https://jira.example.local/browse/OPS-10")
    );

    // Test syncing linked Jira tasks:
    let sync_res =
        jira_sync::sync_linked_jira_tasks_with_client(&pool, &ws.id, None, &connection.id, &client)
            .await
            .unwrap();
    assert!(sync_res.updated_issues_count >= 1);
    assert_eq!(sync_res.links.len(), 1);
    assert_eq!(sync_res.links[0].issue_key, "OPS-10");
    assert_eq!(
        sync_res.links[0].issue_status.as_deref(),
        Some("In Progress")
    );
    let linked_task = sync_res.tasks.iter().find(|t| t.id == tasks[0].id).unwrap();
    assert_eq!(linked_task.execution_status, "ready_for_deploy");
    assert!(linked_task.start_at.is_some());

    // Simulate OPS-10 being marked Done in Jira with changelog transitions
    client.changelogs.lock().unwrap().insert(
        "OPS-10".to_string(),
        serde_json::json!({
            "histories": [
                {
                    "created": "2026-10-01T08:30:00.000+0330",
                    "items": [
                        { "field": "status", "fromString": "Open", "toString": "In Progress" }
                    ]
                },
                {
                    "created": "2026-10-05T14:00:00.000+0330",
                    "items": [
                        { "field": "status", "fromString": "In Progress", "toString": "Done" }
                    ]
                }
            ]
        }),
    );
    let mut done_ops10 = FixtureJiraClient::sample_issue(
        "101",
        "OPS-10",
        "Rotate API keys",
        "2026-10-05T14:00:00.000+0330",
        false,
    );
    done_ops10.fields.status = Some(JiraNamedValue {
        id: Some("10002".to_string()),
        key: None,
        name: Some("Done".to_string()),
    });
    done_ops10.fields.resolutiondate = Some("2026-10-05T14:00:00.000+0330".to_string());
    client
        .custom_issues
        .lock()
        .unwrap()
        .insert("OPS-10".to_string(), done_ops10);

    // Sync linked Jira tasks again:
    let sync_res2 =
        jira_sync::sync_linked_jira_tasks_with_client(&pool, &ws.id, None, &connection.id, &client)
            .await
            .unwrap();
    assert_eq!(sync_res2.updated_tasks_count, 1);
    let completed_task = sync_res2
        .tasks
        .iter()
        .find(|t| t.id == tasks[0].id)
        .unwrap();
    assert_eq!(completed_task.execution_status, "completed");
    assert_eq!(
        completed_task.start_at.as_deref(),
        Some("2026-10-01T05:00:00+00:00")
    );
    assert_eq!(
        completed_task.completed_at.as_deref(),
        Some("2026-10-05T10:30:00+00:00")
    );
    // Jira completion must not rewrite the planned date.
    assert_eq!(completed_task.due_at, "2026-01-10T09:00:00+00:00");
    assert_eq!(completed_task.original_due_at, "2026-01-10T09:00:00+00:00");

    // The app may correct completion timestamps after Jira marks the task
    // done so KPI calculations use the user's precise times.
    let corrected_task = operations::task_update_meta(
        &pool,
        UpdateTaskInstanceMetaInput {
            workspace_id: ws.id.clone(),
            task_id: tasks[0].id.clone(),
            assignee_id: None,
            assignee_ids: None,
            labels: None,
            start_at: Some("2026-09-30T09:00:00Z".to_owned()),
            clear_start_at: None,
            completed_at: Some("2026-10-06T12:00:00Z".to_owned()),
            clear_completed_at: None,
            importance: None,
            outcome_visibility: None,
            deadline_at: None,
            clear_deadline: None,
            clear_due_at: None,
            created_at: Some("2026-09-20T12:00:00Z".to_owned()),
        },
    )
    .await
    .unwrap();
    assert_eq!(corrected_task.execution_status, "completed");
    assert_eq!(
        corrected_task.start_at.as_deref(),
        Some("2026-09-30T09:00:00+00:00")
    );
    assert_eq!(
        corrected_task.completed_at.as_deref(),
        Some("2026-10-06T12:00:00+00:00")
    );
    assert_eq!(corrected_task.due_at, "2026-01-10T09:00:00+00:00");
    assert_eq!(corrected_task.created_at, "2026-09-20T12:00:00+00:00");

    // A locally completed task remains authoritative even if Jira later
    // moves the issue back to an active status or reports newer dates.
    let mut reopened_ops10 = FixtureJiraClient::sample_issue(
        "101",
        "OPS-10",
        "Rotate API keys",
        "2026-11-01T14:00:00.000+0330",
        false,
    );
    reopened_ops10.fields.status = Some(JiraNamedValue {
        id: Some("10001".to_string()),
        key: None,
        name: Some("In Progress".to_string()),
    });
    reopened_ops10.fields.updated = Some("2026-11-01T14:00:00.000+0330".to_string());
    client
        .custom_issues
        .lock()
        .unwrap()
        .insert("OPS-10".to_string(), reopened_ops10);

    let sync_res3 =
        jira_sync::sync_linked_jira_tasks_with_client(&pool, &ws.id, None, &connection.id, &client)
            .await
            .unwrap();
    assert_eq!(sync_res3.updated_tasks_count, 0);
    let preserved_task = sync_res3
        .tasks
        .iter()
        .find(|t| t.id == tasks[0].id)
        .unwrap();
    assert_eq!(preserved_task.execution_status, "completed");
    assert_eq!(
        preserved_task.start_at.as_deref(),
        Some("2026-09-30T09:00:00+00:00")
    );
    assert_eq!(
        preserved_task.completed_at.as_deref(),
        Some("2026-10-06T12:00:00+00:00")
    );
    assert_eq!(preserved_task.due_at, "2026-01-10T09:00:00+00:00");
    assert_eq!(preserved_task.created_at, "2026-09-20T12:00:00+00:00");

    // Linking a Jira issue after local completion must follow the same
    // ownership rule and leave the app-entered timestamps untouched.
    let completed_before_link = operations::quick_create_task(
        &pool,
        QuickCreateTaskInput {
            workspace_id: ws.id.clone(),
            name: "Record exact completion time".to_owned(),
            description: None,
            checklist_template_id: None,
            assignee_id: None,
            assignee_ids: None,
            labels: None,
            start_at: Some("2026-10-10T08:00:00Z".to_owned()),
            qa_at: None,
            ready_at: None,
            due_at: "2026-10-10T09:00:00Z".to_owned(),
            deadline_at: None,
            execution_status: Some("completed".to_owned()),
            importance: None,
            outcome_visibility: None,
            created_at: Some("2026-10-01T08:00:00Z".to_owned()),
            completed_at: Some("2026-10-10T09:00:00Z".to_owned()),
        },
    )
    .await
    .unwrap();
    let post_completion_link = operations::task_jira_link_create(
        &pool,
        CreateTaskJiraLinkInput {
            workspace_id: ws.id.clone(),
            task_instance_id: completed_before_link.task.id.clone(),
            jira_issue_id: ops10.id.clone(),
            note: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(post_completion_link.issue_key, "OPS-10");
    assert_eq!(post_completion_link.jira_issue_id, ops10.id);

    // Linking by Jira issue key or numeric ID resolves canonical Jira issue UUID:
    let link_by_key = operations::task_jira_link_create(
        &pool,
        CreateTaskJiraLinkInput {
            workspace_id: ws.id.clone(),
            task_instance_id: completed_before_link.task.id.clone(),
            jira_issue_id: "ops-10".to_owned(),
            note: Some("via issue key".to_owned()),
        },
    )
    .await
    .unwrap();
    assert_eq!(link_by_key.issue_key, "OPS-10");
    assert_eq!(link_by_key.jira_issue_id, ops10.id);

    let link_by_numeric = operations::task_jira_link_create(
        &pool,
        CreateTaskJiraLinkInput {
            workspace_id: ws.id.clone(),
            task_instance_id: completed_before_link.task.id.clone(),
            jira_issue_id: ops10.jira_issue_id.clone(),
            note: Some("via numeric id".to_owned()),
        },
    )
    .await
    .unwrap();
    assert_eq!(link_by_numeric.issue_key, "OPS-10");
    assert_eq!(link_by_numeric.jira_issue_id, ops10.id);
    let linked_completed_task = operations::task_get(
        &pool,
        TaskInput {
            workspace_id: ws.id.clone(),
            task_id: completed_before_link.task.id.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(linked_completed_task.execution_status, "completed");
    assert_eq!(
        linked_completed_task.start_at.as_deref(),
        Some("2026-10-10T08:00:00+00:00")
    );
    assert_eq!(
        linked_completed_task.completed_at.as_deref(),
        Some("2026-10-10T09:00:00+00:00")
    );
    assert_eq!(linked_completed_task.due_at, "2026-10-10T09:00:00+00:00");

    // Test jira_get_issue_for_task:
    let test_client = reqwest::Client::new();
    let issue_for_task = jira_sync::jira_get_issue_for_task(
        &pool,
        &test_client,
        &creds,
        crate::domain::types::JiraGetIssueForTaskInput {
            workspace_id: ws.id.clone(),
            issue_key: "OPS-10".to_string(),
            connection_id: Some(connection.id.clone()),
        },
    )
    .await
    .unwrap();
    assert_eq!(issue_for_task.issue_key, "OPS-10");
    assert_eq!(issue_for_task.summary, "Rotate API keys");
    assert_eq!(issue_for_task.matched_person_id, Some(person.id.clone()));
    assert_eq!(issue_for_task.importance, "high");

    // Simulate Jane Doe becoming inactive in Jira:
    client
        .deactivated_usernames
        .lock()
        .unwrap()
        .insert("jdoe".to_owned());

    // Trigger sync:
    let run_deact =
        jira_sync::jira_sync_with_client(&pool, &connection.id, "project = OPS", &client)
            .await
            .unwrap();
    assert_eq!(run_deact.status, "succeeded");

    // Verify that jdoe is now marked inactive in jira_users and excluded from active jira_user_list
    let users_after_deact = jira_sync::jira_user_list(
        &pool,
        JiraConnectionInput {
            workspace_id: ws.id.clone(),
            connection_id: connection.id.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(users_after_deact.len(), 0);

    let is_db_inactive: i64 = sqlx::query_scalar(
        "SELECT active FROM jira_users WHERE connection_id = ? AND jira_username = 'jdoe'",
    )
    .bind(&connection.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(is_db_inactive, 0);

    // Delete Jira connection and verify full cascade of all related entities
    jira_sync::jira_connection_delete(
        &pool,
        &creds,
        crate::domain::types::JiraConnectionInput {
            workspace_id: ws.id.clone(),
            connection_id: connection.id.clone(),
        },
    )
    .await
    .unwrap();

    // 1. Connection deleted
    let conns = jira_sync::jira_connection_list(
        &pool,
        crate::domain::types::WorkspaceIdInput {
            workspace_id: ws.id.clone(),
        },
    )
    .await
    .unwrap();
    assert!(conns.is_empty());

    // 2. Secret deleted
    assert!(creds.get_secret(&connection.credential_ref).is_err());

    // 3. Issues deleted
    let remaining_issues = jira_sync::jira_issue_list(
        &pool,
        JiraIssueListInput {
            workspace_id: ws.id.clone(),
            connection_id: Some(connection.id.clone()),
        },
    )
    .await
    .unwrap();
    assert!(remaining_issues.is_empty());

    // 4. Issue links deleted
    let issue_links_count = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM jira_issue_links WHERE connection_id = ?",
    )
    .bind(&connection.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(issue_links_count, 0);

    // 5. Task jira links deleted
    let task_links_count =
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM task_jira_links WHERE workspace_id = ?")
            .bind(&ws.id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(task_links_count, 0);

    // 6. Projects and users deleted
    let projects_count =
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM jira_projects WHERE connection_id = ?")
            .bind(&connection.id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(projects_count, 0);

    let users_count =
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM jira_users WHERE connection_id = ?")
            .bind(&connection.id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(users_count, 0);

    // 7. Sync runs deleted
    let sync_runs_count =
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM jira_sync_runs WHERE connection_id = ?")
            .bind(&connection.id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(sync_runs_count, 0);
}

#[tokio::test]
async fn linked_task_gets_every_stage_from_the_jira_history_or_none() {
    let pool = temp_pool().await;
    let creds = MemoryCredentialStore::default();
    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Stage history".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();
    let connection = jira_sync::jira_connection_create(
        &pool,
        &creds,
        CreateJiraConnectionInput {
            workspace_id: ws.id.clone(),
            name: "Fixture Jira".to_owned(),
            base_url: "https://jira.example.com".to_owned(),
            personal_access_token: "stage-history-token".to_owned(),
            selected_project_key: None,
        },
    )
    .await
    .unwrap();
    jira_sync::jira_status_mapping_settings_save(
        &pool,
        SaveJiraStatusMappingSettingsInput {
            workspace_id: ws.id.clone(),
            connection_id: connection.id.clone(),
            board_id: None,
            board_name: None,
            mappings: [
                ("1", "In Progress", "in_progress"),
                ("2", "Ready for Release", "ready_for_deploy"),
                ("3", "Testing", "ready_for_qa"),
                ("4", "Blocked", "blocked"),
            ]
            .map(|(id, name, status)| JiraStatusMappingInput {
                jira_status_id: id.to_owned(),
                jira_status_name: name.to_owned(),
                execution_status: status.to_owned(),
            })
            .to_vec(),
        },
    )
    .await
    .unwrap();
    let client = FixtureJiraClient::ok();
    let set_status = |name: &str| {
        let mut issue = FixtureJiraClient::sample_issue(
            "101",
            "OPS-10",
            "Rotate API keys",
            "2026-10-05T14:00:00.000+0000",
            false,
        );
        issue.fields.created = Some("2026-10-01T08:00:00.000+0000".to_owned());
        issue.fields.status = Some(JiraNamedValue {
            id: None,
            key: None,
            name: Some(name.to_owned()),
        });
        client
            .custom_issues
            .lock()
            .unwrap()
            .insert("OPS-10".to_owned(), issue);
    };
    let set_history = |value: serde_json::Value| {
        client
            .changelogs
            .lock()
            .unwrap()
            .insert("OPS-10".to_owned(), value);
    };
    set_status("To Do");
    let issue = jira_sync::jira_issue_import_with_client(&pool, &connection.id, "OPS-10", &client)
        .await
        .unwrap();
    let task = operations::quick_create_task(
        &pool,
        QuickCreateTaskInput {
            workspace_id: ws.id.clone(),
            name: "Rotate API keys".to_owned(),
            description: None,
            checklist_template_id: None,
            assignee_id: None,
            assignee_ids: None,
            labels: None,
            start_at: None,
            qa_at: None,
            ready_at: None,
            due_at: "2026-10-20T09:00:00Z".to_owned(),
            deadline_at: None,
            execution_status: None,
            importance: None,
            outcome_visibility: None,
            created_at: Some("2026-10-01T08:00:00Z".to_owned()),
            completed_at: None,
        },
    )
    .await
    .unwrap()
    .task;
    operations::task_jira_link_create(
        &pool,
        CreateTaskJiraLinkInput {
            workspace_id: ws.id.clone(),
            task_instance_id: task.id.clone(),
            jira_issue_id: issue.id.clone(),
            note: None,
        },
    )
    .await
    .unwrap();

    // Without a history the status is known, but not when it changed.
    set_status("In Progress");
    set_history(serde_json::Value::Null);
    let result =
        jira_sync::sync_linked_jira_tasks_with_client(&pool, &ws.id, None, &connection.id, &client)
            .await
            .unwrap();
    assert_eq!(result.history_failed_keys, vec!["OPS-10".to_owned()]);
    assert_eq!(result.tasks[0].execution_status, "in_progress");
    assert_eq!(result.tasks[0].start_at, None);

    // Once it can be read, every round is stored with its own time.
    let entry = |id: &str, at: &str, from: &str, to: &str| {
        serde_json::json!({
            "id": id,
            "created": at,
            "items": [{ "field": "status", "fromString": from, "toString": to }],
        })
    };
    set_status("Ready for Release");
    set_history(serde_json::json!({ "histories": [
        entry("1", "2026-10-02T08:00:00.000+0000", "To Do", "In Progress"),
        entry("2", "2026-10-03T08:00:00.000+0000", "In Progress", "Ready for Release"),
        entry("3", "2026-10-04T08:00:00.000+0000", "Ready for Release", "In Progress"),
        entry("4", "2026-10-04T20:00:00.000+0000", "In Progress", "Testing"),
        entry("5", "2026-10-05T08:00:00.000+0000", "Testing", "Ready for Release"),
    ]}));
    for _ in 0..2 {
        let result = jira_sync::sync_linked_jira_tasks_with_client(
            &pool,
            &ws.id,
            None,
            &connection.id,
            &client,
        )
        .await
        .unwrap();
        assert!(result.history_failed_keys.is_empty());
        assert_eq!(result.tasks[0].execution_status, "ready_for_deploy");
        assert_eq!(
            result.tasks[0].qa_at.as_deref(),
            Some("2026-10-04T20:00:00+00:00")
        );
        assert_eq!(
            result.tasks[0].start_at.as_deref(),
            Some("2026-10-02T08:00:00+00:00")
        );
        let stored: Vec<(String, String)> = sqlx::query_as(
            "SELECT to_execution_status, substr(occurred_at, 1, 10) FROM task_events
             WHERE task_instance_id = ? AND event_type = 'execution_status_changed'
             ORDER BY occurred_at",
        )
        .bind(&task.id)
        .fetch_all(&pool)
        .await
        .unwrap();
        let stored: Vec<String> = stored
            .iter()
            .map(|(to, day)| format!("{to} {day}"))
            .collect();
        assert_eq!(
            stored,
            vec![
                "in_progress 2026-10-02",
                "ready_for_deploy 2026-10-03",
                "in_progress 2026-10-04",
                "ready_for_qa 2026-10-04",
                "ready_for_deploy 2026-10-05",
            ]
        );
    }

    // A start corrected in TeamBin survives the next sync.
    operations::task_set_execution_status(
        &pool,
        SetTaskExecutionStatusInput {
            workspace_id: ws.id.clone(),
            task_id: task.id.clone(),
            status: "ready_for_deploy".to_owned(),
            occurred_at: None,
            start_at: Some("2026-10-01T12:00:00Z".to_owned()),
            completed_at: None,
        },
    )
    .await
    .unwrap();
    let result =
        jira_sync::sync_linked_jira_tasks_with_client(&pool, &ws.id, None, &connection.id, &client)
            .await
            .unwrap();
    assert_eq!(
        result.tasks[0].start_at.as_deref(),
        Some("2026-10-01T12:00:00+00:00")
    );

    // A mapped block holds the task until Jira moves the issue on.
    let mut entries = vec![
        entry("1", "2026-10-02T08:00:00.000+0000", "To Do", "In Progress"),
        entry(
            "2",
            "2026-10-03T08:00:00.000+0000",
            "In Progress",
            "Ready for Release",
        ),
    ];
    for (id, at, from, to, expected) in [
        (
            "6",
            "2026-10-06T08:00:00.000+0000",
            "Ready for Release",
            "Blocked",
            "blocked",
        ),
        (
            "7",
            "2026-10-07T08:00:00.000+0000",
            "Blocked",
            "In Progress",
            "in_progress",
        ),
    ] {
        entries.push(entry(id, at, from, to));
        set_status(to);
        set_history(serde_json::json!({ "histories": entries }));
        let result = jira_sync::sync_linked_jira_tasks_with_client(
            &pool,
            &ws.id,
            None,
            &connection.id,
            &client,
        )
        .await
        .unwrap();
        assert_eq!(result.tasks[0].execution_status, expected);
        assert_eq!(
            result.tasks[0].start_at.as_deref(),
            Some("2026-10-01T12:00:00+00:00")
        );
        let last: (String, String) = sqlx::query_as(
            "SELECT to_execution_status, substr(occurred_at, 1, 10) FROM task_events
             WHERE task_instance_id = ? AND event_type = 'execution_status_changed'
             ORDER BY julianday(occurred_at) DESC LIMIT 1",
        )
        .bind(&task.id)
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(last, (expected.to_owned(), at[..10].to_owned()));
    }
    pool.close().await;
}

#[tokio::test]
async fn jira_status_mapping_settings_round_trip_per_connection() {
    let pool = temp_pool().await;
    let creds = MemoryCredentialStore::default();
    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Status mapping WS".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();
    let connection = jira_sync::jira_connection_create(
        &pool,
        &creds,
        CreateJiraConnectionInput {
            workspace_id: ws.id.clone(),
            name: "Jira".to_owned(),
            base_url: "https://jira.example.local".to_owned(),
            personal_access_token: "secret".to_owned(),
            selected_project_key: None,
        },
    )
    .await
    .unwrap();
    let saved = jira_sync::jira_status_mapping_settings_save(
        &pool,
        SaveJiraStatusMappingSettingsInput {
            workspace_id: ws.id.clone(),
            connection_id: connection.id.clone(),
            board_id: Some("42".to_owned()),
            board_name: Some("Engineering".to_owned()),
            mappings: vec![
                JiraStatusMappingInput {
                    jira_status_id: "3".to_owned(),
                    jira_status_name: "In Progress".to_owned(),
                    execution_status: "in_progress".to_owned(),
                },
                JiraStatusMappingInput {
                    jira_status_id: "10000".to_owned(),
                    jira_status_name: "Released to Customer".to_owned(),
                    execution_status: "completed".to_owned(),
                },
            ],
        },
    )
    .await
    .unwrap();
    assert_eq!(saved.board_id.as_deref(), Some("42"));
    assert_eq!(saved.mappings.len(), 2);
    assert!(
        saved
            .mappings
            .iter()
            .any(|m| m.jira_status_name == "Released to Customer"
                && m.execution_status == "completed")
    );
}

#[tokio::test]
async fn jira_create_issue_from_task_works_offline() {
    let pool = temp_pool().await;
    let creds = MemoryCredentialStore::default();
    let client = FixtureJiraClient::ok();

    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Create Issue WS".to_owned(),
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
            first_name: Some("Ali Mohammadi".to_owned()),
            last_name: None,
            role: Some("Backend Developer".to_owned()),
            avatar_url: None,
            email: Some("ali@example.com".to_owned()),
            phone: None,
            date_of_birth: None,
        },
    )
    .await
    .unwrap();

    let connection = jira_sync::jira_connection_create(
        &pool,
        &creds,
        CreateJiraConnectionInput {
            workspace_id: ws.id.clone(),
            name: "Corporate Jira".to_owned(),
            base_url: "https://jira.example.com".to_owned(),
            personal_access_token: "secret-token".to_owned(),
            selected_project_key: Some("OPS".to_owned()),
        },
    )
    .await
    .unwrap();

    // Map person to a jira user
    sqlx::query(
        "INSERT INTO jira_users (id, connection_id, jira_username, display_name, email, person_id, active, created_at, updated_at)
         VALUES ('ju-1', ?, 'ali.mohammadi', 'Ali Mohammadi', 'ali@example.com', ?, 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
    )
    .bind(&connection.id)
    .bind(&person.id)
    .execute(&pool)
    .await
    .unwrap();

    // Update settings: default labels, target status, issue type
    let updated_conn = jira_sync::jira_connection_update_settings(
        &pool,
        crate::domain::types::UpdateJiraConnectionSettingsInput {
            workspace_id: ws.id.clone(),
            connection_id: connection.id.clone(),
            selected_project_key: Some("OPS".to_owned()),
            default_issue_type: Some("Task".to_owned()),
            default_labels: Some("shopping".to_owned()),
            default_target_status: Some("ready to develop".to_owned()),
        },
    )
    .await
    .unwrap();
    assert_eq!(updated_conn.default_labels.as_deref(), Some("shopping"));
    assert_eq!(
        updated_conn.default_target_status.as_deref(),
        Some("ready to develop")
    );

    // Update PAT token and verify in credential store
    let _ = jira_sync::jira_connection_update_pat(
        &pool,
        &creds,
        crate::domain::types::UpdateJiraConnectionPatInput {
            workspace_id: ws.id.clone(),
            connection_id: connection.id.clone(),
            token: "new-super-secret-pat-999".to_owned(),
        },
    )
    .await
    .unwrap();
    assert_eq!(
        creds.get_secret(&connection.credential_ref).unwrap(),
        "new-super-secret-pat-999"
    );

    // Create a task instance via quick_create_task with Ali assigned
    let created_task = operations::quick_create_task(
        &pool,
        QuickCreateTaskInput {
            workspace_id: ws.id.clone(),
            name: "Implement checkout cache".to_owned(),
            description: Some("Optimize redis layer for checkout cart".to_owned()),
            checklist_template_id: None,
            assignee_id: None,
            assignee_ids: Some(vec![person.id.clone()]),
            labels: None,
            start_at: None,
            qa_at: None,
            ready_at: None,
            due_at: "2026-01-05T18:00:00Z".to_owned(),
            deadline_at: None,
            execution_status: Some("pending".to_owned()),
            importance: Some("high".to_owned()),
            outcome_visibility: Some("observable".to_owned()),
            created_at: None,
            completed_at: None,
        },
    )
    .await
    .unwrap();
    let task_id = created_task.task.id.clone();

    // Now test jira_create_issue_from_task_with_client:
    let res = jira_sync::jira_create_issue_from_task_with_client(
        &pool,
        &creds,
        &client,
        crate::domain::types::CreateJiraIssueFromTaskInput {
            workspace_id: ws.id.clone(),
            task_instance_id: task_id.clone(),
            connection_id: Some(connection.id.clone()),
            project_key: None,
            issue_type: None,
            summary: None,
            description: Some("توضیحات با کد:\n```sql\nSELECT * FROM orders;\n```\nو کانفیگ:\n```json\n{\"active\": true}\n```".to_string()),
            labels: Some(vec!["shopping".to_owned(), "backend".to_owned()]),
            priority: None,
            target_status: None,
        },
    )
    .await
    .unwrap();

    assert_eq!(res.jira_issue_key, "OPS-99");
    assert_eq!(res.link.task_instance_id, task_id);
    assert_eq!(res.link.issue_key, "OPS-99");

    // Verify that markdown code blocks were converted to Jira code blocks in payload sent to Jira
    let last_payload = client.last_created_payload.lock().unwrap().clone().unwrap();
    let payload_desc = last_payload["fields"]["description"].as_str().unwrap();
    assert_eq!(
        payload_desc,
        "توضیحات با کد:\n{code:sql}\nSELECT * FROM orders;\n{code}\nو کانفیگ:\n{code:json}\n{\"active\": true}\n{code}"
    );

    // Verify task link exists
    let links = operations::workspace_task_jira_links_list(
        &pool,
        crate::domain::types::WorkspaceIdInput {
            workspace_id: ws.id.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(links.len(), 1);
    assert_eq!(links[0].issue_key, "OPS-99");
}

#[tokio::test]
async fn sync_linked_jira_tasks_reports_missing_local_credential_instead_of_silent_noop() {
    let pool = temp_pool().await;
    let creds = MemoryCredentialStore::default();
    let ws = workspace::workspace_create(
        &pool,
        CreateWorkspaceInput {
            name: "Mobile".to_owned(),
            timezone: "UTC".to_owned(),
            color: None,
        },
    )
    .await
    .unwrap();
    let conn = jira_sync::jira_connection_create(
        &pool,
        &creds,
        CreateJiraConnectionInput {
            workspace_id: ws.id.clone(),
            name: "Company Jira".to_owned(),
            base_url: "https://jira.example.com".to_owned(),
            personal_access_token: "desktop-secret-token".to_owned(),
            selected_project_key: None,
        },
    )
    .await
    .unwrap();
    let client = FixtureJiraClient::ok();
    let _ = jira_sync::jira_issue_import_with_client(&pool, &conn.id, "OPS-10", &client)
        .await
        .unwrap();
    let issues = jira_sync::jira_issue_list(
        &pool,
        crate::domain::types::JiraIssueListInput {
            workspace_id: ws.id.clone(),
            connection_id: None,
        },
    )
    .await
    .unwrap();
    let created = operations::quick_create_task(
        &pool,
        QuickCreateTaskInput {
            workspace_id: ws.id.clone(),
            name: "Linked task".to_owned(),
            description: None,
            checklist_template_id: None,
            assignee_id: None,
            assignee_ids: None,
            labels: None,
            start_at: None,
            qa_at: None,
            ready_at: None,
            due_at: "2026-06-01T12:00:00Z".to_owned(),
            deadline_at: None,
            execution_status: Some("pending".to_owned()),
            importance: Some("medium".to_owned()),
            outcome_visibility: Some("observable".to_owned()),
            created_at: None,
            completed_at: None,
        },
    )
    .await
    .unwrap();
    let _ = operations::task_jira_link_create(
        &pool,
        crate::domain::types::CreateTaskJiraLinkInput {
            workspace_id: ws.id.clone(),
            task_instance_id: created.task.id.clone(),
            jira_issue_id: issues[0].id.clone(),
            note: None,
        },
    )
    .await
    .unwrap();

    // Simulate a synced device without the local PAT in credential store
    let empty_creds = MemoryCredentialStore::default();
    let http_client = reqwest::Client::new();
    let res = jira_sync::sync_linked_jira_tasks(
        &pool,
        &http_client,
        &empty_creds,
        crate::domain::types::SyncLinkedJiraTasksInput {
            workspace_id: ws.id.clone(),
            task_instance_id: Some(created.task.id.clone()),
        },
    )
    .await;

    let msg = match res {
        Err(err) => err.to_string(),
        Ok(_) => panic!("expected error when local Jira PAT is missing"),
    };
    assert!(msg.contains("Missing Jira API token on this device"));
    assert!(msg.contains("Company Jira"));
}
