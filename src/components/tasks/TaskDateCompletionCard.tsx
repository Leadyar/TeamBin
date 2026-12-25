import { useState } from "react";
import type { TaskInstance } from "../../lib/tauri";
import { formatDurationHuman } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import type { analyzeCompletedDeadlinePerformance } from "../../lib/deadline";
import { AlertIcon, CheckCircleIcon, CheckIcon, ClockIcon } from "../shared/Icons";
import { DatePicker } from "../shared/DatePicker";

export interface TaskDateCompletionCardProps {
  task: TaskInstance;
  locale: string;
  numFmt: Intl.NumberFormat;
  completedFormatted: string | null;
  completedPerformance: ReturnType<typeof analyzeCompletedDeadlinePerformance>;
  customCompletedTime: string;
  setCustomCompletedTime: (val: string) => void;
  busy: boolean;
  onUpdateCompletedDate: (val: string) => Promise<void>;
}

export function TaskDateCompletionCard({
  task,
  locale,
  numFmt,
  completedFormatted,
  completedPerformance,
  customCompletedTime,
  setCustomCompletedTime,
  busy,
  onUpdateCompletedDate,
}: TaskDateCompletionCardProps) {
  const { t } = useI18n();
  const [editCompletionOpen, setEditCompletionOpen] = useState(false);

  return (
    <div className={`date-detail-card ${task.completedAt ? "is-completed-date" : ""}`}>
      <div className="date-card-head">
        <span className="date-card-icon icon-completed" aria-hidden="true">
          <CheckCircleIcon size={16} />
        </span>
        <div className="date-card-titles">
          <strong className="date-type-title">{t(($) => $.taskDates.completionDateTitle)}</strong>
          <span className="date-value-text">
            {completedFormatted ? completedFormatted : t(($) => $.taskDates.notCompletedYet)}
          </span>
          {completedPerformance && (
            <span className={`perf-badge perf-${completedPerformance.status}`}>
              {completedPerformance.status === "late" ? (
                <AlertIcon size={11} />
              ) : (
                <CheckIcon size={11} />
              )}
              <span>
                {completedPerformance.status === "early"
                  ? t(($) => $.taskDates.daysBeforeDeadline, { count: completedPerformance.diffDays })
                  : completedPerformance.status === "on_time"
                    ? t(($) => $.taskDates.onDeadline)
                    : t(($) => $.taskDates.daysOverdueDeadline, { count: completedPerformance.diffDays })}
              </span>
            </span>
          )}
          {task.completedAt && (task.startAt || task.createdAt) && (
            <span className="perf-badge perf-early" style={{ marginTop: 4 }}>
              <ClockIcon size={11} />
              <span>
                {t(($) => $.taskDates.durationOfWork)} {formatDurationHuman(task.startAt || task.createdAt, task.completedAt, locale) || t(($) => $.taskDates.underOneMinute)}
              </span>
            </span>
          )}
        </div>
        <div className="date-actions-group">
          <button
            type="button"
            className="btn-sm btn-ghost"
            onClick={() => setEditCompletionOpen((v) => !v)}
          >
            {editCompletionOpen
              ? t(($) => $.common.cancel)
              : task.completedAt
                ? t(($) => $.taskDates.editCompletionTime)
                : t(($) => $.taskDates.recordCompletionCustom)}
          </button>
        </div>
      </div>

      {editCompletionOpen && (
        <div className="date-edit-panel">
          <p className="form-helper-text">
            {t(($) => $.taskDates.completionHelper)}
          </p>
          <div className="custom-date-row spaced-top">
            <DatePicker
              mode="datetime"
              ariaLabel={t(($) => $.taskDates.setCompletionTimeAria)}
              value={customCompletedTime}
              onChange={setCustomCompletedTime}
            />
            <button
              type="button"
              className="btn-sm btn-primary"
              disabled={busy || !customCompletedTime}
              onClick={async () => {
                await onUpdateCompletedDate(customCompletedTime);
                setEditCompletionOpen(false);
              }}
            >
              {t(($) => $.taskDates.saveCompletionTime)}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
