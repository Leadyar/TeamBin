# GitHub profile

Values for the repository settings, checked on 2026-12-25. Nothing here was
applied; a maintainer has to do it.

## Before announcing anything

1. **Turn on private vulnerability reporting.** `SECURITY.md` and the issue
   chooser send people there, and it is off, so those links do not work.
   *Settings › Advanced Security › Private vulnerability reporting › Enable.*
2. **Fill in About** (it is empty): the gear next to *About* on the repository
   page.
3. **Create the labels** below. GitHub leaves a form's label out when it does not
   exist.

## About

**Description**

> An open-source operating system for engineering team leads: follow-ups, 1:1s, post-mortems, and KPIs you can explain. Local-first desktop app, Rust + Tauri.

**Website:** leave it empty until the [landing page](LANDING_PAGE_PLAN.md) is published.

**Topics**

`engineering-management` `team-management` `team-lead` `one-on-one` `postmortem`
`kpi` `productivity` `local-first` `offline-first` `privacy` `open-source`
`desktop-app` `tauri` `rust` `react` `typescript` `sqlite` `jira`

Not `developer-tools`: the app is for people who lead developers, and that topic
brings readers who look for something else.

Turn off *Packages* and *Deployments* on the page; keep *Releases*.

## Features

| Setting | Now | Suggestion |
| --- | --- | --- |
| Issues | On | Keep |
| Discussions | Off | Turn on shortly before the launch, with four categories: [Discussions guide](DISCUSSIONS_GUIDE.md#turn-them-on) |
| Wiki | On | Turn off. Documentation is in `docs/`. |
| Projects | On | Turn off unless you use it |
| Social preview | Not checked | Upload `docs/assets/social-preview.png` |
| Sponsors | No `FUNDING.yml` | Add only when you have an account to receive money |

## Labels

Already there: `bug`, `documentation`, `enhancement`, `good first issue`,
`help wanted`, `accessibility`, `question`, `duplicate`, `invalid`, `wontfix`.
`enhancement` does the job of "feature request", so do not add a second label.

With the [GitHub CLI](https://cli.github.com) signed in:

```sh
R=Leadyar/TeamBin
gh label create feedback    -R $R -c 14b8a6 -d "How the beta went for someone"
gh label create translation -R $R -c 0d9488 -d "Languages and wording"
gh label create ux          -R $R -c a78bfa -d "Design and ease of use"
gh label create rust        -R $R -c dea584 -d "Code in src-tauri/"
gh label create frontend    -R $R -c 3178c6 -d "Code in src/"
gh label create testing     -R $R -c fbca04 -d "Tests and checks on real systems"

gh repo edit $R \
  --description "Local-first desktop app for engineering team leads: follow-ups, 1:1s, post-mortems, and reports you can explain. Rust + Tauri." \
  --enable-wiki=false \
  --add-topic engineering-management,team-lead,one-on-one,postmortem,local-first,privacy,offline-first,productivity,kpi,jira,tauri,rust,react,typescript,sqlite,desktop-app
```

## Other manual steps

- Add a private contact address to `CODE_OF_CONDUCT.md`. It tells people to
  contact the owner but does not say how.
- Protect `master`: require the CI checks for pull requests.
- Open 5 to 8 issues from [Contributor issues](CONTRIBUTOR_ISSUES.md).
- Pin one "Beta feedback wanted" issue.
