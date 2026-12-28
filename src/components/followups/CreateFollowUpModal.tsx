import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { FollowUpAction, Person } from "../../lib/tauri";
import { followUpPriorityToImportance } from "../../lib/followups";
import { formatCommandError, formatInWorkspaceTimezone, localDateTimeToIso, modKeyLabel, toLocalDateTimeInput } from "../../lib/format";
import { intlLocale, useI18n } from "../../lib/i18n";
import { AssigneePicker } from "../shared/AssigneePicker";
import { DatePicker } from "../shared/DatePicker";
import {
  AlertIcon,
  CheckIcon,
  ClockIcon,
  FlagIcon,
  LinkIcon,
  SearchIcon,
  UserIcon,
  UsersIcon,
  XIcon,
  ZapIcon,
} from "../shared/Icons";
import { FollowUpModalShell } from "./FollowUpModalShell";

export interface TaskSearchOption {
  id: string;
  title: string;
  importance?: string;
  executionStatus?: string;
  dueAt?: string;
}

export interface CreateFollowUpModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (data: {
    workspaceId: string;
    taskInstanceId?: string | null;
    title: string;
    description: string;
    ownerType: FollowUpAction["ownerType"];
    assigneePersonId?: string | null;
    dueAt: string;
    priority: FollowUpAction["priority"];
  }) => Promise<void>;
  workspaceId: string;
  workspaceTimezone?: string;
  tasks: TaskSearchOption[];
  initialTaskId?: string;
  initialTitle?: string;
  people: Person[];
}

function defaultDueAtInput(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(12, 0, 0, 0);
  return toLocalDateTimeInput(d);
}

const PRIORITY_OPTIONS: FollowUpAction["priority"][] = ["low", "medium", "high", "urgent"];

