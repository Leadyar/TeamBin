import { useState } from "react";
import { addDaysToDateKey, nextMondayDateKey } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { CalendarIcon } from "../shared/Icons";
import { DatePicker } from "../shared/DatePicker";

export interface TaskDateDueCardProps {
  hasDueAt: boolean;
  dueKey: string;
  todayKey: string;
  isCompleted: boolean;
  dueFormatted: string | null;
  originalDueFormatted: string | null;
  customDueDateKey: string;
  setCustomDueDateKey: (val: string) => void;
  postponeReason: string;
  setPostponeReason: (val: string) => void;
  busy: boolean;
  onApplyPostpone: (dateKey: string, reason: string) => Promise<void>;
  onClearDue: () => Promise<void>;
}

export function TaskDateDueCard({
  hasDueAt,
  dueKey,
  todayKey,
  isCompleted,
  dueFormatted,
  originalDueFormatted,
  customDueDateKey,
  setCustomDueDateKey,
  postponeReason,
  setPostponeReason,
  busy,
  onApplyPostpone,
  onClearDue,
}: TaskDateDueCardProps) {
  const { t } = useI18n();
  const [editDueOpen, setEditDueOpen] = useState(false);

  return (
    <div className={`date-detail-card ${hasDueAt && dueKey < todayKey && !isCompleted ? "is-overdue" : ""}`}>
      <div className="date-card-head">
        <span className="date-card-icon icon-due" aria-hidden="true">
          <CalendarIcon size={16} />
        </span>
        <div className="date-card-titles">
          <strong className="date-type-title">{t(($) => $.taskDates.dueDateTitle)}</strong>
          <span className="date-value-text">{dueFormatted ?? t(($) => $.taskDates.noDueSet)}</span>
          {originalDueFormatted && (
            <span className="date-original-hint">
              {t(($) => $.taskDates.originalDueChanged, { orig: originalDueFormatted })}
            </span>
          )}
        </div>
        <div className="date-actions-group">
          <button
            type="button"
            className="btn-sm btn-ghost"
            onClick={() => setEditDueOpen((v) => !v)}
          >
            {editDueOpen ? t(($) => $.common.cancel) : t(($) => $.taskDates.changeDue)}
          </button>
          {hasDueAt && (
            <button
              type="button"
              className="btn-sm btn-ghost btn-danger-hover"
              disabled={busy}
              onClick={() => void onClearDue()}
            >
              {t(($) => $.taskDates.removeDue)}
            </button>
          )}
        </div>
      </div>

      {editDueOpen && (
        <div className="date-edit-panel">
          <div className="quick-presets-strip">
            <button
              type="button"
              className="btn-sm btn-secondary"
              onClick={async () => {
                await onApplyPostpone(addDaysToDateKey(todayKey, 1), t(($) => $.taskDates.postponeTomorrow));
                setEditDueOpen(false);
              }}
              disabled={busy}
            >
              {t(($) => $.common.tomorrow)}
            </button>
            <button
              type="button"
              className="btn-sm btn-secondary"
              onClick={async () => {
                await onApplyPostpone(addDaysToDateKey(todayKey, 2), t(($) => $.taskRow.plusTwoDays));
                setEditDueOpen(false);
              }}
              disabled={busy}
            >
              {t(($) => $.taskRow.plusTwoDays)}
            </button>
            <button
              type="button"
              className="btn-sm btn-secondary"
              onClick={async () => {
                await onApplyPostpone(nextMondayDateKey(todayKey), t(($) => $.taskRow.nextMonday));
                setEditDueOpen(false);
              }}
              disabled={busy}
            >
              {t(($) => $.taskRow.nextMonday)}
            </button>
            <button
              type="button"
              className="btn-sm btn-secondary"
              onClick={async () => {
                await onApplyPostpone(addDaysToDateKey(todayKey, 7), t(($) => $.taskRow.plusOneWeek));
                setEditDueOpen(false);
              }}
              disabled={busy}
            >
              {t(($) => $.taskRow.plusOneWeek)}
            </button>
          </div>

          <div className="custom-date-row spaced-top">
            <DatePicker
              ariaLabel={t(($) => $.common.plannedDate)}
              value={customDueDateKey}
              onChange={(next) => setCustomDueDateKey(next)}
            />
            <input
              type="text"
              className="form-input form-input-sm"
              placeholder={t(($) => $.taskRow.reasonPlaceholder)}
              value={postponeReason}
              onChange={(e) => setPostponeReason(e.target.value)}
            />
            <button
              type="button"
              className="btn-sm btn-primary"
              disabled={busy || !customDueDateKey}
              onClick={async () => {
                await onApplyPostpone(customDueDateKey, postponeReason);
                setEditDueOpen(false);
              }}
            >
              {t(($) => $.taskRow.apply)}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
