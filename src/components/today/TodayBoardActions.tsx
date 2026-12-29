import { useI18n } from "../../lib/i18n";
import { FilterIcon, PlusIcon } from "../shared/Icons";

export interface TodayBoardActionsProps {
  hasActiveFilters: boolean;
  filtersOpen?: boolean;
  onToggleFilters?: () => void;
  onOpenCreateModal: () => void;
}

/** The primary action of the Today board, then the filter toggle. */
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
      <button
        type="button"
        className="btn-cta"
        aria-label={createLabel}
        title={createLabel}
        onClick={onOpenCreateModal}
      >
        <span className="btn-cta-icon" aria-hidden="true">
          <PlusIcon size={16} />
        </span>
        <span className="btn-cta-label">{createLabel}</span>
      </button>

      {onToggleFilters && (
        <button
          type="button"
          className={["task-board-icon-btn", filtersOpen || hasActiveFilters ? "active" : ""]
            .filter(Boolean)
            .join(" ")}
          aria-expanded={filtersOpen}
          aria-label={t(($) => $.today.filterBtn)}
          title={t(($) => $.today.filterBtn)}
          onClick={onToggleFilters}
        >
          <FilterIcon size={16} />
          {hasActiveFilters && <span className="filter-dot" aria-hidden="true" />}
        </button>
      )}
    </div>
  );
}
