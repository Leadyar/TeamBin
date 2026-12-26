import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  getTaskAssigneeIds,
  type ChecklistTemplate,
  type Evidence,
  type ImportanceLevel,
  type Observation,
  type Person,
  type QuickCreatedTask,
  type TaskInstance,
  type TaskLabel,
  type TaskTemplate,
  type Team,
} from "../../lib/tauri";
import { type CalendarConnection, type CalendarEvent } from "../../lib/tauri/calendars";
import { type JiraConnection, type TaskJiraLink } from "../../lib/tauri/jira";
import { formatDayHeading, formatTodayHeaderDate } from "../../lib/format";
import { analyzeTaskDeadline, isUrgentDeadline } from "../../lib/deadline";
import { compareTasksByPriority, mergeReorderedSubset } from "../../lib/taskOrder";
import { countTaskBoardFilters, isTaskInBoardFilter, type TaskBoardFilter } from "../../lib/taskBoard";
import { groupTasksByStatusAndLabel, type TaskGroupItem } from "../../lib/taskGrouping";
import { usePointerListReorder } from "../../lib/usePointerListReorder";
import {
  calculateTasksSyncProgress,
  formatTasksAutoSyncTooltip,
  getLastTasksSyncTime,
  getTasksAutoSyncMinutes,
  getTasksAutoSyncPausedError,
  setLastTasksSyncTime,
  TASKS_AUTO_SYNC_EVENT,
  TASKS_AUTO_SYNC_PAUSED_EVENT,
  TASKS_SYNCED_EVENT,
} from "../../lib/taskSync";
import {
  getWorkingHoursConfig,
  isWithinWorkingHours,
  WORKING_HOURS_CHANGED_EVENT,
  type WorkingHoursConfig,
} from "../../lib/workingHours";
import { importanceRank } from "../shared/Badges";
import { GripVerticalIcon } from "../shared/Icons";
import { CreateTaskModal } from "../tasks/CreateTaskModal";
import { TodayMeetingsTimeline } from "./TodayMeetingsTimeline";
import { TodayLeadBrief } from "./TodayLeadBrief";
import { TodaySyncPill } from "./TodaySyncPill";
import type { FollowUpStats } from "../../lib/followups";
import type { ScreenId } from "../shared";
import { useCalendarSync } from "./useCalendarSync";
import { CalendarEventDrawer } from "../calendar/CalendarEventDrawer";
import { intlLocale, useI18n } from "../../lib/i18n";
import { TodayFilterDrawer } from "./TodayFilterDrawer";
import { TodayBoardActions } from "./TodayBoardActions";
import { TodayStageRail, type StageOption } from "./TodayStageRail";
import { TodayAttentionBar } from "./TodayAttentionBar";
import { TodayTaskList } from "./TodayTaskList";

type TodayViewProps = {
  workspaceId: string;
  workspaceName: string;
  workspaceTimezone: string;
  selectedDateKey?: string;
  todayKey: string;
  onSelectDateKey?: (dateKey: string) => void;
  tasks: TaskInstance[];
  taskTemplates: TaskTemplate[];
  checklistTemplates: ChecklistTemplate[];
  people: Person[];
  teams?: Team[];
  myTeamId?: string | null;
  observations: Observation[];
  evidence: Evidence[];
  jiraLinks?: TaskJiraLink[];
  jiraConnections?: JiraConnection[];
  calendarEvents?: CalendarEvent[];
  calendarConnections?: CalendarConnection[];
  taskLabels?: TaskLabel[];
  /** Follow-up counts from the app shell, for the lead brief; null until loaded. */
  followUpStats?: FollowUpStats | null;
  onNavigate?: (screen: ScreenId) => void;
  onOpenPerson?: (personId: string) => void;
  onCalendarEventUpdated?: (event: CalendarEvent) => void;
  onRefreshCalendars?: () => Promise<void>;
  onOpenTaskById?: (taskId: string) => void;
  onRequestCreateTask?: () => void;
  onTaskCreated: (created: QuickCreatedTask) => void;
  onInspectTask: (task: TaskInstance, tab?: "overview" | "quality" | "evidence" | "history") => void;
  onSetExecutionStatus: (
    task: TaskInstance,
    status: TaskInstance["executionStatus"],
    completedAt?: string | null,
  ) => Promise<void>;
  onApproveVerification: (task: TaskInstance) => Promise<void>;
  onPostpone: (task: TaskInstance, newDueAtIso: string, reason: string) => Promise<void>;
  onReorderTasks: (taskIds: string[], dueAtIso?: string | null) => Promise<void>;
  onTaskUpdated?: (updated: TaskInstance) => void;
  onEvidenceCreated?: (item: Evidence) => void;
  onSyncLinkedJiraTasks?: () => Promise<void>;
  isSyncingLinkedJira?: boolean;
};

