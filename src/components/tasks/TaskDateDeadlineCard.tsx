import { useState } from "react";
import type { TaskInstance } from "../../lib/tauri";
import { useI18n } from "../../lib/i18n";
import type { analyzeTaskDeadline } from "../../lib/deadline";
import { FlagIcon } from "../shared/Icons";
import { DatePicker } from "../shared/DatePicker";

export interface TaskDateDeadlineCardProps {
  task: TaskInstance;
  deadlineFormatted: string | null;
  deadlineLabel: string | null;
  deadlineInfo: ReturnType<typeof analyzeTaskDeadline>;
  isUrgent: boolean;
  customDeadlineKey: string;
  setCustomDeadlineKey: (val: string) => void;
  busy: boolean;
  onSetDeadline: (dateKey: string | null) => Promise<void>;
}

export function TaskDateDeadlineCard({
  task,
  deadlineFormatted,
  deadlineLabel,
  deadlineInfo,
  isUrgent,
  customDeadlineKey,
  setCustomDeadlineKey,
  busy,
  onSetDeadline,
}: TaskDateDeadlineCardProps) {
  const { t } = useI18n();
  const [editDeadlineOpen, setEditDeadlineOpen] = useState(false);

  return (
    <div className={`date-detail-card ${isUrgent ? "is-urgent-deadline" : ""}`}>
      <div className="date-card-head">
        <span className={`date-card-icon icon-deadline ${isUrgent ? "is-urgent" : ""}`} aria-hidden="true">
          <FlagIcon size={16} />
        </span>
        <div className="date-card-titles">
          <strong className="date-type-title">{t(($) => $.taskDates.deadlineTitle)}</strong>
          <span className="date-value-text">
            {deadlineFormatted ? deadlineFormatted : t(($) => $.taskDates.noDeadlineSet)}
          </span>
          {deadlineLabel && (
            <span className={`deadline-status-text urgency-${deadlineInfo?.urgency}`}>
              {deadlineLabel}
            </span>
          )}
        </div>
        <div className="date-actions-group">
          {task.deadlineAt ? (
            <>
              <button
                type="button"
                className="btn-sm btn-ghost"
                onClick={() => setEditDeadlineOpen((v) => !v)}
              >
                {editDeadlineOpen ? t(($) => $.common.cancel) : t(($) => $.common.plannedDate)}
              </button>
              <button
                type="button"
                className="btn-sm btn-ghost btn-danger-hover"
                disabled={busy}
                onClick={() => void onSetDeadline(null)}
              >
                {t(($) => $.common.removeDeadline)}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn-sm btn-secondary"
              onClick={() => setEditDeadlineOpen((v) => !v)}
            >
              {t(($) => $.taskDates.setDeadlineBtn)}
            </button>
          )}
        </div>
      </div>

      {editDeadlineOpen && (
        <div className="date-edit-panel">
          <div className="custom-date-row">
            <DatePicker
              ariaLabel={t(($) => $.taskDates.selectDeadlineAria)}
              value={customDeadlineKey}
              onChange={(next) => setCustomDeadlineKey(next)}
            />
            <button
              type="button"
              className="btn-sm btn-primary"
              disabled={busy || !customDeadlineKey}
              onClick={async () => {
                await onSetDeadline(customDeadlineKey);
                setEditDeadlineOpen(false);
              }}
            >
              {t(($) => $.taskDates.saveDeadline)}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
