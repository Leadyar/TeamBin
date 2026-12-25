import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { FollowUpAction, FollowUpActionItem, FollowUpUpdate, Person } from "../../lib/tauri";
import { followUpPriorityToImportance, isFollowUpOverdue } from "../../lib/followups";
import { formatInWorkspaceTimezone } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { PersonAvatar } from "../shared/PersonAvatar";
import {
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  CornerDownRightIcon,
  EditIcon,
  LinkIcon,
  MessageSquareIcon,
  MoreVerticalIcon,
  PlayIcon,
  PlusIcon,
  RotateCcwIcon,
  TrashIcon,
  UserIcon,
  XIcon,
} from "../shared/Icons";
import { getPersonDisplayName } from "../../lib/people";

export interface FollowUpRowProps {
  item: FollowUpActionItem;
  updates: FollowUpUpdate[];
  people: Person[];
  workspaceTimezone: string;
  /** Board columns: hide the status-implied primary button text. */
  compact?: boolean;
  onAdvanceStatus: (item: FollowUpActionItem, nextStatus: FollowUpAction["status"]) => void;
  onOpenResolveModal: (item: FollowUpActionItem, defaultCreateTask?: boolean) => void;
  onOpenAddUpdateModal: (item: FollowUpActionItem) => void;
  onOpenEditModal: (item: FollowUpActionItem) => void;
  onDeleteAction: (item: FollowUpActionItem) => void;
  onSelectTask: (taskId: string) => void;
  onOpenCreateTaskModal?: (item: FollowUpActionItem) => void;
}

