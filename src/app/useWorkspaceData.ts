import { createCoalescedRunner } from "../lib/coalesce";
import { emit, listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useMemo, useState } from "react";
import { getWorkspacePreferences } from "../lib/tauri/preferences";
import { hydrateAnalyticsSettings } from "../lib/analyticsSettings";
import { formatCommandError } from "../lib/format";
import {
  getMigrationStatus,
  healthCheck,
  listBackups,
  listChecklistInstances,
  listChecklistTemplates,
  listEvidence,
  listWorkspaceReviews,
  listKpiDefinitions,
  listKpiSnapshots,
  listObservations,
  listPeople,
  listReportSnapshots,
  listTaskTemplates,
  listTaskLabels,
  listTasks,
  listTeams,
  listWorkspaces,
  type BackupRecord,
  type ChecklistInstance,
  type ChecklistTemplate,
  type Evidence,
  type Review,
  type HealthStatus,
  type KpiDefinition,
  type KpiSnapshot,
  type MigrationStatus,
  type Observation,
  type Person,
  type ReportSnapshot,
  type TaskInstance,
  type TaskLabel,
  type TaskTemplate,
  type Team,
  type Workspace,
} from "../lib/tauri";
import {
  listCalendarConnections,
  listCalendarEvents,
  type CalendarConnection,
  type CalendarEvent,
} from "../lib/tauri/calendars";
import {
  listJiraConnections,
  listJiraIssues,
  listWorkspaceTaskJiraLinks,
  type JiraConnection,
  type JiraIssueRecord,
  type TaskJiraLink,
} from "../lib/tauri/jira";

const ACTIVE_WS_KEY = "teambin.activeWorkspaceId";

