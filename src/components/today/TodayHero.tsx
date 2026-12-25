import type { CSSProperties, ReactNode } from "react";
import { openExternalUrl } from "../../lib/tauri";
import type { CalendarConnection, CalendarEvent } from "../../lib/tauri/calendars";
import { formatTimeInTimezone, formatTodayHeaderDate } from "../../lib/format";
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
  workspaceName: string;
  workspaceTimezone: string;
  todayKey: string;
  events: CalendarEvent[];
  connections: CalendarConnection[];
  workingHours: WorkingHoursConfig;
  now: Date;
  onSelectEvent: (event: CalendarEvent) => void;
  /** Sync status, at the end of the title row. */
  actions?: ReactNode;
};

/**
 * Top of the Today screen: the date, the current and next meeting, and the
 * day ribbon, which draws today's meetings to scale on the working hours.
 * Without a connected calendar there is nothing to draw, so only the title
 * row shows.
 */
export function TodayHero({
  workspaceName,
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
  const next = findNextUpcomingMeeting(timedEvents, now);

  return (
    <header className="today-hero">
      <div className="today-hero-top">
        <div className="today-hero-heading">
          <p className="today-hero-workspace">{workspaceName}</p>
          <h1 id="today-heading">
            <span className="sr-only">{t(($) => $.today.currentActiveTitle)} </span>
            {formatTodayHeaderDate(todayKey, locale, calendarSystem)}
          </h1>
        </div>
        {actions}
      </div>

      {hasCalendar && (
        <>
          <div className="today-hero-status">
            {active && (
              <div className="today-hero-meeting is-now">
                <span className="today-hero-meeting-state">{t(($) => $.today.nowOngoingBadge)}</span>
                <button type="button" className="today-hero-meeting-title" onClick={() => onSelectEvent(active)}>
                  <bdi dir="auto">{active.title}</bdi>
                </button>
                <span className="today-hero-meeting-time">
                  {formatMeetingTimeRemaining(active.endsAt, now, locale)}
                </span>
                {active.meetingUrl && (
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
            )}
            {next && (
              <div className="today-hero-meeting">
                <span className="today-hero-meeting-state">{t(($) => $.today.nextMeetingBadge)}</span>
                <button type="button" className="today-hero-meeting-title" onClick={() => onSelectEvent(next)}>
                  <bdi dir="auto">{next.title}</bdi>
                </button>
                <span className="today-hero-meeting-time">{formatTimeToMeeting(next.startsAt, now, locale)}</span>
              </div>
            )}
            {!active && !next && (
              <p className="today-hero-clear">
                {todayEvents.length === 0
                  ? t(($) => $.today.noMeetingsToday)
                  : t(($) => $.today.noMoreMeetingsToday)}
              </p>
            )}
          </div>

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
        </>
      )}
    </header>
  );
}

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
  const hours = Array.from({ length: hourCount + 1 }, (_, i) => ribbon.startHour + i);
  const hourNearNow = ribbon.isNowInside
    ? Math.round(ribbon.startHour + (ribbon.elapsedPercent / 100) * hourCount)
    : null;
  const hourFormat = cachedDateTimeFormat(intlLocale(locale), {
    hour: "numeric",
    hour12: locale !== "fa",
    timeZone: "UTC",
  });

  return (
    <div
      className={`day-ribbon${hourCount > 12 ? " is-long" : ""}${ribbon.laneCount > 1 ? " has-lanes" : ""}`}
      style={{ "--day-elapsed": `${ribbon.elapsedPercent}%`, "--day-lanes": ribbon.laneCount } as CSSProperties}
      role="group"
      aria-label={t(($) => $.today.dayRibbonAria)}
    >
      <div className="day-ribbon-track">
        <span className="day-ribbon-elapsed" aria-hidden="true" />
        {hours.slice(1, -1).map((hour, i) => (
          <span
            key={hour}
            className="day-ribbon-tick"
            style={{ insetInlineStart: `${((i + 1) / hourCount) * 100}%` }}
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
        {hours.map((hour, i) => (
          <span
            key={hour}
            className={hour === hourNearNow ? "is-near-now" : undefined}
            style={{ insetInlineStart: `${(i / hourCount) * 100}%` }}
          >
            {hourFormat.format(Date.UTC(2000, 0, 1, hour))}
          </span>
        ))}
      </div>
      {ribbon.isNowInside && (
        <>
          <span className="day-ribbon-now" aria-hidden="true" />
          <span className="day-ribbon-now-time" aria-hidden="true">
            {formatTimeInTimezone(now.toISOString(), workspaceTimezone, locale)}
          </span>
        </>
      )}
    </div>
  );
}
