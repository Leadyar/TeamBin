# Growth metrics

We measure the project, not the people who use it. TeamBin has no telemetry,
and this page does not change that.

## Where we start

Read from GitHub's public API on 2026-12-25, one day after the first beta, in the
former repository, `TeamPulse`:

| Metric | Value |
| --- | --- |
| Stars and forks | 0 and 0 |
| Issues and pull requests | 0 |
| Contributors | 1 |
| Downloads per installer, `v0.1.0-beta.1` | 2 or 3 |

These downloads may be the maintainer's own tests.

## What we track

| Metric | Source | What it tells us |
| --- | --- | --- |
| Early testers | People who agreed to try it | Reach |
| **Weekly active testers** | They tell us, by message or the feedback form | Whether it is useful. This is the number that matters. |
| Installation reports, good and bad | [Beta feedback form](../../.github/ISSUE_TEMPLATE/beta_feedback.yml) | Quality of the first hour |
| Meaningful feedback | Issues that name a problem in real use | Learning |
| Outside contributors and pull requests | GitHub | Health of the community |
| Time to first answer | GitHub issues | Our own reliability |
| Issues opened and closed | GitHub | Workload |
| Downloads | GitHub Releases | Rough interest only: bots and repeated downloads count too |
| Stars and forks | GitHub | Attention, not use |

GitHub keeps traffic numbers (*Insights › Traffic*) for 14 days. Write them down
weekly.

## Goals for the first 30 days

Targets, not predictions. They are on the way to the 90-day goals below.

| Goal | Target |
| --- | --- |
| Early testers | 10–20 |
| Weekly active testers | 5–10 |
| Meaningful feedback reports | 10 |
| New contributors | 2–3 |
| Outside pull requests | 2 |
| Our first answer to an issue | Within 3 days |

## Goals for the first 90 days

| Goal | Target | We know it from |
| --- | --- | --- |
| Real testers | 30 | They told us that they use it |
| Weekly active testers | 15 | They opened it on three days of the week, and told us |
| Useful feedback reports | 20 | Issues and talks that name a real problem |
| Outside contributors | 5 | Merged work, code or not |
| Contributors who came back | 2 | A second merged contribution |
| Merged outside pull requests | 5 | GitHub |
| People in discussions | 10 | Different people, without maintainers |

If only one of these is reached, it should be the 15 weekly testers. The others
follow from it.

## Can we keep this up?

Once a month, ten minutes:

| Metric | Source | A warning sign |
| --- | --- | --- |
| Maintainer hours per week | Your own estimate | More than you want to give, three weeks in a row |
| Time to first review | Pull requests | More than a week |
| Time between releases | GitHub Releases | More than two months during the beta |
| Contributors active in the last 90 days | GitHub | Only maintainers |
| Answers that do not come from a maintainer | Discussions and issues | None after 90 days |
| Offers to sponsor, without being asked | Messages | None is normal; it says: [not yet](SUSTAINABILITY_AND_BUSINESS.md#what-has-to-be-true-first) |

## How to read the result

| If | It probably means | Then |
| --- | --- | --- |
| Many downloads, no feedback | People stop during the first hour | Watch someone install it |
| Testers try it once | The daily value is not clear | Interview three of them |
| Stars, but no testers | The idea is liked, not needed | Change the message or the audience |
| "No Jira Cloud" three times or more | The integration is blocking adoption | Decide on Jira Cloud |

## Weekly log

Spend ten minutes on the same day each week. Keep it private if it has names.

| Week | Testers | Active this week | Feedback | Outside PRs | Downloads | What we learned |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | | | | | | |

## What we will not do

- Add telemetry, a "phone home" version check, or tracking links to the app or
  its documentation.
- Call someone an active user who did not tell us.
- Publish a quote without written permission.
