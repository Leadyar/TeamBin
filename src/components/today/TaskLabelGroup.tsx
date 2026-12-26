import { Fragment, useRef, type CSSProperties, type RefObject } from "react";
import type {
  Evidence,
  Observation,
  Person,
  TaskInstance,
  TaskLabel,
  TaskTemplate,
  Team,
} from "../../lib/tauri";
import type { TaskJiraLink } from "../../lib/tauri/jira";
import type { TaskGroupItem } from "../../lib/taskGrouping";
import { dragRowStyle, usePointerListReorder } from "../../lib/usePointerListReorder";
import { ChevronDownIcon, GripVerticalIcon } from "../shared/Icons";
import { TaskRow } from "../tasks/TaskRow";

export type GroupDragState = {
  rank: number;
  /** From `dragRowStyle`; set only while this group is dragged. */
  dragStyle: CSSProperties | undefined;
  dropPosition: "before" | "after" | null;
  suppressClickRef: RefObject<boolean>;
  onPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
  onKeyboardMove: (direction: "up" | "down") => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
};

export interface TaskLabelGroupProps {
  group: TaskGroupItem;
  isOpen: boolean;
  onToggle: () => void;
  numFmt: Intl.NumberFormat;
  templateMap: Map<string, TaskTemplate>;
  people: Person[];
  teams?: Team[];
  workspaceTimezone: string;
  todayKey: string;
  observations: Observation[];
  evidence: Evidence[];
  jiraLinks?: TaskJiraLink[];
  labelDefinitions?: TaskLabel[];
  isReorderable: boolean;
  groupDragState?: GroupDragState;
  onMoveTaskInsideGroup?: (groupKey: string, taskId: string, direction: "up" | "down") => void;
  onReorderTasksInsideGroup?: (groupKey: string, nextGroupTaskIds: string[]) => Promise<void> | void;
  onInspectTask: (task: TaskInstance, tab?: "overview" | "quality" | "evidence" | "history") => void;
  onSetExecutionStatus: (
    task: TaskInstance,
    status: TaskInstance["executionStatus"],
    completedAt?: string | null,
  ) => Promise<void>;
  onApproveVerification: (task: TaskInstance) => Promise<void>;
  onPostpone: (task: TaskInstance, newDueAtIso: string, reason: string) => Promise<void>;
  onTaskUpdated?: (updated: TaskInstance) => void;
  onEvidenceCreated?: (item: Evidence) => void;
  countSuffix: string;
  dragHint: string;
}

