# Open-source audit

What a developer or a team lead meets when they find this project for the first
time. Checked on 2026-12-25, one day after `v0.1.0-beta.1`, before the project moved
to this repository and changed its name from TeamPulse. Checked against the code,
GitHub's public API, and the published macOS installer.

**P0** before the community launch · **P1** for sustainable adoption ·
**P2** long-term

## Verdict

The engineering is ready for contributors. The community is not there yet, and a
document cannot create it.

- **Strong:** documented architecture, 16 decision records, tests on three
  systems, clear limits, no telemetry.
- **Weak:** one person has made every commit, nobody outside the project has
  installed the app and told us, and there is no open issue to pick.
- **Blocking a launch:** security reports have nowhere to go, the GitHub page is
  empty, and the published beta uses the network in a way that will surprise the
  people we want to win. The last point is fixed in the code but not released.

**Most of what is left needs the maintainer's account, not more text.**

## Open findings

### P0: before the community launch

| # | Finding | Evidence | What to do | Who |
| --- | --- | --- | --- | --- |
| 1 | **Private vulnerability reporting is off**, but the documents send people there. A finder could publish the problem instead. | GitHub API: `enabled: false`; `SECURITY.md`; `.github/ISSUE_TEMPLATE/config.yml` | Turn it on: [GitHub profile](GITHUB_PROFILE.md) | Maintainer, one click |
| 2 | **The published beta announces itself on the network from the first start.** For a privacy product, this would be the first criticism. | `v0.1.0-beta.1`: `src-tauri/src/lib.rs`. Fixed since then: [Sync](../architecture/sync.md#when-the-network-services-run) | Publish a new beta | Maintainer |
| 3 | **The GitHub page is empty:** no description, no topics, no website. Search cannot find it. | GitHub API: `description: null`, `topics: []` | Use the prepared values: [GitHub profile](GITHUB_PROFILE.md) | Maintainer |
| 4 | **Nobody outside has confirmed the installers** on a normal Windows or Linux computer. CI builds them, which is not the same. | No issue or report exists | Ask two or three testers: [Early adopters](EARLY_ADOPTER_PROGRAM.md) | Maintainer, testers |
| 5 | **There is no open issue**, so a contributor has nothing to pick. | GitHub API: 0 issues | Open five to eight of the [twenty prepared tasks](CONTRIBUTOR_ISSUES.md) | Maintainer |
| 6 | **The labels that the forms and tasks use do not exist.** GitHub drops unknown labels without a message. | GitHub API: only the default labels and `accessibility` | Create them: [commands](GITHUB_PROFILE.md#labels) | Maintainer |
| 7 | **The Code of Conduct has no private contact.** It says "contact the repository owner", but not how. | `CODE_OF_CONDUCT.md`, "Enforcement" | Add an address | Maintainer |
| 8 | **The former name, TeamPulse, belonged to somebody else in search results.** Telerik sold a product with that name, and about 460 GitHub repositories match. | [Competitive analysis](COMPETITIVE_ANALYSIS.md#risks) | **Done:** the project is called TeamBin since 2026-12-25 | Owner |

### P1: for sustainable adoption

| # | Finding | Evidence | What to do | Who |
| --- | --- | --- | --- | --- |
| 9 | **No Jira Cloud.** Data Center reaches its end of life in March 2029, and Cloud is what most newcomers will ask for. | `src-tauri/src/infrastructure/jira.rs`; [risks](COMPETITIVE_ANALYSIS.md#risks) | Research first: [task 20](CONTRIBUTOR_ISSUES.md#20-write-down-what-jira-cloud-support-needs). Decide after the first feedback. | Anyone, then maintainer |
| 10 | **Installers are not signed**, so macOS and Windows warn people. | `tauri.conf.json`: `signingIdentity: "-"` | Decide on certificates; they cost money every year | Maintainer |
| 11 | **Dialogs do not hold the keyboard focus.** It stays on the page behind. | `src/components/shared/Modal.tsx`, used by 14 dialogs | [Task 3](CONTRIBUTOR_ISSUES.md#3-keep-keyboard-focus-inside-dialogs) | Anyone |
| 12 | **Escape does the wrong thing in three Jira dialogs.** In the task drawer it closes everything. | `IntegrationsView.tsx`, `TaskDetailDrawer.tsx` | [Task 2](CONTRIBUTOR_ISSUES.md#2-make-escape-close-the-right-jira-dialog) | Anyone |
| 13 | **Parts of the work flow report need a mouse.** | `OperationalFlowMetrics.tsx`, `OperationalFlowTable.tsx` | [Task 1](CONTRIBUTOR_ISSUES.md#1-make-the-work-flow-report-usable-with-a-keyboard) | Anyone |
| 14 | **The tray menu is always in English.** | `src-tauri/src/tray.rs` | [Task 4](CONTRIBUTOR_ISSUES.md#4-translate-the-tray-menu) | Anyone |
| 15 | **There is no demo video.** The screenshots are real, but a new user cannot see the daily use. | [Visual assets](VISUAL_ASSETS.md#demo-video) | Record 60 to 90 seconds | Maintainer |
| 16 | **`master` has no protection that we can see**, and one person can push anything. | One branch, one contributor | Require the CI checks for pull requests | Maintainer |
| 17 | **Everything depends on one person.** 490 commits, one author. | GitHub API: contributors | [Governance](../../GOVERNANCE.md), [Maintainer guide](MAINTAINER_GUIDE.md); find a second maintainer | Maintainer |

### P2: long-term

| # | Finding | Evidence | What to do |
| --- | --- | --- | --- |
| 18 | The setup guide names Linux packages only for Debian and Ubuntu | `docs/development/setup.md` | [Task 8](CONTRIBUTOR_ISSUES.md#8-add-fedora-and-arch-packages-to-the-setup-guide) |
| 19 | The Node version is written only in the documentation | No `.nvmrc`; `package.json` has no `engines` | [Task 7](CONTRIBUTOR_ISSUES.md#7-declare-the-node-version) |
| 20 | CI does not run Clippy; it reports five warnings | `.github/workflows/ci.yml` | [Task 6](CONTRIBUTOR_ISSUES.md#6-fix-five-clippy-warnings-and-check-them-in-ci) |
| 21 | The Inbox, the templates, and most dialogs have no component test | `src/components/mail/`, `src/components/templates/` | Tasks [13](CONTRIBUTOR_ISSUES.md#13-test-the-inbox) and [14](CONTRIBUTOR_ISSUES.md#14-test-the-templates-screen) |
| 22 | Both language files load at every start | `src/lib/i18n/index.tsx` | [Task 15](CONTRIBUTOR_ISSUES.md#15-load-only-the-language-that-is-in-use) |
| 23 | A backup can be restored only in the same installation | [Data and backup](../getting-started/data-and-backup.md) | Portable encrypted backups; needs a design |
| 24 | No published Android app | [Android](../development/android.md) | Decide after the desktop beta |
| 25 | `graphify-out/graph.json` is about 10 MB and changes as a whole | Size of the file | Fine for now; look again if clones get slow |
| 26 | The landing page is ready but not published | `site/`, [Landing page](LANDING_PAGE_PLAN.md) | Publish it after the new beta |

## Area by area

| Area | State | Notes |
| --- | --- | --- |
| **Product** | | |
| Positioning | Good | One clear user, the lead. See [Positioning](PROJECT_POSITIONING.md). |
| Features | Wide for a first beta | The table below separates what was checked from what was tried |
| First start | Good | A sample workspace and [First steps](../getting-started/first-steps.md) |
| Privacy | Good | [Security model](../architecture/security.md) names its weak points; the code matches |
| **Repository** | | |
| README, license, changelog | Good | MIT, unchanged |
| Policies | Two gaps | Findings 1 and 7 |
| Issue and pull request templates | Good | Five forms; labels are missing (finding 6) |
| CI and releases | Good | Three systems and an Android build; releases are drafts first |
| Discussions | Off | Prepared: [Discussions guide](DISCUSSIONS_GUIDE.md) |
| Roadmap | Good | [Roadmap](../product/roadmap.md), ordered by priority |
| **Developer experience** | | |
| Setup, build, tests | Good on macOS | Used there every day; Windows and Linux only in CI |
| Architecture documents | Very good | Overview, data model, sync, security, 16 decision records |
| Dependencies | Good | Lock files; `npm audit` finds nothing in what we ship |
| First contribution | Ready, not proven | Nobody outside has done it yet |
| **Community health** | | |
| Answers and reviews | Unknown | There was nothing to answer yet |
| Governance | New | [GOVERNANCE.md](../../GOVERNANCE.md) |
| Languages | Good | English is canonical; [a Persian entry page](../fa/README.md) exists |

## Features checked in the code

"In the code" means that the code exists and, where noted, tests pass. It does not
mean that it was tried by hand; that is in the [QA report](QA_REPORT.md).

| Feature | Result |
| --- | --- |
| Tasks, follow-ups, reviews, reports, 1:1s, post-mortems, documents, backups | In the code, with Rust tests |
| Personal reports | Show a score out of 100 with its inputs. Never say "there is no employee score". |
| Jira Data Center | In the code, tested without a live server |
| iCal, Exchange, and IMAP calendars | In the code, with parser tests; not tried with live servers |
| CalDAV, Google, and Outlook calendars | Backend only: **users cannot select them**, so we do not claim them |
| Inbox | Read-only, Exchange ActiveSync only |
| Sync between devices | In the code, with offline tests; between separate networks not tried |
| Optional AI | In the code; off until the user agrees |
| Android | CI builds a debug app; not tried on a device |
| Performance reviews | **Not a feature**, so we do not claim them |

## Already solved

Found in the first audit and corrected since: no screenshots in the README;
calendars promised that nobody can select; limits hidden in the release process; a
sample workspace without follow-ups, 1:1s, and post-mortems; two dialogs with a
wrong statement about the OS keychain; a welcome screen that opened on pairing; no
guides for users; a contribution guide without a build step; no feedback form; no
check for broken links. Details are in the [changelog](../../CHANGELOG.md).
