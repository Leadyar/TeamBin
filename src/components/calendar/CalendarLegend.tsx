import type { CSSProperties } from "react";
import { useI18n } from "../../lib/i18n";
import { CheckIcon, FlagIcon, PlusIcon, VideoIcon } from "../shared/Icons";

export interface CalendarLegendProps {
  primaryMeetingColor: string;
  activeCalendarColors: string[];
}

export function CalendarLegend({
  primaryMeetingColor,
  activeCalendarColors,
}: CalendarLegendProps) {
  const { t } = useI18n();

  return (
    <div className="calendar-legend-bar" aria-label={t(($) => $.calendar.legendMeetings)}>
      <span
        className="calendar-legend-chip is-meeting"
        style={{ "--meeting-accent": primaryMeetingColor } as CSSProperties}
      >
        {activeCalendarColors.length > 1 ? (
          <span className="calendar-dot-cluster" aria-hidden="true">
            {activeCalendarColors.slice(0, 3).map((col) => (
              <span key={col} className="calendar-mini-dot" style={{ backgroundColor: col }} />
            ))}
          </span>
        ) : (
          <VideoIcon size={12} />
        )}
        <span>{t(($) => $.calendar.legendMeetings)}</span>
      </span>
      <span className="calendar-legend-chip is-input">
        <PlusIcon size={12} />
        <span>{t(($) => $.calendar.legendInput)}</span>
      </span>
      <span className="calendar-legend-chip is-output">
        <CheckIcon size={12} />
        <span>{t(($) => $.calendar.legendOutput)}</span>
      </span>
      <span className="calendar-legend-chip is-deadline">
        <FlagIcon size={12} />
        <span>{t(($) => $.calendar.legendDeadlines)}</span>
      </span>
    </div>
  );
}
