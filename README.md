<div align="center">

<img src="src-tauri/icons/icon.png" alt="TeamBin logo" width="112" height="112">

# TeamBin

**An open-source operating system for engineering team leads.**

A desktop app for the work around the tickets: planning your day, following up
on what you delegated, 1:1s, reviews, post-mortems, and reports you can explain.
Your data stays on your computer. No account, no server.

[![CI](https://github.com/Leadyar/TeamBin/actions/workflows/ci.yml/badge.svg)](https://github.com/Leadyar/TeamBin/actions/workflows/ci.yml)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/license-GPL--3.0--or--later-0f3b3a.svg)](LICENSE)
![Platforms: macOS, Windows, Linux](https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Linux-0f3b3a.svg)
[![Built with Tauri 2 and Rust](https://img.shields.io/badge/built%20with-Tauri%202%20%2B%20Rust-0f3b3a.svg)](#how-it-is-built)

[Download the beta](https://github.com/Leadyar/TeamBin/releases) ·
[First steps](docs/getting-started/first-steps.md) ·
[Documentation](docs/README.md) ·
[Contribute](CONTRIBUTING.md)

</div>

<img src="docs/assets/teambin-intro.gif" alt="A short tour of TeamBin: capturing a task on the Today screen, closing a follow-up with a summary, a 1:1 brief added to the agenda, and a quality score traced to its review and evidence file">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/today-dark.png">
  <img src="docs/assets/screenshots/today-light.png" alt="The Today screen: three tasks in progress, two open blockers, one overdue follow-up, an overdue 1:1, and today's meeting">
</picture>

*The sample workspace, with made-up people. You can load it on the first start.*

## The problem

Your issue tracker knows the state of every ticket. It does not know what you
promised in the last 1:1, who has been waiting on you since Tuesday, or why a
report says what it says. Team leads keep that in notes, chats, and memory.

## How TeamBin helps

TeamBin sits next to your tracker and does not replace it. It is for one
person, the lead:

- **One place for the day.** Tasks, meetings, and what needs you, on one screen.
- **Nothing you delegated gets lost.** Follow-ups have an owner, a date, and a
  history.
- **1:1s that start from facts.** Each one opens with a brief built from the
  work you recorded.
- **Numbers you can defend.** Every KPI can be traced back to the tasks and
  reviews behind it. A personal report can show a score out of 100, always with
  the measurements it was built from, and none if there is too little data.

| A 1:1 with its brief | A weekly summary |
| --- | --- |
| ![A new 1:1 with a made-up person. The brief shows finished and open work, timing, a carried-over action item, and two blockers](docs/assets/screenshots/one-on-one.png) | ![A weekly summary with delivered work, on-time share, cycle time, and output by team](docs/assets/screenshots/weekly-summary.png) |

![The Follow-ups screen: two blockers, one overdue follow-up, and three due in the next seven days, each with its owner and date](docs/assets/screenshots/follow-ups.png)

## Where it fits

| You use now | It is good at | What TeamBin adds |
| --- | --- | --- |
| **An issue tracker** | The state of every ticket | What you promised, delegated, and decided around the tickets. Keep the tracker. |
| **A notes app or spreadsheet** | Writing anything down | Follow-ups with dates, a 1:1 rhythm per person, and reports built from what you recorded. |
| **A shared 1:1 tool** | Agendas the whole team edits | Private notes that stay on your computer. |

**It is not for you if** your team needs to log in and edit together, or if you
need Jira Cloud, GitHub, or Slack integration today.

## Features

| Area | What you can do today |
| --- | --- |
| **Today and calendar** | Quick capture, recurring checklists, a meetings timeline, week and month planning. |
| **Follow-ups** | Track delegated work and blockers separately from the tasks they came from. Original due dates and postponements are kept. |
| **Reviews** | Score finished work from 1 to 5 with problems, recognitions, and evidence files. |
| **1:1s** | A rhythm per person, an overdue list, a brief, competency scores by the lead and the person, and a PDF report. |
| **Post-mortems** | A blameless template with timeline, 5 whys, and actions that become tasks or follow-ups. Export as PDF. |
| **Reports** | Weekly summaries and personal reports that count only the days people worked. Export as PDF or JSON. |
| **Documents** | A local library with full-text search, notes, links, and decision records. |
| **Jira Data Center** | Import and link issues, create issues from tasks, follow status through your own mapping. |
| **Calendars** | Read-only import from a calendar link (iCal; Google, Outlook, and Apple can create one), Exchange, or meeting invitations in an IMAP mailbox. |
| **Device sync** | Pair your own devices with a QR code. Encrypted, without a TeamBin server. |
| **Optional AI** | A 1:1 analysis and document sorting through your own Claude Code installation. Off until you consent. |

The interface is in English and Persian, with full right-to-left support, in
light and dark themes.

## Platforms

| Platform | Status |
| --- | --- |
| macOS 11+ (Apple Silicon and Intel) | Beta installer |
| Windows 10+ (x64) | Beta installer |
| Linux (x86_64) | Beta `.deb`, `.rpm`, and `.AppImage` |
| Android 7+ | [Build from source](docs/development/android.md) |

CI runs the tests on macOS, Windows, and Linux. Reports from real machines are
[very welcome](https://github.com/Leadyar/TeamBin/issues/new/choose).

## Install

1. Download the file for your system from the
   [releases page](https://github.com/Leadyar/TeamBin/releases).
2. The installers are not signed yet, so your system warns you once.
   [How to continue](docs/getting-started/install.md#get-past-the-first-start-warning).
3. On the welcome screen choose **Create Workspace**, then **Load Sample
   Workspace**, to look around with made-up data.

### Beta limits

- Jira Cloud is not supported, only Jira Data Center.
- TeamBin can update itself. Create a backup before you update.
- A backup can be restored only in the installation that made it.
- Attached files and the documents library do not sync between devices.
- Sync between separate networks has not been fully tested.

## Privacy and security

- Data is in a SQLite database and a folder on your computer. There is no
  TeamBin server and no telemetry.
- Tokens and passwords are in an encrypted local vault. The database itself is
  not encrypted, so use disk encryption.
- Until you connect a service or pair a device, the app only asks GitHub for a
  newer version. You can turn that off.
  [What it sends, and when](docs/getting-started/data-and-backup.md#what-leaves-your-computer).

Read the [security model](docs/architecture/security.md), and report
vulnerabilities as described in [SECURITY.md](SECURITY.md).

## How it is built

React 19 and TypeScript for the interface; Rust, Tauri 2, and SQLite for
everything else: rules, storage, integrations, sync, and credentials. PDFs are
made with Typst, and device sync uses `iroh`. Start with the
[architecture overview](docs/architecture/overview.md).

To run it from source you need Node.js 22+, stable Rust, and the
[system packages for Tauri](docs/development/setup.md#prerequisites):

```sh
git clone https://github.com/Leadyar/TeamBin.git
cd TeamBin
npm install
npm run desktop
```

## Roadmap

Next are sync between separate networks, file transfer between devices, and
clearer empty, loading, and error states. See the
[roadmap](docs/product/roadmap.md) and the [changelog](CHANGELOG.md).

## Contributing

Code, translations, testing, design, and documentation all help.
[CONTRIBUTING.md](CONTRIBUTING.md) takes you from a clone to a pull request, and
the [contributor roadmap](docs/community/CONTRIBUTOR_ROADMAP.md) shows where help
is wanted. There are [twenty prepared tasks](docs/community/CONTRIBUTOR_ISSUES.md),
from half an hour to a weekend, with acceptance criteria.

- **Lead a team?** [Try the beta for a few weeks](docs/community/EARLY_ADOPTER_PROGRAM.md)
  and tell us where it fails.
- **Like the idea?** Star the repository, so that other team leads can find it.
- **Questions?** See [SUPPORT.md](SUPPORT.md).
- **How decisions are made:** [GOVERNANCE.md](GOVERNANCE.md).
- **فارسی:** [معرفی، نصب و مشارکت](docs/fa/README.md).

## License

Copyright © 2026 TeamBin contributors. TeamBin is free software under the
[GNU General Public License](LICENSE), version 3 or (at your option) any later
version. It comes without any warranty. Versions up to 0.1.0-beta.3 were
published under the MIT license and stay available under it.

Meeting transcripts use [TinyASR](https://github.com/dkaraush/tinyasr), also under
GPL-3.0-or-later. The bundled fonts, Plus Jakarta Sans and Vazirmatn, are under
the [SIL Open Font License](src/assets/fonts/OFL.txt).
