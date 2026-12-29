import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import {
  createWorkspace,
  getTask,
  globalSearch,
  listTasks,
  getFollowUpsOverview,
  listWorkspaceReviews,
  listWorkspaces,
  postponeTask,
  reorderTasks,
  seedSampleWorkspace,
  setTaskExecutionStatus,
  setTaskVerificationStatus,
  type SearchResult,
  type TaskInstance,
  type Team,
} from "../lib/tauri";
import { computeFollowUpStats, type FollowUpStats } from "../lib/followups";
import { syncAndroidSystemBars } from "../lib/platform";
import { deleteTaskJiraLink, listJiraIssues, listWorkspaceTaskJiraLinks, syncLinkedJiraTasks } from "../lib/tauri/jira";
import { setTasksAutoSyncPausedError } from "../lib/taskSync";
import { dateKeyInTimezone, formatCommandError } from "../lib/format";
import { isInDailyCheck } from "../lib/taskDate";
import { useI18n } from "../lib/i18n";
import { isReviewableTask } from "../lib/taskReview";
import { type ScreenId } from "../components/shared";
import { SearchPalette, type SearchScope } from "../components/search/SearchPalette";
import { TodayView } from "../components/today";
import { ScheduleView } from "../components/calendar/ScheduleView";
import { FollowUpsView } from "../components/followups";
import { MailView } from "../components/mail";
import { reporting, useNotifications } from "../components/notifications/useNotifications";
import type { AppNotification } from "../lib/tauri/notifications";
import { parseNotificationPayload } from "../components/notifications/notificationUtils";
import { CreateTaskModal, TaskLabelsView, TaskDetailDrawer, TaskReviewView, type DrawerTab, type CreateTaskModalProps } from "../components/tasks";
import type { ReviewDraft } from "../components/tasks/ReviewRow";
import { PRIMARY_NAV } from "./navigation";
import { AppHeader } from "./AppHeader";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { useWorkspaceData } from "./useWorkspaceData";
import { existingTeam } from "../lib/myTeam";
import { OPEN_TASK_EVENT, TaskSignalsProvider, type OpenTaskRequest } from "../lib/taskSignals";
import { TLS_CERTIFICATE_REJECTED_EVENT } from "../lib/tauri/certificates";
import type { SettingsTabId } from "../components/settings/SettingsView";
import type { OpenableTarget } from "../components/documents/DocumentUsage";
import { FloatingRecorder } from "../components/meetings/FloatingRecorder";
import type { MeetingRecording } from "../components/meetings/meetingRecorder";
import type { MeetingsRequest } from "../components/meetings/MeetingsView";
import type { CalendarEvent } from "../lib/tauri/calendars";
import { PageWorkspaceContext } from "../components/shared/PageHeader";
import { DocumentNavigationContext, type DocumentNavigation } from "../components/documents/DocumentNavigation";
import { getPersonDisplayName } from "../lib/people";
import { DEFAULT_WORKSPACE_COLOR, hasOwnColor } from "../lib/workspaceColor";

// Screens behind the More menu, and first-run onboarding, load on demand so
// the Today/Calendar shell and desktop widgets start from a smaller bundle.
// Import from the component file, not the feature barrel, so the chunk splits.
const WorkspaceOnboarding = lazy(() =>
  import("./WorkspaceOnboarding").then((m) => ({ default: m.WorkspaceOnboarding })),
);
const DocumentsOverlay = lazy(() => import("../components/documents/DocumentsOverlay").then((m) => ({ default: m.DocumentsOverlay })));
const DocumentsView = lazy(() =>
  import("../components/documents/DocumentsView").then((m) => ({ default: m.DocumentsView })),
);
const ArchiveView = lazy(() =>
  import("../components/archive/ArchiveView").then((m) => ({ default: m.ArchiveView })),
);
const TeamImpactView = lazy(() =>
  import("../components/team/TeamImpactView").then((m) => ({ default: m.TeamImpactView })),
);
const AnalyticsReportsView = lazy(() =>
  import("../components/analytics/AnalyticsReportsView").then((m) => ({ default: m.AnalyticsReportsView })),
);
const IntegrationsView = lazy(() =>
  import("../components/jira/IntegrationsView").then((m) => ({ default: m.IntegrationsView })),
);
const WorkspaceManagementView = lazy(() =>
  import("../components/workspace/WorkspaceManagementView").then((m) => ({ default: m.WorkspaceManagementView })),
);
const CalendarConnectionsView = lazy(() =>
  import("../components/calendar/CalendarConnectionsView").then((m) => ({ default: m.CalendarConnectionsView })),
);
const SyncView = lazy(() => import("../components/sync/SyncView").then((m) => ({ default: m.SyncView })));
const NotificationsView = lazy(() =>
  import("../components/notifications/NotificationsView").then((m) => ({ default: m.NotificationsView })),
);
const PersonProfileView = lazy(() =>
  import("../components/team/PersonProfileView").then((m) => ({ default: m.PersonProfileView })),
);
const MeetingsView = lazy(() =>
  import("../components/meetings").then((m) => ({ default: m.MeetingsView })),
);
const TemplatesView = lazy(() =>
  import("../components/templates").then((m) => ({ default: m.TemplatesView })),
);
const SettingsView = lazy(() =>
  import("../components/settings/SettingsView").then((m) => ({ default: m.SettingsView })),
);

const THEME_KEY = "teambin.theme";

/** Leaving the screen would throw away what was typed in a dialog. The task drawer is no such dialog. */
const isModalOpen = () => document.querySelector('[role="dialog"][aria-modal="true"]:not(.drawer-backdrop)') !== null;

