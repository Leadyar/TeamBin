import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type KeyboardEvent as ReactKeyboardEvent,
  type SetStateAction,
} from "react";
import {
  createReview,
  deleteReview,
  getTaskAssigneeIds,
  getTaskLabels,
  setTaskVerificationStatus,
  type Person,
  type Review,
  type TaskInstance,
  type TaskLabel,
  type TaskTemplate,
  type Team,
} from "../../lib/tauri";
import type { TaskJiraLink } from "../../lib/tauri/jira";
import {
  dateKeyInTimezone,
  formatCommandError,
  formatDayHeading,
  formatInWorkspaceTimezone,
} from "../../lib/format";
import { intlLocale, useI18n, type CalendarSystem } from "../../lib/i18n";
import { getPersonDisplayName } from "../../lib/people";
import { diffCalendarDays } from "../../lib/deadline";
import {
  computeReviewStats,
  countActiveReviewFilters,
  filterReviewableTasks,
  isReviewableTask,
  sortReviewableTasks,
  type ReviewFilterTab,
  type ReviewImportanceFilter,
  type ReviewSortBy,
  type ReviewStageFilter,
} from "../../lib/taskReview";
import { AssigneePicker } from "../shared/AssigneePicker";
import { FilterIcon, RotateCcwIcon, SearchIcon, XIcon } from "../shared/Icons";
import { PageNotice, PageNotices } from "../shared/PageNotice";
import { EMPTY_REVIEW_DRAFT, ReviewRow, type ReviewDraft } from "./ReviewRow";

const NO_REVIEWS: Review[] = [];

export interface TaskReviewViewProps {
  workspaceId: string;
  workspaceName?: string;
  workspaceTimezone: string;
  todayKey: string;
  tasks: TaskInstance[];
  templates: TaskTemplate[];
  people: Person[];
  teams?: Team[];
  taskLabels: TaskLabel[];
  jiraLinks: TaskJiraLink[];
  /** Newest first, as the backend lists them. */
  reviews?: Review[];
  onReviewsChanged?: () => void;
  /** Unsent notes by task. The parent keeps them, so leaving the page does not lose the text. */
  drafts: ReadonlyMap<string, ReviewDraft>;
  onDraftsChange: Dispatch<SetStateAction<ReadonlyMap<string, ReviewDraft>>>;
  onInspectTask: (taskId: string) => void;
  onTaskUpdated: (task: TaskInstance) => void;
}

