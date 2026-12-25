# Project positioning

How we describe TeamBin, and what we do not say. Statements about TeamBin
were checked against the source code on 2026-12-25. Statements about other
products, with sources, are in [Competitive analysis](COMPETITIVE_ANALYSIS.md).

## Positioning statement

> **An open-source operating system for engineering team leads.**

An operating system in the sense of a way of working: the daily routine of a lead in
one place. For readers who take the words literally, or when space allows, use the
second line:

> **The operational layer for engineering team management.**

It sits between the issue tracker, which knows the work, and the lead's private
notes, which hold everything else. It is not one more task manager.

**Say "for team leads", never "for your team".** The app has one user. The team does
not log in, so "your team's operating system" would promise a collaboration product
that we do not have. In technical places, such as Hacker News, start with "a
local-first desktop app"; there, "operating system" means something else.

## Vision and mission

- **Vision:** every team lead can say what they promised, what is stuck, and why
  a number is what it is, without giving their notes about people to a cloud
  service.
- **Mission:** build a free, local-first app that makes the daily work of leading
  a team easy to record and easy to explain.

## Who it is for

| Profile | Situation | Why TeamBin fits | What may stop them |
| --- | --- | --- | --- |
| **Hands-on team lead** (best fit) | 4 to 10 people, still writes code, keeps notes in several places | Daily screen, follow-ups, 1:1 briefs | Time to enter data |
| **Engineering manager** | Several teams, regular 1:1s and reports | Workspaces, personal reports, competency scores | Company rules about unsigned apps |
| **Tech lead** | Leads work without managing people | Follow-ups, post-mortems, decision records | May not need the people features |
| **QA lead** | Checks finished work and keeps proof | Review scores, evidence files, recurring checklists | No test-management features |

**Not a fit today:** teams on Jira Cloud that need the integration, teams that
want a shared tool, HR departments that run review cycles, and companies that
allow only signed software.

## Problems we solve

1. Promises from 1:1s and meetings get lost.
2. Delegated work is invisible until it is late.
3. 1:1s start with "so, how is it going?" because nobody had time to prepare.
4. Reports take hours and are hard to defend.
5. Notes about people are sensitive and end up in tools the lead does not
   control.

## Value proposition

For engineering team leads who keep the human side of delivery in scattered
notes, TeamBin is a desktop app that turns daily records into follow-ups, 1:1
briefs, and reports. Unlike issue trackers and cloud people tools, it keeps the
data on the lead's own computer and can show where every number came from.

## What makes it different

| Claim | Status | Say it like this |
| --- | --- | --- |
| Local-first, no account or server | Available | "Your data stays on your computer." For technical readers: the app is off the network until you connect a service or pair a device (after `v0.1.0-beta.1`). |
| No telemetry | Available | "No telemetry." |
| Explainable KPIs | Available | "Every KPI can be traced back to its tasks and reviews." Never "no employee score": personal reports show a score out of 100, with its inputs. |
| 1:1 briefs built from recorded work | Available | |
| Blameless post-mortems with tracked actions | Available | |
| Jira | Data Center only | Always "Jira Data Center", never only "Jira". |
| Calendars | iCal links, Exchange, and IMAP invitations | "Works with a calendar link from Google, Outlook, or Apple." Never "Google Calendar integration" or "CalDAV": the app does not offer them. |
| Sync between own devices | Available on one network; not field-tested between networks | "Pair your own devices." Do not say "sync anywhere". |
| Performance reviews | **Not a feature.** There are 1–5 reviews of finished work and competency scores in 1:1s | Say "work reviews" and "competency scores". |
| Android | Builds from source; no published app | Do not list it as a download. |
| AI analysis | Optional; sends data to Anthropic through the user's Claude Code | Always say that it is off by default and leaves the device. |

Planned, never described as available: file sync between devices, faster remote
sync, discovery without public servers. See the
[roadmap](../product/roadmap.md).

## Messages

| Audience | Lead with | Proof |
| --- | --- | --- |
| Team leads | "Nothing you delegated gets lost." | Follow-ups, "Needs you today" |
| Engineering managers | "Walk into every 1:1 prepared." | 1:1 brief, personal report |
| Privacy-minded readers | "Notes about people belong on your computer." | SQLite file, no server, security model |
| Developers | "Rust and Tauri, with the rules written down." | ADRs, architecture docs, tests on three systems |

**Tone:** plain and specific. Say what it does, then what it does not do.
**Avoid:** "revolutionary", "all-in-one", "replaces Jira", "measure developer
performance", and user numbers we do not have.

## Use cases

1. **Start the day.** See what is due, who is waiting, and which 1:1 is late, on one
   screen.
2. **Hand over work without losing it.** Every follow-up has an owner, a date, and a
   history.
3. **Prepare a 1:1 in five minutes.** The brief lists finished and open work, old
   promises, and blockers.
4. **Check finished work.** Review it, keep the proof, or send it back with a reason.
5. **Learn from an incident** without blame, and follow the actions until they are
   done.
6. **Explain a number.** Open a report and go from the KPI to the tasks behind it.

## Ready-to-use descriptions

**Elevator pitch:** Your tracker knows every ticket. It does not know what you promised
in the last 1:1, who is waiting for you, or why a number in your report is what it is.
TeamBin is a desktop app for that part of leading a team. It keeps your day, your
follow-ups, and your 1:1s together, and builds reports that you can explain. It is open
source, and everything stays on your own computer.

**GitHub description:** see [GitHub profile](GITHUB_PROFILE.md#about).
**Website, first screen:** see [Landing page](LANDING_PAGE_PLAN.md#content).

**One line:** A local-first desktop app for engineering team leads: follow-ups,
1:1s, post-mortems, and reports you can explain.

**Short:** TeamBin helps engineering team leads run their day: tasks,
delegated work, 1:1s, reviews, post-mortems, and reports whose numbers can be
traced to their source. It works next to your issue tracker and keeps your data
on your own computer. Open source, MIT.

**Full:** Issue trackers know the state of every ticket, but not what you
promised in the last 1:1 or who is waiting on you. TeamBin is a desktop app
for that part of the job. Plan the day, track what you delegated, prepare 1:1s
from recorded work, run blameless post-mortems, and build weekly and personal
reports in which every KPI can be traced to its tasks and reviews. Data is stored in SQLite on your computer, with no
account and no TeamBin server. It runs on macOS, Windows, and Linux, connects
to Jira Data Center and calendars, and is free under the MIT license. It is in
beta.

**Elevator pitch:** "You know how your tracker shows every ticket, but the
important things, like what you promised someone in a 1:1, live in your head?
TeamBin is a desktop app for that. It tracks what you delegated, prepares your
1:1s from the work you already recorded, and builds reports you can defend. It
all stays on your laptop, because notes about people should."

## Strategic hypotheses

These are our guesses, not facts. Do not use them as claims.

1. Leads will enter data every day if capture takes a few seconds.
2. Privacy is a reason to choose it, not only a nice extra.
3. The 1:1 brief is the feature that makes people stay.
4. Missing Jira Cloud support is the most common reason to say no.

The [beta feedback form](../../.github/ISSUE_TEMPLATE/beta_feedback.yml) and
[Growth metrics](GROWTH_METRICS.md) are how we find out.
