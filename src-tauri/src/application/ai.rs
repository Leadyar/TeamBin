//! The shared Claude connection used by TeamBin's AI features (document
//! categorization, 1:1 analysis): one structured-output call through the
//! user's own Claude Code CLI ([`claude_cli`]), its availability check, and a
//! connection test. The connection settings (CLI path, model, effort, spending
//! cap) are stored with the document agent settings; each feature keeps its
//! own consent.

use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::time::Duration;

use futures::future::BoxFuture;
use serde::Serialize;
use serde_json::json;

use crate::application::documents::agent::AgentSettings;
use crate::error::AppError;
use crate::infrastructure::claude_cli::{self, CliCall, CliError, CliOutput};

const CALL_TIMEOUT: Duration = Duration::from_secs(300);

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

/// One structured-output call to an agent. The real one runs the Claude Code
/// CLI; tests use a fake.
pub trait AgentRunner: Send + Sync {
    fn classify<'a>(
        &'a self,
        system_prompt: &'a str,
        json_schema: &'a str,
        prompt: &'a str,
        cancel: &'a AtomicBool,
    ) -> BoxFuture<'a, Result<CliOutput, CliError>>;
}

pub struct ClaudeCliRunner {
    binary: PathBuf,
    model: String,
    effort: String,
    max_budget_usd: f64,
    work_dir: PathBuf,
}

impl ClaudeCliRunner {
    pub fn from_settings(settings: &AgentSettings) -> Result<Self, AppError> {
        let binary = claude_cli::locate(settings.cli_path.as_deref())
            .ok_or_else(|| AppError::invalid("errors.invalid.documentAgentNotFound"))?;
        // An empty folder of our own, so the CLI picks up no project files.
        let work_dir = std::env::temp_dir().join("teambin-agent");
        std::fs::create_dir_all(&work_dir).map_err(|e| AppError::Unavailable(e.to_string()))?;
        Ok(Self {
            binary,
            model: settings.model.clone(),
            effort: settings.effort.clone(),
            max_budget_usd: settings.max_budget_usd,
            work_dir,
        })
    }
}

impl AgentRunner for ClaudeCliRunner {
    fn classify<'a>(
        &'a self,
        system_prompt: &'a str,
        json_schema: &'a str,
        prompt: &'a str,
        cancel: &'a AtomicBool,
    ) -> BoxFuture<'a, Result<CliOutput, CliError>> {
        Box::pin(async move {
            claude_cli::run(
                &CliCall {
                    binary: &self.binary,
                    model: &self.model,
                    effort: &self.effort,
                    max_budget_usd: self.max_budget_usd,
                    system_prompt,
                    json_schema,
                    prompt,
                    work_dir: &self.work_dir,
                    timeout: CALL_TIMEOUT,
                },
                cancel,
            )
            .await
        })
    }
}

pub fn cli_error(error: CliError) -> AppError {
    match error {
        CliError::NotFound => AppError::invalid("errors.invalid.documentAgentNotFound"),
        CliError::NotSignedIn => AppError::invalid("errors.invalid.documentAgentSignIn"),
        CliError::BudgetExceeded => AppError::invalid("errors.invalid.documentAgentOverBudget"),
        CliError::Timeout => AppError::invalid("errors.invalid.documentAgentTimeout"),
        CliError::Cancelled => AppError::invalid("errors.invalid.documentAgentCancelled"),
        CliError::InvalidOutput => AppError::invalid("errors.invalid.documentAgentInvalidOutput"),
        CliError::Failed(detail) => {
            eprintln!("TeamBin document agent failed: {detail}");
            AppError::invalid("errors.invalid.documentAgentFailed")
        }
    }
}

// ---------------------------------------------------------------------------
// Status and connection test
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStatus {
    pub available: bool,
    pub binary_path: Option<String>,
    pub version: Option<String>,
}

/// Finds the CLI and reads its version. Sends nothing to a model.
pub async fn status(settings: &AgentSettings) -> AgentStatus {
    let Some(binary) = claude_cli::locate(settings.cli_path.as_deref()) else {
        return AgentStatus {
            available: false,
            binary_path: None,
            version: None,
        };
    };
    let version = claude_cli::version(&binary).await.ok();
    AgentStatus {
        available: version.is_some(),
        binary_path: Some(binary.to_string_lossy().into_owned()),
        version,
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentTestResult {
    pub cost_usd: f64,
}

/// One tiny request with the configured model: the only real check that the
/// CLI is signed in and the model name is accepted.
pub async fn test_connection(runner: &dyn AgentRunner) -> Result<AgentTestResult, AppError> {
    let schema = json!({
        "type": "object",
        "properties": { "ok": { "type": "boolean" } },
        "required": ["ok"],
        "additionalProperties": false
    })
    .to_string();
    let cancel = AtomicBool::new(false);
    let output = runner
        .classify(
            "Answer through the structured output only.",
            &schema,
            "Reply with ok = true.",
            &cancel,
        )
        .await
        .map_err(cli_error)?;
    Ok(AgentTestResult {
        cost_usd: output.cost_usd,
    })
}
