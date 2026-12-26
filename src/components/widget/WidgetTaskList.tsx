import { Fragment, useMemo, useState, type RefObject } from "react";
import type {
  Evidence,
  Person,
  TaskInstance,
  TaskLabel,
  TaskTemplate,
  Team,
} from "../../lib/tauri";
import type { TaskJiraLink } from "../../lib/tauri/jira";
import { useI18n } from "../../lib/i18n";
import { groupTasksByStatusAndLabel } from "../../lib/taskGrouping";
import { dragRowStyle } from "../../lib/usePointerListReorder";
import { ChevronDownIcon, GripVerticalIcon, PlusIcon } from "../shared/Icons";
import { TaskRow } from "../tasks/TaskRow";

export interface WidgetTaskListProps {
  visibleTasks: TaskInstance[];
  templateMap: Map<string, TaskTemplate>;
  people: Person[];
  teams: Team[];
  timezone: string;
  todayKey: string;
  evidence: Evidence[];
  jiraLinks: TaskJiraLink[];
  taskLabels: TaskLabel[];
  dragSession: any;
  dropTarget: any;
  suppressClickRef: RefObject<boolean>;
  startPointerDrag: (e: React.PointerEvent<HTMLElement>, taskId: string, taskTitle: string) => void;
  widgetListRef: RefObject<HTMLUListElement | null>;
  onInspectTask: (task: TaskInstance, tab?: "overview" | "quality" | "evidence" | "history") => void;
  onSetExecutionStatus: (
    task: TaskInstance,
    status: TaskInstance["executionStatus"],
    completedAt?: string | null,
  ) => Promise<void>;
  onPostpone: (task: TaskInstance, newDueAtIso: string, reason: string) => Promise<void>;
  onTaskUpdated: (updated: TaskInstance) => void;
  onEvidenceCreated: (ev: Evidence) => void;
  onOpenCreateModal: () => void;
}

