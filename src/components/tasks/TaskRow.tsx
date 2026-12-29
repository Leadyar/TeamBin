import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import {
  getTaskAssigneeIds,
  getTaskLabels,
  type Evidence,
  type Observation,
  type Person,
  type Review,
  type TaskInstance,
  type TaskLabel,
  type TaskTemplate,
  type Team,
} from "../../lib/tauri";
import { type TaskJiraLink } from "../../lib/tauri/jira";
import { analyzeTaskDeadline, isUrgentDeadline } from "../../lib/deadline";
import { getTaskPlanState, taskPlannedDateKey } from "../../lib/taskDate";
import {
  dateKeyInTimezone,
  formatDayHeading,
} from "../../lib/format";
import {
  CalendarIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  EyeIcon,
  GripVerticalIcon,
  MessageSquareIcon,
  MoreVerticalIcon,
  PaperclipIcon,
  StarIcon,
} from "../shared/Icons";
import { formatDeadlineLabel } from "../shared/DeadlineChip";
import { VisibilityBadge } from "../shared/Badges";
import { PersonAvatar } from "../shared/PersonAvatar";
import { TaskDatesModal } from "./TaskDatesModal";
import { TaskEvidenceModal } from "./TaskEvidenceModal";
import { intlLocale, useI18n } from "../../lib/i18n";
import { TaskStatusPipeline } from "./TaskStatusPipeline";
import { useTaskSignals } from "../../lib/taskSignals";
import { getPersonDisplayName } from "../../lib/people";

export type TaskRowDragState = {
  /** From `dragRowStyle`; set only while this row is dragged. */
  dragStyle: CSSProperties | undefined;
  dropPosition: "before" | "after" | null;
  rank?: number;
  suppressClickRef?: RefObject<boolean>;
  onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
  onKeyboardMove?: (direction: "up" | "down") => void;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
};

type TaskRowProps = {
  task: TaskInstance;
  template?: TaskTemplate;
  people: Person[];
  teams?: Team[];
  workspaceTimezone: string;
  todayKey: string;
  observations?: Observation[];
  evidence?: Evidence[];
  jiraLinks?: TaskJiraLink[];
  labelDefinitions?: TaskLabel[];
  dragState?: TaskRowDragState;
  compact?: boolean;
  onInspect: (task: TaskInstance, initialTab?: "overview" | "quality" | "evidence" | "history") => void;
  onSetExecutionStatus: (
    task: TaskInstance,
    status: TaskInstance["executionStatus"],
    completedAt?: string | null,
  ) => Promise<void>;
  onApproveVerification?: (task: TaskInstance) => Promise<void>;
  onPostpone: (task: TaskInstance, newDueAtIso: string, reason: string) => Promise<void>;
  onTaskUpdated?: (updated: TaskInstance) => void;
  onEvidenceCreated?: (item: Evidence) => void;
};

const REVIEW_OUTCOME_TONE: Record<Review["outcome"], string> = {
  approved: "green",
  needs_follow_up: "amber",
  rejected: "red",
};

const PRIORITY_COLOR_MAP: Record<string, string> = {
  critical: "var(--priority-critical)",
  high: "var(--priority-high)",
  medium: "var(--priority-medium)",
  low: "var(--priority-low)",
};

