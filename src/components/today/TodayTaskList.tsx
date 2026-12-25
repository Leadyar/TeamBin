import { Fragment, useMemo, useState, type ReactNode, type RefObject } from "react";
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
import type { TaskBoardFilter } from "../../lib/taskBoard";
import { formatDayHeading } from "../../lib/format";
import { useI18n, type CalendarSystem } from "../../lib/i18n";
import { groupTasksByStatusAndLabel, type GroupedTaskListItem } from "../../lib/taskGrouping";
import type { usePointerListReorder } from "../../lib/usePointerListReorder";
import { PlusIcon } from "../shared/Icons";
import { TaskRow } from "../tasks/TaskRow";
import { TaskLabelGroup } from "./TaskLabelGroup";
import { TodayBoardActions } from "./TodayBoardActions";

export interface TodayTaskListProps {
  activeStage: TaskBoardFilter;
  activeStageLabel: string;
  boardTasks: TaskInstance[];
  groupedItems?: GroupedTaskListItem[];
  todayKey: string;
  locale: string;
  calendarSystem: CalendarSystem;
  numFmt: Intl.NumberFormat;
  templateMap: Map<string, TaskTemplate>;
  people: Person[];
  teams?: Team[];
  workspaceTimezone: string;
  observations: Observation[];
  evidence: Evidence[];
  jiraLinks?: TaskJiraLink[];
  taskLabels?: TaskLabel[];
  isReorderable: boolean;
  boardListRef: RefObject<HTMLUListElement | null>;
  boardReorder: ReturnType<typeof usePointerListReorder>;
  moveTaskWithKeyboard?: (taskId: string, direction: "up" | "down") => void;
  moveTopLevelItemWithKeyboard?: (itemId: string, direction: "up" | "down") => void;
  moveTaskInsideGroup?: (groupKey: string, taskId: string, direction: "up" | "down") => void;
  reorderTasksInsideGroup?: (groupKey: string, nextGroupTaskIds: string[]) => Promise<void> | void;
  hasActiveFilters: boolean;
  /** Render the filter / create buttons above the list. Off when the parent
   *  places them in the stage toolbar instead. */
  showActions?: boolean;
  filtersOpen?: boolean;
  onToggleFilters?: () => void;
  filterDrawer?: ReactNode;
  onOpenCreateModal: () => void;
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
}