/** One follow-up action as a compact list row, in the Home task-row style. */
export function FollowUpRow({
  item,
  updates,
  people,
  workspaceTimezone,
  compact = false,
  onAdvanceStatus,
  onOpenResolveModal,
  onOpenAddUpdateModal,
  onOpenEditModal,
  onDeleteAction,
  onSelectTask,
  onOpenCreateTaskModal,
}: FollowUpRowProps) {
  const { t, locale, calendarSystem } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    function onPointer(event: PointerEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const isOverdue = isFollowUpOverdue(item);
  const isActive = item.status === "open" || item.status === "in_progress";
  const actionUpdates = useMemo(() => updates.filter((u) => u.followUpActionId === item.id), [updates, item.id]);
  const assignee = item.assigneePersonId ? (people.find((p) => p.id === item.assigneePersonId) ?? null) : null;
  const hasDetail = Boolean(item.description.trim() || item.resolutionNotes || actionUpdates.length > 0);
  const tone = followUpPriorityToImportance(item.priority);
  const fmt = (iso: string) => formatInWorkspaceTimezone(iso, workspaceTimezone, locale, calendarSystem);

  const priorityLabel =
    item.priority === "urgent"
      ? t(($) => $.followupsHub.priorityUrgent)
      : item.priority === "high"
        ? t(($) => $.followupsHub.priorityHigh)
        : item.priority === "medium"
          ? t(($) => $.followupsHub.priorityMedium)
          : t(($) => $.followupsHub.priorityLow);

  const ownerLabel =
    item.ownerType === "self"
      ? t(($) => $.followupsHub.filterOwnerSelf)
      : ((assignee ? getPersonDisplayName(assignee) : undefined) ?? item.assigneeName ?? t(($) => $.followupsHub.filterOwnerTeam));

  const menuItem = (key: string, icon: ReactNode, label: string, onClick: () => void, danger = false) => (
    <button
      key={key}
      type="button"
      role="menuitem"
      className={`fu-menu-item ${danger ? "is-danger" : ""}`}
      onClick={() => {
        setMenuOpen(false);
        onClick();
      }}
    >
      {icon}
      <span>{label}</span>
    </button>
  );

  return (
    <li
      className={[
        "fu-row",
        `priority-${tone}`,
        `status-${item.status}`,
        isOverdue ? "is-overdue" : "",
        expanded ? "is-expanded" : "",
        compact ? "is-compact" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <span className="fu-row-bar" title={priorityLabel} aria-hidden="true" />

      <span className="fu-row-owner" title={ownerLabel}>
        {assignee ? (
          <PersonAvatar person={assignee} size={28} showTooltip={false} />
        ) : (
          <span className="fu-row-owner-icon">
            <UserIcon size={13} />
          </span>
        )}
      </span>

      <div className="fu-row-main">
        <div className="fu-row-title-line">
          <span className="fu-row-title">
            <bdi dir="auto">{item.title}</bdi>
          </span>
          {item.status === "in_progress" && !compact && (
            <span className="fu-tag is-progress">{t(($) => $.followupsHub.stageInProgress)}</span>
          )}
          {item.status === "cancelled" && <span className="fu-tag is-cancelled">{t(($) => $.followupsHub.stageCancelled)}</span>}
        </div>

        <div className="fu-row-meta">
          <span className="sr-only">{priorityLabel}</span>
          {item.taskInstanceId ? (
            <button
              type="button"
              className="fu-meta-link"
              onClick={() => item.taskInstanceId && onSelectTask(item.taskInstanceId)}
              title={t(($) => $.followupsHub.openParentTask)}
            >
              <LinkIcon size={11} />
              <bdi dir="auto">{item.taskTitle || t(($) => $.followupsHub.fallbackTaskTitle)}</bdi>
            </button>
          ) : (
            <span className="fu-meta-muted">{t(($) => $.followupsHub.standaloneActionBadge)}</span>
          )}
          {item.resultingTaskInstanceId && (
            <button
              type="button"
              className="fu-meta-link"
              onClick={() => item.resultingTaskInstanceId && onSelectTask(item.resultingTaskInstanceId)}
              title={t(($) => $.followupsHub.openResultingTask)}
            >
              <CornerDownRightIcon size={11} className="rtl-flip" />
              <bdi dir="auto">{item.resultingTaskTitle || t(($) => $.followupsHub.resultingTaskLabel)}</bdi>
            </button>
          )}
          {item.dueAt && (
            <span className={`fu-meta-due ${isOverdue ? "is-overdue" : ""}`}>
              <ClockIcon size={11} />
              {isOverdue && <span>{t(($) => $.common.overdue)} ·</span>}
              <span>{fmt(item.completedAt && !isActive ? item.completedAt : item.dueAt)}</span>
            </span>
          )}
          {!compact && <span className="fu-meta-muted">{ownerLabel}</span>}
          {hasDetail && (
            <button
              type="button"
              className="fu-meta-toggle"
              aria-expanded={expanded}
              onClick={() => setExpanded((open) => !open)}
            >
              {actionUpdates.length > 0 ? (
                <>
                  <MessageSquareIcon size={11} />
                  <span>{t(($) => $.followupsHub.updatesCount, { count: actionUpdates.length })}</span>
                </>
              ) : (
                <span>{expanded ? t(($) => $.followupsHub.showLess) : t(($) => $.followupsHub.showMore)}</span>
              )}
              <ChevronDownIcon size={11} className="fu-meta-chevron" />
            </button>
          )}
        </div>

        {expanded && (
          <div className="fu-row-detail">
            {item.description.trim() && (
              <p className="fu-detail-text">
                <bdi dir="auto">{item.description}</bdi>
              </p>
            )}
            {item.resolutionNotes && (
              <p className="fu-detail-note">
                <span>{t(($) => $.followupsHub.resolutionNotesLabel)}</span>
                <bdi dir="auto">{item.resolutionNotes}</bdi>
              </p>
            )}
            {actionUpdates.length > 0 && (
              <ul className="fu-updates" aria-label={t(($) => $.followupsHub.updatesHistory)}>
                {actionUpdates.map((update) => {
                  const author = update.authorPersonId ? people.find((p) => p.id === update.authorPersonId) : null;
                  return (
                    <li key={update.id}>
                      <span className="fu-update-head">
                        {author && <strong>{getPersonDisplayName(author)}</strong>}
                        <span>{fmt(update.createdAt)}</span>
                      </span>
                      <bdi dir="auto">{update.notes}</bdi>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="fu-row-actions">
        {item.status === "open" && (
          <button
            type="button"
            className="fu-btn"
            onClick={() => onAdvanceStatus(item, "in_progress")}
            title={t(($) => $.drawer.followUpStart)}
            aria-label={t(($) => $.drawer.followUpStart)}
          >
            <PlayIcon size={12} />
            <span className="fu-btn-label" aria-hidden="true">{t(($) => $.drawer.followUpStart)}</span>
          </button>
        )}
        {item.status === "in_progress" && (
          <button
            type="button"
            className="fu-btn"
            onClick={() => onOpenAddUpdateModal(item)}
            title={t(($) => $.followupsHub.addUpdateBtn)}
            aria-label={t(($) => $.followupsHub.addUpdateBtn)}
          >
            <MessageSquareIcon size={12} />
            <span className="fu-btn-label" aria-hidden="true">{t(($) => $.followupsHub.addUpdateShort)}</span>
          </button>
        )}
        {isActive && (
          <button
            type="button"
            className="fu-btn is-primary"
            onClick={() => onOpenResolveModal(item)}
            title={t(($) => $.followupsHub.completeWithNotes)}
            aria-label={t(($) => $.followupsHub.completeWithNotes)}
          >
            <CheckIcon size={12} />
            <span className="fu-btn-label" aria-hidden="true">{t(($) => $.followupsHub.completeWithNotes)}</span>
          </button>
        )}
        {item.status === "completed" && !item.resultingTaskInstanceId && onOpenCreateTaskModal && (
          <button
            type="button"
            className="fu-btn"
            title={t(($) => $.common.createTask)}
            aria-label={t(($) => $.common.createTask)}
            onClick={() => onOpenCreateTaskModal(item)}
          >
            <PlusIcon size={12} />
            <span className="fu-btn-label" aria-hidden="true">{t(($) => $.common.createTask)}</span>
          </button>
        )}

        <div className="fu-menu-wrap" ref={menuRef}>
          <button
            type="button"
            className="fu-icon-btn"
            aria-label={t(($) => $.followupsHub.moreActionsAria)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <MoreVerticalIcon size={15} />
          </button>
          {menuOpen && (
            <div className="fu-menu" role="menu">
              {menuItem("edit", <EditIcon size={14} />, t(($) => $.followupsHub.editAction), () => onOpenEditModal(item))}
              {isActive &&
                menuItem("update", <MessageSquareIcon size={14} />, t(($) => $.followupsHub.addUpdateBtn), () =>
                  onOpenAddUpdateModal(item),
                )}
              {onOpenCreateTaskModal &&
                !item.resultingTaskInstanceId &&
                menuItem("task", <PlusIcon size={14} />, t(($) => $.followupsHub.createTaskActionBtn), () =>
                  onOpenCreateTaskModal(item),
                )}
              {isActive
                ? menuItem("cancel", <XIcon size={14} />, t(($) => $.followupsHub.stageCancelled), () =>
                    onAdvanceStatus(item, "cancelled"),
                  )
                : menuItem("reopen", <RotateCcwIcon size={14} />, t(($) => $.drawer.followUpReopen), () =>
                    onAdvanceStatus(item, "open"),
                  )}
              {menuItem("delete", <TrashIcon size={14} />, t(($) => $.common.delete), () => onDeleteAction(item), true)}
            </div>
          )}
        </div>
      </div>
    </li>
  );
}
