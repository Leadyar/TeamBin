import { CheckIcon, ClockIcon } from "../shared/Icons";
import { TimePicker } from "../shared/TimePicker";
import { useI18n } from "../../lib/i18n";
import { SettingsGroup, SettingsRow } from "../shared/SettingsLayout";
import {
  type WorkingHoursConfig,
  formatWeeklyWorkingHours,
} from "../../lib/workingHours";

export interface SettingsWorkingHoursSectionProps {
  workingConfig: WorkingHoursConfig;
  isCurrentlyActive: boolean;
  saveError?: string | null;
  onUpdateConfig: (next: Partial<WorkingHoursConfig>) => void;
  onToggleDay: (day: number) => void;
}

export function SettingsWorkingHoursSection({
  workingConfig,
  isCurrentlyActive,
  saveError,
  onUpdateConfig,
  onToggleDay,
}: SettingsWorkingHoursSectionProps) {
  const { locale, calendarSystem, t } = useI18n();

  const days = (calendarSystem === "jalali"
    ? [
        { day: 6, label: t(($) => $.calendar.weekdaysJalali, { returnObjects: true })[0] }, // Saturday
        { day: 0, label: t(($) => $.calendar.weekdaysJalali, { returnObjects: true })[1] }, // Sunday
        { day: 1, label: t(($) => $.calendar.weekdaysJalali, { returnObjects: true })[2] }, // Monday
        { day: 2, label: t(($) => $.calendar.weekdaysJalali, { returnObjects: true })[3] }, // Tuesday
        { day: 3, label: t(($) => $.calendar.weekdaysJalali, { returnObjects: true })[4] }, // Wednesday
        { day: 4, label: t(($) => $.calendar.weekdaysJalali, { returnObjects: true })[5] }, // Thursday
        { day: 5, label: t(($) => $.calendar.weekdaysJalali, { returnObjects: true })[6] }, // Friday
      ]
    : [
        { day: 1, label: t(($) => $.calendar.weekdays, { returnObjects: true })[1] }, // Mon
        { day: 2, label: t(($) => $.calendar.weekdays, { returnObjects: true })[2] }, // Tue
        { day: 3, label: t(($) => $.calendar.weekdays, { returnObjects: true })[3] }, // Wed
        { day: 4, label: t(($) => $.calendar.weekdays, { returnObjects: true })[4] }, // Thu
        { day: 5, label: t(($) => $.calendar.weekdays, { returnObjects: true })[5] }, // Fri
        { day: 6, label: t(($) => $.calendar.weekdays, { returnObjects: true })[6] }, // Sat
        { day: 0, label: t(($) => $.calendar.weekdays, { returnObjects: true })[0] }, // Sun
      ]
  );

  return (
    <>
      <SettingsGroup
        title={t(($) => $.settings.workingHoursSectionTitle)}
        description={t(($) => $.settings.workingHoursSectionDesc)}
      >
        <div className="sx-card">
          <SettingsRow
            label={t(($) => $.settings.workingHoursEnableLabel)}
            hint={t(($) => $.settings.workingHoursEnableDesc)}
            labelId="working-hours-enable-label"
          >
            <label className="sx-switch">
              <input
                type="checkbox"
                role="switch"
                aria-labelledby="working-hours-enable-label"
                checked={workingConfig.enabled}
                onChange={(e) => onUpdateConfig({ enabled: e.target.checked })}
              />
              <span className="sx-switch-track" aria-hidden="true" />
              <span className="sx-visually-hidden">
                {workingConfig.enabled ? t(($) => $.common.active) : t(($) => $.common.disabled)}
              </span>
            </label>
          </SettingsRow>
        </div>
        <p className={`sx-status ${isCurrentlyActive ? "is-on" : ""}`} role="status">
          <span className="sx-dot" aria-hidden="true" />
          {isCurrentlyActive
            ? t(($) => $.settings.workingHoursStatusActive)
            : t(($) => $.settings.workingHoursStatusInactive)}
        </p>
      </SettingsGroup>

      <SettingsGroup
        title={t(($) => $.settings.hoursGroupTitle)}
        description={t(($) => $.settings.hoursGroupDesc)}
      >
        <div className={`sx-card sx-card-pad ${workingConfig.enabled ? "" : "is-disabled"}`}>
          <div className="sx-field-grid">
            <div className="sx-field">
              <span className="sx-field-label">{t(($) => $.settings.workStartHourLabel)}</span>
              <TimePicker
                value={workingConfig.startHour}
                onChange={(next) => onUpdateConfig({ startHour: next })}
                disabled={!workingConfig.enabled}
              />
            </div>
            <div className="sx-field">
              <span className="sx-field-label">{t(($) => $.settings.workEndHourLabel)}</span>
              <TimePicker
                value={workingConfig.endHour}
                onChange={(next) => onUpdateConfig({ endHour: next })}
                disabled={!workingConfig.enabled}
              />
            </div>
          </div>

          <div className="sx-field">
            <span className="sx-field-label" id="working-days-label">
              {t(($) => $.settings.workingDaysLabel)}
            </span>
            <div className="sx-week" role="group" aria-labelledby="working-days-label">
              {days.map(({ day, label }) => {
                const isSelected = workingConfig.workingDays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    className={`sx-day ${isSelected ? "is-selected" : ""}`}
                    aria-pressed={isSelected}
                    disabled={!workingConfig.enabled}
                    onClick={() => onToggleDay(day)}
                  >
                    <span>{label}</span>
                    {isSelected && <CheckIcon size={12} />}
                  </button>
                );
              })}
            </div>
          </div>

          <p className="sx-summary">
            <ClockIcon size={13} />
            <span>
              {t(($) => $.settings.workdaysSummaryWithTotal, {
                daysCount: workingConfig.workingDays.length,
                start: workingConfig.startHour,
                end: workingConfig.endHour,
                weeklyHours: formatWeeklyWorkingHours(workingConfig, locale),
              })}
            </span>
          </p>
        </div>
        {saveError && (
          <p className="sx-msg is-error" role="alert">
            {saveError}
          </p>
        )}
      </SettingsGroup>
    </>
  );
}
