import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  CreateTaskOnResolveInput,
  FlaggedBlockerItem,
  FollowUpAction,
  FollowUpActionItem,
  FollowUpUpdate,
  FollowUpsOverview,
  Person,
  TaskInstance,
  TaskTemplate,
  Team,
} from "../../lib/tauri";
import {
  addFollowUpUpdate,
  createFollowUpAction,
  createTaskFromFollowUp,
  deleteFollowUpAction,
  deleteFollowUpUpdate,
  getFollowUpsOverview,
  resolveFlaggedBlocker,
  setFollowUpActionStatus,
  updateFollowUpAction,
} from "../../lib/tauri";
import {
  applicableFilters,
  computeFollowUpStats,
  countDrawerFilters,
  DEFAULT_FOLLOWUP_FILTERS,
  filterFlaggedBlockers,
  filterFollowUpActions,
  filterFollowUpActionsForBoard,
  groupFollowUpsByDue,
  hasAnyActiveFilters,
  sortFollowUpActions,
  type FollowUpFilterState,
  type FollowUpTab,
  type FollowUpViewMode,
  type FollowUpStats,
} from "../../lib/followups";
import { formatCommandError } from "../../lib/format";
import { intlLocale, useI18n } from "../../lib/i18n";
import { AlertIcon, RefreshIcon, RotateCcwIcon, TrashIcon } from "../shared/Icons";
import { PageNotice, PageNotices } from "../shared/PageNotice";
import { AddFollowUpUpdateModal } from "./AddFollowUpUpdateModal";
import { BlockerRow } from "./BlockerRow";
import { CreateFollowUpModal, type TaskSearchOption } from "./CreateFollowUpModal";
import { EditFollowUpModal } from "./EditFollowUpModal";
import { FollowUpRow } from "./FollowUpRow";
import { FollowUpModalShell } from "./FollowUpModalShell";
import { FollowUpsKanbanBoard } from "./FollowUpsKanbanBoard";
import { FollowUpsToolbar } from "./FollowUpsToolbar";
import { ResolveFollowUpModal } from "./ResolveFollowUpModal";

const EMPTY_OVERVIEW: FollowUpsOverview = { followUpActions: [], flaggedBlockers: [], updates: [] };

export interface FollowUpsViewProps {
  workspaceId: string;
  workspaceName?: string;
  workspaceTimezone: string;
  people: Person[];
  teams?: Team[];
  tasks: TaskInstance[];
  taskTemplates?: TaskTemplate[];
  /** True while the task drawer is open above the page. */
  isTaskOpen?: boolean;
  onSelectTask: (taskId: string) => void;
  /** Called with fresh counts after every load, so the shell's badge and Home stay current. */
  onStatsChange?: (stats: FollowUpStats) => void;
  onWorkspaceTasksChanged?: () => void;
}

