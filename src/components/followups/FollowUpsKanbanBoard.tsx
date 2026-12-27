import { useMemo, useState } from "react";
import type { FollowUpAction, FollowUpActionItem, FollowUpUpdate, Person, Team } from "../../lib/tauri";
import { intlLocale, useI18n } from "../../lib/i18n";
import { FollowUpRow } from "./FollowUpRow";

export interface FollowUpsKanbanBoardProps {
  items: FollowUpActionItem[];
  updates: FollowUpUpdate[];
  busyIds?: ReadonlySet<string>;
  people: Person[];
  teams?: Team[];
  nowIso?: string;
  workspaceTimezone: string;
  onAdvanceStatus: (item: FollowUpActionItem, nextStatus: FollowUpAction["status"]) => void;
  onOpenResolveModal: (item: FollowUpActionItem, defaultCreateTask?: boolean) => void;
  onOpenAddUpdateModal: (item: FollowUpActionItem) => void;
  onOpenEditModal: (item: FollowUpActionItem) => void;
  onDeleteAction: (item: FollowUpActionItem) => void;
  onDeleteUpdate: (update: FollowUpUpdate) => void;
  onSelectTask: (taskId: string) => void;
  onOpenCreateTaskModal?: (item: FollowUpActionItem) => void;
}

type BoardStageId = "open" | "in_progress" | "completed";

export function FollowUpsKanbanBoard({
  items,
  updates,
  busyIds,
  people,
  teams,
  nowIso,
  workspaceTimezone,
  onAdvanceStatus,
  onOpenResolveModal,
  onOpenAddUpdateModal,
  onOpenEditModal,
  onDeleteAction,
  onDeleteUpdate,
  onSelectTask,
  onOpenCreateTaskModal,
}: FollowUpsKanbanBoardProps) {
  const { locale, t } = useI18n();
  const [mobileStage, setMobileStage] = useState<BoardStageId>("open");

  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );

  const openItems = items.filter((i) => i.status === "open");
  const inProgressItems = items.filter((i) => i.status === "in_progress");
  const completedItems = items.filter((i) => i.status === "completed");

  const columns: Array<{
    id: BoardStageId;
    title: string;
    items: FollowUpActionItem[];
    tone: string;
  }> = [
    {
      id: "open",
      title: t(($) => $.followupsHub.stageOpen),
      items: openItems,
      tone: "blue",
    },
    {
      id: "in_progress",
      title: t(($) => $.followupsHub.stageInProgress),
      items: inProgressItems,
      tone: "amber",
    },
    {
      id: "completed",
      title: t(($) => $.followupsHub.stageCompleted),
      items: completedItems,
      tone: "green",
    },
  ];

  return (
    <div className="followups-kanban-shell">
      {/* Mobile-only stage selector so narrow screens avoid 3 stacked empty/tall columns or horizontal swipe conflicts */}
      <div className="followups-mobile-stage-tabs" role="tablist" aria-label={t(($) => $.followupsHub.mobileStageBoardAria)}>
        {columns.map((col) => {
          const isSelected = mobileStage === col.id;
          return (
            <button
              key={col.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              className={`followups-mobile-stage-tab tone-${col.tone} ${isSelected ? "is-active" : ""}`}
              onClick={() => setMobileStage(col.id)}
            >
              <span className="kanban-stage-dot" aria-hidden="true" />
              <span>{col.title}</span>
              <span className="followups-mobile-stage-count">{numFmt.format(col.items.length)}</span>
            </button>
          );
        })}
      </div>

      <div className="followups-kanban-board">
        {columns.map((col) => (
          <section
            key={col.id}
            className={`kanban-stage-column tone-${col.tone} ${mobileStage === col.id ? "is-mobile-visible" : ""}`}
            aria-label={col.title}
          >
            <div className="kanban-column-header">
              <div className="kanban-column-title-wrap">
                <span className="kanban-stage-dot" aria-hidden="true" />
                <h3 className="kanban-column-title">{col.title}</h3>
              </div>
              <span className="kanban-column-count">{numFmt.format(col.items.length)}</span>
            </div>

            <div className="kanban-column-body">
              {col.items.length === 0 ? (
                <div className="kanban-empty-column muted">
                  <span>{t(($) => $.followupsHub.emptyColumn)}</span>
                </div>
              ) : (
                <ul className="fu-list">
                  {col.items.map((item) => (
                  <FollowUpRow
                    key={item.id}
                    item={item}
                    updates={updates}
                    people={people}
                    teams={teams}
                    nowIso={nowIso}
                    workspaceTimezone={workspaceTimezone}
                    compact
                    busy={busyIds?.has(item.id)}
                    onAdvanceStatus={onAdvanceStatus}
                    onOpenResolveModal={onOpenResolveModal}
                    onOpenAddUpdateModal={onOpenAddUpdateModal}
                    onOpenEditModal={onOpenEditModal}
                    onDeleteAction={onDeleteAction}
                    onDeleteUpdate={onDeleteUpdate}
                    onSelectTask={onSelectTask}
                    onOpenCreateTaskModal={onOpenCreateTaskModal}
                  />
                  ))}
                </ul>
              )}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
