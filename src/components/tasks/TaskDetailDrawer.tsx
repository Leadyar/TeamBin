import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  clearTaskHistory,
  createObservation,
  createFollowUpAction,
  createReview,
  deleteTask,
  deleteTaskHistoryEvent,
  openExternalUrl,
  listPostponementEvents,
  listFollowUpActions,
  listReviews,
  listTaskEvents,
  listTasks,
  postponeTask,
  setTaskExecutionStatus,
  transitionTaskExecution,
  setFollowUpActionStatus,
  setTaskVerificationStatus,
  updateReview,
  deleteReview,
  updateTaskMeta,
  updateTaskTemplate,
  type Evidence,
  type FollowUpAction,
  type ImportanceLevel,
  type Observation,
  type ObservationEntryKind,
  type OutcomeVisibility,
  type Person,
  type PostponementEvent,
  type Review,
  type TaskEvent,
  type TaskInstance,
  type TaskLabel,
  type TaskTemplate,
  type Team,
  getTaskAssigneeIds,
  getTaskLabels,
  getTemplateAssigneeIds,
} from "../../lib/tauri";
import {
  createTaskJiraLink,
  createJiraIssueFromTask,
  deleteTaskJiraLink,
  listTaskJiraLinks,
  type CreateJiraIssueFromTaskResult,
  type JiraConnection,
  type JiraIssueRecord,
  type TaskJiraLink,
} from "../../lib/tauri/jira";
import {
  addDaysToDateKey,
  dateKeyInTimezone,
  dateKeyToDueIso,
  formatCommandError,
  formatDayHeading,
  formatDurationHuman,
  formatInWorkspaceTimezone,
  localDateTimeToIso,
  toLocalDateTimeInput,
} from "../../lib/format";
import { analyzeTaskDeadline } from "../../lib/deadline";
import { taskPlannedDateKey } from "../../lib/taskDate";
import { taskExecutionStatusTimestamp } from "../../lib/taskTimeline";
import { classifyJiraStatus } from "../../lib/taskBoard";
import { EntryKindBadge, ImportanceBadge } from "../shared/Badges";
import { DatePicker } from "../shared/DatePicker";
import { TimePicker } from "../shared/TimePicker";
import { DeadlineChip } from "../shared/DeadlineChip";
import {
  AlertIcon,
  CalendarIcon,
  CheckCircleIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  EditIcon,
  ExecutionStatusIcon,
  ExternalLinkIcon,
  EyeIcon,
  EyeOffIcon,
  FileTextIcon,
  FlagIcon,
  HistoryIcon,
  LinkIcon,
  MoreVerticalIcon,
  PaperclipIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  SlidersIcon,
  SparklesIcon,
  TrashIcon,
  UsersIcon,
  UploadIcon,
  XIcon,
} from "../shared/Icons";
import { EvidenceComposer, EvidenceListAndPreview } from "../shared/MediaPreview";
import { useI18n, translateValue } from "../../lib/i18n";
import { AssigneePicker } from "../shared/AssigneePicker";
import { FormattedDescriptionView, RichDescriptionEditor } from "../shared/RichDescription";

import { TaskLayerSheet } from "./TaskLayerSheet";
import { TaskDeleteModal } from "./TaskDeleteModal";
import { TaskCreateJiraModal } from "./TaskCreateJiraModal";
import { TaskOverviewTab } from "./TaskOverviewTab";
import { TaskPropertiesSidebar } from "./TaskPropertiesSidebar";
import { TaskQualityTab } from "./TaskQualityTab";
import { TaskEvidenceTab } from "./TaskEvidenceTab";
import { TaskHistoryTab } from "./TaskHistoryTab";
import { nameOf } from "../../lib/people";

export type DrawerTab = "overview" | "quality" | "evidence" | "history";
type SecondaryLayer = "reschedule" | "deadline" | "jira" | "details" | "status_followup" | null;
type StatusPromptKind = "rejected" | "cancelled" | "approved" | null;

type TaskDetailDrawerProps = {
  workspaceId: string;
  workspaceTimezone: string;
  task: TaskInstance | null;
  initialTab?: DrawerTab;
  templates: TaskTemplate[];
  people: Person[];
  teams?: Team[];
  observations: Observation[];
  evidence: Evidence[];
  jiraIssues: JiraIssueRecord[];
  jiraConnections?: JiraConnection[];
  taskLabels?: TaskLabel[];
  onClose: () => void;
  onTaskUpdated: (task: TaskInstance) => void;
  onTemplateUpdated?: (template: TaskTemplate) => void;
  onTaskDeleted?: (taskId: string) => void;
  onObservationCreated: (observation: Observation) => void;
  onEvidenceCreated: (evidence: Evidence) => void;
  onJiraLinkCreated?: (link: TaskJiraLink) => void;
  onJiraLinkDeleted?: (linkId: string) => void;
  onJiraIssueCreated?: (result: CreateJiraIssueFromTaskResult) => void;
  onSyncLinkedJiraTasks?: (taskId?: string | null) => Promise<void>;
  isSyncingLinkedJira?: boolean;
};

type SemanticTone = "neutral" | "teal" | "green" | "amber" | "red";

function reviewOutcomeTone(outcome: Review["outcome"]): SemanticTone {
  if (outcome === "approved") return "green";
  if (outcome === "needs_follow_up") return "amber";
  return "red";
}

