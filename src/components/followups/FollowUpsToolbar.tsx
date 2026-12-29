import { useMemo, useRef, type KeyboardEvent } from "react";
import type { Person } from "../../lib/tauri";
import type { FollowUpFilterState, FollowUpSortBy, FollowUpTab, FollowUpViewMode } from "../../lib/followups";
import { intlLocale, useI18n } from "../../lib/i18n";
import { AssigneePicker } from "../shared/AssigneePicker";
import { FilterIcon, KanbanIcon, ListIcon, PlusIcon, SearchIcon, XIcon } from "../shared/Icons";

export interface FollowUpsToolbarProps {
  activeTab: FollowUpTab;
  onSelectTab: (tab: FollowUpTab) => void;
  /** Null until the list is loaded, so that unknown counts do not look like zero. */
  tabCounts: Record<FollowUpTab, number> | null;
  filters: FollowUpFilterState;
  onFiltersChange: (next: Partial<FollowUpFilterState>) => void;
  onResetFilters: () => void;
  drawerFilterCount: number;
  hasActiveFilters: boolean;
  /** How many of the items the filters leave, when something is filtered. */
  resultsLabel?: string | null;
  filtersOpen: boolean;
  onToggleFilters: () => void;
  viewMode: FollowUpViewMode;
  onViewModeChange: (mode: FollowUpViewMode) => void;
  onOpenCreateModal: () => void;
  people: Person[];
  taskFilterTitle?: string | null;
}

const TAB_ORDER: FollowUpTab[] = ["all", "actions", "blockers", "archive"];

/**
 * The Follow-ups card toolbar in the Home board style: stage rail on the
 * start side, view switch, filter toggle and the primary action on the end,
 * and a quiet filter drawer below.
 */
