import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { FollowUpAction, FollowUpActionItem, Person } from "../../lib/tauri";
import { followUpPriorityToImportance } from "../../lib/followups";
import { formatCommandError, localDateTimeToIso, modKeyLabel, toLocalDateTimeInput } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { AssigneePicker } from "../shared/AssigneePicker";
import { DatePicker } from "../shared/DatePicker";
import { CheckIcon, EditIcon, UserIcon, UsersIcon } from "../shared/Icons";
import { FollowUpModalShell } from "./FollowUpModalShell";

export interface EditFollowUpModalProps {
  isOpen: boolean;
  item: FollowUpActionItem | null;
  people: Person[];
  onClose: () => void;
  onSubmit: (data: {
    workspaceId: string;
    id: string;
    title: string;
    description: string;
    ownerType: FollowUpAction["ownerType"];
    assigneePersonId?: string | null;
    dueAt: string;
    priority: FollowUpAction["priority"];
  }) => Promise<void>;
}

const PRIORITY_OPTIONS: FollowUpAction["priority"][] = ["low", "medium", "high", "urgent"];

export function EditFollowUpModal({
  isOpen,
  item,
  people,
  onClose,
  onSubmit,
}: EditFollowUpModalProps) {
  const { t } = useI18n();
  const modKey = useMemo(() => modKeyLabel(), []);
  const formRef = useRef<HTMLFormElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [ownerType, setOwnerType] = useState<FollowUpAction["ownerType"]>("self");
  const [assigneeId, setAssigneeId] = useState("");
  const [priority, setPriority] = useState<FollowUpAction["priority"]>("medium");
  const [dueAt, setDueAt] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !item) return;
    const act = ((item as unknown as { action?: Partial<FollowUpAction> }).action) || {};
    setTitle(item.title || act.title || "");
    setDescription(item.description || act.description || "");
    setOwnerType(item.ownerType || act.ownerType || "self");
    setAssigneeId(item.assigneePersonId || act.assigneePersonId || "");
    setPriority(item.priority || act.priority || "medium");
    const rawDue = item.dueAt || act.dueAt;
    const d = rawDue ? new Date(rawDue) : new Date();
    setDueAt(toLocalDateTimeInput(isNaN(d.getTime()) ? new Date() : d));
    setError(null);
    const timer = window.setTimeout(() => titleInputRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [isOpen, item]);

  if (!isOpen || !item) return null;

  const isDirty =
    title !== item.title ||
    description !== (item.description || "") ||
    ownerType !== item.ownerType ||
    assigneeId !== (item.assigneePersonId || "") ||
    priority !== item.priority ||
    dueAt !== toLocalDateTimeInput(new Date(item.dueAt));

  function getPriorityLabel(level: FollowUpAction["priority"]) {
    switch (level) {
      case "urgent":
        return t(($) => $.followupsHub.priorityUrgent);
      case "high":
        return t(($) => $.followupsHub.priorityHigh);
      case "medium":
        return t(($) => $.followupsHub.priorityMedium);
      default:
        return t(($) => $.followupsHub.priorityLow);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!item || !title.trim() || !dueAt || isSubmitting) return;
    if (ownerType === "person" && !assigneeId) {
      setError(t(($) => $.followupsHub.assigneeRequiredError));
      return;
    }
    setError(null);
    setIsSubmitting(true);
    try {
      const act = ((item as unknown as { action?: Partial<FollowUpAction> }).action) || {};
      await onSubmit({
        workspaceId: item.workspaceId || act.workspaceId || "",
        id: item.id || act.id || "",
        title: title.trim(),
        description: description.trim(),
        ownerType,
        assigneePersonId: ownerType === "person" ? assigneeId : null,
        dueAt: localDateTimeToIso(dueAt),
        priority,
      });
      onClose();
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setIsSubmitting(false);
    }
  }

  const footer = (
    <div className="followup-modal-footer-row">
      <span className="followup-shortcut-hint muted">
        <kbd>{modKey}</kbd> + <kbd>Enter</kbd> {t(($) => $.followupsHub.shortcutSubmitHint)}
      </span>
      <div className="followup-modal-footer-actions">
        <button
          type="button"
          className="btn-ghost"
          onClick={onClose}
          disabled={isSubmitting}
        >
          {t(($) => $.common.cancel)}
        </button>
        <button
          type="button"
          className="btn-primary"
          disabled={isSubmitting || !title.trim() || (ownerType === "person" && !assigneeId)}
          onClick={() => formRef.current?.requestSubmit()}
        >
          <CheckIcon size={14} />
          <span>{isSubmitting ? t(($) => $.common.submitting) : t(($) => $.followupsHub.save)}</span>
        </button>
      </div>
    </div>
  );

  return (
    <FollowUpModalShell
      isOpen={isOpen}
      onClose={onClose}
      busy={isSubmitting}
      isDirty={isDirty}
      titleId="edit-followup-title"
      title={t(($) => $.followupsHub.editAction)}
      subtitle={item.taskTitle ? `${t(($) => $.followupsHub.parentTask)}: ${item.taskTitle}` : undefined}
      icon={<EditIcon size={18} />}
      iconTone="accent"
      footer={footer}
      onSubmitShortcut={() => formRef.current?.requestSubmit()}
    >
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}

      <form ref={formRef} className="followup-modal-form" onSubmit={(e) => void handleSubmit(e)}>
        <div className="followup-composer-box">
          <input
            ref={titleInputRef}
            type="text"
            className="followup-composer-title"
            placeholder={t(($) => $.followupsHub.titlePlaceholder)}
            aria-label={t(($) => $.drawer.followUpTitlePlaceholder)}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
          <textarea
            className="followup-composer-desc"
            placeholder={t(($) => $.followupsHub.descriptionPlaceholder)}
            aria-label={t(($) => $.followupsHub.descriptionOptionalLabel)}
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <div className="followup-field-block">
          <span className="followup-field-label">{t(($) => $.common.priority)}</span>
          <div className="priority-select-pills" role="group" aria-label={t(($) => $.common.priority)}>
            {PRIORITY_OPTIONS.map((level) => {
              const imp = followUpPriorityToImportance(level);
              const isActive = priority === level;
              return (
                <button
                  key={level}
                  type="button"
                  className={`priority-select-pill priority-${imp} ${isActive ? "is-active" : ""}`}
                  aria-pressed={isActive}
                  onClick={() => setPriority(level)}
                >
                  <span className={`priority-dot priority-dot-${imp}`} aria-hidden="true" />
                  <span>{getPriorityLabel(level)}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="form-row-two-col">
          <div className="followup-field-block">
            <span className="followup-field-label">{t(($) => $.common.owner)}</span>
            <div className="followup-segmented-pair" role="group" aria-label={t(($) => $.common.owner)}>
              <button
                type="button"
                className={`followup-seg-btn ${ownerType === "self" ? "is-active" : ""}`}
                aria-pressed={ownerType === "self"}
                onClick={() => {
                  setOwnerType("self");
                  setAssigneeId("");
                }}
              >
                <UserIcon size={13} />
                <span>{t(($) => $.followupsHub.filterOwnerSelf)}</span>
              </button>
              <button
                type="button"
                className={`followup-seg-btn ${ownerType === "person" ? "is-active" : ""}`}
                aria-pressed={ownerType === "person"}
                onClick={() => setOwnerType("person")}
              >
                <UsersIcon size={13} />
                <span>{t(($) => $.followupsHub.filterOwnerTeam)}</span>
              </button>
            </div>
          </div>

          <div className="followup-field-block">
            <span className="followup-field-label">{t(($) => $.followupsHub.dueLabel)}</span>
            <DatePicker
              mode="datetime"
              value={dueAt}
              onChange={setDueAt}
              ariaLabel={t(($) => $.followupsHub.dueLabel)}
            />
          </div>
        </div>

        {ownerType === "person" && (
          <div className="followup-field-block">
            <span className="followup-field-label">{t(($) => $.followupsHub.assigneeLabel)}</span>
            <AssigneePicker
              people={people}
              value={assigneeId ? [assigneeId] : []}
              onChange={(ids) => setAssigneeId(ids[0] ?? "")}
              label={t(($) => $.followupsHub.assigneeLabel)}
              compact
              multiple={false}
            />
          </div>
        )}
      </form>
    </FollowUpModalShell>
  );
}
