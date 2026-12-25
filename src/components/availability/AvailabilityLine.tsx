import type { DayCounts } from "../../lib/tauri/availability";
import type { Translate } from "../../lib/i18n";
import { CalendarIcon } from "../shared/Icons";

/**
 * "Available 18 of 22 working days (3 days off, 1 holiday)" for a report
 * period. The same days are left out of the report's working time.
 */
export function AvailabilityLine({ days, t }: { days: DayCounts; t: Translate }) {
  if (days.scheduled === 0) return null;
  const parts = [
    days.timeOff > 0 ? t(($) => $.availability.daysOff, { count: days.timeOff }) : null,
    days.holidays > 0 ? t(($) => $.availability.holidaysCount, { count: days.holidays }) : null,
  ].filter(Boolean);
  return (
    <p className={`av-line ${days.available < days.scheduled ? "is-reduced" : ""}`}>
      <CalendarIcon size={14} />
      <span>
        {t(($) => $.availability.availableOf, { available: days.available, scheduled: days.scheduled })}
        {parts.length > 0 && ` (${parts.join(", ")})`}
      </span>
    </p>
  );
}
