# Community strategy

Who we want to reach, where, and in which language. The schedule is up to the
maintainer; nothing here is posted automatically.

## One community

There is one repository, one roadmap, and one place where decisions happen: GitHub,
in English. Persian speakers have an easier way in, not a separate project.

**The people we need first are users, then contributors.** Somebody who leads a team
with the app every week will report the problems that matter. Developers who come
only for the technology rarely stay.

| Group | Why they would come | Why they would stay | First step |
| --- | --- | --- | --- |
| Team leads and engineering managers | Promises and 1:1s get lost | It saves them time every week | [Early adopters](EARLY_ADOPTER_PROGRAM.md) |
| Rust and Tauri developers | A real app to learn from | Clear tasks and fast reviews | [Prepared tasks](CONTRIBUTOR_ISSUES.md) |
| Privacy and local-first people | No account, no telemetry | The promise is kept, and can be checked | [Security model](../architecture/security.md) |
| Translators and testers | Their language or their system is missing | They are named and asked again | Tasks [11](CONTRIBUTOR_ISSUES.md#11-add-a-new-language) and [16](CONTRIBUTOR_ISSUES.md#16-try-the-app-on-your-linux-distribution) |

## Language policy

| Where | Language |
| --- | --- |
| Code, comments, commits, documentation, issues, pull requests, decisions | English |
| The app | English and Persian; [more are welcome](../development/i18n.md#adding-a-language) |
| Discussions | English is best, Persian is welcome |
| [`docs/fa/`](../fa/README.md) | One Persian entry page: what it is, how to install it, how to take part |

**The bridge rule:** when a Persian conversation leads to something to do, a
maintainer or the author writes the issue in English and links back. A decision that
exists only in Persian is not a decision yet, and the same is true for private chats.

**We do not translate all documents.** A translation that is out of date is worse
than none. A second Persian page needs two things: people keep asking for it, and
somebody promises to look after it.

Simple English is a feature. Nobody is corrected for their language.

## The international community

| Place | What fits | Remember |
| --- | --- | --- |
| **GitHub** | Everything; this is home | Answer fast |
| **Hacker News** | One "Show HN", when people can install the app without trouble | The [guidelines](https://news.ycombinator.com/newsguidelines.html) do not allow generated or AI-edited comments. Write everything yourself. |
| **This Week in Rust** | Its call for participation lists open tasks of projects | Submit it with a [pull request](https://github.com/rust-lang/this-week-in-rust). It needs real, open issues. |
| **Tauri** | [awesome-tauri](https://github.com/tauri-apps/awesome-tauri) and the Tauri Discord | Read their contribution rules first |
| **r/rust, r/opensource** | A technical story; a call for contributors | The rules differ and change. Read them on the day, and ask the moderators. |
| **r/EngineeringManagers, r/ExperiencedDevs** | Questions about the problem, without a link | Not a place for announcements |
| **LinkedIn** | The daily life of a lead | The owner's own experience, not slogans |

One place at a time. Whoever posts must be free to answer for some hours.

## The Persian-speaking community

The app already works in Persian and from right to left, and it has the Persian
calendar. These readers get a tool that was built with their language in mind.

| Place | What fits | Checked on 2026-12-25 |
| --- | --- | --- |
| [Virgool](https://virgool.io) | A longer article about leading a team | Persian blogging platform with many developers |
| Persian Rust groups: [persian-rust](https://github.com/persian-rust) and a [Discord server](https://discord.com/invite/iranrust) | The technical story, and tasks for beginners | They exist; we do not know how active they are |
| LinkedIn in Persian | Short posts, a demonstration video | |
| Telegram channels for developers | A link to the article | Ask the owner of the channel |
| Local meetups and companies | A talk, or ten minutes at a team leads' meeting | Not researched |

- **Show it, in Persian.** A two-minute video with the Persian interface says more
  than an article.
- **Lead people to GitHub.** Do not open a Telegram group for the project; it would
  become the second community that we do not want.
- **Ask for what only they can do:** natural wording in the app, and how 1:1s and
  reviews really work in their companies.
- Installing or reaching GitHub can be difficult from some networks. Ask early
  adopters about it, and write the answer into the install guide.

## What we do not do

- Buy stars, followers, or articles, or ask friends to vote.
- Post the same text in many places.
- Write to strangers in bulk.
- Speak badly about other tools.
- Promise features to win somebody.

## Is it working?

Every month, with the [metrics](GROWTH_METRICS.md): where did the people who stayed
come from? Do more of that, and stop the rest.
