import type { Dispatch, SetStateAction } from "react";
import type { CalendarConnection } from "../../lib/tauri/calendars";
import { formatTimeInTimezone } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import {
  CalendarIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  PauseIcon,
  RefreshIcon,
} from "../shared/Icons";

export interface TodayTimelineSyncBarProps {
  isOverdue: boolean;
  syncTooltip: string;
  latestSyncConn: CalendarConnection | null;
  workspaceTimezone: string;
  isSyncing: boolean;
  handleSync: () => void;
  todayEventsCount: number;
  isCollapsed: boolean;
  setIsCollapsed: Dispatch<SetStateAction<boolean>>;
  isWithinWorkSchedule: boolean;
  autoSyncMinutes: number;
  autoSyncProgressTooltip: string;
  syncProgressPercent: number;
  syncError?: string | null;
  showSyncButton?: boolean;
  showCollapseButton?: boolean;
}

export function TodayTimelineSyncBar({
  isOverdue,
  syncTooltip,
  latestSyncConn,
  workspaceTimezone,
  isSyncing,
  handleSync,
  todayEventsCount,
  isCollapsed,
  setIsCollapsed,
  isWithinWorkSchedule,
  autoSyncMinutes,
  autoSyncProgressTooltip,
  syncProgressPercent,
  syncError,
  showSyncButton = true,
  showCollapseButton = true,
}: TodayTimelineSyncBarProps) {
  const { locale, t } = useI18n();

  const isManualOnly = autoSyncMinutes <= 0;
  const isPausedOutsideHours = !isManualOnly && !isWithinWorkSchedule;

  const syncBtnClass = [
    "today-timeline-sync-pill",
    "today-timeline-refresh-btn",
    isSyncing && "is-syncing",
    syncError && !isSyncing ? "is-error-paused" : isOverdue && "is-overdue",
    isManualOnly && "is-manual-only",
    isPausedOutsideHours && "is-paused",
    !latestSyncConn?.lastSyncedAt && !syncError && "not-synced",
  ]
    .filter(Boolean)
    .join(" ");

  const progressTrackClass = [
    "today-timeline-progress-track",
    isSyncing && "is-syncing",
    syncError && "is-error",
  ]
    .filter(Boolean)
    .join(" ");

  const syncBtnTitle = isSyncing
    ? (t(($) => $.common.syncing))
    : syncError
      ? `${t(($) => $.schedule.syncErrorTitle)}: ${syncError}`
      : isOverdue
        ? `${t(($) => $.schedule.syncOverdueBtnTooltip)}\n${syncTooltip}`
        : (t(($) => $.schedule.syncCalendarsWithStatus, { syncTooltip }));

  const syncBtnAriaLabel = isSyncing
    ? (t(($) => $.common.syncing))
    : syncError
      ? `${t(($) => $.schedule.syncErrorTitle)}: ${syncError}`
      : isOverdue
        ? `${syncTooltip} — ${t(($) => $.schedule.syncOverdueTooltip)}`
        : (t(($) => $.schedule.syncCalendars));

  const hasCollapse = showCollapseButton && todayEventsCount > 0;
  if (!showSyncButton && !hasCollapse) {
    return null;
  }

  return (
    <div className="today-timeline-actions">
      <div className="today-timeline-actions-inner">
        <div className="today-timeline-ctrl-group" role="toolbar" aria-label={t(($) => $.today.meetingsTimelineTitle)}>
          {showSyncButton && (
            <button
              type="button"
              className={`${syncBtnClass} today-sync-tooltip-target`}
              onClick={handleSync}
              disabled={isSyncing}
              data-tooltip={syncBtnTitle}
              aria-label={syncBtnAriaLabel}
            >
              <span className="today-sync-dot" aria-hidden="true" />
              <CalendarIcon size={12} className="today-calendar-sync-icon" aria-hidden="true" />
              <span className="today-sync-text">
                {isSyncing ? (
                  t(($) => $.common.syncing)
                ) : syncError ? (
                  <span className="today-sync-paused-badge">{t(($) => $.schedule.syncPausedTag)}</span>
                ) : isOverdue ? (
                  <>
                    <span className="today-sync-overdue-badge">{t(($) => $.common.overdue)}</span>
                    <span className="today-sync-time">
                      {latestSyncConn?.lastSyncedAt
                        ? formatTimeInTimezone(
                          latestSyncConn.lastSyncedAt,
                          workspaceTimezone,
                          locale,
                        )
                        : t(($) => $.schedule.neverSynced)}
                    </span>
                  </>
                ) : isManualOnly ? (
                  <>
                    <span className="today-sync-manual-badge">
                      {t(($) => $.common.manual)}
                    </span>
                    <span className="today-sync-time">
                      {latestSyncConn?.lastSyncedAt
                        ? formatTimeInTimezone(
                          latestSyncConn.lastSyncedAt,
                          workspaceTimezone,
                          locale,
                        )
                        : t(($) => $.schedule.neverSynced)}
                    </span>
                  </>
                ) : latestSyncConn?.lastSyncedAt ? (
                  `${t(($) => $.schedule.lastSyncedLabel)}: ${formatTimeInTimezone(
                    latestSyncConn.lastSyncedAt,
                    workspaceTimezone,
                    locale,
                  )}`
                ) : (
                  t(($) => $.schedule.neverSynced)
                )}
              </span>
              {syncError && !isSyncing ? (
                <PauseIcon size={12} className="today-sync-pause-icon" aria-hidden="true" />
              ) : (
                <RefreshIcon size={13} className={`today-sync-refresh-icon${isSyncing ? " is-spinning" : ""}`} />
              )}
            </button>
          )}

          {hasCollapse && (
            <>
              {showSyncButton && <span className="today-timeline-ctrl-divider" aria-hidden="true" />}
              <button
                type="button"
                className="today-timeline-action-btn today-timeline-collapse-btn"
                onClick={() => setIsCollapsed((prev) => !prev)}
                aria-expanded={!isCollapsed}
                aria-label={isCollapsed ? t(($) => $.today.expandTimeline) : t(($) => $.today.collapseTimeline)}
                title={isCollapsed ? t(($) => $.today.expandTimeline) : t(($) => $.today.collapseTimeline)}
              >
                {isCollapsed ? <ChevronDownIcon size={14} /> : <ChevronUpIcon size={14} />}
              </button>
            </>
          )}
        </div>
      </div>
      {showSyncButton && isWithinWorkSchedule && autoSyncMinutes > 0 && !(syncError && !isSyncing) && (
        <div
          className={`${progressTrackClass} today-sync-tooltip-target`}
          data-tooltip={autoSyncProgressTooltip}
          aria-label={autoSyncProgressTooltip}
          role="progressbar"
          aria-valuenow={Math.round(syncProgressPercent)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className="today-timeline-progress-fill"
            style={{ width: `${syncProgressPercent}%` }}
          />
          {isSyncing && <span className="today-sync-progress-dot" aria-hidden="true" />}
        </div>
      )}
    </div>
  );
}
