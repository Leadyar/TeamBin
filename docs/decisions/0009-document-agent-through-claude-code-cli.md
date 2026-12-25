# 0009. Document categorization runs the user's Claude Code CLI

- Status: Accepted
- Date: 2026-12-20

## Context

[ADR 0008](0008-document-collector-local-library.md) left AI categorization to
an outside agent working through a file hand-off. The user now wants
TeamBin to run the agent itself, using a model they choose. They already
have Claude Code installed and signed in on this computer.

TeamBin could read Claude Code's stored sign-in from `~/.claude` or the
keychain and call the API with it. That would let TeamBin handle
credentials it does not own, and those credentials are not meant for other
apps.

## Decision

- **Run the CLI.** TeamBin runs the `claude` program as a child process, in
  print mode. Claude Code signs in on its own, with whatever the user set up.
  TeamBin never reads Claude Code's credentials, settings files, or sessions.
- **Isolated classifier calls.** Each call is run with these settings:
  - `--tools ""` and `--strict-mcp-config`;
  - `--setting-sources ""`, so no hooks, plugins, or permissions are loaded;
  - `--no-session-persistence`;
  - `--max-budget-usd`;
  - a fixed system prompt;
  - `--json-schema`, where the category is an enum of the library's slugs;
  - an empty working folder owned by TeamBin;
  - the prompt sent on stdin, never as a command-line argument.
- **Output parsing.** `--output-format json` returns either the result object
  or, when the user's `verbose` setting is on, an array of events. Both shapes
  are accepted, and only `structured_output` is used.
- **Consent first.** Nothing is sent until the user turns on "Send documents
  to Claude". What gets sent: titles, library paths, tags, and up to 1,500
  characters of extracted text per document.
- **Manual choices win.** Items the user placed by hand are never sent or
  changed. Answers marked `low` confidence are applied but stay in the review
  queue.
- **Settings.** Model (an alias or a full model name), effort, spending cap
  per call, batch size, and an optional program path are stored per
  workspace in the local-only `document_agent_settings` table (migration 0018).
- **Manual changes wait for the run.** While a run is in progress for a
  workspace, the backend rejects manual changes to an item's category,
  subfolder, tags or review flag, edits to categories, and file imports
  (`errors.invalid.documentAgentBusy`). The UI locks the same controls and
  shows a progress bar above every tab. Titles, text and deletion stay
  available. This prevents a choice made by hand from racing with an answer
  being applied.
- **Scans stay rule-based.** The agent runs only on request, for the review
  queue, all documents, or one source folder.

## Alternatives considered

- **Read Claude Code's stored sign-in.** Rejected: TeamBin would handle
  credentials it does not own.
- **Messages API with an API key stored in the TeamBin vault.** Not rejected,
  only deferred. It would need its own key storage and HTTP client. It can be
  added later as a second provider; the `provider` column is in place for it.
- **Claude Agent SDK.** Rejected: it would add a Node or Python runtime to a
  Rust app, only to do what the CLI already does.

## Consequences

- Categorization needs Claude Code installed and signed in on this computer.
  On mobile it is unavailable.
- Runs use the user's Claude plan or API usage. Each run reports its summed
  `total_cost_usd`.
- The CLI's flags and output format are an external contract:
  - the parser is covered by unit tests with captured output;
  - `cargo test real_cli_round_trip -- --ignored` checks against the installed CLI.
- The file hand-off from ADR 0008 stays for other agents.
