import { useState } from "react";
import { formatDayHeading } from "../../lib/format";
import { useI18n, type CalendarSystem } from "../../lib/i18n";
import { PlayIcon } from "../shared/Icons";
import { DatePicker } from "../shared/DatePicker";

export interface TaskDateStartCardProps {
  startFormatted: string | null;
  startDateKey: string;
  locale: string;
  calendarSystem: CalendarSystem;
  startAt?: string | null;
  customStartTime: string;
  setCustomStartTime: (val: string) => void;
  busy: boolean;
  onUpdateStartDate: (val: string) => Promise<void>;
}

export function TaskDateStartCard({
  startFormatted,
  startDateKey,
  locale,
  calendarSystem,
  startAt,
  customStartTime,
  setCustomStartTime,
  busy,
  onUpdateStartDate,
}: TaskDateStartCardProps) {
  const { t } = useI18n();
  const [editStartOpen, setEditStartOpen] = useState(false);

  return (
    <div className="date-detail-card">
      <div className="date-card-head">
        <span className="date-card-icon icon-start" aria-hidden="true">
          <PlayIcon size={16} />
        </span>
        <div className="date-card-titles">
          <strong className="date-type-title">{t(($) => $.taskDates.startDateTitle)}</strong>
          <span className="date-value-text">
            {startFormatted ? startFormatted : t(($) => $.taskDates.sameAsCreation)}
          </span>
        </div>
        <div className="date-actions-group">
          <button
            type="button"
            className="btn-sm btn-ghost"
            onClick={() => setEditStartOpen((v) => !v)}
          >
            {editStartOpen ? t(($) => $.common.cancel) : t(($) => $.taskDates.editStartTime)}
          </button>
        </div>
        <span className="date-status-pill">
          {startAt ? formatDayHeading(startDateKey, locale, calendarSystem) : t(($) => $.taskDates.initialCreation)}
        </span>
      </div>

      {editStartOpen && (
        <div className="date-edit-panel">
          <div className="custom-date-row">
            <DatePicker
              mode="datetime"
              ariaLabel={t(($) => $.taskDates.setStartTimeAria)}
              value={customStartTime}
              onChange={setCustomStartTime}
            />
            <button
              type="button"
              className="btn-sm btn-primary"
              disabled={busy || !customStartTime}
              onClick={async () => {
                await onUpdateStartDate(customStartTime);
                setEditStartOpen(false);
              }}
            >
              {t(($) => $.taskDates.saveStartTime)}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
