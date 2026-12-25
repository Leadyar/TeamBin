import { useMemo, useState } from "react";
import type { FlaggedBlockerItem, Person } from "../../lib/tauri";
import { followUpPriorityToImportance } from "../../lib/followups";
import { formatInWorkspaceTimezone } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { PersonAvatar } from "../shared/PersonAvatar";
import { AlertIcon, CheckIcon, ChevronDownIcon, LinkIcon, PlusIcon } from "../shared/Icons";
import { getPersonDisplayName } from "../../lib/people";

export interface BlockerRowProps {
  item: FlaggedBlockerItem;
  people: Person[];
  workspaceTimezone: string;
  onSelectTask: (taskId: string) => void;
  onAddFollowUpForBlocker: (item: FlaggedBlockerItem) => void;
  onOpenResolveBlockerModal: (item: FlaggedBlockerItem) => void;
  onFilterByTask?: (taskId: string, taskTitle: string) => void;
}

/** A flagged blocker (review flag or problem note) as a compact list row. */
export function BlockerRow({
  item,
  people,
  workspaceTimezone,
  onSelectTask,
  onAddFollowUpForBlocker,
  onOpenResolveBlockerModal,
  onFilterByTask,
}: BlockerRowProps) {
  const { t, locale, calendarSystem } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const isResolved = Boolean(item.resolvedAt);
  const level = followUpPriorityToImportance(item.importance ?? item.taskImportance);
  const fmt = (iso: string) => formatInWorkspaceTimezone(iso, workspaceTimezone, locale, calendarSystem);

  const reporter = useMemo<Person | null>(() => {
    if (!item.reporterName) return null;
    return (
      people.find((p) => getPersonDisplayName(p) === item.reporterName) ?? {
        id: `reporter-${item.id}`,
        workspaceId: "",
        teamId: null,
        firstName: item.reporterName,
        lastName: "",
        role: "",
        avatarUrl: item.reporterAvatarUrl ?? null,
        email: null,
        phone: null,
        dateOfBirth: null,
        createdAt: item.createdAt,
      }
    );
  }, [item.id, item.reporterName, item.reporterAvatarUrl, item.createdAt, people]);

  const source =
    item.itemKind === "review_flag" ? t(($) => $.followupsHub.sourceReview) : t(($) => $.followupsHub.sourceObservation);

  return (
    <li className={`fu-row is-blocker priority-${level} ${isResolved ? "status-completed" : ""}`}>
      <span className="fu-row-bar" aria-hidden="true" />

      <span className="fu-row-owner" title={(reporter ? getPersonDisplayName(reporter) : undefined) ?? source}>
        {reporter ? (
          <PersonAvatar person={reporter} size={28} showTooltip={false} />
        ) : (
          <span className="fu-row-owner-icon is-alert">
            <AlertIcon size={13} />
          </span>
        )}
      </span>

      <div className="fu-row-main">
        <div className="fu-row-title-line">
          <span className="fu-row-title">
            <bdi dir="auto">{item.notes}</bdi>
          </span>
          <span className="fu-tag is-alert">{source}</span>
          <span className="fu-tag">{t(($) => $.badges.importance[level])}</span>
        </div>

        <div className="fu-row-meta">
          <button
            type="button"
            className="fu-meta-link"
            onClick={() => onSelectTask(item.taskInstanceId)}
            title={t(($) => $.followupsHub.openParentTask)}
          >
            <LinkIcon size={11} />
            <bdi dir="auto">{item.taskTitle || t(($) => $.followupsHub.fallbackTaskTitle)}</bdi>
          </button>
          <span className="fu-meta-muted">{fmt(item.createdAt)}</span>
          {reporter && <span className="fu-meta-muted">{getPersonDisplayName(reporter)}</span>}
          {item.linkedFollowUpCount > 0 &&
            (onFilterByTask ? (
              <button
                type="button"
                className="fu-meta-link"
                onClick={() => onFilterByTask(item.taskInstanceId, item.taskTitle)}
              >
                {t(($) => $.followupsHub.linkedActionsCount, { count: item.linkedFollowUpCount })}
              </button>
            ) : (
              <span className="fu-meta-muted">
                {t(($) => $.followupsHub.linkedActionsCount, { count: item.linkedFollowUpCount })}
              </span>
            ))}
          {isResolved && item.resolutionNotes && (
            <button
              type="button"
              className="fu-meta-toggle"
              aria-expanded={expanded}
              onClick={() => setExpanded((open) => !open)}
            >
              <span>{t(($) => $.followupsHub.resolutionNotesLabel)}</span>
              <ChevronDownIcon size={11} className="fu-meta-chevron" />
            </button>
          )}
        </div>

        {expanded && item.resolutionNotes && (
          <div className="fu-row-detail">
            <p className="fu-detail-note">
              {item.resolvedAt && (
                <span>
                  {t(($) => $.followupsHub.resolvedLabel)}: {fmt(item.resolvedAt)}
                </span>
              )}
              <bdi dir="auto">{item.resolutionNotes}</bdi>
            </p>
          </div>
        )}
      </div>

      {!isResolved && (
        <div className="fu-row-actions">
          <button
            type="button"
            className="fu-btn"
            onClick={() => onAddFollowUpForBlocker(item)}
            title={t(($) => $.followupsHub.addLinkedAction)}
          >
            <PlusIcon size={12} />
            <span className="fu-btn-label">{t(($) => $.followupsHub.addLinkedAction)}</span>
          </button>
          <button
            type="button"
            className="fu-btn is-primary"
            onClick={() => onOpenResolveBlockerModal(item)}
            title={t(($) => $.followupsHub.resolveBlockerBtn)}
          >
            <CheckIcon size={12} />
            <span className="fu-btn-label">{t(($) => $.followupsHub.resolveBlockerBtn)}</span>
          </button>
        </div>
      )}
    </li>
  );
}
