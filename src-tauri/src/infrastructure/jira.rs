use reqwest::{Client, StatusCode};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use thiserror::Error;
use tokio::time::{sleep, Duration};

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

#[derive(Debug, Error)]
pub enum JiraError {
    #[error("invalid Jira base URL")]
    InvalidBaseUrl,
    #[error("Jira authentication failed")]
    Unauthorized,
    #[error("Jira access was forbidden")]
    Forbidden,
    #[error("Jira API returned HTTP {status}{}", format_remote_detail(.detail))]
    Remote { status: u16, detail: Option<String> },
    #[error("Jira request failed")]
    Request(#[from] reqwest::Error),
}

fn format_remote_detail(detail: &Option<String>) -> String {
    match detail {
        Some(d) if !d.is_empty() => format!(": {d}"),
        _ => String::new(),
    }
}

#[derive(Debug, Deserialize)]
struct JiraErrorResponse {
    #[serde(default)]
    error_messages: Vec<String>,
    #[serde(default)]
    errors: std::collections::HashMap<String, String>,
}

fn extract_jira_error_detail(body: &str) -> Option<String> {
    if let Ok(resp) = serde_json::from_str::<JiraErrorResponse>(body) {
        let mut parts = resp.error_messages;
        for (k, v) in resp.errors {
            parts.push(format!("{k}: {v}"));
        }
        let joined = parts.join("; ").trim().to_owned();
        if !joined.is_empty() {
            return Some(joined);
        }
    }
    let trimmed = body.trim();
    if !trimmed.is_empty() && trimmed.len() <= 300 && !trimmed.starts_with('<') {
        return Some(trimmed.to_owned());
    }
    None
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub struct JiraSelf {
    pub account_id: Option<String>,
    pub name: Option<String>,
    pub display_name: Option<String>,
    pub email_address: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraProject {
    pub id: String,
    pub key: String,
    pub name: String,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraBoard {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraBoardStatus {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraBoardColumn {
    pub name: String,
    pub statuses: Vec<JiraBoardStatus>,
}

pub const ALL_WORKFLOW_STATUSES_BOARD_ID: &str = "__all_workflow_statuses__";

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub struct JiraSearchResponse {
    pub start_at: i64,
    pub max_results: i64,
    pub total: i64,
    pub issues: Vec<JiraIssue>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraIssue {
    pub id: String,
    pub key: String,
    pub fields: JiraIssueFields,
}

#[derive(Debug, Clone, Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraIssueCreateResponse {
    pub id: String,
    pub key: String,
    #[serde(rename = "self")]
    pub self_url: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct JiraTransitionsResponse {
    #[serde(default)]
    pub transitions: Vec<JiraTransition>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct JiraTransition {
    pub id: String,
    pub name: String,
    pub to: Option<JiraNamedValue>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraIssueFields {
    pub summary: Option<String>,
    pub description: Option<serde_json::Value>,
    pub priority: Option<JiraNamedValue>,
    pub updated: Option<String>,
    pub created: Option<String>,
    pub resolutiondate: Option<String>,
    pub status: Option<JiraNamedValue>,
    pub issuetype: Option<JiraNamedValue>,
    pub assignee: Option<JiraUser>,
    pub project: Option<JiraNamedValue>,
    pub parent: Option<JiraParent>,
    pub issuelinks: Option<Vec<JiraIssueLink>>,
    #[serde(default)]
    pub labels: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub struct JiraNamedValue {
    pub id: Option<String>,
    pub key: Option<String>,
    pub name: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraParent {
    pub key: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub struct JiraIssueLink {
    pub id: Option<String>,
    #[serde(rename = "type")]
    pub link_type: Option<JiraLinkType>,
    pub inward_issue: Option<JiraLinkedIssue>,
    pub outward_issue: Option<JiraLinkedIssue>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub struct JiraLinkType {
    pub name: Option<String>,
    pub inward: Option<String>,
    pub outward: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraLinkedIssue {
    pub key: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraUser {
    pub account_id: Option<String>,
    pub name: Option<String>,
    pub display_name: Option<String>,
    pub email_address: Option<String>,
    #[serde(default)]
    pub active: Option<bool>,
    #[serde(default)]
    pub avatar_urls: Option<HashMap<String, String>>,
}

impl JiraUser {
    pub fn best_avatar_url(&self) -> Option<&str> {
        self.avatar_urls.as_ref().and_then(|map| {
            map.get("48x48")
                .or_else(|| map.get("32x32"))
                .or_else(|| map.get("24x24"))
                .or_else(|| map.get("16x16"))
                .or_else(|| map.values().next())
                .map(|s| s.as_str())
        })
    }
}

pub trait JiraClient: Send + Sync {
    fn current_user(&self) -> BoxFuture<'_, Result<JiraSelf, JiraError>>;
    fn projects(&self) -> BoxFuture<'_, Result<Vec<JiraProject>, JiraError>>;
    /// Jira Software's board APIs are optional on some Data Center editions.
    /// The default keeps non-board clients and offline fixtures compatible.
    fn boards(&self) -> BoxFuture<'_, Result<Vec<JiraBoard>, JiraError>> {
        Box::pin(async {
            Err(JiraError::Remote {
                status: 501,
                detail: Some("Jira board API is unavailable".to_owned()),
            })
        })
    }
    fn board_columns(
        &self,
        _board_id: &str,
    ) -> BoxFuture<'_, Result<Vec<JiraBoardColumn>, JiraError>> {
        Box::pin(async {
            Err(JiraError::Remote {
                status: 501,
                detail: Some("Jira board API is unavailable".to_owned()),
            })
        })
    }
    fn assignable_users(
        &self,
        project_key: &str,
    ) -> BoxFuture<'_, Result<Vec<JiraUser>, JiraError>>;
    fn user(
        &self,
        username: Option<&str>,
        account_id: Option<&str>,
    ) -> BoxFuture<'_, Result<JiraUser, JiraError>>;
    fn download_avatar(
        &self,
        avatar_url: &str,
    ) -> BoxFuture<'_, Result<(Vec<u8>, String), JiraError>>;
    fn search_issues(
        &self,
        jql: &str,
        start_at: i64,
        max_results: i64,
    ) -> BoxFuture<'_, Result<JiraSearchResponse, JiraError>>;
    fn issue(&self, issue_key: &str) -> BoxFuture<'_, Result<JiraIssue, JiraError>>;
    fn create_issue(
        &self,
        payload: &serde_json::Value,
    ) -> BoxFuture<'_, Result<JiraIssueCreateResponse, JiraError>>;
    fn transitions(&self, issue_key: &str)
        -> BoxFuture<'_, Result<Vec<JiraTransition>, JiraError>>;
    fn transition_issue(
        &self,
        issue_key: &str,
        transition_id: &str,
    ) -> BoxFuture<'_, Result<(), JiraError>>;
    /// The complete status history of an issue (Jira's `changelog` object).
    fn changelog(&self, issue_key: &str) -> BoxFuture<'_, Result<serde_json::Value, JiraError>>;
}

pub struct DataCenterJiraClient<'a> {
    client: &'a Client,
    base_url: String,
    pat: String,
}

impl<'a> DataCenterJiraClient<'a> {
    pub fn new(client: &'a Client, base_url: &str, pat: &str) -> Result<Self, JiraError> {
        let base_url = normalize_base_url(base_url)?;
        if base_url.contains('@') {
            return Err(JiraError::InvalidBaseUrl);
        }
        Ok(Self {
            client,
            base_url,
            pat: pat.to_owned(),
        })
    }

    async fn send_with_retry<F>(&self, mut build: F) -> Result<reqwest::Response, JiraError>
    where
        F: FnMut() -> reqwest::RequestBuilder,
    {
        for attempt in 0..3u32 {
            let response = build().send().await?;
            let status = response.status();
            if status.is_success() {
                return Ok(response);
            }
            if status == StatusCode::UNAUTHORIZED {
                return Err(JiraError::Unauthorized);
            }
            if status == StatusCode::FORBIDDEN {
                return Err(JiraError::Forbidden);
            }
            let retryable = status == StatusCode::TOO_MANY_REQUESTS || status.is_server_error();
            if retryable && attempt < 2 {
                let retry_after = response
                    .headers()
                    .get("retry-after")
                    .and_then(|value| value.to_str().ok())
                    .and_then(|value| value.trim().parse::<u64>().ok())
                    .map(|secs| Duration::from_secs(secs.min(10)));
                let backoff =
                    retry_after.unwrap_or_else(|| Duration::from_millis(250 * 2u64.pow(attempt)));
                sleep(backoff).await;
                continue;
            }
            let status_code = status.as_u16();
            let body = response.text().await.unwrap_or_default();
            let detail = extract_jira_error_detail(&body);
            return Err(JiraError::Remote {
                status: status_code,
                detail,
            });
        }
        Err(JiraError::Remote {
            status: 599,
            detail: None,
        })
    }

    async fn get_json<T: DeserializeOwned>(
        &self,
        path: &str,
        query: &[(&str, &str)],
    ) -> Result<T, JiraError> {
        let url = format!("{}{}", self.base_url, path);
        let response = self
            .send_with_retry(|| self.client.get(&url).bearer_auth(&self.pat).query(query))
            .await?;
        Ok(response.json::<T>().await?)
    }

    async fn post_json<T: DeserializeOwned>(
        &self,
        path: &str,
        body: &serde_json::Value,
    ) -> Result<T, JiraError> {
        let url = format!("{}{}", self.base_url, path);
        let response = self
            .send_with_retry(|| self.client.post(&url).bearer_auth(&self.pat).json(body))
            .await?;
        Ok(response.json::<T>().await?)
    }

    async fn post_empty(&self, path: &str, body: &serde_json::Value) -> Result<(), JiraError> {
        let url = format!("{}{}", self.base_url, path);
        self.send_with_retry(|| self.client.post(&url).bearer_auth(&self.pat).json(body))
            .await?;
        Ok(())
    }

    async fn workflow_status_fallback_board(&self) -> Result<Vec<JiraBoard>, JiraError> {
        let statuses = self.workflow_statuses().await?;
        if statuses.is_empty() {
            return Ok(Vec::new());
        }
        Ok(vec![JiraBoard {
            id: ALL_WORKFLOW_STATUSES_BOARD_ID.to_owned(),
            name: "All workflow statuses (fallback)".to_owned(),
        }])
    }

    async fn workflow_status_fallback_columns(&self) -> Result<Vec<JiraBoardColumn>, JiraError> {
        let statuses = self.workflow_statuses().await?;
        Ok(vec![JiraBoardColumn {
            name: "All workflow statuses (fallback)".to_owned(),
            statuses,
        }])
    }

    async fn workflow_statuses(&self) -> Result<Vec<JiraBoardStatus>, JiraError> {
        let body: serde_json::Value = self.get_json("/rest/api/2/status", &[]).await?;
        parse_jira_statuses(&body)
    }
}

impl<'a> JiraClient for DataCenterJiraClient<'a> {
    fn current_user(&self) -> BoxFuture<'_, Result<JiraSelf, JiraError>> {
        Box::pin(async move { self.get_json("/rest/api/2/myself", &[]).await })
    }

    fn projects(&self) -> BoxFuture<'_, Result<Vec<JiraProject>, JiraError>> {
        Box::pin(async move { self.get_json("/rest/api/2/project", &[]).await })
    }

    fn boards(&self) -> BoxFuture<'_, Result<Vec<JiraBoard>, JiraError>> {
        Box::pin(async move {
            let body: serde_json::Value = match self
                .get_json("/rest/greenhopper/1.0/rapidviews/list", &[])
                .await
            {
                Ok(body) => body,
                Err(JiraError::Forbidden) | Err(JiraError::Remote { status: 404, .. }) => {
                    match self
                        .get_json("/rest/agile/1.0/board", &[("maxResults", "1000")])
                        .await
                    {
                        Ok(body) => match parse_jira_boards(&body) {
                            Ok(boards) if !boards.is_empty() => return Ok(boards),
                            _ => return self.workflow_status_fallback_board().await,
                        },
                        Err(JiraError::Forbidden) | Err(JiraError::Remote { status: 404, .. }) => {
                            return self.workflow_status_fallback_board().await;
                        }
                        Err(error) => return Err(error),
                    }
                }
                Err(error) => return Err(error),
            };
            match parse_jira_boards(&body) {
                Ok(boards) if !boards.is_empty() => Ok(boards),
                Ok(_) | Err(_) => match self
                    .get_json("/rest/agile/1.0/board", &[("maxResults", "1000")])
                    .await
                {
                    Ok(body) => match parse_jira_boards(&body) {
                        Ok(boards) if !boards.is_empty() => Ok(boards),
                        Ok(_) | Err(_) => self.workflow_status_fallback_board().await,
                    },
                    Err(JiraError::Remote {
                        status: 403 | 404, ..
                    }) => self.workflow_status_fallback_board().await,
                    Err(error) => Err(error),
                },
            }
        })
    }

    fn board_columns(
        &self,
        board_id: &str,
    ) -> BoxFuture<'_, Result<Vec<JiraBoardColumn>, JiraError>> {
        let board_id = board_id.trim().to_owned();
        Box::pin(async move {
            if board_id == ALL_WORKFLOW_STATUSES_BOARD_ID {
                return self.workflow_status_fallback_columns().await;
            }
            let body: serde_json::Value = match self
                .get_json(
                    &format!("/rest/greenhopper/1.0/rapidconfig/{board_id}"),
                    &[],
                )
                .await
            {
                Ok(body) => body,
                Err(JiraError::Forbidden) | Err(JiraError::Remote { status: 404, .. }) => {
                    match self
                        .get_json(
                            &format!("/rest/greenhopper/1.0/rapidviews/{board_id}/configuration"),
                            &[],
                        )
                        .await
                    {
                        Ok(body) => body,
                        Err(JiraError::Forbidden) | Err(JiraError::Remote { status: 404, .. }) => {
                            return self.workflow_status_fallback_columns().await;
                        }
                        Err(error) => return Err(error),
                    }
                }
                Err(error) => return Err(error),
            };
            match parse_jira_board_columns(&body) {
                Ok(columns) if !columns.is_empty() => Ok(columns),
                Ok(_) | Err(_) => self.workflow_status_fallback_columns().await,
            }
        })
    }

    fn assignable_users(
        &self,
        project_key: &str,
    ) -> BoxFuture<'_, Result<Vec<JiraUser>, JiraError>> {
        let project_key = project_key.to_owned();
        Box::pin(async move {
            self.get_json(
                "/rest/api/2/user/assignable/search",
                &[("project", project_key.as_str()), ("maxResults", "1000")],
            )
            .await
        })
    }

    fn user(
        &self,
        username: Option<&str>,
        account_id: Option<&str>,
    ) -> BoxFuture<'_, Result<JiraUser, JiraError>> {
        let username = username.map(|s| s.to_owned());
        let account_id = account_id.map(|s| s.to_owned());
        Box::pin(async move {
            let mut query = Vec::new();
            if let Some(ref acc) = account_id {
                query.push(("accountId", acc.as_str()));
            } else if let Some(ref uname) = username {
                query.push(("username", uname.as_str()));
            }
            self.get_json("/rest/api/2/user", &query).await
        })
    }

    fn download_avatar(
        &self,
        avatar_url: &str,
    ) -> BoxFuture<'_, Result<(Vec<u8>, String), JiraError>> {
        let avatar_url = avatar_url.to_owned();
        Box::pin(async move {
            let url = if avatar_url.starts_with("http://") || avatar_url.starts_with("https://") {
                avatar_url
            } else {
                let path = if avatar_url.starts_with('/') {
                    avatar_url
                } else {
                    format!("/{avatar_url}")
                };
                format!("{}{path}", self.base_url)
            };

            let response = self
                .send_with_retry(|| self.client.get(&url).bearer_auth(&self.pat))
                .await
                .map_err(|err| match err {
                    JiraError::Remote { status, .. } => JiraError::Remote {
                        status,
                        detail: Some("Failed to download avatar image from Jira".to_string()),
                    },
                    other => other,
                })?;
            let mime = response
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("image/png")
                .to_string();
            let bytes = response.bytes().await?.to_vec();
            Ok((bytes, mime))
        })
    }

    fn search_issues(
        &self,
        jql: &str,
        start_at: i64,
        max_results: i64,
    ) -> BoxFuture<'_, Result<JiraSearchResponse, JiraError>> {
        let jql = jql.to_owned();
        Box::pin(async move {
            let start_str = start_at.to_string();
            let max_str = max_results.to_string();
            self.get_json(
                "/rest/api/2/search",
                &[
                    ("jql", jql.as_str()),
                    ("startAt", start_str.as_str()),
                    ("maxResults", max_str.as_str()),
                    (
                        "fields",
                        "summary,description,priority,status,issuetype,assignee,project,parent,issuelinks,updated,created,resolutiondate,labels",
                    ),
                ],
            )
            .await
        })
    }

    fn issue(&self, issue_key: &str) -> BoxFuture<'_, Result<JiraIssue, JiraError>> {
        let issue_key = issue_key.trim().to_owned();
        Box::pin(async move {
            self.get_json(
                &format!("/rest/api/2/issue/{issue_key}"),
                &[(
                    "fields",
                    "summary,description,priority,status,issuetype,assignee,project,parent,issuelinks,updated,created,resolutiondate,labels",
                )],
            )
            .await
        })
    }

    fn create_issue(
        &self,
        payload: &serde_json::Value,
    ) -> BoxFuture<'_, Result<JiraIssueCreateResponse, JiraError>> {
        let payload = payload.clone();
        Box::pin(async move { self.post_json("/rest/api/2/issue", &payload).await })
    }

    fn transitions(
        &self,
        issue_key: &str,
    ) -> BoxFuture<'_, Result<Vec<JiraTransition>, JiraError>> {
        let issue_key = issue_key.trim().to_owned();
        Box::pin(async move {
            let resp: JiraTransitionsResponse = self
                .get_json(&format!("/rest/api/2/issue/{issue_key}/transitions"), &[])
                .await?;
            Ok(resp.transitions)
        })
    }

    fn transition_issue(
        &self,
        issue_key: &str,
        transition_id: &str,
    ) -> BoxFuture<'_, Result<(), JiraError>> {
        let issue_key = issue_key.trim().to_owned();
        let payload = serde_json::json!({
            "transition": {
                "id": transition_id
            }
        });
        Box::pin(async move {
            self.post_empty(
                &format!("/rest/api/2/issue/{issue_key}/transitions"),
                &payload,
            )
            .await
        })
    }