export default function App() {
  const { locale, dir, t } = useI18n();
  const {
    isBootstrapping,
    health,
    migrationStatus,
    workspaces,
    setWorkspaces,
    activeWorkspaceId,
    setActiveWorkspaceId,
    error,
    operationError,
    setOperationError,
    teams,
    setTeams,
    people,
    setPeople,
    checklistTemplates,
    taskTemplates,
    setTaskTemplates,
    tasks,
    setTasks,
    taskLabels,
    setTaskLabels,
    observations,
    setObservations,
    evidence,
    setEvidence,
    reviews,
    setReviews,
    jiraConnections,
    setJiraConnections,
    jiraIssues,
    setJiraIssues,
    taskJiraLinks,
    setTaskJiraLinks,
    kpiDefinitions,
    setKpiDefinitions,
    kpiSnapshots,
    setKpiSnapshots,
    reports,
    setReports,
    backups,
    setBackups,
    calendarConnections,
    calendarEvents,
    setCalendarEvents,
    activeWorkspace,
    loadGlobalMeta,
    loadWorkspaceData,
    refreshCalendars,
    myTeamId,
    setMyTeam,
  } = useWorkspaceData();
  const [activeScreen, setActiveScreen] = useState<ScreenId>("today");
  /** Unsent notes of the review page by task ID, kept while another page is open. */
  const [reviewDrafts, setReviewDrafts] = useState<ReadonlyMap<string, ReviewDraft>>(new Map());
  /** The workspace on screen now, to drop a response that arrives after a switch. */
  const shownWorkspaceId = useRef(activeWorkspaceId);
  useEffect(() => {
    shownWorkspaceId.current = activeWorkspaceId;
  }, [activeWorkspaceId]);
  // Opens the Meetings screen on a note, a person's next 1:1, or an event's notes.
  const [meetingsRequest, setMeetingsRequest] = useState<MeetingsRequest | null>(null);
  const clearMeetingsRequest = useCallback(() => setMeetingsRequest(null), []);
  const openMeetingNotes = (event: CalendarEvent, transcript = false) => {
    setMeetingsRequest({ kind: "event", event, transcript });
    setActiveScreen("meetings");
  };
  const startOneOnOne = (personId: string) => {
    setMeetingsRequest({ kind: "person", personId });
    setActiveScreen("meetings");
  };
  // My team (Settings → General) for the top-bar team menu.
  const myTeam = useMemo(() => teams.find((team) => team.id === existingTeam(myTeamId, teams)) ?? null, [teams, myTeamId]);
  const myTeamMembers = useMemo(
    () => (myTeam ? people.filter((person) => person.teamId === myTeam.id) : []),
    [people, myTeam],
  );
  // The person shown on the profile screen, and the screen to go back to.
  const [profile, setProfile] = useState<{ personId: string; returnTo: ScreenId } | null>(null);
  const openProfile = useCallback(
    (personId: string, returnTo: ScreenId) => {
      setProfile({ personId, returnTo });
      setActiveScreen("person");
    },
    [],
  );
  // A server presented a certificate that is not trusted; connections to it stay
  // blocked until the user reviews it in Settings > Certificates.
  const [certificateBlocked, setCertificateBlocked] = useState(false);
  const [settingsTab, setSettingsTab] = useState<{ tab: SettingsTabId; request: number }>({
    tab: "general",
    request: 0,
  });
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    try {
      void listen(TLS_CERTIFICATE_REJECTED_EVENT, () => setCertificateBlocked(true)).then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      });
    } catch {
      // Ignored outside the Tauri runtime.
    }
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
  // The file manager as a layer over the current screen. On the Documents
  // screen itself there is nothing to cover, so the screen is used instead.
  const [documentsOverlay, setDocumentsOverlay] = useState(false);
  const showDocumentsOverlay = documentsOverlay && activeScreen !== "documents";
  useEffect(() => {
    if (activeScreen === "documents") setDocumentsOverlay(false);
  }, [activeScreen, documentsOverlay]);
  // Document chosen in search or in a linked list, opened by the file manager.
  const [pendingDocumentId, setPendingDocumentId] = useState<string | null>(null);
  const clearPendingDocument = useCallback(() => setPendingDocumentId(null), []);
  const [pendingFolderId, setPendingFolderId] = useState<string | null>(null);
  const clearPendingFolder = useCallback(() => setPendingFolderId(null), []);
  const [pendingDocumentSettings, setPendingDocumentSettings] = useState(false);
  const clearPendingDocumentSettings = useCallback(() => setPendingDocumentSettings(false), []);
  const documentNavigation = useMemo<DocumentNavigation>(
    () => ({
      openDocument: (documentId) => {
        setPendingDocumentId(documentId);
        setDocumentsOverlay(true);
      },
      openFolder: (folderId) => {
        setPendingFolderId(folderId);
        setDocumentsOverlay(true);
      },
      openSettings: () => {
        setPendingDocumentSettings(true);
        setDocumentsOverlay(true);
      },
    }),
    [],
  );
  const [followUpStats, setFollowUpStats] = useState<FollowUpStats | null>(null);
  const activeFollowUpsCount = followUpStats?.activeTotal ?? 0;
  const handleFollowUpStats = useCallback(
    (stats: FollowUpStats) => {
      if (shownWorkspaceId.current === activeWorkspaceId) setFollowUpStats(stats);
    },
    [activeWorkspaceId],
  );
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">(() =>
    localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light",
  );
  const [isCreateTaskModalOpen, setIsCreateTaskModalOpen] = useState(false);
  const [createTaskInitialJiraIssue, setCreateTaskInitialJiraIssue] =
    useState<CreateTaskModalProps["initialJiraIssue"]>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [selectedTaskTab, setSelectedTaskTab] = useState<DrawerTab>("overview");
  const [notificationCalendarEventId, setNotificationCalendarEventId] = useState<string | null>(null);
  const [notificationCalendarOpenRequest, setNotificationCalendarOpenRequest] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteScope, setPaletteScope] = useState<SearchScope>("all");
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);

  // Blank workspace onboarding form
  const [workspaceName, setWorkspaceName] = useState("");
  const [timezone, setTimezone] = useState(
    Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  );
  const [workspaceColor, setWorkspaceColor] = useState(DEFAULT_WORKSPACE_COLOR);
  const [seedingSample, setSeedingSample] = useState(false);

  const workspaceTimezone = activeWorkspace?.timezone ?? "UTC";
  // Keep date-derived workspace state current while the desktop window stays open.
  // A periodic tick also recovers when the process is suspended across midnight.
  const [currentTime, setCurrentTime] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 15_000);
    return () => clearInterval(timer);
  }, []);
  const todayKey = useMemo(
    () => dateKeyInTimezone(currentTime.toISOString(), workspaceTimezone),
    [currentTime, workspaceTimezone],
  );
  const [selectedDateKey, setSelectedDateKey] = useState<string>(todayKey);

  useEffect(() => {
    setSelectedDateKey(todayKey);
  }, [activeWorkspaceId, todayKey]);

  // The top-bar badge must not wait for the Follow-ups page to be opened.
  useEffect(() => {
    setFollowUpStats(null);
    if (!activeWorkspaceId) return;
    let cancelled = false;
    getFollowUpsOverview(activeWorkspaceId)
      .then((overview) => { if (!cancelled) setFollowUpStats(computeFollowUpStats(overview)); })
      .catch(() => { /* the badge is optional; the Follow-ups page reports load errors */ });
    return () => { cancelled = true; };
  }, [activeWorkspaceId]);

  // The desktop widget asks the main window to open a task on a given tab,
  // e.g. after a click on its review, note or attachment indicator.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    try {
      void listen<OpenTaskRequest>(OPEN_TASK_EVENT, ({ payload }) => {
        if (!payload?.taskId) return;
        setActiveWorkspaceId(payload.workspaceId);
        setSelectedTaskId(payload.taskId);
        setSelectedTaskTab(payload.tab ?? "overview");
      }).then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      });
    } catch {
      // Ignored outside the Tauri runtime
    }
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [setActiveWorkspaceId]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.classList.toggle("dark", theme === "dark");
    localStorage.setItem(THEME_KEY, theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute("content", theme === "dark" ? "#111214" : "#F6F6F3");
    }
    syncAndroidSystemBars(theme);
    void emit("teambin://theme-changed", theme).catch(() => {});
  }, [theme]);

  useEffect(() => {
    document.title = "TeamBin";
  }, []);

  // Global search inside command palette
  useEffect(() => {
    if (!activeWorkspaceId || !searchQuery.trim()) {
      setSearchResults([]);
      return;
    }
    const timeout = window.setTimeout(() => {
      globalSearch(activeWorkspaceId, searchQuery)
        .then(setSearchResults)
        .catch(() => undefined);
    }, 150);
    return () => window.clearTimeout(timeout);
  }, [activeWorkspaceId, searchQuery]);

  /** Opens the task, meeting, or person a document is linked to. */
  function openLinkedRecord(type: OpenableTarget, id: string) {
    setDocumentsOverlay(false);
    if (type === "task") {
      setSelectedTaskId(id);
      setSelectedTaskTab("overview");
    } else if (type === "meeting") {
      setSelectedTaskId(null);
      setMeetingsRequest({ kind: "note", noteId: id });
      setActiveScreen("meetings");
    } else {
      setSelectedTaskId(null);
      openProfile(id, activeScreen === "person" ? (profile?.returnTo ?? "team") : activeScreen);
    }
  }

  /** Opens the recorded note or document, from any screen or workspace. */
  function openRecording({ docked, workspaceId, noteId, documentId }: MeetingRecording): boolean {
    if (docked) {
      // The note is open below a layer.
      setDocumentsOverlay(false);
      setSelectedTaskId(null);
      return true;
    }
    if (documentId) {
      if (!showDocumentsOverlay && isModalOpen()) return false;
      setActiveWorkspaceId(workspaceId);
      documentNavigation.openDocument(documentId);
      return true;
    }
    if (!noteId || isModalOpen()) return false;
    setActiveWorkspaceId(workspaceId);
    openLinkedRecord("meeting", noteId);
    setMeetingsRequest({ kind: "note", noteId, transcript: true });
    return true;
  }

  // Global keyboard shortcuts
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        if (!activeWorkspaceId) return;
        event.preventDefault();
        setPaletteScope("all");
        setDocumentsOverlay(false);
        setPaletteOpen((open) => !open);
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "d") {
        if (!activeWorkspaceId) return;
        event.preventDefault();
        setDocumentsOverlay((open) => !open);
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key === ",") {
        if (!activeWorkspaceId || isModalOpen()) return;
        event.preventDefault();
        setActiveScreen("settings");
        setMoreMenuOpen(false);
        return;
      }
      // Escape and the one-key shortcuts below act on the screen behind the layer.
      if (showDocumentsOverlay && !paletteOpen) return;
      if (event.key === "Escape") {
        setPaletteOpen(false);
        setShortcutsOpen(false);
        setMoreMenuOpen(false);
        setSelectedTaskId(null);
        return;
      }
      const target = event.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (inInput || paletteOpen) return;

      if (event.key === "?") {
        event.preventDefault();
        setShortcutsOpen((open) => !open);
        return;
      }
      if (isModalOpen()) return;
      if (event.key.toLowerCase() === "n") {
        if (!activeWorkspaceId) return;
        event.preventDefault();
        setIsCreateTaskModalOpen(true);
        return;
      }
      const nav = PRIMARY_NAV.find((item) => item.shortcut === event.key);
      if (nav && activeWorkspaceId) {
        event.preventDefault();
        setActiveScreen(nav.id);
        setMoreMenuOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [paletteOpen, activeWorkspaceId, showDocumentsOverlay]);

  async function handleCreateWorkspace(event: FormEvent) {
    event.preventDefault();
    setOperationError(null);
    try {
      const ws = await createWorkspace(workspaceName, timezone, workspaceColor);
      setWorkspaces((curr) => [...curr, ws].sort((a, b) => a.name.localeCompare(b.name)));
      setActiveWorkspaceId(ws.id);
      setWorkspaceName("");
      setWorkspaceColor(DEFAULT_WORKSPACE_COLOR);
    } catch (reason) {
      setOperationError(formatCommandError(reason));
    }
  }

  async function handleSeedSampleWorkspace() {
    setOperationError(null);
    setSeedingSample(true);
    try {
      const ws = await seedSampleWorkspace(undefined, timezone, locale);
      setWorkspaces((curr) => [...curr, ws].sort((a, b) => a.name.localeCompare(b.name)));
      setActiveWorkspaceId(ws.id);
      setActiveScreen("today");
    } catch (reason) {
      setOperationError(formatCommandError(reason));
    } finally {
      setSeedingSample(false);
    }
  }

  async function handleTaskStatus(
    task: TaskInstance,
    status: TaskInstance["executionStatus"],
    completedAt?: string | null,
  ) {
    if (!activeWorkspaceId) return;
    try {
      const updated = await setTaskExecutionStatus(activeWorkspaceId, task.id, status, completedAt);
      setTasks((curr) => curr.map((item) => (item.id === updated.id ? updated : item)));
      void listTasks(activeWorkspaceId).then(setTasks);
      setOperationError(null);
    } catch (reason) {
      setOperationError(formatCommandError(reason));
    }
  }

  async function handleVerifyTask(task: TaskInstance) {
    if (!activeWorkspaceId) return;
    try {
      const updated = await setTaskVerificationStatus(activeWorkspaceId, task.id, "approved");
      setTasks((curr) => curr.map((item) => (item.id === updated.id ? updated : item)));
      void listTasks(activeWorkspaceId).then(setTasks);
      setOperationError(null);
    } catch (reason) {
      setOperationError(formatCommandError(reason));
    }
  }

  async function handlePostponeTask(task: TaskInstance, newDueAtIso: string, reason: string) {
    if (!activeWorkspaceId) return;
    try {
      const updated = await postponeTask(activeWorkspaceId, task.id, newDueAtIso, reason);
      setTasks((curr) => curr.map((item) => (item.id === updated.id ? updated : item)));
      void listTasks(activeWorkspaceId).then(setTasks);
      setOperationError(null);
    } catch (reasonErr) {
      setOperationError(formatCommandError(reasonErr));
    }
  }

  async function handleReorderTasks(taskIds: string[], dueAtIso?: string | null) {
    if (!activeWorkspaceId) return;
    const previousTasks = tasks;
    const orderMap = new Map(taskIds.map((id, idx) => [id, idx]));
    setTasks((curr) =>
      curr.map((item) => {
        const nextOrder = orderMap.get(item.id);
        if (nextOrder === undefined) return item;
        return {
          ...item,
          sortOrder: nextOrder,
          dueAt: dueAtIso ?? item.dueAt,
        };
      }),
    );
    try {
      const updatedRows = await reorderTasks({
        workspaceId: activeWorkspaceId,
        taskIds,
        dueAt: dueAtIso ?? null,
      });
      const updatedMap = new Map(updatedRows.map((row) => [row.id, row]));
      setTasks((curr) => curr.map((item) => updatedMap.get(item.id) ?? item));
      setOperationError(null);
    } catch (reasonErr) {
      setTasks(previousTasks);
      setOperationError(formatCommandError(reasonErr));
    }
  }

  const [isSyncingLinkedJira, setIsSyncingLinkedJira] = useState(false);

  async function handleSyncLinkedJiraTasks(taskInstanceId?: string | null) {
    if (!activeWorkspaceId || isSyncingLinkedJira) return;
    setIsSyncingLinkedJira(true);
    setOperationError(null);
    try {
      const res = await syncLinkedJiraTasks(activeWorkspaceId, taskInstanceId);
      setTasks(res.tasks);
      setJiraIssues(res.issues);
      setTaskJiraLinks(res.links);
      setTasksAutoSyncPausedError(null);
      const finishMs = Date.now();
      try {
        localStorage.setItem("teambin.lastTasksSyncTime", String(finishMs));
        window.dispatchEvent(new CustomEvent("teambin:tasks-synced", { detail: finishMs }));
      } catch {}
    } catch (reason) {
      // Shown in the Jira sync button tooltip instead of the page banner; pauses auto-sync.
      setTasksAutoSyncPausedError(formatCommandError(reason));
    } finally {
      setIsSyncingLinkedJira(false);
    }
  }

  function openAiSettings() {
    setSettingsTab((current) => ({ tab: "ai", request: current.request + 1 }));
    setActiveScreen("settings");
  }

  function openCompetencySettings() {
    setSettingsTab((current) => ({ tab: "competencies", request: current.request + 1 }));
    setActiveScreen("settings");
  }

  function handleInspectTask(task: TaskInstance, tab: DrawerTab = "overview") {
    setSelectedTaskId(task.id);
    setSelectedTaskTab(tab);
  }

  function handleCreateTaskFromJira(issue: NonNullable<typeof createTaskInitialJiraIssue>) {
    setPaletteOpen(false);
    setCreateTaskInitialJiraIssue(issue);
    setIsCreateTaskModalOpen(true);
  }

  function handleSelectSearchResult(result: SearchResult) {
    setPaletteOpen(false);
    if (result.kind === "task") {
      setSelectedTaskId(result.id);
      setSelectedTaskTab("overview");
    } else if (result.kind === "observation") {
      // Notes are shown on their task; a note without a task has no page.
      const taskId = observations.find((obs) => obs.id === result.id)?.taskInstanceId;
      if (taskId) {
        setSelectedTaskId(taskId);
        setSelectedTaskTab("overview");
      }
    } else if (result.kind === "person") {
      setActiveScreen("team");
    } else if (result.kind === "checklist") {
      setActiveScreen("today");
    } else if (result.kind === "jira_issue") {
      setActiveScreen("integrations");
    }
  }

  const taskTitles = useMemo(() => new Map(taskTemplates.map((template) => [template.id, template.name])), [taskTemplates]);
  // Task id → title (a task's title is its template's name), for 1:1 briefs.
  const taskNames = useMemo(() => {
    const names: Record<string, string> = {};
    for (const task of tasks) {
      const title = taskTitles.get(task.templateId);
      if (title) names[task.id] = title;
    }
    return names;
  }, [tasks, taskTitles]);

  const openDueCount = useMemo(
    () =>
      tasks.filter((t) => {
        if (t.executionStatus === "completed" || t.executionStatus === "cancelled") return false;
        return isInDailyCheck(t, workspaceTimezone, todayKey);
      }).length,
    [tasks, workspaceTimezone, todayKey],
  );

  const [extraSelectedTask, setExtraSelectedTask] = useState<TaskInstance | null>(null);

  const selectedTask = useMemo(
    () => tasks.find((t) => t.id === selectedTaskId) ?? extraSelectedTask,
    [tasks, selectedTaskId, extraSelectedTask],
  );

  useEffect(() => {
    if (!selectedTaskId || !activeWorkspaceId) {
      setExtraSelectedTask(null);
      return;
    }
    const found = tasks.find((t) => t.id === selectedTaskId);
    if (!found) {
      void getTask(activeWorkspaceId, selectedTaskId)
        .then((t) => setExtraSelectedTask(t))
        .catch(() => setExtraSelectedTask(null));
    } else {
      setExtraSelectedTask(null);
    }
  }, [selectedTaskId, activeWorkspaceId, tasks]);

  const {
    notifications,
    counts: notificationCounts,
    preferences: notificationPreferences,
    platformStatus: notificationPlatformStatus,
    selectedNotificationId,
    setSelectedNotificationId,
    refresh: refreshNotifications,
    handleMarkRead: handleMarkNotificationRead,
    handleMarkAllRead: handleMarkAllNotificationsRead,
    handleCancelNotification,
    handleCancelAllScheduled,
    handleRescheduleNotification,
    handleDeleteNotification,
    handleClearHistory: handleClearNotificationHistory,
    handleCreateCustomNotification,
    handleReconcileCalendar: handleReconcileCalendarNotifications,
    handleUpdatePreference: handleUpdateNotificationPreference,
    handleRequestPermission: handleRequestNotificationPermission,
    handleOpenChannelSettings,
  } = useNotifications(activeWorkspaceId, setOperationError, (openedNotif) => {
    const payload = parseNotificationPayload(openedNotif.payloadJson);
    if (payload.taskInstanceId) {
      setSelectedTaskId(payload.taskInstanceId);
      setSelectedTaskTab("overview");
      setActiveScreen("today");
    } else if (payload.eventId) {
      setNotificationCalendarEventId(payload.eventId);
      setNotificationCalendarOpenRequest((current) => current + 1);
      setActiveScreen("schedule");
    } else {
      setActiveScreen("notifications");
    }
    setSelectedNotificationId(openedNotif.id);
  });

  function handleOpenNotificationItem(notification: AppNotification) {
    setSelectedNotificationId(notification.id);
    if (!notification.isRead) {
      void handleMarkNotificationRead(notification, true);
    }
    setActiveScreen("notifications");
  }

  /** Loads the reviews again: task rows show their count, the review page the last note. */
  function refreshReviews() {
    if (!activeWorkspaceId) return;
    void listWorkspaceReviews(activeWorkspaceId)
      .then((next) => {
        if (shownWorkspaceId.current === activeWorkspaceId) setReviews(next);
      })
      .catch(() => undefined);
  }

  const pendingReviewCount = useMemo(
    () =>
      tasks.filter(
        (task) =>
          isReviewableTask(task) && task.verificationStatus === "unverified",
      ).length,
    [tasks],
  );

  const ownColor = hasOwnColor(activeWorkspace?.color) ? activeWorkspace.color : null;
  const workspaceThemeStyle = ownColor ? ({ "--workspace-color": ownColor } as CSSProperties) : undefined;

  return (
    <TaskSignalsProvider reviews={reviews} observations={observations} evidence={evidence}>
    <div className={ownColor ? "app-frame has-own-color" : "app-frame"} dir={dir} lang={locale} style={workspaceThemeStyle}>
      <DocumentNavigationContext.Provider value={documentNavigation}>
      <AppHeader
        myTeam={myTeam}
        myTeamMembers={myTeamMembers}
        onOpenProfile={(personId) => openProfile(personId, activeScreen === "person" ? profile?.returnTo ?? "team" : activeScreen)}
        activeScreen={activeScreen}
        activeWorkspace={activeWorkspace}
        activeWorkspaceId={activeWorkspaceId}
        workspaces={workspaces}
        people={people}
        todayKey={todayKey}
        health={health}
        openDueCount={openDueCount}
        activeFollowUpsCount={activeFollowUpsCount}
        pendingReviewCount={pendingReviewCount}
        theme={theme}
        moreMenuOpen={moreMenuOpen}
        onMoreMenuChange={setMoreMenuOpen}
        onNavigate={setActiveScreen}
        onWorkspaceChange={setActiveWorkspaceId}
        onOpenSearch={() => {
          setPaletteScope("all");
          setPaletteOpen(true);
        }}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onToggleTheme={() => setTheme((current) => current === "dark" ? "light" : "dark")}
        notifications={notifications}
        notificationCounts={notificationCounts}
        workspaceTimezone={workspaceTimezone}
        onOpenNotificationCenter={(selectedId) => {
          if (selectedId) setSelectedNotificationId(selectedId);
          setActiveScreen("notifications");
        }}
        onOpenNotification={handleOpenNotificationItem}
        onMarkNotificationRead={(notif, isRead) => {
          void handleMarkNotificationRead(notif, isRead);
        }}
        onMarkAllNotificationsRead={() => {
          void handleMarkAllNotificationsRead();
        }}
        onCancelScheduledNotification={(notif) => {
          void handleCancelNotification(notif);
        }}
        onRefreshNotifications={refreshNotifications}
      />

      <PageWorkspaceContext.Provider value={activeWorkspace?.name ?? null}>
      <main className="main-canvas">
        {error && <p className="error banner-error" role="alert">{error}</p>}
        {operationError && <p className="error banner-error" role="alert">{operationError}</p>}
        {certificateBlocked && (
          <div className="banner-warning" role="alert">
            <span>{t(($) => $.settings.certificates.banner)}</span>
            <span className="banner-actions">
              <button
                type="button"
                className="sx-btn is-sm"
                onClick={() => {
                  setCertificateBlocked(false);
                  setSettingsTab((current) => ({ tab: "certificates", request: current.request + 1 }));
                  setActiveScreen("settings");
                }}
              >
                {t(($) => $.settings.certificates.review)}
              </button>
              <button
                type="button"
                className="sx-btn is-sm is-ghost"
                onClick={() => setCertificateBlocked(false)}
              >
                {t(($) => $.settings.certificates.dismiss)}
              </button>
            </span>
          </div>
        )}
        <Suspense fallback={null}>

        {isBootstrapping ? null : !activeWorkspace && activeScreen !== "workspaces" ? (
          <WorkspaceOnboarding
            theme={theme}
            workspaceName={workspaceName}
            timezone={timezone}
            workspaceColor={workspaceColor}
            seedingSample={seedingSample}
            onThemeChange={setTheme}
            onNameChange={setWorkspaceName}
            onTimezoneChange={setTimezone}
            onColorChange={setWorkspaceColor}
            onCreate={handleCreateWorkspace}
            onSeedSample={handleSeedSampleWorkspace}
          />
        ) : (
          <>
            {activeScreen === "today" && (
              <TodayView
                workspaceId={activeWorkspace!.id}
                workspaceName={activeWorkspace!.name}
                workspaceTimezone={workspaceTimezone}
                selectedDateKey={selectedDateKey}
                todayKey={todayKey}
                onSelectDateKey={setSelectedDateKey}
                tasks={tasks}
                taskTemplates={taskTemplates}
                checklistTemplates={checklistTemplates}
                people={people}
                teams={teams}
                myTeamId={myTeamId}
                observations={observations}
                evidence={evidence}
                jiraLinks={taskJiraLinks}
                jiraConnections={jiraConnections}
                calendarEvents={calendarEvents}
                calendarConnections={calendarConnections}
                taskLabels={taskLabels}
                followUpStats={followUpStats}
                onNavigate={setActiveScreen}
                onOpenPerson={(personId) => openProfile(personId, "today")}
                onPrepareOneOnOne={startOneOnOne}
                onRefreshCalendars={refreshCalendars}
                onCalendarEventUpdated={(updated) =>
                  setCalendarEvents((curr) =>
                    curr.map((item) => (item.id === updated.id ? updated : item)),
                  )
                }
                onOpenTaskById={(taskId) => {
                  setSelectedTaskId(taskId);
                  setSelectedTaskTab("overview");
                }}
                onRequestCreateTask={() => setIsCreateTaskModalOpen(true)}
                onOpenMeetingNotes={openMeetingNotes}
                onTaskCreated={(created) => {
                  setTasks((curr) => [...curr, created.task]);
                  setTaskTemplates((curr) =>
                    curr.some((t) => t.id === created.template.id)
                      ? curr
                      : [...curr, created.template].sort((a, b) => a.name.localeCompare(b.name)),
                  );
                }}
                onInspectTask={handleInspectTask}
                onSetExecutionStatus={handleTaskStatus}
                onApproveVerification={handleVerifyTask}
                onPostpone={handlePostponeTask}
                onReorderTasks={handleReorderTasks}
                onTaskUpdated={(updated) => {
                  setTasks((curr) => curr.map((t) => (t.id === updated.id ? updated : t)));
                  if (activeWorkspaceId) void listTasks(activeWorkspaceId).then(setTasks);
                }}
                onEvidenceCreated={(ev) => setEvidence((curr) => [ev, ...curr])}
                onSyncLinkedJiraTasks={handleSyncLinkedJiraTasks}
                isSyncingLinkedJira={isSyncingLinkedJira}
              />
            )}

            {activeScreen === "schedule" && (
              <ScheduleView
                workspaceId={activeWorkspace!.id}
                workspaceName={activeWorkspace!.name}
                workspaceTimezone={workspaceTimezone}
                workspaceColor={activeWorkspace?.color}
                todayKey={todayKey}
                selectedDateKey={selectedDateKey}
                initialCalendarEventId={notificationCalendarEventId}
                calendarEventOpenRequest={notificationCalendarOpenRequest}
                tasks={tasks}
                templates={taskTemplates}
                jiraLinks={taskJiraLinks}
                calendarConnections={calendarConnections}
                calendarEvents={calendarEvents}
                onSelectDateInToday={(dateKey) => {
                  setSelectedDateKey(dateKey);
                  setActiveScreen("today");
                }}
                onSelectTask={(task) => handleInspectTask(task, "overview")}
                onOpenTaskById={(taskId) => {
                  setSelectedTaskId(taskId);
                  setSelectedTaskTab("overview");
                }}
                onOpenCalendarSettings={() => setActiveScreen("calendars")}
                onOpenMeetingNotes={openMeetingNotes}
                onRefreshCalendars={refreshCalendars}
                onCalendarEventUpdated={(updated) =>
                  setCalendarEvents((curr) =>
                    curr.map((item) => (item.id === updated.id ? updated : item)),
                  )
                }
                onTaskCreated={(created) => {
                  setTasks((curr) => [...curr, created.task]);
                  setTaskTemplates((curr) =>
                    curr.some((t) => t.id === created.template.id)
                      ? curr
                      : [...curr, created.template].sort((a, b) => a.name.localeCompare(b.name)),
                  );
                }}
                onSyncLinkedJiraTasks={handleSyncLinkedJiraTasks}
                isSyncingLinkedJira={isSyncingLinkedJira}
              />
            )}

            {activeScreen === "followups" && activeWorkspace && (
              <FollowUpsView
                key={activeWorkspace.id}
                workspaceId={activeWorkspace.id}
                workspaceName={activeWorkspace.name}
                workspaceTimezone={workspaceTimezone}
                people={people}
                teams={teams}
                tasks={tasks}
                taskTemplates={taskTemplates}
                isTaskOpen={selectedTaskId !== null}
                onSelectTask={(taskId) => {
                  setSelectedTaskId(taskId);
                  setSelectedTaskTab("overview");
                }}
                onStatsChange={handleFollowUpStats}
                onWorkspaceTasksChanged={() => {
                  if (shownWorkspaceId.current === activeWorkspace.id) {
                    void loadWorkspaceData(activeWorkspace.id);
                  }
                }}
              />
            )}

            {activeScreen === "reviews" && activeWorkspace && (
              <TaskReviewView
                key={activeWorkspace.id}
                workspaceId={activeWorkspace.id}
                workspaceName={activeWorkspace.name}
                workspaceTimezone={workspaceTimezone}
                todayKey={todayKey}
                tasks={tasks}
                templates={taskTemplates}
                people={people}
                teams={teams}
                taskLabels={taskLabels}
                jiraLinks={taskJiraLinks}
                reviews={reviews}
                onReviewsChanged={refreshReviews}
                drafts={reviewDrafts}
                onDraftsChange={setReviewDrafts}
                onInspectTask={(taskId) => {
                  setSelectedTaskId(taskId);
                  setSelectedTaskTab("quality");
                }}
                onTaskUpdated={(updated) => {
                  setTasks((curr) => curr.map((t) => (t.id === updated.id ? updated : t)));
                  void listTasks(activeWorkspace.id).then((next) => {
                    if (shownWorkspaceId.current === activeWorkspace.id) setTasks(next);
                  });
                }}
              />
            )}

            {activeScreen === "inbox" && activeWorkspace && (
              <MailView
                workspaceId={activeWorkspace.id}
                workspaceName={activeWorkspace.name}
                workspaceTimezone={workspaceTimezone}
                onOpenCalendarSettings={() => setActiveScreen("calendars")}
              />
            )}

            {activeScreen === "history" && (
              <ArchiveView
                workspaceName={activeWorkspace!.name}
                workspaceTimezone={workspaceTimezone}
                todayKey={todayKey}
                tasks={tasks}
                taskTemplates={taskTemplates}
                people={people}
                teams={teams}
                observations={observations}
                evidence={evidence}
                jiraLinks={taskJiraLinks}
                taskLabels={taskLabels}
                onInspectTask={handleInspectTask}
                onSetExecutionStatus={handleTaskStatus}
                onApproveVerification={handleVerifyTask}
                onPostpone={handlePostponeTask}
                onEvidenceCreated={(ev) => setEvidence((curr) => [ev, ...curr])}
                onTaskUpdated={(updated) => {
                  setTasks((curr) => curr.map((t) => (t.id === updated.id ? updated : t)));
                  if (activeWorkspaceId) void listTasks(activeWorkspaceId).then(setTasks);
                }}
              />
            )}

            {activeScreen === "team" && (
              <TeamImpactView
                workspaceId={activeWorkspace!.id}
                myTeamId={myTeamId}
                teams={teams}
                people={people}
                onTeamCreated={(team) =>
                  setTeams((curr) => [...curr, team].sort((a, b) => a.name.localeCompare(b.name)))
                }
                onTeamUpdated={(team) =>
                  setTeams((curr) => curr.map((t) => (t.id === team.id ? team : t)))
                }
                onTeamDeleted={(id) => setTeams((curr) => curr.filter((t) => t.id !== id))}
                onPersonCreated={(person) =>
                  setPeople((curr) =>
                    [...curr, person].sort((a, b) => getPersonDisplayName(a).localeCompare(getPersonDisplayName(b))),
                  )
                }
                onPersonUpdated={(person) =>
                  setPeople((curr) => curr.map((p) => (p.id === person.id ? person : p)))
                }
                onPersonDeleted={(id) => setPeople((curr) => curr.filter((p) => p.id !== id))}
                onOpenProfile={(personId) => openProfile(personId, "team")}
              />
            )}

            {activeScreen === "person" && activeWorkspace && profile && people.some((p) => p.id === profile.personId) && (
              <PersonProfileView
                key={profile.personId}
                workspaceId={activeWorkspace.id}
                timezone={workspaceTimezone}
                person={people.find((p) => p.id === profile.personId)!}
                teams={teams}
                onBack={() => setActiveScreen(profile.returnTo)}
                onOpenTask={(taskId) => {
                  setSelectedTaskId(taskId);
                  setSelectedTaskTab("overview");
                }}
                onStartOneOnOne={startOneOnOne}
                onOpenMeetingNote={(noteId) => {
                  setMeetingsRequest({ kind: "note", noteId });
                  setActiveScreen("meetings");
                }}
              />
            )}

            {(activeScreen === "analytics" || activeScreen === "reports") && (
              <AnalyticsReportsView
                mode={activeScreen}
                myTeamId={myTeamId}
                workspaceId={activeWorkspace!.id}
                workspaceTimezone={workspaceTimezone}
                kpiDefinitions={kpiDefinitions}
                kpiSnapshots={kpiSnapshots}
                reports={reports}
                tasks={tasks}
                taskTemplates={taskTemplates}
                people={people}
                teams={teams}
                todayKey={todayKey}
                onKpiCreated={(def) =>
                  setKpiDefinitions((curr) =>
                    [...curr, def].sort((a, b) => a.name.localeCompare(b.name)),
                  )
                }
                onKpiSnapshotCreated={(snap) => setKpiSnapshots((curr) => [snap, ...curr])}
                onReportCreated={(rep) => setReports((curr) => [rep, ...curr])}
                onSetExecutionStatus={handleTaskStatus}
                onPostpone={handlePostponeTask}
                onInspectTask={(task) => handleInspectTask(task, "overview")}
              />
            )}

            {activeScreen === "integrations" && (
              <IntegrationsView
                workspaceId={activeWorkspace!.id}
                workspaceName={activeWorkspace!.name}
                workspaceTimezone={workspaceTimezone}
                connections={jiraConnections}
                people={people}
                teams={teams}
                importedIssues={jiraIssues}
                tasks={tasks}
                templates={taskTemplates}
                taskJiraLinks={taskJiraLinks}
                taskLabels={taskLabels}
                onPersonCreated={(p) => {
                  setPeople((curr) =>
                    [...curr, p].sort((a, b) => getPersonDisplayName(a).localeCompare(getPersonDisplayName(b))),
                  );
                }}
                onConnectionCreated={(c) => {
                  setJiraConnections((curr) =>
                    [...curr, c].sort((a, b) => a.name.localeCompare(b.name)),
                  );
                  void listWorkspaces().then(setWorkspaces);
                }}
                onConnectionDeleted={(id) => {
                  setJiraConnections((curr) => curr.filter((c) => c.id !== id));
                  setJiraIssues((curr) => curr.filter((issue) => issue.connectionId !== id));
                  if (activeWorkspaceId) {
                    void listWorkspaceTaskJiraLinks(activeWorkspaceId)
                      .then(setTaskJiraLinks)
                      .catch(() => {
                        setTaskJiraLinks((curr) =>
                          curr.filter((link) => {
                            const issue = jiraIssues.find((i) => i.id === link.jiraIssueId);
                            return !issue || issue.connectionId !== id;
                          }),
                        );
                      });
                  }
                  void listWorkspaces().then(setWorkspaces);
                }}
                onConnectionUpdated={(c) => {
                  setJiraConnections((curr) =>
                    curr.map((item) => (item.id === c.id ? c : item)),
                  );
                  void listWorkspaces().then(setWorkspaces);
                }}
                onIssuesChanged={setJiraIssues}
                onTasksChanged={setTasks}
                onTaskJiraLinksChanged={setTaskJiraLinks}
                onTaskJiraLinkCreated={(link) => {
                  setTaskJiraLinks((curr) => {
                    if (curr.some((l) => l.id === link.id)) return curr;
                    return [link, ...curr];
                  });
                  if (activeWorkspaceId) {
                    void listWorkspaceTaskJiraLinks(activeWorkspaceId).then(setTaskJiraLinks);
                    void listTasks(activeWorkspaceId).then(setTasks);
                    void listJiraIssues(activeWorkspaceId).then(setJiraIssues);
                  }
                }}
                onTaskJiraLinkDeleted={(linkId) => {
                  setTaskJiraLinks((curr) => curr.filter((l) => l.id !== linkId));
                  if (activeWorkspaceId) {
                    void listWorkspaceTaskJiraLinks(activeWorkspaceId).then(setTaskJiraLinks);
                    void listTasks(activeWorkspaceId).then(setTasks);
                    void listJiraIssues(activeWorkspaceId).then(setJiraIssues);
                  }
                }}
                onCreateTaskFromIssue={handleCreateTaskFromJira}
              />
            )}

            {activeScreen === "workspaces" && (
              <WorkspaceManagementView
                workspaces={workspaces}
                activeWorkspaceId={activeWorkspaceId}
                defaultTimezone={timezone}
                onSelectWorkspace={(workspaceId) => setActiveWorkspaceId(workspaceId)}
                onWorkspaceCreated={(ws) => {
                  setWorkspaces((curr) =>
                    [...curr, ws].sort((a, b) => a.name.localeCompare(b.name)),
                  );
                  setActiveWorkspaceId(ws.id);
                }}
                onWorkspaceUpdated={(ws) =>
                  setWorkspaces((curr) =>
                    curr
                      .map((workspace) => (workspace.id === ws.id ? ws : workspace))
                      .sort((a, b) => a.name.localeCompare(b.name)),
                  )
                }
                onWorkspaceDeleted={(id) => {
                  setWorkspaces((curr) => {
                    const next = curr.filter((workspace) => workspace.id !== id);
                    setActiveWorkspaceId((current) =>
                      current === id ? (next[0]?.id ?? null) : current,
                    );
                    return next;
                  });
                }}
              />
            )}

            {activeScreen === "calendars" && (
              <CalendarConnectionsView
                activeWorkspace={activeWorkspace}
                calendarConnections={calendarConnections}
                calendarEvents={calendarEvents}
                onCalendarsChanged={refreshCalendars}
              />
            )}

            {activeScreen === "sync" && <SyncView />}

            {activeScreen === "notifications" && activeWorkspace && (
              <NotificationsView
                workspaceId={activeWorkspace.id}
                workspaceTimezone={workspaceTimezone}
                notifications={notifications}
                counts={notificationCounts}
                preferences={notificationPreferences}
                platformStatus={notificationPlatformStatus}
                selectedNotificationId={selectedNotificationId}
                onSelectNotificationId={setSelectedNotificationId}
                onMarkRead={handleMarkNotificationRead}
                onMarkAllRead={handleMarkAllNotificationsRead}
                onCancelNotification={handleCancelNotification}
                onCancelAllScheduled={handleCancelAllScheduled}
                onRescheduleNotification={handleRescheduleNotification}
                onDeleteNotification={handleDeleteNotification}
                onClearHistory={handleClearNotificationHistory}
                onCreateCustomNotification={handleCreateCustomNotification}
                onReconcileCalendar={handleReconcileCalendarNotifications}
                onUpdatePreference={handleUpdateNotificationPreference}
                onRequestPermission={handleRequestNotificationPermission}
                onOpenChannelSettings={handleOpenChannelSettings}
                onOpenTaskId={(taskId) => {
                  setSelectedTaskId(taskId);
                  setSelectedTaskTab("overview");
                }}
                onOpenSchedule={() => setActiveScreen("schedule")}
                onHandleDeletedJiraTaskStatus={reporting(setOperationError, async (notification, taskId, status) => {
                  const updated = await setTaskExecutionStatus(activeWorkspace.id, taskId, status);
                  setTasks((curr) => curr.map((item) => (item.id === updated.id ? updated : item)));
                  void listTasks(activeWorkspace.id).then(setTasks);
                  if (!notification.isRead) {
                    await handleMarkNotificationRead(notification, true);
                  }
                })}
                onUnlinkDeletedJiraIssue={reporting(setOperationError, async (notification, linkId) => {
                  await deleteTaskJiraLink(activeWorkspace.id, linkId);
                  setTaskJiraLinks((curr) => curr.filter((l) => l.id !== linkId));
                  if (!notification.isRead) {
                    await handleMarkNotificationRead(notification, true);
                  }
                })}
              />
            )}

            {activeScreen === "settings" && (
              <SettingsView
                key={settingsTab.request}
                initialTab={settingsTab.tab}
                activeWorkspace={activeWorkspace}
                teams={teams}
                myTeamId={myTeamId}
                onMyTeamChanged={(teamId) => activeWorkspace && setMyTeam(activeWorkspace.id, teamId)}
                workspaceTimezone={workspaceTimezone}
                migrationStatus={migrationStatus}
                backups={backups}
                theme={theme}
                onThemeChange={setTheme}
                onOpenNotifications={() => setActiveScreen("notifications")}
                onBackupCreated={(b) => setBackups((curr) => [b, ...curr])}
                onDatabaseRestored={async () => {
                  await loadGlobalMeta();
                  if (activeWorkspaceId) {
                    await loadWorkspaceData(activeWorkspaceId);
                  }
                }}
              />
            )}
            {activeScreen === "documents" && activeWorkspace && (
              <DocumentsView
                key={activeWorkspace.id}
                workspaceId={activeWorkspace.id}
                workspaceName={activeWorkspace.name}
                workspaceTimezone={workspaceTimezone}
                openDocumentId={pendingDocumentId}
                onOpenDocumentHandled={clearPendingDocument}
                openFolderId={pendingFolderId}
                onOpenFolderHandled={clearPendingFolder}
                openSettings={pendingDocumentSettings}
                onOpenSettingsHandled={clearPendingDocumentSettings}
                onOpenAiSettings={openAiSettings}
                onOpenTarget={openLinkedRecord}
              />
            )}
            {activeScreen === "meetings" && activeWorkspace && (
              <MeetingsView
                workspace={activeWorkspace}
                timezone={workspaceTimezone}
                people={people}
                teams={teams}
                myTeamId={myTeamId}
                calendarEvents={calendarEvents}
                taskNames={taskNames}
                tasks={tasks}
                request={meetingsRequest}
                onRequestHandled={clearMeetingsRequest}
                onOpenProfile={(personId) => openProfile(personId, "meetings")}
                onOpenAiSettings={openAiSettings}
                onOpenCompetencySettings={openCompetencySettings}
                onInspectTask={(taskId) => {
                  setSelectedTaskId(taskId);
                  setSelectedTaskTab("overview");
                }}
                onTaskCreated={() => void loadWorkspaceData(activeWorkspace.id)}
              />
            )}
            {activeScreen === "templates" && activeWorkspace && (
              <TemplatesView
                workspace={activeWorkspace}
                timezone={workspaceTimezone}
                people={people}
                teams={teams}
                taskTemplates={taskTemplates}
                checklistTemplates={checklistTemplates}
                onChanged={() => loadWorkspaceData(activeWorkspace.id)}
              />
            )}
            {activeScreen === "labels" && activeWorkspace && (
              <TaskLabelsView workspace={activeWorkspace} labels={taskLabels} tasks={tasks} templates={taskTemplates} onLabelsChanged={setTaskLabels} onTasksChanged={setTasks} />
            )}
          </>
        )}
        </Suspense>
      </main>
      </PageWorkspaceContext.Provider>

      {activeWorkspace && (
        <TaskDetailDrawer
          workspaceId={activeWorkspace.id}
          workspaceTimezone={workspaceTimezone}
          task={selectedTask}
          initialTab={selectedTaskTab}
          templates={taskTemplates}
          people={people}
          teams={teams}
          observations={observations}
          evidence={evidence}
          jiraIssues={jiraIssues}
          jiraConnections={jiraConnections}
          taskLabels={taskLabels}
          onClose={() => {
            setSelectedTaskId(null);
            // The drawer keeps its own list of reviews and can change it.
            refreshReviews();
          }}
          onTaskUpdated={(updated) => {
            setTasks((curr) => {
              const exists = curr.some((t) => t.id === updated.id);
              return exists ? curr.map((t) => (t.id === updated.id ? updated : t)) : [...curr, updated];
            });
            setExtraSelectedTask((curr) => (curr?.id === updated.id ? updated : curr));
          }}
          onTemplateUpdated={(tpl) =>
            setTaskTemplates((curr) => curr.map((t) => (t.id === tpl.id ? tpl : t)))
          }
          onTaskDeleted={(deletedId) => {
            setTasks((curr) => curr.filter((t) => t.id !== deletedId));
            setSelectedTaskId(null);
            setExtraSelectedTask(null);
          }}
          onObservationCreated={(obs) => setObservations((curr) => [obs, ...curr])}
          onEvidenceCreated={(ev) => setEvidence((curr) => [ev, ...curr])}
          onJiraLinkCreated={(link) => {
            setTaskJiraLinks((curr) => [link, ...curr]);
          }}
          onJiraLinkDeleted={(linkId) => {
            setTaskJiraLinks((curr) => curr.filter((l) => l.id !== linkId));
          }}
          onJiraIssueCreated={(result) => {
            setTaskJiraLinks((curr) => [result.link, ...curr]);
            setJiraIssues((curr) => [
              result.issue,
              ...curr.filter((i) => i.id !== result.issue.id),
            ]);
          }}
          onSyncLinkedJiraTasks={handleSyncLinkedJiraTasks}
          isSyncingLinkedJira={isSyncingLinkedJira}
        />
      )}

      {activeWorkspace && isCreateTaskModalOpen && (
        <CreateTaskModal
          workspaceId={activeWorkspace.id}
          workspaceName={activeWorkspace.name}
          workspaceTimezone={workspaceTimezone}
          people={people}
          teams={teams}
          myTeamId={myTeamId}
          taskTemplates={taskTemplates}
          checklistTemplates={checklistTemplates}
          taskLabels={taskLabels}
          defaultDateKey={todayKey}
          initialJiraIssue={createTaskInitialJiraIssue}
          onTaskJiraLinkCreated={(link) => {
            setTaskJiraLinks((curr) => {
              if (curr.some((l) => l.id === link.id)) return curr;
              return [link, ...curr];
            });
            if (activeWorkspaceId) {
              void listWorkspaceTaskJiraLinks(activeWorkspaceId).then(setTaskJiraLinks);
              void listTasks(activeWorkspaceId).then(setTasks);
              void listJiraIssues(activeWorkspaceId).then(setJiraIssues);
            }
          }}
          onClose={() => {
            setIsCreateTaskModalOpen(false);
            setCreateTaskInitialJiraIssue(null);
          }}
          onTaskCreated={(created) => {
            setTasks((curr) => [created.task, ...curr]);
            setTaskTemplates((curr) =>
              curr.some((t) => t.id === created.template.id)
                ? curr
                : [...curr, created.template].sort((a, b) => a.name.localeCompare(b.name)),
            );
            if (activeWorkspaceId) {
              void listWorkspaceTaskJiraLinks(activeWorkspaceId).then(setTaskJiraLinks);
              void listTasks(activeWorkspaceId).then(setTasks);
              void listJiraIssues(activeWorkspaceId).then(setJiraIssues);
            }
            setIsCreateTaskModalOpen(false);
            setCreateTaskInitialJiraIssue(null);
          }}
        />
      )}

      {activeWorkspace && (
        <SearchPalette
          open={paletteOpen}
          scope={paletteScope}
          onScopeChange={setPaletteScope}
          workspaceId={activeWorkspace.id}
          workspaceTimezone={workspaceTimezone}
          query={searchQuery}
          onQueryChange={setSearchQuery}
          results={searchResults}
          tasks={tasks}
          taskTitles={taskTitles}
          taskJiraLinks={taskJiraLinks}
          jiraConnections={jiraConnections}
          jiraIssues={jiraIssues}
          onClose={() => setPaletteOpen(false)}
          onOpenTask={(taskId) => {
            setPaletteOpen(false);
            setSelectedTaskId(taskId);
            setSelectedTaskTab("overview");
          }}
          onSelectResult={handleSelectSearchResult}
          onCreateTaskFromJira={handleCreateTaskFromJira}
          onNavigate={(screen) => {
            setActiveScreen(screen);
            setMoreMenuOpen(false);
          }}
          onOpenIntegrations={() => {
            setPaletteOpen(false);
            setActiveScreen("integrations");
          }}
          onOpenDocument={documentNavigation.openDocument}
        />
      )}

      {showDocumentsOverlay && activeWorkspace && (
        <Suspense fallback={null}>
          <DocumentsOverlay
            key={activeWorkspace.id}
            workspaceId={activeWorkspace.id}
            workspaceName={activeWorkspace.name}
            workspaceTimezone={workspaceTimezone}
            openDocumentId={pendingDocumentId}
            onOpenDocumentHandled={clearPendingDocument}
            openFolderId={pendingFolderId}
            onOpenFolderHandled={clearPendingFolder}
            openSettings={pendingDocumentSettings}
            onOpenSettingsHandled={clearPendingDocumentSettings}
            onOpenAiSettings={() => {
              setDocumentsOverlay(false);
              openAiSettings();
            }}
            onOpenTarget={openLinkedRecord}
            onClose={() => setDocumentsOverlay(false)}
          />
        </Suspense>
      )}

      <FloatingRecorder covered={showDocumentsOverlay || selectedTaskId !== null} onOpen={openRecording} />

      {shortcutsOpen && <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />}
      </DocumentNavigationContext.Provider>
    </div>
    </TaskSignalsProvider>
  );
}
