# TeamBin documentation

This folder is the source of truth for how TeamBin works and why it is built
the way it is. Start with the page that matches your goal.

| I want to… | Read |
| --- | --- |
| Install and start using TeamBin | [Install](getting-started/install.md) · [First steps](getting-started/first-steps.md) |
| Connect Jira | [Connect Jira](getting-started/jira.md) |
| Know where data is, back it up, and see what leaves the computer | [Data, backup, and privacy](getting-started/data-and-backup.md) |
| Fix a problem | [Troubleshooting](getting-started/troubleshooting.md) |
| Understand what TeamBin is for and what it must do | [Product overview](product/overview.md) |
| See what is planned next and the known gaps | [Roadmap](product/roadmap.md) |
| Set up a development environment | [Development setup](development/setup.md) |
| Run tests or understand CI | [Testing and CI](development/testing.md) |
| Build or debug the Android app | [Android](development/android.md) |
| Publish a release | [Releasing](development/releasing.md) |
| Add or change user-visible text | [Localization](development/i18n.md) |
| Learn the module layout and boundaries | [Architecture overview](architecture/overview.md) |
| Find a Tauri command | [Command reference](architecture/commands.md) |
| Change the database schema | [Data model](architecture/data-model.md) |
| Work on device-to-device sync | [Sync](architecture/sync.md) |
| Work on reminders and OS notifications | [Notifications](architecture/notifications.md) |
| Review secrets, encryption, and trust boundaries | [Security model](architecture/security.md) |
| Work on Jira Data Center integration | [Jira integration](integrations/jira.md) |
| Work on calendar feeds and meetings | [Calendar integration](integrations/calendars.md) |
| Build or restyle UI | [UI guidelines](design/ui-guidelines.md) |
| Understand why a major decision was made | [Architecture decision records](decisions/README.md) |
| Introduce the project to new contributors | [Contributor presentation](community/presentation.md) |
| Find something to work on | [Contributor roadmap](community/CONTRIBUTOR_ROADMAP.md) · [Prepared proposals](community/CONTRIBUTOR_ISSUES.md) |
| See how the project is positioned and what is still open | [Open-source audit](community/OPEN_SOURCE_AUDIT.md) · [Positioning](community/PROJECT_POSITIONING.md) |
| Understand how the community works | [Contributor journey](community/CONTRIBUTOR_JOURNEY.md) · [Governance](../GOVERNANCE.md) · [Maintainer guide](community/MAINTAINER_GUIDE.md) · [Recognition](community/RECOGNITION.md) |
| See where the project wants to go | [Community strategy](community/COMMUNITY_STRATEGY.md) · [Early adopters](community/EARLY_ADOPTER_PROGRAM.md) · [Sustainability](community/SUSTAINABILITY_AND_BUSINESS.md) · [Metrics](community/GROWTH_METRICS.md) |
| Read about the app in Persian | [فارسی](fa/README.md) |

Repository-level files:

- [`README.md`](../README.md) — project introduction and quick start.
- [`AGENTS.md`](../AGENTS.md) — engineering rules for humans and coding agents,
  with scoped rules in [`src/AGENTS.md`](../src/AGENTS.md) and
  [`src-tauri/AGENTS.md`](../src-tauri/AGENTS.md).
- [`CONTRIBUTING.md`](../CONTRIBUTING.md), [`SECURITY.md`](../SECURITY.md), and
  [`CODE_OF_CONDUCT.md`](../CODE_OF_CONDUCT.md) — community policies.
- [`CHANGELOG.md`](../CHANGELOG.md) — delivered milestones and notable changes.
- [`.github/`](../.github/) — issue forms, the pull request template, and CI
  workflows.

## Layout

```text
docs/
  README.md          this index and the documentation conventions
  getting-started/   guides for people who use the app
  product/           what we build and why (requirements, roadmap)
  architecture/      how the system is built (reference material)
  integrations/      external systems (Jira, calendars)
  design/            UI contract and brand assets
  development/       how to build, test, and ship
  decisions/         architecture decision records (ADRs)
  community/         contributors, maintainers, positioning, and strategy
  fa/                one entry page in Persian
```

## Documentation conventions

- **English.** All documentation is written in English, except the entry page in
  `fa/`; [why](community/COMMUNITY_STRATEGY.md#language-policy). User-facing
  text belongs in the catalogs (`src/locales/{en,fa}.json`), not in docs or code.
- **Describe the current state.** Reference pages describe what the code does
  today. Plans live in [`product/roadmap.md`](product/roadmap.md); delivered work
  is summarized in [`CHANGELOG.md`](../CHANGELOG.md). Do not add new
  per-feature "implementation plan" files — put scope and validation evidence
  in the pull request, and record lasting design choices as an ADR.
- **Record the why as an ADR.** When a change picks between real alternatives
  (a transport, a storage format, an ownership rule), add a numbered file in
  [`decisions/`](decisions/README.md). ADRs are append-only; supersede rather
  than rewrite them.
- **Update docs with code.** A pull request that moves a module boundary, adds a
  migration, adds or renames a Tauri command, or changes a validation command
  must update the matching page in the same change.
- **Be concrete.** Use repository-relative paths, real command names, and exact
  shell commands. Mark runtime or device behavior as unverified unless it was
  actually exercised.
- **File names** use lowercase kebab-case (`data-model.md`); the planning pages
  in `community/` use upper case. Images live next
  to the docs that use them (for example `design/assets/`).
