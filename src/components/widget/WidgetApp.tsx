import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import {
  listChecklistTemplates,
  listEvidence,
  listObservations,
  listWorkspaceReviews,
  listPeople,
  listTaskLabels,
  listTaskTemplates,
  listTasks,
  listTeams,
  listWorkspaces,
  postponeTask,
  reorderTasks,
  setTaskExecutionStatus,
  widgetHideWindow,
  widgetOpenMain,
  widgetShowHud,
  type ChecklistTemplate,
  type Evidence,
  type Observation,
  type Review,
  type Person,
  type TaskInstance,
  type TaskLabel,
  type TaskTemplate,
  type Team,
  type Workspace,
} from "../../lib/tauri";
import { getWorkspacePreferences } from "../../lib/tauri/preferences";
import { OPEN_TASK_EVENT, TaskSignalsProvider, type OpenTaskRequest } from "../../lib/taskSignals";
import {
  listCalendarConnections,
  listCalendarEvents,
  type CalendarConnection,
  type CalendarEvent,
} from "../../lib/tauri/calendars";
import { listWorkspaceTaskJiraLinks, type TaskJiraLink } from "../../lib/tauri/jira";
import {
  dateKeyInTimezone,
  formatCommandError,
} from "../../lib/format";
import {
  filterTodayEvents,
  findActiveMeeting,
  findNextUpcomingMeeting,
} from "../../lib/timeline";
import { analyzeTaskDeadline, isUrgentDeadline } from "../../lib/deadline";
import { compareTasksByPriority, mergeReorderedSubset } from "../../lib/taskOrder";
import { countTaskBoardFilters, isTaskInBoardFilter } from "../../lib/taskBoard";
import { usePointerListReorder } from "../../lib/usePointerListReorder";
import { CreateTaskModal } from "../tasks/CreateTaskModal";
import { GripVerticalIcon } from "../shared/Icons";
import { intlLocale, useI18n } from "../../lib/i18n";
import { WidgetHeader, type WidgetMode } from "./WidgetHeader";
import { WidgetMeetingBanner } from "./WidgetMeetingBanner";
import { WidgetTaskList } from "./WidgetTaskList";
import "../../styles.css";
import { hasOwnColor } from "../../lib/workspaceColor";

export type { WidgetMode };

const ACTIVE_WS_KEY = "teambin.activeWorkspaceId";
const THEME_KEY = "teambin.theme";

function windowLabelForMode(mode: WidgetMode): string {
  if (mode === "hud") return "quick-hud";
  if (mode === "widget") return "mini-widget";
  return "tray-popover";
}