    // Data Center has no `/issue/{key}/changelog` resource (that is Cloud only),
    // so the history is read as an expansion of the issue itself.
    fn changelog(&self, issue_key: &str) -> BoxFuture<'_, Result<serde_json::Value, JiraError>> {
        let issue_key = issue_key.trim().to_owned();
        Box::pin(async move {
            let body: serde_json::Value = self
                .get_json(
                    &format!("/rest/api/2/issue/{issue_key}"),
                    &[("expand", "changelog"), ("fields", "status")],
                )
                .await?;
            parse_issue_changelog(body)
        })
    }
}

fn value_string(value: &serde_json::Value, key: &str) -> Option<String> {
    value.get(key).and_then(|raw| {
        raw.as_str()
            .map(str::to_owned)
            .or_else(|| raw.as_i64().map(|number| number.to_string()))
    })
}

/// The `changelog` of an expanded issue. A history that Jira cut short is an
/// error: its first change would look like the start of the work.
fn parse_issue_changelog(mut body: serde_json::Value) -> Result<serde_json::Value, JiraError> {
    let incomplete = |detail: &str| JiraError::Remote {
        status: 200,
        detail: Some(detail.to_owned()),
    };
    let changelog = body
        .get_mut("changelog")
        .map(serde_json::Value::take)
        .ok_or_else(|| incomplete("Jira response did not contain the issue history"))?;
    let loaded = changelog
        .get("histories")
        .and_then(serde_json::Value::as_array)
        .map(Vec::len)
        .ok_or_else(|| incomplete("Jira response did not contain the issue history"))?;
    let total = changelog.get("total").and_then(serde_json::Value::as_u64);
    if total.is_some_and(|total| total > loaded as u64) {
        return Err(incomplete("Jira returned only part of the issue history"));
    }
    Ok(changelog)
}

