import { useState } from "react";
import { useI18n } from "../../lib/i18n";
import { ClockIcon } from "../shared/Icons";
import { DatePicker } from "../shared/DatePicker";

export interface TaskDateCreationCardProps {
  createdFormatted: string;
  ageDays: number;
  numFmt: Intl.NumberFormat;
  customCreatedTime: string;
  setCustomCreatedTime: (val: string) => void;
  busy: boolean;
  onUpdateCreatedDate: (val: string) => Promise<void>;
}

export function TaskDateCreationCard({
  createdFormatted,
  ageDays,
  numFmt,
  customCreatedTime,
  setCustomCreatedTime,
  busy,
  onUpdateCreatedDate,
}: TaskDateCreationCardProps) {
  const { t } = useI18n();
  const [editCreatedOpen, setEditCreatedOpen] = useState(false);

  return (
    <div className="date-detail-card">
      <div className="date-card-head">
        <span className="date-card-icon icon-created" aria-hidden="true">
          <ClockIcon size={16} />
        </span>
        <div className="date-card-titles">
          <strong className="date-type-title">{t(($) => $.taskDates.creationDateTitle)}</strong>
          <span className="date-value-text">{createdFormatted}</span>
        </div>
        <div className="date-actions-group">
          <button
            type="button"
            className="btn-sm btn-ghost"
            onClick={() => setEditCreatedOpen((v) => !v)}
          >
            {editCreatedOpen ? t(($) => $.common.cancel) : t(($) => $.taskDates.editCreationTime)}
          </button>
        </div>
        <span className="date-status-pill">
          {t(($) => $.taskDates.daysAgo, { count: ageDays })}
        </span>
      </div>

      {editCreatedOpen && (
        <div className="date-edit-panel">
          <div className="custom-date-row">
            <DatePicker
              mode="datetime"
              ariaLabel={t(($) => $.taskDates.setCreationTimeAria)}
              value={customCreatedTime}
              onChange={setCustomCreatedTime}
            />
            <button
              type="button"
              className="btn-sm btn-primary"
              disabled={busy || !customCreatedTime}
              onClick={async () => {
                await onUpdateCreatedDate(customCreatedTime);
                setEditCreatedOpen(false);
              }}
            >
              {t(($) => $.taskDates.saveCreationTime)}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
