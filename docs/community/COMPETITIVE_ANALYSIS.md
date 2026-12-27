# Competitive analysis

Checked on 2026-12-25 from public pages. Products change; check the source again
before quoting this. "Not checked" means that we found no reliable source, not
that the feature is missing.

## Summary

TeamBin does not compete with issue trackers. It takes the place of the notes
app, spreadsheet, and memory that leads use next to one. The closest products
are meeting and 1:1 tools; most leads will compare it with a Notion page.

A short search found no other open-source app made for engineering managers or
1:1s, only general project management tools. That is a sign, not proof.

## Issue trackers and work management

| Product | Made for | 1:1s and reviews | Offline and hosting | Next to TeamBin |
| --- | --- | --- | --- | --- |
| **Jira** | Planning and tracking team work | Not found as a built-in feature. Marketplace apps add it [1][2], and there is a performance review template [3] | Cloud is run by Atlassian; Data Center is self-managed [4] | Works together: Data Center only |
| **Linear** | Issues, cycles, and projects for software teams; analytics (Insights) on Business and Enterprise [5] | Not checked | Not checked | No integration |
| **Asana** | Work management for whole companies | 1:1 template with agenda, notes, and action items [6] | Not checked | No integration |
| **Notion** | Documents and databases | 1:1 templates [7] | Chosen pages work offline, set per device [8] | The most likely current habit |
| **Trello** | Boards | Not checked | Mobile apps work offline [9]; web and desktop do not, according to a community answer [10] | No integration |

## Tools for managers

| Product | Made for | Compared with TeamBin |
| --- | --- | --- |
| **Fellow** | Meetings, 1:1s, and action items; Pro is listed at $7 per user per month, billed yearly [11] | Closest on 1:1s, and shared with the team. TeamBin is private to the lead. |
| **Hypercontext** | 1:1s, goals, and reviews, also inside Jira [2] | Same as above. |
| **LinearB, Jellyfish** | Engineering metrics from Git and Jira [12] | They measure delivery automatically. TeamBin has no Git data; it uses what the lead records. |
| **Plane, Taiga, Huly** | Open-source project management, mostly self-hosted, according to third-party lists [15] | They replace the tracker. TeamBin does not. |

## What TeamBin has today

- Data in a local SQLite file; no account and no server.
- Follow-ups, 1:1 briefs, competency scores, work reviews, post-mortems, and
  reports in one app.
- KPIs that can be traced to their source.
- Open source under the GPL, version 3 or later.

## Where others are ahead

- **Shared use.** The team cannot see or edit anything in TeamBin.
- **Integrations.** No Jira Cloud, Linear, GitHub, GitLab, or Slack.
- **Automatic data.** Metrics tools read Git; here the lead records the work.
- **Setup.** They open in a browser. TeamBin is an unsigned download.
- **Maturity.** TeamBin is a first beta by one maintainer.

## Risks

1. **Jira Data Center is ending.** Atlassian lists 28 March 2029 as its end of
   life, after which it becomes read-only [13]. Our only tracker integration is
   for a product whose customers are moving to Cloud. Jira Cloud support is the
   most important product decision for growth.
2. **The name is new.** The project was called TeamPulse until 2026-12-25. Telerik
   sold an agile project management product with that name, and its pages still
   fill the results [14]. Nobody knows "TeamBin" yet, so always write it together
   with "local-first" or "for engineering team leads". Have the name checked
   before spending money on the brand; this is not legal advice.

## Our hypotheses

- Leads who cannot put people notes in a cloud tool are underserved.
- "Private to the lead" is a benefit for 1:1 notes and a weakness for shared
  planning.

## Sources

1. [UpRaise on the Atlassian Marketplace](https://marketplace.atlassian.com/apps/1212849/upraise-for-employee-success-okrs-feedback-review-forms?tab=overview)
2. [Hypercontext on the Atlassian Marketplace](https://marketplace.atlassian.com/apps/1231314/hypercontext-meetings-1-1s-goals-okrs-reviews)
3. [Jira performance review template](https://www.atlassian.com/software/jira/templates/performance-review)
4. [What is Jira hosting?](https://www.atlassian.com/software/jira/guides/more/jira-hosting)
5. [Linear Insights](https://linear.app/docs/insights) and [cycles](https://linear.app/docs/use-cycles)
6. [Asana 1:1 template](https://asana.com/templates/one-on-one-meeting)
7. [Notion 1:1 template](https://www.notion.com/templates/1-1-notes)
8. [Notion: use pages offline](https://www.notion.com/help/use-pages-offline)
9. [Atlassian: sync architecture](https://www.atlassian.com/blog/atlassian-engineering/sync-architecture)
10. [Atlassian Community: Trello offline](https://community.atlassian.com/forums/Trello-questions/can-users-be-allowed-to-use-it-in-offline-mode-with-online-mode/qaq-p/3232216)
11. [Fellow pricing](https://fellow.app/pricing)
12. [Jellyfish on LinearB alternatives](https://jellyfish.co/blog/linearb-alternatives-competitors/) (a vendor's page)
13. [Atlassian Data Center end of life](https://www.atlassian.com/licensing/data-center-end-of-life)
14. [Telerik blog posts about TeamPulse](https://www.telerik.com/blogs/tag/teampulse?page=5)
15. [Open-source project management tools in 2026](https://ones.com/blog/best-open-source-project-management-tools-on-github-in-2026/) (a vendor's page)
