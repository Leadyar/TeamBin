# 0011. 1:1 AI analysis flags suspect dates and never changes scores

- Status: Accepted
- Date: 2026-12-22

## Context

Before a 1:1 the lead reviews what the team member did: assigned tasks,
reviews, comments, status changes and postponements. The scorecard is built
from stored task dates. Those dates are sometimes wrong, for example a task
closed without a start date, or several tasks closed together at the end of
the week. Wrong dates can lower a member's score without reason.

The lead wants Claude to help with this review. Claude should run over a
chosen date range, and the result should be kept with the 1:1. Document
categorization already runs Claude through the user's Claude Code CLI
([ADR 0009](0009-document-agent-through-claude-code-cli.md)).

## Decision

- **One shared Claude connection.** The runner moves to `application/ai.rs`.
  Its settings (program path, model, effort, spending cap) are set once, in
  Settings › AI assistant. The isolated, headless call from ADR 0009 is
  unchanged.
- **A separate consent for people data.** The column
  `document_agent_settings.people_consented_at` records this consent. The
  document consent does not cover team members' activity. A save that leaves
  the people consent out keeps the stored value.
- **Local checks first.** `one_on_one_ai/checks.rs` checks the stored dates
  against each other and against the status history. It looks for these
  problems:
  - completion before start or before ready;
  - start before creation;
  - dates in the future;
  - near-instant spans and very long spans;
  - a completed task with no completion date;
  - stored dates that disagree with the recorded status change;
  - bulk closes.
  Claude receives the findings as facts to explain, not to rediscover.
- **Describe and flag only.** The analysis never edits tasks, dates or
  scores. Each suspect date links to its task, and the lead fixes it there.
  The score then updates through the normal path.
- **Pseudonyms and minimal data.** People are sent as P1 (the member), P2 and
  so on. Email, phone and birthday are never sent. Free text, such as notes and
  postponement reasons, is sent as written and clipped. At most 80 tasks are
  sent, and the result says how many were left out.
- **Answers tied to real tasks.** The JSON schema limits `taskRef` to the refs
  that were sent, and unknown refs are dropped.
- **Stored and synced with the 1:1.** Results go in `one_on_one_analyses`
  (migration 0023), linked to the meeting note. They are deleted with the note
  and synced like meeting notes. Each run keeps its range, model and cost.

## Alternatives considered

- **Correct dates or scores automatically.** Rejected. A wrong guess would
  silently change someone's evaluation. Flagging keeps the lead in control.
- **Separate Claude settings per feature.** Rejected. It means two places to
  set the same program and model. Consent is the part that must differ, and it
  does.
- **Local-only results.** Rejected. The lead wants the analysis to stay with the
  1:1 record, on every device.

## Consequences

- Settings has an AI assistant tab. Documents › Settings links to it.
- New AI features reuse `application/ai.rs`, and each one adds its own consent.
- People data leaves the device only after an explicit opt-in. The text that
  is sent can still contain names written inside notes. The consent hint says
  so.
