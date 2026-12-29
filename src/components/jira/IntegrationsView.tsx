import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  createPerson,
  listTasks,
  openExternalUrl,
  type Person,
  type TaskInstance,
  type TaskLabel,
  type TaskTemplate,
  type Team,
} from "../../lib/tauri";
import {
  createJiraConnection,
  createTaskJiraLink,
  deleteJiraConnection,
  deleteTaskJiraLink,
  discoverJiraProjects,
  discoverJiraUsers,
  downloadJiraUserAvatar,
  importJiraIssue,
  listJiraIssues,
  listJiraBoards,
  listJiraBoardColumns,
  getJiraStatusMappingSettings,
  saveJiraStatusMappingSettings,
  listJiraProjects,
  listJiraSyncRuns,
  listJiraUsers,
  listWorkspaceTaskJiraLinks,
  mapJiraUser,
  searchJiraIssues,
  setJiraConnectionProject,
  syncJira,
  syncLinkedJiraTasks,
  testJiraConnection,
  updateJiraConnectionPat,
  updateJiraConnectionSettings,
  type JiraConnection,
  type JiraBoard,
  type JiraBoardColumn,
  type JiraExecutionStatus,
  type JiraStatusMapping,
  type JiraIssuePreview,
  type JiraIssueRecord,
  type JiraProject,
  type JiraSyncRun,
  type JiraUser,
  type TaskJiraLink,
} from "../../lib/tauri/jira";
import { formatCommandError, formatInWorkspaceTimezone } from "../../lib/format";
import { validateJiraBaseUrl } from "../../lib/validation";
import { classifyJiraStatus } from "../../lib/taskBoard";
import {
  getTasksAutoSyncMinutes,
  setTasksAutoSyncMinutes,
  setTasksAutoSyncPausedError,
} from "../../lib/taskSync";
import { isJiraUserInactive } from "../../lib/jiraUser";
import { JiraSettingsTab } from "./JiraSettingsTab";
import { JiraIssuesTab } from "./JiraIssuesTab";
import { JiraUsersTab } from "./JiraUsersTab";
import { JiraSyncRuns } from "./JiraSyncRuns";
import { JiraAddConnectionModal } from "./JiraAddConnectionModal";
import { JiraDeleteConnectionModal } from "./JiraDeleteConnectionModal";
import { JiraEditPatModal } from "./JiraEditPatModal";
import { JiraLinkTaskModal } from "./JiraLinkTaskModal";
import { JiraCollaboratorModal } from "./JiraCollaboratorModal";
import { intlLocale, useI18n } from "../../lib/i18n";
import { AssigneePicker } from "../shared/AssigneePicker";
import {
  CheckCircleIcon,
  CheckIcon,
  DownloadIcon,
  FilterIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
  ChevronUpIcon,
  ClockIcon,
  ExternalLinkIcon,
  EyeIcon,
  EyeOffIcon,
  FileTextIcon,
  HistoryIcon,
  JiraIcon,
  KeyIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  SlidersIcon,
  TrashIcon,
  UserPlusIcon,
  UsersIcon,
  XIcon,
} from "../shared/Icons";
import { getPersonDisplayName } from "../../lib/people";

function getPaginationItems(current: number, total: number): (number | "ellipsis")[] {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  if (current <= 4) {
    return [1, 2, 3, 4, 5, "ellipsis", total];
  }
  if (current >= total - 3) {
    return [1, "ellipsis", total - 4, total - 3, total - 2, total - 1, total];
  }
  return [1, "ellipsis", current - 1, current, current + 1, "ellipsis", total];
}

type IntegrationsViewProps = {
  workspaceId: string;
  workspaceName?: string;
  workspaceTimezone: string;
  connections: JiraConnection[];
  people: Person[];
  teams?: Team[];
  importedIssues: JiraIssueRecord[];
  tasks?: TaskInstance[];
  templates?: TaskTemplate[];
  taskJiraLinks?: TaskJiraLink[];
  taskLabels?: TaskLabel[];
  onConnectionCreated: (connection: JiraConnection) => void;
  onConnectionDeleted: (connectionId: string) => void;
  onConnectionUpdated?: (connection: JiraConnection) => void;
  onPersonCreated?: (person: Person) => void;
  onIssuesChanged: (issues: JiraIssueRecord[]) => void;
  onTasksChanged?: (tasks: TaskInstance[]) => void;
  onTaskJiraLinksChanged?: (links: TaskJiraLink[]) => void;
  onTaskJiraLinkCreated?: (link: TaskJiraLink) => void;
  onTaskJiraLinkDeleted?: (linkId: string) => void;
  onCreateTaskFromIssue?: (issue: JiraIssueRecord) => void;
};

type ActiveTab = "issues" | "users" | "runs" | "settings";