export function FollowUpsView({
  workspaceId,
  workspaceName,
  workspaceTimezone,
  people,
  teams,
  tasks,
  taskTemplates,
  isTaskOpen = false,
  onSelectTask,
  onStatsChange,
  onWorkspaceTasksChanged,
}: FollowUpsViewProps) {
  const { locale, t } = useI18n();

  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );

  // Overview data
  const [overview, setOverview] = useState(EMPTY_OVERVIEW);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  /** The page can stay open for hours, so what is overdue is checked every minute. */
  const [nowIso, setNowIso] = useState(() => new Date().toISOString());
  useEffect(() => {
    const timer = window.setInterval(() => setNowIso(new Date().toISOString()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // Changes of one item: which ones are being saved, and why the last one failed
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<ReadonlyMap<string, { title: string; message: string }>>(new Map());
  /** The last change of a status, so it can be confirmed and undone after its row has moved. */
  const [notice, setNotice] = useState<
    | { type: "action"; item: FollowUpActionItem; status: FollowUpAction["status"]; canUndo: boolean }
    | { type: "blocker"; title: string }
    | null
  >(null);

  // Navigation, Filters & View Mode
  const [activeTab, setActiveTab] = useState<FollowUpTab>("all");
  const [viewMode, setViewMode] = useState<FollowUpViewMode>("list");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState<FollowUpFilterState>(DEFAULT_FOLLOWUP_FILTERS);
  const [taskFilterTitle, setTaskFilterTitle] = useState<string | null>(null);

  // Modals state
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createInitialTaskId, setCreateInitialTaskId] = useState<string | undefined>();
  const [createInitialTitle, setCreateInitialTitle] = useState<string | undefined>();

  const [resolveModalTarget, setResolveModalTarget] = useState<
    | { type: "action"; mode: "resolve"; item: FollowUpActionItem; defaultCreateTask?: boolean }
    | { type: "action"; mode: "create_task_only"; item: FollowUpActionItem }
    | { type: "blocker"; mode: "resolve"; item: FlaggedBlockerItem }
    | null
  >(null);

  const [addUpdateTarget, setAddUpdateTarget] = useState<FollowUpActionItem | null>(null);
  const [editTarget, setEditTarget] = useState<FollowUpActionItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<
    { type: "action"; item: FollowUpActionItem } | { type: "update"; update: FollowUpUpdate } | null
  >(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const lastLoad = useRef(0);
  const loadData = useCallback(async () => {
    const load = ++lastLoad.current;
    try {
      const data = await getFollowUpsOverview(workspaceId);
      // A newer load has started since then and knows more.
      if (load !== lastLoad.current) return;
      setOverview(data);
      setNowIso(new Date().toISOString());
      setLoaded(true);
      setLoadError(null);
      onStatsChange?.(computeFollowUpStats(data));
    } catch (err) {
      if (load === lastLoad.current) setLoadError(formatCommandError(err));
    }
  }, [workspaceId, onStatsChange]);

  // The task drawer can change follow-ups and blockers, so load again when it closes.
  useEffect(() => {
    if (!isTaskOpen || lastLoad.current === 0) void loadData();
  }, [loadData, isTaskOpen]);

  function retryLoad() {
    setLoadError(null);
    void loadData();
  }

  const taskOptions = useMemo<TaskSearchOption[]>(() => {
    const tplMap = new Map(taskTemplates?.map((tpl) => [tpl.id, tpl.name]) ?? []);
    const map = new Map<string, TaskSearchOption>();
    for (const tItem of tasks) {
      map.set(tItem.id, {
        id: tItem.id,
        title: tplMap.get(tItem.templateId) || t(($) => $.followupsHub.fallbackTaskTitle),
        importance: tItem.importance,
        executionStatus: tItem.executionStatus,
        dueAt: tItem.dueAt,
      });
    }
    for (const action of overview.followUpActions) {
      if (action.taskInstanceId && !map.has(action.taskInstanceId)) {
        map.set(action.taskInstanceId, {
          id: action.taskInstanceId,
          title: action.taskTitle || t(($) => $.followupsHub.fallbackTaskTitle),
          importance: action.taskImportance || undefined,
          executionStatus: action.taskExecutionStatus || undefined,
          dueAt: action.taskDueAt || undefined,
        });
      }
    }
    for (const blocker of overview.flaggedBlockers) {
      if (blocker.taskInstanceId && !map.has(blocker.taskInstanceId)) {
        map.set(blocker.taskInstanceId, {
          id: blocker.taskInstanceId,
          title: blocker.taskTitle || t(($) => $.followupsHub.fallbackTaskTitle),
          importance: blocker.taskImportance,
          executionStatus: blocker.taskExecutionStatus,
          dueAt: blocker.taskDueAt,
        });
      }
    }
    return Array.from(map.values());
  }, [tasks, taskTemplates, overview, t(($) => $.followupsHub.fallbackTaskTitle)]);

  function updateFilters(patch: Partial<FollowUpFilterState>) {
    setFilters((curr) => {
      const next = { ...curr, ...patch };
      if (patch.taskFilterId === null) {
        setTaskFilterTitle(null);
      }
      return next;
    });
  }

  function handleResetFilters() {
    setFilters(DEFAULT_FOLLOWUP_FILTERS);
    setTaskFilterTitle(null);
  }

  async function handleCreateFollowUp(data: {
    workspaceId: string;
    taskInstanceId?: string | null;
    title: string;
    description: string;
    ownerType: FollowUpAction["ownerType"];
    assigneePersonId?: string | null;
    dueAt: string;
    priority: FollowUpAction["priority"];
  }) {
    await createFollowUpAction(data);
    await loadData();
  }

  async function handleUpdateFollowUp(data: {
    workspaceId: string;
    id: string;
    title: string;
    description: string;
    ownerType: FollowUpAction["ownerType"];
    assigneePersonId?: string | null;
    dueAt: string;
    priority: FollowUpAction["priority"];
  }) {
    await updateFollowUpAction(data);
    await loadData();
  }

  /** Rows to focus once the list is loaded, best first: a changed row can leave the list. */
  const rowsToFocus = useRef<string[] | null>(null);

  function focusRowAfterLoad(itemId: string) {
    const ids = [...document.querySelectorAll<HTMLElement>(".followups-panel .fu-row")].map((row) => row.dataset.id!);
    const at = ids.indexOf(itemId);
    rowsToFocus.current = [itemId, ...ids.slice(at + 1), ...ids.slice(0, Math.max(at, 0)).reverse()];
  }

  const isDialogOpen = Boolean(resolveModalTarget || deleteTarget);
  useEffect(() => {
    // An open dialog keeps the focus, and gives it back when it closes.
    if (!rowsToFocus.current || isDialogOpen) return;
    const ids = rowsToFocus.current;
    // The list was loaded for another change; this one is still being saved.
    if (busyIds.has(ids[0])) return;
    rowsToFocus.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    const rows = new Map(
      [...document.querySelectorAll<HTMLElement>(".followups-panel .fu-row")].map((row) => [row.dataset.id, row]),
    );
    const row = ids.map((id) => rows.get(id)).find(Boolean);
    const target = row?.querySelector<HTMLElement>(".fu-btn.is-primary, .fu-menu-wrap button");
    (target ?? document.getElementById(`followups-tab-${activeTab}`))?.focus();
  }, [overview, isDialogOpen, busyIds]);

  function openDelete(target: NonNullable<typeof deleteTarget>) {
    setDeleteError(null);
    setDeleteTarget(target);
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || isDeleting) return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      if (deleteTarget.type === "action") {
        focusRowAfterLoad(deleteTarget.item.id);
        await deleteFollowUpAction(workspaceId, deleteTarget.item.id);
      } else {
        focusRowAfterLoad(deleteTarget.update.followUpActionId);
        await deleteFollowUpUpdate(workspaceId, deleteTarget.update.id);
      }
      await loadData();
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(formatCommandError(err));
    } finally {
      setIsDeleting(false);
    }
  }

  function clearError(itemId: string) {
    setErrors((curr) => {
      const next = new Map(curr);
      next.delete(itemId);
      return next;
    });
  }

  async function handleAdvanceStatus(
    item: FollowUpActionItem,
    nextStatus: FollowUpAction["status"],
    isUndo = false,
  ) {
    if (busyIds.has(item.id)) return;
    setBusyIds((curr) => new Set(curr).add(item.id));
    clearError(item.id);
    if (document.activeElement !== document.body) focusRowAfterLoad(item.id);
    try {
      await setFollowUpActionStatus(workspaceId, item.id, nextStatus);
      // Going back to "completed" would set a new completion date, so that is not offered.
      const canUndo = item.status !== "completed";
      setNotice((curr) => {
        if (!isUndo) return { type: "action", item, status: nextStatus, canUndo };
        // Keep the message of another follow-up that was changed meanwhile.
        return curr?.type === "action" && curr.item.id === item.id ? null : curr;
      });
      await loadData();
    } catch (err) {
      setErrors((curr) => new Map(curr).set(item.id, { title: item.title, message: formatCommandError(err) }));
    } finally {
      setBusyIds((curr) => {
        const next = new Set(curr);
        next.delete(item.id);
        return next;
      });
    }
  }

  async function handleResolveConfirm(
    resolutionNotes: string,
    createTaskData?: CreateTaskOnResolveInput | null,
  ) {
    if (!resolveModalTarget) return;
    const { item } = resolveModalTarget;
    focusRowAfterLoad(item.id);
    if (resolveModalTarget.type === "action") {
      await setFollowUpActionStatus(workspaceId, item.id, "completed", resolutionNotes, createTaskData);
      // Undo would leave the new task behind.
      const canUndo = !createTaskData;
      setNotice({ type: "action", item: resolveModalTarget.item, status: "completed", canUndo });
      clearError(item.id);
      if (createTaskData) {
        onWorkspaceTasksChanged?.();
      }
    } else {
      await resolveFlaggedBlocker(workspaceId, item.id, resolveModalTarget.item.itemKind, resolutionNotes);
      setNotice({ type: "blocker", title: resolveModalTarget.item.notes });
      onWorkspaceTasksChanged?.();
    }
    await loadData();
  }

  async function handleCreateTaskOnlyConfirm(taskData: CreateTaskOnResolveInput) {
    if (!resolveModalTarget || resolveModalTarget.type !== "action") return;
    await createTaskFromFollowUp({
      workspaceId,
      followUpActionId: resolveModalTarget.item.id,
      title: taskData.title,
      description: taskData.description,
      importance: taskData.importance,
      dueAt: taskData.dueAt,
      assigneePersonId: taskData.assigneePersonId,
    });
    onWorkspaceTasksChanged?.();
    await loadData();
  }

  async function handleAddUpdate(
    followUpActionId: string,
    notes: string,
    authorPersonId?: string | null,
  ) {
    await addFollowUpUpdate(workspaceId, followUpActionId, notes, authorPersonId);
    await loadData();
  }

  function handleAddFollowUpForBlocker(blocker: FlaggedBlockerItem) {
    setCreateInitialTaskId(blocker.taskInstanceId);
    const snippet = blocker.notes.trim().slice(0, 42);
    setCreateInitialTitle(snippet ? t(($) => $.followupsHub.blockerFollowUpPrefix, { notes: snippet }) : "");
    setCreateModalOpen(true);
  }

  function handleOpenCreateTaskForAction(item: FollowUpActionItem) {
    if (item.status === "completed" || item.status === "cancelled") {
      setResolveModalTarget({ type: "action", mode: "create_task_only", item });
    } else {
      setResolveModalTarget({ type: "action", mode: "resolve", item, defaultCreateTask: true });
    }
  }

  function handleFilterByTask(taskId: string, taskTitle: string) {
    const isActive = (item: FollowUpActionItem) => item.status === "open" || item.status === "in_progress";
    const hasActive = overview.followUpActions.some((item) => item.taskInstanceId === taskId && isActive(item));
    // The link counts closed follow-ups too, and other filters could hide what it leads to.
    setActiveTab(hasActive ? "actions" : "archive");
    setTaskFilterTitle(taskTitle);
    setFilters((curr) => ({ ...DEFAULT_FOLLOWUP_FILTERS, sortBy: curr.sortBy, taskFilterId: taskId }));
  }

  /** Undo is only for a follow-up that still has the status from the message. */
  const currentNotice =
    notice?.type !== "action" ||
    overview.followUpActions.some((entry) => entry.id === notice.item.id && entry.status === notice.status)
      ? notice
      : null;

  const stats = useMemo(
    () => computeFollowUpStats(overview, nowIso),
    [overview, nowIso],
  );

  const isBoardActive = viewMode === "board" && activeTab !== "blockers" && activeTab !== "archive";
  const applied = useMemo(
    () => applicableFilters(filters, { tab: activeTab, viewMode }),
    [filters, activeTab, viewMode],
  );

  const shownActions = useMemo(() => {
    const context = { nowIso, workspaceTimezone };
    const matched = isBoardActive
      ? filterFollowUpActionsForBoard(overview.followUpActions, applied, context)
      : filterFollowUpActions(overview.followUpActions, activeTab, applied, context);
    return sortFollowUpActions(matched, applied.sortBy, nowIso);
  }, [overview.followUpActions, activeTab, isBoardActive, applied, nowIso, workspaceTimezone]);

  const filteredBlockers = useMemo(
    () => filterFlaggedBlockers(overview.flaggedBlockers, activeTab, applied),
    [overview.flaggedBlockers, activeTab, applied],
  );

  const drawerFilterCount = countDrawerFilters(filters, { tab: activeTab, viewMode });
  const hasFilters = hasAnyActiveFilters(filters, { tab: activeTab, viewMode });

  const tabCounts: Record<FollowUpTab, number> = {
    all: stats.activeTotal,
    actions: stats.activeActions,
    blockers: stats.openBlockers,
    archive: stats.resolvedCount,
  };

  const shownCount = shownActions.length + filteredBlockers.length;
  // The board has the completed follow-ups too.
  const totalCount =
    tabCounts[activeTab] +
    (isBoardActive ? overview.followUpActions.filter((item) => item.status === "completed").length : 0);

  const openCreate = () => {
    setCreateInitialTaskId(undefined);
    setCreateInitialTitle(undefined);
    setCreateModalOpen(true);
  };

  const actionGroups =
    activeTab === "archive"
      ? shownActions.length > 0
        ? [{ key: "archive", label: t(($) => $.followupsHub.archiveActionsTitle), items: shownActions }]
        : []
      : groupFollowUpsByDue(shownActions, { nowIso, workspaceTimezone }).map((group) => ({
          key: group.bucket,
          label: t(($) => $.followupsHub.dueBucket[group.bucket]),
          items: group.items,
        }));

  const rowHandlers = {
    onAdvanceStatus: (item: FollowUpActionItem, nextStatus: FollowUpAction["status"]) =>
      void handleAdvanceStatus(item, nextStatus),
    onOpenResolveModal: (item: FollowUpActionItem, defaultCreateTask?: boolean) =>
      setResolveModalTarget({ type: "action", mode: "resolve", item, defaultCreateTask }),
    onOpenAddUpdateModal: setAddUpdateTarget,
    onOpenEditModal: setEditTarget,
    onDeleteAction: (item: FollowUpActionItem) => openDelete({ type: "action", item }),
    onDeleteUpdate: (update: FollowUpUpdate) => openDelete({ type: "update", update }),
    onSelectTask,
    onOpenCreateTaskModal: handleOpenCreateTaskForAction,
  };

  const blockersGroup = filteredBlockers.length > 0 && (
    <div className="fu-group is-blockers">
      <h2 className="fu-group-head">
        <AlertIcon size={13} />
        <span>
          {activeTab === "archive"
            ? t(($) => $.followupsHub.archiveBlockersTitle)
            : t(($) => $.followupsHub.tabBlockers)}
        </span>
        <span className="fu-group-count">{numFmt.format(filteredBlockers.length)}</span>
      </h2>
      <ul className="fu-list">
        {filteredBlockers.map((blocker) => (
          <BlockerRow
            key={blocker.id}
            item={blocker}
            people={people}
            teams={teams}
            workspaceTimezone={workspaceTimezone}
            onSelectTask={onSelectTask}
            onAddFollowUpForBlocker={handleAddFollowUpForBlocker}
            onOpenResolveBlockerModal={(item) =>
              setResolveModalTarget({ type: "blocker", mode: "resolve", item })
            }
            onFilterByTask={handleFilterByTask}
          />
        ))}
      </ul>
    </div>
  );

  const summary = t(($) => $.followupsHub.summary, {
    actions: numFmt.format(stats.activeActions),
    blockers: numFmt.format(stats.openBlockers),
    overdue: numFmt.format(stats.overdueActions),
  });

  return (
    <section
      className="daily-stage task-board-stage followups-stage"
      aria-labelledby="followups-heading"
    >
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
            <h1 id="followups-heading">{t(($) => $.followupsHub.title)}</h1>
          </div>
          <p className="task-board-subtitle">{loaded ? summary : t(($) => $.followupsHub.subtitle)}</p>
        </div>
      </header>

      <div className="today-board-card has-notch">
        <FollowUpsToolbar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          tabCounts={loaded ? tabCounts : null}
          filters={filters}
          onFiltersChange={updateFilters}
          onResetFilters={handleResetFilters}
          drawerFilterCount={drawerFilterCount}
          hasActiveFilters={hasFilters}
          resultsLabel={
            hasFilters
              ? t(($) => $.followupsHub.showingTasksCount, {
                  shown: numFmt.format(shownCount),
                  total: numFmt.format(totalCount),
                })
              : null
          }
          filtersOpen={filtersOpen}
          onToggleFilters={() => setFiltersOpen((prev) => !prev)}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          onOpenCreateModal={openCreate}
          people={people}
          taskFilterTitle={taskFilterTitle}
        />

        <section
          id="followups-main-panel"
          role="tabpanel"
          aria-labelledby={`followups-tab-${activeTab}`}
          className="task-board-list-section followups-panel"
        >
          {!loaded ? (
            loadError ? (
              <div className="task-board-empty empty-calm" role="alert">
                <p>{t(($) => $.followupsHub.loadFailed)}</p>
                <p className="muted">{loadError}</p>
                <button type="button" className="chip-btn" onClick={retryLoad}>
                  {t(($) => $.common.retry)}
                </button>
              </div>
            ) : (
              <div className="task-board-empty empty-calm">
                <p className="muted">{t(($) => $.followupsHub.loading)}</p>
              </div>
            )
          ) : shownCount > 0 && isBoardActive ? (
            <>
              {blockersGroup}
              <FollowUpsKanbanBoard
                items={shownActions}
                updates={overview.updates}
                busyIds={busyIds}
                people={people}
                teams={teams}
                nowIso={nowIso}
                workspaceTimezone={workspaceTimezone}
                {...rowHandlers}
              />
            </>
          ) : shownCount > 0 ? (
            <>
              {blockersGroup}
              {actionGroups.map((group) => (
                <div key={group.key} className={`fu-group is-${group.key}`}>
                  <h2 className="fu-group-head">
                    <span>{group.label}</span>
                    <span className="fu-group-count">{numFmt.format(group.items.length)}</span>
                  </h2>
                  <ul className="fu-list">
                    {group.items.map((action) => (
                      <FollowUpRow
                        key={action.id}
                        item={action}
                        updates={overview.updates}
                        busy={busyIds.has(action.id)}
                        people={people}
                        teams={teams}
                        nowIso={nowIso}
                        workspaceTimezone={workspaceTimezone}
                        {...rowHandlers}
                      />
                    ))}
                  </ul>
                </div>
              ))}
            </>
          ) : (
            <div className="task-board-empty empty-calm">
              <p>
                {hasFilters
                  ? t(($) => $.followupsHub.emptyFilteredTitle)
                  : activeTab === "archive"
                    ? t(($) => $.followupsHub.emptyArchive)
                    : activeTab === "blockers"
                      ? t(($) => $.followupsHub.emptyBlockers)
                      : t(($) => $.followupsHub.emptyActions)}
              </p>
              <p className="muted">
                {hasFilters
                  ? t(($) => $.followupsHub.emptyFilteredDesc)
                  : activeTab === "archive"
                    ? t(($) => $.followupsHub.emptyArchiveDesc)
                    : activeTab === "blockers"
                      ? t(($) => $.followupsHub.emptyBlockersDesc)
                      : t(($) => $.followupsHub.emptyActiveDesc)}
              </p>
              {hasFilters && (
                <button type="button" className="chip-btn" onClick={handleResetFilters}>
                  {t(($) => $.common.clearFilters)}
                </button>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Create Follow-up Modal */}
      <CreateFollowUpModal
        isOpen={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        onSubmit={handleCreateFollowUp}
        workspaceId={workspaceId}
        workspaceTimezone={workspaceTimezone}
        tasks={taskOptions}
        initialTaskId={createInitialTaskId}
        initialTitle={createInitialTitle}
        people={people}
      />

      {/* Resolve / Create Resulting Task Modal */}
      <ResolveFollowUpModal
        isOpen={Boolean(resolveModalTarget)}
        mode={resolveModalTarget?.mode === "create_task_only" ? "create_task_only" : "resolve"}
        title={
          resolveModalTarget?.mode === "create_task_only"
            ? t(($) => $.followupsHub.createTaskModalTitle)
            : resolveModalTarget?.type === "action"
              ? t(($) => $.followupsHub.completeWithNotesTitle)
              : t(($) => $.followupsHub.resolveBlockerTitle)
        }
        subtitle={
          resolveModalTarget?.type === "action"
            ? resolveModalTarget.item.taskTitle
              ? `${resolveModalTarget.item.taskTitle} · ${resolveModalTarget.item.title}`
              : resolveModalTarget.item.title
            : resolveModalTarget?.item.taskTitle
        }
        confirmLabel={
          resolveModalTarget?.mode === "create_task_only"
            ? t(($) => $.common.createTask)
            : resolveModalTarget?.type === "action"
              ? t(($) => $.followupsHub.completeWithNotes)
              : t(($) => $.followupsHub.resolveBlockerBtn)
        }
        isAction={resolveModalTarget?.type === "action"}
        defaultCreateTask={
          resolveModalTarget?.type === "action" && resolveModalTarget.mode === "resolve"
            ? Boolean(resolveModalTarget.defaultCreateTask)
            : false
        }
        initialNotes={(resolveModalTarget?.type === "action" && resolveModalTarget.item.resolutionNotes) || ""}
        initialTaskTitle={
          resolveModalTarget?.type === "action" ? resolveModalTarget.item.title : ""
        }
        initialTaskDescription={
          resolveModalTarget?.type === "action" ? resolveModalTarget.item.description : ""
        }
        initialPriority={
          resolveModalTarget?.type === "action" ? resolveModalTarget.item.priority : "medium"
        }
        people={people}
        onClose={() => setResolveModalTarget(null)}
        onConfirm={handleResolveConfirm}
        onCreateTaskOnly={handleCreateTaskOnlyConfirm}
      />

      {/* Add Progress Update Modal */}
      <AddFollowUpUpdateModal
        isOpen={Boolean(addUpdateTarget)}
        item={addUpdateTarget}
        people={people}
        onClose={() => setAddUpdateTarget(null)}
        onSubmit={handleAddUpdate}
      />

      {/* Edit Follow-up Modal */}
      <EditFollowUpModal
        isOpen={Boolean(editTarget)}
        item={editTarget}
        people={people}
        onClose={() => setEditTarget(null)}
        onSubmit={handleUpdateFollowUp}
      />

      {/* Accessible Delete Confirmation Modal */}
      <FollowUpModalShell
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        busy={isDeleting}
        titleId="delete-followup-title"
        title={
          deleteTarget?.type === "update"
            ? t(($) => $.followupsHub.deleteUpdateConfirmTitle)
            : t(($) => $.followupsHub.deleteConfirmTitle)
        }
        subtitle={deleteTarget?.type === "action" ? deleteTarget.item.title : undefined}
        icon={<TrashIcon size={18} />}
        iconTone="danger"
        size="sm"
        footer={
          <div className="followup-modal-footer-row is-end">
            <div className="followup-modal-footer-actions">
              <button
                type="button"
                className="btn-ghost"
                disabled={isDeleting}
                onClick={() => setDeleteTarget(null)}
              >
                {t(($) => $.common.cancel)}
              </button>
              <button
                type="button"
                className="btn-danger-solid"
                disabled={isDeleting}
                onClick={() => void handleConfirmDelete()}
              >
                <TrashIcon size={14} />
                <span>{isDeleting ? t(($) => $.common.submitting) : t(($) => $.common.delete)}</span>
              </button>
            </div>
          </div>
        }
      >
        {deleteTarget?.type === "update" && (
          <blockquote className="followup-delete-quote">
            <bdi dir="auto">{deleteTarget.update.notes}</bdi>
          </blockquote>
        )}
        {deleteError && (
          <div className="error-banner" role="alert">
            {deleteError}
          </div>
        )}
        <p className="followup-delete-confirm-body">
          {deleteTarget?.type === "update"
            ? t(($) => $.followupsHub.deleteUpdateConfirm)
            : t(($) => $.followupsHub.deleteConfirm)}
        </p>
      </FollowUpModalShell>

      <PageNotices>
        {loaded && loadError && (
          <PageNotice
            isError
            action={{ icon: <RefreshIcon size={14} />, label: t(($) => $.common.retry), onClick: retryLoad }}
            onDismiss={() => setLoadError(null)}
          >
            {t(($) => $.followupsHub.loadFailed)} {loadError}
          </PageNotice>
        )}
        {[...errors].map(([itemId, { title, message }]) => (
          <PageNotice key={itemId} isError onDismiss={() => clearError(itemId)}>
            <bdi dir="auto">{title}</bdi>: {message}
          </PageNotice>
        ))}
        {currentNotice && (
          <PageNotice
            action={
              currentNotice.type === "action" && currentNotice.canUndo
                ? {
                    icon: <RotateCcwIcon size={14} />,
                    label: t(($) => $.common.undo),
                    busy: busyIds.has(currentNotice.item.id),
                    onClick: () =>
                      void handleAdvanceStatus(
                        { ...currentNotice.item, status: currentNotice.status },
                        currentNotice.item.status,
                        true,
                      ),
                  }
                : undefined
            }
            onDismiss={() => setNotice(null)}
          >
            {currentNotice.type === "action"
              ? t(($) => $.followupsHub.notice[currentNotice.status], { title: currentNotice.item.title })
              : t(($) => $.followupsHub.notice.resolved, { title: currentNotice.title })}
          </PageNotice>
        )}
      </PageNotices>
    </section>
  );
}
