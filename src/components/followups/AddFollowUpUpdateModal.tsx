import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { FollowUpActionItem, Person } from "../../lib/tauri";
import { formatCommandError, modKeyLabel } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { AssigneePicker } from "../shared/AssigneePicker";
import { MessageSquareIcon, PlusIcon } from "../shared/Icons";
import { FollowUpModalShell } from "./FollowUpModalShell";

export interface AddFollowUpUpdateModalProps {
  isOpen: boolean;
  item: FollowUpActionItem | null;
  people: Person[];
  onClose: () => void;
  onSubmit: (followUpActionId: string, notes: string, authorPersonId?: string | null) => Promise<void>;
}

export function AddFollowUpUpdateModal({
  isOpen,
  item,
  people,
  onClose,
  onSubmit,
}: AddFollowUpUpdateModalProps) {
  const { t } = useI18n();
  const modKey = useMemo(() => modKeyLabel(), []);
  const formRef = useRef<HTMLFormElement>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);

  const [notes, setNotes] = useState("");
  const [authorId, setAuthorId] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset form state each time the modal opens for a target item
  useEffect(() => {
    if (!isOpen || !item) return;
    setNotes("");
    setAuthorId("");
    setError(null);
    const timer = window.setTimeout(() => notesRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [isOpen, item?.id]);

  if (!isOpen || !item) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!notes.trim() || !item || isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    try {
      await onSubmit(item.id, notes.trim(), authorId || null);
      onClose();
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setIsSubmitting(false);
    }
  }

  const contextSubtitle = item.taskTitle
    ? `${item.taskTitle} · ${item.title}`
    : item.title;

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
          disabled={isSubmitting || !notes.trim()}
          onClick={() => formRef.current?.requestSubmit()}
        >
          <PlusIcon size={14} />
          <span>{isSubmitting ? t(($) => $.common.submitting) : t(($) => $.followupsHub.addUpdateBtn)}</span>
        </button>
      </div>
    </div>
  );

  return (
    <FollowUpModalShell
      isOpen={isOpen}
      onClose={onClose}
      busy={isSubmitting}
      isDirty={Boolean(notes.trim() || authorId)}
      titleId="add-update-modal-title"
      title={t(($) => $.followupsHub.addUpdateTitle)}
      subtitle={contextSubtitle}
      icon={<MessageSquareIcon size={18} />}
      iconTone="accent"
      size="sm"
      footer={footer}
      onSubmitShortcut={() => formRef.current?.requestSubmit()}
    >
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}

      <form ref={formRef} className="followup-modal-form" onSubmit={(e) => void handleSubmit(e)}>
        <label className="drawer-prop-field">
          <span>{t(($) => $.followupsHub.addUpdateBtn)}</span>
          <textarea
            ref={notesRef}
            placeholder={t(($) => $.followupsHub.updateNotesPlaceholder)}
            rows={4}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            required
          />
        </label>

        {people.length > 0 && (
          <div className="followup-field-block">
            <span className="followup-field-label">{t(($) => $.followupsHub.updateAuthorLabel)}</span>
            <AssigneePicker
              people={people}
              value={authorId ? [authorId] : []}
              onChange={(ids) => setAuthorId(ids[0] ?? "")}
              label={t(($) => $.followupsHub.updateAuthorLabel)}
              compact
              multiple={false}
            />
          </div>
        )}
      </form>
    </FollowUpModalShell>
  );
}
