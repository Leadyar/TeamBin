# Connect Jira

TeamBin works with **Jira Data Center** (REST API v2) and a personal access
token. **Jira Cloud (`*.atlassian.net`) is not supported.**

Jira stays the owner of its issues. TeamBin imports them, links them to your
tasks, and can create an issue from a task. It never edits an existing Jira
issue's fields.

## Set up

1. In Jira, create a personal access token from your profile.
2. In TeamBin open **More › Jira Sync** and choose **Add First Jira
   Connection**.
3. Enter the **Jira Server URL** and the token, then **Test Connection**.
4. Choose **Discover Projects** and link the workspace to a project.
5. Under **Assignee mapping**, match Jira users to your people. Nothing is
   matched automatically.
6. Under **Jira board status mapping**, choose a board and decide which
   TeamBin status each Jira status means. A status you do not map leaves the
   task as pending.

## Daily use

- **Sync** brings in changes since the last sync.
- **Import with JQL** brings in issues from outside the linked project.
- A linked task follows its Jira issue's status through your mapping.

The token is stored in an encrypted vault in the
[data folder](data-and-backup.md#where-your-data-is).

## Problems

| You see | Try |
| --- | --- |
| Authentication fails | Create a new token and check that it has not expired. |
| A certificate warning | Your server uses an internal certificate. Compare its fingerprint with your IT team, then trust it under **Settings & Widgets › Certificates**. |
| Tasks stay pending | Map the missing Jira status, then sync again. |

How it works inside: [Jira integration](../integrations/jira.md).
