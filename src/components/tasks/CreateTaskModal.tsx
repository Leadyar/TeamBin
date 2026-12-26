import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type {
  ChecklistTemplate,
  ImportanceLevel,
  OutcomeVisibility,
  Person,
  QuickCreatedTask,
  TaskLabel,
  TaskTemplate,
  Team,
} from "../../lib/tauri";
import type { JiraIssueForTask, JiraIssueRecord, TaskJiraLink } from "../../lib/tauri/jira";
import { quickCreateTask } from "../../lib/tauri";
import { createTaskJiraLink, jiraGetIssueForTask, listJiraIssues } from "../../lib/tauri/jira";
import {
  addDaysToDateKey,
  dateKeyInTimezone,
  dateKeyToDueIso,
  formatCommandError,
  localDateTimeToIso,
  modKeyLabel,
  toLocalDateTimeInput,
} from "../../lib/format";
import { DatePicker } from "../shared/DatePicker";
import { LabelPicker } from "../shared/LabelPicker";
import { PrioritySelect } from "../shared/PrioritySelect";
import { CreateTaskJiraSection } from "./CreateTaskJiraSection";
import { CreateTaskTimingSection } from "./CreateTaskTimingSection";
import { AssigneePicker } from "../shared/AssigneePicker";
import { RichDescriptionEditor } from "../shared/RichDescription";
import { classifyJiraStatus } from "../../lib/taskBoard";
import {
  AlertIcon,
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  CodeIcon,
  ExecutionStatusIcon,
  EyeIcon,
  EyeOffIcon,
  FileTextIcon,
  FlagIcon,
  JiraIcon,
  PlusIcon,
  SlidersIcon,
  XIcon,
} from "../shared/Icons";
import { useI18n } from "../../lib/i18n";

export type CreateTaskModalProps = {
  isOpen?: boolean;
  onClose: () => void;
  workspaceId: string;
  workspaceName?: string;
  workspaceTimezone?: string;
  people: Person[];
  teams?: Team[];
  /** My team (Settings → General); the assignee list opens on it. */
  myTeamId?: string | null;
  taskTemplates?: TaskTemplate[];
  checklistTemplates?: ChecklistTemplate[];
  defaultDateKey: string;
  variant?: "default" | "tray";
  initialJiraIssue?: (
    Pick<JiraIssueRecord, "connectionId" | "issueKey" | "summary" | "status"> &
    Partial<Pick<JiraIssueRecord, "id" | "description" | "createdAt" | "jiraIssueId">>
  ) | null;
  onTaskJiraLinkCreated?: (link: TaskJiraLink) => void;
  onTaskCreated: (created: QuickCreatedTask) => void;
  taskLabels?: TaskLabel[];
};

type InitialExecutionStatus = "pending" | "in_progress" | "ready_for_deploy" | "completed";

const INITIAL_STATUS_OPTIONS: Array<{
  id: InitialExecutionStatus;
  toneClass: string;
}> = [
  { id: "pending", toneClass: "status-pending" },
  { id: "in_progress", toneClass: "status-progress" },
  { id: "ready_for_deploy", toneClass: "status-ready-for-deploy" },
  { id: "completed", toneClass: "status-completed" },
];

const INNER_POPOVER_SELECTOR =
  ".datepicker-popover, .label-picker-popover, .assignee-picker-menu, .priority-select-menu, .rich-code-menu-dropdown";

