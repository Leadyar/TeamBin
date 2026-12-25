import type { KeyboardEvent, ReactNode, RefObject } from "react";
import type { TaskBoardFilter } from "../../lib/taskBoard";
import { useI18n } from "../../lib/i18n";

export interface StageOption {
  id: TaskBoardFilter;
  label: string;
  dotClass: string;
}

export interface TodayStageRailProps {
  activeStage: TaskBoardFilter;
  onSelectStage: (stage: TaskBoardFilter) => void;
  boardCounts: Record<TaskBoardFilter | "all", number>;
  numFmt: Intl.NumberFormat;
  stageOptions: StageOption[];
  stageButtonRefs: RefObject<Partial<Record<TaskBoardFilter, HTMLButtonElement | null>>>;
  onStageKeyDown: (event: KeyboardEvent<HTMLButtonElement>, stage: TaskBoardFilter) => void;
  /** Board-level actions shown at the end of the tab row (filter, create). */
  actions?: ReactNode;
}

export function TodayStageRail({
  activeStage,
  onSelectStage,
  boardCounts,
  numFmt,
  stageOptions,
  stageButtonRefs,
  onStageKeyDown,
  actions,
}: TodayStageRailProps) {
  const { t } = useI18n();

  const tabs = (
    <div className="task-board-rail" role="tablist" aria-label={t(($) => $.today.boardRailAria)}>
      {stageOptions.map((option) => (
        <button
          key={option.id}
          id={"today-stage-" + option.id}
          type="button"
          role="tab"
          aria-selected={activeStage === option.id}
          aria-controls="today-task-board"
          tabIndex={activeStage === option.id ? 0 : -1}
          className={["task-board-stage-tab", activeStage === option.id ? "active" : ""]
            .filter(Boolean)
            .join(" ")}
          ref={(element) => {
            if (stageButtonRefs.current) {
              stageButtonRefs.current[option.id] = element;
            }
          }}
          onClick={() => onSelectStage(option.id)}
          onKeyDown={(event) => onStageKeyDown(event, option.id)}
        >
          <span className={["task-board-stage-dot", option.dotClass].join(" ")} aria-hidden="true" />
          <span className="task-board-stage-label">{option.label}</span>
          <span className="task-board-stage-count">{numFmt.format(boardCounts[option.id])}</span>
        </button>
      ))}
    </div>
  );

  if (!actions) return tabs;

  return (
    <div className="task-board-toolbar">
      {tabs}
      {actions}
    </div>
  );
}
