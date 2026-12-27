import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { CreateTaskOnResolveInput, ImportanceLevel, Person } from "../../lib/tauri";
import { followUpPriorityToImportance } from "../../lib/followups";
import { formatCommandError, localDateTimeToIso, modKeyLabel, toLocalDateTimeInput } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { AssigneePicker } from "../shared/AssigneePicker";
import { DatePicker } from "../shared/DatePicker";
import { PrioritySelect } from "../shared/PrioritySelect";
import { CheckCircleIcon, CheckIcon, PlusIcon } from "../shared/Icons";
import { FollowUpModalShell } from "./FollowUpModalShell";

export interface ResolveFollowUpModalProps {
  isOpen: boolean;
  mode?: "resolve" | "create_task_only";
  title: string;
  subtitle?: string;
  confirmLabel?: string;
  isAction?: boolean;
  defaultCreateTask?: boolean;
  /** The summary from before, when a completed follow-up was opened again. */
  initialNotes?: string;
  initialTaskTitle?: string;
  initialTaskDescription?: string;
  initialPriority?: string;
  people?: Person[];
  onClose: () => void;
  onConfirm: (
    resolutionNotes: string,
    createTaskData?: CreateTaskOnResolveInput | null,
  ) => Promise<void>;
  onCreateTaskOnly?: (taskData: CreateTaskOnResolveInput) => Promise<void>;
}

function defaultTaskDueAtInput(): string {
  const d = new Date();
  d.setDate(d.getDate() + 2);
  d.setHours(17, 0, 0, 0);
  return toLocalDateTimeInput(d);
}

