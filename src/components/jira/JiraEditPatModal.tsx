import { useState, type FormEvent } from "react";
import type { JiraConnection } from "../../lib/tauri/jira";
import { useI18n } from "../../lib/i18n";
import { EyeIcon, EyeOffIcon, KeyIcon, XIcon } from "../shared/Icons";

export interface JiraEditPatModalProps {
  isOpen: boolean;
  activeConnection: JiraConnection | null;
  isUpdating: boolean;
  onClose: () => void;
  onSubmit: (pat: string) => Promise<void>;
}

export function JiraEditPatModal({
  isOpen,
  activeConnection,
  isUpdating,
  onClose,
  onSubmit,
}: JiraEditPatModalProps) {
  const { t } = useI18n();
  const [editPatValue, setEditPatValue] = useState("");
  const [showEditPat, setShowEditPat] = useState(false);

  if (!isOpen || !activeConnection) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!editPatValue.trim()) return;
    await onSubmit(editPatValue.trim());
    setEditPatValue("");
    setShowEditPat(false);
  }

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!isUpdating) onClose();
      }}
    >
      <div
        className="modal-card"
        style={{ width: "min(32rem, 95vw)" }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="jira-edit-pat-title"
      >
        <div className="modal-header">
          <div className="modal-title-with-icon">
            <div className="modal-icon-badge" aria-hidden="true">
              <KeyIcon size={20} />
            </div>
            <div>
              <h3 id="jira-edit-pat-title">{t(($) => $.integrations.editPatModalTitle)}</h3>
              <p className="modal-subtitle">{t(($) => $.integrations.editPatModalDesc)}</p>
            </div>
          </div>

          <button
            type="button"
            className="modal-close-btn"
            onClick={() => {
              if (!isUpdating) onClose();
            }}
            disabled={isUpdating}
            aria-label={t(($) => $.common.close)}
          >
            <XIcon size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="calendar-modal-body">
            <div className="field-stack">
              <span>{t(($) => $.integrations.editPatInputLabel)}</span>
              <div className="jira-pat-input-wrap">
                <input
                  type={showEditPat ? "text" : "password"}
                  placeholder={t(($) => $.integrations.editPatPlaceholder)}
                  value={editPatValue}
                  onChange={(e) => setEditPatValue(e.target.value)}
                  required
                  autoFocus
                />
                <button
                  type="button"
                  className="jira-eye-toggle-btn"
                  onClick={() => setShowEditPat((prev) => !prev)}
                  aria-label={showEditPat ? "Hide PAT" : "Show PAT"}
                >
                  {showEditPat ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
                </button>
              </div>
            </div>
          </div>

          <div className="calendar-modal-footer">
            <button
              type="button"
              className="btn-modal-cancel"
              onClick={onClose}
              disabled={isUpdating}
            >
              {t(($) => $.common.cancel)}
            </button>
            <button
              type="submit"
              className="btn-primary"
              disabled={isUpdating || !editPatValue.trim()}
            >
              <KeyIcon size={14} />
              <span>
                {isUpdating ? t(($) => $.common.saving) : t(($) => $.integrations.editPatSaveBtn)}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
