# Early adopter program

Goal: **10 to 20 people who lead a team and use the app in their real work** for some
weeks. We learn from what they do, not from what they wish for.

## Who

| Role | Best if |
| --- | --- |
| Engineering team lead | 4 to 10 people, regular 1:1s, notes in several places |
| Engineering manager | More than one team, writes reports |
| Tech lead | Delegates work and follows it up |
| QA lead | Checks finished work and keeps evidence |

**Not now:** people who need Jira Cloud, want to share the app with their team, or
may not install unsigned software. Tell them honestly and note the reason; that is
useful, too.

Mix the group: at least three people on Windows, three on Linux, and three who do not
know the owner. Friends are kind, and kindness hides problems.

## Find them

1. **People you know.** Write to each one personally. Expect that one in three says
   yes.
2. **People they know.** Ask everyone for one more name.
3. **Those who complain.** People who write in public about forgotten follow-ups or
   bad 1:1s already have the problem.
4. **After a public post,** answer everyone who tried the app, and ask whether they
   would join.

**Invitation.** Write it in your own words:

> Hi [name], you lead a team, so you may know this: what I promise in a 1:1 gets
> lost between Jira and my notes. I am building a free, open-source desktop app for
> that. Everything stays on your computer.
>
> It is an early beta, and I am looking for a few leads who use it for two weeks and
> tell me honestly where it fails. That is about 20 minutes for the start, and then
> five minutes a week. Would you try it?
>
> Good to know: the installer is not signed yet, so your system will warn you, and it
> works with Jira Data Center, not with Jira Cloud.

## Before they start

Tell everyone, in writing:

- It is a beta. Make a [backup](../getting-started/data-and-backup.md#create-a-backup)
  every week.
- The database is not encrypted by itself, so turn on disk encryption.
- **Check your company's rules** before you keep notes about people in a new tool.
- The app sends us nothing. We know only what you tell us.
- You can stop at any time, without a reason.

## The first four weeks

| When | What | What we want to know |
| --- | --- | --- |
| Day 0 | They install it while you watch, by video. **Do not help** unless they are stuck for five minutes. | Does it install? How long until the first useful action? |
| Day 1 | They add the real people and tasks of this week | What is missing in the first hour? |
| Day 3 | One short message: "Did you open it today? Why, or why not?" | Does it fit into the day? |
| Week 1 | One real 1:1 with the brief | Is the main promise true? |
| Week 2 | A 15-minute talk | What did it replace? |
| Week 4 | A short talk, or the form | Would they miss it? |

**First useful action** means: a real task or a real follow-up is saved, not the
sample workspace. Aim for ten minutes after the first start.

## What we ask

Ask about what happened, never "would you use it if…".

> **Feedback**
>
> 1. System and version of the app:
> 2. On how many days did you open it this week?
> 3. What did you use it for the last time? Please be specific.
> 4. What did you do in a different tool, although the app could do it? Why?
> 5. Did anything get lost, or was anything wrong?
> 6. What annoyed you most?
> 7. If the app were gone tomorrow, what would you do instead?
> 8. May we quote you? With your name, without it, or not at all?
>
> Please leave out the names of your colleagues.

Testers who prefer the public can use the
[beta feedback form](https://github.com/Leadyar/TeamBin/issues/new?template=beta_feedback.yml).

## When something breaks

| Problem | Reaction |
| --- | --- |
| Lost or wrong data | The same day. Stop inviting people until it is fixed. |
| Cannot install or start | Within two days |
| A daily annoyance | In the next beta |
| A wish | Note the problem behind it. Three people with the same problem make an issue. |

The maintainer opens the public issue for a private report, without a name. **Never
ask for the database or a backup:** it contains notes about other people. Use a small
example with made-up data instead.

## Measure

A private table is enough. It has no place in the repository.

| Measure | How we know | Good enough |
| --- | --- | --- |
| Installed it | They tell us | 8 of 10 without help |
| Time to the first useful action | We watch the first start | Under 10 minutes |
| Active in a week | "On how many days did you open it?" At least three | Half of the group in week 4 |
| Still there after four weeks | The last talk | 4 of 10 |
| Useful | Question 7 has a sad answer | 4 of 10 |
| Reliable | Reports of lost data | None |

**No telemetry**, also not "only for testers". Do not collect who is on their team or
how that team performs. Notes with a tester's name need their consent, and are deleted
when they ask or after a year.

## Keep in touch

- One message a week for the first month, then one per release.
- Tell them what changed because of them: "You said the brief starts too early. It is
  fixed in beta 3."
- Do not build a list for marketing.

## From user to contributor

After the second talk, ask for one small thing that fits:

| They | Ask them to |
| --- | --- |
| Found an unclear step | Correct it in the guide, with your help |
| Speak another language | [Proofread or translate](CONTRIBUTOR_ISSUES.md#11-add-a-new-language) |
| Write code | Take a [first task](CONTRIBUTOR_ISSUES.md), maybe the problem they reported |
| Lead well | Write down how they run 1:1s with it, for *Show and Tell* |
| None of that | Tell one other lead |

## Decide after four weeks

- **Four or more would miss it:** go public.
- **They like it but do not open it:** the daily value is missing. Talk to three of
  them before you write more code.
- **They could not install it:** signing and installation come before every feature.