export function TaskRow({
  task,
  template,
  people,
  teams,
  workspaceTimezone,
  todayKey,
  evidence = [],
  jiraLinks = [],
  labelDefinitions = [],
  dragState,
  compact = false,
  onInspect,
  onSetExecutionStatus,
  onPostpone,
  onTaskUpdated,
  onEvidenceCreated,
}: TaskRowProps) {
  const { locale, dir, calendarSystem, t } = useI18n();
  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );

  const [datesModalOpen, setDatesModalOpen] = useState(false);
  const [evidenceModalOpen, setEvidenceModalOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    function handleOutsideClick(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    }
    document.addEventListener("pointerdown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [menuOpen]);

  // Assignees
  const assigneeIds = useMemo(() => getTaskAssigneeIds(task), [task]);
  const assignedPeople = useMemo(
    () => people.filter((person) => assigneeIds.includes(person.id)),
    [people, assigneeIds],
  );

  // Linked Jira Issue
  const linkedJira = useMemo(
    () => jiraLinks.find((l) => l.taskInstanceId === task.id),
    [jiraLinks, task.id],
  );

  // Dates & Age in Days
  const createdDateKey = useMemo(() => {
    return dateKeyInTimezone(task.createdAt, workspaceTimezone);
  }, [task.createdAt, workspaceTimezone]);

  const startDateKey = useMemo(() => {
    return task.startAt ? dateKeyInTimezone(task.startAt, workspaceTimezone) : createdDateKey;
  }, [task.startAt, createdDateKey, workspaceTimezone]);

  const ageDays = useMemo(() => {
    try {
      const startMs = new Date(startDateKey).getTime();
      const todayMs = new Date(todayKey).getTime();
      const diff = Math.floor((todayMs - startMs) / 86_400_000);
      return Math.max(1, diff + 1);
    } catch {
      return 1;
    }
  }, [startDateKey, todayKey]);

  const dueKey = taskPlannedDateKey(task, workspaceTimezone);
  const isDone = task.executionStatus === "completed";
  const isInProgress = task.executionStatus === "in_progress";
  const isCancelled = task.executionStatus === "cancelled";
  const planState = getTaskPlanState(task, workspaceTimezone, todayKey);
  const isOverdue = planState === "overdue";
  const deadlineInfo = analyzeTaskDeadline(task, workspaceTimezone, todayKey);
  const isUrgent = Boolean(deadlineInfo && isUrgentDeadline(deadlineInfo) && !isDone && !isCancelled);
  const taskName = template?.name ?? t(($) => $.taskRow.fallbackTask);

  // The one thing to know about this row, in words: a pressing date first,
  // then the priority when it is above normal.
  const attention =
    compact || isDone || isCancelled
      ? null
      : deadlineInfo && isUrgent
        ? { tone: deadlineInfo.urgency === "overdue" ? "danger" : "warning", label: formatDeadlineLabel(deadlineInfo, locale, calendarSystem, t) }
        : isOverdue
          ? { tone: "danger", label: t(($) => $.taskPlan.overdue) }
          : task.importance === "critical" || task.importance === "high"
            ? { tone: task.importance === "critical" ? "danger" : "warning", label: t(($) => $.badges.importance[task.importance]) }
            : null;

  // Counts of evidence
  const taskEvidenceCount = useMemo(
    () => evidence.filter((e) => e.taskInstanceId === task.id).length,
    [evidence, task.id],
  );

  // Reviews, notes and attachments summed across the workspace (App provides
  // them); outside a provider only the row's own evidence prop is known.
  const signals = useTaskSignals(task.id);
  const attachmentCount = signals ? Math.max(signals.attachmentCount, taskEvidenceCount) : taskEvidenceCount;
  const reviewCount = signals?.reviewCount ?? 0;
  const noteCount = signals?.noteCount ?? 0;
  const latestOutcome = signals?.latestReviewOutcome ?? null;
  const latestOutcomeLabel = latestOutcome === "approved"
    ? t(($) => $.drawer.outcomeApproved)
    : latestOutcome === "needs_follow_up"
      ? t(($) => $.drawer.outcomeFollowUp)
      : t(($) => $.drawer.outcomeRejected);
  const hasSignals = reviewCount > 0 || noteCount > 0 || attachmentCount > 0;

  // Coordinated Jira board stage: "open" | "in_progress" | "completed"
  const priorityColor = PRIORITY_COLOR_MAP[task.importance] || "var(--accent)";
  const labels = useMemo(() => getTaskLabels(task), [task]);



  const dueLabel = formatDayHeading(dueKey, locale, calendarSystem);
  const assigneeLabel = assignedPeople.length
    ? assignedPeople.map((person) => getPersonDisplayName(person)).join(", ")
    : t(($) => $.taskRow.unassigned);

  const dateTooltip = useMemo(() => {
    const parts: string[] = [`${t(($) => $.taskRow.dueColon)} ${dueLabel}`];
    if (deadlineInfo) {
      parts.push(formatDeadlineLabel(deadlineInfo, locale, calendarSystem, t));
    }
    parts.push(t(($) => $.taskRow.clickToViewAllDates));
    return parts.join(" · ");
  }, [dueLabel, deadlineInfo, locale, calendarSystem, t]);

  return (
    <>
      <li
        data-reorder-task-id={dragState ? task.id : undefined}
        onPointerDown={dragState?.onPointerDown}
        className={`task-sketch-card ${compact ? "is-compact" : ""} ${
          labels.length > 0 ? "has-label" : ""
        } task-card-plan-${planState} task-card-priority-${task.importance} ${
          task.outcomeVisibility === "non_observable" ? "is-non-observable" : "is-observable"
        } ${
          isDone ? "is-done" : ""
        } ${isInProgress ? "is-in-progress" : ""} ${
          deadlineInfo && deadlineInfo.urgency !== "settled"
            ? `has-deadline deadline-${deadlineInfo.urgency}`
            : ""
        } ${dragState ? "is-sortable" : ""} ${
          dragState?.dragStyle ? "is-dragging" : ""
        } ${dragState?.dropPosition ? `drop-${dragState.dropPosition}` : ""} ${
          menuOpen ? "is-menu-open" : ""
        }`}
        style={{
          borderInlineStartColor: priorityColor,
          ...dragState?.dragStyle,
        }}
      >
        {labels.length > 0 && (
          <div className="task-label-sidebar" aria-label={t(($) => $.taskRow.labelsAria)} style={{ "--label-color": labelDefinitions.find((label) => label.name === labels[0])?.color ?? "var(--accent)" } as CSSProperties}>
            <span className="task-label-sidebar-item" title={labels[0]}>{labels[0]}</span>
          </div>
        )}
        <div className="task-card-inner">
          {/* =========================================================================
              ROW 1: HEADER (TITLE, DAILY DOTS, PRIORITY, UNIFIED DATE ICON, ATTACHMENTS)
              ========================================================================= */}
          <div className="task-card-top-row">
            <div className="top-row-title-area">
              {/* Drag Handle */}
              {dragState && (
                <button
                  type="button"
                  data-drag-handle="true"
                  className="task-drag-grip task-reorder-handle"
                  aria-label={t(($) => $.schedule.keyboardReorderHint)}
                  aria-keyshortcuts="ArrowUp ArrowDown"
                  title={t(($) => $.schedule.keyboardReorderHint)}
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                    event.preventDefault();
                    const direction = event.key === "ArrowUp" ? "up" : "down";
                    if (direction === "up" && dragState.canMoveUp === false) return;
                    if (direction === "down" && dragState.canMoveDown === false) return;
                    dragState.onKeyboardMove?.(direction);
                  }}
                >
                  <GripVerticalIcon size={compact ? 12 : 14} />
                </button>
              )}

              {/* Task title (as entered at creation) */}
              <button
                type="button"
                data-no-drag="true"
                className="task-title-link"
                title={taskName}
                onClick={() => {
                  if (dragState?.suppressClickRef?.current) return;
                  onInspect(task, "overview");
                }}
              >
                <bdi className="task-title-text" dir="auto">{taskName}</bdi>
              </button>
            </div>

            {/* Top Row Badges & Meta Strip */}
            <div className="top-row-badges-area">
              {!compact && task.outcomeVisibility === "non_observable" && (
                <VisibilityBadge visibility={task.outcomeVisibility} />
              )}

              {/* Reviews, notes and attachments: each shows only when present
                  and opens the place where it lives */}
              {hasSignals && (
                <div
                  className="task-signals"
                  data-no-drag="true"
                  role="group"
                  aria-label={t(($) => $.taskRow.signalsAria)}
                >
                  {reviewCount > 0 && latestOutcome && (
                    <button
                      type="button"
                      data-no-drag="true"
                      className={`task-evidence-trigger-btn task-signal-chip tone-${REVIEW_OUTCOME_TONE[latestOutcome]}`}
                      onClick={() => onInspect(task, "quality")}
                      data-tooltip={t(($) => $.taskRow.reviewsTooltip, { count: reviewCount, outcome: latestOutcomeLabel })}
                      aria-label={t(($) => $.taskRow.reviewsAria, { count: reviewCount, outcome: latestOutcomeLabel })}
                    >
                      <StarIcon size={12} />
                      <span>{numFmt.format(reviewCount)}</span>
                    </button>
                  )}
                  {noteCount > 0 && (
                    <button
                      type="button"
                      data-no-drag="true"
                      className="task-evidence-trigger-btn task-signal-chip"
                      onClick={() => onInspect(task, "quality")}
                      data-tooltip={t(($) => $.taskRow.notesTooltip, { count: noteCount })}
                      aria-label={t(($) => $.taskRow.notesAria, { count: noteCount })}
                    >
                      <MessageSquareIcon size={12} />
                      <span>{numFmt.format(noteCount)}</span>
                    </button>
                  )}
                  {attachmentCount > 0 && (
                    <button
                      type="button"
                      data-no-drag="true"
                      className="task-evidence-trigger-btn task-signal-chip has-evidence"
                      onClick={() => {
                        // Files on the task open the quick viewer; files that only
                        // sit on its notes are shown in the drawer with those notes.
                        if (taskEvidenceCount > 0) setEvidenceModalOpen(true);
                        else onInspect(task, "evidence");
                      }}
                      data-tooltip={t(($) => $.taskRow.evidenceTooltipHas, { count: attachmentCount })}
                      aria-label={t(($) => $.taskRow.evidenceAriaHas, { count: attachmentCount })}
                    >
                      <PaperclipIcon size={12} />
                      <span>{numFmt.format(attachmentCount)}</span>
                    </button>
                  )}
                </div>
              )}

              {isCancelled && (
                <span
                  className="task-cancelled-badge"
                  data-tooltip={t(($) => $.badges.execution.cancelled)}
                  aria-label={t(($) => $.badges.execution.cancelled)}
                >
                  {t(($) => $.badges.execution.cancelled)}
                </span>
              )}

              {/* Compact mode drops the overflow menu: clicking the whole card does the same thing */}
              {attention && <span className={`task-attention is-${attention.tone}`}>{attention.label}</span>}

              {!compact && (
                <div className="task-more-menu-wrap" ref={menuRef}>
                  <button
                    type="button"
                    data-no-drag="true"
                    className={`task-more-btn ${menuOpen ? "is-open" : ""}`}
                    aria-label={t(($) => $.drawer.tabOverview)}
                    aria-expanded={menuOpen}
                    aria-haspopup="menu"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenuOpen((prev) => !prev);
                    }}
                  >
                    <MoreVerticalIcon size={15} />
                  </button>
                  {menuOpen && (
                    <div className="task-more-dropdown" role="menu" data-no-drag="true">
                      <button
                        type="button"
                        role="menuitem"
                        className={`task-more-dropdown-item ${
                          isUrgent ? "is-urgent" : ""
                        } ${isOverdue && !isDone ? "is-overdue" : ""}`}
                        title={dateTooltip}
                        onClick={(e) => {
                          e.stopPropagation();
                          setMenuOpen(false);
                          setDatesModalOpen(true);
                        }}
                      >
                        <CalendarIcon size={14} />
                        <span>{t(($) => $.taskDates.modalTitle)}</span>
                        {isUrgent && !isDone && (
                          <span className="task-more-item-dot" aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="task-more-dropdown-item"
                        onClick={(e) => {
                          e.stopPropagation();
                          setMenuOpen(false);
                          onInspect(task, "overview");
                        }}
                      >
                        <EyeIcon size={14} />
                        <span>{t(($) => $.drawer.tabOverview)}</span>
                      </button>
                      {dragState?.onKeyboardMove && (
                        <>
                          <div className="task-more-dropdown-divider" role="separator" />
                          <button
                            type="button"
                            role="menuitem"
                            className="task-more-dropdown-item"
                            disabled={dragState.canMoveUp === false}
                            onClick={(e) => {
                              e.stopPropagation();
                              setMenuOpen(false);
                              dragState.onKeyboardMove?.("up");
                            }}
                          >
                            <ChevronUpIcon size={14} />
                            <span>{t(($) => $.taskRow.moveUp)}</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="task-more-dropdown-item"
                            disabled={dragState.canMoveDown === false}
                            onClick={(e) => {
                              e.stopPropagation();
                              setMenuOpen(false);
                              dragState.onKeyboardMove?.("down");
                            }}
                          >
                            <ChevronDownIcon size={14} />
                            <span>{t(($) => $.taskRow.moveDown)}</span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* ROW 2: STATUS & ASSIGNEES */}
          <div className="task-card-bottom-row">
            <div className="task-pipeline-area">
              <TaskStatusPipeline
                task={task}
                linkedJira={linkedJira}
                compact={compact}
              />
            </div>

            {/* RIGHT SIDE: ASSIGNED PEOPLE AVATARS */}
            <div
              className="task-card-assignees"
              aria-label={assigneeLabel}
            >
              {assignedPeople.length > 0 ? (
                <div className="overlapping-avatars-cluster">
                  {assignedPeople.map((person, index) => (
                    <div
                      key={person.id}
                      className="avatar-cluster-item"
                      style={{
                        zIndex: assignedPeople.length - index,
                        marginInlineStart: index === 0 ? 0 : "-8px",
                      }}
                    >
                      <PersonAvatar
                        person={person}
                        teams={teams}
                        size={compact ? 20 : 28}
                        showTooltip={true}
                      />
                    </div>
                  ))}
                </div>
              ) : !compact ? (
                <span
                  className="unassigned-chip"
                  data-tooltip={t(($) => $.taskRow.unassigned)}
                  aria-label={t(($) => $.taskRow.unassigned)}
                >
                  {t(($) => $.taskRow.unassigned)}
                </span>
              ) : null}
            </div>
          </div>
        </div>
        {!isDone && !isCancelled && ageDays > 1 && (
          <span
            className="task-age-watermark"
            title={t(($) => $.taskRow.ageDaysTitle, { days: ageDays, fromDate: formatDayHeading(startDateKey, locale, calendarSystem) })}
            aria-label={t(($) => $.taskRow.ageDaysAria, { days: ageDays })}
          >
            {t(($) => $.taskRow.d, { ageDays })}
          </span>
        )}
      </li>

      {/* Task Dates Modal */}
      {datesModalOpen && (
        <TaskDatesModal
          isOpen={datesModalOpen}
          onClose={() => setDatesModalOpen(false)}
          task={task}
          taskName={taskName}
          workspaceId={task.workspaceId}
          workspaceTimezone={workspaceTimezone}
          todayKey={todayKey}
          linkedJira={linkedJira}
          onPostpone={onPostpone}
          onSetExecutionStatus={onSetExecutionStatus}
          onTaskUpdated={onTaskUpdated}
        />
      )}

      {/* Task Evidence & Attachments Modal */}
      {evidenceModalOpen && (
        <TaskEvidenceModal
          isOpen={evidenceModalOpen}
          onClose={() => setEvidenceModalOpen(false)}
          task={task}
          taskName={taskName}
          workspaceId={task.workspaceId}
          evidence={evidence}
          onEvidenceCreated={onEvidenceCreated}
        />
      )}
    </>
  );
}
