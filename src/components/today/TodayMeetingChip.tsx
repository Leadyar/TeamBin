import type { CSSProperties } from "react";
import { openExternalUrl } from "../../lib/tauri";
import type { CalendarEvent } from "../../lib/tauri/calendars";
import { formatTimeInTimezone } from "../../lib/format";
import { formatMeetingDuration, formatTimeToMeeting, parseAttendees } from "../../lib/timeline";
import { formatList, useI18n } from "../../lib/i18n";
import { MicIcon, RepeatIcon, UsersIcon, VideoIcon } from "../shared/Icons";

export interface TodayMeetingChipProps {
  event: CalendarEvent;
  now: Date;
  isCompact: boolean;
  isNext: boolean;
  /** The hero already shows this meeting as current, with its Join button. */
  isInHero?: boolean;
  swatchColor: string;
  workspaceTimezone: string;
  onSelectEvent: (event: CalendarEvent) => void;
  /** Offered on the meeting that is on now or comes next. */
  onOpenTranscript?: (event: CalendarEvent) => void;
}

export function TodayMeetingChip({
  event,
  now,
  isCompact,
  isNext,
  isInHero = false,
  swatchColor,
  workspaceTimezone,
  onSelectEvent,
  onOpenTranscript,
}: TodayMeetingChipProps) {
  const { locale, t } = useI18n();

  const start = new Date(event.startsAt);
  const end = new Date(event.endsAt);
  const isSkipped = event.controlStatus === "skipped";
  const isDone = event.controlStatus === "done";
  const isNow = !isSkipped && !isDone && now >= start && now <= end;
  const isPast = isSkipped || isDone || now > end;
  const isRecurring = Boolean(event.isRecurring);
  const attendees = parseAttendees(event.attendees);

  const statusLabel = t(($) => $.schedule.meetingStatuses[event.controlStatus]) || event.controlStatus;

  return (
    <div
      role="button"
      tabIndex={0}
      className={`today-meeting-chip ${isCompact ? "is-compact" : ""} ${isNow ? "is-now" : ""} ${isPast ? "is-past" : ""} status-${event.controlStatus}`}
      onClick={() => onSelectEvent(event)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelectEvent(event);
        }
      }}
      aria-label={`${event.title} (${statusLabel})`}
      style={{ "--cal-swatch": swatchColor } as CSSProperties}
    >
      <div
        className="today-meeting-chip-accent"
        style={{ backgroundColor: swatchColor }}
        aria-hidden="true"
      />

      <div className="today-meeting-chip-content">
        <div className="today-meeting-chip-track">
          <span
            className="today-meeting-chip-node"
            style={{ backgroundColor: swatchColor, borderColor: swatchColor }}
            aria-hidden="true"
          />
          <div className="today-meeting-time-row">
            <span className="today-meeting-time" dir={event.allDay ? undefined : "ltr"}>
              {Boolean(event.allDay)
                ? t(($) => $.common.allDay)
                : `${formatTimeInTimezone(event.startsAt, workspaceTimezone, locale)} - ${formatTimeInTimezone(event.endsAt, workspaceTimezone, locale)}`}
            </span>
            {!Boolean(event.allDay) && (
              <span className="today-meeting-duration">
                {formatMeetingDuration(event.startsAt, event.endsAt, locale)}
              </span>
            )}
          </div>

          <div className="today-meeting-badges-row">
            {isRecurring && (
              <span
                className="today-meeting-recurring-pill"
                title={t(($) => $.today.recurringMeetingTooltip)}
              >
                <RepeatIcon size={11} />
                <span>{t(($) => $.today.recurringBadge)}</span>
              </span>
            )}
            {isSkipped && (
              <span className="today-meeting-skipped-pill">
                {t(($) => $.schedule.meetingStatuses.skipped)}
              </span>
            )}
            {isNow && !isInHero && (
              <span className="today-meeting-live-pill">
                <span className="timeline-live-dot" aria-hidden="true" />
                {t(($) => $.today.nowOngoingBadge)}
              </span>
            )}
            {isNext && !isNow && (
              <span className="today-meeting-upcoming-pill">
                {formatTimeToMeeting(event.startsAt, now, locale)}
              </span>
            )}
          </div>
        </div>

        <div className="today-meeting-chip-body">
          <bdi className="today-meeting-title" title={event.title} dir="auto">
            {event.title}
          </bdi>
          {!isCompact && (event.location || event.organizer || event.description) && (
            <span
              className="today-meeting-subinfo"
              title={event.location || event.organizer || event.description || ""}
              dir="auto"
            >
              {event.location || event.organizer || event.description}
            </span>
          )}
        </div>

        {attendees.length > 0 && (
          <div
            className="today-meeting-attendees-row"
            title={`${t(($) => $.common.attendees)}: ${formatList(locale, attendees)}`}
          >
            <span className="today-meeting-attendees-icon" aria-hidden="true">
              <UsersIcon size={12} />
            </span>
            <div className="today-meeting-attendees-avatars">
              {attendees.slice(0, 3).map((att, idx) => (
                <span
                  key={idx}
                  className="today-meeting-attendee-avatar"
                  title={att}
                >
                  {att.trim().charAt(0).toUpperCase()}
                </span>
              ))}
              {attendees.length > 3 && (
                <span className="today-meeting-attendees-more">
                  {t(($) => $.today.moreAttendees, { n: attendees.length - 3 })}
                </span>
              )}
            </div>
            {!isCompact && attendees.length <= 2 && (
              <span className="today-meeting-attendees-names" dir="auto">
                {formatList(locale, attendees)}
              </span>
            )}
          </div>
        )}

        <div className="today-meeting-chip-footer">
          <span className={`today-meeting-status-pill status-${event.controlStatus}`}>
            {statusLabel}
          </span>
          {onOpenTranscript && (isNow || isNext) && !isSkipped && !event.allDay && (
            <button
              type="button"
              className="today-meeting-join-link"
              onClick={(e) => {
                e.stopPropagation();
                onOpenTranscript(event);
              }}
              // The chip itself opens on Enter and Space.
              onKeyDown={(e) => e.stopPropagation()}
            >
              <MicIcon size={isCompact ? 10 : 12} />
              <span>{t(($) => $.meetingsPage.transcript.title)}</span>
            </button>
          )}
          {event.meetingUrl && !isInHero && (
            <a
              href={event.meetingUrl}
              target="_blank"
              rel="noreferrer"
              className="today-meeting-join-link"
              title={t(($) => $.schedule.joinMeeting)}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (event.meetingUrl) {
                  void openExternalUrl(event.meetingUrl);
                }
              }}
            >
              <VideoIcon size={isCompact ? 10 : 12} />
              <span>{t(($) => $.today.joinMeetingQuick)}</span>
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
