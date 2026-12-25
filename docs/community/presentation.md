---
marp: true
theme: default
paginate: true
title: TeamBin — contributor presentation
description: What TeamBin is, how it is built, and how to start contributing.
style: |
  section { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
  section.lead { text-align: center; background: linear-gradient(135deg, #0f766e, #14b8a6); color: white; }
  section.lead h1, section.lead h2 { color: white; }
  h1, h2 { color: #0f766e; }
  table { font-size: 0.8em; }
---

<!--
This file is a slide deck. Read it on GitHub as a normal document, or present
it with Marp (https://marp.app): `npx @marp-team/marp-cli docs/community/presentation.md --html`
or the "Marp for VS Code" extension. Each `---` starts a new slide.
-->

<!-- _class: lead -->

![w:160](../../src-tauri/icons/icon.png)

# TeamBin

## The local-first daily assistant for team leads

Open source · MIT · macOS, Windows, Linux, Android

---

## The problem

Team leads run on a dozen tools:

- Tasks in one app, follow-ups in a notebook, meetings in a calendar
- 1:1 notes and post-mortems scattered across documents
- Reports rebuilt by hand every week
- Data in someone else's cloud, people reduced to opaque scores

**There is no single, private place for the daily loop of leading a team.**

---

## What TeamBin does

| Daily work | People | Knowledge |
| --- | --- | --- |
| Today board and quick capture | 1:1s with cadence and briefs | Post-mortems with PDF minutes |
| Calendar and meetings | Competency scores and reports | Documents library and ADRs |
| Follow-ups and blockers | Availability and time off | Evidence with SHA-256 checks |
| Reviews (1–5) | Person profiles | Explainable weekly reports |

Plus Jira Data Center, calendar feeds, QR device pairing, and encrypted backups.

---

## What makes it different

1. **Local-first.** SQLite on your device. No account, server, or telemetry.
2. **Explainable.** Every number links back to the records it came from.
3. **History is kept.** Postponements and status changes are immutable events.
4. **Private.** Encrypted credential vault; end-to-end encrypted sync.
5. **For everyone.** Full RTL, English and Persian today — your language next.

---

## How it is built

```text
┌────────────── React 19 + TypeScript (src/) ──────────────┐
│ screens · components · i18n catalogs · Tauri adapters    │
└───────────────────────┬──────────────────────────────────┘
                        │ explicit Tauri commands
┌───────────────────────▼──── Rust (src-tauri/src/) ───────┐
│ commands → application services → domain → infra        │
│ SQLx + SQLite · Typst PDFs · iroh P2P sync · vault       │
└──────────────────────────────────────────────────────────┘
```

**Rule of thumb:** React draws, Rust decides. No SQL or credentials in React.

---

## Quality bar

- Ordered SQLx migrations, each with a fresh temporary-database test
- Hundreds of offline Rust and Vitest tests; integrations behind traits
- CI on macOS, Windows, and Linux, plus an Android build
- Every string translated; generated types keep catalogs in sync
- Architecture decision records explain *why*, not just *what*

You will be working in a codebase that is tested and documented.

---

## Where you can help

| Skill | Contribution |
| --- | --- |
| A second language | Add a locale — one JSON catalog plus a few registrations |
| Writing | Clarify docs, add guides and examples |
| Testing | Try it on your OS or phone; file reproducible bugs |
| Design / UX | Empty, loading, and error states; accessibility checks |
| React | Page consistency with the UI guidelines |
| Rust | Sync (attachment transfer, push), integrations, reports |

See the [roadmap](../product/roadmap.md) for the current priorities.

---

## Your first pull request in five steps

1. Pick an issue (`good first issue`, `help wanted`) or open one
2. Fork, then `npm install && npm run desktop`
3. Choose **Load Sample Workspace** and explore
4. Make a focused change with a test
5. Run the checks and open a PR using the template

Full guide: [CONTRIBUTING.md](../../CONTRIBUTING.md)

---

## How we work together

- Small, focused pull requests; Conventional Commits
- Reviews are about code, never people — [Code of Conduct](../../CODE_OF_CONDUCT.md)
- Security reports go privately — [SECURITY.md](../../SECURITY.md)
- Decisions are written down as [ADRs](../decisions/README.md)
- Everyone is welcome, wherever you are and whatever your experience

---

<!-- _class: lead -->

## Join us

**github.com/Leadyar/TeamBin**

Star the repo · Open an issue · Send your first pull request

Thank you for helping team leads everywhere.
