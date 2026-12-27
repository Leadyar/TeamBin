import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Person, TaskInstance, TaskLabel, TaskTemplate } from "../../lib/tauri";
import type { TaskJiraLink } from "../../lib/tauri/jira";
import { TaskReviewView } from "./TaskReviewView";

const sampleTemplate: TaskTemplate = {
  id: "tpl-1",
  workspaceId: "w1",
  checklistTemplateId: null,
  name: "Verify release candidate",
  description: null,
  defaultAssigneeId: "p1",
  recurrenceType: "one_time",
  recurrenceRule: null,
  importance: "high",
  outcomeVisibility: "non_observable",
  createdAt: "2026-06-01T08:00:00Z",
};

const samplePeople: Person[] = [
  {
    id: "p1",
    workspaceId: "w1",
    teamId: null,
    firstName: "Sara",
    lastName: "Ahmadi",
    role: "Engineer",
    avatarUrl: null,
    email: null,
    phone: null,
    dateOfBirth: null,
    createdAt: "2026-06-01T08:00:00Z",
  },
];

const sampleTasks: TaskInstance[] = [
  {
    id: "t-1",
    workspaceId: "w1",
    templateId: "tpl-1",
    checklistInstanceId: null,
    assigneeId: "p1",
    assigneeIds: JSON.stringify(["p1"]),
    labelsJson: JSON.stringify(["Release"]),
    createdAt: "2026-06-14T08:00:00Z",
    startAt: "2026-06-15T09:00:00Z",
    readyAt: null,
    completedAt: null,
    originalDueAt: "2026-06-18T12:00:00Z",
    dueAt: "2026-06-18T12:00:00Z",
    deadlineAt: null,
    executionStatus: "ready_for_deploy",
    verificationStatus: "unverified",
    importance: "high",
    outcomeVisibility: "non_observable",
    sortOrder: 0,
  },
];

const sampleLabels: TaskLabel[] = [
  {
    id: "lbl-1",
    workspaceId: "w1",
    name: "Release",
    color: "#22c55e",
    createdAt: "2026-06-01T08:00:00Z",
    assignedTaskCount: 1,
  },
];

const sampleJiraLinks: TaskJiraLink[] = [
  {
    id: "jl-1",
    workspaceId: "w1",
    taskInstanceId: "t-1",
    jiraIssueId: "10001",
    issueKey: "TP-101",
    issueSummary: "Verify RC",
    issueStatus: "Ready for QA",
    issueUrl: "https://jira.example.com/browse/TP-101",
    note: null,
    createdAt: "2026-06-15T10:00:00Z",
  },
];

describe("TaskReviewView", () => {
  it("renders the Home-style header, accessible tablist, filter toggle and compact review rows", () => {
    const html = renderToStaticMarkup(
      createElement(TaskReviewView, {
        workspaceId: "w1",
        workspaceTimezone: "UTC",
        todayKey: "2026-12-27",
        drafts: new Map(),
        onDraftsChange: vi.fn(),
        tasks: sampleTasks,
        templates: [sampleTemplate],
        people: samplePeople,
        taskLabels: sampleLabels,
        jiraLinks: sampleJiraLinks,
        onInspectTask: vi.fn(),
        onTaskUpdated: vi.fn(),
      }),
    );

    // Home-style header with the queue summary
    expect(html).toContain('<h1 id="reviews-heading">');
    expect(html).toContain("task-board-subtitle");

    // Accessible tablist with roving tabindex and aria-controls
    expect(html).toContain('role="tablist"');
    expect(html).toContain('id="review-tab-unverified"');
    expect(html).toContain('aria-controls="reviews-main-panel"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('tabindex="-1"');

    // Collapsed filter drawer toggle (search lives in the drawer)
    expect(html).not.toContain('id="reviews-filter-drawer"');
    expect(html).toContain('aria-controls="reviews-filter-drawer"');
    expect(html).toContain('aria-expanded="false"');

    // Tabpanel + stage group + review row with Jira key, verdict buttons, and note aria-expanded
    expect(html).toContain('id="reviews-main-panel"');
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain('aria-labelledby="review-tab-unverified"');
    expect(html).toContain("Verify release candidate");
    expect(html).toContain("TP-101");
    expect(html).toContain("Approve");
    expect(html).toContain('aria-controls="review-note-drawer-t-1"');
    expect(html).toContain("is-non-observable");
    expect(html).toContain("rv-group is-ready_for_deploy");
  });

  it("renders true empty state when there are no active reviewable tasks", () => {
    const html = renderToStaticMarkup(
      createElement(TaskReviewView, {
        workspaceId: "w1",
        workspaceTimezone: "UTC",
        todayKey: "2026-12-27",
        drafts: new Map(),
        onDraftsChange: vi.fn(),
        tasks: [],
        templates: [],
        people: [],
        taskLabels: [],
        jiraLinks: [],
        onInspectTask: vi.fn(),
        onTaskUpdated: vi.fn(),
      }),
    );

    expect(html).toContain("task-board-empty");
    expect(html).not.toContain("rv-list");
  });
});
