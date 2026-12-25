import type { TaskInstance, TaskLabel } from "./tauri";
import { getTaskLabels } from "./tauri";

export type TaskGroupItem = {
  type: "group";
  groupKey: string;
  labelName: string;
  labelColor: string;
  status: TaskInstance["executionStatus"];
  tasks: TaskInstance[];
};

export type TaskSingleItem = {
  type: "task";
  task: TaskInstance;
  originalIndex: number;
};

export type GroupedTaskListItem = TaskGroupItem | TaskSingleItem;

export interface GroupTasksOptions {
  activeStage?: string;
  taskLabels?: TaskLabel[];
}

/**
 * Groups tasks when 2 or more tasks share the same label in the same execution status.
 * Tasks without labels, or labels with only 1 task, remain single items.
 * The group item appears at the index where the first task of that group originally was.
 */
export function groupTasksByStatusAndLabel(
  tasks: TaskInstance[],
  options?: GroupTasksOptions,
): GroupedTaskListItem[] {
  if (!tasks || tasks.length === 0) return [];

  const taskLabels = options?.taskLabels ?? [];
  const activeStage = options?.activeStage ?? "all";

  // Build a lookup map for label colors
  const labelColorMap = new Map<string, string>();
  for (const lbl of taskLabels) {
    if (lbl?.name && lbl?.color) {
      labelColorMap.set(lbl.name, lbl.color);
    }
  }

  // Count occurrences per (labelName, executionStatus)
  const countKey = (label: string, status: string) => `${status}:::${label}`;
  const statusLabelCounts = new Map<string, number>();

  for (const task of tasks) {
    const labels = getTaskLabels(task);
    const label = labels[0];
    if (label) {
      const k = countKey(label, task.executionStatus);
      statusLabelCounts.set(k, (statusLabelCounts.get(k) ?? 0) + 1);
    }
  }

  // Gather tasks for each qualifying group (count >= 2)
  const groupTasksMap = new Map<string, TaskInstance[]>();
  for (const task of tasks) {
    const labels = getTaskLabels(task);
    const label = labels[0];
    if (label) {
      const k = countKey(label, task.executionStatus);
      if ((statusLabelCounts.get(k) ?? 0) >= 2) {
        let list = groupTasksMap.get(k);
        if (!list) {
          list = [];
          groupTasksMap.set(k, list);
        }
        list.push(task);
      }
    }
  }

  // Assemble result
  const result: GroupedTaskListItem[] = [];
  const emittedGroups = new Set<string>();

  for (let i = 0; i < tasks.length; i++) {
    const task = tasks[i];
    const labels = getTaskLabels(task);
    const label = labels[0];

    if (label) {
      const k = countKey(label, task.executionStatus);
      const groupTasks = groupTasksMap.get(k);
      if (groupTasks && groupTasks.length >= 2) {
        if (!emittedGroups.has(k)) {
          emittedGroups.add(k);
          const color = labelColorMap.get(label) ?? "var(--accent, #2563eb)";
          const groupKey = `${activeStage}:${task.executionStatus}:${label}`;
          result.push({
            type: "group",
            groupKey,
            labelName: label,
            labelColor: color,
            status: task.executionStatus,
            tasks: groupTasks,
          });
        }
        // Skip duplicate tasks of this group since they are already included in groupTasks
        continue;
      }
    }

    result.push({
      type: "task",
      task,
      originalIndex: i,
    });
  }

  return result;
}