export function TaskLabelGroup({
  group,
  isOpen,
  onToggle,
  numFmt,
  templateMap,
  people,
  teams = [],
  workspaceTimezone,
  todayKey,
  observations,
  evidence,
  jiraLinks = [],
  labelDefinitions = [],
  isReorderable,
  groupDragState,
  onMoveTaskInsideGroup,
  onReorderTasksInsideGroup,
  onInspectTask,
  onSetExecutionStatus,
  onApproveVerification,
  onPostpone,
  onTaskUpdated,
  onEvidenceCreated,
  countSuffix,
  dragHint,
}: TaskLabelGroupProps) {
  const contentId = `group-content-${group.groupKey.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  const sublistRef = useRef<HTMLUListElement | null>(null);

  const internalReorder = usePointerListReorder({
    containerRef: sublistRef,
    orderedIds: group.tasks.map((t) => t.id),
    enabled: isReorderable && group.tasks.length > 1,
    onReorder: (nextGroupTaskIds) => {
      onReorderTasksInsideGroup?.(group.groupKey, nextGroupTaskIds);
    },
  });

  return (
    <li
      data-reorder-task-id={groupDragState ? group.groupKey : undefined}
      onPointerDown={groupDragState?.onPointerDown}
      className={`task-label-group-item ${isOpen ? "is-expanded" : "is-collapsed"} ${
        groupDragState ? "is-sortable" : ""
      } ${groupDragState?.dragStyle ? "is-dragging" : ""} ${
        groupDragState?.dropPosition ? `drop-${groupDragState.dropPosition}` : ""
      }`}
      style={{ "--group-label-color": group.labelColor, ...groupDragState?.dragStyle } as CSSProperties}
    >
      <div className="task-label-group-header">
        {groupDragState && (
          <button
            type="button"
            data-drag-handle="true"
            className="task-drag-grip task-reorder-handle"
            aria-label={dragHint}
            aria-keyshortcuts="ArrowUp ArrowDown"
            title={dragHint}
            onKeyDown={(event) => {
              if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
              event.preventDefault();
              const direction = event.key === "ArrowUp" ? "up" : "down";
              if (direction === "up" && groupDragState.canMoveUp === false) return;
              if (direction === "down" && groupDragState.canMoveDown === false) return;
              groupDragState.onKeyboardMove?.(direction);
            }}
          >
            <GripVerticalIcon size={14} />
          </button>
        )}

        <div
          className="task-label-group-clickable-area"
          data-no-drag="true"
          role="button"
          tabIndex={0}
          onClick={() => {
            if (groupDragState?.suppressClickRef?.current) return;
            onToggle();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onToggle();
            }
          }}
          aria-expanded={isOpen}
          aria-controls={contentId}
          aria-label={`${group.labelName} (${numFmt.format(group.tasks.length)} ${countSuffix})`}
        >
          <div className="task-label-group-info">
            <span
              className="task-label-group-dot"
              style={{ backgroundColor: group.labelColor }}
              aria-hidden="true"
            />
            <span className="task-label-group-title">{group.labelName}</span>
            <span className="task-label-group-count">
              {numFmt.format(group.tasks.length)} {countSuffix}
            </span>
          </div>

          <div className="task-label-group-actions">
            <span className="task-label-group-chevron" aria-hidden="true">
              <ChevronDownIcon size={16} />
            </span>
          </div>
        </div>
      </div>

      {isOpen && (
        <ul
          ref={sublistRef}
          id={contentId}
          className="task-label-group-sublist"
          role="region"
          aria-label={group.labelName}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {group.tasks.map((task, index) => {
            const template = templateMap.get(task.templateId);
            const taskName = template?.name ?? task.id;
            const canDragInside = isReorderable && group.tasks.length > 1;
            const showDropBefore =
              Boolean(internalReorder.dragSession?.active) &&
              internalReorder.dropTarget?.overTaskId === task.id &&
              internalReorder.dropTarget.position === "before";
            const showDropAfter =
              Boolean(internalReorder.dragSession?.active) &&
              internalReorder.dropTarget?.overTaskId === task.id &&
              internalReorder.dropTarget.position === "after";

            return (
              <Fragment key={task.id}>
                {showDropBefore && (
                  <li
                    className="task-reorder-placeholder"
                    aria-hidden="true"
                  >
                    <span>{dragHint}</span>
                  </li>
                )}
                <TaskRow
                  task={task}
                  template={template}
                  people={people}
                  teams={teams}
                  workspaceTimezone={workspaceTimezone}
                  todayKey={todayKey}
                  observations={observations}
                  evidence={evidence}
                  jiraLinks={jiraLinks}
                  labelDefinitions={labelDefinitions}
                  dragState={
                    canDragInside
                      ? {
                          rank: index + 1,
                          dragStyle: dragRowStyle(internalReorder.dragSession, task.id),
                          dropPosition:
                            internalReorder.dragSession?.active &&
                            internalReorder.dropTarget?.overTaskId === task.id
                              ? internalReorder.dropTarget.position
                              : null,
                          suppressClickRef: internalReorder.suppressClickRef,
                          onPointerDown: (event) =>
                            internalReorder.startPointerDrag(event, task.id, taskName),
                          onKeyboardMove: (direction) =>
                            onMoveTaskInsideGroup?.(group.groupKey, task.id, direction),
                          canMoveUp: index > 0,
                          canMoveDown: index < group.tasks.length - 1,
                        }
                      : undefined
                  }
                  onInspect={onInspectTask}
                  onSetExecutionStatus={onSetExecutionStatus}
                  onApproveVerification={onApproveVerification}
                  onPostpone={onPostpone}
                  onTaskUpdated={onTaskUpdated}
                  onEvidenceCreated={onEvidenceCreated}
                />
                {showDropAfter && (
                  <li
                    className="task-reorder-placeholder"
                    aria-hidden="true"
                  >
                    <span>{dragHint}</span>
                  </li>
                )}
              </Fragment>
            );
          })}
        </ul>
      )}
    </li>
  );
}