export function IntegrationsView({
  workspaceId,
  workspaceName,
  workspaceTimezone,
  connections,
  people,
  teams = [],
  importedIssues,
  tasks = [],
  templates = [],
  taskJiraLinks = [],
  taskLabels = [],
  onConnectionCreated,
  onConnectionDeleted,
  onConnectionUpdated,
  onPersonCreated,
  onIssuesChanged,
  onTasksChanged,
  onTaskJiraLinksChanged,
  onTaskJiraLinkCreated,
  onTaskJiraLinkDeleted,
  onCreateTaskFromIssue,
}: IntegrationsViewProps) {
  const { locale, calendarSystem, dir, t } = useI18n();
  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );

  // Active connection selection
  const [selectedConnectionId, setSelectedConnectionId] = useState<string>(
    connections[0]?.id ?? "",
  );

  // Tab State
  const [activeTab, setActiveTab] = useState<ActiveTab>("issues");
  const [issueFiltersOpen, setIssueFiltersOpen] = useState(false);
  const [jqlOpen, setJqlOpen] = useState(false);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalName, setModalName] = useState("");
  const [modalBaseUrl, setModalBaseUrl] = useState("");
  const [modalPat, setModalPat] = useState("");
  const [showPat, setShowPat] = useState(false);
  const [modalSubmitting, setModalSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Delete Confirmation Modal State
  const [connectionToDelete, setConnectionToDelete] = useState<JiraConnection | null>(null);
  const [isDeletingConnection, setIsDeletingConnection] = useState(false);

  // Add Collaborator from Jira Modal State
  const [collaboratorTargetUser, setCollaboratorTargetUser] = useState<JiraUser | null>(null);
  const [collabFirstName, setCollabFirstName] = useState("");
  const [collabLastName, setCollabLastName] = useState("");
  const [collabEmail, setCollabEmail] = useState("");
  const [collabTeamId, setCollabTeamId] = useState("");
  const [collabRole, setCollabRole] = useState("");
  const [collabAvatarUrl, setCollabAvatarUrl] = useState<string | null>(null);
  const [isLoadingCollabAvatar, setIsLoadingCollabAvatar] = useState(false);
  const [isCreatingCollaborator, setIsCreatingCollaborator] = useState(false);
  const [collaboratorError, setCollaboratorError] = useState<string | null>(null);

  // Action Loading States
  const [testingId, setTestingId] = useState<string | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [discoveringProjectsId, setDiscoveringProjectsId] = useState<string | null>(null);
  const [discoveringUsers, setDiscoveringUsers] = useState(false);
  const [linkingProject, setLinkingProject] = useState(false);

  // Connection Data
  const [projects, setProjects] = useState<JiraProject[]>([]);
  const [jiraUsers, setJiraUsers] = useState<JiraUser[]>([]);
  const [syncRuns, setSyncRuns] = useState<JiraSyncRun[]>([]);
  const [connectionTestStatus, setConnectionTestStatus] = useState<Record<string, string>>({});
  const [userSearchQuery, setUserSearchQuery] = useState("");
  const [autoMatching, setAutoMatching] = useState(false);

  // Jira board columns and explicit Jira -> TeamBin task status mapping.
  const [jiraBoards, setJiraBoards] = useState<JiraBoard[]>([]);
  const [jiraBoardColumns, setJiraBoardColumns] = useState<JiraBoardColumn[]>([]);
  const [jiraStatusMappings, setJiraStatusMappings] = useState<JiraStatusMapping[]>([]);
  const [selectedJiraBoardId, setSelectedJiraBoardId] = useState("");
  const [selectedJiraBoardName, setSelectedJiraBoardName] = useState("");
  const [loadingJiraBoards, setLoadingJiraBoards] = useState(false);
  const [loadingJiraBoardColumns, setLoadingJiraBoardColumns] = useState(false);
  const [savingJiraStatusMappings, setSavingJiraStatusMappings] = useState(false);
  const jiraColumnByStatusId = useMemo(() => {
    const result = new Map<string, string>();
    jiraBoardColumns.forEach((column) => {
      column.statuses.forEach((status) => result.set(status.id, column.name));
    });
    return result;
  }, [jiraBoardColumns]);

  // Task Linking Modal State
  const [linkingIssue, setLinkingIssue] = useState<JiraIssueRecord | null>(null);
  const [isLinkingTask, setIsLinkingTask] = useState(false);
  const [tasksAutoSyncInterval, setTasksAutoSyncInterval] = useState<number>(() =>
    getTasksAutoSyncMinutes(),
  );

  function handleTasksAutoSyncChange(minutes: number) {
    setTasksAutoSyncInterval(minutes);
    setTasksAutoSyncMinutes(minutes);
  }

  // Search & Issue Inspection
  const [jql, setJql] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<JiraIssuePreview[]>([]);

  // Messages
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Keep selected connection valid
  useEffect(() => {
    if (!selectedConnectionId && connections.length > 0) {
      setSelectedConnectionId(connections[0].id);
    } else if (selectedConnectionId && !connections.some((c) => c.id === selectedConnectionId)) {
      setSelectedConnectionId(connections[0]?.id ?? "");
    }
  }, [connections, selectedConnectionId]);

  // Load projects, users, and sync runs when selected connection changes
  useEffect(() => {
    if (!selectedConnectionId) {
      setProjects([]);
      setJiraUsers([]);
      setSyncRuns([]);
      return;
    }

    let isMounted = true;
    Promise.all([
      listJiraProjects(workspaceId, selectedConnectionId),
      listJiraUsers(workspaceId, selectedConnectionId),
      listJiraSyncRuns(workspaceId, selectedConnectionId),
    ])
      .then(async ([p, u, runs]) => {
        if (!isMounted) return;
        setProjects(p);
        setJiraUsers(u);
        setSyncRuns(runs);

        // Auto-discover projects in background on initial load if none exist locally
        let activeProjList = p;
        if (p.length === 0) {
          try {
            const discovered = await discoverJiraProjects(workspaceId, selectedConnectionId);
            if (isMounted && discovered.length > 0) {
              setProjects(discovered);
              activeProjList = discovered;
            }
          } catch {
            // Ignore offline or auth issues during background auto-discovery
          }
        }

        // Auto-discover users in background if none exist and a project key is available
        const currentConn = connections.find((c) => c.id === selectedConnectionId);
        const targetKey = currentConn?.selectedProjectKey || activeProjList[0]?.projectKey;
        if (u.length === 0 && targetKey) {
          try {
            const discoveredUsers = await discoverJiraUsers(
              workspaceId,
              selectedConnectionId,
              targetKey,
            );
            if (isMounted && discoveredUsers.length > 0) {
              setJiraUsers(discoveredUsers);
            }
          } catch {
            // Ignore offline or auth issues during background auto-discovery
          }
        }
      })
      .catch((err) => {
        if (isMounted) setError(formatCommandError(err));
      });

    return () => {
      isMounted = false;
    };
  }, [workspaceId, selectedConnectionId, connections]);

  useEffect(() => {
    if (!selectedConnectionId) {
      setJiraBoards([]);
      setJiraBoardColumns([]);
      setJiraStatusMappings([]);
      setSelectedJiraBoardId("");
      setSelectedJiraBoardName("");
      return;
    }
    let mounted = true;
    getJiraStatusMappingSettings(workspaceId, selectedConnectionId)
      .then((settings) => {
        if (!mounted) return;
        setJiraStatusMappings(settings.mappings);
        setSelectedJiraBoardId(settings.boardId ?? "");
        setSelectedJiraBoardName(settings.boardName ?? "");
      })
      .catch(() => {
        if (mounted) {
          setJiraStatusMappings([]);
          setSelectedJiraBoardId("");
          setSelectedJiraBoardName("");
        }
      });
    return () => {
      mounted = false;
    };
  }, [workspaceId, selectedConnectionId]);

  // Handle escape to close modals
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (isModalOpen && !modalSubmitting) {
          setIsModalOpen(false);
        }
        if (connectionToDelete && !isDeletingConnection) {
          setConnectionToDelete(null);
        }
        if (collaboratorTargetUser && !isCreatingCollaborator) {
          setCollaboratorTargetUser(null);
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    isModalOpen,
    modalSubmitting,
    connectionToDelete,
    isDeletingConnection,
    collaboratorTargetUser,
    isCreatingCollaborator,
  ]);

  const activeConnection = connections.find((c) => c.id === selectedConnectionId) ?? null;

  // Jira Issue Creation Settings
  const [creationIssueType, setCreationIssueType] = useState(
    activeConnection?.defaultIssueType || "Task",
  );
  const [creationLabels, setCreationLabels] = useState(
    activeConnection?.defaultLabels ?? "",
  );
  const [creationTargetStatus, setCreationTargetStatus] = useState(
    activeConnection?.defaultTargetStatus || "ready to develop",
  );
  const [isSavingCreationSettings, setIsSavingCreationSettings] = useState(false);
  const [creationSettingsSuccess, setCreationSettingsSuccess] = useState(false);

  useEffect(() => {
    if (activeConnection) {
      setCreationIssueType(activeConnection.defaultIssueType || "Task");
      setCreationLabels(activeConnection.defaultLabels ?? "");
      setCreationTargetStatus(activeConnection.defaultTargetStatus || "ready to develop");
      setCreationSettingsSuccess(false);
    }
  }, [
    activeConnection?.id,
    activeConnection?.defaultIssueType,
    activeConnection?.defaultLabels,
    activeConnection?.defaultTargetStatus,
  ]);

  async function handleSaveCreationSettings(data?: { issueType: string; labels: string; targetStatus: string }) {
    if (!activeConnection) return;
    const issueType = data?.issueType ?? creationIssueType;
    const labels = data?.labels ?? creationLabels;
    const targetStatus = data?.targetStatus ?? creationTargetStatus;
    setIsSavingCreationSettings(true);
    setError(null);
    setCreationSettingsSuccess(false);
    try {
      const updated = await updateJiraConnectionSettings({
        workspaceId,
        connectionId: activeConnection.id,
        defaultIssueType: issueType.trim() || "Task",
        defaultLabels: labels.trim(),
        defaultTargetStatus: targetStatus.trim() || "ready to develop",
      });
      if (onConnectionUpdated) {
        onConnectionUpdated(updated);
      }
      setCreationSettingsSuccess(true);
      setTimeout(() => setCreationSettingsSuccess(false), 3000);
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setIsSavingCreationSettings(false);
    }
  }

  // Jira PAT Token Update State
  const [isEditPatModalOpen, setIsEditPatModalOpen] = useState(false);
  const [editPatValue, setEditPatValue] = useState("");
  const [showEditPat, setShowEditPat] = useState(false);
  const [isUpdatingPat, setIsUpdatingPat] = useState(false);

  async function handleUpdatePat(pat: string) {
    if (!activeConnection || !pat.trim() || isUpdatingPat) return;
    setIsUpdatingPat(true);
    setError(null);
    try {
      const updated = await updateJiraConnectionPat(
        workspaceId,
        activeConnection.id,
        pat.trim(),
      );
      if (onConnectionUpdated) {
        onConnectionUpdated(updated);
      }
      setFeedback(t(($) => $.integrations.editPatSuccess));
      setIsEditPatModalOpen(false);
      // Test connection to give immediate feedback
      void handleTest(updated);
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setIsUpdatingPat(false);
    }
  }

  // Find linked project record if any
  const linkedProjectRecord = projects.find(
    (p) => p.projectKey === activeConnection?.selectedProjectKey,
  );

  function openAddModal() {
    setModalName("");
    setModalBaseUrl("");
    setModalPat("");
    setShowPat(false);
    setModalError(null);
    setIsModalOpen(true);
  }

  async function handleCreateConnection(data: { name: string; baseUrl: string; pat: string }) {
    const urlErr = validateJiraBaseUrl(data.baseUrl);
    if (urlErr) {
      setModalError(t(($) => $.validation[urlErr]));
      return;
    }
    setModalError(null);
    setModalSubmitting(true);
    try {
      const created = await createJiraConnection(
        workspaceId,
        data.name.trim(),
        data.baseUrl.trim(),
        data.pat.trim(),
      );
      onConnectionCreated(created);
      setSelectedConnectionId(created.id);
      setIsModalOpen(false);
      setFeedback(t(($) => $.integrations.settingsSavedSuccess));

      // Automatically attempt project discovery for convenience
      try {
        const foundProjects = await discoverJiraProjects(workspaceId, created.id);
        setProjects(foundProjects);
      } catch {
        // user can discover manually later
      }
    } catch (err) {
      setModalError(formatCommandError(err));
    } finally {
      setModalSubmitting(false);
    }
  }

  async function executeDeleteConnection(conn: JiraConnection) {
    setIsDeletingConnection(true);
    setError(null);
    try {
      await deleteJiraConnection(workspaceId, conn.id);

      // Clean local connection-related states
      setProjects([]);
      setJiraUsers([]);
      setSyncRuns([]);
      setSearchResults([]);

      // Notify parent to remove connection, cached issues, and task jira links
      onConnectionDeleted(conn.id);

      // Switch to next available connection if one exists
      const remaining = connections.filter((c) => c.id !== conn.id);
      setSelectedConnectionId(remaining[0]?.id ?? "");

      setConnectionToDelete(null);
      setFeedback(t(($) => $.integrations.deleteSuccess));
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setIsDeletingConnection(false);
    }
  }

  async function handleTest(conn: JiraConnection) {
    setError(null);
    setTestingId(conn.id);
    try {
      const res = await testJiraConnection(workspaceId, conn.id);
      const name = res.displayName ?? "Jira user";
      setConnectionTestStatus((prev) => ({ ...prev, [conn.id]: "ok" }));
      setFeedback(t(($) => $.integrations.testSuccess, { name }));
    } catch (err) {
      setConnectionTestStatus((prev) => ({ ...prev, [conn.id]: "error" }));
      setError(formatCommandError(err));
    } finally {
      setTestingId(null);
    }
  }

  async function handleDiscoverProjects(conn: JiraConnection) {
    setError(null);
    setDiscoveringProjectsId(conn.id);
    try {
      const next = await discoverJiraProjects(workspaceId, conn.id);
      setProjects(next);
      setFeedback(t(($) => $.integrations.discoveredProjectsCount, { count: next.length }));
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setDiscoveringProjectsId(null);
    }
  }

  async function handleLoadJiraBoards() {
    if (!activeConnection) return;
    setLoadingJiraBoards(true);
    setError(null);
    try {
      const boards = await listJiraBoards(workspaceId, activeConnection.id);
      setJiraBoards(boards);
      if (boards.length === 0) setFeedback(t(($) => $.integrations.noJiraBoardsFound));
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setLoadingJiraBoards(false);
    }
  }

  async function handleLoadJiraBoardColumns(boardId: string) {
    if (!activeConnection || !boardId) {
      setJiraBoardColumns([]);
      return;
    }
    const board = jiraBoards.find((item) => item.id === boardId);
    setSelectedJiraBoardId(boardId);
    setSelectedJiraBoardName(board?.name ?? "");
    setLoadingJiraBoardColumns(true);
    setError(null);
    try {
      const columns = await listJiraBoardColumns(workspaceId, activeConnection.id, boardId);
      setJiraBoardColumns(columns);
      const existingById = new Map(jiraStatusMappings.map((mapping) => [mapping.jiraStatusId, mapping]));
      const discovered = columns.flatMap((column) =>
        column.statuses.map((status) =>
          existingById.has(status.id)
            ? { ...existingById.get(status.id)!, jiraStatusName: status.name }
            : {
            id: `new-${status.id}`,
            connectionId: activeConnection.id,
            jiraStatusId: status.id,
            jiraStatusName: status.name,
            executionStatus: "pending" as JiraExecutionStatus,
            createdAt: "",
            updatedAt: "",
          },
        ),
      );
      setJiraStatusMappings(discovered);
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setLoadingJiraBoardColumns(false);
    }
  }

  async function handleSaveJiraStatusMappings() {
    if (!activeConnection) return;
    setSavingJiraStatusMappings(true);
    setError(null);
    try {
      const settings = await saveJiraStatusMappingSettings({
        workspaceId,
        connectionId: activeConnection.id,
        boardId: selectedJiraBoardId || null,
        boardName: selectedJiraBoardName || null,
        mappings: jiraStatusMappings.map(({ jiraStatusId, jiraStatusName, executionStatus }) => ({
          jiraStatusId,
          jiraStatusName,
          executionStatus,
        })),
      });
      setJiraStatusMappings(settings.mappings);
      setFeedback(t(($) => $.integrations.jiraStatusMappingSaved));
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setSavingJiraStatusMappings(false);
    }
  }

  async function handleSelectProject(projectKey: string) {
    if (!activeConnection) return;
    setError(null);
    setLinkingProject(true);
    try {
      const keyOrNull = projectKey.trim() ? projectKey.trim() : null;
      const updated = await setJiraConnectionProject(workspaceId, activeConnection.id, keyOrNull);
      if (onConnectionUpdated) {
        onConnectionUpdated(updated);
      }
      if (keyOrNull) {
        const pObj = projects.find((p) => p.projectKey === keyOrNull);
        setFeedback(t(($) => $.integrations.projectLinkedSuccess, { key: keyOrNull, name: pObj?.name ?? keyOrNull }));
        // Also auto-discover users for this linked project
        try {
          const users = await discoverJiraUsers(workspaceId, activeConnection.id, keyOrNull);
          setJiraUsers(users);
        } catch {
          // ignore
        }
      } else {
        setFeedback(t(($) => $.integrations.projectUnlinkedSuccess));
      }
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setLinkingProject(false);
    }
  }

  async function handleDiscoverUsers() {
    if (!activeConnection) return;
    const targetKey = activeConnection.selectedProjectKey || projects[0]?.projectKey;
    if (!targetKey) {
      setError(t(($) => $.integrations.needDiscoverProjects));
      return;
    }
    setError(null);
    setDiscoveringUsers(true);
    try {
      const users = await discoverJiraUsers(workspaceId, activeConnection.id, targetKey);
      setJiraUsers(users);
      setFeedback(t(($) => $.integrations.usersDiscoveredCount, { n: users.length, key: targetKey }));
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setDiscoveringUsers(false);
    }
  }

  async function handleAutoMatchUsersByEmail() {
    if (!activeConnection) return;
    setError(null);
    setAutoMatching(true);
    let matchedCount = 0;
    try {
      // Build a map of lowercase person email -> personId
      const personByEmail = new Map<string, string>();
      for (const p of people) {
        if (p.email && p.email.trim()) {
          personByEmail.set(p.email.trim().toLowerCase(), p.id);
        }
      }

      const updatedUsers = [...jiraUsers];
      for (let i = 0; i < updatedUsers.length; i++) {
        const u = updatedUsers[i];
        if (isJiraUserInactive(u)) continue;
        if (!u.personId && u.email && u.email.trim()) {
          const matchedPersonId = personByEmail.get(u.email.trim().toLowerCase());
          if (matchedPersonId) {
            try {
              const res = await mapJiraUser(
                workspaceId,
                activeConnection.id,
                u.id,
                matchedPersonId,
              );
              updatedUsers[i] = res;
              matchedCount++;
            } catch (err) {
              console.warn("Failed to auto-map user", u.id, err);
            }
          }
        }
      }

      if (matchedCount > 0) {
        setJiraUsers(updatedUsers);
        setFeedback(t(($) => $.integrations.autoMatchedCount, { n: matchedCount }));
      } else {
        setFeedback(
          t(($) => $.integrations.noNewUsersMatchedBy),
        );
      }
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setAutoMatching(false);
    }
  }

  const activeJiraUsers = useMemo(() => {
    return jiraUsers.filter((u) => !isJiraUserInactive(u));
  }, [jiraUsers]);

  const filteredJiraUsers = useMemo(() => {
    const q = userSearchQuery.trim().toLowerCase();
    if (!q) return activeJiraUsers;
    return activeJiraUsers.filter((u) => {
      const nameMatch = (u.displayName || "").toLowerCase().includes(q);
      const emailMatch = (u.email || "").toLowerCase().includes(q);
      const userMatch = (u.jiraUsername || "").toLowerCase().includes(q);
      const accMatch = (u.jiraAccountId || "").toLowerCase().includes(q);
      return nameMatch || emailMatch || userMatch || accMatch;
    });
  }, [activeJiraUsers, userSearchQuery]);

  const personByLowerEmail = useMemo(() => {
    const map = new Map<string, Person>();
    for (const p of people) {
      if (p.email && p.email.trim()) {
        map.set(p.email.trim().toLowerCase(), p);
      }
    }
    return map;
  }, [people]);

  async function handleMapUser(jiraUserId: string, personId: string) {
    if (!activeConnection) return;
    setError(null);
    try {
      const updated = await mapJiraUser(
        workspaceId,
        activeConnection.id,
        jiraUserId,
        personId || null,
      );
      setJiraUsers((curr) => curr.map((u) => (u.id === updated.id ? updated : u)));
      setFeedback(t(($) => $.integrations.userMappedSuccess));
    } catch (err) {
      setError(formatCommandError(err));
    }
  }

  function openAddCollaboratorModal(ju: JiraUser) {
    setCollaboratorTargetUser(ju);
    setCollaboratorError(null);
    const rawName = (ju.displayName || "").trim();

    // Parse first and last name
    const parts = rawName.split(/\s+/).filter(Boolean);
    if (parts.length > 1) {
      setCollabFirstName(parts[0]);
      setCollabLastName(parts.slice(1).join(" "));
    } else if (parts.length === 1) {
      setCollabFirstName(parts[0]);
      setCollabLastName("");
    } else {
      setCollabFirstName("");
      setCollabLastName("");
    }

    setCollabEmail(ju.email ?? "");
    setCollabTeamId("");
    setCollabRole("");

    // Initialize or download avatar from Jira
    if (ju.avatarUrl && ju.avatarUrl.startsWith("data:image/")) {
      setCollabAvatarUrl(ju.avatarUrl);
      setIsLoadingCollabAvatar(false);
    } else {
      setCollabAvatarUrl(null);
      if (activeConnection) {
        setIsLoadingCollabAvatar(true);
        downloadJiraUserAvatar(workspaceId, activeConnection.id, ju.id)
          .then((avatar) => {
            if (avatar) {
              setCollabAvatarUrl(avatar);
              setJiraUsers((curr) =>
                curr.map((u) => (u.id === ju.id ? { ...u, avatarUrl: avatar } : u)),
              );
            }
          })
          .catch((err) => {
            console.warn("Failed to pre-load Jira avatar:", err);
          })
          .finally(() => {
            setIsLoadingCollabAvatar(false);
          });
      }
    }
  }

  async function handleCreateCollaborator(data: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    dateOfBirth: string;
    teamId: string;
    role: string;
  }) {
    if (!collaboratorTargetUser || !activeConnection) return;
    if (!data.firstName.trim() && !data.lastName.trim()) {
      setCollaboratorError(t(($) => $.team.nameRequiredError));
      return;
    }

    setIsCreatingCollaborator(true);
    setCollaboratorError(null);
    try {
      // Ensure we have the avatar from Jira (either pre-loaded or download now)
      let avatarToSave = collabAvatarUrl;
      if (!avatarToSave && activeConnection) {
        try {
          avatarToSave = await downloadJiraUserAvatar(
            workspaceId,
            activeConnection.id,
            collaboratorTargetUser.id,
          );
        } catch (avatarErr) {
          console.warn("Failed to download Jira avatar during creation:", avatarErr);
        }
      }

      const created = await createPerson({
        workspaceId,
        firstName: data.firstName.trim() || null,
        lastName: data.lastName.trim() || null,
        email: data.email.trim() || null,
        phone: data.phone.trim() || null,
        dateOfBirth: data.dateOfBirth.trim() || null,
        teamId: data.teamId ? data.teamId : null,
        role: data.role.trim() || null,
        avatarUrl: avatarToSave || null,
      });

      // Notify parent app
      onPersonCreated?.(created);

      // Automatically map this Jira user to newly created collaborator
      const mapped = await mapJiraUser(
        workspaceId,
        activeConnection.id,
        collaboratorTargetUser.id,
        created.id,
      );

      const finalMapped = avatarToSave ? { ...mapped, avatarUrl: avatarToSave } : mapped;
      setJiraUsers((curr) => curr.map((u) => (u.id === finalMapped.id ? finalMapped : u)));
      setFeedback(t(($) => $.integrations.collaboratorCreatedSuccess, { name: getPersonDisplayName(created) }));
      setCollaboratorTargetUser(null);
    } catch (err) {
      setCollaboratorError(formatCommandError(err));
    } finally {
      setIsCreatingCollaborator(false);
    }
  }

  async function handleSync(customJql?: string) {
    if (!activeConnection) return;
    setError(null);
    setSyncingId(activeConnection.id);
    try {
      const query = typeof customJql === "string" ? customJql.trim() : "";
      const run = await syncJira(workspaceId, activeConnection.id, query);
      const [runs, issues, users] = await Promise.all([
        listJiraSyncRuns(workspaceId, activeConnection.id),
        listJiraIssues(workspaceId, null),
        listJiraUsers(workspaceId, activeConnection.id),
      ]);
      setSyncRuns(runs);
      onIssuesChanged(issues);
      setJiraUsers(users);
      if (onTasksChanged) {
        try {
          const freshTasks = await listTasks(workspaceId);
          onTasksChanged(freshTasks);
        } catch {
          // ignore task refresh error
        }
      }
      if (run.status === "succeeded") {
        setFeedback(t(($) => $.integrations.syncSuccess, { imp: run.importedCount, upd: run.updatedCount }));
        // A finished run still notes the issues whose history was missing.
        if (run.errorSummary) setError(run.errorSummary);
      } else {
        setError(t(($) => $.integrations.syncFailed, { err: run.errorSummary ?? "Unknown error" }));
      }
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setSyncingId(null);
    }
  }

  const [isSyncingLinkedTasks, setIsSyncingLinkedTasks] = useState(false);
  const [showConnectionSettings, setShowConnectionSettings] = useState(false);

  async function handleSyncLinkedTasks() {
    if (isSyncingLinkedTasks) return;
    setIsSyncingLinkedTasks(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await syncLinkedJiraTasks(workspaceId);
      setTasksAutoSyncPausedError(null);
      onIssuesChanged(res.issues);
      if (onTasksChanged) onTasksChanged(res.tasks);
      if (onTaskJiraLinksChanged) onTaskJiraLinksChanged(res.links);
      if (res.updatedTasksCount > 0) {
        setFeedback(t(($) => $.integrations.syncLinkedTasksSuccess, { taskCount: res.updatedTasksCount, issueCount: res.updatedIssuesCount }));
      } else if (res.updatedIssuesCount > 0) {
        setFeedback(t(($) => $.integrations.syncLinkedTasksUpToDate));
      } else {
        setFeedback(t(($) => $.integrations.noLinkedTasksToSync));
      }
      if (res.historyFailedKeys.length > 0) {
        setError(
          t(($) => $.integrations.syncHistoryUnavailable, { keys: res.historyFailedKeys.join(", ") }),
        );
      }
    } catch (err) {
      const message = formatCommandError(err);
      setTasksAutoSyncPausedError(message);
      setError(message);
    } finally {
      setIsSyncingLinkedTasks(false);
    }
  }

  async function handleSearch(e?: FormEvent) {
    if (e) e.preventDefault();
    if (!activeConnection || !jql.trim()) return;
    setError(null);
    setIsSearching(true);
    try {
      const found = await searchJiraIssues(workspaceId, activeConnection.id, jql.trim(), 0, 50);
      setSearchResults(found);
      setFeedback(t(($) => $.integrations.foundIssuesCount, { count: found.length }));
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setIsSearching(false);
    }
  }

  async function handleImportOrRefresh(issueKey: string) {
    if (!activeConnection) return;
    setError(null);
    try {
      await importJiraIssue(workspaceId, activeConnection.id, issueKey);
      const updated = await listJiraIssues(workspaceId, null);
      onIssuesChanged(updated);
      if (onTasksChanged) {
        try {
          const freshTasks = await listTasks(workspaceId);
          onTasksChanged(freshTasks);
        } catch {
          // ignore task refresh error
        }
      }
      setFeedback(
        t(($) => $.integrations.issueUpdatedSuccessfully, { issueKey }),
      );
    } catch (err) {
      setError(formatCommandError(err));
    }
  }

  async function handleLinkIssueToTask(taskId: string, note: string) {
    if (!linkingIssue || !taskId || isLinkingTask) return;
    setIsLinkingTask(true);
    try {
      const link = await createTaskJiraLink(
        workspaceId,
        taskId,
        linkingIssue.id,
        note.trim() || undefined,
      );
      // Immediately reflect link creation and close modal
      onTaskJiraLinkCreated?.(link);
      setLinkingIssue(null);
      setFeedback(t(($) => $.integrations.taskLinkedSuccess));

      // Fetch fresh state across links, tasks, and issues
      try {
        const [freshLinks, freshTasks, freshIssues] = await Promise.all([
          listWorkspaceTaskJiraLinks(workspaceId),
          listTasks(workspaceId),
          listJiraIssues(workspaceId, null),
        ]);
        onTaskJiraLinksChanged?.(freshLinks);
        onTasksChanged?.(freshTasks);
        onIssuesChanged?.(freshIssues);
      } catch {
        // fallback to created link
      }
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setIsLinkingTask(false);
    }
  }

  async function handleRemoveTaskLink(linkId: string) {
    try {
      await deleteTaskJiraLink(workspaceId, linkId);
      // Immediately reflect link deletion
      onTaskJiraLinkDeleted?.(linkId);
      setFeedback(t(($) => $.integrations.taskLinkRemovedSuccessfully));

      // Fetch fresh state across links, tasks, and issues
      try {
        const [freshLinks, freshTasks, freshIssues] = await Promise.all([
          listWorkspaceTaskJiraLinks(workspaceId),
          listTasks(workspaceId),
          listJiraIssues(workspaceId, null),
        ]);
        onTaskJiraLinksChanged?.(freshLinks);
        onTasksChanged?.(freshTasks);
        onIssuesChanged?.(freshIssues);
      } catch {
        // fallback
      }
    } catch (err) {
      setError(formatCommandError(err));
    }
  }

  const lastRun = syncRuns[0] ?? null;
  const linkedIssueKeys = new Set(taskJiraLinks.map((link) => link.issueKey));
  const summaryParts: string[] = [
    t(($) => $.integrations.summaryIssues, { count: importedIssues.length }),
    t(($) => $.integrations.summaryLinked, { count: linkedIssueKeys.size }),
  ];
  if (lastRun) {
    const when = formatInWorkspaceTimezone(lastRun.startedAt, workspaceTimezone, locale, calendarSystem);
    summaryParts.push(
      lastRun.status === "failed"
        ? t(($) => $.integrations.summaryLastSyncFailed, { when })
        : t(($) => $.integrations.summaryLastSync, { when }),
    );
  }
  const isSyncing = activeConnection ? syncingId === activeConnection.id : false;
  const tabs = [
    { id: "issues", label: t(($) => $.integrations.tabIssuesShort), count: importedIssues.length },
    { id: "users", label: t(($) => $.integrations.tabUsersShort), count: activeJiraUsers.length },
    { id: "runs", label: t(($) => $.integrations.tabSyncRunsShort), count: syncRuns.length },
    { id: "settings", label: t(($) => $.integrations.tabSettings) },
  ] as const satisfies ReadonlyArray<{ id: ActiveTab; label: string; count?: number }>;

  function handleTabKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    const forward = dir === "rtl" ? "ArrowLeft" : "ArrowRight";
    const backward = dir === "rtl" ? "ArrowRight" : "ArrowLeft";
    let next: number | null = null;
    if (event.key === forward) next = (index + 1) % tabs.length;
    else if (event.key === backward) next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    if (next === null) return;
    event.preventDefault();
    setActiveTab(tabs[next].id);
    document.getElementById(`jira-tab-${tabs[next].id}`)?.focus();
  }

  const syncAllLabel = isSyncing ? t(($) => $.common.syncingEllipsis) : t(($) => $.integrations.syncAll);

  return (
    <section className="daily-stage task-board-stage jira-stage" aria-labelledby="jira-heading">
      <header className="task-board-header">
        <div className="task-board-heading">
          <div className="task-board-eyebrow">
            <span className="task-board-workspace-dot" aria-hidden="true" />
            <span>{t(($) => $.nav.workspaceEyebrow)}</span>
            {workspaceName && (
              <>
                <span className="task-board-eyebrow-separator" aria-hidden="true">
                  ·
                </span>
                <span className="task-board-workspace-name">{workspaceName}</span>
              </>
            )}
          </div>
          <div className="task-board-title-row">
            <h1 id="jira-heading">{t(($) => $.integrations.pageTitle)}</h1>
          </div>
          <p className="task-board-subtitle">
            {activeConnection ? summaryParts.join(" · ") : t(($) => $.integrations.subtitle)}
          </p>
        </div>
      </header>

      <div className={`today-board-card ${activeConnection ? "has-notch" : ""}`}>
        {connections.length === 0 || !activeConnection ? (
          <div className="task-board-empty empty-calm jira-empty">
            <p>{t(($) => $.integrations.emptyTitle)}</p>
            <p className="muted">{t(($) => $.integrations.emptyDesc)}</p>
            <button type="button" className="btn-cta" onClick={openAddModal}>
              <span className="btn-cta-icon" aria-hidden="true"><PlusIcon size={16} /></span>
              <span className="btn-cta-label">{t(($) => $.integrations.emptyAction)}</span>
            </button>
          </div>
        ) : (
          <>
            <div className="task-board-toolbar">
              <div className="task-board-rail" role="tablist" aria-label={t(($) => $.integrations.tabsAria)}>
                {tabs.map((tab, index) => {
                  const selected = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      id={`jira-tab-${tab.id}`}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      aria-controls="jira-main-panel"
                      tabIndex={selected ? 0 : -1}
                      className={`task-board-stage-tab ${selected ? "active" : ""}`}
                      onClick={() => setActiveTab(tab.id)}
                      onKeyDown={(event) => handleTabKeyDown(event, index)}
                    >
                      <span className="task-board-stage-label">{tab.label}</span>
                      {"count" in tab && <span className="task-board-stage-count">{numFmt.format(tab.count)}</span>}
                    </button>
                  );
                })}
              </div>

              <div className="task-board-list-actions">
                <button
                  type="button"
                  className="btn-cta"
                  aria-label={syncAllLabel}
                  onClick={() => void handleSync("")}
                  disabled={isSyncing}
                >
                  <span className="btn-cta-icon" aria-hidden="true">
                    <RefreshIcon size={16} className={isSyncing ? "spin" : ""} />
                  </span>
                  <span className="btn-cta-label">{syncAllLabel}</span>
                </button>
                {connections.length > 1 && (
                  <select
                    className="quiet-select jira-connection-select"
                    value={selectedConnectionId}
                    onChange={(e) => setSelectedConnectionId(e.target.value)}
                    aria-label={t(($) => $.integrations.connectionSwitchAria)}
                  >
                    {connections.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                )}
                {activeTab === "issues" && (
                  <>
                    <button
                      type="button"
                      className={`task-board-icon-btn ${issueFiltersOpen ? "active" : ""}`}
                      aria-expanded={issueFiltersOpen}
                      aria-controls="jira-filter-drawer"
                      aria-label={t(($) => $.common.filters)}
                      title={t(($) => $.common.filters)}
                      onClick={() => setIssueFiltersOpen((open) => !open)}
                    >
                      <FilterIcon size={16} />
                    </button>
                    <button
                      type="button"
                      className={`task-board-icon-btn ${jqlOpen ? "active" : ""}`}
                      aria-expanded={jqlOpen}
                      aria-label={t(($) => $.integrations.importWithJql)}
                      title={t(($) => $.integrations.importWithJql)}
                      onClick={() => setJqlOpen((open) => !open)}
                    >
                      <DownloadIcon size={16} />
                    </button>
                  </>
                )}
                {taskJiraLinks.length > 0 && (
                  <button
                    type="button"
                    className="task-board-icon-btn"
                    onClick={() => void handleSyncLinkedTasks()}
                    disabled={isSyncingLinkedTasks}
                    aria-label={t(($) => $.integrations.syncLinkedTasksBtn)}
                    title={t(($) => $.integrations.syncLinkedTasksTooltip)}
                  >
                    <CheckCircleIcon size={16} className={isSyncingLinkedTasks ? "spin" : ""} />
                  </button>
                )}
              </div>
            </div>

            {feedback && (
              <div className="deadline-attention-bar jira-band is-success" role="status">
                <span className="deadline-attention-text">
                  <CheckCircleIcon size={13} />
                  <span>{feedback}</span>
                </span>
                <button
                  type="button"
                  className="task-board-icon-btn"
                  onClick={() => setFeedback(null)}
                  aria-label={t(($) => $.common.dismissFeedback)}
                >
                  <XIcon size={14} />
                </button>
              </div>
            )}

            {error && (
              <div className="deadline-attention-bar jira-band is-error" role="alert">
                <span className="deadline-attention-text">{error}</span>
                <button
                  type="button"
                  className="task-board-icon-btn"
                  onClick={() => setError(null)}
                  aria-label={t(($) => $.common.dismissError)}
                >
                  <XIcon size={14} />
                </button>
              </div>
            )}

            <section
              id="jira-main-panel"
              role="tabpanel"
              aria-labelledby={`jira-tab-${activeTab}`}
              className="task-board-list-section jira-panel jira-connections-container"
            >
              {activeTab === "issues" && (
                <JiraIssuesTab
                  connections={connections}
                  importedIssues={importedIssues}
                  jiraUsers={jiraUsers}
                  taskJiraLinks={taskJiraLinks}
                  tasks={tasks}
                  templates={templates}
                  people={people}
                  teams={teams}
                  taskLabels={taskLabels}
                  workspaceTimezone={workspaceTimezone}
                  filtersOpen={issueFiltersOpen}
                  jqlOpen={jqlOpen}
                  onSearchJql={async (query) => {
                    if (!activeConnection) return [];
                    return await searchJiraIssues(workspaceId, activeConnection.id, query);
                  }}
                  onImportOrRefresh={handleImportOrRefresh}
                  onRemoveTaskLink={handleRemoveTaskLink}
                  onStartLinking={(issue) => {
                    setLinkingIssue(issue);
                  }}
                  onCreateTaskFromIssue={onCreateTaskFromIssue}
                />
              )}

              {activeTab === "users" && (
                <JiraUsersTab
                  activeJiraUsers={activeJiraUsers}
                  people={people}
                  teams={teams}
                  activeConnection={activeConnection}
                  discoveringUsers={discoveringUsers}
                  autoMatching={autoMatching}
                  onMapUser={handleMapUser}
                  onDiscoverUsers={handleDiscoverUsers}
                  onAutoMatchUsersByEmail={handleAutoMatchUsersByEmail}
                  onOpenAddCollaboratorModal={openAddCollaboratorModal}
                />
              )}

              {activeTab === "runs" && <JiraSyncRuns syncRuns={syncRuns} workspaceTimezone={workspaceTimezone} />}

              {activeTab === "settings" && (
                <JiraSettingsTab
                  connection={activeConnection}
                  testStatus={connectionTestStatus[activeConnection.id]}
                  testing={testingId === activeConnection.id}
                  onTest={() => void handleTest(activeConnection)}
                  onEditPat={() => {
                    setError(null);
                    setEditPatValue("");
                    setShowEditPat(false);
                    setIsEditPatModalOpen(true);
                  }}
                  onDelete={() => {
                    setError(null);
                    setConnectionToDelete(activeConnection);
                  }}
                  onAddConnection={openAddModal}
                  projects={projects}
                  discoveringProjects={discoveringProjectsId === activeConnection.id}
                  linkingProject={linkingProject}
                  onDiscoverProjects={() => void handleDiscoverProjects(activeConnection)}
                  onSelectProject={(key) => void handleSelectProject(key)}
                  autoSyncInterval={tasksAutoSyncInterval}
                  onAutoSyncChange={handleTasksAutoSyncChange}
                  issueType={creationIssueType}
                  labels={creationLabels}
                  targetStatus={creationTargetStatus}
                  savingCreation={isSavingCreationSettings}
                  onSaveCreation={async (data) => {
                    setCreationIssueType(data.issueType);
                    setCreationLabels(data.labels);
                    setCreationTargetStatus(data.targetStatus);
                    await handleSaveCreationSettings(data);
                  }}
                  boards={jiraBoards}
                  selectedBoardId={selectedJiraBoardId}
                  loadingBoards={loadingJiraBoards}
                  loadingColumns={loadingJiraBoardColumns}
                  savingMappings={savingJiraStatusMappings}
                  mappings={jiraStatusMappings}
                  columnByStatusId={jiraColumnByStatusId}
                  onLoadBoards={handleLoadJiraBoards}
                  onSelectBoard={handleLoadJiraBoardColumns}
                  onMappingChange={(statusId, executionStatus) => {
                    setJiraStatusMappings((current) =>
                      current.map((item) => (item.jiraStatusId === statusId ? { ...item, executionStatus } : item)),
                    );
                  }}
                  onSaveMappings={handleSaveJiraStatusMappings}
                />
              )}
            </section>
          </>
        )}
      </div>

      {/* Modal Dialog for Adding Jira Connection */}
      <JiraAddConnectionModal
        isOpen={isModalOpen}
        isSubmitting={modalSubmitting}
        error={modalError}
        onClose={() => setIsModalOpen(false)}
        onSubmit={handleCreateConnection}
      />

      {/* Link Jira Issue to Task Modal */}
      <JiraLinkTaskModal
        linkingIssue={linkingIssue}
        tasks={tasks}
        templates={templates}
        taskJiraLinks={taskJiraLinks}
        taskLabels={taskLabels}
        isLinkingTask={isLinkingTask}
        workspaceTimezone={workspaceTimezone}
        locale={locale}
        calendarSystem={calendarSystem}
        onClose={() => setLinkingIssue(null)}
        onLink={handleLinkIssueToTask}
        onCreateTaskFromIssue={onCreateTaskFromIssue}
      />

      {/* Confirmation Modal for Deleting Jira Connection */}
      <JiraDeleteConnectionModal
        connection={connectionToDelete}
        isDeleting={isDeletingConnection}
        error={error}
        onClose={() => {
          setConnectionToDelete(null);
          setError(null);
        }}
        onConfirm={executeDeleteConnection}
      />

      {/* Modal Dialog for Updating Jira PAT */}
      <JiraEditPatModal
        isOpen={isEditPatModalOpen}
        activeConnection={activeConnection}
        isUpdating={isUpdatingPat}
        onClose={() => setIsEditPatModalOpen(false)}
        onSubmit={handleUpdatePat}
      />

      {/* Modal Dialog for Adding Jira User as Collaborator */}
      <JiraCollaboratorModal
        user={collaboratorTargetUser}
        teams={teams}
        isCreating={isCreatingCollaborator}
        error={collaboratorError}
        avatarUrl={collabAvatarUrl}
        isLoadingAvatar={isLoadingCollabAvatar}
        onClose={() => setCollaboratorTargetUser(null)}
        onSubmit={handleCreateCollaborator}
      />
    </section>
  );
}
