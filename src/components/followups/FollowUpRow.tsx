import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import type { FollowUpAction, FollowUpActionItem, FollowUpUpdate, Person, Team } from "../../lib/tauri";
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
import { FollowUpThread } from "./FollowUpThread";

export interface FollowUpRowProps {
  item: FollowUpActionItem;
  updates: FollowUpUpdate[];
  people: Person[];
  teams?: Team[];
  /** The clock of the page, for what is overdue. */
  nowIso?: string;
  workspaceTimezone: string;
  /** Board columns: the actions are below the text, and the column already tells the status. */
  compact?: boolean;
  /** A change of its status is being saved. */
  busy?: boolean;
  onAdvanceStatus: (item: FollowUpActionItem, nextStatus: FollowUpAction["status"]) => void;
  onOpenResolveModal: (item: FollowUpActionItem, defaultCreateTask?: boolean) => void;
  onOpenAddUpdateModal: (item: FollowUpActionItem) => void;
  onOpenEditModal: (item: FollowUpActionItem) => void;
  onDeleteAction: (item: FollowUpActionItem) => void;
  onDeleteUpdate: (update: FollowUpUpdate) => void;
  onSelectTask: (taskId: string) => void;
  onOpenCreateTaskModal?: (item: FollowUpActionItem) => void;
}

/** One follow-up action as a compact list row, in the Home task-row style. */
export function FollowUpRow({
  item,
  updates,
  people,
  teams,
  nowIso,
  workspaceTimezone,
  compact = false,
  busy = false,
  onAdvanceStatus,
  onOpenResolveModal,
  onOpenAddUpdateModal,
  onOpenEditModal,
  onDeleteAction,
  onDeleteUpdate,
  onSelectTask,
  onOpenCreateTaskModal,
}: FollowUpRowProps) {
  const { t, locale, calendarSystem } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const titleId = `followup-title-${item.id}`;

  useEffect(() => {
    if (!menuOpen) return;
    function onPointer(event: PointerEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    }
    menuRef.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [menuOpen]);

  function closeMenu() {
    // The dialog that a menu item opens gives the focus back to this button.
    menuButtonRef.current?.focus();
    setMenuOpen(false);
  }

  function handleMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.stopPropagation();
      closeMenu();
      return;
    }
    if (event.key === "Tab") {
      setMenuOpen(false);
      return;
    }
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[role=menuitem]")];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = {
      ArrowDown: (at + 1) % items.length,
      ArrowUp: (at - 1 + items.length) % items.length,
      Home: 0,
      End: items.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    items[next].focus();
  }

  const isOverdue = isFollowUpOverdue(item, nowIso);
  const isActive = item.status === "open" || item.status === "in_progress";
  const actionUpdates = useMemo(() => updates.filter((u) => u.followUpActionId === item.id), [updates, item.id]);
  const assignee = item.assigneePersonId ? (people.find((p) => p.id === item.assigneePersonId) ?? null) : null;
  const hasDetail = Boolean(
    item.description.trim() || (!isActive && item.resolutionNotes) || actionUpdates.length > 0,
  );
  const tone = followUpPriorityToImportance(item.priority);
  const fmt = (iso: string) => formatInWorkspaceTimezone(iso, workspaceTimezone, locale, calendarSystem);

  const isHighPriority = item.priority === "urgent" || item.priority === "high";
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
      tabIndex={-1}
      className={`fu-menu-item ${danger ? "is-danger" : ""}`}
      onClick={() => {
        closeMenu();
        onClick();
      }}
    >
      {icon}
      <span>{label}</span>
    </button>
  );

  return (
    <li
      data-id={item.id}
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
          <PersonAvatar person={assignee} teams={teams} size={28} showTooltip={false} />
        ) : (
          <span className="fu-row-owner-icon">
            <UserIcon size={13} />
          </span>
        )}
      </span>

      <div className="fu-row-main">
        <div className="fu-row-title-line">
          <span className="fu-row-title">
            <bdi id={titleId} dir="auto">{item.title}</bdi>
          </span>
          {isHighPriority ? (
            <span className="fu-tag">{priorityLabel}</span>
          ) : (
            <span className="sr-only">{priorityLabel}</span>
          )}
          {item.status === "in_progress" && !compact && (
            <span className="fu-tag is-progress">{t(($) => $.followupsHub.stageInProgress)}</span>
          )}
          {item.status === "cancelled" && <span className="fu-tag is-cancelled">{t(($) => $.followupsHub.stageCancelled)}</span>}
        </div>

        <div className="fu-row-meta">
          {item.taskInstanceId && (
            <button
              type="button"
              className="fu-meta-link"
              onClick={() => item.taskInstanceId && onSelectTask(item.taskInstanceId)}
              title={t(($) => $.followupsHub.openParentTask)}
            >
              <LinkIcon size={11} />
              <bdi dir="auto">{item.taskTitle || t(($) => $.followupsHub.fallbackTaskTitle)}</bdi>
            </button>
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
              {/* In the list the heading of the group says it. */}
              {isOverdue && compact && <span>{t(($) => $.common.overdue)} ·</span>}
              <span>{fmt(item.completedAt && !isActive ? item.completedAt : item.dueAt)}</span>
            </span>
          )}
          <span className="fu-meta-muted">{ownerLabel}</span>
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
          <FollowUpThread
            item={item}
            updates={actionUpdates}
            people={people}
            teams={teams}
            formatDate={fmt}
            onAddUpdate={isActive ? () => onOpenAddUpdateModal(item) : undefined}
            onDeleteUpdate={onDeleteUpdate}
          />
        )}
      </div>

      <div className="fu-row-actions" role="group" aria-labelledby={titleId}>
        {item.status === "open" && (
          <button
            type="button"
            className="fu-btn"
            aria-disabled={busy}
            onClick={() => onAdvanceStatus(item, "in_progress")}
          >
            <PlayIcon size={14} />
            <span>{t(($) => $.drawer.followUpStart)}</span>
          </button>
        )}
        {item.status === "in_progress" && (
          <button type="button" className="fu-btn" onClick={() => onOpenAddUpdateModal(item)}>
            <MessageSquareIcon size={14} />
            <span>{t(($) => $.followupsHub.addUpdateBtn)}</span>
          </button>
        )}
        {isActive && (
          <button
            type="button"
            className="fu-btn is-primary"
            aria-disabled={busy}
            onClick={() => !busy && onOpenResolveModal(item)}
          >
            <CheckIcon size={14} />
            <span>{t(($) => $.followupsHub.completeWithNotes)}</span>
          </button>
        )}
        {item.status === "completed" && !item.resultingTaskInstanceId && onOpenCreateTaskModal && (
          <button type="button" className="fu-btn" onClick={() => onOpenCreateTaskModal(item)}>
            <PlusIcon size={14} />
            <span>{t(($) => $.common.createTask)}</span>
          </button>
        )}

        <div className="fu-menu-wrap" ref={menuRef}>
          <button
            ref={menuButtonRef}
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
            <div className="fu-menu" role="menu" aria-labelledby={titleId} onKeyDown={handleMenuKeyDown}>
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
                ? menuItem("cancel", <XIcon size={14} />, t(($) => $.followupsHub.cancelAction), () =>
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
