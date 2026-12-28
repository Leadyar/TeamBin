import { describe, expect, it } from "vitest";
import {
  classifyJiraStatus,
  countTaskBoardFilters,
  getTaskBoardStage,
  isTaskInBoardFilter,
} from "./taskBoard";
import type { TaskInstance } from "./tauri";

const baseTask: TaskInstance = {
  id: "task-1",
  workspaceId: "workspace-1",
  templateId: "template-1",
  checklistInstanceId: null,
  assigneeId: null,
  originalDueAt: "2026-04-02T17:00:00Z",
  dueAt: "2026-04-02T17:00:00Z",
  deadlineAt: null,
  completedAt: null,
  executionStatus: "pending",
  verificationStatus: "unverified",
  importance: "medium",
  outcomeVisibility: "observable",
  sortOrder: 0,
  createdAt: "2026-04-02T08:00:00Z",
};

function task(
  executionStatus: TaskInstance["executionStatus"],
  dueAt: string,
): TaskInstance {
  return {
    ...baseTask,
    id: `task-\${executionStatus}-\${dueAt}`,
    originalDueAt: dueAt,
    dueAt,
    executionStatus,
  };
}

describe("task board stage derivation", () => {
  const today = "2026-04-02";

  it("keeps an overdue pending task in Open", () => {
    expect(getTaskBoardStage(task("pending", "2026-04-01T17:00:00Z"), "UTC", today)).toBe("open");
  });

  it("puts a pending task planned for a future day in Planned", () => {
    expect(getTaskBoardStage(task("pending", "2026-04-03T17:00:00Z"), "UTC", today)).toBe("planned");
  });

  it("keeps a current in-progress task in In progress", () => {
    expect(getTaskBoardStage(task("in_progress", "2026-04-02T17:00:00Z"), "UTC", today)).toBe("in_progress");
  });

  it("puts a future in-progress task in Planned", () => {
    expect(getTaskBoardStage(task("in_progress", "2026-04-03T17:00:00Z"), "UTC", today)).toBe("planned");
  });

  it("keeps closed tasks in their own stages: completed today vs archived", () => {
    // Task completed on today (2026-04-02) is in completed stage
    expect(getTaskBoardStage(task("completed", "2026-04-02T17:00:00Z"), "UTC", today)).toBe("completed");
    // Task completed on a previous day (2026-04-01) is in archived stage
    expect(getTaskBoardStage(task("completed", "2026-04-01T17:00:00Z"), "UTC", today)).toBe("archived");
    expect(getTaskBoardStage(task("cancelled", "2026-04-03T17:00:00Z"), "UTC", today)).toBe("cancelled");
  });

  it("matches the active board filter without mutating task state", () => {
    const openTask = task("pending", "2026-04-02T17:00:00Z");
    expect(isTaskInBoardFilter(openTask, "all", "UTC", today)).toBe(true);
    expect(isTaskInBoardFilter(openTask, "open", "UTC", today)).toBe(true);
    expect(isTaskInBoardFilter(openTask, "planned", "UTC", today)).toBe(false);
    expect(openTask.executionStatus).toBe("pending");

    const todayDone = task("completed", "2026-04-02T17:00:00Z");
    expect(isTaskInBoardFilter(todayDone, "completed", "UTC", today)).toBe(true);
    expect(isTaskInBoardFilter(todayDone, "archived", "UTC", today)).toBe(false);

    const pastDone = task("completed", "2026-04-01T17:00:00Z");
    expect(isTaskInBoardFilter(pastDone, "completed", "UTC", today)).toBe(false);
    expect(isTaskInBoardFilter(pastDone, "archived", "UTC", today)).toBe(true);
  });

  it("counts active, completed today, archived, and cancelled stages independently", () => {
    const tasks = [
      task("pending", "2026-04-01T17:00:00Z"),
      task("in_progress", "2026-04-02T17:00:00Z"),
      task("pending", "2026-04-03T17:00:00Z"),
      task("completed", "2026-04-02T17:00:00Z"), // completed today
      task("completed", "2026-04-01T17:00:00Z"), // archived
      task("cancelled", "2026-04-02T17:00:00Z"),
      task("blocked", "2026-04-02T17:00:00Z"),
    ];

    expect(countTaskBoardFilters(tasks, "UTC", today)).toEqual({
      all: 3,
      open: 1,
      in_progress: 1,
      ready_for_qa: 0,
      ready_for_deploy: 0,
      blocked: 1,
      planned: 1,
      completed: 1,
      archived: 1,
      cancelled: 1,
    });
  });

  it("puts ready-for-deploy tasks in the Deployment tab while keeping them active", () => {
    const readyForDeploy = task("ready_for_deploy", "2026-04-02T17:00:00Z");
    expect(getTaskBoardStage(readyForDeploy, "UTC", today)).toBe("ready_for_deploy");
    expect(isTaskInBoardFilter(readyForDeploy, "ready_for_deploy", "UTC", today)).toBe(true);
    expect(isTaskInBoardFilter(readyForDeploy, "all", "UTC", today)).toBe(true);
    expect(getTaskBoardStage(task("ready_for_deploy", "2026-04-10T17:00:00Z"), "UTC", today)).toBe("ready_for_deploy");
  });

  it("keeps a blocked task in Blocked, also when it is planned for later", () => {
    const later = task("blocked", "2026-04-10T17:00:00Z");
    expect(getTaskBoardStage(later, "UTC", today)).toBe("blocked");
    expect(isTaskInBoardFilter(later, "blocked", "UTC", today)).toBe(true);
    expect(isTaskInBoardFilter(later, "in_progress", "UTC", today)).toBe(false);
    expect(isTaskInBoardFilter(later, "all", "UTC", today)).toBe(true);
  });

  it("classifies Jira issue statuses into board stages accurately", () => {
    expect(classifyJiraStatus("To Do")).toBe("open");
    expect(classifyJiraStatus("Open")).toBe("open");
    expect(classifyJiraStatus("Backlog")).toBe("open");
    expect(classifyJiraStatus("Ready to Develop")).toBe("open");
    expect(classifyJiraStatus("In Progress")).toBe("in_progress");
    expect(classifyJiraStatus("In Dev")).toBe("in_progress");
    expect(classifyJiraStatus("Code Review")).toBe("in_progress");
    expect(classifyJiraStatus("QA Testing")).toBe("ready_for_qa");
    expect(classifyJiraStatus("Ready To Test (Stage)")).toBe("ready_for_qa");
    expect(classifyJiraStatus("Ready To Release")).toBe("ready_for_deploy");
    expect(classifyJiraStatus("Latest")).toBe("open");
    expect(classifyJiraStatus("Blocked")).toBe("blocked");
    expect(classifyJiraStatus("On Hold")).toBe("blocked");
    expect(classifyJiraStatus("Deployment")).toBe("ready_for_deploy");
    expect(classifyJiraStatus("Done")).toBe("completed");
    expect(classifyJiraStatus("Closed")).toBe("completed");
    expect(classifyJiraStatus("Resolved")).toBe("completed");
    expect(classifyJiraStatus("انجام شد")).toBe("completed");
    expect(classifyJiraStatus("در حال انجام")).toBe("in_progress");
    expect(classifyJiraStatus("باز")).toBe("open");
    expect(classifyJiraStatus(null)).toBe("open");
    expect(classifyJiraStatus("")).toBe("open");
  });
});
