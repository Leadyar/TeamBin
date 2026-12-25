import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TaskStatusPipeline } from "./TaskStatusPipeline";
import type { TaskInstance } from "../../lib/tauri";

const taskWithTimes: TaskInstance = {
  id: "t-1",
  workspaceId: "ws-1",
  templateId: "tpl-1",
  checklistInstanceId: null,
  assigneeId: null,
  assigneeIds: "[]",
  labelsJson: "[]",
  createdAt: "2026-11-14T05:30:00Z", // 09:00 Tehran
  startAt: "2026-11-14T07:30:00Z",   // 11:00 Tehran (+2h)
  readyAt: "2026-11-14T11:30:00Z",   // 15:00 Tehran (+4h)
  completedAt: "2026-11-14T12:30:00Z", // 16:00 Tehran (+1h)
  originalDueAt: "2026-11-14T18:00:00Z",
  dueAt: "2026-11-14T18:00:00Z",
  deadlineAt: null,
  executionStatus: "completed",
  verificationStatus: "unverified",
  importance: "medium",
  outcomeVisibility: "observable",
  sortOrder: 0,
};

describe("TaskStatusPipeline", () => {
  it("renders only the current status chip without multi-step pipeline or duration badges", () => {
    const markup = renderToStaticMarkup(
      createElement(TaskStatusPipeline, {
        task: taskWithTimes,
        workspaceTimezone: "Asia/Tehran",
      }),
    );

    expect(markup).toContain("task-status-compact-chip");
    expect(markup).not.toContain("pipeline-connector-wrap");
    expect(markup).not.toContain("pipeline-step-duration");
  });

  it("renders unified Jira strip next to current status without bridge arrow", () => {
    const markup = renderToStaticMarkup(
      createElement(TaskStatusPipeline, {
        task: taskWithTimes,
        linkedJira: {
          id: "link-1",
          workspaceId: "ws-1",
          taskInstanceId: "t-1",
          jiraIssueId: "jira-1",
          issueKey: "APP-32",
          issueSummary: "Test issue",
          issueStatus: "Testing",
          issueUrl: "https://jira.example.com/browse/APP-32",
          note: null,
          createdAt: "2026-11-14T05:30:00Z",
        },
      }),
    );

    expect(markup).toContain("task-status-compact-chip");
    expect(markup).toContain("jira-board-strip");
    expect(markup).toContain("APP-32");
    expect(markup).toContain("Testing");
    expect(markup).not.toContain("pipeline-bridge-arrow");
  });

  it("renders connected Jira ticket in compact mode (tray bar modal)", () => {
    const markup = renderToStaticMarkup(
      createElement(TaskStatusPipeline, {
        task: taskWithTimes,
        compact: true,
        linkedJira: {
          id: "link-1",
          workspaceId: "ws-1",
          taskInstanceId: "t-1",
          jiraIssueId: "jira-1",
          issueKey: "APP-32",
          issueSummary: "Test issue",
          issueStatus: "Testing",
          issueUrl: "https://jira.example.com/browse/APP-32",
          note: null,
          createdAt: "2026-11-14T05:30:00Z",
        },
      }),
    );

    expect(markup).toContain("jira-board-strip is-compact");
    expect(markup).toContain("APP-32");
    expect(markup).toContain("Testing");
  });
});
