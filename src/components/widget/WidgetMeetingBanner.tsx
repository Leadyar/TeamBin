import { openExternalUrl } from "../../lib/tauri";
import type { CalendarEvent } from "../../lib/tauri/calendars";
import { formatTimeInTimezone } from "../../lib/format";
import { formatMeetingTimeRemaining, formatTimeToMeeting } from "../../lib/timeline";
import { useI18n } from "../../lib/i18n";
import { ClockIcon, ExternalLinkIcon, VideoIcon } from "../shared/Icons";

export interface WidgetMeetingBannerProps {
  targetMeeting: CalendarEvent;
  isLive: boolean;
  now: Date;
  timezone: string;
  swatchColor: string;
  onOpenMain: () => void;
}

export function WidgetMeetingBanner({
  targetMeeting,
  isLive,
  now,
  timezone,
  swatchColor,
  onOpenMain,
}: WidgetMeetingBannerProps) {
  const { locale, t } = useI18n();

  return (
    <div
      className={`widget-meeting-glance ${isLive ? "is-live" : ""}`}
      role="button"
      tabIndex={0}
      onClick={onOpenMain}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpenMain();
        }
      }}
      title={
        t(($) => $.today.clickToOpenAndManage)
      }
      aria-label={
        isLive
          ? `${t(($) => $.today.nowOngoingBadge)}: ${targetMeeting.title}`
          : `${t(($) => $.today.nextMeetingBadge)}: ${targetMeeting.title}`
      }
    >
      <div className="widget-meeting-glance-start">
        {isLive ? (
          <span className="timeline-live-dot" aria-hidden="true" />
        ) : (
          <span
            className="widget-meeting-dot"
            style={{ backgroundColor: swatchColor }}
            aria-hidden="true"
          />
        )}
        <div className="widget-meeting-text">
          <div className="widget-meeting-top-line">
            <span className={`widget-meeting-tag ${isLive ? "is-live" : "is-upcoming"}`}>
              {!isLive && <ClockIcon size={11} />}
              <span>
                {isLive
                  ? `${t(($) => $.today.nowOngoingBadge)} · ${formatMeetingTimeRemaining(targetMeeting.endsAt, now, locale)}`
                  : `${t(($) => $.today.nextMeetingBadge)}: ${formatTimeToMeeting(targetMeeting.startsAt, now, locale)}`}
              </span>
            </span>
            <span className="widget-meeting-time">
              {Boolean(targetMeeting.allDay)
                ? t(($) => $.common.allDay)
                : `${formatTimeInTimezone(targetMeeting.startsAt, timezone, locale)} - ${formatTimeInTimezone(targetMeeting.endsAt, timezone, locale)}`}
            </span>
          </div>
          <bdi className="widget-meeting-title" title={targetMeeting.title} dir="auto">
            {targetMeeting.title}
          </bdi>
        </div>
      </div>

      <div className="widget-meeting-glance-end">
        {targetMeeting.meetingUrl && (
          <a
            href={targetMeeting.meetingUrl}
            target="_blank"
            rel="noreferrer"
            className={`widget-meeting-join-btn ${isLive ? "is-live" : ""}`}
            title={t(($) => $.schedule.joinMeeting)}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (targetMeeting.meetingUrl) {
                void openExternalUrl(targetMeeting.meetingUrl);
              }
            }}
          >
            <VideoIcon size={12} />
            {isLive && <span>{t(($) => $.today.joinMeetingQuick)}</span>}
          </a>
        )}
        <span className="widget-meeting-open-icon" aria-hidden="true">
          <ExternalLinkIcon size={12} />
        </span>
      </div>
    </div>
  );
}