export function FollowUpsToolbar({
  activeTab,
  onSelectTab,
  tabCounts,
  filters,
  onFiltersChange,
  onResetFilters,
  drawerFilterCount,
  hasActiveFilters,
  resultsLabel,
  filtersOpen,
  onToggleFilters,
  viewMode,
  onViewModeChange,
  onOpenCreateModal,
  people,
  taskFilterTitle,
}: FollowUpsToolbarProps) {
  const { locale, dir, t } = useI18n();
  const tabRefs = useRef<Partial<Record<FollowUpTab, HTMLButtonElement | null>>>({});
  const numFmt = useMemo(() => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }), [locale]);

  const showStatusFilter = activeTab !== "blockers" && activeTab !== "archive" && viewMode !== "board";
  const showOwnerFilter = activeTab !== "blockers";
  const showDueFilter = activeTab !== "blockers" && activeTab !== "archive";
  const showLinkFilter = activeTab === "all" || activeTab === "actions";
  const showViewModeToggle = activeTab === "all" || activeTab === "actions";
  const filterButtonLabel = [t(($) => $.common.filters), resultsLabel].filter(Boolean).join(" · ");
  const canReset = hasActiveFilters || drawerFilterCount > 0;

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, current: FollowUpTab) {
    const idx = TAB_ORDER.indexOf(current);
    const forwardKey = dir === "rtl" ? "ArrowLeft" : "ArrowRight";
    const backwardKey = dir === "rtl" ? "ArrowRight" : "ArrowLeft";
    let next: number | null = null;
    if (event.key === forwardKey) next = (idx + 1) % TAB_ORDER.length;
    else if (event.key === backwardKey) next = (idx - 1 + TAB_ORDER.length) % TAB_ORDER.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = TAB_ORDER.length - 1;
    if (next === null) return;
    event.preventDefault();
    onSelectTab(TAB_ORDER[next]);
    tabRefs.current[TAB_ORDER[next]]?.focus();
  }

  const tabs: Array<{ id: FollowUpTab; label: string; dot?: string }> = [
    { id: "all", label: t(($) => $.common.all) },
    { id: "actions", label: t(($) => $.followupsHub.tabActions), dot: "task-board-dot-progress" },
    { id: "blockers", label: t(($) => $.followupsHub.tabBlockers), dot: "fu-dot-blocker" },
    { id: "archive", label: t(($) => $.followupsHub.tabArchive), dot: "task-board-dot-completed" },
  ];

  const createLabel = t(($) => $.followupsHub.newActionBtn);

  return (
    <>
      <div className="task-board-toolbar">
        <div className="task-board-rail followups-tab-rail" role="tablist" aria-label={t(($) => $.followupsHub.tabRailAria)}>
          {tabs.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                id={`followups-tab-${tab.id}`}
                ref={(el) => {
                  tabRefs.current[tab.id] = el;
                }}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls="followups-main-panel"
                tabIndex={selected ? 0 : -1}
                className={`task-board-stage-tab ${selected ? "active" : ""}`}
                onClick={() => onSelectTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, tab.id)}
              >
                {tab.dot && <span className={`task-board-stage-dot ${tab.dot}`} aria-hidden="true" />}
                <span className="task-board-stage-label">{tab.label}</span>
                {tabCounts && (
                  <span
                    className={`task-board-stage-count ${tab.id === "blockers" && tabCounts.blockers > 0 ? "is-alert" : ""}`}
                  >
                    {numFmt.format(tabCounts[tab.id])}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="task-board-list-actions">
          <button
            type="button"
            className="btn-cta"
            aria-label={createLabel}
            title={createLabel}
            onClick={onOpenCreateModal}
          >
            <span className="btn-cta-icon" aria-hidden="true"><PlusIcon size={16} /></span>
            <span className="btn-cta-label">{createLabel}</span>
          </button>
          {showViewModeToggle && (
            <div className={`fu-view-switch is-${viewMode}`} role="group" aria-label={t(($) => $.followupsHub.viewModeAria)}>
              <button
                type="button"
                className={`task-board-icon-btn ${viewMode === "list" ? "active" : ""}`}
                aria-pressed={viewMode === "list"}
                aria-label={t(($) => $.followupsHub.viewList)}
                title={t(($) => $.followupsHub.viewList)}
                onClick={() => onViewModeChange("list")}
              >
                <ListIcon size={16} />
              </button>
              <button
                type="button"
                className={`task-board-icon-btn ${viewMode === "board" ? "active" : ""}`}
                aria-pressed={viewMode === "board"}
                aria-label={t(($) => $.followupsHub.viewBoard)}
                title={t(($) => $.followupsHub.viewBoard)}
                onClick={() => onViewModeChange("board")}
              >
                <KanbanIcon size={16} />
              </button>
            </div>
          )}
          <button
            type="button"
            className={`task-board-icon-btn ${filtersOpen ? "active" : ""}`}
            aria-expanded={filtersOpen}
            aria-controls="followups-filter-drawer"
            aria-label={filterButtonLabel}
            title={filterButtonLabel}
            onClick={onToggleFilters}
          >
            <FilterIcon size={16} />
            {canReset && <span className="filter-dot" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {filtersOpen && (
        <div
          id="followups-filter-drawer"
          className="task-board-filter-drawer fu-filters"
          role="region"
          aria-label={t(($) => $.followupsHub.filterDrawerAria)}
        >
          <label className="fu-search">
            <SearchIcon size={14} />
            <input
              type="search"
              placeholder={t(($) => $.followupsHub.searchPlaceholder)}
              aria-label={t(($) => $.followupsHub.searchPlaceholder)}
              value={filters.searchQuery}
              onChange={(e) => onFiltersChange({ searchQuery: e.target.value })}
            />
          </label>

          {showStatusFilter && (
            <select
              className="quiet-select"
              aria-label={t(($) => $.common.allStatuses)}
              value={filters.statusFilter}
              onChange={(e) => onFiltersChange({ statusFilter: e.target.value })}
            >
              <option value="all">{t(($) => $.common.allStatuses)}</option>
              <option value="open">{t(($) => $.followupsHub.stageOpen)}</option>
              <option value="in_progress">{t(($) => $.followupsHub.stageInProgress)}</option>
            </select>
          )}

          <select
            className="quiet-select"
            aria-label={t(($) => $.common.priority)}
            value={filters.priorityFilter}
            onChange={(e) => onFiltersChange({ priorityFilter: e.target.value })}
          >
            <option value="all">{t(($) => $.common.allPriorities)}</option>
            <option value="urgent">{t(($) => $.followupsHub.priorityUrgent)}</option>
            <option value="high">{t(($) => $.followupsHub.priorityHigh)}</option>
            <option value="medium">{t(($) => $.followupsHub.priorityMedium)}</option>
            <option value="low">{t(($) => $.followupsHub.priorityLow)}</option>
          </select>

          {showDueFilter && (
            <select
              className="quiet-select"
              aria-label={t(($) => $.followupsHub.dueLabel)}
              value={filters.dueFilter}
              onChange={(e) => onFiltersChange({ dueFilter: e.target.value })}
            >
              <option value="all">{t(($) => $.followupsHub.filterDueAll)}</option>
              <option value="overdue">{t(($) => $.common.overdue)}</option>
              <option value="today">{t(($) => $.common.today)}</option>
              <option value="upcoming">{t(($) => $.followupsHub.filterDueUpcoming)}</option>
            </select>
          )}

          {showOwnerFilter && (
            <select
              className="quiet-select"
              aria-label={t(($) => $.common.owner)}
              value={filters.ownerFilter}
              onChange={(e) =>
                onFiltersChange({
                  ownerFilter: e.target.value,
                  assigneeIds: e.target.value === "self" ? [] : filters.assigneeIds,
                })
              }
            >
              <option value="all">{t(($) => $.followupsHub.filterAllOwners)}</option>
              <option value="self">{t(($) => $.followupsHub.filterOwnerSelf)}</option>
              <option value="person">{t(($) => $.followupsHub.filterOwnerTeam)}</option>
            </select>
          )}

          {showOwnerFilter && people.length > 0 && filters.ownerFilter !== "self" && (
            <AssigneePicker
              people={people}
              value={filters.assigneeIds}
              onChange={(ids) => onFiltersChange({ assigneeIds: ids })}
              label={t(($) => $.followupsHub.filterAssigneeAll)}
              compact
              multiple
              className="task-board-people-filter"
            />
          )}

          {showLinkFilter && (
            <select
              className="quiet-select"
              aria-label={t(($) => $.followupsHub.filterAllTaskLinks)}
              value={filters.linkFilter}
              onChange={(e) => onFiltersChange({ linkFilter: e.target.value })}
            >
              <option value="all">{t(($) => $.followupsHub.filterAllTaskLinks)}</option>
              <option value="linked">{t(($) => $.followupsHub.filterTaskLinked)}</option>
              <option value="standalone">{t(($) => $.followupsHub.filterStandalone)}</option>
            </select>
          )}

          <select
            className="quiet-select followups-sort-select"
            aria-label={t(($) => $.common.sort)}
            value={filters.sortBy}
            onChange={(e) => onFiltersChange({ sortBy: e.target.value as FollowUpSortBy })}
          >
            <option value="smart">{t(($) => $.followupsHub.sortSmart)}</option>
            <option value="due_asc">{t(($) => $.followupsHub.sortDueAsc)}</option>
            <option value="priority_desc">{t(($) => $.followupsHub.sortPriorityDesc)}</option>
            <option value="newest">{t(($) => $.followupsHub.sortNewest)}</option>
          </select>

          {resultsLabel && <span className="fu-results muted">{resultsLabel}</span>}

          {canReset && (
            <button type="button" className="chip-btn reset-filters-btn" onClick={onResetFilters}>
              <XIcon size={12} />
              <span>{t(($) => $.common.clearFilters)}</span>
            </button>
          )}
        </div>
      )}

      {filters.taskFilterId && (
        <div className="deadline-attention-bar fu-task-filter">
          <span className="deadline-attention-text">
            {t(($) => $.followupsHub.taskFilterActiveChip, {
              title: taskFilterTitle || t(($) => $.followupsHub.fallbackTaskTitle),
            })}
          </span>
          <button type="button" className="chip-btn" onClick={() => onFiltersChange({ taskFilterId: null })}>
            <XIcon size={12} />
            <span>{t(($) => $.common.clear)}</span>
          </button>
        </div>
      )}
    </>
  );
}