export function TaskReviewView({
  workspaceId,
  workspaceName,
  workspaceTimezone,
  todayKey,
  tasks,
  templates,
  people,
  teams,
  taskLabels,
  jiraLinks,
  reviews = NO_REVIEWS,
  onReviewsChanged,
  drafts,
  onDraftsChange,
  onInspectTask,
  onTaskUpdated,
}: TaskReviewViewProps) {
  const { t, locale, dir, calendarSystem } = useI18n();
  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );

  const [activeTab, setActiveTab] = useState<ReviewFilterTab>("unverified");
  const [stageFilter, setStageFilter] = useState<ReviewStageFilter>("all");
  const [importanceFilter, setImportanceFilter] = useState<ReviewImportanceFilter>("all");
  const [assigneeFilter, setAssigneeFilter] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<ReviewSortBy>("smart");
  const [searchQuery, setSearchQuery] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [busyTaskIds, setBusyTaskIds] = useState<ReadonlySet<string>>(new Set());
  /**
   * The open task is the first of these that is on the list, so a decided task gives way to the
   * next one. Null opens the first finished task without a verdict: the one to begin with.
   */
  const [openOrder, setOpenOrder] = useState<readonly string[] | null>(null);
  /** The last failed change by task: the verdict it was for, and why it failed. */
  const [errors, setErrors] = useState<
    ReadonlyMap<string, { verdict: TaskInstance["verificationStatus"]; message: string }>
  >(new Map());

  /** The last verdict, so it can be confirmed and undone after its row has left the tab. */
  const [notice, setNotice] = useState<{
    task: TaskInstance;
    verdict: TaskInstance["verificationStatus"];
    review: { id: string; draft: ReviewDraft } | null;
  } | null>(null);

  /** Undo restores the status before the verdict, so it is only for a task that still has the verdict. */
  const currentNotice =
    notice &&
    tasks.some((task) => task.id === notice.task.id && task.verificationStatus === notice.verdict)
      ? notice
      : null;

  /** Tasks to focus after a change, best first: its row may be gone with the focused button. */
  const focusAfterChange = useRef<string[] | null>(null);
  const tabRefs = useRef<Partial<Record<ReviewFilterTab, HTMLButtonElement | null>>>({});

  const templateMap = useMemo(
    () => new Map(templates.map((tpl) => [tpl.id, tpl])),
    [templates],
  );
  const templateNamesById = useMemo(
    () => new Map(templates.map((tpl) => [tpl.id, tpl.name])),
    [templates],
  );
  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const personNamesById = useMemo(
    () => new Map(people.map((p) => [p.id, getPersonDisplayName(p)])),
    [people],
  );
  const labelColorMap = useMemo(
    () => new Map(taskLabels.map((l) => [l.name, l.color])),
    [taskLabels],
  );
  const jiraByTaskId = useMemo(() => {
    const map = new Map<string, TaskJiraLink[]>();
    for (const link of jiraLinks) {
      const list = map.get(link.taskInstanceId) ?? [];
      list.push(link);
      map.set(link.taskInstanceId, list);
    }
    return map;
  }, [jiraLinks]);

  const lastReviewByTaskId = useMemo(() => {
    const map = new Map<string, Review>();
    for (const review of reviews) {
      if (!map.has(review.taskInstanceId)) map.set(review.taskInstanceId, review);
    }
    return map;
  }, [reviews]);

  const stats = useMemo(() => computeReviewStats(tasks), [tasks]);

  const reviewableTasks = useMemo(
    () => tasks.filter(isReviewableTask),
    [tasks],
  );

  const tabBaseCount = useMemo(() => {
    if (activeTab === "all") return reviewableTasks.length;
    return reviewableTasks.filter((task) => task.verificationStatus === activeTab).length;
  }, [reviewableTasks, activeTab]);

  const filteredTasks = useMemo(
    () =>
      filterReviewableTasks(
        reviewableTasks,
        {
          tab: activeTab,
          stage: stageFilter,
          importance: importanceFilter,
          assigneeId: assigneeFilter,
          searchQuery,
        },
        {
          templateNamesById,
          personNamesById,
          jiraLinksByTaskId: jiraByTaskId,
        },
      ),
    [
      reviewableTasks,
      activeTab,
      stageFilter,
      importanceFilter,
      assigneeFilter,
      searchQuery,
      templateNamesById,
      personNamesById,
      jiraByTaskId,
    ],
  );

  const sortedTasks = useMemo(
    () => sortReviewableTasks(filteredTasks, sortBy),
    [filteredTasks, sortBy],
  );

  const activeFilterCount = countActiveReviewFilters({
    stage: stageFilter,
    importance: importanceFilter,
    assigneeId: assigneeFilter,
  });
  const hasNarrowingFilters = activeFilterCount > 0 || searchQuery.trim().length > 0;
  const hasAnyFilterOrSort = hasNarrowingFilters || sortBy !== "smart";

  function handleClearAllFilters() {
    setStageFilter("all");
    setImportanceFilter("all");
    setAssigneeFilter(null);
    setSearchQuery("");
    setSortBy("smart");
  }

  function clearError(taskId: string) {
    setErrors((curr) => {
      const next = new Map(curr);
      next.delete(taskId);
      return next;
    });
  }

  /** Runs one change of a task: its row is busy meanwhile and shows the error. */
  async function runForTask(
    taskId: string,
    verdict: TaskInstance["verificationStatus"],
    change: () => Promise<void>,
  ) {
    if (busyTaskIds.has(taskId)) return;
    setBusyTaskIds((curr) => new Set(curr).add(taskId));
    clearError(taskId);
    try {
      await change();
    } catch (reason) {
      setErrors((curr) => new Map(curr).set(taskId, { verdict, message: formatCommandError(reason) }));
    } finally {
      setBusyTaskIds((curr) => {
        const next = new Set(curr);
        next.delete(taskId);
        return next;
      });
    }
  }

  function applyVerdict(updated: TaskInstance, isUndo = false) {
    const { ids, openId: openNow } = shownRef.current;
    const at = ids.indexOf(updated.id);
    const next = [updated.id, ...ids.slice(at + 1), ...ids.slice(0, Math.max(at, 0)).reverse()];
    // The user may have opened another task while this one was saved.
    if (isUndo || openNow === updated.id) setOpenOrder(next);
    // WebKit does not focus a button on click; then there is no focus to keep.
    if (document.activeElement !== document.body) focusAfterChange.current = next;
    onTaskUpdated(updated);
  }

  useEffect(() => {
    const ids = focusAfterChange.current;
    focusAfterChange.current = null;
    if (!ids || (document.activeElement && document.activeElement !== document.body)) return;
    const next = ids.map((id) => document.getElementById(`review-title-${id}`)).find(Boolean);
    (next?.closest("button") ?? tabRefs.current[activeTab])?.focus();
  });

  function handleUndo() {
    if (!currentNotice) return;
    const { task, review } = currentNotice;
    void runForTask(task.id, task.verificationStatus, async () => {
      if (review) {
        await deleteReview(workspaceId, review.id).catch((reason: unknown) => {
          // Already deleted in the task drawer: nothing is left to take back.
          if ((reason as { code?: string } | null)?.code !== "not_found") throw reason;
        });
        // Undo can be tried again if the verdict fails below, but the review is gone.
        setNotice((curr) => (curr?.task.id === task.id ? { ...curr, review: null } : curr));
        // A note that was started since then is newer than the one that comes back.
        onDraftsChange((curr) => {
          const { note, score } = curr.get(task.id) ?? EMPTY_REVIEW_DRAFT;
          return note.trim() || score !== null ? curr : new Map(curr).set(task.id, review.draft);
        });
        onReviewsChanged?.();
      }
      const updated = await setTaskVerificationStatus(workspaceId, task.id, task.verificationStatus);
      setNotice((curr) => (curr?.task.id === task.id ? null : curr));
      applyVerdict(updated, true);
    });
  }

  function setDraft(taskId: string, draft: ReviewDraft) {
    onDraftsChange((curr) => new Map(curr).set(taskId, draft));
  }

  async function handleQuickVerdict(task: TaskInstance, verdict: TaskInstance["verificationStatus"]) {
    if (task.verificationStatus === verdict) return;
    return runForTask(task.id, verdict, async () => {
      const updated = await setTaskVerificationStatus(workspaceId, task.id, verdict);
      setNotice({ task, verdict, review: null });
      applyVerdict(updated);
    });
  }

  function handleSubmitNoteReview(
    task: TaskInstance,
    verdict: "approved" | "rejected",
    draft: ReviewDraft,
  ) {
    return runForTask(task.id, verdict, async () => {
      const review = await createReview(workspaceId, task.id, verdict, draft.note.trim(), null, {
        qualityScore: draft.score,
        issueFlag: verdict === "rejected",
      });
      let updated: TaskInstance;
      try {
        updated = await setTaskVerificationStatus(workspaceId, task.id, verdict);
      } catch (reason) {
        // The note stays open to try again; without this, each try adds a review.
        await deleteReview(workspaceId, review.id).catch(() => undefined);
        throw reason;
      }
      onReviewsChanged?.();
      setNotice({ task, verdict, review: { id: review.id, draft } });
      applyVerdict(updated);
      setDraft(task.id, EMPTY_REVIEW_DRAFT);
    });
  }

  function titleOf(task: TaskInstance) {
    return templateMap.get(task.templateId)?.name ?? t(($) => $.taskRow.fallbackTask);
  }

  const tabs: Array<{ id: ReviewFilterTab; label: string; count: number; dot?: string }> = [
    {
      id: "unverified",
      dot: "task-board-dot-open",
      label: t(($) => $.reviewsHub.tabUnverified),
      count: stats.unverified,
    },
    {
      id: "rejected",
      dot: "rv-dot-rejected",
      label: t(($) => $.reviewsHub.tabRejected),
      count: stats.rejected,
    },
    {
      id: "approved",
      dot: "task-board-dot-completed",
      label: t(($) => $.reviewsHub.tabApproved),
      count: stats.approved,
    },
    {
      id: "all",
      label: t(($) => $.common.all),
      count: stats.total,
    },
  ];

  function handleTabKeyDown(
    event: ReactKeyboardEvent<HTMLButtonElement>,
    currentIndex: number,
  ) {
    // In right-to-left layouts "forward" points left.
    const forwardKey = dir === "rtl" ? "ArrowLeft" : "ArrowRight";
    const backwardKey = dir === "rtl" ? "ArrowRight" : "ArrowLeft";
    let nextIndex: number | null = null;

    if (event.key === forwardKey) {
      nextIndex = (currentIndex + 1) % tabs.length;
    } else if (event.key === backwardKey) {
      nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = tabs.length - 1;
    }

    if (nextIndex === null) return;
    event.preventDefault();
    const targetTab = tabs[nextIndex];
    selectTab(targetTab.id);
    tabRefs.current[targetTab.id]?.focus();
  }

  function daysLeftOf(task: TaskInstance): number | null {
    return task.dueAt ? diffCalendarDays(todayKey, dateKeyInTimezone(task.dueAt, workspaceTimezone)) : null;
  }

  const isLate = (task: TaskInstance) => (daysLeftOf(task) ?? 0) < 0;

  const groups = (["ready_for_deploy", "in_progress"] as const)
    .map((stage) => ({ stage, items: sortedTasks.filter((task) => task.executionStatus === stage) }))
    .filter((group) => group.items.length > 0);

  const shownIds = groups.flatMap((group) => group.items.map((item) => item.id));
  const openId =
    openOrder === null
      ? (sortedTasks.find(
          (task) => task.executionStatus === "ready_for_deploy" && task.verificationStatus === "unverified",
        )?.id ?? null)
      : (openOrder.find((id) => shownIds.includes(id)) ?? null);
  /** What is on screen now, for a verdict that is saved later. */
  const shownRef = useRef({ ids: shownIds, openId });
  useEffect(() => {
    shownRef.current = { ids: shownIds, openId };
  });

  function selectTab(tab: ReviewFilterTab) {
    setActiveTab(tab);
    setOpenOrder(null);
  }

  /** The task that was just opened by hand: it must be fully on screen. */
  const openedByHand = useRef<string | null>(null);

  function toggleTask(taskId: string) {
    const opens = taskId !== openId;
    openedByHand.current = opens ? taskId : null;
    setOpenOrder(opens ? [taskId] : []);
  }

  useEffect(() => {
    if (!openedByHand.current) return;
    // The task that closed above it has moved it up.
    const row = document.getElementById(`review-title-${openedByHand.current}`)?.closest("li");
    openedByHand.current = null;
    row?.scrollIntoView?.({ block: "nearest" });
  }, [openId]);

  const showingCount = t(($) => $.reviewsHub.showingCount, {
    shown: numFmt.format(sortedTasks.length),
    total: numFmt.format(tabBaseCount),
  });
  // Filters stay active while their drawer is closed, so the button tells about them.
  const filterButtonLabel = hasNarrowingFilters
    ? `${t(($) => $.common.filters)} · ${showingCount}`
    : t(($) => $.common.filters);

  /** An error is out of date once the task got that verdict in another way, e.g. in the drawer. */
  function errorOf(task: TaskInstance) {
    const error = errors.get(task.id);
    return error && error.verdict !== task.verificationStatus ? error.message : null;
  }

  /** Errors whose row is not on screen, e.g. after the tab was changed. */
  const hiddenErrors = tasks.filter((task) => errorOf(task) && !sortedTasks.includes(task));

  const lateTasks = sortReviewableTasks(
    reviewableTasks.filter(
      (task) => task.executionStatus === "in_progress" && task.verificationStatus !== "approved" && isLate(task),
    ),
  );

  /** Opens the task that is late the longest, in the tab where it is. */
  function showLateTask() {
    const [task] = lateTasks;
    handleClearAllFilters();
    setActiveTab(task.verificationStatus);
    openedByHand.current = task.id;
    setOpenOrder([task.id]);
  }

  return (
    <section className="daily-stage task-board-stage reviews-stage" aria-labelledby="reviews-heading">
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
            <h1 id="reviews-heading">{t(($) => $.nav.reviews)}</h1>
          </div>
          <p className="task-board-subtitle">
            {stats.readyToReview > 0
              ? t(($) => $.reviewsHub.decide, { count: stats.readyToReview })
              : t(($) => $.reviewsHub.decideNone)}
            {lateTasks.length > 0 && (
              <button type="button" className="rv-late" onClick={showLateTask}>
                {t(($) => $.reviewsHub.lateUnfinished, { count: lateTasks.length })}
              </button>
            )}
          </p>
        </div>
      </header>

      <div className="today-board-card">
        <div className="task-board-toolbar">
          <div className="task-board-rail" role="tablist" aria-label={t(($) => $.reviewsHub.tabsLabel)}>
            {tabs.map((tab, index) => {
              const isSelected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[tab.id] = el;
                  }}
                  id={`review-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  aria-controls="reviews-main-panel"
                  tabIndex={isSelected ? 0 : -1}
                  className={`task-board-stage-tab ${isSelected ? "active" : ""}`}
                  onClick={() => selectTab(tab.id)}
                  onKeyDown={(event) => handleTabKeyDown(event, index)}
                >
                  {tab.dot && <span className={`task-board-stage-dot ${tab.dot}`} aria-hidden="true" />}
                  <span className="task-board-stage-label">{tab.label}</span>
                  <span className="task-board-stage-count">{numFmt.format(tab.count)}</span>
                </button>
              );
            })}
          </div>

          <div className="task-board-list-actions">
            <button
              type="button"
              className={`task-board-icon-btn ${filtersOpen ? "active" : ""}`}
              aria-expanded={filtersOpen}
              aria-controls="reviews-filter-drawer"
              aria-label={filterButtonLabel}
              title={filterButtonLabel}
              onClick={() => setFiltersOpen((prev) => !prev)}
            >
              <FilterIcon size={16} />
              {hasAnyFilterOrSort && <span className="filter-dot" aria-hidden="true" />}
            </button>
          </div>
        </div>

        {filtersOpen && (
          <div
            id="reviews-filter-drawer"
            className="task-board-filter-drawer rv-filters"
            role="region"
            aria-label={t(($) => $.reviewsHub.filtersTitle)}
          >
            <label className="rv-search">
              <SearchIcon size={14} aria-hidden="true" />
              <input
                type="search"
                aria-label={t(($) => $.reviewsHub.searchLabel)}
                placeholder={t(($) => $.reviewsHub.searchPlaceholder)}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </label>
            <select
              className="quiet-select"
              aria-label={t(($) => $.reviewsHub.stageFilterLabel)}
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value as ReviewStageFilter)}
            >
              <option value="all">{t(($) => $.reviewsHub.stageAll)}</option>
              <option value="ready_for_deploy">{t(($) => $.reviewsHub.stageReadyForDeploy)}</option>
              <option value="in_progress">{t(($) => $.reviewsHub.stageInProgress)}</option>
            </select>
            <select
              className="quiet-select"
              aria-label={t(($) => $.common.priority)}
              value={importanceFilter}
              onChange={(e) => setImportanceFilter(e.target.value as ReviewImportanceFilter)}
            >
              <option value="all">{t(($) => $.common.allPriorities)}</option>
              <option value="critical">{t(($) => $.badges.importance.critical)}</option>
              <option value="high">{t(($) => $.badges.importance.high)}</option>
              <option value="medium">{t(($) => $.badges.importance.medium)}</option>
              <option value="low">{t(($) => $.badges.importance.low)}</option>
            </select>
            {people.length > 0 && (
              <AssigneePicker
                people={people}
                teams={teams}
                value={assigneeFilter ? [assigneeFilter] : []}
                onChange={(ids) => setAssigneeFilter(ids[0] ?? null)}
                label={t(($) => $.reviewsHub.assigneeAll)}
                compact
                multiple={false}
                className="task-board-people-filter"
              />
            )}
            <select
              className="quiet-select"
              aria-label={t(($) => $.common.sort)}
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as ReviewSortBy)}
            >
              <option value="smart">{t(($) => $.reviewsHub.sortSmart)}</option>
              <option value="due_asc">{t(($) => $.reviewsHub.sortDueAsc)}</option>
              <option value="importance_desc">{t(($) => $.reviewsHub.sortImportanceDesc)}</option>
            </select>
            {hasNarrowingFilters && (
              <span className="rv-showing">{showingCount}</span>
            )}
            {hasAnyFilterOrSort && (
              <button type="button" className="chip-btn" onClick={handleClearAllFilters}>
                <XIcon size={12} />
                <span>{t(($) => $.common.clearFilters)}</span>
              </button>
            )}
          </div>
        )}

        <section
          id="reviews-main-panel"
          role="tabpanel"
          aria-labelledby={`review-tab-${activeTab}`}
          className="task-board-list-section rv-panel"
        >
          {groups.length === 0 ? (
            <div className="task-board-empty empty-calm">
              {hasNarrowingFilters ? (
                <>
                  <p>{t(($) => $.reviewsHub.emptyFilteredTitle)}</p>
                  <p className="muted">{t(($) => $.reviewsHub.emptyFilteredSubtitle)}</p>
                  <button type="button" className="chip-btn" onClick={handleClearAllFilters}>
                    {t(($) => $.common.clearFilters)}
                  </button>
                </>
              ) : (
                <>
                  <p>
                    {activeTab === "unverified"
                      ? t(($) => $.reviewsHub.emptyAllReviewedTitle)
                      : t(($) => $.reviewsHub.emptyTabTitle)}
                  </p>
                  <p className="muted">
                    {activeTab === "unverified"
                      ? t(($) => $.reviewsHub.emptyAllReviewedSubtitle)
                      : t(($) => $.reviewsHub.emptyTabSubtitle)}
                  </p>
                </>
              )}
            </div>
          ) : (
            groups.map((group) => (
              <div key={group.stage} className={`rv-group is-${group.stage}`}>
                <header className="rv-group-head">
                  <h2>
                    {group.stage === "ready_for_deploy"
                      ? t(($) => $.reviewsHub.stageReadyForDeploy)
                      : t(($) => $.reviewsHub.stageInProgress)}{" "}
                    <span className="rv-group-count">{numFmt.format(group.items.length)}</span>
                  </h2>
                  {activeTab === "unverified" && (
                    <p>
                      {group.stage === "ready_for_deploy"
                        ? t(($) => $.reviewsHub.readyHint)
                        : t(($) => $.reviewsHub.progressHint)}
                    </p>
                  )}
                </header>
                <ul className="rv-list">
                  {group.items.map((task) => {
                    const labelName = getTaskLabels(task)[0] ?? null;
                    return (
                      <ReviewRow
                        key={task.id}
                        task={task}
                        title={titleOf(task)}
                        assignees={getTaskAssigneeIds(task)
                          .map((id) => personMap.get(id))
                          .filter((p): p is Person => Boolean(p))}
                        teams={teams}
                        label={
                          labelName ? { name: labelName, color: labelColorMap.get(labelName) ?? "var(--accent)" } : null
                        }
                        daysLeft={daysLeftOf(task)}
                        startedOn={formatDayHeading(
                          dateKeyInTimezone(task.startAt ?? task.createdAt, workspaceTimezone),
                          locale,
                          calendarSystem as CalendarSystem,
                        )}
                        lastReview={lastReviewByTaskId.get(task.id) ?? null}
                        jiraLinks={jiraByTaskId.get(task.id) ?? []}
                        workspaceTimezone={workspaceTimezone}
                        showVerdict={activeTab === "all"}
                        busy={busyTaskIds.has(task.id)}
                        error={errorOf(task)}
                        open={openId === task.id}
                        draft={drafts.get(task.id) ?? EMPTY_REVIEW_DRAFT}
                        onDraftChange={(draft) => setDraft(task.id, draft)}
                        onInspect={() => onInspectTask(task.id)}
                        onVerdict={(verdict) => void handleQuickVerdict(task, verdict)}
                        onToggle={() => toggleTask(task.id)}
                        onSubmitNote={(verdict, draft) => void handleSubmitNoteReview(task, verdict, draft)}
                      />
                    );
                  })}
                </ul>
              </div>
            ))
          )}
        </section>
      </div>

      <PageNotices>
        {hiddenErrors.map((task) => (
          <PageNotice key={task.id} isError onDismiss={() => clearError(task.id)}>
            <bdi dir="auto">{titleOf(task)}</bdi>: {errorOf(task)}
          </PageNotice>
        ))}
        {currentNotice && (
          <PageNotice
            action={{
              icon: <RotateCcwIcon size={14} />,
              label: t(($) => $.common.undo),
              busy: busyTaskIds.has(currentNotice.task.id),
              onClick: handleUndo,
            }}
            onDismiss={() => setNotice(null)}
          >
            {t(($) => $.reviewsHub.notice[currentNotice.verdict], { title: titleOf(currentNotice.task) })}
          </PageNotice>
        )}
      </PageNotices>
    </section>
  );
}
