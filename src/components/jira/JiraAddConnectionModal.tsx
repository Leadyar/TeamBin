import { useState, type FormEvent } from "react";
import { useI18n } from "../../lib/i18n";
import { EyeIcon, EyeOffIcon, JiraIcon, XIcon } from "../shared/Icons";

export interface JiraAddConnectionModalProps {
  isOpen: boolean;
  isSubmitting: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (data: { name: string; baseUrl: string; pat: string }) => Promise<void>;
}

export function JiraAddConnectionModal({
  isOpen,
  isSubmitting,
  error,
  onClose,
  onSubmit,
}: JiraAddConnectionModalProps) {
  const { t } = useI18n();
  const [modalName, setModalName] = useState("");
  const [modalBaseUrl, setModalBaseUrl] = useState("");
  const [modalPat, setModalPat] = useState("");
  const [showPat, setShowPat] = useState(false);

  if (!isOpen) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    await onSubmit({
      name: modalName.trim(),
      baseUrl: modalBaseUrl.trim(),
      pat: modalPat.trim(),
    });
  }

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!isSubmitting) onClose();
      }}
    >
      <div
        className="modal-card"
        style={{ width: "min(38rem, 95vw)" }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="jira-modal-title"
      >
        <div className="modal-header">
          <div className="modal-title-with-icon">
            <div className="modal-icon-badge is-jira" aria-hidden="true">
              <JiraIcon size={20} />
            </div>
            <div>
              <h3 id="jira-modal-title">{t(($) => $.integrations.modalTitleNew)}</h3>
              <p className="modal-subtitle">{t(($) => $.integrations.modalSubtitle)}</p>
            </div>
          </div>

          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label={t(($) => $.common.close)}
          >
            <XIcon size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="calendar-modal-body">
            {error && (
              <div className="jira-error-banner" style={{ margin: 0 }}>
                <span>{error}</span>
              </div>
            )}

            <div className="field-stack">
              <span>{t(($) => $.integrations.connName)}</span>
              <input
                placeholder={t(($) => $.integrations.connNamePlaceholder)}
                value={modalName}
                onChange={(e) => setModalName(e.target.value)}
                required
                autoFocus
              />
            </div>

            <div className="field-stack">
              <span>{t(($) => $.integrations.baseUrl)}</span>
              <input
                type="url"
                placeholder={t(($) => $.integrations.baseUrlPlaceholder)}
                value={modalBaseUrl}
                onChange={(e) => setModalBaseUrl(e.target.value)}
                required
              />
            </div>

            <div className="field-stack">
              <span>{t(($) => $.integrations.pat)}</span>
              <div className="jira-pat-input-wrap">
                <input
                  type={showPat ? "text" : "password"}
                  placeholder={t(($) => $.integrations.patPlaceholder)}
                  value={modalPat}
                  onChange={(e) => setModalPat(e.target.value)}
                  required
                />
                <button
                  type="button"
                  className="jira-eye-toggle-btn"
                  onClick={() => setShowPat((prev) => !prev)}
                  title={showPat ? "Hide PAT" : "Show PAT"}
                >
                  {showPat ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
                </button>
              </div>
            </div>
          </div>

          <div className="calendar-modal-footer">
            <button
              type="button"
              className="btn-modal-cancel"
              onClick={onClose}
              disabled={isSubmitting}
            >
              {t(($) => $.common.cancel)}
            </button>

            <button
              type="submit"
              className="btn-primary"
              disabled={isSubmitting || !modalName.trim() || !modalBaseUrl.trim() || !modalPat.trim()}
            >
              {isSubmitting ? t(($) => $.common.saving) : t(($) => $.integrations.saveAndConnect)}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