fn parse_jira_boards(body: &serde_json::Value) -> Result<Vec<JiraBoard>, JiraError> {
    let values = body
        .get("rapidViews")
        .or_else(|| body.get("views"))
        .or_else(|| body.get("values"))
        .and_then(serde_json::Value::as_array)
        .ok_or_else(|| JiraError::Remote {
            status: 502,
            detail: Some("Jira board response did not contain a board list".to_owned()),
        })?;
    Ok(values
        .iter()
        .filter_map(|board| {
            Some(JiraBoard {
                id: value_string(board, "id")?,
                name: value_string(board, "name")?,
            })
        })
        .collect())
}

fn parse_jira_statuses(body: &serde_json::Value) -> Result<Vec<JiraBoardStatus>, JiraError> {
    let values = body
        .as_array()
        .or_else(|| body.get("values").and_then(serde_json::Value::as_array))
        .or_else(|| body.get("statuses").and_then(serde_json::Value::as_array))
        .ok_or_else(|| JiraError::Remote {
            status: 502,
            detail: Some("Jira status response did not contain a status list".to_owned()),
        })?;
    Ok(values
        .iter()
        .filter_map(|status| {
            Some(JiraBoardStatus {
                id: value_string(status, "id")?,
                name: value_string(status, "name")?,
            })
        })
        .collect())
}

