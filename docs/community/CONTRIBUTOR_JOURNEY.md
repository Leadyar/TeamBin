# Contributor journey

How somebody goes from a first visit to being trusted with the project, and what we
have to provide at each step. The practical guide for contributors is
[CONTRIBUTING.md](../../CONTRIBUTING.md); this page is for the people who keep the
path clear.

**The test:** a new developer can find a task and open a first pull request without
writing to the owner.

## The path

| Step | The person asks | What answers it | Lost here if |
| --- | --- | --- | --- |
| 1. First visit | What is this? Is it for me? | [README](../../README.md), screenshots | It is not clear within 30 seconds |
| 2. Understand | How does it work? | [Presentation](presentation.md), [Architecture](../architecture/overview.md) | They have to read the code first |
| 3. Run it | Does it start on my computer? | [Setup](../development/setup.md), the sample workspace | The first build fails without a hint |
| 4. Find a task | What can I do? | [`good first issue`](https://github.com/Leadyar/TeamBin/labels/good%20first%20issue), [prepared tasks](CONTRIBUTOR_ISSUES.md) | The list is empty or vague |
| 5. Know when it is done | What do you expect? | Acceptance criteria in each task | The rules appear only in the review |
| 6. First pull request | Did I do it right? | [Checks](../../CONTRIBUTING.md#checks), the template | CI fails for a reason they cannot see |
| 7. Review | Does anybody care? | [Our aims](MAINTAINER_GUIDE.md#what-people-can-expect-from-us) | Nobody answers for a week |
| 8. Second contribution | What next? | A maintainer suggests one task that fits | "Thanks!" and nothing else |
| 9. Regular | Do I matter? | [Recognition](RECOGNITION.md), a say in the [roadmap](../product/roadmap.md) | Decisions happen somewhere else |
| 10. Reviewer, maintainer | Can I take responsibility? | [Governance](../../GOVERNANCE.md#becoming-a-reviewer-or-a-maintainer) | Nobody asks them |

Step 7 is the one that decides. A quick and kind first review does more than any
document here.

## Ways in

Code is one of many. All of these count the same:

| You have | You can | Start with |
| --- | --- | --- |
| 15 minutes | Tell us how the first start went | The [beta feedback form](https://github.com/Leadyar/TeamBin/issues/new?template=beta_feedback.yml) |
| An hour and a second language | Proofread a section | [Task 10](CONTRIBUTOR_ISSUES.md#10-proofread-the-persian-translation) |
| An hour and Windows or Linux | Test the installer | Tasks [16](CONTRIBUTOR_ISSUES.md#16-try-the-app-on-your-linux-distribution) and [17](CONTRIBUTOR_ISSUES.md#17-try-the-windows-installers) |
| An evening and some React | Correct a dialog | Tasks [1](CONTRIBUTOR_ISSUES.md#1-make-the-work-flow-report-usable-with-a-keyboard) and [2](CONTRIBUTOR_ISSUES.md#2-make-escape-close-the-right-jira-dialog) |
| An evening and a little Rust | A small, complete change | Tasks [4](CONTRIBUTOR_ISSUES.md#4-translate-the-tray-menu) and [5](CONTRIBUTOR_ISSUES.md#5-use-the-real-version-in-the-user-agent) |
| A weekend | Tests for a whole screen | Tasks [13](CONTRIBUTOR_ISSUES.md#13-test-the-inbox) and [14](CONTRIBUTOR_ISSUES.md#14-test-the-templates-screen) |
| A team to lead | Use the app for two weeks and tell us the truth | [Early adopters](EARLY_ADOPTER_PROGRAM.md) |
| Something to say | Write a tutorial, or show how you work | Tell us, and we will link to it |

## Is it working?

Look at this once a month, together with the [metrics](GROWTH_METRICS.md):

- Where did the last three people stop? Ask them; most will answer.
- How long did the last first-time contributor wait for a review?
- Did anybody have to ask something that a document should have answered? Correct the
  document in the same week.