export function TodayView({
  workspaceId,
  workspaceName,
  workspaceTimezone,
  todayKey,
  tasks,
  taskTemplates,
  checklistTemplates,
  people,
  teams = [],
  myTeamId,
  observations,
  evidence,
  jiraLinks = [],
  jiraConnections = [],
  calendarEvents = [],
  calendarConnections = [],
  taskLabels = [],
  followUpStats = null,
  onNavigate,
  onOpenPerson,
  onCalendarEventUpdated,
  onRefreshCalendars,
  onOpenTaskById,
  onRequestCreateTask,
  onTaskCreated,
  onInspectTask,
  onSetExecutionStatus,
  onApproveVerification,
  onPostpone,
  onReorderTasks,
  onTaskUpdated,
  onEvidenceCreated,
  onSyncLinkedJiraTasks,
  isSyncingLinkedJira = false,
}: TodayViewProps) {
  const { locale, dir, calendarSystem, t } = useI18n();
  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );

  const [activeStage, setActiveStage] = useState<TaskBoardFilter>(() => {
    try {
      const saved = localStorage.getItem("teambin.todayActiveStage");
      if (
        saved === "open" ||
        saved === "in_progress" ||
        saved === "ready_for_deploy" ||
        saved === "done" ||
        saved === "all"
      ) {
        return saved as TaskBoardFilter;
      }
    } catch {
      // ignore
    }
    return "open";
  });
  const [selectedPersonIds, setSelectedPersonIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem("teambin.todaySelectedPersonIds");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });
  const [minImportance, setMinImportance] = useState<ImportanceLevel>(() => {
    try {
      const saved = localStorage.getItem("teambin.todayMinImportance");
      if (saved === "low" || saved === "medium" || saved === "high" || saved === "urgent") {
        return saved as ImportanceLevel;
      }
    } catch {
      // ignore
    }
    return "low";
  });
  const [onlyDeadlines, setOnlyDeadlines] = useState<boolean>(() => {
    try {
      return localStorage.getItem("teambin.todayOnlyDeadlines") === "true";
    } catch {
      return false;
    }
  });
  const [filtersOpen, setFiltersOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem("teambin.todayFiltersOpen") === "true";
    } catch {
      return false;
    }
  });
  const [internalCreateOpen, setInternalCreateOpen] = useState(false);
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem("teambin.todayActiveStage", activeStage);
    } catch {
      // ignore
    }
  }, [activeStage]);

  useEffect(() => {
    try {
      localStorage.setItem("teambin.todaySelectedPersonIds", JSON.stringify(selectedPersonIds));
    } catch {
      // ignore
    }
  }, [selectedPersonIds]);

  useEffect(() => {
    try {
      localStorage.setItem("teambin.todayMinImportance", minImportance);
    } catch {
      // ignore
    }
  }, [minImportance]);

  useEffect(() => {
    try {
      localStorage.setItem("teambin.todayOnlyDeadlines", String(onlyDeadlines));
    } catch {
      // ignore
    }
  }, [onlyDeadlines]);

  useEffect(() => {
    try {
      localStorage.setItem("teambin.todayFiltersOpen", String(filtersOpen));
    } catch {
      // ignore
    }
  }, [filtersOpen]);

  // Tasks Auto-sync State & Countdown (matching Calendar Auto-sync)
  const [tasksAutoSyncMinutes, setTasksAutoSyncMinutesState] = useState<number>(() =>
    getTasksAutoSyncMinutes(),
  );
  const [lastTasksSyncMs, setLastTasksSyncMs] = useState<number | null>(() =>
    getLastTasksSyncTime(),
  );
  const [workingHoursConfig, setWorkingHoursConfigState] = useState<WorkingHoursConfig>(() =>
    getWorkingHoursConfig(),
  );
  const [now, setNow] = useState(() => new Date());
  const lastAutoTriggerAtRef = useRef<number>(0);
  // Set when a Jira sync failed (e.g. Forbidden); auto-sync stays frozen until a manual sync succeeds.
  const [tasksAutoSyncPausedError, setTasksAutoSyncPausedErrorState] = useState<string | null>(() =>
    getTasksAutoSyncPausedError(),
  );

  // 1-second live clock for countdown and progress calculation
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Listen to interval changes and task sync events
  useEffect(() => {
    const onIntervalChanged = (e: Event) => {
      const ce = e as CustomEvent<number>;
      if (typeof ce.detail === "number") {
        setTasksAutoSyncMinutesState(ce.detail);
      }
    };
    const onTasksSynced = (e: Event) => {
      const ce = e as CustomEvent<number>;
      if (typeof ce.detail === "number") {
        setLastTasksSyncMs(ce.detail);
      }
    };
    const onWorkingHoursChanged = (e: Event) => {
      const ce = e as CustomEvent<WorkingHoursConfig>;
      if (ce.detail) {
        setWorkingHoursConfigState(ce.detail);
      }
    };
    const onPausedChanged = (e: Event) => {
      const ce = e as CustomEvent<string | null>;
      setTasksAutoSyncPausedErrorState(typeof ce.detail === "string" ? ce.detail : null);
    };
    window.addEventListener(TASKS_AUTO_SYNC_PAUSED_EVENT, onPausedChanged);
    window.addEventListener(TASKS_AUTO_SYNC_EVENT, onIntervalChanged);
    window.addEventListener(TASKS_SYNCED_EVENT, onTasksSynced);
    window.addEventListener(WORKING_HOURS_CHANGED_EVENT, onWorkingHoursChanged);
    return () => {
      window.removeEventListener(TASKS_AUTO_SYNC_PAUSED_EVENT, onPausedChanged);
      window.removeEventListener(TASKS_AUTO_SYNC_EVENT, onIntervalChanged);
      window.removeEventListener(TASKS_SYNCED_EVENT, onTasksSynced);
      window.removeEventListener(WORKING_HOURS_CHANGED_EVENT, onWorkingHoursChanged);
    };
  }, []);

  const hasActiveCalendarConnections = useMemo(
    () => calendarConnections.some((c) => c.isActive === 1),
    [calendarConnections],
  );

  const calendarSync = useCalendarSync({
    workspaceId,
    connections: calendarConnections.filter((c) => c.isActive === 1),
    workspaceTimezone,
    onRefreshCalendars,
  });

  const hasJiraLinkedWork = useMemo(
    () => jiraLinks.length > 0 || (jiraConnections && jiraConnections.length > 0),
    [jiraLinks.length, jiraConnections],
  );

  const syncProgress = useMemo(
    () => calculateTasksSyncProgress(lastTasksSyncMs, tasksAutoSyncMinutes, now.getTime()),
    [lastTasksSyncMs, tasksAutoSyncMinutes, now],
  );

  const isWithinWorkSchedule = useMemo(
    () => isWithinWorkingHours(now, workspaceTimezone, workingHoursConfig),
    [now, workspaceTimezone, workingHoursConfig],
  );

  const tasksAutoSyncProgressTooltip = useMemo(() => {
    if (tasksAutoSyncPausedError && !isSyncingLinkedJira) {
      return t(($) => $.integrations.tasksAutoSyncPausedByError, { error: tasksAutoSyncPausedError });
    }
    if (!isWithinWorkSchedule && workingHoursConfig.enabled) {
      return t(($) => $.integrations.tasksAutoSyncPausedOutsideHours);
    }
    return formatTasksAutoSyncTooltip(
      Boolean(isSyncingLinkedJira),
      tasksAutoSyncMinutes,
      syncProgress.remainingSec,
      t,
    );
  }, [
    tasksAutoSyncPausedError,
    isWithinWorkSchedule,
    workingHoursConfig.enabled,
    isSyncingLinkedJira,
    tasksAutoSyncMinutes,
    syncProgress.remainingSec,
    locale,
    t,
  ]);

  const handleTriggerTasksSync = useCallback(async () => {
    if (isSyncingLinkedJira || !onSyncLinkedJiraTasks) return;
    try {
      await onSyncLinkedJiraTasks();
      const finish = Date.now();
      lastAutoTriggerAtRef.current = finish;
      setLastTasksSyncMs(finish);
      setLastTasksSyncTime(finish);
    } catch {
      // handled in parent
    }
  }, [isSyncingLinkedJira, onSyncLinkedJiraTasks]);

  // Periodic auto-sync trigger
  useEffect(() => {
    if (
      tasksAutoSyncMinutes <= 0 ||
      isSyncingLinkedJira ||
      !hasJiraLinkedWork ||
      !onSyncLinkedJiraTasks ||
      !isWithinWorkSchedule ||
      tasksAutoSyncPausedError
    ) {
      return;
    }
    if (syncProgress.isOverdue) {
      const nowMs = Date.now();
      if (nowMs - lastAutoTriggerAtRef.current < 60_000) {
        return;
      }
      lastAutoTriggerAtRef.current = nowMs;
      void handleTriggerTasksSync();
    }
  }, [
    tasksAutoSyncMinutes,
    isSyncingLinkedJira,
    hasJiraLinkedWork,
    onSyncLinkedJiraTasks,
    isWithinWorkSchedule,
    tasksAutoSyncPausedError,
    syncProgress.isOverdue,
    handleTriggerTasksSync,
  ]);

  const boardListRef = useRef<HTMLUListElement>(null);
  const stageButtonRefs = useRef<Partial<Record<TaskBoardFilter, HTMLButtonElement | null>>>({});

  const selectedMeetingEvent = useMemo(
    () => calendarEvents.find((ev) => ev.id === selectedMeetingId) ?? null,
    [calendarEvents, selectedMeetingId],
  );

  const templateMap = useMemo(() => {
    const map = new Map<string, TaskTemplate>();
    taskTemplates.forEach((template) => map.set(template.id, template));
    return map;
  }, [taskTemplates]);

  const stageOptions: StageOption[] = useMemo(
    () => [
      { id: "open" as const, label: t(($) => $.today.boardStages.open), dotClass: "task-board-dot-open" },
      {
        id: "in_progress" as const,
        label: t(($) => $.today.boardStages.in_progress),
        dotClass: "task-board-dot-progress",
      },
      {
        id: "ready_for_deploy" as const,
        label: t(($) => $.today.boardStages.ready_for_deploy),
        dotClass: "task-board-dot-ready-for-deploy",
      },
    ],
    [t],
  );

  const filteredTasks = useMemo(() => {
    const minRank = importanceRank(minImportance);

    return tasks.filter((task) => {
      if (selectedPersonIds.length > 0) {
        const taskAssigneeIds = getTaskAssigneeIds(task);
        if (!selectedPersonIds.some((id) => taskAssigneeIds.includes(id))) {
          return false;
        }
      }
      if (importanceRank(task.importance) < minRank) {
        return false;
      }
      if (onlyDeadlines && !task.deadlineAt) {
        return false;
      }
      return true;
    });
  }, [tasks, selectedPersonIds, minImportance, onlyDeadlines]);

  const boardCounts = useMemo(
    () => countTaskBoardFilters(filteredTasks, workspaceTimezone, todayKey),
    [filteredTasks, workspaceTimezone, todayKey],
  );

  const boardTasks = useMemo(
    () =>
      filteredTasks
        .filter((task) => isTaskInBoardFilter(task, activeStage, workspaceTimezone, todayKey))
        .sort(compareTasksByPriority),
    [filteredTasks, activeStage, workspaceTimezone, todayKey],
  );

  const urgentDeadlineCount = useMemo(
    () =>
      filteredTasks.filter((task) => {
        if (task.executionStatus === "completed" || task.executionStatus === "cancelled") {
          return false;
        }
        return isUrgentDeadline(analyzeTaskDeadline(task, workspaceTimezone, todayKey));
      }).length,
    [filteredTasks, workspaceTimezone, todayKey],
  );

  const hasActiveFilters =
    selectedPersonIds.length > 0 ||
    minImportance !== "low" ||
    onlyDeadlines;

  const activeStageLabel = useMemo(
    () =>
      stageOptions.find((option) => option.id === activeStage)?.label ?? t(($) => $.today.boardStages.open),
    [activeStage, stageOptions, t(($) => $.today.boardStages.open)],
  );

  const isReorderable = activeStage === "open" || activeStage === "in_progress" || activeStage === "ready_for_deploy";
  const allReorderableIds = useMemo(
    () =>
      activeStage === "in_progress"
        ? tasks.filter((task) => task.executionStatus === "in_progress").map((task) => task.id)
        : activeStage === "ready_for_deploy"
          ? tasks.filter((task) => task.executionStatus === "ready_for_deploy").map((task) => task.id)
          : tasks.filter((task) => task.executionStatus === "pending").map((task) => task.id),
    [activeStage, tasks],
  );

  const groupedItems = useMemo(
    () => groupTasksByStatusAndLabel(boardTasks, { activeStage, taskLabels }),
    [boardTasks, activeStage, taskLabels],
  );

  const topLevelItemIds = useMemo(
    () => groupedItems.map((item) => (item.type === "group" ? item.groupKey : item.task.id)),
    [groupedItems],
  );

  const itemTaskIdsMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const item of groupedItems) {
      if (item.type === "group") {
        map.set(item.groupKey, item.tasks.map((t) => t.id));
      } else {
        map.set(item.task.id, [item.task.id]);
      }
    }
    return map;
  }, [groupedItems]);

  function moveTopLevelItemWithKeyboard(itemId: string, direction: "up" | "down") {
    if (!isReorderable) return;
    const currentIndex = topLevelItemIds.indexOf(itemId);
    if (currentIndex < 0) return;
    const nextIndex = direction === "up" ? currentIndex - 1 : currentIndex + 1;
    if (nextIndex < 0 || nextIndex >= topLevelItemIds.length) return;

    const nextIds = [...topLevelItemIds];
    [nextIds[currentIndex], nextIds[nextIndex]] = [nextIds[nextIndex], nextIds[currentIndex]];
    const nextVisibleTaskIds = nextIds.flatMap((id) => itemTaskIdsMap.get(id) ?? [id]);
    void onReorderTasks(mergeReorderedSubset(allReorderableIds, nextVisibleTaskIds));
  }

  function moveTaskInsideGroup(groupKey: string, taskId: string, direction: "up" | "down") {
    if (!isReorderable) return;
    const group = groupedItems.find(
      (item): item is TaskGroupItem => item.type === "group" && item.groupKey === groupKey,
    );
    if (!group) return;
    const currentIndex = group.tasks.findIndex((t) => t.id === taskId);
    if (currentIndex < 0) return;
    const nextIndex = direction === "up" ? currentIndex - 1 : currentIndex + 1;
    if (nextIndex < 0 || nextIndex >= group.tasks.length) return;

    const nextGroupTaskIds = group.tasks.map((t) => t.id);
    [nextGroupTaskIds[currentIndex], nextGroupTaskIds[nextIndex]] = [
      nextGroupTaskIds[nextIndex],
      nextGroupTaskIds[currentIndex],
    ];

    const nextVisibleTaskIds = groupedItems.flatMap((item) => {
      if (item.type === "group") {
        if (item.groupKey === groupKey) {
          return nextGroupTaskIds;
        }
        return item.tasks.map((t) => t.id);
      }
      return [item.task.id];
    });

    void onReorderTasks(mergeReorderedSubset(allReorderableIds, nextVisibleTaskIds));
  }

  function reorderTasksInsideGroup(groupKey: string, nextGroupTaskIds: string[]) {
    if (!isReorderable) return;
    const nextVisibleTaskIds = groupedItems.flatMap((item) => {
      if (item.type === "group") {
        if (item.groupKey === groupKey) {
          return nextGroupTaskIds;
        }
        return item.tasks.map((t) => t.id);
      }
      return [item.task.id];
    });

    return onReorderTasks(mergeReorderedSubset(allReorderableIds, nextVisibleTaskIds));
  }

  const boardReorder = usePointerListReorder({
    containerRef: boardListRef,
    orderedIds: topLevelItemIds,
    enabled: isReorderable && topLevelItemIds.length > 1,
    onReorder: (nextTopLevelIds) => {
      const nextVisibleTaskIds = nextTopLevelIds.flatMap((id) => itemTaskIdsMap.get(id) ?? [id]);
      return onReorderTasks(mergeReorderedSubset(allReorderableIds, nextVisibleTaskIds));
    },
  });

  function handleOpenCreateModal() {
    if (onRequestCreateTask) {
      onRequestCreateTask();
    } else {
      setInternalCreateOpen(true);
    }
  }

  function focusStage(nextStage: TaskBoardFilter) {
    setActiveStage(nextStage);
    window.requestAnimationFrame(() => {
      stageButtonRefs.current[nextStage]?.focus();
    });
  }

  function handleStageKeyDown(event: KeyboardEvent<HTMLButtonElement>, stage: TaskBoardFilter) {
    const currentIndex = stageOptions.findIndex((option) => option.id === stage);
    if (currentIndex < 0) return;

    let nextIndex: number | null = null;
    const forward = dir === "rtl" ? -1 : 1;
    if (event.key === "ArrowRight") nextIndex = currentIndex + forward;
    if (event.key === "ArrowLeft") nextIndex = currentIndex - forward;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = stageOptions.length - 1;

    if (nextIndex === null) return;
    event.preventDefault();
    const wrappedIndex =
      (nextIndex + stageOptions.length) % stageOptions.length;
    focusStage(stageOptions[wrappedIndex].id);
  }

  const activeDragGhost = boardReorder.dragSession?.active ? boardReorder.dragSession : null;

  return (
    <section className="daily-stage task-board-stage" aria-labelledby="today-heading">
      <header className="task-board-header">
        <div className="task-board-heading">
          <div className="task-board-eyebrow">
            <span className="task-board-workspace-dot" aria-hidden="true" />
            <span>{t(($) => $.nav.workspaceEyebrow)}</span>
            <span className="task-board-eyebrow-separator" aria-hidden="true">·</span>
            <span className="task-board-workspace-name">{workspaceName}</span>
          </div>
          <div className="task-board-title-row">
            <h1 id="today-heading">{t(($) => $.today.currentActiveTitle)}</h1>
          </div>
          <p className="task-board-subtitle task-board-date-top">
            {formatTodayHeaderDate(todayKey, locale, calendarSystem)}
          </p>
        </div>

        <div className="task-board-header-end">

          <TodaySyncPill
            workspaceTimezone={workspaceTimezone}
            sources={[
              ...(hasActiveCalendarConnections
                ? [
                    {
                      kind: "calendar" as const,
                      lastSyncedAt: calendarSync.latestSyncConn?.lastSyncedAt ?? null,
                      syncing: calendarSync.isSyncing,
                      error: Boolean(calendarSync.syncError),
                      overdue: calendarSync.isOverdue,
                      manual: calendarSync.autoSyncMinutes <= 0,
                      percent:
                        calendarSync.autoSyncMinutes > 0 && calendarSync.isWithinWorkSchedule
                          ? calendarSync.syncProgressPercent
                          : null,
                      tooltip: calendarSync.syncError
                        ? `${t(($) => $.schedule.syncErrorTitle)}: ${calendarSync.syncError}`
                        : calendarSync.syncTooltip,
                      onSync: calendarSync.handleSync,
                    },
                  ]
                : []),
              ...(hasJiraLinkedWork && onSyncLinkedJiraTasks
                ? [
                    {
                      kind: "jira" as const,
                      lastSyncedAt: lastTasksSyncMs ? new Date(lastTasksSyncMs).toISOString() : null,
                      syncing: isSyncingLinkedJira,
                      error: Boolean(tasksAutoSyncPausedError),
                      overdue: syncProgress.isOverdue && isWithinWorkSchedule,
                      manual: tasksAutoSyncMinutes <= 0,
                      percent: tasksAutoSyncMinutes > 0 && isWithinWorkSchedule ? syncProgress.percent : null,
                      tooltip: tasksAutoSyncProgressTooltip,
                      onSync: () => void handleTriggerTasksSync(),
                    },
                  ]
                : []),
            ]}
          />
        </div>
      </header>

      {/* Two-column home: the task board is the main card, today's
          agenda sits beside it (stacks above it on narrow screens). */}
      <div className="today-layout">
        <div className="today-board-card">
          <TodayStageRail
            activeStage={activeStage}
            onSelectStage={setActiveStage}
            boardCounts={boardCounts}
            numFmt={numFmt}
            stageOptions={stageOptions}
            stageButtonRefs={stageButtonRefs}
            onStageKeyDown={handleStageKeyDown}
            actions={
              <TodayBoardActions
                hasActiveFilters={hasActiveFilters}
                filtersOpen={filtersOpen}
                onToggleFilters={() => setFiltersOpen((value) => !value)}
                onOpenCreateModal={handleOpenCreateModal}
              />
            }
          />

          <TodayAttentionBar
            urgentDeadlineCount={urgentDeadlineCount}
            onlyDeadlines={onlyDeadlines}
            onToggleOnlyDeadlines={() => setOnlyDeadlines((value) => !value)}
          />

          <TodayTaskList
            activeStage={activeStage}
            activeStageLabel={activeStageLabel}
            boardTasks={boardTasks}
            groupedItems={groupedItems}
            todayKey={todayKey}
            locale={locale}
            calendarSystem={calendarSystem}
            numFmt={numFmt}
            templateMap={templateMap}
            people={people}
            teams={teams}
            workspaceTimezone={workspaceTimezone}
            observations={observations}
            evidence={evidence}
            jiraLinks={jiraLinks}
            taskLabels={taskLabels}
            isReorderable={isReorderable}
            boardListRef={boardListRef}
            boardReorder={boardReorder}
            moveTopLevelItemWithKeyboard={moveTopLevelItemWithKeyboard}
            moveTaskInsideGroup={moveTaskInsideGroup}
            reorderTasksInsideGroup={reorderTasksInsideGroup}
            hasActiveFilters={hasActiveFilters}
            showActions={false}
            filterDrawer={
              <TodayFilterDrawer
                isOpen={filtersOpen || hasActiveFilters}
                people={people}
                teams={teams}
                selectedPersonIds={selectedPersonIds}
                onSelectedPersonIdsChange={setSelectedPersonIds}
                minImportance={minImportance}
                onMinImportanceChange={setMinImportance}
                onlyDeadlines={onlyDeadlines}
                onOnlyDeadlinesChange={setOnlyDeadlines}
              />
            }
            onOpenCreateModal={handleOpenCreateModal}
            onInspectTask={onInspectTask}
            onSetExecutionStatus={onSetExecutionStatus}
            onApproveVerification={onApproveVerification}
            onPostpone={onPostpone}
            onTaskUpdated={onTaskUpdated}
            onEvidenceCreated={onEvidenceCreated}
          />
        </div>

        <div className="today-side">
          {onNavigate && onOpenPerson && (
            <TodayLeadBrief
              workspaceId={workspaceId}
              todayKey={todayKey}
              people={people}
              teams={teams}
              followUpStats={followUpStats}
              onNavigate={onNavigate}
              onOpenPerson={onOpenPerson}
            />
          )}
          <TodayMeetingsTimeline
            workspaceId={workspaceId}
            events={calendarEvents}
            connections={calendarConnections}
            workspaceTimezone={workspaceTimezone}
            todayKey={todayKey}
            onSelectEvent={(event) => setSelectedMeetingId(event.id)}
            onRefreshCalendars={onRefreshCalendars}
            externalSync={calendarSync}
          />
        </div>
      </div>

      {activeDragGhost && (
        <div
          className="lead-drag-ghost"
          style={{
            left: 0,
            top: 0,
            width: activeDragGhost.width,
            transform: `translate3d(${activeDragGhost.x - activeDragGhost.offsetX}px, ${activeDragGhost.y - activeDragGhost.offsetY}px, 0)`,
          }}
          aria-hidden="true"
        >
          <GripVerticalIcon size={12} />
          <span>
            <strong>{activeDragGhost.title}</strong>
            <small>{t(($) => $.schedule.dragHint)}</small>
          </span>
        </div>
      )}

      {internalCreateOpen && (
        <CreateTaskModal
          workspaceId={workspaceId}
          workspaceName={workspaceName}
          workspaceTimezone={workspaceTimezone}
          people={people}
          teams={teams}
          myTeamId={myTeamId}
          taskTemplates={taskTemplates}
          checklistTemplates={checklistTemplates}
          taskLabels={taskLabels}
          defaultDateKey={todayKey}
          onClose={() => setInternalCreateOpen(false)}
          onTaskCreated={(created) => {
            onTaskCreated(created);
            setInternalCreateOpen(false);
          }}
        />
      )}

      {selectedMeetingEvent && (
        <CalendarEventDrawer
          workspaceId={workspaceId}
          workspaceTimezone={workspaceTimezone}
          event={selectedMeetingEvent}
          connection={calendarConnections.find(
            (c) => c.id === selectedMeetingEvent.connectionId,
          )}
          onClose={() => setSelectedMeetingId(null)}
          onEventUpdated={(updated) => {
            onCalendarEventUpdated?.(updated);
          }}
          onTaskCreated={(created) => {
            onTaskCreated(created);
          }}
          onOpenLinkedTask={(taskId) => {
            setSelectedMeetingId(null);
            if (onOpenTaskById) {
              onOpenTaskById(taskId);
            }
          }}
        />
      )}
    </section>
  );
}
