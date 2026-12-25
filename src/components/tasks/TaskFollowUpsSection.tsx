import { useState, type FormEvent } from "react";
import type { FollowUpAction, Person } from "../../lib/tauri";
import { formatInWorkspaceTimezone } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { AssigneePicker } from "../shared/AssigneePicker";
import { CheckIcon, PlusIcon } from "../shared/Icons";
import { getPersonDisplayName } from "../../lib/people";

export interface TaskFollowUpsSectionProps {
  followUpActions: FollowUpAction[];
  people: Person[];
  workspaceTimezone: string;
  onCreateFollowUp: (data: {
    title: string;
    description: string;
    ownerType: FollowUpAction["ownerType"];
    assigneePersonId: string | null;
    dueAt: string;
  }) => Promise<boolean>;
  onFollowUpStatus: (action: FollowUpAction, nextStatus: FollowUpAction["status"]) => Promise<void>;
}

export function TaskFollowUpsSection({
  followUpActions,
  people,
  workspaceTimezone,
  onCreateFollowUp,
  onFollowUpStatus,
}: TaskFollowUpsSectionProps) {
  const { t, locale, calendarSystem } = useI18n();

  const [showFollowUpForm, setShowFollowUpForm] = useState(false);
  const [followUpTitle, setFollowUpTitle] = useState("");
  const [followUpDescription, setFollowUpDescription] = useState("");
  const [followUpOwnerType, setFollowUpOwnerType] = useState<FollowUpAction["ownerType"]>("self");
  const [followUpAssigneeId, setFollowUpAssigneeId] = useState("");
  const [followUpDueAt, setFollowUpDueAt] = useState("");
  const [isSavingFollowUp, setIsSavingFollowUp] = useState(false);

  async function handleCreateFollowUpSubmit(e: FormEvent) {
    e.preventDefault();
    if (!followUpTitle.trim()) return;
    setIsSavingFollowUp(true);
    try {
      const saved = await onCreateFollowUp({
        title: followUpTitle.trim(),
        description: followUpDescription.trim(),
        ownerType: followUpOwnerType,
        assigneePersonId: followUpOwnerType === "person" ? followUpAssigneeId : null,
        dueAt: followUpDueAt,
      });
      if (!saved) return;
      setFollowUpTitle("");
      setFollowUpDescription("");
      setShowFollowUpForm(false);
    } finally {
      setIsSavingFollowUp(false);
    }
  }

  return (
    <div className="drawer-card follow-up-actions-card">
      <div className="drawer-card-head">
        <h4 className="drawer-card-label">{t(($) => $.drawer.followUpHeading, { n: followUpActions.length })}</h4>
        <button
          type="button"
          className="btn-sm btn-secondary"
          onClick={() => setShowFollowUpForm((current) => !current)}
          aria-expanded={showFollowUpForm}
        >
          <PlusIcon size={12} />
          <span>{t(($) => $.drawer.addFollowUp)}</span>
        </button>
      </div>

      {showFollowUpForm && (
        <form className="stack-form follow-up-action-form" onSubmit={(e) => void handleCreateFollowUpSubmit(e)}>
          <input
            aria-label={t(($) => $.drawer.followUpTitlePlaceholder)}
            placeholder={t(($) => $.drawer.followUpTitlePlaceholder)}
            value={followUpTitle}
            onChange={(event) => setFollowUpTitle(event.target.value)}
            required
          />
          <textarea
            aria-label={t(($) => $.drawer.followUpDescriptionPlaceholder)}
            placeholder={t(($) => $.drawer.followUpDescriptionPlaceholder)}
            rows={2}
            value={followUpDescription}
            onChange={(event) => setFollowUpDescription(event.target.value)}
          />
          <div className="drawer-follow-up-fields">
            <label className="drawer-prop-field">
              <span>{t(($) => $.common.owner)}</span>
              <select
                value={followUpOwnerType}
                onChange={(event) => {
                  const owner = event.target.value as FollowUpAction["ownerType"];
                  setFollowUpOwnerType(owner);
                  if (owner === "self") setFollowUpAssigneeId("");
                }}
              >
                <option value="self">{t(($) => $.drawer.followUpOwnerSelf)}</option>
                <option value="person">{t(($) => $.drawer.followUpOwnerPerson)}</option>
              </select>
            </label>
            {followUpOwnerType === "person" && (
              <AssigneePicker
                people={people}
                value={followUpAssigneeId ? [followUpAssigneeId] : []}
                onChange={(ids) => setFollowUpAssigneeId(ids[0] ?? "")}
                label={t(($) => $.drawer.followUpAssigneeLabel)}
                compact
                multiple={false}
              />
            )}
            <label className="drawer-prop-field">
              <span>{t(($) => $.drawer.followUpDueLabel)}</span>
              <input
                type="datetime-local"
                value={followUpDueAt}
                onChange={(event) => setFollowUpDueAt(event.target.value)}
                required
              />
            </label>
          </div>
          <div className="drawer-review-edit-actions">
            <button
              type="submit"
              className="btn-primary btn-sm"
              disabled={
                isSavingFollowUp ||
                !followUpTitle.trim() ||
                (followUpOwnerType === "person" && !followUpAssigneeId)
              }
            >
              {isSavingFollowUp ? "…" : t(($) => $.drawer.followUpSave)}
            </button>
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => setShowFollowUpForm(false)}
              disabled={isSavingFollowUp}
            >
              {t(($) => $.common.cancel)}
            </button>
          </div>
        </form>
      )}

      {followUpActions.length === 0 ? (
        <p className="muted follow-up-empty">{t(($) => $.drawer.followUpEmpty)}</p>
      ) : (
        <ul className="drawer-feed-list follow-up-action-list">
          {followUpActions.map((action) => {
            const assignee = action.assigneePersonId
              ? people.find((person) => person.id === action.assigneePersonId)
              : null;
            const statusLabel =
              action.status === "open"
                ? t(($) => $.drawer.followUpStatusOpen)
                : action.status === "in_progress"
                  ? t(($) => $.drawer.followUpStatusInProgress)
                  : action.status === "completed"
                    ? t(($) => $.drawer.followUpStatusCompleted)
                    : t(($) => $.drawer.followUpStatusCancelled);
            return (
              <li key={action.id} className={`drawer-feed-item follow-up-action-item status-${action.status}`}>
                <div className="drawer-feed-main">
                  <div className="row-title-line">
                    <strong>{action.title}</strong>
                    <span className="pill pill-subtle">{statusLabel}</span>
                  </div>
                  <small className="muted">{action.description}</small>
                  <small className="muted follow-up-action-meta">
                    {action.ownerType === "self"
                      ? t(($) => $.drawer.followUpOwnerSelf)
                      : (assignee ? getPersonDisplayName(assignee) : undefined) ?? t(($) => $.drawer.followUpOwnerPerson)}
                    {" · "}
                    {t(($) => $.drawer.followUpDueLabel)}: {formatInWorkspaceTimezone(action.dueAt, workspaceTimezone, locale, calendarSystem)}
                  </small>
                </div>
                <div className="drawer-feed-actions follow-up-action-actions">
                  {action.status === "open" && (
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      onClick={() => void onFollowUpStatus(action, "in_progress")}
                    >
                      {t(($) => $.drawer.followUpStart)}
                    </button>
                  )}
                  {(action.status === "open" || action.status === "in_progress") && (
                    <button
                      type="button"
                      className="btn-primary btn-sm"
                      onClick={() => void onFollowUpStatus(action, "completed")}
                    >
                      <CheckIcon size={12} />
                      {t(($) => $.drawer.followUpComplete)}
                    </button>
                  )}
                  {(action.status === "completed" || action.status === "cancelled") && (
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      onClick={() => void onFollowUpStatus(action, "open")}
                    >
                      {t(($) => $.drawer.followUpReopen)}
                    </button>
                  )}
                  {(action.status === "open" || action.status === "in_progress") && (
                    <button
                      type="button"
                      className="btn-ghost btn-sm item-danger"
                      onClick={() => void onFollowUpStatus(action, "cancelled")}
                    >
                      {t(($) => $.drawer.followUpCancelAction)}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
