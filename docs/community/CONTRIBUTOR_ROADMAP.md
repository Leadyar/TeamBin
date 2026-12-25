# Contributor roadmap

Where help is wanted, and where to ask first. The product plan is the
[roadmap](../product/roadmap.md); ready-made tasks are in
[Contributor issues](CONTRIBUTOR_ISSUES.md).

## What matters now

1. **A good first hour.** Install, first start, sample data, and clear texts.
2. **Proof on real computers.** CI tests three systems, but we need reports from
   people.
3. **States and accessibility.** Loading, empty, and error states; keyboard and
   screen reader use.
4. **Sync between separate networks.** Built, not yet tested in the field.

## Open to everyone

Comment on the issue and start.

| Area | Examples | Skills |
| --- | --- | --- |
| Documentation | Unclear steps, missing answers | Writing |
| Translation | Persian proofreading, new languages | A language |
| Testing on your system | Install and try it, then report | A computer |
| Component tests | The Inbox, the templates, and dialogs; use the helpers in `src/testing.ts` | TypeScript |
| Accessibility | Focus, labels, contrast | CSS, React |
| Small fixes | Texts, layout, right-to-left | TypeScript, CSS |

## Ask a maintainer first

Open an issue and wait for a yes. These choices are hard to undo.

| Area | Why |
| --- | --- |
| Database schema and migrations | Released migrations never change, and older data must keep opening |
| Sync protocol, pairing, and encryption | Mistakes lose or expose data on several devices |
| Credentials, certificates, and backups | Security |
| New integrations, including Jira Cloud | Long-term upkeep |
| New dependencies | Size, licenses, and upkeep |
| Release workflow and signing | Reaches every user |
| A redesign of a screen | Agree on the design before the code |
| Anything that sends data off the device | It touches the main promise of the product |

## What we will not accept

- Rankings of people, or a score that does not show what it was built from.
- Telemetry, or an account that is required.
- Editing Jira-owned fields from TeamBin
  ([ADR 0003](../decisions/0003-jira-data-ownership.md)).

## Boundaries in the code

- `src/` draws the interface. It has no SQL, file paths, or credentials.
- `src-tauri/src/` has the rules, storage, integrations, and sync.
- Texts are in `src/locales/en.json` and `fa.json`, never in the code.
- Integrations sit behind adapters and are tested without a network.

Details: [Architecture overview](../architecture/overview.md) and
[AGENTS.md](../../AGENTS.md).

## Known technical debt

| Item | Evidence |
| --- | --- |
| Some screens have no component test | The Inbox (`src/components/mail/`) and most dialogs |
| Large files | `application/jira_sync.rs`, `application/operations.rs`, and `infrastructure/activesync_calendar.rs` have more than 2,300 lines each. Split them only together with a change that needs it. |
| Hard-coded text | 15 known findings in `i18next-lint-baseline.json` |

## How long things take

A maintainer usually reviews within a week. One person maintains the project, so
a friendly reminder after that is fine. How decisions are made is in
[Governance](../../GOVERNANCE.md), and how the path from a first visit to maintainer
looks is in [Contributor journey](CONTRIBUTOR_JOURNEY.md).
