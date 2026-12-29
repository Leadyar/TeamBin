import { useI18n } from "../../lib/i18n";
import { FilterIcon, PlusIcon } from "../shared/Icons";

export interface TodayBoardActionsProps {
  hasActiveFilters: boolean;
  filtersOpen?: boolean;
  onToggleFilters?: () => void;
  onOpenCreateModal: () => void;
}

/** Filter toggle and the single primary action of the Today board. */
export function TodayBoardActions({
  hasActiveFilters,
  filtersOpen = false,
  onToggleFilters,
  onOpenCreateModal,
}: TodayBoardActionsProps) {
  const { t } = useI18n();
  const createLabel = t(($) => $.today.createNewTaskBtn);

  return (
    <div className="task-board-list-actions">
      {onToggleFilters && (
        <button
          type="button"
          className={["task-board-icon-btn task-board-filter-btn", filtersOpen || hasActiveFilters ? "active" : ""]
            .filter(Boolean)
            .join(" ")}
          aria-expanded={filtersOpen}
          aria-label={t(($) => $.today.filterBtn)}
          title={t(($) => $.today.filterBtn)}
          onClick={onToggleFilters}
        >
          <FilterIcon size={16} />
          <span className="task-board-filter-label">{t(($) => $.today.filterBtn)}</span>
          {hasActiveFilters && <span className="filter-dot" aria-hidden="true" />}
        </button>
      )}

      <button
        type="button"
        className="btn-primary task-board-create-btn"
        aria-label={createLabel}
        title={createLabel}
        onClick={onOpenCreateModal}
      >
        <PlusIcon size={15} />
        <span className="task-board-create-label">{createLabel}</span>
      </button>
    </div>
  );
}
