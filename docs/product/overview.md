# Product overview

## Problem

Engineering managers, team leads, and anyone running recurring operational
work need one fast place to plan the day, follow up on delegated work, judge
the quality of results, keep evidence, and produce reports they can explain.
Existing tools either live in the cloud, merge personal operational work with
issue trackers, or hide performance behind opaque scores.

## Product principles

1. **Local-first.** The app works fully offline. Data lives in a local SQLite
   database and attachment store. No account, cloud service, or telemetry is
   required.
2. **Fast daily loop.** Open the app on Today, capture or update work in one or
   two steps, and keep everything else one click away.
3. **History is preserved.** Original due dates, postponements, status changes,
   and reviews are recorded as immutable events. No silent data loss.
4. **Explainable analytics.** Every KPI and report traces back to its source
   tasks, reviews, and observations. The personal score out of 100 averages only
   measured dimensions, needs at least three, and lists its inputs.
5. **Separate ownership.** Jira issues and TeamBin tasks are different
   aggregates. They can be linked, never merged.
6. **Private by default.** Credentials never reach the UI or logs; sync is
   end-to-end encrypted between paired devices.

## Users

The primary user is one manager or team lead working across one or more local
workspaces (for example one per team or client), optionally on both a desktop
and an Android phone. People in the workspace are *tracked* collaborators, not
app users.

## Core workflows

1. Create a workspace with a timezone and color, then add teams and people.
2. Capture tasks quickly or generate them from recurring checklist and task
   templates (daily, weekly, monthly, custom, or one-time).
3. Run the day from **Today**: start, complete, verify, postpone, reorder, and
   label work; see meetings on a timeline.
4. Plan across the week and month in **Calendar**, including imported meetings.
5. Track delegated work and blockers in **Follow-ups**.
6. Review finished work in **Reviews**: 1–5 quality scores, problems,
   recognitions, notes, and evidence (files, images, video, links, text).
7. Hold regular 1:1s: set a cadence per person, see who is overdue, open a
   brief built from recorded work (blockers, improvement focus, open action
   items from earlier 1:1s), score competencies (self and lead), optionally
   ask for an AI analysis through the Claude Code CLI (with consent), export
   a PDF report, and turn decisions into follow-ups. Take notes for any
   calendar meeting the same way.
8. Open a person's profile (from Team or 1:1s) to see their personal report
   for the last 30, 90, or 365 days next to their open and finished work,
   notes and reviews, follow-ups, and 1:1 history.
9. Run blameless post-mortems from a template (impact, timeline, detection,
   root causes with 5 whys, what went well and badly, lessons, and action
   items tracked as follow-ups or tasks), attach screenshots, and preview, print, or save the minutes as an
   A4 PDF.
10. Copy scattered files into one local documents library with full-text
   search, notes, links, and decision records.
11. Record time off, part-time working days, and holidays (with Jalali date
   entry). Reports count only the days people actually work, and profiles and
   1:1s show who is away.
12. Link tasks to Jira Data Center issues, import issues, or create an issue
   from a task; Jira status changes update the linked task through a mapping.
13. Generate explainable KPIs, weekly summaries, and personal KPI reports, and
   export them as Markdown, PDF (print), or JSON.
14. Pair a phone and a desktop and keep them in sync over LAN or the internet.
15. Back up and restore the whole workspace with integrity verification.

## Functional requirements

- Workspace-scoped data for all domain entities, with UUID identifiers.
- Recurring and one-time scheduling evaluated in the workspace IANA timezone;
  timestamps stored in UTC.
- Separate execution status (`pending`, `in_progress`, `ready_for_qa`,
  `ready_for_deploy`, `blocked`, `completed`, `cancelled`) and verification
  status.
- `original_due_at` is never overwritten; each postponement is an event.
- Planned date (`due_at`) and hard deadline (`deadline_at`) are distinct.
- Observations may be linked to a task or stand alone.
- Evidence metadata is stored in SQLite; binary content is stored on the
  filesystem and verified by SHA-256.
- Follow-up actions are their own aggregate; finishing a follow-up never
  changes the source task.
- KPI snapshots and finalized report snapshots are immutable and reproducible.
- Verified backup and restore of the database and attachments.
- English and Persian UI with full RTL support; light and dark themes.
- Desktop quick widgets (tray popover, quick-capture HUD, pinned mini widget)
  on macOS, Windows, and Linux; Android support for the main app.

## Non-goals

- Bidirectional Jira field synchronization (TeamBin may create an issue and
  apply an initial transition, but never edits Jira-owned fields afterwards).
- Incoming webhooks or a mandatory hosted service.
- Opaque aggregate employee scores.
- Mandatory telemetry or online account creation.
- Multi-user collaboration with permissions (sync is between one person's own
  devices).

## Acceptance principles

Every user-visible mutation is recoverable from local history, every
calculation identifies its inputs, a disconnected app remains usable for local
work, and Jira or calendar credentials never reach React or logs.

## Where to go next

- Current navigation and screens: [UI guidelines](../design/ui-guidelines.md#navigation-and-shell)
- What is planned: [Roadmap](roadmap.md)
- How it is built: [Architecture overview](../architecture/overview.md)