fn parse_jira_board_columns(body: &serde_json::Value) -> Result<Vec<JiraBoardColumn>, JiraError> {
    let columns = body
        .get("columnConfig")
        .and_then(|config| config.get("columns"))
        .or_else(|| body.get("columns"))
        .and_then(serde_json::Value::as_array)
        .ok_or_else(|| JiraError::Remote {
            status: 502,
            detail: Some("Jira board response did not contain columns".to_owned()),
        })?;
    Ok(columns
        .iter()
        .filter_map(|column| {
            let name = value_string(column, "name")?;
            let statuses = column
                .get("statuses")
                .and_then(serde_json::Value::as_array)
                .map(|items| {
                    items
                        .iter()
                        .filter_map(|status| {
                            Some(JiraBoardStatus {
                                id: value_string(status, "id")?,
                                name: value_string(status, "name")?,
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            Some(JiraBoardColumn { name, statuses })
        })
        .collect())
}

pub fn normalize_base_url(value: &str) -> Result<String, JiraError> {
    let value = value.trim().trim_end_matches('/');
    let parsed = reqwest::Url::parse(value).map_err(|_| JiraError::InvalidBaseUrl)?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err(JiraError::InvalidBaseUrl);
    }
    if parsed.username() != "" || parsed.password().is_some() || parsed.query().is_some() {
        return Err(JiraError::InvalidBaseUrl);
    }
    Ok(value.to_owned())
}

#[cfg(test)]
mod tests {
    use super::{
        normalize_base_url, parse_issue_changelog, parse_jira_board_columns, parse_jira_boards,
        parse_jira_statuses,
    };

    #[test]
    fn normalizes_safe_jira_urls_without_credentials() {
        assert_eq!(
            normalize_base_url(" https://jira.example.local/ ").unwrap(),
            "https://jira.example.local"
        );
        assert!(normalize_base_url("https://user:secret@jira.example.local").is_err());
        assert!(normalize_base_url("file:///tmp/jira").is_err());
    }

    #[test]
    fn an_issue_history_must_be_complete() {
        let issue = |total: u64| {
            serde_json::json!({
                "key": "OPS-1",
                "changelog": { "total": total, "histories": [{ "id": "1" }] },
            })
        };
        assert_eq!(
            parse_issue_changelog(issue(1)).unwrap()["histories"][0]["id"],
            "1"
        );
        assert!(parse_issue_changelog(issue(2)).is_err());
        assert!(parse_issue_changelog(serde_json::json!({ "key": "OPS-1" })).is_err());
    }

    #[test]
    fn parses_data_center_board_columns_and_statuses() {
        let boards = parse_jira_boards(&serde_json::json!({
            "rapidViews": [{"id": 42, "name": "Engineering"}]
        }))
        .unwrap();
        assert_eq!(boards[0].id, "42");
        let columns = parse_jira_board_columns(&serde_json::json!({
            "columnConfig": {"columns": [{"name": "Doing", "statuses": [{"id": "3", "name": "In Progress"}]}]}
        }))
        .unwrap();
        assert_eq!(columns[0].statuses[0].name, "In Progress");
        let statuses = parse_jira_statuses(&serde_json::json!([
            {"id": "1", "name": "Open"},
            {"id": 3, "name": "Done"}
        ]))
        .unwrap();
        assert_eq!(statuses.len(), 2);
        assert_eq!(statuses[1].id, "3");
    }
}
