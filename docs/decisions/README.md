# Architecture decision records

An ADR records one significant decision: the context, the choice, and its
consequences. ADRs are append-only — when a decision changes, add a new ADR
that supersedes the old one and update the old one's status line only.

| ADR | Decision | Status |
| --- | --- | --- |
| [0001](0001-local-first-rust-owned-persistence.md) | Local-first app with Rust-owned persistence | Accepted |
| [0002](0002-consolidated-baseline-migration.md) | Consolidate development migrations into one baseline | Accepted |
| [0003](0003-jira-data-ownership.md) | Jira issues and TeamBin tasks are separate aggregates | Accepted |
| [0004](0004-hybrid-lan-and-iroh-p2p-sync.md) | Hybrid LAN + `iroh` P2P + optional relay sync | Accepted |
| [0005](0005-task-board-stages-are-view-filters.md) | Task board stages are view filters, not persisted statuses | Accepted |
| [0006](0006-i18next-with-json-catalogs.md) | i18next with one JSON catalog per language | Accepted |
| [0007](0007-reports-on-shared-facts-and-stored-settings.md) | Reports share one fact layer; settings and saved reports live in the database | Accepted |
| [0008](0008-document-collector-local-library.md) | Document collector copies into a local library and indexes it in SQLite | Accepted |
| [0009](0009-document-agent-through-claude-code-cli.md) | Document categorization runs the user's Claude Code CLI, not a built-in API client | Accepted |
| [0010](0010-availability-counts-in-measured-time.md) | Holidays, time off, and part-time days count in measured working time and due dates | Accepted |
| [0011](0011-one-on-one-ai-analysis.md) | 1:1 AI analysis flags suspect dates and never changes scores; one shared Claude connection with consent per feature | Accepted |
| [0012](0012-document-folders-and-file-manager.md) | Document folders give the library a readable structure, separate from categories | Accepted |
| [0013](0013-ai-folder-proposals.md) | The AI proposes folders per source directory (vendor / service or subject), reviewed before they apply | Accepted |
| [0014](0014-document-references-and-app-files.md) | Permanent `DOC-<n>` references, app files shown next to the library, copying, and the file manager as a layer | Accepted |
| [0015](0015-one-search-over-the-folder-tree.md) | The folder tree is the only navigation; categories, tags, type, and review state are filters in one search field that narrows the tree | Accepted |
| [0016](0016-library-folder-sync.md) | Changes made in the library folder outside the app are picked up on opening Documents, on returning to the app, and by a button; nothing is deleted | Accepted |
| [0017](0017-ready-for-qa-status-and-stage-times.md) | Ready for QA is a stored status, and stage times are never guessed | Accepted |
| [0018](0018-blocked-is-a-stored-status.md) | Blocked is a stored status outside the order of the stages | Accepted |
| [0019](0019-edit-markdown-in-the-library.md) | Markdown files are edited in the library copy | Accepted |
| [0020](0020-separate-voices-by-source.md) | Voices in an online meeting are separated by their source | Accepted |
| [0021](0021-hourly-leave-and-work-location-are-records.md) | Hourly leave and work location are records; reports do not use them | Accepted |
| [0022](0022-updates-from-github-releases.md) | Updates from GitHub releases, in two channels | Accepted |

## Template

```markdown
# NNNN. Title

- Status: Proposed | Accepted | Superseded by NNNN
- Date: YYYY-MM-DD

## Context
What forces are at play and what problem needs a decision.

## Decision
What we chose.

## Alternatives considered
What else was evaluated and why it lost.

## Consequences
What becomes easier or harder; follow-up work.
```