function hasRichFormatting(text: string): boolean {
  return /```|\{code|\[[^\]]+\]\(https?:\/\//.test(text);
}

export function CreateTaskModal({
  isOpen = true,
  onClose,
  workspaceId,
  workspaceName,
  workspaceTimezone,
  people,
  teams = [],
  myTeamId,
  taskTemplates: _taskTemplates = [],
  checklistTemplates = [],
  defaultDateKey,
  variant = "default",
  initialJiraIssue,
  onTaskJiraLinkCreated,
  onTaskCreated,
  taskLabels = [],
}: CreateTaskModalProps) {
  const { dir, t } = useI18n();
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const descRef = useRef<HTMLTextAreaElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const resolvedTimezone = useMemo(
    () => workspaceTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Tehran",
    [workspaceTimezone],
  );
  const todayKey = useMemo(
    () => dateKeyInTimezone(new Date().toISOString(), resolvedTimezone),
    [resolvedTimezone],
  );
  const tomorrowKey = useMemo(() => addDaysToDateKey(todayKey, 1), [todayKey]);
  const shortcutModKey = useMemo(() => modKeyLabel(), []);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [richDescMode, setRichDescMode] = useState(false);
  const [selectedAssigneeIds, setSelectedAssigneeIds] = useState<string[]>([]);
  const [selectedLabel, setSelectedLabel] = useState("");
  const [dueDateKey, setDueDateKey] = useState(defaultDateKey);
  const [hasDeadline, setHasDeadline] = useState(false);
  const [deadlineDateKey, setDeadlineDateKey] = useState(addDaysToDateKey(defaultDateKey, 2));
  const [checklistId, setChecklistId] = useState("");
  const [initialStatus, setInitialStatus] = useState<InitialExecutionStatus>("pending");
  const [customTimestampsEnabled, setCustomTimestampsEnabled] = useState(false);
  const [customCreatedAt, setCustomCreatedAt] = useState(() => toLocalDateTimeInput(new Date()));
  const [customStartAt, setCustomStartAt] = useState(() => toLocalDateTimeInput(new Date()));
  const [customReadyAt, setCustomReadyAt] = useState(() => toLocalDateTimeInput(new Date()));
  const [customCompletedAt, setCustomCompletedAt] = useState(() => toLocalDateTimeInput(new Date()));
  const [importance, setImportance] = useState<ImportanceLevel>("medium");
  const [visibility, setVisibility] = useState<OutcomeVisibility>("observable");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Jira Issue Auto-Import State
  const [jiraIssues, setJiraIssues] = useState<JiraIssueRecord[]>([]);
  const [isLoadingJiraIssues, setIsLoadingJiraIssues] = useState(false);
  const [isFetchingJira, setIsFetchingJira] = useState(false);
  const [jiraFetchError, setJiraFetchError] = useState<string | null>(null);
  const [loadedJiraIssue, setLoadedJiraIssue] = useState<JiraIssueForTask | null>(null);
  const [isJiraSectionOpen, setIsJiraSectionOpen] = useState(Boolean(initialJiraIssue));

  function handleCustomReadyAtChange(val: string) {
    setCustomReadyAt(val);
    if (initialStatus === "completed" && customCompletedAt && val) {
      const readyTime = Date.parse(val);
      const completedTime = Date.parse(customCompletedAt);
      if (!isNaN(readyTime) && !isNaN(completedTime) && readyTime > completedTime) {
        setCustomCompletedAt(val);
      }
    }
  }

  function handleCustomCompletedAtChange(val: string) {
    setCustomCompletedAt(val);
    if (customReadyAt && val) {
      const readyTime = Date.parse(customReadyAt);
      const completedTime = Date.parse(val);
      if (!isNaN(readyTime) && !isNaN(completedTime) && readyTime > completedTime) {
        setCustomReadyAt(val);
      }
    }
  }

  useEffect(() => {
    if (!isOpen || !isJiraSectionOpen || loadedJiraIssue) return;
    let active = true;
    setIsLoadingJiraIssues(true);
    listJiraIssues(workspaceId)
      .then((rows) => {
        if (active) setJiraIssues(rows);
      })
      .catch(() => {
        // Ignore silent list error; user can retry or close
      })
      .finally(() => {
        if (active) setIsLoadingJiraIssues(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, isJiraSectionOpen, loadedJiraIssue, workspaceId]);

  const hasValidJiraId = Boolean(
    loadedJiraIssue?.jiraIssueId ||
    loadedJiraIssue?.issueKey ||
    initialJiraIssue?.id ||
    initialJiraIssue?.jiraIssueId ||
    initialJiraIssue?.issueKey,
  );
  const waitingForJira = isFetchingJira && !hasValidJiraId;

  async function fetchJiraIssue(keyToFetch: string) {
    const raw = keyToFetch.trim();
    if (!raw) return;
    setIsFetchingJira(true);
    setJiraFetchError(null);
    try {
      const connectionId =
        initialJiraIssue?.issueKey?.toUpperCase() === raw.toUpperCase()
          ? initialJiraIssue.connectionId
          : undefined;
      const res = await jiraGetIssueForTask(workspaceId, raw, connectionId);
      setLoadedJiraIssue(res);
      setIsJiraSectionOpen(false);
      setName(res.summary);
      if (res.description) {
        setDescription(res.description);
        if (hasRichFormatting(res.description)) {
          setRichDescMode(true);
        }
      }
      setImportance(res.importance);
      if (res.matchedPersonId) {
        setSelectedAssigneeIds([res.matchedPersonId]);
      }

      const mappedStage = classifyJiraStatus(res.status);
      if (mappedStage === "completed") {
        setInitialStatus("completed");
        setCustomTimestampsEnabled(true);

        const createdDate = res.createdAt ? new Date(res.createdAt) : new Date();
        const startDate = res.startAt
          ? new Date(res.startAt)
          : res.createdAt
            ? new Date(res.createdAt)
            : new Date();
        const completedDate = res.completedAt ? new Date(res.completedAt) : new Date();

        setCustomCreatedAt(toLocalDateTimeInput(createdDate));
        setCustomStartAt(toLocalDateTimeInput(startDate));
        setCustomReadyAt(toLocalDateTimeInput(completedDate));
        setCustomCompletedAt(toLocalDateTimeInput(completedDate));
      } else if (mappedStage === "in_progress" || mappedStage === "ready_for_deploy") {
        setInitialStatus(mappedStage === "ready_for_deploy" ? "ready_for_deploy" : "in_progress");
        setCustomTimestampsEnabled(true);

        const createdDate = res.createdAt ? new Date(res.createdAt) : new Date();
        const startDate = res.startAt ? new Date(res.startAt) : new Date();

        setCustomCreatedAt(toLocalDateTimeInput(createdDate));
        setCustomStartAt(toLocalDateTimeInput(startDate));
        setCustomReadyAt(toLocalDateTimeInput(startDate));
        setCustomCompletedAt(toLocalDateTimeInput(new Date()));
      } else {
        const initialMapped = initialJiraIssue?.status
          ? classifyJiraStatus(initialJiraIssue.status)
          : "pending";
        setInitialStatus(
          initialMapped === "completed"
            ? "completed"
            : initialMapped === "ready_for_deploy"
              ? "ready_for_deploy"
              : initialMapped === "in_progress"
                ? "in_progress"
                : "pending",
        );
        if (res.createdAt) {
          const parsed = new Date(res.createdAt);
          if (!isNaN(parsed.getTime())) {
            setCustomTimestampsEnabled(true);
            const localStr = toLocalDateTimeInput(parsed);
            setCustomCreatedAt(localStr);
            setCustomStartAt(localStr);
            setCustomReadyAt(localStr);
            setCustomCompletedAt(localStr);
          }
        }
      }

      if (res.createdAt && !isNaN(new Date(res.createdAt).getTime())) {
        const dateKey = dateKeyInTimezone(res.createdAt, resolvedTimezone);
        setDueDateKey(dateKey);
        if (hasDeadline && deadlineDateKey < dateKey) {
          setDeadlineDateKey(addDaysToDateKey(dateKey, 2));
        }
      }
    } catch (err) {
      setJiraFetchError(formatCommandError(err));
    } finally {
      setIsFetchingJira(false);
    }
  }

  useEffect(() => {
    if (!isOpen) return;
    const initialDesc = initialJiraIssue?.description || "";
    setName(initialJiraIssue?.summary || "");
    setDescription(initialDesc);
    setRichDescMode(hasRichFormatting(initialDesc));
    setSelectedAssigneeIds([]);
    setSelectedLabel("");
    setHasDeadline(false);
    setDeadlineDateKey(addDaysToDateKey(defaultDateKey, 2));
    setChecklistId("");
    const initialMapped = initialJiraIssue?.status
      ? classifyJiraStatus(initialJiraIssue.status)
      : "pending";
    setInitialStatus(
      initialMapped === "completed"
        ? "completed"
        : initialMapped === "ready_for_deploy"
          ? "ready_for_deploy"
          : initialMapped === "in_progress"
            ? "in_progress"
            : "pending",
    );
    setImportance("medium");
    setVisibility("observable");
    setAdvancedOpen(false);
    setError(null);

    const createdAtVal = initialJiraIssue?.createdAt;
    if (createdAtVal) {
      const parsed = new Date(createdAtVal);
      if (!isNaN(parsed.getTime())) {
        setCustomTimestampsEnabled(true);
        const localStr = toLocalDateTimeInput(parsed);
        setCustomCreatedAt(localStr);
        setCustomStartAt(localStr);
        setCustomReadyAt(localStr);
        setCustomCompletedAt(localStr);
        setDueDateKey(dateKeyInTimezone(createdAtVal, resolvedTimezone));
      } else {
        setDueDateKey(defaultDateKey);
        setCustomTimestampsEnabled(false);
        const nowStr = toLocalDateTimeInput(new Date());
        setCustomCreatedAt(nowStr);
        setCustomStartAt(nowStr);
        setCustomReadyAt(nowStr);
        setCustomCompletedAt(nowStr);
      }
    } else {
      setDueDateKey(defaultDateKey);
      setCustomTimestampsEnabled(false);
      const nowStr = toLocalDateTimeInput(new Date());
      setCustomCreatedAt(nowStr);
      setCustomStartAt(nowStr);
      setCustomReadyAt(nowStr);
      setCustomCompletedAt(nowStr);
    }

    const targetKey = initialJiraIssue?.issueKey;
    if (targetKey && targetKey.trim()) {
      setIsJiraSectionOpen(true);
      void fetchJiraIssue(targetKey.trim());
      inputRef.current?.focus();
    } else {
      setLoadedJiraIssue(null);
      setJiraFetchError(null);
      setIsJiraSectionOpen(false);
      const focusTimer = window.setTimeout(() => inputRef.current?.focus(), 60);
      return () => window.clearTimeout(focusTimer);
    }
  }, [isOpen, defaultDateKey, initialJiraIssue, resolvedTimezone]);

  // Auto-size lightweight description textarea as user types or clears
  useEffect(() => {
    const el = descRef.current;
    if (!el || richDescMode) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 152)}px`;
  }, [description, richDescMode, isOpen]);

  // Capture-phase keyboard shortcuts:
  // - Escape closes an open inner popover/fullscreen editor first before closing the modal
  // - Cmd/Ctrl+Enter submits from any field
  useEffect(() => {
    if (!isOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        const hasOpenInnerPopover = Boolean(
          panelRef.current?.querySelector(INNER_POPOVER_SELECTOR) ||
            document.querySelector(".rich-editor-modal-backdrop"),
        );
        if (hasOpenInnerPopover) {
          return;
        }
        event.preventDefault();
        onClose();
      }
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        formRef.current?.requestSubmit();
      }
    }
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName || submitting || waitingForJira) return;

    setSubmitting(true);
    setError(null);
    try {
      const createdAtIso = customTimestampsEnabled ? localDateTimeToIso(customCreatedAt) : null;
      const startAtIso =
        customTimestampsEnabled &&
        (initialStatus === "in_progress" ||
          initialStatus === "ready_for_deploy" ||
          initialStatus === "completed")
          ? localDateTimeToIso(customStartAt)
          : null;
      let readyAtIso =
        (initialStatus === "ready_for_deploy" || initialStatus === "completed") &&
        customTimestampsEnabled &&
        customReadyAt
          ? localDateTimeToIso(customReadyAt)
          : null;
      const completedAtIso =
        initialStatus === "completed"
          ? customTimestampsEnabled
            ? localDateTimeToIso(customCompletedAt)
            : new Date().toISOString()
          : null;

      // Ready-for-deploy timestamp cannot be after completed timestamp
      if (
        initialStatus === "completed" &&
        readyAtIso &&
        completedAtIso &&
        Date.parse(readyAtIso) > Date.parse(completedAtIso)
      ) {
        readyAtIso = completedAtIso;
      }

      const timestampValues = [createdAtIso, startAtIso, readyAtIso, completedAtIso]
        .filter((value): value is string => Boolean(value))
        .map((value) => Date.parse(value));
      if (
        timestampValues.some((value) => Number.isNaN(value)) ||
        timestampValues.some((value, index) => index > 0 && value < timestampValues[index - 1])
      ) {
        setError(t(($) => $.createTaskModal.timestampsOrderError));
        setSubmitting(false);
        return;
      }

      const created = await quickCreateTask({
        workspaceId,
        name: trimmedName,
        description: description.trim() || null,
        checklistTemplateId: checklistId || null,
        assigneeIds: selectedAssigneeIds.length > 0 ? selectedAssigneeIds : null,
        labels: selectedLabel.trim() ? [selectedLabel.trim()] : [],
        startAt: startAtIso,
        readyAt: readyAtIso,
        dueAt: dateKeyToDueIso(dueDateKey, 17, 0),
        deadlineAt: hasDeadline ? dateKeyToDueIso(deadlineDateKey, 18, 0) : null,
        executionStatus: initialStatus,
        importance,
        outcomeVisibility: visibility,
        createdAt: createdAtIso,
        completedAt: completedAtIso,
      });

      const targetJiraIssueId =
        initialJiraIssue?.id ||
        initialJiraIssue?.jiraIssueId ||
        initialJiraIssue?.issueKey ||
        loadedJiraIssue?.jiraIssueId ||
        loadedJiraIssue?.issueKey ||
        null;
      if (targetJiraIssueId) {
        try {
          const link = await createTaskJiraLink(
            workspaceId,
            created.task.id,
            targetJiraIssueId,
            t(($) => $.createTaskModal.registeredViaJira),
          );
          onTaskJiraLinkCreated?.(link);
        } catch (linkErr) {
          console.error("Failed to link Jira issue to created task", linkErr);
        }
      }

      onTaskCreated(created);
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setSubmitting(false);
    }
  }

  function selectDueDate(nextDate: string) {
    setDueDateKey(nextDate);
    if (hasDeadline && deadlineDateKey < nextDate) {
      setDeadlineDateKey(nextDate);
    }
  }

  function handleSelectInitialStatus(statusId: InitialExecutionStatus) {
    setInitialStatus(statusId);
    if (statusId === "ready_for_deploy") {
      setCustomTimestampsEnabled(true);
      if (!customReadyAt || (customStartAt && customReadyAt < customStartAt)) {
        setCustomReadyAt(customStartAt || customCreatedAt || toLocalDateTimeInput(new Date()));
      }
    } else if (statusId === "completed") {
      setCustomTimestampsEnabled(true);
      if (customCompletedAt && (!customReadyAt || customReadyAt > customCompletedAt)) {
        setCustomReadyAt(customCompletedAt);
      }
    }
  }

  function statusLabel(statusId: InitialExecutionStatus): string {
    switch (statusId) {
      case "pending":
        return t(($) => $.createTaskModal.statusPending);
      case "in_progress":
        return t(($) => $.createTaskModal.statusInProgress);
      case "ready_for_deploy":
        return t(($) => $.createTaskModal.statusDeployment);
      case "completed":
        return t(($) => $.createTaskModal.statusDone);
    }
  }

  const deadlinePlus1dKey = addDaysToDateKey(dueDateKey, 1);
  const deadlinePlus3dKey = addDaysToDateKey(dueDateKey, 3);
  const selectedChecklist = checklistTemplates.find((c) => c.id === checklistId);

  const panelClass = `create-task-modal-panel ${variant === "tray" ? "is-tray" : ""}`;

  return (
    <div
      className={`modal-backdrop create-task-modal-backdrop ${variant === "tray" ? "is-tray" : ""}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      role="presentation"
    >
      <div
        ref={panelRef}
        className={panelClass}
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-task-title"
        aria-describedby={error ? "create-task-error" : undefined}
      >
        <header className="create-task-modal-header">
          <div className="create-task-modal-heading">
            <span className="create-task-header-badge" aria-hidden="true">
              <PlusIcon size={15} />
            </span>
            <h2 id="create-task-title">{t(($) => $.createTaskModal.modalTitle)}</h2>
            {workspaceName && (
              <span className="create-task-workspace" title={workspaceName}>
                <span className="create-task-workspace-dot" aria-hidden="true" />
                <span>{workspaceName}</span>
              </span>
            )}
          </div>

          <div className="create-task-modal-header-actions">
            {!loadedJiraIssue && (
              <button
                type="button"
                className={`create-task-jira-header-btn ${isJiraSectionOpen ? "is-active" : ""}`}
                aria-expanded={isJiraSectionOpen}
                title={t(($) => $.createTaskModal.fetchFromJira)}
                onClick={() => {
                  setIsJiraSectionOpen((open) => {
                    if (open) setJiraFetchError(null);
                    return !open;
                  });
                }}
              >
                <JiraIcon size={13} className="icon-jira" />
                <span>{t(($) => $.createTaskModal.importJiraBtn)}</span>
              </button>
            )}
            <button
              type="button"
              className="create-task-modal-close"
              aria-label={t(($) => $.common.cancel)}
              title={t(($) => $.common.cancel)}
              onClick={onClose}
            >
              <XIcon size={16} />
            </button>
          </div>
        </header>

        <form ref={formRef} onSubmit={handleSubmit} className="create-task-modal-form">
          <div className="create-task-modal-body">
            {error && (
              <p
                id="create-task-error"
                className="create-task-modal-error"
                role="alert"
              >
                <AlertIcon size={15} />
                <span>{error}</span>
              </p>
            )}

            {/* Jira Issue Auto-Import Section (shown only when triggered or linked) */}
            <CreateTaskJiraSection
              isOpen={isJiraSectionOpen}
              loadedJiraIssue={loadedJiraIssue}
              jiraIssues={jiraIssues}
              isLoadingIssues={isLoadingJiraIssues}
              isFetchingJira={isFetchingJira}
              jiraFetchError={jiraFetchError}
              onOpenSection={() => setIsJiraSectionOpen(true)}
              onCloseSection={() => {
                setIsJiraSectionOpen(false);
                setJiraFetchError(null);
              }}
              onSelectIssue={(issue) => fetchJiraIssue(issue.issueKey)}
              onUnlinkIssue={() => {
                setLoadedJiraIssue(null);
                setJiraFetchError(null);
              }}
            />

            {/* Unified Task Composer: Title + Seamless Description */}
            <div className="create-task-composer">
              <div className="create-task-composer-title-wrap">
                <label htmlFor="create-task-name" className="create-task-composer-label">
                  <span>{t(($) => $.createTaskModal.taskTitleLabel)}</span>
                  <span className="create-task-required" aria-hidden="true">*</span>
                </label>
                <input
                  ref={inputRef}
                  id="create-task-name"
                  type="text"
                  required
                  dir={name ? "auto" : dir}
                  autoComplete="off"
                  className="create-task-title-input"
                  placeholder={t(($) => $.createTaskModal.taskNamePlaceholder)}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>

              <div className="create-task-composer-desc-wrap">
                <label htmlFor="create-task-description" className="sr-only">
                  {t(($) => $.common.description)}
                </label>
                {richDescMode ? (
                  <RichDescriptionEditor
                    id="create-task-description"
                    rows={4}
                    minHeight="6.5rem"
                    placeholder={t(($) => $.createTaskModal.descriptionPlaceholder)}
                    value={description}
                    onChange={setDescription}
                  />
                ) : (
                  <textarea
                    ref={descRef}
                    id="create-task-description"
                    rows={2}
                    dir={description ? "auto" : dir}
                    className="create-task-composer-textarea"
                    placeholder={t(($) => $.createTaskModal.descriptionPlaceholder)}
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                  />
                )}
                <div className="create-task-composer-toolbar">
                  <span className="create-task-composer-meta-hint">
                    <FileTextIcon size={12} />
                    <span>{t(($) => $.common.description)}</span>
                  </span>
                  <button
                    type="button"
                    className={`create-task-rich-toggle ${richDescMode ? "is-active" : ""}`}
                    aria-pressed={richDescMode}
                    onClick={() => setRichDescMode((current) => !current)}
                  >
                    <CodeIcon size={12} />
                    <span>
                      {richDescMode
                        ? t(($) => $.createTaskModal.plainEditorBtn)
                        : t(($) => $.createTaskModal.richEditorBtn)}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {/* Row 1: Ownership & Categorization */}
            <div className="create-task-quick-grid">
              <div className="create-task-field create-task-assignee-field">
                <label>{t(($) => $.createTaskModal.assigneesLabel)}</label>
                {people.length > 0 ? (
                  <AssigneePicker
                    people={people}
                    teams={teams}
                    myTeamId={myTeamId}
                    value={selectedAssigneeIds}
                    onChange={setSelectedAssigneeIds}
                    label={t(($) => $.createTaskModal.noAssignee)}
                    compact
                  />
                ) : (
                  <span className="create-task-empty-control">{t(($) => $.createTaskModal.noAssignee)}</span>
                )}
              </div>

              <div className="create-task-field create-task-label-compact">
                <label>{t(($) => $.createTaskModal.labelField)}</label>
                <LabelPicker
                  value={selectedLabel}
                  onChange={setSelectedLabel}
                  taskLabels={taskLabels}
                  placeholder={t(($) => $.createTaskModal.labelPlaceholder)}
                  ariaLabel={t(($) => $.createTaskModal.labelField)}
                />
              </div>
            </div>

            {/* Row 2: Schedule & Hard Deadline */}
            <div className="create-task-quick-grid">
              <div className="create-task-field">
                <label title={t(($) => $.taskPlan.dailyCheckHint)}>{t(($) => $.common.plannedDate)}</label>
                <div className="create-task-date-row">
                  <div className="create-task-date-presets">
                    <button
                      type="button"
                      className={dueDateKey === todayKey ? "active" : ""}
                      aria-pressed={dueDateKey === todayKey}
                      onClick={() => selectDueDate(todayKey)}
                    >
                      {t(($) => $.common.today)}
                    </button>
                    <button
                      type="button"
                      className={dueDateKey === tomorrowKey ? "active" : ""}
                      aria-pressed={dueDateKey === tomorrowKey}
                      onClick={() => selectDueDate(tomorrowKey)}
                    >
                      {t(($) => $.common.tomorrow)}
                    </button>
                  </div>
                  <div className="create-task-date-control">
                    <DatePicker
                      value={dueDateKey}
                      onChange={selectDueDate}
                      ariaLabel={t(($) => $.common.plannedDate)}
                      workingHoursTimezone={resolvedTimezone}
                      compact
                    />
                  </div>
                </div>
              </div>

              <div className="create-task-field">
                <label>{t(($) => $.common.hardDeadline)}</label>
                {!hasDeadline ? (
                  <button
                    type="button"
                    className="create-task-deadline-add-btn"
                    onClick={() => {
                      setHasDeadline(true);
                      if (deadlineDateKey < dueDateKey) {
                        setDeadlineDateKey(addDaysToDateKey(dueDateKey, 2));
                      }
                    }}
                  >
                    <FlagIcon size={13} />
                    <span>{t(($) => $.createTaskModal.setDeadlineBtn)}</span>
                  </button>
                ) : (
                  <div className="create-task-date-row is-deadline">
                    <div className="create-task-date-presets">
                      <button
                        type="button"
                        className={deadlineDateKey === deadlinePlus1dKey ? "active" : ""}
                        aria-pressed={deadlineDateKey === deadlinePlus1dKey}
                        onClick={() => setDeadlineDateKey(deadlinePlus1dKey)}
                      >
                        {t(($) => $.createTaskModal.deadlinePlus1d)}
                      </button>
                      <button
                        type="button"
                        className={deadlineDateKey === deadlinePlus3dKey ? "active" : ""}
                        aria-pressed={deadlineDateKey === deadlinePlus3dKey}
                        onClick={() => setDeadlineDateKey(deadlinePlus3dKey)}
                      >
                        {t(($) => $.createTaskModal.deadlinePlus3d)}
                      </button>
                    </div>
                    <div className="create-task-date-control">
                      <DatePicker
                        value={deadlineDateKey}
                        onChange={(next) =>
                          setDeadlineDateKey(next < dueDateKey ? dueDateKey : next)
                        }
                        ariaLabel={t(($) => $.common.hardDeadline)}
                        workingHoursTimezone={resolvedTimezone}
                        alignEnd
                        compact
                      />
                    </div>
                    <button
                      type="button"
                      className="create-task-deadline-clear-btn"
                      onClick={() => setHasDeadline(false)}
                      aria-label={t(($) => $.common.removeDeadline)}
                      title={t(($) => $.common.removeDeadline)}
                    >
                      <XIcon size={13} />
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Row 3: Priority */}
            <div className="create-task-field">
              <label>{t(($) => $.common.priority)}</label>
              <PrioritySelect
                variant="pills"
                value={importance}
                onChange={setImportance}
                ariaLabel={t(($) => $.common.priority)}
              />
            </div>

            {/* Row 4: Initial Status */}
            <div className="create-task-field">
              <label>{t(($) => $.createTaskModal.initialStatusLabel)}</label>
              <div
                className="create-task-choice-row"
                role="group"
                aria-label={t(($) => $.createTaskModal.initialStatusLabel)}
              >
                {INITIAL_STATUS_OPTIONS.map((opt) => {
                  const isActive = initialStatus === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={`create-task-choice ${opt.toneClass} ${isActive ? "active" : ""}`}
                      aria-pressed={isActive}
                      onClick={() => handleSelectInitialStatus(opt.id)}
                    >
                      <ExecutionStatusIcon status={opt.id} size={13} />
                      <span>{statusLabel(opt.id)}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Lifecycle Timestamps (auto-shown when relevant or toggled) */}
            <CreateTaskTimingSection
              enabled={customTimestampsEnabled}
              onToggle={setCustomTimestampsEnabled}
              initialStatus={initialStatus}
              customCreatedAt={customCreatedAt}
              onCustomCreatedAtChange={setCustomCreatedAt}
              customStartAt={customStartAt}
              onCustomStartAtChange={setCustomStartAt}
              customReadyAt={customReadyAt}
              onCustomReadyAtChange={handleCustomReadyAtChange}
              customCompletedAt={customCompletedAt}
              onCustomCompletedAtChange={handleCustomCompletedAtChange}
              workingHoursTimezone={resolvedTimezone}
            />

            {/* Progressive Disclosure: Secondary Options */}
            <div className="create-task-advanced-wrap">
              <button
                type="button"
                className={`create-task-advanced-toggle ${advancedOpen ? "is-open" : ""}`}
                aria-expanded={advancedOpen}
                onClick={() => setAdvancedOpen((current) => !current)}
              >
                <span className="create-task-advanced-toggle-start">
                  <SlidersIcon size={13} />
                  <span>
                    {advancedOpen
                      ? t(($) => $.createTaskModal.hideAdvanced)
                      : t(($) => $.createTaskModal.advancedOptions)}
                  </span>
                </span>
                <span className="create-task-advanced-toggle-end">
                  <span
                    className={`create-task-summary-pill ${
                      visibility === "non_observable" ? "is-accent" : ""
                    }`}
                  >
                    {visibility === "observable"
                      ? t(($) => $.badges.visibility.observable)
                      : t(($) => $.badges.visibility.non_observable)}
                  </span>
                  {selectedChecklist && (
                    <span className="create-task-summary-pill is-accent">
                      {selectedChecklist.name}
                    </span>
                  )}
                  <ChevronDownIcon size={14} className="create-task-advanced-chevron" />
                </span>
              </button>

              {advancedOpen && (
                <div className="create-task-advanced-panel">
                  <div className="create-task-field">
                    <label>{t(($) => $.createTaskModal.visibilityLabel)}</label>
                    <div
                      className="create-task-visibility-toggle"
                      role="group"
                      aria-label={t(($) => $.createTaskModal.visibilityLabel)}
                    >
                      <button
                        type="button"
                        className={`create-task-visibility-btn ${
                          visibility === "observable" ? "active" : ""
                        }`}
                        aria-pressed={visibility === "observable"}
                        title={t(($) => $.badges.visibility.observableTitle)}
                        onClick={() => setVisibility("observable")}
                      >
                        <EyeIcon size={13} />
                        <span>{t(($) => $.quickCapture.observableResult)}</span>
                      </button>
                      <button
                        type="button"
                        className={`create-task-visibility-btn ${
                          visibility === "non_observable" ? "active" : ""
                        }`}
                        aria-pressed={visibility === "non_observable"}
                        title={t(($) => $.badges.visibility.nonObservableTitle)}
                        onClick={() => setVisibility("non_observable")}
                      >
                        <EyeOffIcon size={13} />
                        <span>{t(($) => $.quickCapture.nonObservableResult)}</span>
                      </button>
                    </div>
                    <span className="create-task-field-hint">
                      {visibility === "observable"
                        ? t(($) => $.badges.visibility.observableTitle)
                        : t(($) => $.badges.visibility.nonObservableTitle)}
                    </span>
                  </div>

                  {checklistTemplates.length > 0 && (
                    <div className="create-task-field">
                      <label htmlFor="create-task-checklist">
                        {t(($) => $.createTaskModal.checklistLabel)}
                      </label>
                      <select
                        id="create-task-checklist"
                        value={checklistId}
                        onChange={(event) => setChecklistId(event.target.value)}
                      >
                        <option value="">{t(($) => $.quickCapture.oneOff)}</option>
                        {checklistTemplates.map((checklist) => (
                          <option key={checklist.id} value={checklist.id}>
                            {checklist.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {!customTimestampsEnabled && (
                    <button
                      type="button"
                      className="create-task-timing-enable-btn"
                      onClick={() => setCustomTimestampsEnabled(true)}
                    >
                      <ClockIcon size={13} />
                      <span>{t(($) => $.createTaskModal.customTimestampsToggle)}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          <footer className="create-task-modal-footer">
            <span className="create-task-shortcut">
              <kbd>{shortcutModKey}</kbd>
              <kbd>↵</kbd>
              <span>{t(($) => $.createTaskModal.submitShortcut)}</span>
            </span>
            <div className="create-task-footer-actions">
              <button
                type="button"
                className="btn-ghost"
                onClick={onClose}
                disabled={submitting}
              >
                {t(($) => $.common.cancel)}
              </button>
              <button
                type="submit"
                className="create-task-submit"
                disabled={submitting || waitingForJira || !name.trim()}
              >
                <CheckIcon size={15} />
                <span>{submitting ? t(($) => $.common.saving) : t(($) => $.createTaskModal.createBtn)}</span>
              </button>
            </div>
          </footer>
        </form>
      </div>
    </div>
  );
}
