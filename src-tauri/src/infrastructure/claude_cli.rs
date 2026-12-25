//! Runs the user's installed Claude Code CLI as a one-shot classifier.
//!
//! TeamBin never reads Claude Code's credentials, settings, or sessions. The
//! CLI signs in on its own (subscription login or API key, whatever the user
//! set up), and each call is isolated:
//!
//! - `--tools ""` and `--strict-mcp-config`: no built-in tools, no MCP servers;
//!   the model can only answer through the JSON schema.
//! - `--setting-sources ""`: no user, project, or local settings files (hooks,
//!   permissions, plugins), and an empty working directory owned by TeamBin,
//!   so no CLAUDE.md is picked up.
//! - `--no-session-persistence`: runs do not appear in the user's session list.
//! - `--max-budget-usd`: a hard spending cap per call.
//!
//! The prompt goes over stdin, never the command line.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde_json::Value;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

pub const MODEL_ALIASES: &[&str] = &["opus", "sonnet", "haiku", "fable"];
pub const EFFORTS: &[&str] = &["low", "medium", "high", "xhigh", "max"];

#[derive(Debug, PartialEq)]
pub enum CliError {
    NotFound,
    NotSignedIn,
    BudgetExceeded,
    Timeout,
    Cancelled,
    /// A short diagnostic from the CLI (already truncated).
    Failed(String),
    InvalidOutput,
}

pub struct CliCall<'a> {
    pub binary: &'a Path,
    pub model: &'a str,
    pub effort: &'a str,
    pub max_budget_usd: f64,
    pub system_prompt: &'a str,
    pub json_schema: &'a str,
    pub prompt: &'a str,
    pub work_dir: &'a Path,
    pub timeout: Duration,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CliOutput {
    pub structured: Value,
    pub cost_usd: f64,
}

/// A model alias or a full Claude model name. Never starts with `-`, so it
/// cannot be read as a flag.
pub fn is_valid_model(model: &str) -> bool {
    MODEL_ALIASES.contains(&model)
        || (model.starts_with("claude-")
            && model.len() <= 64
            && model
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '.'))
}

