# Governance

How decisions are made in this project, and how you can take part in them. It is
short on purpose and will grow with the community.

## Roles

| Role | Who | Can do |
| --- | --- | --- |
| **Contributor** | Everyone who helps: code, tests, translations, documents, bug reports, answers | Propose, discuss, and review anything |
| **Reviewer** | Contributors whose reviews others can rely on | Labels and triage; their approval counts in a review |
| **Maintainer** | People who take responsibility for the project | Merge, release, moderate, and decide |
| **Lead maintainer** | The project owner, [@mphamid](https://github.com/mphamid) | Has the last word when maintainers do not agree |

Today there is one maintainer. Changing that is a goal, not a formality.

## How decisions are made

| Kind | Example | How |
| --- | --- | --- |
| **Small** | A fix, a text, a test | In the pull request. One maintainer approves. |
| **Technical, hard to undo** | Storage, sync, a new dependency, a new integration | An issue first, then a [decision record](docs/decisions/README.md) that says why |
| **Product** | A new area, removing a feature, the order of the [roadmap](docs/product/roadmap.md) | An issue that stays open for at least a week, so that others can answer |
| **Urgent** | Security, data loss | A maintainer acts at once and explains it afterwards |

We look for agreement, not for votes. If there is none, the lead maintainer
decides and writes down the reason. A decision can be opened again when there is new
information.

**Decisions happen in public and in English.** A good idea from a private chat or a
discussion in another language is summarized in an issue before anybody acts on it.
Only security reports and conduct cases stay private.

## What does not change without an open discussion

- The project stays under the [GPL, version 3 or later](LICENSE). There is no contributor
  license agreement; your work stays yours, under the same license.
- Features are not removed or limited to sell them back.
- Data stays on the user's computer. No telemetry and no required account.
- No rankings of people, and no score that hides what it was built from.

## Becoming a reviewer or a maintainer

You do not apply. A maintainer asks you, or you say that you would like to help.
We look at how you work, not at how much:

- **Reviewer:** several good contributions over some months, and helpful, kind
  reviews.
- **Maintainer:** good judgment as a reviewer, care for users' data and privacy, and
  time to answer others.

Contributions that are not code count the same. A maintainer proposes the person
in an issue, with that person's consent, and the other maintainers agree.

**Stepping back is normal.** Say so, or do not answer for six months, and we move
you to the list of former maintainers, with thanks. You can come back. A maintainer
who breaks the [Code of Conduct](CODE_OF_CONDUCT.md) loses the role.

## If the lead maintainer disappears

As soon as there is a second maintainer, that person gets the rights needed to
publish a release and to run the repository. Until then, the GPL is the
safety net: anybody may continue the project under another name.

## Changing this document

Open a pull request and leave it open for at least a week. With three or more
maintainers, we will replace "the lead maintainer decides" with a vote.

How maintainers work day to day: [Maintainer guide](docs/community/MAINTAINER_GUIDE.md).
