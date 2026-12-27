# Contributing to TeamBin

Thank you for helping make TeamBin better. Contributors from every country,
language, and level of experience are welcome. You do not need to be a Rust or
React expert: translations, documentation, design feedback, testing on your
platform, and well-written bug reports are all real contributions.

## The project in short

TeamBin is a local-first desktop app for engineering team leads. React and
TypeScript (`src/`) draw the interface; Rust, Tauri 2, and SQLite
(`src-tauri/`) do everything else. The
[contributor presentation](docs/community/presentation.md) explains it in ten
slides, and the [contributor roadmap](docs/community/CONTRIBUTOR_ROADMAP.md) shows
what is open to everyone and what needs a maintainer first.

## Ways to contribute

| You like… | Good places to start |
| --- | --- |
| **Languages** | Add a new language or improve an existing one. See [Adding a language](docs/development/i18n.md#adding-a-language). |
| **Writing** | Fix unclear docs, add examples, or improve the [docs index](docs/README.md). |
| **Testing** | Run TeamBin on your OS or Android device and report what breaks, with steps to reproduce. |
| **Design and UX** | Audit a page against the [UI guidelines](docs/design/ui-guidelines.md); propose loading, empty, and error states. |
| **Frontend (React, TypeScript)** | Items under "Product and UI" in the [roadmap](docs/product/roadmap.md). |
| **Backend (Rust)** | Sync, integrations, reports, and items under "Sync" in the [roadmap](docs/product/roadmap.md). |

### Find a first issue

1. Look at [`good first issue`](https://github.com/Leadyar/TeamBin/labels/good%20first%20issue)
   and [`help wanted`](https://github.com/Leadyar/TeamBin/labels/help%20wanted).
2. If those lists are short, take one of the
   [twenty prepared tasks](docs/community/CONTRIBUTOR_ISSUES.md) and open an issue for
   it. Each one says where the code is and when it is done.
3. If nothing fits, open an issue that says what you would like to work on.

Comment on an issue before you start, so two people do not do the same work. You do
not need to wait for an answer, unless the
[contributor roadmap](docs/community/CONTRIBUTOR_ROADMAP.md#ask-a-maintainer-first)
says so.

## Your first contribution

1. **Find or open an issue.** For anything larger than a small fix, agree on
   the scope in an issue before writing code. This saves everyone time.
2. **Fork and branch.** Fork the repository and create a branch such as
   `fix/calendar-timezone` or `feat/german-locale`.
3. **Set up.** Follow [Development setup](docs/development/setup.md), then run
   `npm run desktop` and choose **Load Sample Workspace**.
4. **Read the rules.** The engineering rules are in [AGENTS.md](AGENTS.md),
   with scoped rules in [`src/AGENTS.md`](src/AGENTS.md) and
   [`src-tauri/AGENTS.md`](src-tauri/AGENTS.md). They apply to humans and
   coding agents alike.
5. **Make a focused change** with tests, run the checks below, and open a pull
   request using the template.

## Set up and build

You need Node.js 22+, stable Rust, and the
[system packages for Tauri](docs/development/setup.md#prerequisites).

```sh
npm install
npm run desktop            # run the app in development mode
npm run tauri build        # build an installer for your own system
```

The first Rust build takes several minutes, and `src-tauri/target/` can grow to
tens of gigabytes over time. `cargo clean` inside `src-tauri/` empties it.

The development build uses the same data folder as an installed TeamBin, so
only one of them can run. If you use TeamBin for real work,
[create a backup](docs/getting-started/data-and-backup.md#create-a-backup)
first.

You can work on text, translations, styles, and components without knowing Rust.

## Key rules

- **Clear boundary:** React (`src/`) owns presentation; Rust (`src-tauri/src/`)
  owns validation, services, persistence, evidence, backups, sync, and
  integrations. No SQL, filesystem paths, or credentials in React.
- **Migrations:** every schema change is a new ordered SQLx migration in
  `src-tauri/migrations/` with a test. Never edit an applied migration.
- **UTC storage:** store UTC timestamps; convert at the workspace timezone
  boundary.
- **Explainable analytics:** KPIs and reports must trace to the underlying
  tasks, reviews, and observations.
- **Offline tests:** integrations and services have deterministic offline
  tests. Tests never touch a real user database.
- **Localization:** add every user-visible string to both `src/locales/en.json`
  and `src/locales/fa.json`, then run `npm run i18n:types`; see
  [Localization](docs/development/i18n.md). Never branch on the language in code.
- **UI:** use CSS logical properties (RTL must work), design tokens instead of
  raw colors, and icons from `src/components/shared/Icons.tsx`.

## Checks

Run the same checks as CI before you open a pull request:

```sh
npm run typecheck
npm run test
npm run build
npm run i18n:check
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo test --manifest-path src-tauri/Cargo.toml
```

Details and troubleshooting: [Testing and CI](docs/development/testing.md).

On your first pull request, CI waits until a maintainer allows it to run. That is a
GitHub rule for new contributors, not a problem with your change.

## Commits and pull requests

- Use [Conventional Commits](https://www.conventionalcommits.org/):
  `feat(meetings): …`, `fix(i18n): …`, `docs: …`, `refactor(sync): …`.
- Keep a pull request focused on one feature or fix; do not mix in unrelated
  refactoring or formatting.
- Add or update tests for new behavior.
- Update the relevant docs (see [docs/README.md](docs/README.md)) and the
  `Unreleased` section of [CHANGELOG.md](CHANGELOG.md).
- Paste the results of the checks in the pull request description. Mention
  anything you could not verify (for example, Android or a specific OS).
- Never commit `.env` files, personal databases, signing keys, or credentials.

## Reviews

A maintainer will review your pull request, usually within a week. Reviews are
about the code, never the person. If you disagree with feedback, say so and
explain why — discussion is welcome. If a pull request goes quiet for a long
time, a maintainer may finish it or close it with thanks.

Those who help regularly are asked to review, and later to maintain:
[Governance](GOVERNANCE.md). How we say thank you:
[Recognition](docs/community/RECOGNITION.md).

## Getting help

- **Questions and ideas:** [open an issue](https://github.com/Leadyar/TeamBin/issues/new/choose).
  A half-formed question is fine, and so is simple English or Persian. See
  [SUPPORT.md](SUPPORT.md).
- **Bugs:** use the bug report template with exact steps to reproduce.
- **Security issues:** never in public — follow [SECURITY.md](SECURITY.md).

By contributing, you agree that your contributions are licensed under the
[GNU General Public License](LICENSE), version 3 or later, and that you will follow the
[Code of Conduct](CODE_OF_CONDUCT.md).