/// An absolute path to an existing file named `claude` (or `claude.exe` /
/// `claude.cmd` on Windows).
pub fn is_claude_binary(path: &Path) -> bool {
    path.is_absolute()
        && path.is_file()
        && path.file_stem().and_then(|s| s.to_str()) == Some("claude")
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

/// Places the CLI is installed to. An app started from Finder or the Start
/// menu does not get the login shell's PATH, so the usual install locations
/// are checked before PATH.
pub fn candidate_paths() -> Vec<PathBuf> {
    let names: &[&str] = if cfg!(windows) {
        &["claude.exe", "claude.cmd"]
    } else {
        &["claude"]
    };
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(home) = home_dir() {
        dirs.push(home.join(".local/bin"));
        dirs.push(home.join(".claude/local"));
        dirs.push(home.join(".npm-global/bin"));
        if cfg!(windows) {
            dirs.push(home.join("AppData/Roaming/npm"));
        }
    }
    if !cfg!(windows) {
        dirs.push(PathBuf::from("/opt/homebrew/bin"));
        dirs.push(PathBuf::from("/usr/local/bin"));
        dirs.push(PathBuf::from("/usr/bin"));
    }
    if let Some(path) = std::env::var_os("PATH") {
        dirs.extend(std::env::split_paths(&path));
    }
    let mut out = Vec::new();
    for dir in dirs {
        for name in names {
            let candidate = dir.join(name);
            if !out.contains(&candidate) {
                out.push(candidate);
            }
        }
    }
    out
}

/// The CLI to run: the user's configured path if it is valid, otherwise the
/// first install found. Always None on mobile.
pub fn locate(custom: Option<&str>) -> Option<PathBuf> {
    if cfg!(any(target_os = "android", target_os = "ios")) {
        return None;
    }
    if let Some(custom) = custom.map(str::trim).filter(|s| !s.is_empty()) {
        let path = PathBuf::from(custom);
        return is_claude_binary(&path).then_some(path);
    }
    candidate_paths().into_iter().find(|p| is_claude_binary(p))
}

fn command(binary: &Path) -> Command {
    let mut cmd = Command::new(binary);
    // Started from a terminal that itself runs Claude Code, the CLI would see
    // itself as nested; this call is independent.
    cmd.env_remove("CLAUDECODE");
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    cmd
}

/// `claude --version`, first line.
pub async fn version(binary: &Path) -> Result<String, CliError> {
    let output = tokio::time::timeout(
        Duration::from_secs(15),
        command(binary).arg("--version").output(),
    )
    .await
    .map_err(|_| CliError::Timeout)?
    .map_err(spawn_error)?;
    if !output.status.success() {
        return Err(CliError::Failed(short(&String::from_utf8_lossy(
            &output.stderr,
        ))));
    }
    Ok(String::from_utf8_lossy(&output.stdout)
        .lines()
        .next()
        .unwrap_or_default()
        .trim()
        .to_owned())
}

fn spawn_error(error: std::io::Error) -> CliError {
    if error.kind() == std::io::ErrorKind::NotFound {
        CliError::NotFound
    } else {
        CliError::Failed(short(&error.to_string()))
    }
}

fn short(text: &str) -> String {
    let text = text.trim();
    match text.char_indices().nth(300) {
        Some((i, _)) => format!("{}…", &text[..i]),
        None => text.to_owned(),
    }
}

/// Runs one classification call. Returns early, killing the process, when
/// `cancel` is set or the timeout passes.
pub async fn run(call: &CliCall<'_>, cancel: &AtomicBool) -> Result<CliOutput, CliError> {
    let mut cmd = command(call.binary);
    cmd.arg("-p")
        .args(["--output-format", "json"])
        .args(["--model", call.model])
        .args(["--effort", call.effort])
        .args(["--tools", ""])
        .arg("--strict-mcp-config")
        .arg("--no-session-persistence")
        .args(["--setting-sources", ""])
        .arg("--max-budget-usd")
        .arg(format!("{:.2}", call.max_budget_usd))
        .args(["--system-prompt", call.system_prompt])
        .args(["--json-schema", call.json_schema])
        .current_dir(call.work_dir)
        .stdin(Stdio::piped());
    let mut child = cmd.spawn().map_err(spawn_error)?;
    if let Some(mut stdin) = child.stdin.take() {
        let prompt = call.prompt.as_bytes().to_vec();
        // Written from a task so a full stdout pipe can never block the write.
        tokio::spawn(async move {
            let _ = stdin.write_all(&prompt).await;
        });
    }
    let wait = child.wait_with_output();
    tokio::pin!(wait);
    let deadline = tokio::time::sleep(call.timeout);
    tokio::pin!(deadline);
    let output = loop {
        tokio::select! {
            output = &mut wait => break output.map_err(|e| CliError::Failed(short(&e.to_string())))?,
            _ = &mut deadline => return Err(CliError::Timeout),
            _ = tokio::time::sleep(Duration::from_millis(250)) => {
                if cancel.load(Ordering::Relaxed) {
                    return Err(CliError::Cancelled);
                }
            }
        }
    };
    let stdout = String::from_utf8_lossy(&output.stdout);
    match parse_output(&stdout) {
        Err(CliError::InvalidOutput) if !output.status.success() => {
            Err(classify_failure(&String::from_utf8_lossy(&output.stderr)))
        }
        other => other,
    }
}

fn classify_failure(text: &str) -> CliError {
    let lower = text.to_lowercase();
    if [
        "log in",
        "login",
        "logged in",
        "authenticat",
        "api key",
        "oauth",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
    {
        CliError::NotSignedIn
    } else {
        CliError::Failed(short(text))
    }
}

/// Reads `--output-format json` output. Depending on the user's `verbose`
/// setting the CLI prints either the result object or an array of every event
/// ending with the result, so both shapes are accepted.
pub fn parse_output(stdout: &str) -> Result<CliOutput, CliError> {
    let value: Value = serde_json::from_str(stdout.trim()).map_err(|_| CliError::InvalidOutput)?;
    let result = match &value {
        Value::Array(events) => events
            .iter()
            .rev()
            .find(|e| e.get("type").and_then(Value::as_str) == Some("result")),
        Value::Object(_) if value.get("type").and_then(Value::as_str) == Some("result") => {
            Some(&value)
        }
        _ => None,
    }
    .ok_or(CliError::InvalidOutput)?;
    let subtype = result.get("subtype").and_then(Value::as_str).unwrap_or("");
    if subtype.starts_with("error_max_budget") {
        return Err(CliError::BudgetExceeded);
    }
    let is_error = result
        .get("is_error")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if is_error || subtype != "success" {
        let text = result
            .get("result")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .or_else(|| result.get("errors").map(Value::to_string))
            .unwrap_or_else(|| subtype.to_owned());
        return Err(classify_failure(&text));
    }
    let structured = result
        .get("structured_output")
        .filter(|v| v.is_object())
        .cloned()
        .ok_or(CliError::InvalidOutput)?;
    let cost_usd = result
        .get("total_cost_usd")
        .and_then(Value::as_f64)
        .unwrap_or(0.0);
    Ok(CliOutput {
        structured,
        cost_usd,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // Trimmed from a real `claude -p --output-format json --json-schema` run
    // with `verbose` on (identifiers removed).
    const VERBOSE_OUTPUT: &str = r#"[
      {"type":"system","subtype":"init","tools":["StructuredOutput"],"mcp_servers":[],"model":"claude-haiku-5-5"},
      {"type":"assistant","message":{"content":[{"type":"tool_use","name":"StructuredOutput"}]}},
      {"type":"user","message":{"content":[{"type":"tool_result"}]}},
      {"type":"rate_limit_event"},
      {"type":"result","subtype":"success","is_error":false,"num_turns":2,
       "result":"{\"items\":[{\"n\":1,\"category\":\"finance\"}]}",
       "structured_output":{"items":[{"n":1,"category":"finance"}]},
       "total_cost_usd":0.0002834}
    ]"#;

    #[test]
    fn reads_the_result_from_verbose_and_plain_output() {
        let expected = CliOutput {
            structured: serde_json::json!({"items":[{"n":1,"category":"finance"}]}),
            cost_usd: 0.0002834,
        };
        assert_eq!(parse_output(VERBOSE_OUTPUT).unwrap(), expected);
        let plain = r#"{"type":"result","subtype":"success","is_error":false,
            "structured_output":{"items":[{"n":1,"category":"finance"}]},"total_cost_usd":0.0002834}"#;
        assert_eq!(parse_output(plain).unwrap(), expected);
    }

    #[test]
    fn maps_failures() {
        assert_eq!(parse_output("not json"), Err(CliError::InvalidOutput));
        assert_eq!(
            parse_output(r#"{"type":"result","subtype":"success","is_error":false,"result":"hi"}"#),
            Err(CliError::InvalidOutput)
        );
        assert_eq!(
            parse_output(r#"{"type":"result","subtype":"error_max_budget_usd","is_error":true}"#),
            Err(CliError::BudgetExceeded)
        );
        assert_eq!(
            parse_output(
                r#"{"type":"result","subtype":"success","is_error":true,"result":"Not logged in · Please run /login"}"#
            ),
            Err(CliError::NotSignedIn)
        );
        assert!(matches!(
            parse_output(
                r#"{"type":"result","subtype":"error_during_execution","is_error":true,"result":"overloaded"}"#
            ),
            Err(CliError::Failed(_))
        ));
    }

    #[test]
    fn validates_models() {
        for ok in [
            "opus",
            "sonnet",
            "haiku",
            "claude-opus-5-5",
            "claude-sonnet-5-5",
        ] {
            assert!(is_valid_model(ok), "{ok}");
        }
        for bad in ["", "--tools", "gpt-5", "claude-opus 5", "Claude-Opus"] {
            assert!(!is_valid_model(bad), "{bad}");
        }
    }

    /// Calls the real CLI with the cheapest model. Run by hand:
    /// `cargo test real_cli_round_trip -- --ignored`
    #[tokio::test]
    #[ignore]
    async fn real_cli_round_trip() {
        let binary = locate(None).expect("claude CLI installed");
        assert!(!version(&binary).await.unwrap().is_empty());
        let dir = std::env::temp_dir().join("teambin-agent-test");
        std::fs::create_dir_all(&dir).unwrap();
        let output = run(
            &CliCall {
                binary: &binary,
                model: "haiku",
                effort: "low",
                max_budget_usd: 0.05,
                system_prompt: "Answer through the structured output only.",
                json_schema: r#"{"type":"object","properties":{"category":{"type":"string","enum":["finance","design"]}},"required":["category"],"additionalProperties":false}"#,
                prompt: "Which category fits the file name 'Q3 invoices.xlsx'?",
                work_dir: &dir,
                timeout: Duration::from_secs(120),
            },
            &AtomicBool::new(false),
        )
        .await
        .unwrap();
        assert_eq!(output.structured["category"], "finance");
    }
}