export function WidgetApp({ mode }: { mode: WidgetMode }) {
  const { locale, calendarSystem, t } = useI18n();
  const [allWorkspaces, setAllWorkspaces] = useState<Workspace[]>([]);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [myTeamId, setMyTeamId] = useState<string | null>(null);
  const [templates, setTemplates] = useState<TaskTemplate[]>([]);
  const [checklistTemplates, setChecklistTemplates] = useState<ChecklistTemplate[]>([]);
  const [tasks, setTasks] = useState<TaskInstance[]>([]);
  const [taskLabels, setTaskLabels] = useState<TaskLabel[]>([]);
  const [jiraLinks, setJiraLinks] = useState<TaskJiraLink[]>([]);
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [observations, setObservations] = useState<Observation[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [calendarConnections, setCalendarConnections] = useState<CalendarConnection[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>([]);
  const [now, setNow] = useState(() => new Date());
  const [activeStage, setActiveStage] = useState<"open" | "in_progress" | "ready_for_deploy">(() => {
    try {
      const saved = localStorage.getItem("teambin.widgetActiveStage");
      if (saved === "open" || saved === "in_progress" || saved === "ready_for_deploy") {
        return saved;
      }
    } catch {
      // ignore
    }
    return "open";
  });

  useEffect(() => {
    try {
      localStorage.setItem("teambin.widgetActiveStage", activeStage);
    } catch {
      // ignore
    }
  }, [activeStage]);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(mode === "hud");
  const latestLoadRef = useRef(0);
  const widgetListRef = useRef<HTMLUListElement>(null);
  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );

  const timezone = workspace?.timezone || "Asia/Tehran";
  const todayKey = useMemo(() => dateKeyInTimezone(now.toISOString(), timezone), [now, timezone]);

  const loadData = useCallback(async (targetWorkspaceId?: string) => {
    const requestId = ++latestLoadRef.current;
    try {
      const workspaces = await listWorkspaces();
      if (requestId !== latestLoadRef.current) return;
      setAllWorkspaces(workspaces);

      const savedId = targetWorkspaceId || localStorage.getItem(ACTIVE_WS_KEY);
      const current =
        workspaces.find((w) => w.id === savedId) || workspaces[0] || null;
      setWorkspace(current);

      if (!current) return;

      const [p, tm, tpl, chk, tks, lbls, jlinks, ev, cConns, cEvents, obs, revs, prefs] = await Promise.all([
        listPeople(current.id),
        listTeams(current.id),
        listTaskTemplates(current.id),
        listChecklistTemplates(current.id),
        listTasks(current.id),
        listTaskLabels(current.id),
        listWorkspaceTaskJiraLinks(current.id),
        listEvidence(current.id),
        listCalendarConnections(current.id),
        listCalendarEvents({ workspaceId: current.id }),
        listObservations(current.id),
        listWorkspaceReviews(current.id),
        getWorkspacePreferences(current.id).catch(() => ({ myTeamId: null })),
      ]);

      if (requestId !== latestLoadRef.current) return;
      setPeople(p);
      setTeams(tm);
      setMyTeamId(prefs.myTeamId);
      setTemplates(tpl);
      setChecklistTemplates(chk);
      setTasks(tks);
      setTaskLabels(lbls);
      setJiraLinks(jlinks);
      setEvidence(ev);
      setObservations(obs);
      setReviews(revs);
      setCalendarConnections(cConns);
      setCalendarEvents(cEvents);
      setError(null);
    } catch (reason) {
      if (requestId === latestLoadRef.current) {
        setError(formatCommandError(reason));
      }
    }
  }, []);

  useEffect(() => {
    void loadData();

    const interval = window.setInterval(() => {
      setNow(new Date());
    }, 1000);

    const reloadInterval = window.setInterval(() => {
      void loadData();
    }, 30000);

    let unlistenChange: (() => void) | undefined;
    let unlistenSync: (() => void) | undefined;

    void listen<string>("teambin://workspace-changed", (event) => {
      if (event.payload) {
        void loadData(event.payload);
      }
    }).then((un) => {
      unlistenChange = un;
    });

    void listen("teambin://sync-completed", () => {
      void loadData();
    }).then((un) => {
      unlistenSync = un;
    });

    return () => {
      window.clearInterval(interval);
      window.clearInterval(reloadInterval);
      if (unlistenChange) unlistenChange();
      if (unlistenSync) unlistenSync();
    };
  }, [loadData]);

  // Sync theme
  useEffect(() => {
    const applySavedTheme = (explicitTheme?: string) => {
      try {
        const saved = explicitTheme || localStorage.getItem(THEME_KEY);
        const resolvedTheme =
          saved === "dark" || saved === "light"
            ? saved
            : window.matchMedia("(prefers-color-scheme: dark)").matches
              ? "dark"
              : "light";

        document.documentElement.dataset.theme = resolvedTheme;
        document.documentElement.classList.toggle("dark", resolvedTheme === "dark");
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) {
          meta.setAttribute("content", resolvedTheme === "dark" ? "#161615" : "#F5F5F0");
        }
      } catch {
        // Ignored
      }
    };

    applySavedTheme();

    let unlistenTheme: (() => void) | undefined;
    void listen<string>("teambin://theme-changed", (event) => {
      if (event.payload) {
        applySavedTheme(event.payload);
      }
    }).then((un) => {
      unlistenTheme = un;
    });

    const onFocus = () => applySavedTheme();
    window.addEventListener("focus", onFocus);
    window.addEventListener("storage", onFocus);
    document.addEventListener("visibilitychange", onFocus);

    return () => {
      if (unlistenTheme) unlistenTheme();
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("storage", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, []);

  const templateMap = useMemo(() => {
    const map = new Map<string, TaskTemplate>();
    templates.forEach((t) => map.set(t.id, t));
    return map;
  }, [templates]);

  const connectionMap = useMemo(() => {
    const map = new Map<string, CalendarConnection>();
    for (const c of calendarConnections) {
      map.set(c.id, c);
    }
    return map;
  }, [calendarConnections]);

  const todayMeetings = useMemo(() => {
    return filterTodayEvents(calendarEvents, timezone, todayKey);
  }, [calendarEvents, timezone, todayKey]);

  const activeMeeting = useMemo(() => {
    return findActiveMeeting(todayMeetings, now);
  }, [todayMeetings, now]);

  const nextUpcomingMeeting = useMemo(() => {
    return findNextUpcomingMeeting(todayMeetings, now);
  }, [todayMeetings, now]);

  const targetMeeting = activeMeeting || nextUpcomingMeeting;
  const isLive = Boolean(activeMeeting);

  const targetConn = targetMeeting ? connectionMap.get(targetMeeting.connectionId) : null;
  const swatchColor = targetConn?.color || "var(--accent)";

  const boardCounts = useMemo(
    () => countTaskBoardFilters(tasks, timezone, todayKey),
    [tasks, timezone, todayKey],
  );

  const stageTasks = useMemo(() => {
    return tasks
      .filter((t) => isTaskInBoardFilter(t, activeStage, timezone, todayKey))
      .sort(compareTasksByPriority);
  }, [tasks, activeStage, timezone, todayKey]);

  const urgentDeadlineCount = useMemo(() => {
    return tasks.filter((task) => {
      if (task.executionStatus === "completed" || task.executionStatus === "cancelled") {
        return false;
      }
      return isUrgentDeadline(analyzeTaskDeadline(task, timezone, todayKey));
    }).length;
  }, [tasks, timezone, todayKey]);

  const stageOptions = useMemo(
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

  const visibleTasks = useMemo(() => {
    return stageTasks.slice(0, mode === "widget" ? 10 : 20);
  }, [stageTasks, mode]);

  const allReorderableIds = useMemo(
    () =>
      activeStage === "in_progress"
        ? tasks.filter((t) => t.executionStatus === "in_progress").map((t) => t.id)
        : activeStage === "ready_for_deploy"
          ? tasks.filter((t) => t.executionStatus === "ready_for_deploy").map((t) => t.id)
          : tasks.filter((t) => t.executionStatus === "pending").map((t) => t.id),
    [activeStage, tasks],
  );

  const {
    dragSession,
    dropTarget,
    suppressClickRef,
    startPointerDrag,
  } = usePointerListReorder({
    containerRef: widgetListRef,
    orderedIds: visibleTasks.map((t) => t.id),
    enabled: visibleTasks.length > 1,
    onReorder: async (nextSubsetIds) => {
      if (!workspace) return;
      const merged = mergeReorderedSubset(allReorderableIds, nextSubsetIds);
      try {
        await reorderTasks({ workspaceId: workspace.id, taskIds: merged });
        await loadData();
      } catch (reason) {
        setError(formatCommandError(reason));
      }
    },
  });

  const widgetStyle = useMemo<CSSProperties>(() => {
    if (!hasOwnColor(workspace?.color)) return {};
    return {
      "--accent": workspace.color,
      "--accent-hover": workspace.color,
      "--accent-soft": `color-mix(in srgb, ${workspace.color} 15%, transparent)`,
    } as CSSProperties;
  }, [workspace?.color]);

  const handleCreatedTask = () => {
    setIsCreateModalOpen(false);
    setStatusMessage(t(($) => $.widget.addedToast));
    window.setTimeout(() => setStatusMessage(null), 3000);
    void loadData();
  };

  const closeCreateModal = () => {
    setIsCreateModalOpen(false);
    if (mode === "hud") {
      void widgetHideWindow("quick-hud");
    }
  };

  async function handleSetExecutionStatus(
    task: TaskInstance,
    status: TaskInstance["executionStatus"],
    completedAt?: string | null,
  ) {
    if (!workspace) return;
    try {
      await setTaskExecutionStatus(workspace.id, task.id, status, completedAt);
      await loadData();
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  async function handlePostpone(task: TaskInstance, newDueAtIso: string, reason: string) {
    if (!workspace) return;
    try {
      await postponeTask(workspace.id, task.id, newDueAtIso, reason);
      await loadData();
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  function handleTaskUpdated(updated: TaskInstance) {
    setTasks((curr) => curr.map((t) => (t.id === updated.id ? updated : t)));
  }

  function handleInspectTask(task: TaskInstance, tab: OpenTaskRequest["tab"] = "overview") {
    void widgetOpenMain();
    // The main window opens this task's drawer on the requested tab.
    const request: OpenTaskRequest = { workspaceId: task.workspaceId, taskId: task.id, tab };
    void emit(OPEN_TASK_EVENT, request);
  }

  if (!workspace) {
    return (
      <div className={`widget-shell widget-${mode}`}>
        <div className="widget-header">
          <strong>{t(($) => $.nav.brand)}</strong>
          <button type="button" onClick={() => void widgetOpenMain()}>
            {t(($) => $.widget.openApp)}
          </button>
        </div>
        <p className="muted">{t(($) => $.widget.noWorkspace)}</p>
      </div>
    );
  }

  if (mode === "hud") {
    return (
      <div className="widget-shell widget-hud" style={widgetStyle}>
        <div className="widget-hud-top">
          <span className="eyebrow">{t(($) => $.widget.quickCapturePrefix)} · {workspace.name}</span>
          <div className="task-actions">
            <button type="button" className="btn-ghost" onClick={() => void widgetOpenMain()}>
              {t(($) => $.widget.openApp)}
            </button>
            <button type="button" className="btn-ghost" onClick={() => void widgetHideWindow("quick-hud")}>
              Esc
            </button>
          </div>
        </div>
        {isCreateModalOpen && (
          <CreateTaskModal
            variant="tray"
            workspaceId={workspace.id}
            workspaceName={workspace.name}
            workspaceTimezone={timezone}
            people={people}
            teams={teams}
            myTeamId={myTeamId}
            taskTemplates={templates}
            checklistTemplates={checklistTemplates}
            taskLabels={taskLabels}
            defaultDateKey={todayKey}
            onClose={closeCreateModal}
            onTaskCreated={handleCreatedTask}
          />
        )}
      </div>
    );
  }

  return (
    <TaskSignalsProvider reviews={reviews} observations={observations} evidence={evidence}>
    <div className={`widget-shell widget-${mode}`} style={widgetStyle}>
      <WidgetHeader
        allWorkspaces={allWorkspaces}
        workspace={workspace}
        urgentDeadlineCount={urgentDeadlineCount}
        todayKey={todayKey}
        locale={locale}
        calendarSystem={calendarSystem}
        numFmt={numFmt}
        mode={mode}
        onWorkspaceChange={(newWsId) => {
          localStorage.setItem(ACTIVE_WS_KEY, newWsId);
          void loadData(newWsId);
          try {
            void emit("teambin://workspace-changed", newWsId);
          } catch {
            // Ignored outside Tauri
          }
        }}
        onOpenCreateModal={() => setIsCreateModalOpen(true)}
        onShowHud={() => void widgetShowHud()}
        onOpenMain={() => void widgetOpenMain()}
        onHideWindow={() => void widgetHideWindow(windowLabelForMode(mode))}
      />

      {targetMeeting && (
        <WidgetMeetingBanner
          targetMeeting={targetMeeting}
          isLive={isLive}
          now={now}
          timezone={timezone}
          swatchColor={swatchColor}
          onOpenMain={() => void widgetOpenMain()}
        />
      )}

      {/* Stage rail: Open | In progress (mirrors the Today view) */}
      <div className="task-board-rail widget-stage-rail" role="tablist">
        {stageOptions.map((option) => (
          <button
            key={option.id}
            type="button"
            role="tab"
            aria-selected={activeStage === option.id}
            className={`task-board-stage-tab ${activeStage === option.id ? "active" : ""}`}
            onClick={() => setActiveStage(option.id)}
          >
            <span className={`task-board-stage-dot ${option.dotClass}`} aria-hidden="true" />
            <span className="task-board-stage-label">{option.label}</span>
            <span className="task-board-stage-count">{numFmt.format(boardCounts[option.id])}</span>
          </button>
        ))}
      </div>

      {error && <p className="error">{error}</p>}
      {statusMessage && <p className="notice">{statusMessage}</p>}

      <WidgetTaskList
        visibleTasks={visibleTasks}
        templateMap={templateMap}
        people={people}
        teams={teams}
        timezone={timezone}
        todayKey={todayKey}
        evidence={evidence}
        jiraLinks={jiraLinks}
        taskLabels={taskLabels}
        dragSession={dragSession}
        dropTarget={dropTarget}
        suppressClickRef={suppressClickRef}
        startPointerDrag={startPointerDrag}
        widgetListRef={widgetListRef}
        onInspectTask={handleInspectTask}
        onSetExecutionStatus={handleSetExecutionStatus}
        onPostpone={handlePostpone}
        onTaskUpdated={handleTaskUpdated}
        onEvidenceCreated={(ev) => setEvidence((curr) => [ev, ...curr])}
        onOpenCreateModal={() => setIsCreateModalOpen(true)}
      />

      {dragSession?.active && (
        <div
          className="lead-drag-ghost"
          style={{
            left: 0,
            top: 0,
            width: dragSession.width,
            transform: `translate3d(${dragSession.x - dragSession.offsetX}px, ${dragSession.y - dragSession.offsetY}px, 0)`,
          }}
          aria-hidden="true"
        >
          <GripVerticalIcon size={12} />
          <span>{dragSession.title}</span>
        </div>
      )}

      {isCreateModalOpen && workspace && (
        <CreateTaskModal
          variant="tray"
          workspaceId={workspace.id}
          workspaceName={workspace.name}
          workspaceTimezone={timezone}
          people={people}
          teams={teams}
          myTeamId={myTeamId}
          taskTemplates={templates}
          checklistTemplates={checklistTemplates}
          taskLabels={taskLabels}
          defaultDateKey={todayKey}
          onClose={closeCreateModal}
          onTaskCreated={handleCreatedTask}
        />
      )}
    </div>
    </TaskSignalsProvider>
  );
}
