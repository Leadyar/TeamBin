import { formatDurationHuman, localDateTimeToIso } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { DatePicker } from "../shared/DatePicker";
import { ClockIcon } from "../shared/Icons";

export interface CreateTaskTimingSectionProps {
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
  initialStatus: "pending" | "in_progress" | "ready_for_deploy" | "completed";
  customCreatedAt: string;
  onCustomCreatedAtChange: (val: string) => void;
  customStartAt: string;
  onCustomStartAtChange: (val: string) => void;
  customReadyAt: string;
  onCustomReadyAtChange: (val: string) => void;
  customCompletedAt: string;
  onCustomCompletedAtChange: (val: string) => void;
  workingHoursTimezone?: string;
}

export function CreateTaskTimingSection({
  enabled,
  onToggle,
  initialStatus,
  customCreatedAt,
  onCustomCreatedAtChange,
  customStartAt,
  onCustomStartAtChange,
  customReadyAt,
  onCustomReadyAtChange,
  customCompletedAt,
  onCustomCompletedAtChange,
  workingHoursTimezone,
}: CreateTaskTimingSectionProps) {
  const { t, locale } = useI18n();

  if (!enabled) {
    return null;
  }

  const calculatedDuration =
    initialStatus === "completed"
      ? formatDurationHuman(
          localDateTimeToIso(customStartAt || customCreatedAt),
          localDateTimeToIso(customCompletedAt),
          locale,
        ) || t(($) => $.createTaskModal.lessThanMinute)
      : "";

  return (
    <section
      className="create-task-timing-panel"
      aria-label={t(($) => $.createTaskModal.customTimestampsSection)}
    >
      <div className="create-task-timing-header">
        <span className="create-task-timing-title">
          <ClockIcon size={13} />
          <span>{t(($) => $.createTaskModal.customTimestampsSection)}</span>
        </span>
        <div className="create-task-timing-header-end">
          {initialStatus === "completed" && (
            <span className="create-task-duration-pill">
              <span className="duration-label">{t(($) => $.createTaskModal.durationCalculated)}:</span>
              <strong className="duration-value">{calculatedDuration}</strong>
            </span>
          )}
          <button
            type="button"
            className="create-task-timing-reset-btn"
            onClick={() => onToggle(false)}
          >
            {t(($) => $.createTaskModal.disableCustomTimestamps)}
          </button>
        </div>
      </div>

      <div className="create-task-timing-grid">
        <div className="create-task-timing-cell">
          <label>{t(($) => $.createTaskModal.createdAtCustomLabel)}</label>
          <DatePicker
            mode="datetime"
            compact
            value={customCreatedAt}
            onChange={onCustomCreatedAtChange}
            ariaLabel={t(($) => $.createTaskModal.createdAtCustomLabel)}
            workingHoursTimezone={workingHoursTimezone}
          />
        </div>

        {(initialStatus === "in_progress" ||
          initialStatus === "ready_for_deploy" ||
          initialStatus === "completed") && (
          <div className="create-task-timing-cell">
            <label>{t(($) => $.createTaskModal.startAtCustomLabel)}</label>
            <DatePicker
              mode="datetime"
              compact
              value={customStartAt}
              onChange={onCustomStartAtChange}
              ariaLabel={t(($) => $.createTaskModal.startAtCustomLabel)}
              workingHoursTimezone={workingHoursTimezone}
            />
          </div>
        )}

        {(initialStatus === "ready_for_deploy" || initialStatus === "completed") && (
          <div className="create-task-timing-cell">
            <label>{t(($) => $.createTaskModal.readyAtCustomLabel)}</label>
            <DatePicker
              mode="datetime"
              compact
              value={
                customReadyAt ||
                (initialStatus === "completed"
                  ? customCompletedAt
                  : customStartAt || customCreatedAt)
              }
              onChange={onCustomReadyAtChange}
              ariaLabel={t(($) => $.createTaskModal.readyAtCustomLabel)}
              workingHoursTimezone={workingHoursTimezone}
            />
          </div>
        )}

        {initialStatus === "completed" && (
          <div className="create-task-timing-cell">
            <label>{t(($) => $.createTaskModal.completedAtCustomLabel)}</label>
            <DatePicker
              mode="datetime"
              compact
              value={customCompletedAt}
              onChange={onCustomCompletedAtChange}
              ariaLabel={t(($) => $.createTaskModal.completedAtCustomLabel)}
              workingHoursTimezone={workingHoursTimezone}
            />
          </div>
        )}
      </div>
    </section>
  );
}