export function TodayTaskList({
  activeStage,
  activeStageLabel,
  boardTasks,
  groupedItems,
  todayKey,
  locale,
  calendarSystem,
  numFmt,
  templateMap,
  people,
  teams = [],
  workspaceTimezone,
  observations,
  evidence,
  jiraLinks = [],
  taskLabels = [],
  isReorderable,
  boardListRef,
  boardReorder,
  moveTaskWithKeyboard,
  moveTopLevelItemWithKeyboard,
  moveTaskInsideGroup,
  reorderTasksInsideGroup,
  hasActiveFilters,
  showActions = true,
  filtersOpen = false,
  onToggleFilters,
  filterDrawer,
  onOpenCreateModal,
  onInspectTask,
  onSetExecutionStatus,
  onApproveVerification,
  onPostpone,
  onTaskUpdated,
  onEvidenceCreated,
}: TodayTaskListProps) {
  const { t } = useI18n();
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<Record<string, boolean>>({});

  const items = useMemo(
    () => groupedItems ?? groupTasksByStatusAndLabel(boardTasks, { activeStage, taskLabels }),
    [groupedItems, boardTasks, activeStage, taskLabels],
  );

  const canDragTopLevel = isReorderable && items.length > 1;

  function toggleGroup(groupKey: string) {
    setExpandedGroupKeys((prev) => ({
      ...prev,
      [groupKey]: !prev[groupKey],
    }));
  }

  return (
    <section
      id="today-task-board"
      className="task-board-list-section"
      role="tabpanel"
      aria-labelledby={"today-stage-" + activeStage}
    >
      <div className="task-board-list-header">
        <div className="task-board-list-heading">
          {/* The active stage tab and the page header already show the stage,
              count, and date, so this heading is for assistive tech only. */}
          <h2 className="sr-only">
            {activeStageLabel} · {numFmt.format(boardTasks.length)} {t(($) => $.today.checklistForDay)}
            {" · "}
            {formatDayHeading(todayKey, locale, calendarSystem)}
          </h2>
          {activeStage === "ready_for_deploy" && (
            <p className="task-board-stage-hint">{t(($) => $.today.deploymentPlanHint)}</p>
          )}
        </div>

        {showActions && (
          <TodayBoardActions
            hasActiveFilters={hasActiveFilters}
            filtersOpen={filtersOpen}
            onToggleFilters={onToggleFilters}
            onOpenCreateModal={onOpenCreateModal}
          />
        )}
      </div>

      {filterDrawer}

      {boardTasks.length > 0 ? (
        <div className="checklist-cards task-board-cards">
          <ul ref={boardListRef} className="lead-task-list">
            {items.map((item, index) => {
              if (item.type === "group") {
                const isOpen = Boolean(expandedGroupKeys[item.groupKey]);
                const showDropBefore =
                  Boolean(boardReorder.dragSession?.active) &&
                  boardReorder.dropTarget?.overTaskId === item.groupKey &&
                  boardReorder.dropTarget.position === "before";
                const showDropAfter =
                  Boolean(boardReorder.dragSession?.active) &&
                  boardReorder.dropTarget?.overTaskId === item.groupKey &&
                  boardReorder.dropTarget.position === "after";

                return (
                  <Fragment key={item.groupKey}>
                    {showDropBefore && (
                      <li
                        className="task-reorder-placeholder"
                        aria-hidden="true"
                      >
                        <span>{t(($) => $.schedule.dragHint)}</span>
                      </li>
                    )}
                    <TaskLabelGroup
                      group={item}
                      isOpen={isOpen}
                      onToggle={() => toggleGroup(item.groupKey)}
                      numFmt={numFmt}
                      templateMap={templateMap}
                      people={people}
                      teams={teams}
                      workspaceTimezone={workspaceTimezone}
                      todayKey={todayKey}
                      observations={observations}
                      evidence={evidence}
                      jiraLinks={jiraLinks}
                      labelDefinitions={taskLabels}
                      isReorderable={isReorderable}
                      groupDragState={
                        canDragTopLevel
                          ? {
                              rank: index + 1,
                              isDragging:
                                Boolean(boardReorder.dragSession?.active) &&
                                boardReorder.dragSession?.taskId === item.groupKey,
                              dropPosition:
                                boardReorder.dragSession?.active &&
                                boardReorder.dropTarget?.overTaskId === item.groupKey
                                  ? boardReorder.dropTarget.position
                                  : null,
                              suppressClickRef: boardReorder.suppressClickRef,
                              onPointerDown: (event) =>
                                boardReorder.startPointerDrag(event, item.groupKey, item.labelName),
                              onKeyboardMove: (direction) =>
                                (moveTopLevelItemWithKeyboard ?? moveTaskWithKeyboard)?.(
                                  item.groupKey,
                                  direction,
                                ),
                              canMoveUp: index > 0,
                              canMoveDown: index < items.length - 1,
                            }
                          : undefined
                      }
                      onMoveTaskInsideGroup={moveTaskInsideGroup}
                      onReorderTasksInsideGroup={reorderTasksInsideGroup}
                      onInspectTask={onInspectTask}
                      onSetExecutionStatus={onSetExecutionStatus}
                      onApproveVerification={onApproveVerification}
                      onPostpone={onPostpone}
                      onTaskUpdated={onTaskUpdated}
                      onEvidenceCreated={onEvidenceCreated}
                      countSuffix={t(($) => $.today.checklistForDay)}
                      dragHint={t(($) => $.schedule.dragHint)}
                    />
                    {showDropAfter && (
                      <li
                        className="task-reorder-placeholder"
                        aria-hidden="true"
                      >
                        <span>{t(($) => $.schedule.dragHint)}</span>
                      </li>
                    )}
                  </Fragment>
                );
              }

              const task = item.task;
              const template = templateMap.get(task.templateId);
              const taskName = template?.name ?? t(($) => $.taskRow.fallbackTask);
              const canDrag = canDragTopLevel;
              const showDropBefore =
                Boolean(boardReorder.dragSession?.active) &&
                boardReorder.dropTarget?.overTaskId === task.id &&
                boardReorder.dropTarget.position === "before";
              const showDropAfter =
                Boolean(boardReorder.dragSession?.active) &&
                boardReorder.dropTarget?.overTaskId === task.id &&
                boardReorder.dropTarget.position === "after";

              return (
                <Fragment key={task.id}>
                  {showDropBefore && (
                    <li
                      className="task-reorder-placeholder"
                      aria-hidden="true"
                    >
                      <span>{t(($) => $.schedule.dragHint)}</span>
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
                    labelDefinitions={taskLabels}
                    dragState={
                      canDrag
                        ? {
                            rank: index + 1,
                            isDragging:
                              Boolean(boardReorder.dragSession?.active) &&
                              boardReorder.dragSession?.taskId === task.id,
                            dropPosition:
                              boardReorder.dragSession?.active &&
                              boardReorder.dropTarget?.overTaskId === task.id
                                ? boardReorder.dropTarget.position
                                : null,
                            suppressClickRef: boardReorder.suppressClickRef,
                            onPointerDown: (event) =>
                              boardReorder.startPointerDrag(event, task.id, taskName),
                            onKeyboardMove: (direction) =>
                              (moveTopLevelItemWithKeyboard ?? moveTaskWithKeyboard)?.(
                                task.id,
                                direction,
                              ),
                            canMoveUp: index > 0,
                            canMoveDown: index < items.length - 1,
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
                      <span>{t(($) => $.schedule.dragHint)}</span>
                    </li>
                  )}
                </Fragment>
              );
            })}
          </ul>
        </div>
      ) : (
        <div className="task-board-empty empty-calm">
          {activeStage === "completed" && !hasActiveFilters ? (
            <>
              <p>{t(($) => $.today.noCompletedToday)}</p>
              <p className="muted">{t(($) => $.today.emptyHint)}</p>
            </>
          ) : (
            <>
              <p>{hasActiveFilters ? t(($) => $.today.noItemsHeading) : t(($) => $.today.boardEmptyStage)}</p>
              <p className="muted">{t(($) => $.today.emptyHint)}</p>
              <button type="button" className="btn-primary" onClick={onOpenCreateModal}>
                <PlusIcon size={14} />
                <span>{t(($) => $.today.createNewTaskBtn)}</span>
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