export function ResolveFollowUpModal({
  isOpen,
  mode = "resolve",
  title,
  subtitle,
  confirmLabel,
  isAction = false,
  defaultCreateTask = false,
  initialNotes = "",
  initialTaskTitle = "",
  initialTaskDescription = "",
  initialPriority = "medium",
  people = [],
  onClose,
  onConfirm,
  onCreateTaskOnly,
}: ResolveFollowUpModalProps) {
  const { t } = useI18n();
  const modKey = useMemo(() => modKeyLabel(), []);
  const formRef = useRef<HTMLFormElement>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);
  const taskTitleRef = useRef<HTMLInputElement>(null);

  const isCreateOnly = mode === "create_task_only";

  const [notes, setNotes] = useState("");
  const [shouldCreateTask, setShouldCreateTask] = useState(defaultCreateTask || isCreateOnly);
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskDescription, setNewTaskDescription] = useState("");
  const [newTaskImportance, setNewTaskImportance] = useState<ImportanceLevel>("medium");
  const [startDueAt, setStartDueAt] = useState(defaultTaskDueAtInput);
  const [newTaskDueAt, setNewTaskDueAt] = useState(startDueAt);
  const [newTaskAssigneeId, setNewTaskAssigneeId] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startTaskTitle = initialTaskTitle
    ? t(($) => $.followupsHub.createTaskDefaultPrefix, { title: initialTaskTitle })
    : "";
  useEffect(() => {
    if (!isOpen) return;
    setNotes(initialNotes);
    setShouldCreateTask(defaultCreateTask || mode === "create_task_only");
    setNewTaskTitle(startTaskTitle);
    setNewTaskDescription(initialTaskDescription || "");
    setNewTaskImportance(followUpPriorityToImportance(initialPriority));
    const due = defaultTaskDueAtInput();
    setStartDueAt(due);
    setNewTaskDueAt(due);
    setNewTaskAssigneeId("");
    setError(null);
    const timer = window.setTimeout(() => {
      if (mode === "create_task_only") {
        taskTitleRef.current?.focus();
      } else {
        notesRef.current?.focus();
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [isOpen, mode, defaultCreateTask, initialNotes, startTaskTitle, initialTaskDescription, initialPriority]);

  if (!isOpen) return null;

  const canSubmit = isCreateOnly
    ? Boolean(newTaskTitle.trim()) && !isSubmitting
    : (isAction || Boolean(notes.trim())) && (!shouldCreateTask || Boolean(newTaskTitle.trim())) && !isSubmitting;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    if ((shouldCreateTask || isCreateOnly) && !newTaskTitle.trim()) {
      setError(t(($) => $.followupsHub.createTaskTitleRequiredError));
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      const taskData: CreateTaskOnResolveInput = {
        title: newTaskTitle.trim(),
        description: newTaskDescription.trim() || undefined,
        importance: newTaskImportance,
        dueAt: newTaskDueAt ? localDateTimeToIso(newTaskDueAt) : undefined,
        assigneePersonId: newTaskAssigneeId || undefined,
      };

      if (isCreateOnly && onCreateTaskOnly) {
        await onCreateTaskOnly(taskData);
      } else {
        await onConfirm(notes.trim(), shouldCreateTask ? taskData : null);
      }
      onClose();
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setIsSubmitting(false);
    }
  }

  const isDirty =
    notes !== initialNotes ||
    shouldCreateTask !== (defaultCreateTask || isCreateOnly) ||
    newTaskTitle !== startTaskTitle ||
    newTaskDescription !== (initialTaskDescription || "") ||
    newTaskImportance !== followUpPriorityToImportance(initialPriority) ||
    newTaskDueAt !== startDueAt ||
    newTaskAssigneeId !== "";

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
          disabled={!canSubmit}
          onClick={() => formRef.current?.requestSubmit()}
        >
          {isCreateOnly ? <PlusIcon size={14} /> : <CheckIcon size={14} />}
          <span>
            {isSubmitting
              ? t(($) => $.common.submitting)
              : confirmLabel || (isCreateOnly ? t(($) => $.common.createTask) : t(($) => $.followupsHub.completeWithNotes))}
          </span>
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
      titleId="resolve-modal-title"
      title={title}
      subtitle={subtitle}
      icon={isCreateOnly ? <PlusIcon size={18} /> : <CheckCircleIcon size={18} />}
      iconTone={isCreateOnly ? "accent" : "green"}
      size="lg"
      footer={footer}
      onSubmitShortcut={() => formRef.current?.requestSubmit()}
    >
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}

      <form ref={formRef} className="followup-modal-form" onSubmit={(e) => void handleSubmit(e)}>
        {!isCreateOnly && (
          <label className="drawer-prop-field">
            <span>
              {isAction
                ? t(($) => $.followupsHub.resolutionNotesOptionalLabel)
                : t(($) => $.followupsHub.resolutionNotesLabel)}
            </span>
            <textarea
              ref={notesRef}
              placeholder={t(($) => $.followupsHub.resolveNotesPlaceholder)}
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              required={!isAction}
            />
          </label>
        )}

        {(isAction || isCreateOnly) && (
          <div className="resulting-task-section-box">
            {!isCreateOnly && (
              <label className="resulting-task-toggle-card">
                <input
                  type="checkbox"
                  checked={shouldCreateTask}
                  onChange={(e) => setShouldCreateTask(e.target.checked)}
                />
                <div className="resulting-task-toggle-text">
                  <div className="resulting-task-toggle-title">
                    <PlusIcon size={14} className="tone-accent" />
                    <span>{t(($) => $.followupsHub.createTaskCheckbox)}</span>
                  </div>
                  <span className="resulting-task-toggle-hint muted">
                    {t(($) => $.followupsHub.createTaskCheckboxHint)}
                  </span>
                </div>
              </label>
            )}

            {(shouldCreateTask || isCreateOnly) && (
              <div className={`resulting-task-fields-grid ${!isCreateOnly ? "has-divider" : ""}`}>
                <label className="drawer-prop-field">
                  <span>{t(($) => $.followupsHub.createTaskTitleLabel)}</span>
                  <input
                    ref={taskTitleRef}
                    type="text"
                    value={newTaskTitle}
                    onChange={(e) => setNewTaskTitle(e.target.value)}
                    placeholder={t(($) => $.followupsHub.createTaskTitlePlaceholder)}
                    required={shouldCreateTask || isCreateOnly}
                  />
                </label>

                <div className="form-row-two-col">
                  <div className="drawer-prop-field">
                    <span>{t(($) => $.followupsHub.createTaskImportanceLabel)}</span>
                    <PrioritySelect
                      variant="dropdown"
                      compact
                      value={newTaskImportance}
                      onChange={(level) => setNewTaskImportance(level)}
                      ariaLabel={t(($) => $.followupsHub.createTaskImportanceLabel)}
                    />
                  </div>

                  <div className="drawer-prop-field">
                    <span>{t(($) => $.followupsHub.createTaskDueLabel)}</span>
                    <DatePicker
                      mode="datetime"
                      value={newTaskDueAt}
                      onChange={setNewTaskDueAt}
                      ariaLabel={t(($) => $.followupsHub.createTaskDueLabel)}
                    />
                  </div>
                </div>

                {people.length > 0 && (
                  <div className="form-row-single">
                    <AssigneePicker
                      people={people}
                      value={newTaskAssigneeId ? [newTaskAssigneeId] : []}
                      onChange={(ids) => setNewTaskAssigneeId(ids[0] ?? "")}
                      label={t(($) => $.followupsHub.createTaskAssigneeLabel)}
                      compact
                      multiple={false}
                    />
                  </div>
                )}

                <label className="drawer-prop-field">
                  <span>{t(($) => $.common.description)}</span>
                  <textarea
                    rows={2}
                    value={newTaskDescription}
                    onChange={(e) => setNewTaskDescription(e.target.value)}
                    placeholder={t(($) => $.followupsHub.createTaskDescPlaceholder)}
                  />
                </label>
              </div>
            )}
          </div>
        )}
      </form>
    </FollowUpModalShell>
  );
}
