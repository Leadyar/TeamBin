# Maintainer guide

Daily work on the project, written for one person with a few hours a week and for
the next one who joins. Who decides what is in [Governance](../../GOVERNANCE.md).

## What people can expect from us

| What | Aim |
| --- | --- |
| First answer to an issue or a question | 3 days |
| First review of a pull request | 1 week |
| First answer to a security report | 72 hours, as [SECURITY.md](../../SECURITY.md) promises |

These are aims, not promises. **When you are away, say so** in a pinned issue. A
short "I saw this, I will look on Saturday" is better than silence.

## A weekly hour

1. Security reports.
2. New contributors: their pull requests and questions before everything else.
3. New issues: label them, ask for what is missing, close duplicates.
4. Pull requests that have waited for a week.
5. Are there still at least three open `good first issue`s? If not, open more from
   the [prepared tasks](CONTRIBUTOR_ISSUES.md).

## Issues

- **Thank, then sort.** Give each one a type (`bug`, `enhancement`, `documentation`,
  `question`) and an area (`rust`, `frontend`, `ux`, …).
- **A bug needs steps.** If they are missing, ask once. Without an answer after
  three weeks, close it with a kind note; it can be opened again.
- **A wish needs a problem.** Ask what the person was doing when they missed it, and
  how often it happens.
- **Say no early.** A clear "this does not fit, because…" respects people more than
  an open issue that nobody will touch. Link to the
  [limits](CONTRIBUTOR_ROADMAP.md#what-we-will-not-accept).
- **`good first issue`** means: the problem, the place in the code, and the
  acceptance criteria are written down, and nobody needs your help to start.
- If somebody claims an issue and is quiet for two weeks, ask. After another week it
  is free again.

## Pull requests

1. **Start with what is good**, and thank a first-time contributor.
2. Check in this order: does it solve the problem, is it safe for data and privacy,
   does it follow the [boundaries](../../AGENTS.md), are there tests, does it read
   well.
3. Say what must change and what is only your taste ("optional:").
4. For small things, push a commit or merge and correct it yourself instead of
   asking for another round.
5. Changes to credentials, sync, backups, or migrations need extra care. Read every
   line, and try them in the running app.
6. GitHub asks for approval before CI runs for a first-time contributor. Read the
   changed workflows first, then approve it soon; a waiting check looks like a
   broken one.
7. Squash and merge with a [Conventional Commits](https://www.conventionalcommits.org/)
   title. The author's name stays on the commit.

If you cannot merge something, say why, and what would make it possible.

## Releases

The steps are in [Releasing](../development/releasing.md). Around them:

- Release when something useful is ready, about once a month during the beta. Small
  releases are easier to trust.
- Install the draft on at least one computer before you publish it.
- Write the notes for users first: what is better, what to watch out for.
- Name the contributors, if they agree: [Recognition](RECOGNITION.md).
- After data loss or a security problem, mark the release at once and tell people
  to make a backup.

## Security reports

1. Answer within 72 hours. Say thank you, and that you are looking at it.
2. Keep it private: use the draft advisory on GitHub, not an issue or a branch with
   a telling name.
3. Reproduce it, fix it, and add a test. Release the fix.
4. Publish the advisory after the release, with credit if the finder wants it.

If somebody reports a problem in public, thank them, hide the details, and move the
conversation to a private report.

## Moderation

The [Code of Conduct](../../CODE_OF_CONDUCT.md) applies to everyone, maintainers
first.

| Step | When |
| --- | --- |
| A friendly reminder | Rude tone, going off topic |
| Hide the comment and warn privately | It happens again, or it hurts somebody |
| Lock the conversation | Nobody listens any more |
| Block for a time, or for good | Harassment, threats, discrimination. No warning is needed. |

Write down what happened and why you acted, in a private place. If a report is about
you, ask another maintainer to handle it. While there is only one, say so openly and
point to [GitHub's own abuse report](https://docs.github.com/en/communities/maintaining-your-safety-on-github/reporting-abuse-or-spam).

## When people disagree

1. Ask each side to describe the problem, not the solution.
2. Look for a small step that can be undone.
3. If that does not work, a maintainer decides, writes down the reason, and thanks
   both sides.

Do not decide alone about your own pull request when somebody objects.

## Finding the next maintainer

This is the most important long-term task. Look for people who help others, not only
for those who write a lot of code. Then:

1. Ask them to review something small, and thank them for it.
2. Give them the triage role.
3. Hand over a whole area, for example translations or Linux.
4. Ask whether they want to become a maintainer, and accept a no.

## Take care of yourself

You owe nobody your weekend. If the work grows faster than the help, do less: fewer
features, a pinned note, slower releases. A tired maintainer is the biggest risk this
project has.
