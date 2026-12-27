import { useCallback, useEffect, useMemo, useState } from "react";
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
import { AlertIcon, TrashIcon } from "../shared/Icons";
import { AddFollowUpUpdateModal } from "./AddFollowUpUpdateModal";
import { BlockerRow } from "./BlockerRow";
import { CreateFollowUpModal, type TaskSearchOption } from "./CreateFollowUpModal";
import { EditFollowUpModal } from "./EditFollowUpModal";
import { FollowUpRow } from "./FollowUpRow";
import { FollowUpModalShell } from "./FollowUpModalShell";
import { FollowUpsKanbanBoard } from "./FollowUpsKanbanBoard";
import { FollowUpsToolbar } from "./FollowUpsToolbar";
import { ResolveFollowUpModal } from "./ResolveFollowUpModal";

export interface FollowUpsViewProps {
  workspaceId: string;
  workspaceName?: string;
  workspaceTimezone: string;
  people: Person[];
  tasks: TaskInstance[];
  taskTemplates?: TaskTemplate[];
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
  tasks,
  taskTemplates,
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
  const [overview, setOverview] = useState<FollowUpsOverview>({
    followUpActions: [],
    flaggedBlockers: [],
    updates: [],
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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

  const loadData = useCallback(async () => {
    if (!workspaceId) return;
    try {
      const data = await getFollowUpsOverview(workspaceId);
      setOverview(data);
      setError(null);

      const nextStats = computeFollowUpStats(data);
      onStatsChange?.(nextStats);
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setLoading(false);
    }
  }, [workspaceId, onStatsChange]);

  useEffect(() => {
    setLoading(true);
    void loadData();
  }, [loadData]);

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

  function handleTabChange(tab: FollowUpTab) {
    setActiveTab(tab);
    if (tab === "blockers" || tab === "archive") {
      setViewMode("list");
    }
  }

  function handleViewModeChange(mode: FollowUpViewMode) {
    setViewMode(mode);
    if (mode === "board") {
      setFilters((curr) => ({ ...curr, statusFilter: "all" }));
      if (activeTab === "blockers" || activeTab === "archive") {
        setActiveTab("actions");
      }
    }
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

  async function handleConfirmDelete() {
    if (!deleteTarget || isDeleting) return;
    setIsDeleting(true);
    try {
      if (deleteTarget.type === "action") {
        await deleteFollowUpAction(workspaceId, deleteTarget.item.id);
      } else {
        await deleteFollowUpUpdate(workspaceId, deleteTarget.update.id);
      }
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setIsDeleting(false);
    }
  }

  async function handleAdvanceStatus(
    item: FollowUpActionItem,
    nextStatus: FollowUpAction["status"],
  ) {
    try {
      await setFollowUpActionStatus(workspaceId, item.id, nextStatus);
      await loadData();
    } catch (err) {
      setError(formatCommandError(err));
    }
  }

  async function handleResolveConfirm(
    resolutionNotes: string,
    createTaskData?: CreateTaskOnResolveInput | null,
  ) {
    if (!resolveModalTarget) return;
    if (resolveModalTarget.type === "action") {
      await setFollowUpActionStatus(
        workspaceId,
        resolveModalTarget.item.id,
        "completed",
        resolutionNotes,
        createTaskData,
      );
      if (createTaskData) {
        onWorkspaceTasksChanged?.();
      }
    } else {
      await resolveFlaggedBlocker(
        workspaceId,
        resolveModalTarget.item.id,
        resolveModalTarget.item.itemKind,
        resolutionNotes,
      );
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
    setActiveTab("actions");
    setTaskFilterTitle(taskTitle);
    setFilters((curr) => ({ ...curr, taskFilterId: taskId }));
  }

  const nowIso = new Date().toISOString();

  const stats = useMemo(
    () => computeFollowUpStats(overview, nowIso),
    [overview, nowIso],
  );

  const filteredActions = useMemo(() => {
    const matched = filterFollowUpActions(overview.followUpActions, activeTab, filters, {
      nowIso,
      workspaceTimezone,
    });
    return sortFollowUpActions(matched, filters.sortBy, nowIso);
  }, [overview.followUpActions, activeTab, filters, nowIso, workspaceTimezone]);

  const boardActions = useMemo(() => {
    const matched = filterFollowUpActionsForBoard(overview.followUpActions, filters, {
      nowIso,
      workspaceTimezone,
    });
    return sortFollowUpActions(matched, filters.sortBy, nowIso);
  }, [overview.followUpActions, filters, nowIso, workspaceTimezone]);

  const filteredBlockers = useMemo(
    () => filterFlaggedBlockers(overview.flaggedBlockers, activeTab, filters),
    [overview.flaggedBlockers, activeTab, filters],
  );

  const drawerFilterCount = useMemo(
    () => countDrawerFilters(filters, { tab: activeTab, viewMode }),
    [filters, activeTab, viewMode],
  );

  const hasFilters = useMemo(
    () => hasAnyActiveFilters(filters, { tab: activeTab, viewMode }),
    [filters, activeTab, viewMode],
  );

  const tabCounts: Record<FollowUpTab, number> = {
    all: stats.activeTotal,
    actions: stats.activeActions,
    blockers: stats.openBlockers,
    archive: stats.resolvedCount,
  };

  const isBoardActive = viewMode === "board" && activeTab !== "blockers" && activeTab !== "archive";
  const hasVisibleListItems = filteredActions.length > 0 || filteredBlockers.length > 0;

  const openCreate = () => {
    setCreateInitialTaskId(undefined);
    setCreateInitialTitle(undefined);
    setCreateModalOpen(true);
  };

  const actionGroups =
    activeTab === "archive"
      ? filteredActions.length > 0
        ? [{ key: "archive", label: t(($) => $.followupsHub.archiveActionsTitle), items: filteredActions }]
        : []
      : groupFollowUpsByDue(filteredActions, { nowIso, workspaceTimezone }).map((group) => ({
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
    onDeleteAction: (item: FollowUpActionItem) => setDeleteTarget({ type: "action", item }),
    onDeleteUpdate: (update: FollowUpUpdate) => setDeleteTarget({ type: "update", update }),
    onSelectTask,
    onOpenCreateTaskModal: handleOpenCreateTaskForAction,
  };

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
          <p className="task-board-subtitle">{loading ? t(($) => $.followupsHub.subtitle) : summary}</p>
        </div>
      </header>

      {error && (
        <div className="banner-error" role="alert">
          {error}
        </div>
      )}

      <div className="today-board-card">
        <FollowUpsToolbar
          activeTab={activeTab}
          onSelectTab={handleTabChange}
          tabCounts={tabCounts}
          filters={filters}
          onFiltersChange={updateFilters}
          onResetFilters={handleResetFilters}
          drawerFilterCount={drawerFilterCount}
          hasActiveFilters={hasFilters}
          filtersOpen={filtersOpen}
          onToggleFilters={() => setFiltersOpen((prev) => !prev)}
          viewMode={viewMode}
          onViewModeChange={handleViewModeChange}
          onOpenCreateModal={openCreate}
          people={people}
          taskFilterTitle={taskFilterTitle}
        />

        <section
          id="followups-main-panel"
          role="tabpanel"
          aria-labelledby={`followups-tab-${activeTab}`}
          aria-live="polite"
          className="task-board-list-section followups-panel"
        >
          {loading ? (
            <div className="task-board-empty empty-calm">
              <p className="muted">{t(($) => $.followupsHub.loading)}</p>
            </div>
          ) : isBoardActive ? (
            <FollowUpsKanbanBoard
              items={boardActions}
              updates={overview.updates}
              people={people}
              workspaceTimezone={workspaceTimezone}
              {...rowHandlers}
            />
          ) : hasVisibleListItems ? (
            <>
              {filteredBlockers.length > 0 && (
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
              )}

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
                        people={people}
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
        onClose={() => {
          if (!isDeleting) setDeleteTarget(null);
        }}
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
        <p className="followup-delete-confirm-body">
          {deleteTarget?.type === "update"
            ? t(($) => $.followupsHub.deleteUpdateConfirm)
            : t(($) => $.followupsHub.deleteConfirm)}
        </p>
      </FollowUpModalShell>
    </section>
  );
}