export function CreateFollowUpModal({
  isOpen,
  onClose,
  onSubmit,
  workspaceId,
  workspaceTimezone = "UTC",
  tasks,
  initialTaskId,
  initialTitle,
  people,
}: CreateFollowUpModalProps) {
  const { t, locale, calendarSystem } = useI18n();
  const modKey = useMemo(() => modKeyLabel(), []);
  const formRef = useRef<HTMLFormElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);

  const [linkMode, setLinkMode] = useState<"standalone" | "linked">(initialTaskId ? "linked" : "standalone");
  const [taskId, setTaskId] = useState<string>(initialTaskId || "");
  const [taskPickerOpen, setTaskPickerOpen] = useState(false);
  const [taskSearchQuery, setTaskSearchQuery] = useState("");
  const [taskFilter, setTaskFilter] = useState<"all" | "in_progress" | "pending" | "urgent">("all");

  const [title, setTitle] = useState(initialTitle || "");
  const [description, setDescription] = useState("");
  const [ownerType, setOwnerType] = useState<FollowUpAction["ownerType"]>("self");
  const [assigneeId, setAssigneeId] = useState("");
  const [priority, setPriority] = useState<FollowUpAction["priority"]>("medium");
  const [startDueAt, setStartDueAt] = useState(defaultDueAtInput);
  const [dueAt, setDueAt] = useState(startDueAt);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );

  // Reset form cleanly on each open
  useEffect(() => {
    if (!isOpen) return;
    setLinkMode(initialTaskId ? "linked" : "standalone");
    setTaskId(initialTaskId || "");
    setTaskPickerOpen(false);
    setTaskSearchQuery("");
    setTaskFilter("all");
    setTitle(initialTitle || "");
    setDescription("");
    setOwnerType("self");
    setAssigneeId("");
    setPriority("medium");
    const due = defaultDueAtInput();
    setStartDueAt(due);
    setDueAt(due);
    setError(null);
    const timer = window.setTimeout(() => titleInputRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [isOpen, initialTaskId, initialTitle]);

  const selectedTask = useMemo(
    () => tasks.find((tItem) => tItem.id === taskId) ?? null,
    [tasks, taskId],
  );

  const filteredTasks = useMemo(() => {
    const q = taskSearchQuery.trim().toLowerCase();
    return tasks.filter((tItem) => {
      if (taskFilter === "in_progress" && tItem.executionStatus !== "in_progress") return false;
      if (taskFilter === "pending" && tItem.executionStatus !== "pending") return false;
      if (
        taskFilter === "urgent" &&
        tItem.importance !== "urgent" &&
        tItem.importance !== "critical" &&
        tItem.importance !== "high"
      ) {
        return false;
      }
      if (q) {
        return (
          tItem.title.toLowerCase().includes(q) ||
          tItem.id.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [tasks, taskSearchQuery, taskFilter]);

  const MAX_DISPLAY = 30;
  const displayedTasks = useMemo(
    () => filteredTasks.slice(0, MAX_DISPLAY),
    [filteredTasks],
  );

  function getPriorityLabel(level: FollowUpAction["priority"]) {
    switch (level) {
      case "urgent":
        return t(($) => $.followupsHub.priorityUrgent);
      case "high":
        return t(($) => $.followupsHub.priorityHigh);
      case "medium":
        return t(($) => $.followupsHub.priorityMedium);
      default:
        return t(($) => $.followupsHub.priorityLow);
    }
  }

  function getStatusLabel(status?: string): string {
    switch (status) {
      case "in_progress":
        return t(($) => $.followupsHub.stageInProgress);
      case "ready_for_qa":
        return t(($) => $.badges.execution.ready_for_qa);
      case "ready_for_deploy":
        return t(($) => $.followupsHub.statusReadyTask);
      case "blocked":
        return t(($) => $.badges.execution.blocked);
      case "completed":
        return t(($) => $.followupsHub.stageCompleted);
      case "cancelled":
        return t(($) => $.followupsHub.stageCancelled);
      default:
        return t(($) => $.followupsHub.statusPendingTask);
    }
  }

  function getStatusTone(status?: string): "amber" | "green" | "blue" | "neutral" {
    switch (status) {
      case "in_progress":
        return "amber";
      case "completed":
        return "green";
      case "ready_for_qa":
      case "ready_for_deploy":
        return "blue";
      default:
        return "neutral";
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() || !dueAt || isSubmitting) return;
    if (ownerType === "person" && !assigneeId) {
      setError(t(($) => $.followupsHub.assigneeRequiredError));
      return;
    }
    setError(null);
    setIsSubmitting(true);
    try {
      await onSubmit({
        workspaceId,
        taskInstanceId: linkMode === "linked" && taskId ? taskId : null,
        title: title.trim(),
        description: description.trim(),
        ownerType,
        assigneePersonId: ownerType === "person" ? assigneeId : null,
        dueAt: localDateTimeToIso(dueAt),
        priority,
      });
      onClose();
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setIsSubmitting(false);
    }
  }

  const isDirty =
    title !== (initialTitle || "") ||
    description !== "" ||
    ownerType !== "self" ||
    assigneeId !== "" ||
    priority !== "medium" ||
    dueAt !== startDueAt ||
    taskId !== (initialTaskId || "");

  const footer = (
    <div className="followup-modal-footer-row">
      <span className="followup-shortcut-hint muted">
        <kbd>{modKey}</kbd> + <kbd>Enter</kbd> {t(($) => $.followupsHub.shortcutSubmitHint)}
      </span>
      <div className="followup-modal-footer-actions">
        <button
          type="button"
          className="btn-ghost"
          onClick={onClose}
          disabled={isSubmitting}
        >
          {t(($) => $.common.cancel)}
        </button>
        <button
          type="button"
          className="btn-primary"
          disabled={isSubmitting || !title.trim() || (ownerType === "person" && !assigneeId)}
          onClick={() => formRef.current?.requestSubmit()}
        >
          <CheckIcon size={14} />
          <span>{isSubmitting ? t(($) => $.common.submitting) : t(($) => $.followupsHub.save)}</span>
        </button>
      </div>
    </div>
  );

  return (
    <FollowUpModalShell
      isOpen={isOpen}
      onClose={onClose}
      busy={isSubmitting}
      isDirty={isDirty}
      titleId="create-followup-title"
      title={t(($) => $.followupsHub.newActionBtn)}
      subtitle={t(($) => $.followupsHub.subtitle)}
      icon={<FlagIcon size={18} />}
      iconTone="accent"
      footer={footer}
      onSubmitShortcut={() => formRef.current?.requestSubmit()}
    >
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}

      <form ref={formRef} className="followup-modal-form" onSubmit={(e) => void handleSubmit(e)}>
        {/* Primary Composer: Title + Optional Description */}
        <div className="followup-composer-box">
          <input
            ref={titleInputRef}
            type="text"
            className="followup-composer-title"
            placeholder={t(($) => $.followupsHub.titlePlaceholder)}
            aria-label={t(($) => $.drawer.followUpTitlePlaceholder)}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
          <textarea
            className="followup-composer-desc"
            placeholder={t(($) => $.followupsHub.descriptionPlaceholder)}
            aria-label={t(($) => $.followupsHub.descriptionOptionalLabel)}
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        {/* Priority Selector Pills */}
        <div className="followup-field-block">
          <span className="followup-field-label">{t(($) => $.common.priority)}</span>
          <div className="priority-select-pills" role="group" aria-label={t(($) => $.common.priority)}>
            {PRIORITY_OPTIONS.map((level) => {
              const imp = followUpPriorityToImportance(level);
              const isActive = priority === level;
              return (
                <button
                  key={level}
                  type="button"
                  className={`priority-select-pill priority-${imp} ${isActive ? "is-active" : ""}`}
                  aria-pressed={isActive}
                  onClick={() => setPriority(level)}
                >
                  <span className={`priority-dot priority-dot-${imp}`} aria-hidden="true" />
                  <span>{getPriorityLabel(level)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Owner + Due Date */}
        <div className="form-row-two-col">
          <div className="followup-field-block">
            <span className="followup-field-label">{t(($) => $.common.owner)}</span>
            <div className="followup-segmented-pair" role="group" aria-label={t(($) => $.common.owner)}>
              <button
                type="button"
                className={`followup-seg-btn ${ownerType === "self" ? "is-active" : ""}`}
                aria-pressed={ownerType === "self"}
                onClick={() => {
                  setOwnerType("self");
                  setAssigneeId("");
                }}
              >
                <UserIcon size={13} />
                <span>{t(($) => $.followupsHub.filterOwnerSelf)}</span>
              </button>
              <button
                type="button"
                className={`followup-seg-btn ${ownerType === "person" ? "is-active" : ""}`}
                aria-pressed={ownerType === "person"}
                onClick={() => setOwnerType("person")}
              >
                <UsersIcon size={13} />
                <span>{t(($) => $.followupsHub.filterOwnerTeam)}</span>
              </button>
            </div>
          </div>

          <div className="followup-field-block">
            <span className="followup-field-label">{t(($) => $.followupsHub.dueLabel)}</span>
            <DatePicker
              mode="datetime"
              value={dueAt}
              onChange={setDueAt}
              ariaLabel={t(($) => $.followupsHub.dueLabel)}
              workingHoursTimezone={workspaceTimezone}
            />
          </div>
        </div>

        {ownerType === "person" && (
          <div className="followup-field-block">
            <span className="followup-field-label">{t(($) => $.followupsHub.assigneeLabel)}</span>
            <AssigneePicker
              people={people}
              value={assigneeId ? [assigneeId] : []}
              onChange={(ids) => setAssigneeId(ids[0] ?? "")}
              label={t(($) => $.followupsHub.assigneeLabel)}
              compact
              multiple={false}
            />
          </div>
        )}

        {/* Progressive Disclosure: Optional Parent Task Link */}
        <div className="followup-link-section">
          <div className="followup-link-section-head">
            <span className="followup-field-label">{t(($) => $.followupsHub.linkTaskOptionalLabel)}</span>
            <div className="followup-segmented-pair is-compact" role="group" aria-label={t(($) => $.followupsHub.linkTaskOptionalLabel)}>
              <button
                type="button"
                className={`followup-seg-btn ${linkMode === "standalone" ? "is-active" : ""}`}
                aria-pressed={linkMode === "standalone"}
                onClick={() => {
                  setLinkMode("standalone");
                  setTaskId("");
                  setTaskPickerOpen(false);
                }}
              >
                <ZapIcon size={12} />
                <span>{t(($) => $.followupsHub.linkModeStandalone)}</span>
              </button>
              <button
                type="button"
                className={`followup-seg-btn ${linkMode === "linked" ? "is-active" : ""}`}
                aria-pressed={linkMode === "linked"}
                onClick={() => {
                  setLinkMode("linked");
                  if (!taskId) setTaskPickerOpen(true);
                }}
              >
                <LinkIcon size={12} />
                <span>{t(($) => $.followupsHub.linkModeLinked)}</span>
              </button>
            </div>
          </div>

          {linkMode === "linked" && selectedTask && !taskPickerOpen && (
            <div className="selected-task-summary-banner">
              <div className="selected-task-text">
                <LinkIcon size={13} className="tone-accent" />
                <strong className="selected-task-name">
                  <bdi dir="auto">{selectedTask.title}</bdi>
                </strong>
              </div>
              <div className="selected-task-banner-actions">
                <button
                  type="button"
                  className="btn-sm btn-ghost"
                  onClick={() => setTaskPickerOpen(true)}
                >
                  {t(($) => $.common.change)}
                </button>
                <button
                  type="button"
                  className="btn-sm btn-ghost"
                  onClick={() => {
                    setLinkMode("standalone");
                    setTaskId("");
                    setTaskPickerOpen(false);
                  }}
                >
                  {t(($) => $.followupsHub.unlinkTaskBtn)}
                </button>
              </div>
            </div>
          )}

          {linkMode === "linked" && (taskPickerOpen || !selectedTask) && (
            <div className="followup-inline-task-picker">
              <div className="task-picker-search-bar">
                <SearchIcon size={14} className="task-picker-search-icon" />
                <input
                  type="text"
                  className="task-picker-search-input"
                  placeholder={t(($) => $.followupsHub.searchTasksPlaceholder)}
                  aria-label={t(($) => $.followupsHub.searchTasksPlaceholder)}
                  value={taskSearchQuery}
                  onChange={(e) => setTaskSearchQuery(e.target.value)}
                />
                {taskSearchQuery && (
                  <button
                    type="button"
                    className="task-picker-search-clear"
                    onClick={() => setTaskSearchQuery("")}
                    aria-label={t(($) => $.common.clearSearch)}
                  >
                    <XIcon size={12} />
                  </button>
                )}
              </div>

              <div className="task-picker-filter-chips">
                {[
                  { id: "all" as const, label: `${t(($) => $.common.all)} (${numFmt.format(tasks.length)})` },
                  { id: "in_progress" as const, label: t(($) => $.followupsHub.filterActiveTasks) },
                  { id: "pending" as const, label: t(($) => $.followupsHub.filterPendingTasks) },
                  { id: "urgent" as const, label: t(($) => $.followupsHub.filterUrgentTasks) },
                ].map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    className={`task-picker-chip ${taskFilter === chip.id ? "active" : ""}`}
                    aria-pressed={taskFilter === chip.id}
                    onClick={() => setTaskFilter(chip.id)}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>

              <div className="task-picker-count-row">
                <span className="muted font-tabular">
                  {t(($) => $.followupsHub.showingTasksCount, { shown: displayedTasks.length, total: filteredTasks.length })}
                </span>
                {filteredTasks.length > MAX_DISPLAY && (
                  <span className="muted sub-hint">{t(($) => $.followupsHub.searchNarrowHint)}</span>
                )}
              </div>

              <div className="task-picker-scroll-list">
                {displayedTasks.length === 0 ? (
                  <div className="task-picker-empty">
                    <AlertIcon size={20} className="muted" />
                    <p className="muted">{t(($) => $.followupsHub.searchTasksEmpty)}</p>
                  </div>
                ) : (
                  displayedTasks.map((tItem) => {
                    const isSelected = tItem.id === taskId;
                    return (
                      <button
                        key={tItem.id}
                        type="button"
                        className={`task-picker-card ${isSelected ? "is-selected" : ""}`}
                        aria-pressed={isSelected}
                        onClick={() => {
                          setTaskId(tItem.id);
                          setTaskPickerOpen(false);
                        }}
                      >
                        <span className={`custom-radio-circle ${isSelected ? "checked" : ""}`} aria-hidden="true">
                          {isSelected && <CheckIcon size={10} />}
                        </span>
                        <span className="task-picker-card-info">
                          <span className="task-picker-card-title">
                            <bdi dir="auto">{tItem.title}</bdi>
                          </span>
                          <span className="task-picker-card-meta">
                            {tItem.executionStatus && (
                              <span className={`task-badge tone-${getStatusTone(tItem.executionStatus)}`}>
                                {getStatusLabel(tItem.executionStatus)}
                              </span>
                            )}
                            {tItem.importance && (
                              <span className="task-due-date muted">
                                {t(($) => $.badges.importance[followUpPriorityToImportance(tItem.importance)])}
                              </span>
                            )}
                            {tItem.dueAt && (
                              <span className="task-due-date muted">
                                <ClockIcon size={11} />
                                <span>
                                  {formatInWorkspaceTimezone(
                                    tItem.dueAt,
                                    workspaceTimezone,
                                    locale,
                                    calendarSystem,
                                  )}
                                </span>
                              </span>
                            )}
                          </span>
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      </form>
    </FollowUpModalShell>
  );
}
