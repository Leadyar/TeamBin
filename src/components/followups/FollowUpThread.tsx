import { useMemo } from "react";
import type { FollowUpActionItem, FollowUpUpdate, Person, Team } from "../../lib/tauri";
import { useI18n } from "../../lib/i18n";
import { getPersonDisplayName } from "../../lib/people";
import { PersonAvatar } from "../shared/PersonAvatar";
import { CheckIcon, MessageSquareIcon, PlusIcon, TrashIcon } from "../shared/Icons";

interface FollowUpThreadProps {
  item: FollowUpActionItem;
  updates: FollowUpUpdate[];
  people: Person[];
  teams?: Team[];
  formatDate: (iso: string) => string;
  /** Absent when the follow-up is closed and takes no more updates. */
  onAddUpdate?: () => void;
  onDeleteUpdate: (update: FollowUpUpdate) => void;
}

/** The original message, then its updates from oldest to newest, then the outcome. */
export function FollowUpThread({
  item,
  updates,
  people,
  teams,
  formatDate,
  onAddUpdate,
  onDeleteUpdate,
}: FollowUpThreadProps) {
  const { t } = useI18n();
  const ordered = useMemo(
    () => [...updates].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [updates],
  );
  const description = item.description.trim();
  // An open follow-up can keep the outcome from before it was opened again.
  const outcome = item.status === "completed" || item.status === "cancelled" ? item.resolutionNotes : null;

  return (
    <div className="fu-thread">
      {description && (
        <p className="fu-brief">
          <bdi dir="auto">{description}</bdi>
        </p>
      )}

      {(ordered.length > 0 || outcome) && (
        <ol className="fu-log" aria-label={t(($) => $.followupsHub.updatesHistory)}>
          {ordered.map((update) => {
            const author = people.find((p) => p.id === update.authorPersonId);
            return (
              <li key={update.id} className="fu-log-item">
                <span className="fu-log-node" aria-hidden="true">
                  {author ? (
                    <PersonAvatar person={author} teams={teams} size={24} showTooltip={false} />
                  ) : (
                    <MessageSquareIcon size={12} />
                  )}
                </span>
                <div className="fu-log-card">
                  <div className="fu-log-head">
                    {author && <strong>{getPersonDisplayName(author)}</strong>}
                    <time dateTime={update.createdAt}>{formatDate(update.createdAt)}</time>
                    <button
                      type="button"
                      className="fu-icon-btn fu-log-delete"
                      title={t(($) => $.followupsHub.deleteUpdate)}
                      aria-label={t(($) => $.followupsHub.deleteUpdate)}
                      onClick={() => onDeleteUpdate(update)}
                    >
                      <TrashIcon size={13} />
                    </button>
                  </div>
                  <p className="fu-log-text">
                    <bdi dir="auto">{update.notes}</bdi>
                  </p>
                </div>
              </li>
            );
          })}
          {outcome && (
            <li className="fu-log-item is-outcome">
              <span className="fu-log-node" aria-hidden="true">
                <CheckIcon size={12} />
              </span>
              <div className="fu-log-card">
                <div className="fu-log-head">
                  <strong>{t(($) => $.followupsHub.resolutionNotesLabel)}</strong>
                </div>
                <p className="fu-log-text">
                  <bdi dir="auto">{outcome}</bdi>
                </p>
              </div>
            </li>
          )}
        </ol>
      )}

      {onAddUpdate && (
        <button type="button" className="fu-log-add" onClick={onAddUpdate}>
          <PlusIcon size={13} />
          <span>{t(($) => $.followupsHub.addUpdateBtn)}</span>
        </button>
      )}
    </div>
  );
}
