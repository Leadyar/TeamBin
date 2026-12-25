import { useEffect, useState } from "react";
import {
  type ImportanceLevel,
  type OutcomeVisibility,
  type Person,
  type TaskInstance,
  type TaskLabel,
  type Team,
  getTaskAssigneeIds,
  getTaskLabels,
} from "../../lib/tauri";
import {
  dateKeyInTimezone,
  formatDurationHuman,
  formatInWorkspaceTimezone,
  localDateTimeToIso,
  toLocalDateTimeInput,
} from "../../lib/format";
import { useI18n, type CalendarSystem } from "../../lib/i18n";
import { AssigneePicker } from "../shared/AssigneePicker";
import { DatePicker } from "../shared/DatePicker";
import { DeadlineChip } from "../shared/DeadlineChip";
import { LabelPicker } from "../shared/LabelPicker";
import { PrioritySelect } from "../shared/PrioritySelect";
import {
  CalendarIcon,
  CheckIcon,
  ClockIcon,
  EditIcon,
  EyeIcon,
  EyeOffIcon,
  FlagIcon,
  HistoryIcon,
  SlidersIcon,
  XIcon,
} from "../shared/Icons";

export interface TaskPropertiesSidebarProps {
  task: TaskInstance;
  workspaceTimezone: string;
  locale: string;
  calendarSystem: CalendarSystem;
  people: Person[];
  teams?: Team[];
  taskLabels: TaskLabel[];
  onMetaUpdate: (patch: {
    createdAt?: string;
    assigneeIds?: string[];
    labels?: string[];
    importance?: ImportanceLevel;
    outcomeVisibility?: OutcomeVisibility;
    clearDeadline?: boolean;
    clearDueAt?: boolean;
  }) => Promise<boolean>;
  onOpenReschedule: () => void;
  onOpenDeadline: () => void;
}

/**
 * Persistent properties & schedule inspector sidebar for the task detail modal.
 * Renders Linear/Notion-style key-value property rows on desktop and stacks
 * cleanly below the main content on narrow viewports.
 */
