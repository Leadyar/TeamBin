import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TodayTaskList } from "./TodayTaskList";
import type { TaskInstance, TaskLabel, TaskTemplate } from "../../lib/tauri";

function makeTestTask(id: string, executionStatus: TaskInstance["executionStatus"], label?: string): TaskInstance {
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

describe("TodayTaskList with grouped labels", () => {
  it("renders multiple tasks with same label inside a collapsed label group by default", () => {
    const tasks = [
      makeTestTask("t1", "pending", "دیزاین سیستم"),
      makeTestTask("t2", "pending", "دیزاین سیستم"),
      makeTestTask("t3", "pending", "فرانت‌اند"),
    ];

    const templateMap = new Map<string, TaskTemplate>([
      [
        "tpl-t1",
        {
          id: "tpl-t1",
          workspaceId: "ws-1",
          checklistTemplateId: null,
          name: "کامپوننت دکمه",
          description: "",
          defaultAssigneeId: null,
          recurrenceType: "one_time",
          recurrenceRule: null,
          importance: "medium",
          outcomeVisibility: "observable",
          createdAt: "",
        },
      ],
      [
        "tpl-t2",
        {
          id: "tpl-t2",
          workspaceId: "ws-1",
          checklistTemplateId: null,
          name: "کامپوننت مودال",
          description: "",
          defaultAssigneeId: null,
          recurrenceType: "one_time",
          recurrenceRule: null,
          importance: "medium",
          outcomeVisibility: "observable",
          createdAt: "",
        },
      ],
      [
        "tpl-t3",
        {
          id: "tpl-t3",
          workspaceId: "ws-1",
          checklistTemplateId: null,
          name: "اتصال به API",
          description: "",
          defaultAssigneeId: null,
          recurrenceType: "one_time",
          recurrenceRule: null,
          importance: "medium",
          outcomeVisibility: "observable",
          createdAt: "",
        },
      ],
    ]);

    const taskLabels: TaskLabel[] = [
      { id: "lbl-ds", workspaceId: "ws-1", name: "دیزاین سیستم", color: "#ec4899", createdAt: "", assignedTaskCount: 2 },
    ];

    const markup = renderToStaticMarkup(
      createElement(TodayTaskList, {
        activeStage: "open",
        activeStageLabel: "در صف",
        boardTasks: tasks,
        todayKey: "2026-11-24",
        locale: "fa",
        calendarSystem: "jalali",
        numFmt: new Intl.NumberFormat("fa-IR"),
        templateMap,
        people: [],
        teams: [],
        workspaceTimezone: "UTC",
        observations: [],
        evidence: [],
        jiraLinks: [],
        taskLabels,
        isReorderable: false,
        boardListRef: { current: null },
        boardReorder: {
          dragSession: null,
          dropTarget: null,
          suppressClickRef: { current: false },
          startPointerDrag: () => undefined,
        } as any,
        moveTaskWithKeyboard: () => undefined,
        hasActiveFilters: false,
        onOpenCreateModal: () => undefined,
        onInspectTask: () => undefined,
        onSetExecutionStatus: async () => undefined,
        onApproveVerification: async () => undefined,
        onPostpone: async () => undefined,
      }),
    );

    // Group header is rendered for "دیزاین سیستم"
    expect(markup).toContain("task-label-group-item");
    expect(markup).toContain("is-collapsed");
    expect(markup).toContain("دیزاین سیستم");
    expect(markup).toContain("#ec4899");

    // Single task "فرانت‌اند" is rendered as standalone task row
    expect(markup).toContain("اتصال به API");

    // Because group is collapsed by default, its sub-list should NOT be in the markup
    expect(markup).not.toContain("task-label-group-sublist");
    expect(markup).not.toContain("کامپوننت دکمه");
  });

  it("renders drag handle and reorder attributes on label group when isReorderable is true", () => {
    const tasks = [
      makeTestTask("t1", "pending", "دیزاین سیستم"),
      makeTestTask("t2", "pending", "دیزاین سیستم"),
      makeTestTask("t3", "pending"),
    ];

    const templateMap = new Map<string, TaskTemplate>([
      [
        "tpl-t1",
        {
          id: "tpl-t1",
          workspaceId: "ws-1",
          checklistTemplateId: null,
          name: "کامپوننت دکمه",
          description: "",
          defaultAssigneeId: null,
          recurrenceType: "one_time",
          recurrenceRule: null,
          importance: "medium",
          outcomeVisibility: "observable",
          createdAt: "",
        },
      ],
      [
        "tpl-t2",
        {
          id: "tpl-t2",
          workspaceId: "ws-1",
          checklistTemplateId: null,
          name: "کامپوننت مودال",
          description: "",
          defaultAssigneeId: null,
          recurrenceType: "one_time",
          recurrenceRule: null,
          importance: "medium",
          outcomeVisibility: "observable",
          createdAt: "",
        },
      ],
      [
        "tpl-t3",
        {
          id: "tpl-t3",
          workspaceId: "ws-1",
          checklistTemplateId: null,
          name: "اتصال به API",
          description: "",
          defaultAssigneeId: null,
          recurrenceType: "one_time",
          recurrenceRule: null,
          importance: "medium",
          outcomeVisibility: "observable",
          createdAt: "",
        },
      ],
    ]);

    const taskLabels: TaskLabel[] = [
      { id: "lbl-ds", workspaceId: "ws-1", name: "دیزاین سیستم", color: "#ec4899", createdAt: "", assignedTaskCount: 2 },
    ];

    const markup = renderToStaticMarkup(
      createElement(TodayTaskList, {
        activeStage: "open",
        activeStageLabel: "در صف",
        boardTasks: tasks,
        todayKey: "2026-11-24",
        locale: "fa",
        calendarSystem: "jalali",
        numFmt: new Intl.NumberFormat("fa-IR"),
        templateMap,
        people: [],
        teams: [],
        workspaceTimezone: "UTC",
        observations: [],
        evidence: [],
        jiraLinks: [],
        taskLabels,
        isReorderable: true,
        boardListRef: { current: null },
        boardReorder: {
          dragSession: null,
          dropTarget: null,
          suppressClickRef: { current: false },
          startPointerDrag: () => undefined,
        } as any,
        moveTopLevelItemWithKeyboard: () => undefined,
        hasActiveFilters: false,
        onOpenCreateModal: () => undefined,
        onInspectTask: () => undefined,
        onSetExecutionStatus: async () => undefined,
        onApproveVerification: async () => undefined,
        onPostpone: async () => undefined,
      }),
    );

    // Group item has reorder attributes and touch-ready drag handle
    expect(markup).toContain('data-reorder-task-id="open:pending:دیزاین سیستم"');
    expect(markup).toContain("is-sortable");
    expect(markup).toContain('data-drag-handle="true"');
    expect(markup).toContain("task-drag-grip task-reorder-handle");
  });
});
