import type { CalendarConnection } from "../../lib/tauri/calendars";
import { useI18n } from "../../lib/i18n";
import { TrashIcon } from "../shared/Icons";
import { Modal } from "../shared/Modal";

export interface CalendarDeleteModalProps {
  calendar: CalendarConnection | null;
  isDeleting: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (calendar: CalendarConnection) => Promise<void>;
}

export function CalendarDeleteModal({
  calendar,
  isDeleting,
  error,
  onClose,
  onConfirm,
}: CalendarDeleteModalProps) {
  const { t } = useI18n();

  if (!calendar) return null;

  return (
    <Modal
      isOpen={Boolean(calendar)}
      onClose={isDeleting ? () => {} : onClose}
      className="calendar-modal-card"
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
            <h3 id="calendar-delete-modal-title" style={{ color: "var(--critical, #ef4444)" }}>
              {t(($) => $.schedule.removeCalendar)}
            </h3>
            <p className="modal-subtitle">{calendar.name}</p>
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
            onClick={() => void onConfirm(calendar)}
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
            <span>{isDeleting ? "..." : t(($) => $.schedule.removeCalendar)}</span>
          </button>
        </div>
      }
    >
      <div className="calendar-modal-body">
        <p style={{ margin: "0.5rem 0", fontSize: "0.9rem", lineHeight: "1.6", color: "var(--text-strong)" }}>
          {t(($) => $.schedule.confirmDeleteCalendar)}
        </p>

        {error && (
          <div className="error-banner" style={{ marginTop: "1rem" }}>
            {error}
          </div>
        )}
      </div>
    </Modal>
  );
}
