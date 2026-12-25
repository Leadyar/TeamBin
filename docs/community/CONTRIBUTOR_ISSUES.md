# Contributor issues

Twenty tasks that are ready to become GitHub issues. Each was checked against the
code on 2026-12-25; none of them exists on GitHub yet.

**Contributors:** take one that has no issue yet, open the issue, and say that you
are working on it. You do not need to ask first.
**Maintainers:** open five to eight at a time and copy the text. Remove a task
here when it is done, and keep the other numbers.

Setup and checks for every task: [CONTRIBUTING.md](../../CONTRIBUTING.md).
Bigger topics: [Contributor roadmap](CONTRIBUTOR_ROADMAP.md).

| # | Task | Area | Difficulty |
| --- | --- | --- | --- |
| 1 | [Make the work flow report usable with a keyboard](#1-make-the-work-flow-report-usable-with-a-keyboard) | Accessibility | Beginner |
| 2 | [Make Escape close the right Jira dialog](#2-make-escape-close-the-right-jira-dialog) | Bug, React | Beginner |
| 3 | [Keep keyboard focus inside dialogs](#3-keep-keyboard-focus-inside-dialogs) | Accessibility | Intermediate |
| 4 | [Translate the tray menu](#4-translate-the-tray-menu) | Rust, translation | Beginner |
| 5 | [Use the real version in the User-Agent](#5-use-the-real-version-in-the-user-agent) | Rust | Beginner |
| 6 | [Fix five Clippy warnings and check them in CI](#6-fix-five-clippy-warnings-and-check-them-in-ci) | Rust, developer experience | Beginner |
| 7 | [Declare the Node version](#7-declare-the-node-version) | Developer experience | Beginner |
| 8 | [Add Fedora and Arch packages to the setup guide](#8-add-fedora-and-arch-packages-to-the-setup-guide) | Documentation | Beginner |
| 9 | [Show the first-start warnings in the install guide](#9-show-the-first-start-warnings-in-the-install-guide) | Documentation | Beginner |
| 10 | [Proofread the Persian translation](#10-proofread-the-persian-translation) | Translation | Beginner |
| 11 | [Add a new language](#11-add-a-new-language) | Translation | Advanced |
| 12 | [Move the last hard-coded texts into the catalogs](#12-move-the-last-hard-coded-texts-into-the-catalogs) | Translation, React | Beginner |
| 13 | [Test the Inbox](#13-test-the-inbox) | Tests | Intermediate |
| 14 | [Test the templates screen](#14-test-the-templates-screen) | Tests | Intermediate |
| 15 | [Load only the language that is in use](#15-load-only-the-language-that-is-in-use) | Performance | Intermediate |
| 16 | [Try the app on your Linux distribution](#16-try-the-app-on-your-linux-distribution) | Installation | Beginner |
| 17 | [Try the Windows installers](#17-try-the-windows-installers) | Installation | Beginner |
| 18 | [Use the Today screen with a screen reader](#18-use-the-today-screen-with-a-screen-reader) | Accessibility | Intermediate |
| 19 | [Add missing loading and error states to one screen](#19-add-missing-loading-and-error-states-to-one-screen) | UX, React | Intermediate |
| 20 | [Write down what Jira Cloud support needs](#20-write-down-what-jira-cloud-support-needs) | Integrations | Advanced |

Testing sync between two separate networks also needs help, but it takes two
devices and some patience: see the [roadmap](../product/roadmap.md#sync).

## 1. Make the work flow report usable with a keyboard

**Difficulty:** Beginner · **Labels:** `good first issue`, `accessibility`, `frontend`

**Problem:** Three tiles in the report are `div` elements with `role="button"` and
no key handler, so Enter and Space do nothing. The table rows below them open a
task only with a mouse.

**Expected outcome:** Everything that can be clicked can also be reached with Tab
and opened with the keyboard.

**Acceptance criteria**

- [ ] The three tiles are real `<button>` elements and look the same as before
- [ ] In all three tables, the task title is a button that opens the task
- [ ] Clicking a row still works
- [ ] The focus ring is visible in the light and the dark theme

**Where:** `src/components/analytics/OperationalFlowMetrics.tsx` and
`OperationalFlowTable.tsx`

**Skills:** React, basic CSS

**Testing:** A component test that opens a task with the keyboard; `npm run test`

## 2. Make Escape close the right Jira dialog

**Difficulty:** Beginner · **Labels:** `good first issue`, `bug`, `frontend`

**Problem:** On the Jira page, Escape closes some dialogs, but not the ones for
linking an issue to a task and for updating the access token. In the task drawer
it is worse: with *Create Jira Issue from Task* open, Escape closes the whole
drawer behind it.

**Expected outcome:** Escape closes the dialog on top, and nothing else.

**Acceptance criteria**

- [ ] Escape closes both dialogs on the Jira page, but not while they are saving
- [ ] In the task drawer, Escape closes only the dialog
- [ ] `JiraLinkTaskModal` has `role="dialog"`, `aria-modal`, and a name

**Where:** `src/components/jira/IntegrationsView.tsx` (look for "Handle escape"),
`JiraLinkTaskModal.tsx`, `JiraEditPatModal.tsx`, and the Escape handler in
`src/components/tasks/TaskDetailDrawer.tsx`. `src/components/shared/Modal.tsx`
already does most of this, so using it may be the simplest fix.

**Skills:** React

**Testing:** A component test that presses Escape; `npm run test`

## 3. Keep keyboard focus inside dialogs

**Difficulty:** Intermediate · **Labels:** `help wanted`, `accessibility`, `frontend`

**Problem:** The shared `Modal` does not move the focus. When a dialog opens, the
focus stays on the page behind it, and Tab walks through that page. 14 dialogs use
this component.

**Expected outcome:** One change in `Modal` corrects all of them.

**Acceptance criteria**

- [ ] The focus moves into the dialog when it opens
- [ ] Tab and Shift+Tab stay inside
- [ ] The focus returns to where it was when the dialog closes
- [ ] With two dialogs open, Escape closes only the upper one. Today it closes both.
- [ ] No new dependency

**Where:** `src/components/shared/Modal.tsx`.
`src/components/documents/DocumentsOverlay.tsx` already keeps the focus inside and
can be the model.

**Skills:** React, keyboard accessibility

**Testing:** `src/components/shared/Modal.test.tsx` (new); `npm run test`

## 4. Translate the tray menu

**Difficulty:** Beginner · **Labels:** `good first issue`, `rust`, `translation`

**Problem:** The menu of the tray icon is always in English, also when the app is
in Persian. Its five texts are written directly in the Rust code.

**Expected outcome:** The menu uses the language of the app.

**Acceptance criteria**

- [ ] The five texts come from `src/locales/en.json` and `fa.json`
- [ ] After a language change, the menu is right at the latest after a restart
- [ ] The menu items still do the same things

**Where:** `setup_tray` in `src-tauri/src/tray.rs`; `translate` and
`current_locale` in `src-tauri/src/infrastructure/i18n.rs`

**Skills:** Basic Rust. Persian is not needed: ask for the texts in the issue.

**Testing:** `cargo test`, `npm run i18n:types`, `npm run i18n:check`, and a
screenshot of the menu

## 5. Use the real version in the User-Agent

**Difficulty:** Beginner · **Labels:** `good first issue`, `rust`

**Problem:** The app tells Jira and calendar servers that it is version `0.1`. The
number is typed by hand in three places and will be wrong after the next release.

**Expected outcome:** One constant that follows the version in `Cargo.toml`.

**Acceptance criteria**

- [ ] One constant built with `env!("CARGO_PKG_VERSION")`
- [ ] All three places use it; the calendar client keeps its `(calendar sync)` suffix
- [ ] The browser User-Agent for calendar feeds is unchanged

**Where:** `src-tauri/src/state.rs`,
`src-tauri/src/infrastructure/activesync_calendar.rs`, and `calendars.rs`

**Skills:** Basic Rust

**Testing:** `cargo test`

## 6. Fix five Clippy warnings and check them in CI

**Difficulty:** Beginner · **Labels:** `good first issue`, `rust`

**Problem:** `cargo clippy` reports five warnings, and CI does not run it, so new
ones are not noticed.

**Expected outcome:** No warnings, and CI keeps it that way.

**Acceptance criteria**

- [ ] The warnings in `application/backup.rs`, `application/meetings.rs`,
      `application/workspace.rs`, `infrastructure/imap_calendar.rs`, and
      `infrastructure/tls.rs` are fixed. An `#[allow]` needs a reason next to it.
- [ ] Behavior does not change
- [ ] The Linux job in CI runs Clippy with `-D warnings`
- [ ] [Testing and CI](../development/testing.md) lists the command

**Where:** `src-tauri/src/`, `.github/workflows/ci.yml`

**Skills:** Basic Rust

**Testing:** `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
and `cargo test`. Newer Rust versions may show other warnings; say which version
you used.

## 7. Declare the Node version

**Difficulty:** Beginner · **Labels:** `good first issue`, `help wanted`

**Problem:** The project needs Node.js 22 or newer, but only the documentation says
so. With an older version, people get errors that do not explain the cause.

**Expected outcome:** Version managers choose the right version, and npm warns about
a wrong one.

**Acceptance criteria**

- [ ] `.nvmrc` names the version that CI uses
- [ ] `package.json` has a matching `engines.node`, and the lock file is updated
- [ ] CI reads the version from `.nvmrc`, so that it is written in one place

**Where:** `package.json`, `.nvmrc` (new), `.github/workflows/`

**Skills:** npm

**Testing:** `npm ci` with the right version and with an older one; paste both
outputs

## 8. Add Fedora and Arch packages to the setup guide

**Difficulty:** Beginner · **Labels:** `good first issue`, `documentation`

**Problem:** The setup guide names only Debian and Ubuntu packages. On other
distributions, the first build fails with a missing library.

**Expected outcome:** Commands that can be copied for three families of Linux.

**Acceptance criteria**

- [ ] One command each for Debian/Ubuntu, Fedora, and Arch
- [ ] You ran the command you add on a clean system or container and
      `npm run tauri build` worked. One distribution per pull request is fine.

**Where:** `docs/development/setup.md`, "Prerequisites"; compare with the package
list in `.github/workflows/ci.yml` and the
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)

**Skills:** Linux, writing

**Testing:** `npm run docs:check`, and the end of the build output

## 9. Show the first-start warnings in the install guide

**Difficulty:** Beginner · **Labels:** `good first issue`, `documentation`, `ux`

**Problem:** macOS and Windows warn about the unsigned app. The guide describes the
way through in words only, and a warning is where careful people stop.

**Expected outcome:** Readers recognize the window they see.

**Acceptance criteria**

- [ ] One real picture per step, for macOS or for Windows
- [ ] No personal data in the pictures; each one has a text description
- [ ] The words in the guide match the pictures

**Where:** `docs/getting-started/install.md`, `docs/assets/screenshots/`

**Skills:** A Mac or a Windows computer

**Testing:** `npm run docs:check`

## 10. Proofread the Persian translation

**Difficulty:** Beginner · **Labels:** `good first issue`, `translation`, `help wanted`

**Problem:** The Persian catalog is complete, but nobody outside the project has
reviewed it. Unnatural or uneven wording slows readers down.

**Expected outcome:** One section per pull request, with consistent terms.

**Acceptance criteria**

- [ ] One top-level section of the catalog is reviewed
- [ ] Placeholders such as `{{count}}` are unchanged

**Where:** `src/locales/fa.json`; see [Localization](../development/i18n.md)

**Skills:** Fluent Persian

**Testing:** `npm run i18n:check`, `npm run test`

## 11. Add a new language

**Difficulty:** Advanced · **Labels:** `translation`, `help wanted`

**Problem:** The app has English and Persian. Most team leads work in neither.

**Expected outcome:** The language can be chosen in the app. It is about 3,600
texts, so two people can share the work.

**Acceptance criteria**

- [ ] All steps under [Adding a language](../development/i18n.md#adding-a-language)
      are done
- [ ] Plural forms are right for the language
- [ ] A second fluent speaker reviewed it

**Where:** `src/locales/`, `src/lib/i18n/index.tsx`,
`src-tauri/src/infrastructure/i18n.rs`

**Skills:** The language; a little TypeScript and Rust, with help from a maintainer

**Testing:** `npm run test`, `npm run i18n:check`, `cargo test`

## 12. Move the last hard-coded texts into the catalogs

**Difficulty:** Beginner · **Labels:** `good first issue`, `frontend`, `translation`

**Problem:** The translation check still accepts 15 old findings in 6 files. Those
texts are not translated, and the exceptions can hide new ones.

**Expected outcome:** The list of exceptions is shorter, or empty.

**Acceptance criteria**

- [ ] At least one file has no findings left
- [ ] `npx i18next-cli lint --update-baseline` was run
- [ ] Names that are the same in every language, such as `SQL` or `Esc`, may stay

**Where:** `i18next-lint-baseline.json` and the files it names

**Skills:** Basic React

**Testing:** `npm run i18n:check`, `npm run test`

## 13. Test the Inbox

**Difficulty:** Intermediate · **Labels:** `help wanted`, `testing`, `frontend`

**Problem:** `MailView.tsx` has more than 900 lines and no component test. A change
can break it without anybody noticing.

**Expected outcome:** The main path of the Inbox is protected.

**Acceptance criteria**

- [ ] Tests for: a list of messages, an empty inbox, a loading error, and opening a
      message
- [ ] The Tauri commands are replaced by fakes; no network
- [ ] No change to the component, unless a test finds a bug

**Where:** `src/components/mail/MailView.tsx`, helpers in `src/testing.ts`; use
`src/components/meetings/MeetingsView.test.tsx` as an example

**Skills:** TypeScript, Vitest

**Testing:** `npm run test`

## 14. Test the templates screen

**Difficulty:** Intermediate · **Labels:** `help wanted`, `testing`, `frontend`

**Problem:** The rules for recurring checklists are tested
(`templateRules.test.ts`), but the screen that edits them is not.

**Expected outcome:** Creating, editing, and deleting a template is protected.

**Acceptance criteria**

- [ ] Tests for creating, editing, and deleting a template, and for a failed save
- [ ] After a failed save, the text in the form is still there. If it is not,
      report it as a bug.

**Where:** `src/components/templates/TemplatesView.tsx`, helpers in
`src/testing.ts`

**Skills:** TypeScript, Vitest

**Testing:** `npm run test`

## 15. Load only the language that is in use

**Difficulty:** Intermediate · **Labels:** `help wanted`, `frontend`

**Problem:** Both catalogs, together about 490 kB of JSON, are part of the first
file the app loads. Every new language makes the start heavier for everyone.

**Expected outcome:** The app loads English, as the fallback, and the chosen
language.

**Acceptance criteria**

- [ ] The other catalog is a separate file in the build
- [ ] The first screen never shows English for a moment when the app is in Persian
- [ ] Changing the language still works without a restart
- [ ] The pull request shows the size of the first file, and the start time on one
      computer, before and after. If there is no real gain, close the task and say so.

**Where:** `src/lib/i18n/index.tsx`, `src/main.tsx`

**Skills:** React, Vite, i18next

**Testing:** `npm run test`, `npm run build`, `npm run i18n:check`

## 16. Try the app on your Linux distribution

**Difficulty:** Beginner · **Labels:** `good first issue`, `testing`, `help wanted`

**Problem:** CI builds the Linux packages, but we have no reports from real
desktops. The web view, the tray, and notifications differ between distributions.

**Expected outcome:** A report that others can rely on.

**Acceptance criteria**

- [ ] Distribution, desktop, X11 or Wayland, and package type are named
- [ ] Install, tray icon, notifications, quick capture, and PDF export were tried

**Where:** No code; use the
[beta feedback form](https://github.com/Leadyar/TeamBin/issues/new?template=beta_feedback.yml)

**Skills:** A Linux desktop

**Testing:** The report itself

## 17. Try the Windows installers

**Difficulty:** Beginner · **Labels:** `good first issue`, `testing`, `help wanted`

**Problem:** We need the experience of a normal Windows user, from download to
removal. The warning for unsigned apps may stop people.

**Expected outcome:** Every step is written down.

**Acceptance criteria**

- [ ] The Windows version and the installer (`.exe` or `.msi`) are named
- [ ] Install, first start, installing again over it, and uninstall were tried
- [ ] The install guide is corrected if a step differs

**Where:** No code, or `docs/getting-started/install.md`

**Skills:** A Windows computer

**Testing:** The report itself

## 18. Use the Today screen with a screen reader

**Difficulty:** Intermediate · **Labels:** `accessibility`, `testing`, `help wanted`

**Problem:** Nobody has recorded a test with VoiceOver, NVDA, or Orca. We do not
know whether a blind lead can use the app.

**Expected outcome:** A list of problems, each as its own small issue.

**Acceptance criteria**

- [ ] Screen reader, system, and version are named
- [ ] Adding a task, opening it, and completing it were tried
- [ ] Each problem says what was announced and what you expected

**Where:** `src/components/today/`, `src/components/tasks/`

**Skills:** Experience with a screen reader

**Testing:** The report, then a test for each fix

## 19. Add missing loading and error states to one screen

**Difficulty:** Intermediate · **Labels:** `ux`, `frontend`

**Problem:** Some screens show only their normal state. While data loads, or when
loading fails, people do not know what is happening.

**Expected outcome:** One screen handles loading, empty, and error states.

**Acceptance criteria**

- [ ] One screen per pull request, named in the issue
- [ ] An error says what to do next
- [ ] The design follows the [UI guidelines](../design/ui-guidelines.md)

**Where:** The chosen folder in `src/components/`; see the
[roadmap](../product/roadmap.md#product-and-ui)

**Skills:** React, CSS

**Testing:** A component test for each new state; screenshots in both themes

## 20. Write down what Jira Cloud support needs

**Difficulty:** Advanced · **Labels:** `help wanted`, `documentation`

**Problem:** The app works with Jira Data Center only, and many teams use Jira
Cloud. Before anybody writes code, we need to know what is different.

**Expected outcome:** A proposed decision record that a maintainer can accept or
reject. **No code.**

**Acceptance criteria**

- [ ] It covers signing in (we use a personal access token), the REST calls in
      `infrastructure/jira.rs` that Cloud does not have, among them the
      `/rest/greenhopper/` ones, and limits on requests
- [ ] It says how to test without a network, and what stays the same in
      [ADR 0003](../decisions/0003-jira-data-ownership.md)
- [ ] It compares at least two ways and links to Atlassian's documentation

**Where:** A new record in `docs/decisions/` with the status "Proposed"

**Skills:** REST APIs, OAuth, experience with Jira Cloud

**Testing:** `npm run docs:check`; the calls were tried against a free Cloud site
