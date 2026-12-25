import { useEffect, useMemo, useState } from "react";
import { type CalendarConnection, type CalendarEvent } from "../../lib/tauri/calendars";
import { formatTimeInTimezone } from "../../lib/format";
import {
  filterTodayEvents,
  findActiveMeeting,
  findNextUpcomingMeeting,
  formatMeetingTimeRemaining,
  formatTimeToMeeting,
} from "../../lib/timeline";
import { intlLocale, useI18n } from "../../lib/i18n";
import { CalendarIcon, ChevronDownIcon, ChevronUpIcon, ClockIcon } from "../shared/Icons";
import { TodayMeetingChip } from "./TodayMeetingChip";
import { TodayTimelineSyncBar } from "./TodayTimelineSyncBar";
import { useCalendarSync } from "./useCalendarSync";

export type TodayMeetingsTimelineProps = {
  workspaceId: string;
  events: CalendarEvent[];
  connections: CalendarConnection[];
  workspaceTimezone: string;
  todayKey: string;
  onSelectEvent: (event: CalendarEvent) => void;
  onRefreshCalendars?: () => Promise<void>;
  onSyncError?: (error: string | null) => void;
  externalSync?: ReturnType<typeof useCalendarSync>;
};

export function TodayMeetingsTimeline({
  workspaceId,
  events,
  connections,
  workspaceTimezone,
  todayKey,
  onSelectEvent,
  onRefreshCalendars,
  onSyncError,
  externalSync,
}: TodayMeetingsTimelineProps) {
  const { locale, t } = useI18n();
  const [isCollapsed, setIsCollapsed] = useState(() => {
    try {
      const saved = localStorage.getItem("teambin.timelineCollapsed");
      return saved !== null ? saved === "true" : false;
    } catch {
      return false;
    }
  });
  const [isCompact, setIsCompact] = useState(() => {
    try {
      const saved = localStorage.getItem("teambin.timelineCompact");
      return saved !== null ? saved === "true" : false;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem("teambin.timelineCollapsed", String(isCollapsed));
    } catch {
      // ignore
    }
  }, [isCollapsed]);

  useEffect(() => {
    const onCompactChanged = (e: Event) => {
      const customEvent = e as CustomEvent<boolean>;
      if (typeof customEvent.detail === "boolean") {
        setIsCompact(customEvent.detail);
      }
    };
    window.addEventListener("teambin:timeline-compact-changed", onCompactChanged);
    return () => {
      window.removeEventListener("teambin:timeline-compact-changed", onCompactChanged);
    };
  }, []);

  const internalSync = useCalendarSync({
    workspaceId,
    connections,
    workspaceTimezone,
    onRefreshCalendars,
    onSyncError,
    enabled: !externalSync,
  });

  const sync = externalSync ?? internalSync;
  const {
    now,
    isSyncing,
    syncError,
    isOverdue,
    syncProgressPercent,
    syncTooltip,
    autoSyncProgressTooltip,
    latestSyncConn,
    isWithinWorkSchedule,
    autoSyncMinutes,
    handleSync,
  } = sync;

  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );

  const activeConnections = useMemo(
    () => connections.filter((c) => c.isActive === 1),
    [connections],
  );

  const disabledConnectionIds = useMemo(() => {
    const ids = new Set<string>();
    for (const c of connections) {
      if (c.isActive !== 1) ids.add(c.id);
    }
    return ids;
  }, [connections]);

  const activeEvents = useMemo(
    () => events.filter((ev) => !disabledConnectionIds.has(ev.connectionId)),
    [events, disabledConnectionIds],
  );

  const todayEvents = useMemo(
    () => filterTodayEvents(activeEvents, workspaceTimezone, todayKey),
    [activeEvents, workspaceTimezone, todayKey],
  );

  const activeEvent = useMemo(
    () => findActiveMeeting(todayEvents, now),
    [todayEvents, now],
  );

  const nextUpcomingEvent = useMemo(
    () => findNextUpcomingMeeting(todayEvents, now),
    [todayEvents, now],
  );

  // Cancelled ("skipped") meetings fold into one line under the live ones.
  const [showSkipped, setShowSkipped] = useState(false);
  const liveEvents = useMemo(() => todayEvents.filter((ev) => ev.controlStatus !== "skipped"), [todayEvents]);
  const skippedEvents = useMemo(() => todayEvents.filter((ev) => ev.controlStatus === "skipped"), [todayEvents]);

  const connectionMap = useMemo(() => {
    const map = new Map<string, CalendarConnection>();
    for (const c of connections) {
      map.set(c.id, c);
    }
    return map;
  }, [connections]);

  if (activeConnections.length === 0) {
    return null;
  }

  function renderChip(ev: CalendarEvent, compact: boolean) {
    const conn = connectionMap.get(ev.connectionId);
    return (
      <TodayMeetingChip
        key={ev.id}
        event={ev}
        now={now}
        isCompact={compact}
        isNext={ev.id === nextUpcomingEvent?.id}
        swatchColor={conn?.color || "var(--accent)"}
        workspaceTimezone={workspaceTimezone}
        onSelectEvent={onSelectEvent}
      />
    );
  }

  const syncActionsNode = (
    <TodayTimelineSyncBar
      isOverdue={isOverdue}
      syncTooltip={syncTooltip}
      latestSyncConn={latestSyncConn}
      workspaceTimezone={workspaceTimezone}
      isSyncing={isSyncing}
      handleSync={handleSync}
      todayEventsCount={todayEvents.length}
      isCollapsed={isCollapsed}
      setIsCollapsed={setIsCollapsed}
      isWithinWorkSchedule={isWithinWorkSchedule}
      autoSyncMinutes={autoSyncMinutes}
      autoSyncProgressTooltip={autoSyncProgressTooltip}
      syncProgressPercent={syncProgressPercent}
      syncError={syncError}
      showSyncButton={!externalSync}
      showCollapseButton={true}
    />
  );


  // Empty state when calendar connection exists but no meetings today
  if (todayEvents.length === 0) {
    return (
      <aside className="today-timeline-card empty-card" aria-label={t(($) => $.today.meetingsTimelineTitle)}>
        <div className="today-timeline-header compact-header">
          <div className="today-timeline-title-group">
            <span className="today-timeline-icon">
              <CalendarIcon size={14} />
            </span>
            <span className="today-timeline-title">{t(($) => $.today.meetingsTimelineTitle)}</span>
            <span className="today-timeline-count-badge muted">
              {numFmt.format(0)}
            </span>
            <span className="today-timeline-empty-notice">{t(($) => $.today.noMeetingsToday)}</span>
          </div>
          {syncActionsNode}
        </div>
      </aside>
    );
  }

  return (
    <aside
      className={`today-timeline-card ${isCollapsed ? "is-collapsed" : ""} ${isCompact ? "is-compact" : ""}`}
      aria-label={t(($) => $.today.meetingsTimelineTitle)}
    >
      <div className="today-timeline-header">
        <div className="today-timeline-title-group">
          <span className="today-timeline-icon">
            <CalendarIcon size={15} />
          </span>
          <span className="today-timeline-title">{t(($) => $.today.meetingsTimelineTitle)}</span>
          <span className="today-timeline-count-badge">
            {t(($) => $.today.meetingsCount, { count: todayEvents.length })}
          </span>

          {activeEvent && (
            <div
              className="today-timeline-live-badge"
              title={`${activeEvent.title} (${formatMeetingTimeRemaining(activeEvent.endsAt, now, locale)})`}
            >
              <span className="timeline-live-dot" aria-hidden="true" />
              <span className="today-badge-status-text">{t(($) => $.today.nowOngoingBadge)}</span>
              <span className="today-badge-sep" aria-hidden="true">·</span>
              <bdi className="today-badge-event-title" title={activeEvent.title} dir="auto">
                {activeEvent.title}
              </bdi>
              <span className="today-timeline-remaining-tag live">
                {formatMeetingTimeRemaining(activeEvent.endsAt, now, locale)}
              </span>
            </div>
          )}

          {nextUpcomingEvent && (
            <div
              className="today-timeline-next-badge"
              title={`${nextUpcomingEvent.title} (${formatTimeToMeeting(nextUpcomingEvent.startsAt, now, locale)})`}
            >
              <ClockIcon size={12} />
              <span className="today-badge-status-text">{t(($) => $.today.nextMeetingBadge)}</span>
              <span className="today-badge-sep" aria-hidden="true">·</span>
              <bdi className="today-badge-event-title" title={nextUpcomingEvent.title} dir="auto">
                {nextUpcomingEvent.title}
              </bdi>
              <span className="today-next-badge-time">
                {formatTimeInTimezone(nextUpcomingEvent.startsAt, workspaceTimezone, locale)}
              </span>
              <span className="today-timeline-remaining-tag">
                {formatTimeToMeeting(nextUpcomingEvent.startsAt, now, locale)}
              </span>
            </div>
          )}
        </div>

        {syncActionsNode}
      </div>

      {!isCollapsed && (
        <div className="today-timeline-strip" role="region" aria-label={t(($) => $.today.meetingsTimelineTitle)}>
          <div className="today-timeline-scroll">
            {liveEvents.map((ev) => renderChip(ev, isCompact))}
          </div>
          {skippedEvents.length > 0 && (
            <div className="today-skipped-meetings">
              <button
                type="button"
                className="today-skipped-toggle"
                aria-expanded={showSkipped}
                onClick={() => setShowSkipped((open) => !open)}
              >
                <span>{t(($) => $.today.cancelledMeetings, { count: skippedEvents.length })}</span>
                {showSkipped ? <ChevronUpIcon size={13} /> : <ChevronDownIcon size={13} />}
              </button>
              {showSkipped && (
                <div className="today-timeline-scroll today-skipped-list">
                  {skippedEvents.map((ev) => renderChip(ev, true))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
