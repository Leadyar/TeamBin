import { describe, expect, it } from "vitest";
import type { TaskInstance, TaskLabel } from "./tauri";
import { groupTasksByStatusAndLabel } from "./taskGrouping";

function makeTask(id: string, executionStatus: TaskInstance["executionStatus"], label?: string): TaskInstance {
  return {
    id,
    templateId: `tpl-${id}`,
    workspaceId: "ws-1",
    checklistInstanceId: null,
    assigneeId: null,
    originalDueAt: "2026-11-24T12:00:00Z",
    dueAt: "2026-11-24T12:00:00Z",
    deadlineAt: null,
    completedAt: null,
    executionStatus,
    verificationStatus: "unverified",
    importance: "medium",
    outcomeVisibility: "observable",
    sortOrder: 0,
    createdAt: "2026-11-24T08:00:00Z",
    labelsJson: label ? JSON.stringify([label]) : undefined,
  };
}

describe("groupTasksByStatusAndLabel", () => {
  it("returns empty array for empty input", () => {
    expect(groupTasksByStatusAndLabel([])).toEqual([]);
  });

  it("leaves single-label tasks and unlabeled tasks ungrouped", () => {
    const tasks = [
      makeTask("1", "pending", "دیزاین سیستم"),
      makeTask("2", "pending", "فرانت‌اند"),
      makeTask("3", "pending"),
    ];

    const result = groupTasksByStatusAndLabel(tasks);
    expect(result).toHaveLength(3);
    expect(result.every((r) => r.type === "task")).toBe(true);
  });

  it("groups 2 or more tasks with the same label in the same status", () => {
    const tasks = [
      makeTask("1", "pending", "دیزاین سیستم"),
      makeTask("2", "pending"),
      makeTask("3", "pending", "دیزاین سیستم"),
      makeTask("4", "pending", "فرانت‌اند"),
      makeTask("5", "pending", "دیزاین سیستم"),
    ];

    const labels: TaskLabel[] = [
      {
        id: "lbl-1",
        workspaceId: "ws-1",
        name: "دیزاین سیستم",
        color: "#ec4899",
        createdAt: "2026-11-24",
        assignedTaskCount: 3,
      },
    ];

    const result = groupTasksByStatusAndLabel(tasks, { activeStage: "open", taskLabels: labels });

    expect(result).toHaveLength(3);

    // First item is the group
    expect(result[0].type).toBe("group");
    if (result[0].type === "group") {
      expect(result[0].labelName).toBe("دیزاین سیستم");
      expect(result[0].labelColor).toBe("#ec4899");
      expect(result[0].tasks.map((t) => t.id)).toEqual(["1", "3", "5"]);
    }

    // Second item is Task 2
    expect(result[1]).toEqual({
      type: "task",
      task: tasks[1],
      originalIndex: 1,
    });

    // Third item is Task 4 (single label task)
    expect(result[2]).toEqual({
      type: "task",
      task: tasks[3],
      originalIndex: 3,
    });
  });

  it("does not mix tasks of different statuses into the same group", () => {
    const tasks = [
      makeTask("1", "pending", "دیزاین سیستم"),
      makeTask("2", "pending", "دیزاین سیستم"),
      makeTask("3", "in_progress", "دیزاین سیستم"), // only 1 in_progress
      makeTask("4", "completed", "دیزاین سیستم"),
      makeTask("5", "completed", "دیزاین سیستم"),
    ];

    const result = groupTasksByStatusAndLabel(tasks, { activeStage: "all" });

    expect(result).toHaveLength(3);

    // Group 1: pending "دیزاین سیستم" (2 tasks)
    expect(result[0].type).toBe("group");
    if (result[0].type === "group") {
      expect(result[0].status).toBe("pending");
      expect(result[0].tasks.map((t) => t.id)).toEqual(["1", "2"]);
    }

    // Standalone: in_progress "دیزاین سیستم" (only 1 task)
    expect(result[1].type).toBe("task");
    if (result[1].type === "task") {
      expect(result[1].task.id).toBe("3");
    }

    // Group 2: completed "دیزاین سیستم" (2 tasks)
    expect(result[2].type).toBe("group");
    if (result[2].type === "group") {
      expect(result[2].status).toBe("completed");
      expect(result[2].tasks.map((t) => t.id)).toEqual(["4", "5"]);
    }
  });
});
