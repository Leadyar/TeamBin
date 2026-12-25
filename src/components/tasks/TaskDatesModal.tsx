import { useEffect, useMemo, useState } from "react";
import {
  postponeTask,
  setTaskExecutionStatus,
  updateTaskMeta,
  type TaskInstance,
} from "../../lib/tauri";
import { type TaskJiraLink } from "../../lib/tauri/jira";
import {
  dateKeyInTimezone,
  dateKeyToDueIso,
  formatCommandError,
  formatInWorkspaceTimezone,
  localDateTimeToIso,
  toLocalDateTimeInput,
} from "../../lib/format";
import {
  analyzeCompletedDeadlinePerformance,
  analyzeTaskDeadline,
  isUrgentDeadline,
} from "../../lib/deadline";
import { formatDeadlineLabel } from "../shared/DeadlineChip";
import { CalendarIcon, JiraIcon, XIcon } from "../shared/Icons";
import { Modal } from "../shared/Modal";
import { intlLocale, useI18n } from "../../lib/i18n";
import { TaskDateCreationCard } from "./TaskDateCreationCard";
import { TaskDateStartCard } from "./TaskDateStartCard";
import { TaskDateDueCard } from "./TaskDateDueCard";
import { TaskDateDeadlineCard } from "./TaskDateDeadlineCard";
import { TaskDateCompletionCard } from "./TaskDateCompletionCard";

type TaskDatesModalProps = {
  isOpen: boolean;
  onClose: () => void;
  task: TaskInstance;
  taskName: string;
  workspaceId: string;
  workspaceTimezone: string;
  todayKey: string;
  linkedJira?: TaskJiraLink;
  onPostpone: (task: TaskInstance, newDueAtIso: string, reason: string) => Promise<void>;
  onSetExecutionStatus: (
    task: TaskInstance,
    status: TaskInstance["executionStatus"],
    completedAt?: string | null,
  ) => Promise<void>;
  onTaskUpdated?: (updated: TaskInstance) => void;
};