export function useWorkspaceData() {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [migrationStatus, setMigrationStatus] = useState<MigrationStatus | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  // True until the first workspace list arrives from the database. Until then
  // "no active workspace" means "not loaded yet", not "no workspaces exist".
  const [isBootstrapping, setIsBootstrapping] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [operationError, setOperationError] = useState<string | null>(null);

  const [teams, setTeams] = useState<Team[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [checklistTemplates, setChecklistTemplates] = useState<ChecklistTemplate[]>([]);
  const [checklistInstances, setChecklistInstances] = useState<ChecklistInstance[]>([]);
  const [taskTemplates, setTaskTemplates] = useState<TaskTemplate[]>([]);
  const [tasks, setTasks] = useState<TaskInstance[]>([]);
  const [taskLabels, setTaskLabels] = useState<TaskLabel[]>([]);
  const [observations, setObservations] = useState<Observation[]>([]);
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [jiraConnections, setJiraConnections] = useState<JiraConnection[]>([]);
  const [jiraIssues, setJiraIssues] = useState<JiraIssueRecord[]>([]);
  const [taskJiraLinks, setTaskJiraLinks] = useState<TaskJiraLink[]>([]);
  const [kpiDefinitions, setKpiDefinitions] = useState<KpiDefinition[]>([]);
  const [kpiSnapshots, setKpiSnapshots] = useState<KpiSnapshot[]>([]);
  const [reports, setReports] = useState<ReportSnapshot[]>([]);
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [calendarConnections, setCalendarConnections] = useState<CalendarConnection[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>([]);

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId) ?? null,
    [workspaces, activeWorkspaceId],
  );

  useEffect(() => {
    // The id is still null while the list loads; clearing the key then would
    // forget the user's workspace before loadGlobalMeta reads it.
    if (isBootstrapping) return;
    if (activeWorkspaceId) {
      localStorage.setItem(ACTIVE_WS_KEY, activeWorkspaceId);
      try {
        void emit("teambin://workspace-changed", activeWorkspaceId);
      } catch {
        // Ignored outside Tauri runtime
      }
    } else {
      localStorage.removeItem(ACTIVE_WS_KEY);
    }
  }, [activeWorkspaceId, isBootstrapping]);

  // Sync workspace if switched from desktop widget or another window
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    try {
      void listen<string>("teambin://workspace-changed", (event) => {
        if (event.payload && event.payload !== activeWorkspaceId) {
          setActiveWorkspaceId(event.payload);
        }
      }).then((fn) => {
        unlisten = fn;
      });
    } catch {
      // Ignored outside Tauri runtime
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === ACTIVE_WS_KEY && event.newValue && event.newValue !== activeWorkspaceId) {
        setActiveWorkspaceId(event.newValue);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      if (unlisten) unlisten();
      window.removeEventListener("storage", onStorage);
    };
  }, [activeWorkspaceId]);

  // My team per workspace (Settings → General). Kept with its workspace id so
  // switching workspaces never shows another workspace's team.
  const [myTeam, setMyTeamState] = useState<{ workspaceId: string; teamId: string | null } | null>(null);
  const setMyTeam = useCallback((workspaceId: string, teamId: string | null) => {
    setMyTeamState((curr) => (curr?.workspaceId === workspaceId && curr.teamId === teamId ? curr : { workspaceId, teamId }));
  }, []);
  const myTeamId = myTeam && myTeam.workspaceId === activeWorkspaceId ? myTeam.teamId : undefined;

  const loadWorkspaceData = useCallback(async (workspaceId: string) => {
    // Copies the workspace's synced working hours into the local cache. Errors
    // keep the cached schedule, which is what the app used before.
    void hydrateAnalyticsSettings(workspaceId).catch(() => undefined);
    try {
      const [
        nextTeams,
        nextPeople,
        nextChecklistTemplates,
        nextChecklistInstances,
        nextTemplates,
        nextTasks,
        nextTaskLabels,
        nextObservations,
        nextEvidence,
        nextJiraConnections,
        nextJiraIssues,
        nextTaskJiraLinks,
        nextKpiDefinitions,
        nextKpiSnapshots,
        nextReports,
        nextCalConnections,
        nextCalEvents,
        nextReviews,
        nextPreferences,
      ] = await Promise.all([
        listTeams(workspaceId),
        listPeople(workspaceId),
        listChecklistTemplates(workspaceId),
        listChecklistInstances(workspaceId),
        listTaskTemplates(workspaceId),
        listTasks(workspaceId),
        listTaskLabels(workspaceId),
        listObservations(workspaceId),
        listEvidence(workspaceId),
        listJiraConnections(workspaceId),
        listJiraIssues(workspaceId),
        listWorkspaceTaskJiraLinks(workspaceId),
        listKpiDefinitions(workspaceId),
        listKpiSnapshots(workspaceId),
        listReportSnapshots(workspaceId),
        listCalendarConnections(workspaceId),
        listCalendarEvents({ workspaceId }),
        listWorkspaceReviews(workspaceId),
        // Loaded with the teams so screens never apply My team to a stale list.
        getWorkspacePreferences(workspaceId).catch(() => ({ myTeamId: null })),
      ]);
      setTeams(nextTeams);
      setMyTeam(workspaceId, nextPreferences.myTeamId);
      setPeople(nextPeople);
      setChecklistTemplates(nextChecklistTemplates);
      setChecklistInstances(nextChecklistInstances);
      setTaskTemplates(nextTemplates);
      setTasks(nextTasks);
      setTaskLabels(nextTaskLabels);
      setObservations(nextObservations);
      setEvidence(nextEvidence);
      setReviews(nextReviews);
      setJiraConnections(nextJiraConnections);
      setJiraIssues(nextJiraIssues);
      setTaskJiraLinks(nextTaskJiraLinks);
      setKpiDefinitions(nextKpiDefinitions);
      setKpiSnapshots(nextKpiSnapshots);
      setReports(nextReports);
      setCalendarConnections(nextCalConnections);
      setCalendarEvents(nextCalEvents);
      setOperationError(null);
    } catch (reason) {
      const formatted = formatCommandError(reason);
      if (formatted.toLowerCase().includes("not found: workspace")) {
        localStorage.removeItem(ACTIVE_WS_KEY);
        setActiveWorkspaceId(null);
      } else {
        setOperationError(formatted);
      }
    }
  }, [setMyTeam]);

  const refreshCalendars = useCallback(async () => {
    if (!activeWorkspaceId) return;
    try {
      const [nextCalConnections, nextCalEvents] = await Promise.all([
        listCalendarConnections(activeWorkspaceId),
        listCalendarEvents({ workspaceId: activeWorkspaceId }),
      ]);
      setCalendarConnections(nextCalConnections);
      setCalendarEvents(nextCalEvents);
    } catch (reason) {
      setOperationError(formatCommandError(reason));
    }
  }, [activeWorkspaceId]);

  const loadGlobalMeta = useCallback(async () => {
    try {
      const [h, m, wsList, bList] = await Promise.all([
        healthCheck(),
        getMigrationStatus(),
        listWorkspaces(),
        listBackups(),
      ]);
      setHealth(h);
      setMigrationStatus(m);
      setWorkspaces(wsList);
      setBackups(bList);
      const savedId = localStorage.getItem(ACTIVE_WS_KEY);
      const validId =
        (savedId && wsList.some((w) => w.id === savedId) && savedId) ||
        wsList[0]?.id ||
        null;
      setActiveWorkspaceId(validId);
      if (!validId) {
        localStorage.removeItem(ACTIVE_WS_KEY);
      }
      setError(null);
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setIsBootstrapping(false);
    }
  }, []);

  useEffect(() => {
    void loadGlobalMeta();
  }, [loadGlobalMeta]);

  useEffect(() => {
    if (!activeWorkspaceId || !workspaces.some((w) => w.id === activeWorkspaceId)) {
      setTeams([]);
      setPeople([]);
      setChecklistTemplates([]);
      setChecklistInstances([]);
      setTaskTemplates([]);
      setTasks([]);
      setObservations([]);
      setEvidence([]);
      setReviews([]);
      setJiraConnections([]);
      setJiraIssues([]);
      setTaskJiraLinks([]);
      setKpiDefinitions([]);
      setKpiSnapshots([]);
      setReports([]);
      return;
    }
    void loadWorkspaceData(activeWorkspaceId);
  }, [activeWorkspaceId, workspaces, loadWorkspaceData]);

  // Live sync when desktop tray/HUD/widget windows or Hybrid Sync modify data.
  // Both events can arrive in bursts (one per synced page), and every reload
  // reads the whole workspace, so bursts are coalesced into a single reload.
  useEffect(() => {
    let unlistenLocal: (() => void) | undefined;
    let unlistenSync: (() => void) | undefined;
    const localReload = createCoalescedRunner(async () => {
      if (activeWorkspaceId) {
        await loadWorkspaceData(activeWorkspaceId);
      }
    });
    const syncReload = createCoalescedRunner(async () => {
      const nextWorkspaces = await listWorkspaces();
      setWorkspaces(nextWorkspaces);
      const targetId = activeWorkspaceId ?? nextWorkspaces[0]?.id ?? null;
      if (!activeWorkspaceId && targetId) {
        setActiveWorkspaceId(targetId);
      }
      if (targetId) {
        await loadWorkspaceData(targetId);
      }
    });
    try {
      void listen("teambin://data-changed", () => localReload.trigger()).then((fn) => {
        unlistenLocal = fn;
      });
      void listen("sync://updated", () => syncReload.trigger()).then((fn) => {
        unlistenSync = fn;
      });
    } catch {
      // Ignored outside Tauri runtime
    }
    return () => {
      localReload.dispose();
      syncReload.dispose();
      if (unlistenLocal) unlistenLocal();
      if (unlistenSync) unlistenSync();
    };
  }, [activeWorkspaceId, loadWorkspaceData]);

  return {
    myTeamId,
    setMyTeam,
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
  };
}