export function TaskPropertiesSidebar({
  task,
  workspaceTimezone,
  locale,
  calendarSystem,
  people,
  teams = [],
  taskLabels,
  onMetaUpdate,
  onOpenReschedule,
  onOpenDeadline,
}: TaskPropertiesSidebarProps) {
  const { t } = useI18n();

  const [isEditingCreatedAt, setIsEditingCreatedAt] = useState(false);
  const [createdAtDraft, setCreatedAtDraft] = useState(() =>
    toLocalDateTimeInput(new Date(task.createdAt)),
  );
  const [isSavingCreatedAt, setIsSavingCreatedAt] = useState(false);

  useEffect(() => {
    setIsEditingCreatedAt(false);
    setCreatedAtDraft(toLocalDateTimeInput(new Date(task.createdAt)));
  }, [task.id, task.createdAt]);

  const isRescheduled = Boolean(
    task.dueAt && task.originalDueAt && task.originalDueAt !== task.dueAt,
  );
  const todayKey = dateKeyInTimezone(new Date().toISOString(), workspaceTimezone);

  async function handleSaveCreatedAt() {
    if (!createdAtDraft || isSavingCreatedAt) return;
    setIsSavingCreatedAt(true);
    const saved = await onMetaUpdate({ createdAt: localDateTimeToIso(createdAtDraft) });
    if (saved) setIsEditingCreatedAt(false);
    setIsSavingCreatedAt(false);
  }

  return (
    <aside className="drawer-sidebar" aria-label={t(($) => $.drawer.moreOptionsHeading)}>
      {/* Properties Group */}
      <section className="drawer-sidebar-section">
        <div className="drawer-sidebar-section-head">
          <SlidersIcon size={12} />
          <span>{t(($) => $.drawer.moreOptionsHeading)}</span>
        </div>

        <div className="drawer-prop-list">
          {/* Assignee */}
          <div className="drawer-prop-row">
            <span className="drawer-prop-key">{t(($) => $.drawer.assignee)}</span>
            <div className="drawer-prop-val">
              <AssigneePicker
                people={people}
                teams={teams}
                value={getTaskAssigneeIds(task)}
                onChange={(ids) => void onMetaUpdate({ assigneeIds: ids })}
                label={t(($) => $.drawer.unassigned)}
                compact
              />
            </div>
          </div>

          {/* Priority / Importance */}
          <div className="drawer-prop-row drawer-prop-row-stacked">
            <span className="drawer-prop-key">{t(($) => $.common.priority)}</span>
            <PrioritySelect
              variant="pills"
              compact
              value={task.importance}
              onChange={(importance) => void onMetaUpdate({ importance })}
              ariaLabel={t(($) => $.common.priority)}
            />
          </div>

          {/* Outcome Visibility */}
          <div className="drawer-prop-row drawer-prop-row-stacked">
            <span className="drawer-prop-key">{t(($) => $.drawer.visibility)}</span>
            <div className="drawer-visibility-toggle" role="group" aria-label={t(($) => $.drawer.visibility)}>
              <button
                type="button"
                className={`drawer-visibility-btn ${
                  task.outcomeVisibility === "observable" ? "active" : ""
                }`}
                aria-pressed={task.outcomeVisibility === "observable"}
                onClick={() => void onMetaUpdate({ outcomeVisibility: "observable" })}
              >
                <EyeIcon size={12} />
                <span>{t(($) => $.quickCapture.observableResult)}</span>
              </button>
              <button
                type="button"
                className={`drawer-visibility-btn ${
                  task.outcomeVisibility === "non_observable" ? "active" : ""
                }`}
                aria-pressed={task.outcomeVisibility === "non_observable"}
                onClick={() => void onMetaUpdate({ outcomeVisibility: "non_observable" })}
              >
                <EyeOffIcon size={12} />
                <span>{t(($) => $.quickCapture.nonObservableResult)}</span>
              </button>
            </div>
          </div>

          {/* Labels */}
          <div className="drawer-prop-row drawer-prop-row-stacked">
            <span className="drawer-prop-key">{t(($) => $.drawer.labels)}</span>
            <div className="drawer-prop-val-full">
              <LabelPicker
                compact
                value={getTaskLabels(task)[0] ?? ""}
                onChange={(label) => {
                  const labels = label.trim() ? [label.trim()] : [];
                  void onMetaUpdate({ labels });
                }}
                taskLabels={taskLabels}
                placeholder={t(($) => $.drawer.labelsPlaceholder)}
                ariaLabel={t(($) => $.drawer.labels)}
              />
              <small className="drawer-sidebar-hint">{t(($) => $.drawer.labelsHint)}</small>
            </div>
          </div>
        </div>
      </section>

      {/* Schedule & Dates Group */}
      <section className="drawer-sidebar-section">
        <div className="drawer-sidebar-section-head">
          <CalendarIcon size={12} />
          <span>{t(($) => $.common.plannedDate)}</span>
          <small className="drawer-sidebar-tz">{workspaceTimezone}</small>
        </div>

        <div className="drawer-prop-list">
          {/* Due Date */}
          <div className="drawer-date-block">
            <div className="drawer-date-block-head">
              <span className="drawer-prop-key">
                <CalendarIcon size={11} />
                {t(($) => $.common.plannedDate)}
              </span>
              <div className="drawer-date-block-actions">
                {task.dueAt && (
                  <button
                    type="button"
                    className="drawer-date-edit"
                    onClick={() => void onMetaUpdate({ clearDueAt: true })}
                    title={t(($) => $.taskDates.removeDue)}
                    aria-label={t(($) => $.taskDates.removeDue)}
                  >
                    <XIcon size={12} />
                  </button>
                )}
                <button
                  type="button"
                  className="drawer-date-edit"
                  onClick={onOpenReschedule}
                  title={t(($) => $.drawer.postponeHeading)}
                  aria-label={t(($) => $.drawer.postponeHeading)}
                >
                  <EditIcon size={12} />
                </button>
              </div>
            </div>
            {task.dueAt ? (
              <time className="drawer-date-value" dateTime={task.dueAt}>
                {formatInWorkspaceTimezone(task.dueAt, workspaceTimezone, locale, calendarSystem)}
              </time>
            ) : (
              <span className="drawer-date-value muted">{t(($) => $.taskDates.noDueSet)}</span>
            )}
            {isRescheduled && (
              <span className="drawer-date-note">
                <HistoryIcon size={11} />
                <span>
                  {formatInWorkspaceTimezone(
                    task.originalDueAt,
                    workspaceTimezone,
                    locale,
                    calendarSystem,
                  )}
                </span>
              </span>
            )}
          </div>

          {/* Hard Deadline */}
          <div className="drawer-date-block">
            <div className="drawer-date-block-head">
              <span className="drawer-prop-key">
                <FlagIcon size={11} />
                {t(($) => $.common.hardDeadline)}
              </span>
              <div className="drawer-date-block-actions">
                {task.deadlineAt && (
                  <button
                    type="button"
                    className="drawer-date-edit"
                    onClick={() => void onMetaUpdate({ clearDeadline: true })}
                    title={t(($) => $.deadline.clearDeadline)}
                    aria-label={t(($) => $.deadline.clearDeadline)}
                  >
                    <XIcon size={12} />
                  </button>
                )}
                <button
                  type="button"
                  className="drawer-date-edit"
                  onClick={onOpenDeadline}
                  title={task.deadlineAt ? t(($) => $.deadline.label) : t(($) => $.deadline.addDeadline)}
                  aria-label={task.deadlineAt ? t(($) => $.deadline.label) : t(($) => $.deadline.addDeadline)}
                >
                  <EditIcon size={12} />
                </button>
              </div>
            </div>
            {task.deadlineAt ? (
              <div className="drawer-deadline-chip-wrap">
                <DeadlineChip
                  task={task}
                  workspaceTimezone={workspaceTimezone}
                  todayKey={todayKey}
                />
              </div>
            ) : (
              <span className="drawer-date-value muted">{t(($) => $.deadline.noDeadline)}</span>
            )}
          </div>

          {/* Created At */}
          <div className="drawer-date-block">
            <div className="drawer-date-block-head">
              <span className="drawer-prop-key">
                <ClockIcon size={11} />
                {t(($) => $.drawer.createdAt)}
              </span>
              {!isEditingCreatedAt && (
                <button
                  type="button"
                  className="drawer-date-edit"
                  onClick={() => {
                    setCreatedAtDraft(toLocalDateTimeInput(new Date(task.createdAt)));
                    setIsEditingCreatedAt(true);
                  }}
                  title={t(($) => $.drawer.editCreatedAt)}
                  aria-label={t(($) => $.drawer.editCreatedAt)}
                >
                  <EditIcon size={12} />
                </button>
              )}
            </div>
            {!isEditingCreatedAt ? (
              <time className="drawer-date-value" dateTime={task.createdAt}>
                {formatInWorkspaceTimezone(
                  task.createdAt,
                  workspaceTimezone,
                  locale,
                  calendarSystem,
                )}
              </time>
            ) : (
              <form
                className="drawer-created-at-edit-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void handleSaveCreatedAt();
                }}
              >
                <DatePicker
                  mode="datetime"
                  value={createdAtDraft}
                  onChange={setCreatedAtDraft}
                  className="drawer-created-at-picker"
                  ariaLabel={t(($) => $.drawer.createdAt)}
                  workingHoursTimezone={workspaceTimezone}
                  disabled={isSavingCreatedAt}
                />
                <div className="drawer-summary-edit-actions">
                  <button
                    type="submit"
                    className="btn-primary btn-sm"
                    disabled={isSavingCreatedAt || !createdAtDraft}
                  >
                    <CheckIcon size={12} />
                    <span>{t(($) => $.drawer.saveCreatedAt)}</span>
                  </button>
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() => {
                      setCreatedAtDraft(toLocalDateTimeInput(new Date(task.createdAt)));
                      setIsEditingCreatedAt(false);
                    }}
                    disabled={isSavingCreatedAt}
                  >
                    {t(($) => $.common.cancel)}
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Work Duration (when completed) */}
          {task.completedAt && (task.startAt || task.createdAt) && (
            <div className="drawer-date-block drawer-duration-block">
              <div className="drawer-date-block-head">
                <span className="drawer-prop-key">
                  <ClockIcon size={11} />
                  {t(($) => $.drawer.workDuration)}
                </span>
              </div>
              <span className="drawer-duration-value">
                {formatDurationHuman(task.startAt || task.createdAt, task.completedAt, locale) ||
                  "< 1m"}
              </span>
            </div>
          )}
        </div>
      </section>
    </aside>
  );
}
