# GitHub Discussions guide

Discussions are **off** today. This page has everything needed to turn them on, and
the rules for using them. GitHub is the only home of the community: no Discord,
Slack, or Telegram group until many people ask for one and somebody has the time to
look after it.

## Issues or discussions

| It is… | It goes to |
| --- | --- |
| A bug, or a task with a clear end | Issues |
| A question, an idea, or an experience | Discussions |
| A vulnerability | [SECURITY.md](../../SECURITY.md), never in public |

## Categories

Seven are planned. **Open the first four at the start** and the others when they are
needed: an empty forum looks abandoned.

| # | Category | Format on GitHub | For | Open it |
| --- | --- | --- | --- | --- |
| 1 | **Announcements** | Announcement | Releases and decisions. Only maintainers start a topic; everyone can answer. | At the start |
| 2 | **Questions and Support** | Question and answer | "How do I…?" An answer can be marked as the solution. | At the start |
| 3 | **Ideas and Feature Requests** | Open-ended | A problem that you would like to see solved | At the start |
| 4 | **General** | Open-ended | Everything else, also in other languages | At the start |
| 5 | **Show and Tell** | Open-ended | How you use the app; tutorials and videos | When three people have shown something |
| 6 | **Development** | Open-ended | Architecture, Rust, and Tauri, before something becomes a task | When such topics fill *General* |
| 7 | **Community** | Open-ended | Meeting others, translations, how we work together | When there are regular contributors |

## Turn them on

A maintainer does this once. It takes about ten minutes.

1. *Settings › General › Features › Discussions*.
2. On the *Discussions* tab, use the pencil next to *Categories*. Create the first
   four with the formats above and delete the other default ones.
3. Post and pin the welcome topic below in *Announcements*.
4. Start two honest topics of your own, for example "What do you use for 1:1 notes
   today?" in *General*. Do not write questions under other names.
5. Change these places, which send questions to issues today:
   - `SUPPORT.md`, "Ask a question"
   - `CONTRIBUTING.md`, "Getting help"
   - `.github/ISSUE_TEMPLATE/config.yml`: add a contact link to
     `https://github.com/Leadyar/TeamBin/discussions`

**Welcome topic**

> **Welcome**
>
> This is the place for questions, ideas, and experience with the app.
>
> - **Something is broken?** Please open an issue instead.
> - **You have a question?** Use *Questions and Support*. No question is too small.
> - **You are missing something?** Tell us in *Ideas* what you were trying to do.
> - **English is not your first language?** It is not ours either. Simple English is
>   perfect, and Persian is welcome too.
>
> Everything here is public. Leave out names of colleagues, company details, and
> screenshots with real data.
>
> One person looks after this project, so an answer can take a few days.

## Answer questions

- Answer within three days, even if it is only "I do not know yet".
- Link to the documentation. **If the answer is not there, add it**, then link to it.
- Mark the answer. Thank people who answer others; they are your next reviewers.
- If a question turns out to be a bug, open an issue yourself and link both ways.

## Handle ideas

1. Ask about the last time it happened: what did you do, and what did it cost you?
2. Let the topic stay open. Votes show interest; they do not decide.
3. When the problem is clear and fits the [direction](CONTRIBUTOR_ROADMAP.md), a
   maintainer turns it into an issue.
4. If it does not fit, say so, say why, and close the topic.

## Turn a discussion into an issue

Use *Create issue from discussion*, and then **write the issue again**. Nobody should
have to read forty comments. It needs the problem, the expected outcome, the
acceptance criteria, and a link back.

**Not in English?** Write the issue in English and answer in the original language with
the link. That way everybody can work on it.

## Moderate

The [Code of Conduct](../../CODE_OF_CONDUCT.md) applies, with the steps in the
[Maintainer guide](MAINTAINER_GUIDE.md#moderation). Besides that:

- **Private data about colleagues** is removed at once, also when it was posted by
  mistake. This app is about people, so it will happen. Edit the post, and tell the
  author that GitHub keeps older versions of a post until they are deleted there too.
- Advertising is removed. Mentioning another tool in an honest answer is fine.
- Move topics to the right category without scolding.