export function TaskDatesModal({
  isOpen,
  onClose,
  task,
  taskName,
  workspaceId,
  workspaceTimezone,
  todayKey,
  linkedJira,
  onPostpone,
  onSetExecutionStatus,
  onTaskUpdated,
}: TaskDatesModalProps) {
  const { locale, calendarSystem, t } = useI18n();
  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Created At Edit State
  const [customCreatedTime, setCustomCreatedTime] = useState(() =>
    task.createdAt ? toLocalDateTimeInput(new Date(task.createdAt)) : toLocalDateTimeInput(new Date()),
  );

  // Start Date Edit State
  const [customStartTime, setCustomStartTime] = useState(() =>
    task.startAt
      ? toLocalDateTimeInput(new Date(task.startAt))
      : toLocalDateTimeInput(new Date(task.createdAt)),
  );

  // Delivery / Due Date Edit State
  const dueKey = useMemo(
    () => dateKeyInTimezone(task.dueAt || task.createdAt, workspaceTimezone),
    [task.dueAt, task.createdAt, workspaceTimezone],
  );
  const [customDueDateKey, setCustomDueDateKey] = useState(dueKey);
  const [postponeReason, setPostponeReason] = useState("");

  // Deadline Edit State
  const deadlineKey = useMemo(
    () => (task.deadlineAt ? dateKeyInTimezone(task.deadlineAt, workspaceTimezone) : todayKey),
    [task.deadlineAt, workspaceTimezone, todayKey],
  );
  const [customDeadlineKey, setCustomDeadlineKey] = useState(deadlineKey);

  // Completion Date Edit State
  const [customCompletedTime, setCustomCompletedTime] = useState(() =>
    task.completedAt
      ? toLocalDateTimeInput(new Date(task.completedAt))
      : toLocalDateTimeInput(new Date()),
  );

  // Sync internal edit inputs whenever task changes
  useEffect(() => {
    setCustomCreatedTime(
      task.createdAt ? toLocalDateTimeInput(new Date(task.createdAt)) : toLocalDateTimeInput(new Date()),
    );
    setCustomStartTime(
      task.startAt
        ? toLocalDateTimeInput(new Date(task.startAt))
        : toLocalDateTimeInput(new Date(task.createdAt)),
    );
    setCustomDueDateKey(dateKeyInTimezone(task.dueAt || task.createdAt, workspaceTimezone));
    setCustomDeadlineKey(
      task.deadlineAt ? dateKeyInTimezone(task.deadlineAt, workspaceTimezone) : todayKey,
    );
    setCustomCompletedTime(
      task.completedAt
        ? toLocalDateTimeInput(new Date(task.completedAt))
        : toLocalDateTimeInput(new Date()),
    );
  }, [task, workspaceTimezone, todayKey]);

  // Formatted date values
  const createdFormatted = useMemo(() => {
    return formatInWorkspaceTimezone(task.createdAt, workspaceTimezone, locale, calendarSystem);
  }, [task.createdAt, workspaceTimezone, locale, calendarSystem]);

  const startFormatted = useMemo(() => {
    if (!task.startAt) return null;
    return formatInWorkspaceTimezone(task.startAt, workspaceTimezone, locale, calendarSystem);
  }, [task.startAt, workspaceTimezone, locale, calendarSystem]);

  const dueFormatted = useMemo(() => {
    if (!task.dueAt) return null;
    return formatInWorkspaceTimezone(task.dueAt, workspaceTimezone, locale, calendarSystem);
  }, [task.dueAt, workspaceTimezone, locale, calendarSystem]);

  const originalDueFormatted = useMemo(() => {
    if (!task.dueAt || task.dueAt === task.originalDueAt) return null;
    return formatInWorkspaceTimezone(task.originalDueAt, workspaceTimezone, locale, calendarSystem);
  }, [task.dueAt, task.originalDueAt, workspaceTimezone, locale, calendarSystem]);

  const deadlineFormatted = useMemo(() => {
    if (!task.deadlineAt) return null;
    return formatInWorkspaceTimezone(task.deadlineAt, workspaceTimezone, locale, calendarSystem);
  }, [task.deadlineAt, workspaceTimezone, locale, calendarSystem]);

  const completedFormatted = useMemo(() => {
    if (!task.completedAt) return null;
    return formatInWorkspaceTimezone(task.completedAt, workspaceTimezone, locale, calendarSystem);
  }, [task.completedAt, workspaceTimezone, locale, calendarSystem]);

  // Elapsed Days
  const createdDateKey = useMemo(
    () => dateKeyInTimezone(task.createdAt, workspaceTimezone),
    [task.createdAt, workspaceTimezone],
  );
  const startDateKey = useMemo(
    () => (task.startAt ? dateKeyInTimezone(task.startAt, workspaceTimezone) : createdDateKey),
    [task.startAt, createdDateKey, workspaceTimezone],
  );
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

  // Deadline analysis
  const deadlineInfo = useMemo(
    () => analyzeTaskDeadline(task, workspaceTimezone, todayKey),
    [task, workspaceTimezone, todayKey],
  );
  const deadlineLabel = useMemo(() => {
    if (!deadlineInfo) return null;
    return formatDeadlineLabel(deadlineInfo, locale, calendarSystem, t);
  }, [deadlineInfo, locale, calendarSystem, t]);

  const completedPerformance = useMemo(() => {
    return analyzeCompletedDeadlinePerformance(task, workspaceTimezone);
  }, [task, workspaceTimezone]);

  const isUrgent = Boolean(deadlineInfo && isUrgentDeadline(deadlineInfo));

  if (!isOpen) return null;

  // Actions
  async function handleApplyPostpone(targetKey: string, reasonText = "") {
    setBusy(true);
    setError(null);
    try {
      const iso = dateKeyToDueIso(targetKey, 17, 0);
      const updated = await postponeTask(workspaceId, task.id, iso, reasonText);
      await onPostpone(task, iso, reasonText);
      if (onTaskUpdated) onTaskUpdated(updated);
      setPostponeReason("");
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleClearDue() {
    setBusy(true);
    setError(null);
    try {
      const updated = await updateTaskMeta({
        workspaceId,
        taskId: task.id,
        clearDueAt: true,
      });
      if (onTaskUpdated) onTaskUpdated(updated);
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSetDeadline(targetKey: string | null) {
    setBusy(true);
    setError(null);
    try {
      if (targetKey) {
        const iso = dateKeyToDueIso(targetKey, 18, 0);
        const updated = await updateTaskMeta({
          workspaceId,
          taskId: task.id,
          deadlineAt: iso,
        });
        if (onTaskUpdated) onTaskUpdated(updated);
      } else {
        const updated = await updateTaskMeta({
          workspaceId,
          taskId: task.id,
          clearDeadline: true,
        });
        if (onTaskUpdated) onTaskUpdated(updated);
      }
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateCreatedDate(localTime: string) {
    setBusy(true);
    setError(null);
    try {
      const iso = localDateTimeToIso(localTime);
      const updated = await updateTaskMeta({
        workspaceId,
        taskId: task.id,
        createdAt: iso,
      });
      if (onTaskUpdated) onTaskUpdated(updated);
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateStartDate(localTime: string) {
    setBusy(true);
    setError(null);
    try {
      const iso = localDateTimeToIso(localTime);
      const updated = await updateTaskMeta({
        workspaceId,
        taskId: task.id,
        startAt: iso,
      });
      if (onTaskUpdated) onTaskUpdated(updated);
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateCompletedDate(localTime: string) {
    setBusy(true);
    setError(null);
    try {
      const iso = localDateTimeToIso(localTime);
      const updated = await setTaskExecutionStatus(workspaceId, task.id, "completed", iso);
      await onSetExecutionStatus(task, "completed", iso);
      if (onTaskUpdated) onTaskUpdated(updated);
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      className="task-dates-modal-card"
      title={
        <div className="modal-title-with-icon">
          <span className="modal-icon-badge" aria-hidden="true">
            <CalendarIcon size={18} />
          </span>
          <div>
            <h3 id="task-dates-modal-title">{t(($) => $.taskDates.modalTitle)}</h3>
            <p className="modal-subtitle" title={taskName}>
              {taskName}
            </p>
          </div>
        </div>
      }
    >
      {error && (
        <div className="team-error-banner" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="close-banner-btn"
            aria-label={t(($) => $.common.cancel)}
            onClick={() => setError(null)}
          >
            <XIcon size={14} />
          </button>
        </div>
      )}

      <div className="task-dates-content">
        {/* 1. Creation date */}
        <TaskDateCreationCard
          createdFormatted={createdFormatted}
          ageDays={ageDays}
          numFmt={numFmt}
          customCreatedTime={customCreatedTime}
          setCustomCreatedTime={setCustomCreatedTime}
          busy={busy}
          onUpdateCreatedDate={handleUpdateCreatedDate}
        />

        {/* 2. Start date */}
        <TaskDateStartCard
          startFormatted={startFormatted}
          startDateKey={startDateKey}
          locale={locale}
          calendarSystem={calendarSystem}
          startAt={task.startAt}
          customStartTime={customStartTime}
          setCustomStartTime={setCustomStartTime}
          busy={busy}
          onUpdateStartDate={handleUpdateStartDate}
        />

        {/* 3. Planned delivery / due date */}
        <TaskDateDueCard
          hasDueAt={Boolean(task.dueAt)}
          dueKey={dueKey}
          todayKey={todayKey}
          isCompleted={task.executionStatus === "completed"}
          dueFormatted={dueFormatted}
          originalDueFormatted={originalDueFormatted}
          customDueDateKey={customDueDateKey}
          setCustomDueDateKey={setCustomDueDateKey}
          postponeReason={postponeReason}
          setPostponeReason={setPostponeReason}
          busy={busy}
          onApplyPostpone={handleApplyPostpone}
          onClearDue={handleClearDue}
        />

        {/* 4. Hard deadline */}
        <TaskDateDeadlineCard
          task={task}
          deadlineFormatted={deadlineFormatted}
          deadlineLabel={deadlineLabel}
          deadlineInfo={deadlineInfo}
          isUrgent={isUrgent}
          customDeadlineKey={customDeadlineKey}
          setCustomDeadlineKey={setCustomDeadlineKey}
          busy={busy}
          onSetDeadline={handleSetDeadline}
        />

        {/* 5. Completion date */}
        <TaskDateCompletionCard
          task={task}
          locale={locale}
          numFmt={numFmt}
          completedFormatted={completedFormatted}
          completedPerformance={completedPerformance}
          customCompletedTime={customCompletedTime}
          setCustomCompletedTime={setCustomCompletedTime}
          busy={busy}
          onUpdateCompletedDate={handleUpdateCompletedDate}
        />

        {/* 6. Jira integration date (when linked to Jira) */}
        {linkedJira && (
          <div className="date-detail-card">
            <div className="date-card-head">
              <span className="date-card-icon icon-jira" aria-hidden="true">
                <JiraIcon size={16} />
              </span>
              <div className="date-card-titles">
                <strong className="date-type-title">{t(($) => $.taskDates.jiraSyncTitle)}</strong>
                <span className="date-value-text">
                  {t(($) => $.taskDates.jiraTicketStatus, { key: linkedJira.issueKey, status: linkedJira.issueStatus || t(($) => $.common.unspecified) })}
                </span>
                <span className="date-original-hint">
                  {t(($) => $.taskDates.jiraConnectedAt)} {formatInWorkspaceTimezone(linkedJira.createdAt, workspaceTimezone, locale, calendarSystem)}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* 7. Daily lifetime summary */}
        <div className="task-lifetime-summary">
          <span className="summary-title">{t(($) => $.taskDates.activeLifespan)}</span>
          <span className="summary-days-badge">
            {t(($) => $.taskDates.daysInProgress, { count: ageDays })}
          </span>
          <div className="summary-dots" aria-hidden="true">
            {Array.from({ length: Math.min(ageDays, 12) }).map((_, i) => (
              <span
                key={i}
                className={`daily-dot ${i === Math.min(ageDays, 12) - 1 ? "is-current" : "is-past"}`}
              />
            ))}
            {ageDays > 12 && (
              <span className="daily-dots-overflow">+{numFmt.format(ageDays - 12)}</span>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