export function WidgetTaskList({
  visibleTasks,
  templateMap,
  people,
  teams,
  timezone,
  todayKey,
  evidence,
  jiraLinks,
  taskLabels,
  dragSession,
  dropTarget,
  suppressClickRef,
  startPointerDrag,
  widgetListRef,
  onInspectTask,
  onSetExecutionStatus,
  onPostpone,
  onTaskUpdated,
  onEvidenceCreated,
  onOpenCreateModal,
}: WidgetTaskListProps) {
  const { t } = useI18n();
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<Record<string, boolean>>({});

  const groupedItems = useMemo(
    () => groupTasksByStatusAndLabel(visibleTasks, { taskLabels }),
    [visibleTasks, taskLabels],
  );

  function toggleGroup(groupKey: string) {
    setExpandedGroupKeys((prev) => ({
      ...prev,
      [groupKey]: !prev[groupKey],
    }));
  }

  return (
    <ul ref={widgetListRef} className="widget-task-list">
      {groupedItems.map((item) => {
        if (item.type === "group") {
          const isOpen = Boolean(expandedGroupKeys[item.groupKey]);
          const canDrag = visibleTasks.length > 1;
          const showDropBefore =
            Boolean(dragSession?.active) &&
            dropTarget?.overTaskId === item.groupKey &&
            dropTarget.position === "before";
          const showDropAfter =
            Boolean(dragSession?.active) &&
            dropTarget?.overTaskId === item.groupKey &&
            dropTarget.position === "after";
          const dragStyle = dragRowStyle(dragSession, item.groupKey);

          return (
            <Fragment key={item.groupKey}>
              {showDropBefore && (
                <li
                  className="task-reorder-placeholder is-widget-placeholder"
                  aria-hidden="true"
                >
                  <span>{t(($) => $.schedule.dragHint)}</span>
                </li>
              )}
              <li
                data-reorder-task-id={canDrag ? item.groupKey : undefined}
                className={`task-label-group-item ${isOpen ? "is-expanded" : "is-collapsed"} ${
                  canDrag ? "is-sortable" : ""
                } ${dragStyle ? "is-dragging" : ""} ${
                  dragSession?.active && dropTarget?.overTaskId === item.groupKey
                    ? `drop-${dropTarget.position}`
                    : ""
                }`}
                style={{ "--group-label-color": item.labelColor, ...dragStyle } as React.CSSProperties}
              >
                <div className="task-label-group-header">
                  {canDrag && (
                    <button
                      type="button"
                      data-drag-handle="true"
                      className="task-drag-grip task-reorder-handle"
                      onPointerDown={(e) => startPointerDrag(e, item.groupKey, item.labelName)}
                      aria-label={t(($) => $.schedule.dragHint)}
                    >
                      <GripVerticalIcon size={12} />
                    </button>
                  )}
                  <div
                    className="task-label-group-clickable-area"
                    data-no-drag="true"
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      if (suppressClickRef.current) return;
                      toggleGroup(item.groupKey);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        toggleGroup(item.groupKey);
                      }
                    }}
                    aria-expanded={isOpen}
                  >
                    <div className="task-label-group-info">
                      <span
                        className="task-label-group-dot"
                        style={{ backgroundColor: item.labelColor }}
                        aria-hidden="true"
                      />
                      <span className="task-label-group-title">{item.labelName}</span>
                      <span className="task-label-group-count">
                        {item.tasks.length} {t(($) => $.today.checklistForDay)}
                      </span>
                    </div>
                    <div className="task-label-group-actions">
                      <span className="task-label-group-chevron" aria-hidden="true">
                        <ChevronDownIcon size={14} />
                      </span>
                    </div>
                  </div>
                </div>

                {isOpen && (
                  <ul className="task-label-group-sublist">
                    {item.tasks.map((task) => {
                      const tpl = templateMap.get(task.templateId);
                      return (
                        <TaskRow
                          key={task.id}
                          task={task}
                          template={tpl}
                          people={people}
                          teams={teams}
                          workspaceTimezone={timezone}
                          todayKey={todayKey}
                          evidence={evidence}
                          jiraLinks={jiraLinks}
                          labelDefinitions={taskLabels}
                          compact={true}
                          onInspect={onInspectTask}
                          onSetExecutionStatus={onSetExecutionStatus}
                          onPostpone={onPostpone}
                          onTaskUpdated={onTaskUpdated}
                          onEvidenceCreated={onEvidenceCreated}
                        />
                      );
                    })}
                  </ul>
                )}
              </li>
              {showDropAfter && (
                <li
                  className="task-reorder-placeholder is-widget-placeholder"
                  aria-hidden="true"
                >
                  <span>{t(($) => $.schedule.dragHint)}</span>
                </li>
              )}
            </Fragment>
          );
        }

        const task = item.task;
        const idx = item.originalIndex;
        const tpl = templateMap.get(task.templateId);
        const taskName = tpl?.name ?? t(($) => $.taskRow.fallbackTask);
        const canDrag = visibleTasks.length > 1;
        const showDropBefore =
          Boolean(dragSession?.active) &&
          dropTarget?.overTaskId === task.id &&
          dropTarget.position === "before";
        const showDropAfter =
          Boolean(dragSession?.active) &&
          dropTarget?.overTaskId === task.id &&
          dropTarget.position === "after";

        return (
          <Fragment key={task.id}>
            {showDropBefore && (
              <li
                className="task-reorder-placeholder is-widget-placeholder"
                aria-hidden="true"
              >
                <span>{t(($) => $.schedule.dragHint)}</span>
              </li>
            )}
            <TaskRow
              task={task}
              template={tpl}
              people={people}
              teams={teams}
              workspaceTimezone={timezone}
              todayKey={todayKey}
              evidence={evidence}
              jiraLinks={jiraLinks}
              labelDefinitions={taskLabels}
              compact={true}
              dragState={
                canDrag
                  ? {
                      rank: idx + 1,
                      dragStyle: dragRowStyle(dragSession, task.id),
                      suppressClickRef,
                      dropPosition:
                        dragSession?.active && dropTarget?.overTaskId === task.id
                          ? dropTarget.position
                          : null,
                      onPointerDown: (e) => startPointerDrag(e, task.id, taskName),
                    }
                  : undefined
              }
              onInspect={onInspectTask}
              onSetExecutionStatus={onSetExecutionStatus}
              onPostpone={onPostpone}
              onTaskUpdated={onTaskUpdated}
              onEvidenceCreated={onEvidenceCreated}
            />
            {showDropAfter && (
              <li
                className="task-reorder-placeholder is-widget-placeholder"
                aria-hidden="true"
              >
                <span>{t(($) => $.schedule.dragHint)}</span>
              </li>
            )}
          </Fragment>
        );
      })}
      {visibleTasks.length === 0 && (
        <li className="muted widget-empty">
          <p>{t(($) => $.today.boardEmptyStage)}</p>
          <button
            type="button"
            className="btn-primary"
            style={{ marginTop: "0.5rem" }}
            onClick={onOpenCreateModal}
          >
            <PlusIcon size={13} />
            <span>{t(($) => $.today.createNewTaskBtn)}</span>
          </button>
        </li>
      )}
    </ul>
  );
}
