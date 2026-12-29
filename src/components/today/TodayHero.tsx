import type { CSSProperties, ReactNode } from "react";
import { openExternalUrl } from "../../lib/tauri";
import type { CalendarConnection, CalendarEvent } from "../../lib/tauri/calendars";
import { formatTimeInTimezone, formatTodayHeaderDate, formatTodayTitle } from "../../lib/format";
import { intlLocale, useI18n } from "../../lib/i18n";
import { cachedDateTimeFormat } from "../../lib/intlCache";
import {
  buildDayRibbon,
  filterActiveConnectionEvents,
  filterTodayEvents,
  findActiveMeeting,
  findNextUpcomingMeeting,
  formatMeetingTimeRemaining,
  formatTimeToMeeting,
} from "../../lib/timeline";
import type { WorkingHoursConfig } from "../../lib/workingHours";
import { VideoIcon } from "../shared/Icons";

export type TodayHeroProps = {
  workspaceTimezone: string;
  todayKey: string;
  events: CalendarEvent[];
  connections: CalendarConnection[];
  workingHours: WorkingHoursConfig;
  now: Date;
  onSelectEvent: (event: CalendarEvent) => void;
  /** Sync buttons, at the end of the title row. */
  actions?: ReactNode;
};

/**
 * Top of the Today screen: the date, the one meeting that matters now, and the
 * day ribbon, which draws today's meetings to scale on the working hours. The
 * other meetings are in the ribbon and in the meetings card. A day without
 * timed meetings has no ribbon.
 */
export function TodayHero({
  workspaceTimezone,
  todayKey,
  events,
  connections,
  workingHours,
  now,
  onSelectEvent,
  actions,
}: TodayHeroProps) {
  const { t, locale, calendarSystem } = useI18n();

  const hasCalendar = connections.some((c) => c.isActive === 1);
  const todayEvents = filterTodayEvents(
    filterActiveConnectionEvents(events, connections),
    workspaceTimezone,
    todayKey,
  );
  const timedEvents = todayEvents.filter((ev) => !ev.allDay);
  const active = findActiveMeeting(timedEvents, now);
  const meeting = active ?? findNextUpcomingMeeting(timedEvents, now);

  return (
    <header className="today-hero">
      <div className="today-hero-top">
        <div className="today-hero-heading">
          <h1 id="today-heading" title={formatTodayHeaderDate(todayKey, locale, calendarSystem)}>
            <span className="sr-only">{t(($) => $.today.currentActiveTitle)} </span>
            {formatTodayTitle(todayKey, locale, calendarSystem)}
          </h1>
          {hasCalendar &&
            (meeting ? (
              <div className={`today-hero-meeting${active ? " is-now" : ""}`}>
                <span className="sr-only">
                  {active ? t(($) => $.today.nowOngoingBadge) : t(($) => $.today.nextMeetingBadge)}
                </span>
                <button type="button" className="today-hero-meeting-title" onClick={() => onSelectEvent(meeting)}>
                  <bdi dir="auto">{meeting.title}</bdi>
                </button>
                <span className="today-hero-meeting-time">
                  {active
                    ? formatMeetingTimeRemaining(meeting.endsAt, now, locale)
                    : formatTimeToMeeting(meeting.startsAt, now, locale)}
                </span>
                {active?.meetingUrl && (
                  <button
                    type="button"
                    className="today-hero-join"
                    onClick={() => void openExternalUrl(active.meetingUrl!)}
                  >
                    <VideoIcon size={14} />
                    {t(($) => $.today.joinMeetingQuick)}
                  </button>
                )}
              </div>
            ) : (
              <p className="today-hero-clear">
                {todayEvents.length === 0
                  ? t(($) => $.today.noMeetingsToday)
                  : t(($) => $.today.noMoreMeetingsToday)}
              </p>
            ))}
        </div>
        {actions}
      </div>

      {timedEvents.length > 0 && (
        <DayRibbon
          events={timedEvents}
          connections={connections}
          workingHours={workingHours}
          workspaceTimezone={workspaceTimezone}
          todayKey={todayKey}
          now={now}
          activeId={active?.id ?? null}
          onSelectEvent={onSelectEvent}
        />
      )}
    </header>
  );
}

/** Labels on the ribbon: more than this is noise. */
const MAX_HOUR_STEPS = 6;

function DayRibbon({
  events,
  connections,
  workingHours,
  workspaceTimezone,
  todayKey,
  now,
  activeId,
  onSelectEvent,
}: Pick<TodayHeroProps, "events" | "connections" | "workingHours" | "workspaceTimezone" | "todayKey" | "now" | "onSelectEvent"> & {
  activeId: string | null;
}) {
  const { t, locale } = useI18n();
  const ribbon = buildDayRibbon(events, workingHours, workspaceTimezone, todayKey, now);
  const hourCount = ribbon.endHour - ribbon.startHour;
  const hourStep = Math.ceil(hourCount / MAX_HOUR_STEPS);
  const hours = Array.from({ length: Math.floor(hourCount / hourStep) + 1 }, (_, i) => i * hourStep);
  const hourFormat = cachedDateTimeFormat(intlLocale(locale), {
    hour: "numeric",
    hour12: locale !== "fa",
    timeZone: "UTC",
  });

  // Time runs from left to right in every language, like a clock face or a chart.
  return (
    <div
      dir="ltr"
      className={`day-ribbon${ribbon.laneCount > 1 ? " has-lanes" : ""}`}
      style={{ "--day-elapsed": `${ribbon.elapsedPercent}%`, "--day-lanes": ribbon.laneCount } as CSSProperties}
      role="group"
      aria-label={t(($) => $.today.dayRibbonAria)}
    >
      <div className="day-ribbon-track">
        {hours
          .filter((offset) => offset > 0 && offset < hourCount)
          .map((offset) => (
            <span
              key={offset}
              className="day-ribbon-tick"
              style={{ insetInlineStart: `${(offset / hourCount) * 100}%` }}
              aria-hidden="true"
            />
          ))}
        {ribbon.meetings.map(({ event, startPercent, widthPercent, lane }) => {
          const label = `${event.title}, ${formatTimeInTimezone(event.startsAt, workspaceTimezone, locale)} - ${formatTimeInTimezone(event.endsAt, workspaceTimezone, locale)}`;
          const isPast = event.id !== activeId && new Date(event.endsAt) <= now;
          return (
            <button
              key={event.id}
              type="button"
              className={`day-ribbon-meeting${event.id === activeId ? " is-now" : ""}${isPast ? " is-past" : ""}`}
              style={
                {
                  insetInlineStart: `${startPercent}%`,
                  inlineSize: `${widthPercent}%`,
                  "--day-lane": lane,
                  "--cal-swatch": connections.find((c) => c.id === event.connectionId)?.color || "var(--accent)",
                } as CSSProperties
              }
              title={label}
              aria-label={label}
              onClick={() => onSelectEvent(event)}
            >
              <bdi dir="auto">{event.title}</bdi>
            </button>
          );
        })}
      </div>
      <div className="day-ribbon-hours" aria-hidden="true">
        {hours.map((offset) => (
          <span
            key={offset}
            className={offset === hourCount ? "is-end" : undefined}
            style={{ insetInlineStart: `${(offset / hourCount) * 100}%` }}
          >
            {hourFormat.format(Date.UTC(2000, 0, 1, ribbon.startHour + offset))}
          </span>
        ))}
      </div>
      {ribbon.isNowInside && <span className="day-ribbon-now" aria-hidden="true" />}
    </div>
  );
}
