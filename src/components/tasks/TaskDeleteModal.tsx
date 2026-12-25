import { useState } from "react";
import { useI18n } from "../../lib/i18n";
import { TrashIcon } from "../shared/Icons";
import { Modal } from "../shared/Modal";

export interface TaskDeleteModalProps {
  isOpen: boolean;
  taskTitle: string;
  isDeleting: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}

export function TaskDeleteModal({
  isOpen,
  taskTitle,
  isDeleting,
  onClose,
  onConfirm,
}: TaskDeleteModalProps) {
  const { t } = useI18n();
  const [deleteUnderstood, setDeleteUnderstood] = useState(false);

  function handleClose() {
    if (!isDeleting) {
      setDeleteUnderstood(false);
      onClose();
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      className="drawer-delete-task-modal"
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
            <h3 id="delete-task-modal-title" style={{ color: "var(--critical, #ef4444)" }}>
              {t(($) => $.drawer.deleteTaskConfirmTitle)}
            </h3>
            <p className="modal-subtitle">{taskTitle}</p>
          </div>
        </div>
      }
      footer={
        <div className="calendar-modal-footer">
          <button
            type="button"
            className="btn-modal-cancel"
            disabled={isDeleting}
            onClick={handleClose}
          >
            {t(($) => $.common.cancel)}
          </button>
          <button
            type="button"
            className="btn-danger-solid"
            disabled={!deleteUnderstood || isDeleting}
            onClick={() => void onConfirm()}
          >
            {isDeleting ? t(($) => $.drawer.deletingTask) : t(($) => $.drawer.deleteTaskPermanentBtn)}
          </button>
        </div>
      }
    >
      <div className="calendar-modal-body" style={{ gap: "1rem" }}>
        <p style={{ margin: 0, fontSize: "0.85rem", lineHeight: 1.6, color: "var(--text-strong)" }}>
          {t(($) => $.drawer.deleteTaskConfirmDesc)}
        </p>

        <label className="danger-confirm-checkbox-row" style={{ marginTop: "0.25rem" }}>
          <input
            type="checkbox"
            checked={deleteUnderstood}
            onChange={(e) => setDeleteUnderstood(e.target.checked)}
            disabled={isDeleting}
          />
          <span style={{ fontSize: "0.82rem", userSelect: "none" }}>
            {t(($) => $.drawer.deleteTaskCheckbox)}
          </span>
        </label>
      </div>
    </Modal>
  );
}
