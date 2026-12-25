import type { ImportanceLevel, Person, Team } from "../../lib/tauri";
import { useI18n } from "../../lib/i18n";
import { FlagIcon } from "../shared/Icons";
import { AssigneePicker } from "../shared/AssigneePicker";
import { ImportanceSelect } from "../shared/ImportanceSelect";

export interface TodayFilterDrawerProps {
  isOpen: boolean;
  people: Person[];
  teams?: Team[];
  selectedPersonIds: string[];
  onSelectedPersonIdsChange: (ids: string[]) => void;
  minImportance: ImportanceLevel;
  onMinImportanceChange: (level: ImportanceLevel) => void;
  onlyDeadlines: boolean;
  onOnlyDeadlinesChange: (only: boolean) => void;
}

export function TodayFilterDrawer({
  isOpen,
  people,
  teams = [],
  selectedPersonIds,
  onSelectedPersonIdsChange,
  minImportance,
  onMinImportanceChange,
  onlyDeadlines,
  onOnlyDeadlinesChange,
}: TodayFilterDrawerProps) {
  const { t } = useI18n();

  if (!isOpen) {
    return null;
  }

  return (
    <div className="task-board-filter-drawer">
      {people.length > 0 && (
        <AssigneePicker
          people={people}
          teams={teams}
          value={selectedPersonIds}
          onChange={onSelectedPersonIdsChange}
          label={t(($) => $.common.allPeople)}
          compact
          multiple
          className="task-board-people-filter"
        />
      )}

      <ImportanceSelect
        className="quiet-select"
        mode="filter"
        value={minImportance}
        onChange={onMinImportanceChange}
      />

      <button
        type="button"
        className={["chip-btn", onlyDeadlines ? "active" : ""].filter(Boolean).join(" ")}
        aria-pressed={onlyDeadlines}
        onClick={() => onOnlyDeadlinesChange(!onlyDeadlines)}
      >
        <FlagIcon size={12} />
        <span>{t(($) => $.deadline.onlyDeadlines)}</span>
      </button>
    </div>
  );
}
