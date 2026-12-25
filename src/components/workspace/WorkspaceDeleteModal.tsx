import { useState, useEffect } from "react";
import type { Workspace } from "../../lib/tauri";
import { useI18n } from "../../lib/i18n";
import { Modal } from "../shared/Modal";
import { AlertIcon, TrashIcon } from "../shared/Icons";

export interface WorkspaceDeleteModalProps {
  workspace: Workspace | null;
  isDeleting: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}

export function WorkspaceDeleteModal({
  workspace,
  isDeleting,
  error,
  onClose,
  onConfirm,
}: WorkspaceDeleteModalProps) {
  const { t } = useI18n();
  const [deleteConfirmationInput, setDeleteConfirmationInput] = useState("");
  const [deleteAgreed, setDeleteAgreed] = useState(false);

  useEffect(() => {
    if (workspace) {
      setDeleteConfirmationInput("");
      setDeleteAgreed(false);
    }
  }, [workspace]);

  if (!workspace) return null;

  const isConfirmed =
    deleteConfirmationInput.trim() === workspace.name.trim() && deleteAgreed;

  return (
    <Modal
      isOpen={Boolean(workspace)}
      onClose={onClose}
      className="workspace-delete-modal"
      size="md"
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
            <h3 style={{ color: "var(--critical, #ef4444)" }}>
              {t(($) => $.workspaces.deleteModalTitle)}
            </h3>
            <p className="modal-subtitle">{t(($) => $.workspaces.deleteModalSubtitle, { name: workspace.name })}</p>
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
            onClick={() => void onConfirm()}
            disabled={isDeleting || !isConfirmed}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.4rem",
              backgroundColor: "var(--critical, #ef4444)",
              color: "#fff",
              padding: "0.55rem 1.2rem",
              borderRadius: "6px",
              fontWeight: 600,
              border: "none",
              cursor: isDeleting || !isConfirmed ? "not-allowed" : "pointer",
              opacity: isConfirmed ? 1 : 0.5,
            }}
          >
            <TrashIcon size={14} />
            <span>
              {isDeleting
                ? t(($) => $.workspaces.deletingWorkspace)
                : t(($) => $.workspaces.deleteModalConfirmBtn)}
            </span>
          </button>
        </div>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
        {/* Warning list box */}
        <div className="workspace-delete-warning-box">
          <div className="workspace-delete-warning-header">
            <AlertIcon size={16} />
            <strong>{t(($) => $.workspaces.deleteModalWarningTitle)}</strong>
          </div>
          <ul className="workspace-delete-warning-list">
            {t(($) => $.workspaces.deleteModalWarningList, { returnObjects: true }).map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </div>

        {/* Type-to-confirm Challenge */}
        <div
          className="form-group"
          style={{ display: "flex", flexDirection: "column", gap: "0.4rem" }}
        >
          <label
            className="form-label"
            htmlFor="workspace-delete-confirm-input"
            style={{ fontWeight: 600, fontSize: "0.82rem" }}
          >
            {t(($) => $.workspaces.deleteModalTypePrompt, { name: workspace.name })}
          </label>
          <input
            id="workspace-delete-confirm-input"
            type="text"
            className="form-input"
            value={deleteConfirmationInput}
            onChange={(e) => setDeleteConfirmationInput(e.target.value)}
            placeholder={t(($) => $.workspaces.deleteModalTypePlaceholder)}
            autoFocus
            dir="auto"
            style={{
              borderColor:
                deleteConfirmationInput.trim() === workspace.name.trim()
                  ? "#10b981"
                  : undefined,
            }}
          />
        </div>

        {/* Acknowledgment Checkbox */}
        <label className="workspace-delete-checkbox-label">
          <input
            type="checkbox"
            checked={deleteAgreed}
            onChange={(e) => setDeleteAgreed(e.target.checked)}
          />
          <span>{t(($) => $.workspaces.deleteModalConfirmCheckbox)}</span>
        </label>

        {error && <div className="error-banner">{error}</div>}
      </div>
    </Modal>
  );
}
