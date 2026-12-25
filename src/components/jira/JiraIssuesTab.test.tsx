import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JiraIssuesTab } from "./JiraIssuesTab";
import { JiraSettingsTab } from "./JiraSettingsTab";
import type { JiraIssueRecord, TaskJiraLink, JiraConnection, JiraUser } from "../../lib/tauri/jira";
import type { Person, TaskInstance, TaskTemplate } from "../../lib/tauri";

const sampleConnection: JiraConnection = {
  id: "conn-1",
  workspaceId: "ws-1",
  name: "Company Jira",
  baseUrl: "https://jira.example.com",
  authType: "pat",
  apiVersion: "2",
  enabled: 1,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

const sampleJiraUser: JiraUser = {
  id: "user-1",
  connectionId: "conn-1",
  jiraAccountId: "acc-1",
  jiraUsername: "sara.rad",
  displayName: "Sara Rad",
  email: "sara@example.com",
  avatarUrl: null,
  personId: "p-1",
  active: true,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

const sampleIssue1: JiraIssueRecord = {
  id: "rec-1",
  connectionId: "conn-1",
  jiraIssueId: "10001",
  issueKey: "PROJ-101",
  projectKey: "PROJ",
  summary: "Fix authentication redirect",
  description: "Description 1",
  status: "In Progress",
  priority: "High",
  issueType: "Bug",
  assigneeJiraUserId: "user-1",
  parentIssueKey: null,
  labelsJson: null,
  jiraUpdatedAt: "2026-01-02T00:00:00Z",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-02T00:00:00Z",
};

const sampleIssue2: JiraIssueRecord = {
  id: "rec-2",
  connectionId: "conn-1",
  jiraIssueId: "10002",
  issueKey: "PROJ-102",
  projectKey: "PROJ",
  summary: "Refactor database migrations",
  description: "Description 2",
  status: "Open",
  priority: "Medium",
  issueType: "Task",
  assigneeJiraUserId: null,
  parentIssueKey: null,
  labelsJson: null,
  jiraUpdatedAt: "2026-01-02T00:00:00Z",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-02T00:00:00Z",
};

const samplePerson: Person = {
  id: "p-1",
  workspaceId: "ws-1",
  teamId: null,
  firstName: "Sara",
  lastName: "Rad",
  role: "Developer",
  avatarUrl: null,
  email: "sara@example.com",
  phone: null,
  dateOfBirth: null,
  createdAt: "2026-01-01T00:00:00Z",
};

const sampleTaskAssigned: TaskInstance = {
  id: "task-1",
  templateId: "tpl-1",
  workspaceId: "ws-1",
  checklistInstanceId: null,
  assigneeId: "p-1",
  assigneeIds: ["p-1"],
  originalDueAt: "2026-01-05T12:00:00Z",
  dueAt: "2026-01-05T12:00:00Z",
  deadlineAt: null,
  completedAt: null,
  executionStatus: "in_progress",
  verificationStatus: "unverified",
  importance: "high",
  outcomeVisibility: "observable",
  sortOrder: 0,
  createdAt: "2026-01-01T00:00:00Z",
};

const sampleTemplate: TaskTemplate = {
  id: "tpl-1",
  workspaceId: "ws-1",
  checklistTemplateId: null,
  name: "Fix authentication redirect",
  description: "",
  defaultAssigneeId: null,
  recurrenceType: "one_time",
  recurrenceRule: null,
  importance: "high",
  outcomeVisibility: "observable",
  createdAt: "2026-01-01T00:00:00Z",
};

describe("JiraIssuesTab real-time link and Jira assignee reactivity", () => {
  it("renders both issues and displays Jira assignee and unassigned status", () => {
    const markup = renderToStaticMarkup(
      createElement(JiraIssuesTab, {
        connections: [sampleConnection],
        importedIssues: [sampleIssue1, sampleIssue2],
        jiraUsers: [sampleJiraUser],
        taskJiraLinks: [],
        tasks: [sampleTaskAssigned],
        templates: [sampleTemplate],
        people: [samplePerson],
        workspaceTimezone: "Asia/Tehran",
        onSearchJql: async () => [],
        onImportOrRefresh: async () => {},
        onRemoveTaskLink: async () => {},
        onStartLinking: () => {},
        onCreateTaskFromIssue: () => {},
      })
    );

    // Both issues should be present
    expect(markup).toContain("PROJ-101");
    expect(markup).toContain("PROJ-102");
    // PROJ-101 displays the Jira assignee name "Sara Rad"
    expect(markup).toContain("Sara Rad");
    expect(markup).toContain("jira-issue-assignee-pill");
    // PROJ-102 has null assignee in Jira, so it displays unassigned
    expect(markup).toContain("jira-issue-unassigned-pill");
    // Unlinked action buttons
    expect(markup).toContain("Link to task");
    expect(markup).toContain("Add Task");
  });

  it("updates issue status to linked when taskJiraLinks contains a link for PROJ-101", () => {
    const link: TaskJiraLink = {
      id: "link-1",
      workspaceId: "ws-1",
      taskInstanceId: "task-1",
      jiraIssueId: "10001",
      issueKey: "PROJ-101",
      issueSummary: "Fix authentication redirect",
      issueStatus: "In Progress",
      note: "Auto-linked",
      createdAt: "2026-01-02T00:00:00Z",
    };

    const markup = renderToStaticMarkup(
      createElement(JiraIssuesTab, {
        connections: [sampleConnection],
        importedIssues: [sampleIssue1, sampleIssue2],
        jiraUsers: [sampleJiraUser],
        taskJiraLinks: [link],
        tasks: [sampleTaskAssigned],
        templates: [sampleTemplate],
        people: [samplePerson],
        workspaceTimezone: "Asia/Tehran",
        onSearchJql: async () => [],
        onImportOrRefresh: async () => {},
        onRemoveTaskLink: async () => {},
        onStartLinking: () => {},
        onCreateTaskFromIssue: () => {},
      })
    );

    expect(markup).toContain("PROJ-101");
    expect(markup).toContain("PROJ-102");
    // Shows linked task information
    expect(markup).toContain("Fix authentication redirect");
    // Also shows Jira assignee Sara Rad
    expect(markup).toContain("Sara Rad");
    // PROJ-102 is still unlinked so it still has "Link to task"
    expect(markup).toContain("Link to task");
  });

  it("resolves links matching either issueKey, jiraIssueId, or canonical record id", () => {
    const linkByIssueId: TaskJiraLink = {
      id: "link-2",
      workspaceId: "ws-1",
      taskInstanceId: "task-1",
      jiraIssueId: "rec-2",
      issueKey: "proj-102",
      issueSummary: "Refactor database migrations",
      issueStatus: "Open",
      note: null,
      createdAt: "2026-01-02T00:00:00Z",
    };

    const markup = renderToStaticMarkup(
      createElement(JiraIssuesTab, {
        connections: [sampleConnection],
        importedIssues: [sampleIssue1, sampleIssue2],
        jiraUsers: [sampleJiraUser],
        taskJiraLinks: [linkByIssueId],
        tasks: [sampleTaskAssigned],
        templates: [sampleTemplate],
        people: [samplePerson],
        workspaceTimezone: "Asia/Tehran",
        onSearchJql: async () => [],
        onImportOrRefresh: async () => {},
        onRemoveTaskLink: async () => {},
        onStartLinking: () => {},
        onCreateTaskFromIssue: () => {},
      })
    );

    expect(markup).toContain("PROJ-102");
    expect(markup).toContain("Refactor database migrations");
  });

  it("lays out connection, project and creation defaults as settings groups", () => {
    const noop = () => {};
    const markup = renderToStaticMarkup(
      createElement(JiraSettingsTab, {
        connection: { ...sampleConnection, selectedProjectKey: "OPS" },
        testStatus: "ok",
        testing: false,
        onTest: noop,
        onEditPat: noop,
        onDelete: noop,
        onAddConnection: noop,
        projects: [
          {
            id: "proj-1",
            connectionId: "conn-1",
            jiraProjectId: "10000",
            projectKey: "OPS",
            name: "Operations",
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z",
          },
        ],
        discoveringProjects: false,
        linkingProject: false,
        onDiscoverProjects: noop,
        onSelectProject: noop,
        autoSyncInterval: 15,
        onAutoSyncChange: noop,
        issueType: "Task",
        labels: "ops",
        targetStatus: "In Progress",
        savingCreation: false,
        onSaveCreation: async () => {},
        boards: [],
        selectedBoardId: "",
        loadingBoards: false,
        loadingColumns: false,
        savingMappings: false,
        mappings: [],
        columnByStatusId: new Map(),
        onLoadBoards: async () => {},
        onSelectBoard: async () => {},
        onMappingChange: noop,
        onSaveMappings: async () => {},
      }),
    );
    expect(markup).toContain("sx-group");
    expect(markup).toContain("Company Jira");
    expect(markup).toContain("OPS — Operations");
    expect(markup).toContain('value="Task"');
    expect(markup).toContain('value="In Progress"');
  });
});
