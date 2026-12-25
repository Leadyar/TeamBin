import type { JiraConnection } from "../../lib/tauri/jira";
import { useI18n } from "../../lib/i18n";
import { TrashIcon } from "../shared/Icons";
import { Modal } from "../shared/Modal";

export interface JiraDeleteConnectionModalProps {
  connection: JiraConnection | null;
  isDeleting: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (connection: JiraConnection) => Promise<void>;
}

export function JiraDeleteConnectionModal({
  connection,
  isDeleting,
  error,
  onClose,
  onConfirm,
}: JiraDeleteConnectionModalProps) {
  const { t } = useI18n();

  if (!connection) return null;

  return (
    <Modal
      isOpen={Boolean(connection)}
      onClose={isDeleting ? () => {} : onClose}
      size="lg"
      title={
        <div className="modal-title-with-icon">
          <div
            className="modal-icon-badge"
            style={{
              background: "rgba(239, 68, 68, 0.12)",
              color: "var(--critical, #ef4444)",
              borderColor: "rgba(239, 68, 68, 0.3)",
            }}
            aria-hidden="true"
          >
            <TrashIcon size={20} />
          </div>
          <div>
            <h3 id="jira-delete-modal-title" style={{ color: "var(--critical, #ef4444)" }}>
              {t(($) => $.integrations.deleteModalTitle)}
            </h3>
            <p className="modal-subtitle">
              {connection.name} ({connection.baseUrl})
            </p>
          </div>
        </div>
      }
      footer={
        <div className="calendar-modal-footer">
          <button
            type="button"
            className="btn-modal-cancel"
            onClick={onClose}
            disabled={isDeleting}
          >
            {t(($) => $.common.cancel)}
          </button>

          <button
            type="button"
            className="btn-danger-solid"
            onClick={() => void onConfirm(connection)}
            disabled={isDeleting}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.4rem",
              backgroundColor: "var(--critical, #ef4444)",
              color: "#fff",
              padding: "0.5rem 1.1rem",
              borderRadius: "6px",
              fontWeight: 600,
              border: "none",
              cursor: isDeleting ? "not-allowed" : "pointer",
            }}
          >
            <TrashIcon size={14} />
            <span>{isDeleting ? t(($) => $.integrations.deletingConn) : t(($) => $.integrations.deleteConfirmBtn)}</span>
          </button>
        </div>
      }
    >
      <div className="calendar-modal-body">
        <p
          style={{
            margin: "0.5rem 0 1rem",
            fontSize: "0.9rem",
            lineHeight: "1.6",
            color: "var(--text-strong)",
          }}
        >
          {t(($) => $.integrations.deleteModalDesc, { name: connection.name })}
        </p>

        <div
          style={{
            background: "rgba(239, 68, 68, 0.06)",
            border: "1px solid rgba(239, 68, 68, 0.2)",
            borderRadius: "8px",
            padding: "0.75rem 1rem",
            fontSize: "0.82rem",
            color: "var(--critical, #ef4444)",
            display: "flex",
            flexDirection: "column",
            gap: "0.35rem",
          }}
        >
          <span>
            {t(($) => $.integrations.allIssuesAndSyncHistory)}
          </span>
          <span>
            {t(($) => $.integrations.linksBetweenCurrentTasksAnd)}
          </span>
          <span>
            {t(($) => $.integrations.mappedUsersAndProjectsWill)}
          </span>
        </div>

        {error && (
          <div className="error-banner" style={{ marginTop: "1rem" }}>
            {error}
          </div>
        )}
      </div>
    </Modal>
  );
}