export function TaskDetailDrawer({
  workspaceId,
  workspaceTimezone,
  task,
  initialTab = "overview",
  templates,
  people,
  teams,
  observations,
  evidence,
  jiraIssues,
  jiraConnections = [],
  onClose,
  onTaskUpdated,
  onTemplateUpdated,
  onTaskDeleted,
  onObservationCreated,
  onEvidenceCreated,
  onJiraLinkCreated,
  onJiraLinkDeleted,
  onJiraIssueCreated,
  onSyncLinkedJiraTasks,
  isSyncingLinkedJira = false,
  taskLabels = [],
}: TaskDetailDrawerProps) {
  const { locale, dir, calendarSystem, t } = useI18n();
  const [activeTab, setActiveTab] = useState<DrawerTab>(initialTab);
  const [qualityMode, setQualityMode] = useState<"review" | "note">("review");
  const [activeLayer, setActiveLayer] = useState<SecondaryLayer>(null);
  const [statusPrompt, setStatusPrompt] = useState<StatusPromptKind>(null);
  const [statusNoteDraft, setStatusNoteDraft] = useState("");
  const [showReviewExtras, setShowReviewExtras] = useState(false);
  const [showObsExtras, setShowObsExtras] = useState(false);
  const [events, setEvents] = useState<TaskEvent[]>([]);
  const [postponements, setPostponements] = useState<PostponementEvent[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [followUpActions, setFollowUpActions] = useState<FollowUpAction[]>([]);
  const [jiraLinks, setJiraLinks] = useState<TaskJiraLink[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [labelsDraft, setLabelsDraft] = useState("");

  useEffect(() => {
    setLabelsDraft("");
  }, [task?.id]);

  // Guarded Task Deletion State
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteUnderstood, setDeleteUnderstood] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  // More Actions Menu State
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const splitBodyRef = useRef<HTMLDivElement>(null);
  const mainColRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isMoreMenuOpen) return;
    function handleClickOutside(event: MouseEvent) {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) {
        setIsMoreMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isMoreMenuOpen]);

  const [postponeAt, setPostponeAt] = useState("");
  const [postponeReason, setPostponeReason] = useState("");
  const [deadlineDraft, setDeadlineDraft] = useState("");
  const [reviewOutcome, setReviewOutcome] = useState<Review["outcome"]>("approved");
  const [qualityScore, setQualityScore] = useState<number>(5);
  const [issueFlag, setIssueFlag] = useState(false);
  const [reviewNotes, setReviewNotes] = useState("");
  const [reviewerId, setReviewerId] = useState<string>("");

  const [showFollowUpForm, setShowFollowUpForm] = useState(false);
  const [followUpTitle, setFollowUpTitle] = useState("");
  const [followUpDescription, setFollowUpDescription] = useState("");
  const [followUpOwnerType, setFollowUpOwnerType] = useState<FollowUpAction["ownerType"]>("self");
  const [followUpAssigneeId, setFollowUpAssigneeId] = useState("");
  const [followUpDueAt, setFollowUpDueAt] = useState(() => toLocalDateTimeInput(new Date()));
  const [isSavingFollowUp, setIsSavingFollowUp] = useState(false);

  // Review Editing State
  const [editingReviewId, setEditingReviewId] = useState<string | null>(null);
  const [editReviewOutcome, setEditReviewOutcome] = useState<Review["outcome"]>("approved");
  const [editReviewQualityScore, setEditReviewQualityScore] = useState<number | null>(5);
  const [editReviewIssueFlag, setEditReviewIssueFlag] = useState(false);
  const [editReviewNotes, setEditReviewNotes] = useState("");
  const [editReviewerId, setEditReviewerId] = useState<string>("");
  const [isSavingReviewEdit, setIsSavingReviewEdit] = useState(false);
  const [deleteReviewConfirmId, setDeleteReviewConfirmId] = useState<string | null>(null);

  const [obsTitle, setObsTitle] = useState("");
  const [obsDetail, setObsDetail] = useState("");
  const [obsKind, setObsKind] = useState<ObservationEntryKind>("problem");
  const [obsImportance, setObsImportance] = useState<ImportanceLevel>("high");

  const [selectedJiraIssueId, setSelectedJiraIssueId] = useState<string>("");
  const [jiraLinkNote, setJiraLinkNote] = useState("");
  const [jiraSearchQuery, setJiraSearchQuery] = useState("");
  const [jiraStatusFilter, setJiraStatusFilter] = useState<
    "all" | "in_progress" | "ready_for_deploy" | "open" | "done"
  >("open");
  const [jiraPickerPage, setJiraPickerPage] = useState(1);
  const JIRA_PICKER_PAGE_SIZE = 10;
  const [isLinkingJira, setIsLinkingJira] = useState(false);

  // Jira Issue Creation Dialog State
  const [isCreateJiraModalOpen, setIsCreateJiraModalOpen] = useState(false);
  const [createJiraSelectedConnId, setCreateJiraSelectedConnId] = useState("");
  const [createJiraSummary, setCreateJiraSummary] = useState("");
  const [createJiraDesc, setCreateJiraDesc] = useState("");
  const [createJiraIssueType, setCreateJiraIssueType] = useState("Task");
  const [createJiraPriority, setCreateJiraPriority] = useState("Medium");
  const [createJiraLabels, setCreateJiraLabels] = useState<string[]>([]);
  const [createJiraLabelInput, setCreateJiraLabelInput] = useState("");
  const [createJiraTargetStatus, setCreateJiraTargetStatus] = useState("ready to develop");
  const [isCreatingJiraIssue, setIsCreatingJiraIssue] = useState(false);
  const [createJiraError, setCreateJiraError] = useState<string | null>(null);

  // Title Edit State
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [isSavingTitle, setIsSavingTitle] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);

  const selectedJiraIssue = useMemo(
    () => jiraIssues.find((issue) => issue.id === selectedJiraIssueId) ?? null,
    [jiraIssues, selectedJiraIssueId],
  );

  const jiraIssueCounts = useMemo(() => {
    let open = 0;
    let inProgress = 0;
    let readyForDeploy = 0;
    let done = 0;
    for (const issue of jiraIssues) {
      const stage = classifyJiraStatus(issue.status);
      if (stage === "open") open++;
      else if (stage === "in_progress") inProgress++;
      else if (stage === "ready_for_deploy") readyForDeploy++;
      else if (stage === "completed") done++;
    }
    return { open, inProgress, ready_for_deploy: readyForDeploy, done };
  }, [jiraIssues]);

  const filteredJiraIssues = useMemo(() => {
    const q = jiraSearchQuery.trim().toLowerCase();
    return jiraIssues.filter((issue) => {
      // Status filter coordinated with task board
      if (jiraStatusFilter !== "all") {
        const stage = classifyJiraStatus(issue.status);
        if (jiraStatusFilter === "open" && stage !== "open") return false;
        if (jiraStatusFilter === "in_progress" && stage !== "in_progress") return false;
        if (jiraStatusFilter === "ready_for_deploy" && stage !== "ready_for_deploy") return false;
        if (jiraStatusFilter === "done" && stage !== "completed") return false;
      }

      // Query search
      if (!q) return true;
      const keyMatch = (issue.issueKey || "").toLowerCase().includes(q);
      const summaryMatch = (issue.summary || "").toLowerCase().includes(q);
      const statusMatch = (issue.status || "").toLowerCase().includes(q);
      const typeMatch = (issue.issueType || "").toLowerCase().includes(q);
      const parentMatch = (issue.parentIssueKey || "").toLowerCase().includes(q);
      return keyMatch || summaryMatch || statusMatch || typeMatch || parentMatch;
    });
  }, [jiraIssues, jiraSearchQuery, jiraStatusFilter]);

  useEffect(() => {
    setJiraPickerPage(1);
  }, [jiraSearchQuery, jiraStatusFilter]);

  const totalJiraPickerPages = Math.max(1, Math.ceil(filteredJiraIssues.length / JIRA_PICKER_PAGE_SIZE));
  const validJiraPickerPage = Math.min(jiraPickerPage, totalJiraPickerPages);

  const paginatedJiraIssues = useMemo(() => {
    const start = (validJiraPickerPage - 1) * JIRA_PICKER_PAGE_SIZE;
    return filteredJiraIssues.slice(start, start + JIRA_PICKER_PAGE_SIZE);
  }, [filteredJiraIssues, validJiraPickerPage]);

  useEffect(() => {
    setActiveTab(initialTab);
    setActiveLayer(null);
    setStatusPrompt(null);
    setStatusNoteDraft("");
    setShowReviewExtras(false);
    setShowObsExtras(false);
    setDeleteConfirmOpen(false);
    setDeleteUnderstood(false);
    setIsDeleting(false);
    setIsMoreMenuOpen(false);
    setShowFollowUpForm(false);
    setFollowUpTitle("");
    setFollowUpDescription("");
    setFollowUpOwnerType("self");
    setFollowUpAssigneeId("");
    if (mainColRef.current) {
      mainColRef.current.scrollTop = 0;
    }
    if (splitBodyRef.current) {
      splitBodyRef.current.scrollTop = 0;
      const sidebarEl = splitBodyRef.current.querySelector<HTMLElement>(".drawer-sidebar");
      if (sidebarEl) {
        sidebarEl.scrollTop = 0;
      }
    }
  }, [initialTab, task?.id]);

  useEffect(() => {
    if (mainColRef.current) {
      mainColRef.current.scrollTop = 0;
    }
  }, [activeTab]);

  useEffect(() => {
    if (!task) return;
    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        if (isMoreMenuOpen) {
          setIsMoreMenuOpen(false);
        } else if (deleteConfirmOpen && !isDeleting) {
          setDeleteConfirmOpen(false);
          setDeleteUnderstood(false);
        } else if (activeLayer) {
          setActiveLayer(null);
        } else {
          onClose();
        }
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [task, isMoreMenuOpen, deleteConfirmOpen, isDeleting, activeLayer, onClose]);

  useEffect(() => {
    if (!task) return;
    setError(null);
    const baseDueMs = new Date(task.dueAt || task.createdAt).getTime();
    const nextDay = new Date((Number.isNaN(baseDueMs) ? Date.now() : baseDueMs) + 24 * 60 * 60 * 1000);
    setPostponeAt(toLocalDateTimeInput(nextDay));
    setDeadlineDraft(
      task.deadlineAt
        ? dateKeyInTimezone(task.deadlineAt, workspaceTimezone)
        : taskPlannedDateKey(task, workspaceTimezone),
    );
    setFollowUpDueAt(
      toLocalDateTimeInput(nextDay),
    );
    Promise.all([
      listTaskEvents(workspaceId, task.id),
      listPostponementEvents(workspaceId, task.id),
      listReviews(workspaceId, task.id),
      listTaskJiraLinks(workspaceId, task.id),
      listFollowUpActions(workspaceId, task.id),
    ])
      .then(([ev, post, rev, links, followUps]) => {
        setEvents(ev);
        setPostponements(post);
        setReviews(rev);
        setJiraLinks(links);
        setFollowUpActions(followUps);
      })
      .catch((reason) => setError(formatCommandError(reason)));
  }, [workspaceId, workspaceTimezone, task]);

  useEffect(() => {
    setIsEditingTitle(false);
    if (!task) {
      setTitleDraft("");
      return;
    }
    const tpl = templates.find((t) => t.id === task.templateId);
    setTitleDraft(tpl?.name || "");
  }, [task?.id, task?.templateId, templates]);

  useEffect(() => {
    if (isEditingTitle) {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    }
  }, [isEditingTitle]);

  if (!task) return null;

  const template = templates.find((tpl) => tpl.id === task.templateId);
  const taskObservations = observations.filter((o) => o.taskInstanceId === task.id);
  const taskEvidence = evidence.filter((e) => e.taskInstanceId === task.id);
  const currentDueKey = taskPlannedDateKey(task, workspaceTimezone);
  const originalDueKey = dateKeyInTimezone(task.originalDueAt, workspaceTimezone);
  const isRescheduled = Boolean(task.dueAt) && currentDueKey !== originalDueKey;

  async function refreshHistory(taskId: string) {
    const [ev, post, rev, links] = await Promise.all([
      listTaskEvents(workspaceId, taskId),
      listPostponementEvents(workspaceId, taskId),
      listReviews(workspaceId, taskId),
      listTaskJiraLinks(workspaceId, taskId),
    ]);
    setEvents(ev);
    setPostponements(post);
    setReviews(rev);
    setJiraLinks(links);
    setFollowUpActions(await listFollowUpActions(workspaceId, taskId));
  }

  async function handleSaveTitle() {
    const trimmed = titleDraft.trim();
    if (!template || !trimmed || isSavingTitle) return;
    if (trimmed === template.name) {
      setIsEditingTitle(false);
      return;
    }
    setIsSavingTitle(true);
    try {
      const updated = await updateTaskTemplate(
        workspaceId,
        template.id,
        trimmed,
        template.recurrenceType,
        template.recurrenceRule,
        {
          description: template.description,
          checklistTemplateId: template.checklistTemplateId,
          defaultAssigneeId: template.defaultAssigneeId,
          defaultAssigneeIds: getTemplateAssigneeIds(template),
          importance: template.importance,
          outcomeVisibility: template.outcomeVisibility,
        },
      );
      onTemplateUpdated?.(updated);
      setIsEditingTitle(false);
      setError(null);
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setIsSavingTitle(false);
    }
  }

  async function handleMetaUpdate(patch: {
    assigneeId?: string | null;
    assigneeIds?: string[] | null;
    labels?: string[];
    importance?: ImportanceLevel;
    outcomeVisibility?: OutcomeVisibility;
    deadlineAt?: string | null;
    clearDeadline?: boolean;
    clearDueAt?: boolean;
    createdAt?: string | null;
  }): Promise<boolean> {
    if (!task) return false;
    try {
      const updated = await updateTaskMeta({
        workspaceId,
        taskId: task.id,
        assigneeId:
          patch.assigneeId !== undefined
            ? patch.assigneeId
            : patch.assigneeIds !== undefined
              ? patch.assigneeIds?.[0] ?? null
              : task.assigneeId,
        assigneeIds:
          patch.assigneeIds !== undefined ? patch.assigneeIds : getTaskAssigneeIds(task),
        labels: patch.labels ?? getTaskLabels(task),
        importance: patch.importance ?? task.importance,
        outcomeVisibility: patch.outcomeVisibility ?? task.outcomeVisibility,
        ...(patch.clearDeadline ? { clearDeadline: true } : {}),
        ...(patch.clearDueAt ? { clearDueAt: true } : {}),
        ...(patch.deadlineAt !== undefined ? { deadlineAt: patch.deadlineAt } : {}),
        ...(patch.createdAt !== undefined ? { createdAt: patch.createdAt } : {}),
      });
      onTaskUpdated(updated);
      await refreshHistory(task.id);
      setError(null);
      return true;
    } catch (reason) {
      setError(formatCommandError(reason));
      return false;
    }
  }

  async function handleExecution(status: TaskInstance["executionStatus"]) {
    if (!task) return;
    try {
      const updated = await setTaskExecutionStatus(workspaceId, task.id, status);
      onTaskUpdated(updated);
      if (status === "cancelled") {
        setStatusPrompt("cancelled");
      } else if (statusPrompt === "cancelled") {
        setStatusPrompt(null);
      }
      await refreshHistory(task.id);
      setError(null);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  async function handleVerification(status: TaskInstance["verificationStatus"]) {
    if (!task) return;
    try {
      const updated = await setTaskVerificationStatus(workspaceId, task.id, status);
      onTaskUpdated(updated);
      if (status === "rejected") {
        setStatusPrompt("rejected");
      } else if (status === "approved") {
        setStatusPrompt("approved");
      } else {
        setStatusPrompt(null);
      }
      await refreshHistory(task.id);
      setError(null);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  async function handleStatusFollowupSubmit(event: FormEvent) {
    event.preventDefault();
    if (!task || !statusPrompt) return;
    try {
      if (statusPrompt === "cancelled") {
        const obs = await createObservation(
          workspaceId,
          `${t(($) => $.badges.execution.cancelled)}: ${template?.name ?? t(($) => $.taskRow.fallbackTask)}`,
          statusNoteDraft,
          "note",
          task.id,
          null,
          {
            subjectPersonId: getTaskAssigneeIds(task)[0] ?? null,
            entryKind: "note",
            importance: task.importance,
          },
        );
        onObservationCreated(obs);
      } else {
        const outcome: Review["outcome"] =
          statusPrompt === "rejected" ? "rejected" : "approved";
        const review = await createReview(
          workspaceId,
          task.id,
          outcome,
          statusNoteDraft,
          reviewerId || null,
          {
            qualityScore: statusPrompt === "approved" ? qualityScore : undefined,
            issueFlag: statusPrompt === "rejected",
          },
        );
        setReviews((curr) => [review, ...curr]);
      }
      setStatusNoteDraft("");
      setStatusPrompt(null);
      setActiveLayer(null);
      setError(null);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  async function handlePostpone(event: FormEvent) {
    event.preventDefault();
    if (!task) return;
    try {
      const updated = await postponeTask(
        workspaceId,
        task.id,
        new Date(postponeAt).toISOString(),
        postponeReason,
      );
      onTaskUpdated(updated);
      setPostponeReason("");
      setActiveLayer(null);
      await refreshHistory(task.id);
      setError(null);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  async function handleQuickPresetPostpone(days: number, label: string) {
    if (!task) return;
    try {
      const updated = await postponeTask(
        workspaceId,
        task.id,
        dateKeyToDueIso(addDaysToDateKey(currentDueKey, days), 17, 0),
        postponeReason.trim() || label,
      );
      onTaskUpdated(updated);
      setPostponeReason("");
      setActiveLayer(null);
      await refreshHistory(task.id);
      setError(null);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  async function handleAddReview(event: FormEvent) {
    event.preventDefault();
    if (!task) return;
    try {
      const review = await createReview(
        workspaceId,
        task.id,
        reviewOutcome,
        reviewNotes,
        reviewerId || null,
        {
          qualityScore,
          issueFlag,
        },
      );
      setReviews((curr) => [review, ...curr]);
      setReviewNotes("");
      setIssueFlag(false);
      setError(null);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  function startEditReview(rev: Review) {
    setEditingReviewId(rev.id);
    setEditReviewOutcome(rev.outcome);
    setEditReviewQualityScore(rev.qualityScore);
    setEditReviewIssueFlag(rev.issueFlag === 1);
    setEditReviewNotes(rev.notes);
    setEditReviewerId(rev.reviewerPersonId || "");
    setDeleteReviewConfirmId(null);
  }

  function cancelEditReview() {
    setEditingReviewId(null);
    setEditReviewNotes("");
  }

  async function handleSaveReviewEdit(event: FormEvent) {
    event.preventDefault();
    if (!editingReviewId || !editReviewNotes.trim() || isSavingReviewEdit) return;
    setIsSavingReviewEdit(true);
    try {
      const updated = await updateReview(
        workspaceId,
        editingReviewId,
        editReviewOutcome,
        editReviewNotes.trim(),
        editReviewerId || null,
        {
          qualityScore: editReviewQualityScore,
          issueFlag: editReviewIssueFlag,
        },
      );
      setReviews((curr) => curr.map((r) => (r.id === updated.id ? updated : r)));
      setEditingReviewId(null);
      setError(null);
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setIsSavingReviewEdit(false);
    }
  }

  async function handleDeleteReview(id: string) {
    try {
      await deleteReview(workspaceId, id);
      setReviews((curr) => curr.filter((r) => r.id !== id));
      setDeleteReviewConfirmId(null);
      if (editingReviewId === id) setEditingReviewId(null);
      setError(null);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  async function handleAddObservation(event: FormEvent) {
    event.preventDefault();
    if (!task) return;
    try {
      const obs = await createObservation(
        workspaceId,
        obsTitle,
        obsDetail,
        obsKind === "problem" ? "incident" : obsKind,
        task.id,
        null,
        {
          subjectPersonId: getTaskAssigneeIds(task)[0] ?? null,
          entryKind: obsKind,
          importance: obsImportance,
        },
      );
      onObservationCreated(obs);
      setObsTitle("");
      setObsDetail("");
      setError(null);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  async function handleCreateFollowUp(event: FormEvent) {
    event.preventDefault();
    if (!task || isSavingFollowUp) return;
    setIsSavingFollowUp(true);
    try {
      const created = await createFollowUpAction({
        workspaceId,
        taskInstanceId: task.id,
        title: followUpTitle,
        description: followUpDescription,
        ownerType: followUpOwnerType,
        assigneePersonId: followUpOwnerType === "person" ? followUpAssigneeId || null : null,
        dueAt: localDateTimeToIso(followUpDueAt),
      });
      setFollowUpActions((current) => [...current, created]);
      setFollowUpTitle("");
      setFollowUpDescription("");
      setFollowUpOwnerType("self");
      setFollowUpAssigneeId("");
      setShowFollowUpForm(false);
      setError(null);
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setIsSavingFollowUp(false);
    }
  }

  async function handleFollowUpStatus(action: FollowUpAction, status: FollowUpAction["status"]) {
    try {
      const updated = await setFollowUpActionStatus(workspaceId, action.id, status);
      setFollowUpActions((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      setError(null);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  async function handleLinkJira(event: FormEvent) {
    event.preventDefault();
    if (!task || !selectedJiraIssueId || isLinkingJira) return;
    setIsLinkingJira(true);
    try {
      const link = await createTaskJiraLink(
        workspaceId,
        task.id,
        selectedJiraIssueId,
        jiraLinkNote,
      );
      setJiraLinks((curr) => [link, ...curr]);
      onJiraLinkCreated?.(link);
      try {
        const freshTasks = await listTasks(workspaceId);
        const updatedSelf = freshTasks.find((t) => t.id === task.id);
        if (updatedSelf) {
          onTaskUpdated(updatedSelf);
        }
      } catch {
        // ignore
      }
      setSelectedJiraIssueId("");
      setJiraLinkNote("");
      setActiveLayer(null);
      await refreshHistory(task.id);
      setError(null);
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setIsLinkingJira(false);
    }
  }

  async function handleRemoveJiraLink(linkId: string) {
    try {
      await deleteTaskJiraLink(workspaceId, linkId);
      setJiraLinks((curr) => curr.filter((l) => l.id !== linkId));
      onJiraLinkDeleted?.(linkId);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  async function handleDeleteTask() {
    if (!task) return;
    setIsDeleting(true);
    setError(null);
    try {
      await deleteTask(workspaceId, task.id);
      onTaskDeleted?.(task.id);
      onClose();
    } catch (reason) {
      setError(formatCommandError(reason));
      setIsDeleting(false);
    }
  }

  function openCreateIssueModal() {
    if (!task) return;
    const defaultConn =
      jiraConnections.find((c) => c.selectedProjectKey) ?? jiraConnections[0] ?? null;
    if (!defaultConn) return;

    const tpl = templates.find((t) => t.id === task.templateId);
    setCreateJiraSelectedConnId(defaultConn.id);
    setCreateJiraSummary(tpl?.name ?? "");
    setCreateJiraDesc(tpl?.description ?? "");
    setCreateJiraIssueType(defaultConn.defaultIssueType || "Task");

    // Map task importance to Jira priority
    const imp = (task.importance || "").toLowerCase();
    let mappedPriority = "Medium";
    if (imp === "critical") mappedPriority = "Highest";
    else if (imp === "high") mappedPriority = "High";
    else if (imp === "low") mappedPriority = "Low";
    setCreateJiraPriority(mappedPriority);

    // Default labels
    const rawLabels = (defaultConn.defaultLabels ?? "")
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    setCreateJiraLabels(rawLabels);
    setCreateJiraLabelInput("");

    setCreateJiraTargetStatus(defaultConn.defaultTargetStatus || "ready to develop");
    setCreateJiraError(null);
    setIsCreateJiraModalOpen(true);
  }

  function handleAddCreateLabel() {
    const trimmed = createJiraLabelInput.trim();
    if (!trimmed) return;
    const parts = trimmed.split(/[\s,]+/).filter(Boolean);
    setCreateJiraLabels((curr) => {
      const set = new Set(curr);
      for (const p of parts) set.add(p);
      return Array.from(set);
    });
    setCreateJiraLabelInput("");
  }

  function handleRemoveCreateLabel(labelToRemove: string) {
    setCreateJiraLabels((curr) => curr.filter((l) => l !== labelToRemove));
  }

  async function handleCreateJiraIssueSubmit(e: FormEvent) {
    e.preventDefault();
    if (!task || !createJiraSelectedConnId || isCreatingJiraIssue) return;
    if (!createJiraSummary.trim()) {
      setCreateJiraError(`${t(($) => $.integrations.issueSummaryLabel)} ${t(($) => $.drawer.requiredField)}`);
      return;
    }

    setIsCreatingJiraIssue(true);
    setCreateJiraError(null);
    try {
      const result = await createJiraIssueFromTask({
        workspaceId,
        taskInstanceId: task.id,
        connectionId: createJiraSelectedConnId,
        summary: createJiraSummary.trim(),
        description: createJiraDesc.trim() || null,
        issueType: createJiraIssueType.trim() || "Task",
        priority: createJiraPriority.trim() || "Medium",
        labels: createJiraLabels,
        targetStatus: createJiraTargetStatus.trim() || null,
      });

      setJiraLinks((curr) => [result.link, ...curr]);
      onJiraIssueCreated?.(result);
      setIsCreateJiraModalOpen(false);
      setActiveLayer(null);
    } catch (err) {
      setCreateJiraError(formatCommandError(err));
    } finally {
      setIsCreatingJiraIssue(false);
    }
  }

  const workflowStages: Array<{
    status: Exclude<TaskInstance["executionStatus"], "cancelled">;
    label: string;
    tone: SemanticTone;
  }> = [
    { status: "pending", label: t(($) => $.badges.execution.pending), tone: "neutral" },
    { status: "in_progress", label: t(($) => $.badges.execution.in_progress), tone: "teal" },
    { status: "ready_for_deploy", label: t(($) => $.badges.execution.ready_for_deploy), tone: "amber" },
    { status: "completed", label: t(($) => $.badges.execution.completed), tone: "green" },
  ];

  const verificationOptions: Array<[TaskInstance["verificationStatus"], string, SemanticTone]> = [
    ["unverified", t(($) => $.badges.verification.unverified), "neutral"],
    ["approved", t(($) => $.badges.verification.approved), "green"],
    ["rejected", t(($) => $.badges.verification.rejected), "red"],
  ];

  const workflowIndex: number =
    task.executionStatus === "completed"
      ? 3
      : task.executionStatus === "in_progress"
        ? 1
        : task.executionStatus === "ready_for_deploy"
          ? 2
          : task.executionStatus === "pending"
            ? 0
            : -1;
  const isCancelled = task.executionStatus === "cancelled";
  const isAllDone = task.executionStatus === "completed" && task.verificationStatus === "approved";
  const deploymentAt = taskExecutionStatusTimestamp("ready_for_deploy", task, events);

  const qualityCount = reviews.length + taskObservations.length;
  const taskAssigneeNames = getTaskAssigneeIds(task)
    .map((id) => nameOf(people.find((person) => person.id === id)))
    .filter((name): name is string => Boolean(name));
  const executionLabel = translateValue(t, "badges.execution", task.executionStatus);
  const verificationLabel = translateValue(t, "badges.verification", task.verificationStatus);
  const taskTabId = (tab: DrawerTab) => `task-detail-tab-${tab}`;


  async function handleAddReviewDirect(data: {
    outcome: Review["outcome"];
    notes: string;
    qualityScore: number | null;
    reviewerId: string;
    issueFlag: boolean;
  }): Promise<boolean> {
    if (!task) return false;
    try {
      const review = await createReview(
        workspaceId,
        task.id,
        data.outcome,
        data.notes,
        data.reviewerId || null,
        {
          qualityScore: data.qualityScore,
          issueFlag: data.issueFlag,
        },
      );
      setReviews((curr) => [review, ...curr]);
      setError(null);
      return true;
    } catch (reason) {
      setError(formatCommandError(reason));
      return false;
    }
  }

  async function handleAddObservationDirect(data: {
    kind: ObservationEntryKind;
    importance: ImportanceLevel;
    title: string;
    detail: string;
  }): Promise<boolean> {
    if (!task) return false;
    try {
      const observation = await createObservation(
        workspaceId,
        task.id,
        data.kind,
        data.importance,
        data.title,
        data.detail,
      );
      onObservationCreated(observation);
      setError(null);
      return true;
    } catch (reason) {
      setError(formatCommandError(reason));
      return false;
    }
  }

  async function handleSaveReviewEditDirect(data: {
    reviewId: string;
    outcome: Review["outcome"];
    notes: string;
    qualityScore: number | null;
    reviewerId: string;
    issueFlag: boolean;
  }): Promise<boolean> {
    try {
      const updated = await updateReview(
        workspaceId,
        data.reviewId,
        data.outcome,
        data.notes.trim(),
        data.reviewerId || null,
        {
          qualityScore: data.qualityScore,
          issueFlag: data.issueFlag,
        },
      );
      setReviews((curr) => curr.map((r) => (r.id === updated.id ? updated : r)));
      setError(null);
      return true;
    } catch (reason) {
      setError(formatCommandError(reason));
      return false;
    }
  }

  async function handleCreateFollowUpDirect(data: {
    title: string;
    description: string;
    ownerType: FollowUpAction["ownerType"];
    assigneePersonId: string | null;
    dueAt: string;
  }): Promise<boolean> {
    if (!task) return false;
    try {
      const created = await createFollowUpAction({
        workspaceId,
        taskInstanceId: task.id,
        title: data.title,
        description: data.description,
        ownerType: data.ownerType,
        assigneePersonId: data.assigneePersonId,
        dueAt: data.dueAt ? localDateTimeToIso(data.dueAt) : new Date().toISOString(),
      });
      setFollowUpActions((current) => [created, ...current]);
      setError(null);
      return true;
    } catch (reason) {
      setError(formatCommandError(reason));
      return false;
    }
  }
  return (
    <div
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={template?.name ?? t(($) => $.taskRow.fallbackTask)}
      onClick={onClose}
    >
      <aside className="drawer-panel" onClick={(event) => event.stopPropagation()}>
        <header className="drawer-top">
          <div className="drawer-utility-bar">
            <div className="drawer-utility-meta">
              <span
                className={`priority-dot priority-dot-${task.importance}`}
                title={t(($) => $.badges.importance[task.importance])}
              />
              <span className={`drawer-hero-status tone-${task.executionStatus === "completed" ? "green" : task.executionStatus === "cancelled" ? "red" : task.executionStatus === "in_progress" ? "teal" : task.executionStatus === "ready_for_deploy" ? "amber" : "neutral"}`}>
                <ExecutionStatusIcon status={task.executionStatus} size={12} />
                {executionLabel}
              </span>
              <span className={`drawer-hero-status tone-${task.verificationStatus === "approved" ? "green" : task.verificationStatus === "rejected" ? "red" : "neutral"}`}>
                <EyeIcon size={12} />
                {verificationLabel}
              </span>
            </div>

            <div className="drawer-header-actions">
              <div className="drawer-menu-container" ref={moreMenuRef}>
                <button
                  type="button"
                  className="btn-ghost btn-icon btn-sm"
                  onClick={() => setIsMoreMenuOpen((v) => !v)}
                  aria-label={t(($) => $.drawer.moreActions)}
                  aria-expanded={isMoreMenuOpen}
                  title={t(($) => $.drawer.moreActions)}
                >
                  <MoreVerticalIcon size={16} />
                </button>
                {isMoreMenuOpen && (
                  <div className="drawer-dropdown-menu" role="menu">
                    <button
                      type="button"
                      className="drawer-dropdown-item item-danger"
                      onClick={() => {
                        setIsMoreMenuOpen(false);
                        setDeleteConfirmOpen(true);
                        setDeleteUnderstood(false);
                      }}
                      role="menuitem"
                    >
                      <TrashIcon size={14} />
                      <span>{t(($) => $.drawer.deleteTaskBtn)}</span>
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                className="btn-ghost btn-icon btn-sm drawer-close-icon-btn"
                onClick={onClose}
                aria-label={t(($) => $.common.close)}
                title={t(($) => $.common.close)}
              >
                <XIcon size={16} />
              </button>
            </div>
          </div>

          <div className="drawer-title-row">
            <div className="drawer-title-main">
              <div style={{ minWidth: 0, flex: 1 }}>
                {isEditingTitle ? (
                  <form
                    className="drawer-title-edit-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleSaveTitle();
                    }}
                  >
                    <input
                      ref={titleInputRef}
                      type="text"
                      className="input drawer-title-input"
                      value={titleDraft}
                      onChange={(e) => setTitleDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          e.preventDefault();
                          setIsEditingTitle(false);
                          setTitleDraft(template?.name ?? "");
                        }
                      }}
                      placeholder={t(($) => $.drawer.titlePlaceholder)}
                      disabled={isSavingTitle}
                      maxLength={255}
                    />
                    <div className="drawer-title-edit-actions">
                      <button
                        type="submit"
                        className="btn-primary btn-sm btn-icon"
                        disabled={isSavingTitle || !titleDraft.trim()}
                        title={t(($) => $.drawer.saveTitle)}
                        aria-label={t(($) => $.drawer.saveTitle)}
                      >
                        <CheckIcon size={14} />
                      </button>
                      <button
                        type="button"
                        className="btn-ghost btn-sm btn-icon"
                        onClick={() => {
                          setIsEditingTitle(false);
                          setTitleDraft(template?.name ?? "");
                        }}
                        disabled={isSavingTitle}
                        title={t(($) => $.common.cancel)}
                        aria-label={t(($) => $.common.cancel)}
                      >
                        <XIcon size={14} />
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="drawer-title-heading-group">
                    <h2
                      className="drawer-title-text"
                      onClick={() => {
                        if (template) {
                          setTitleDraft(template.name);
                          setIsEditingTitle(true);
                        }
                      }}
                      title={template ? t(($) => $.drawer.editTitleHint) : undefined}
                      tabIndex={template ? 0 : undefined}
                      role={template ? "button" : undefined}
                      onKeyDown={(e) => {
                        if (template && (e.key === "Enter" || e.key === " ")) {
                          e.preventDefault();
                          setTitleDraft(template.name);
                          setIsEditingTitle(true);
                        }
                      }}
                    >
                      {template?.name ?? t(($) => $.taskRow.fallbackTask)}
                    </h2>
                    {template && (
                      <button
                        type="button"
                        className="btn-ghost btn-icon btn-sm drawer-title-edit-btn"
                        onClick={() => {
                          setTitleDraft(template.name);
                          setIsEditingTitle(true);
                        }}
                        aria-label={t(($) => $.drawer.editTitle)}
                        title={t(($) => $.drawer.editTitle)}
                      >
                        <EditIcon size={14} />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="drawer-tabs" role="tablist" aria-label={t(($) => $.drawer.tabListLabel)}>
            <button
              type="button"
              role="tab"
              id={taskTabId("overview")}
              aria-controls="task-detail-tabpanel"
              aria-selected={activeTab === "overview"}
              className={activeTab === "overview" ? "active" : ""}
              onClick={() => setActiveTab("overview")}
            >
              <span>{t(($) => $.drawer.tabOverview)}</span>
            </button>
            <button
              type="button"
              role="tab"
              id={taskTabId("quality")}
              aria-controls="task-detail-tabpanel"
              aria-selected={activeTab === "quality"}
              className={activeTab === "quality" ? "active" : ""}
              onClick={() => setActiveTab("quality")}
            >
              <span>{t(($) => $.drawer.tabQuality)}</span>
              {qualityCount > 0 && <span className="drawer-tab-count">{qualityCount}</span>}
            </button>
            <button
              type="button"
              role="tab"
              id={taskTabId("evidence")}
              aria-controls="task-detail-tabpanel"
              aria-selected={activeTab === "evidence"}
              className={activeTab === "evidence" ? "active" : ""}
              onClick={() => setActiveTab("evidence")}
            >
              <PaperclipIcon size={12} />
              <span>{t(($) => $.drawer.tabEvidence)}</span>
              {taskEvidence.length > 0 && (
                <span className="drawer-tab-count">{taskEvidence.length}</span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              id={taskTabId("history")}
              aria-controls="task-detail-tabpanel"
              aria-selected={activeTab === "history"}
              className={activeTab === "history" ? "active" : ""}
              onClick={() => setActiveTab("history")}
            >
              <HistoryIcon size={12} />
              <span>{t(($) => $.drawer.tabHistory)}</span>
              {events.length > 0 && <span className="drawer-tab-count">{events.length}</span>}
            </button>
          </div>

          {error && <p className="error" style={{ margin: 0 }}>{error}</p>}
        </header>

        <div className="drawer-split-body" ref={splitBodyRef}>
          <div
            ref={mainColRef}
            className="drawer-main-col drawer-body"
            id="task-detail-tabpanel"
            role="tabpanel"
            aria-labelledby={taskTabId(activeTab)}
            tabIndex={0}
          >
            {activeTab === "overview" && (
              <TaskOverviewTab
                task={task}
                template={template}
                events={events}
                workspaceTimezone={workspaceTimezone}
                workspaceId={workspaceId}
                locale={locale}
                calendarSystem={calendarSystem}
                isAllDone={isAllDone}
                isCancelled={isCancelled}
                workflowIndex={workflowIndex}
                workflowStages={workflowStages}
                verificationOptions={verificationOptions}
                jiraLinks={jiraLinks}
                jiraIssues={jiraIssues}
                jiraConnections={jiraConnections}
                isSyncingLinkedJira={isSyncingLinkedJira}
                statusPrompt={statusPrompt}
                deploymentAt={deploymentAt}
                onTransitionExecution={async (targetStatus, stages, cancellationReason) => {
                  if (!task) return;
                  try {
                    const updated = await transitionTaskExecution(
                      workspaceId,
                      task.id,
                      targetStatus,
                      stages,
                      cancellationReason,
                    );
                    onTaskUpdated(updated);
                    await refreshHistory(task.id);
                    setError(null);
                  } catch (reason) {
                    setError(formatCommandError(reason));
                  }
                }}
                onVerification={handleVerification}
                onTemplateUpdated={onTemplateUpdated}
                onOpenJira={() => setActiveLayer("jira")}
                onOpenCreateJira={() => openCreateIssueModal()}
                onSyncLinkedJiraTasks={onSyncLinkedJiraTasks}
                onRemoveJiraLink={handleRemoveJiraLink}
                onStatusPromptDismiss={() => setStatusPrompt(null)}
                onStatusPromptAction={() => setActiveLayer("status_followup")}
                onError={setError}
              />
            )}

            {activeTab === "quality" && (
              <TaskQualityTab
                workspaceTimezone={workspaceTimezone}
                people={people}
                reviews={reviews}
                taskObservations={taskObservations}
                followUpActions={followUpActions}
                onAddReview={handleAddReviewDirect}
                onAddObservation={handleAddObservationDirect}
                onSaveReviewEdit={handleSaveReviewEditDirect}
                onDeleteReview={handleDeleteReview}
                onCreateFollowUp={handleCreateFollowUpDirect}
                onFollowUpStatus={handleFollowUpStatus}
              />
            )}

            {activeTab === "evidence" && (
              <TaskEvidenceTab
                workspaceId={workspaceId}
                taskId={task.id}
                evidence={taskEvidence}
                onEvidenceCreated={onEvidenceCreated}
              />
            )}

            {activeTab === "history" && (
              <TaskHistoryTab
                events={events}
                postponements={postponements}
                workspaceTimezone={workspaceTimezone}
                onDeleteHistoryEvent={async (eventId, postponementId) => {
                  try {
                    await deleteTaskHistoryEvent(workspaceId, task.id, eventId, postponementId);
                    await refreshHistory(task.id);
                    setError(null);
                  } catch (reason) {
                    setError(formatCommandError(reason));
                  }
                }}
                onClearHistory={async () => {
                  try {
                    await clearTaskHistory(workspaceId, task.id);
                    await refreshHistory(task.id);
                    setError(null);
                  } catch (reason) {
                    setError(formatCommandError(reason));
                  }
                }}
              />
            )}
          </div>

          <TaskPropertiesSidebar
            task={task}
            workspaceTimezone={workspaceTimezone}
            locale={locale}
            calendarSystem={calendarSystem}
            people={people}
            teams={teams}
            taskLabels={taskLabels}
            onMetaUpdate={handleMetaUpdate}
            onOpenReschedule={() => {
              setPostponeAt(toLocalDateTimeInput(new Date(task.dueAt)));
              setPostponeReason("");
              setActiveLayer("reschedule");
            }}
            onOpenDeadline={() => setActiveLayer("deadline")}
          />
        </div>

        <TaskLayerSheet
          activeLayer={activeLayer}
          statusPrompt={statusPrompt}
          task={task}
          template={template ?? null}
          workspaceTimezone={workspaceTimezone}
          jiraConnections={jiraConnections ?? []}
          jiraIssues={jiraIssues}
          jiraLinks={jiraLinks}
          onClose={() => setActiveLayer(null)}
          onQuickPresetPostpone={handleQuickPresetPostpone}
          onPostpone={async (dueAt, reason) => {
            const updated = await postponeTask(workspaceId, task.id, localDateTimeToIso(dueAt), reason);
            onTaskUpdated(updated);
            await refreshHistory(task.id);
          }}
          onMetaUpdate={async (p) => {
            await handleMetaUpdate(p);
          }}
          onLinkJira={async (issueId, note) => {
            const link = await createTaskJiraLink(workspaceId, task.id, issueId, note || undefined);
            setJiraLinks((curr) => [link, ...curr]);
            onJiraLinkCreated?.(link);
          }}
          onOpenCreateJiraModal={openCreateIssueModal}
          onStatusFollowup={async (score, note) => {
            if (statusPrompt === "cancelled") {
              const obs = await createObservation(
                workspaceId,
                task.id,
                "problem",
                "high",
                t(($) => $.drawer.promptCancelledCta),
                note,
              );
              onObservationCreated(obs);
            } else {
              const rev = await createReview(
                workspaceId,
                task.id,
                statusPrompt === "rejected" ? "rejected" : "approved",
                note,
                null,
                { qualityScore: score, issueFlag: statusPrompt === "rejected" },
              );
              setReviews((curr) => [rev, ...curr]);
            }
          }}
        />
      </aside>

      {/* Create Jira Issue Modal */}
      {task && (
        <TaskCreateJiraModal
          isOpen={isCreateJiraModalOpen}
          task={task}
          template={template ?? null}
          jiraConnections={jiraConnections ?? []}
          people={people}
          isCreating={isCreatingJiraIssue}
          onClose={() => setIsCreateJiraModalOpen(false)}
          onSubmit={async (data) => {
            setIsCreatingJiraIssue(true);
            try {
              const res = await createJiraIssueFromTask({
                workspaceId,
                taskInstanceId: task.id,
                connectionId: data.connectionId,
                summary: data.summary,
                description: data.description,
                issueType: data.issueType,
                priority: data.priority,
                labels: data.labels,
                targetStatus: data.targetStatus,
              });
              onJiraIssueCreated?.(res);
              if (res.link) {
                setJiraLinks((curr) => [res.link, ...curr]);
              }
            } finally {
              setIsCreatingJiraIssue(false);
            }
          }}
        />
      )}

      {/* Delete Task Confirmation Modal */}
      {task && (
        <TaskDeleteModal
          isOpen={deleteConfirmOpen}
          taskTitle={template?.name ?? t(($) => $.taskRow.fallbackTask)}
          isDeleting={isDeleting}
          onClose={() => setDeleteConfirmOpen(false)}
          onConfirm={handleDeleteTask}
        />
      )}
    </div>
  );
}
