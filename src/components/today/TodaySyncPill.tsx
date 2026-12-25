import { formatTimeInTimezone } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { mergeSyncSources, type SyncSourceState } from "../../lib/syncStatus";
import { CalendarIcon, JiraIcon, PauseIcon, RefreshIcon } from "../shared/Icons";

export type TodaySyncSource = SyncSourceState & {
  kind: "calendar" | "jira";
  /** This source's own status line, shown in the pill's tooltip. */
  tooltip: string;
  onSync: () => void;
};

/**
 * One header pill for every background sync on Home (calendars and linked
 * Jira tasks). It shows the oldest sync time and the worst state, lists each
 * source in its tooltip, and syncs all of them on click.
 */
export function TodaySyncPill({ sources, workspaceTimezone }: { sources: TodaySyncSource[]; workspaceTimezone: string }) {
  const { t, locale } = useI18n();
  if (sources.length === 0) return null;

  const merged = mergeSyncSources(sources);
  const time = merged.lastSyncedAt ? formatTimeInTimezone(merged.lastSyncedAt, workspaceTimezone, locale) : null;
  const tooltip = sources
    .map((source) => `${source.kind === "calendar" ? t(($) => $.today.syncSources.calendar) : t(($) => $.today.syncSources.jira)}: ${source.tooltip}`)
    .join("\n");
  const label = `${t(($) => $.today.syncSources.syncAll)}\n${tooltip}`;
  const isSyncing = merged.state === "syncing";

  function syncAll() {
    for (const source of sources) {
      if (!source.syncing) source.onSync();
    }
  }

  return (
    <div className="today-timeline-actions today-sync-merged">
      <div className="today-timeline-actions-inner">
        <div className="today-timeline-ctrl-group">
          <button
            type="button"
            className={[
              "today-timeline-sync-pill",
              "today-timeline-refresh-btn",
              "today-sync-tooltip-target",
              isSyncing && "is-syncing",
              merged.state === "error" && "is-error-paused",
              merged.state === "overdue" && "is-overdue",
              merged.state === "manual" && "is-manual-only",
              merged.state === "never" && "not-synced",
            ]
              .filter(Boolean)
              .join(" ")}
            onClick={syncAll}
            disabled={isSyncing}
            data-tooltip={label}
            aria-label={label}
          >
            <span className="today-sync-dot" aria-hidden="true" />
            <span className="today-sync-source-icons" aria-hidden="true">
              {sources.some((s) => s.kind === "calendar") && <CalendarIcon size={12} className="today-calendar-sync-icon" />}
              {sources.some((s) => s.kind === "jira") && <JiraIcon size={12} className="today-jira-sync-icon" />}
            </span>
            <span className="today-sync-text">
              {merged.state === "syncing" ? (
                t(($) => $.common.syncing)
              ) : merged.state === "error" ? (
                <span className="today-sync-paused-badge">{t(($) => $.schedule.syncPausedTag)}</span>
              ) : merged.state === "overdue" ? (
                <>
                  <span className="today-sync-overdue-badge">{t(($) => $.common.overdue)}</span>
                  {time && <span className="today-sync-time">{time}</span>}
                </>
              ) : merged.state === "never" ? (
                t(($) => $.schedule.neverSynced)
              ) : merged.state === "manual" ? (
                <>
                  <span className="today-sync-manual-badge">{t(($) => $.common.manual)}</span>
                  {time && <span className="today-sync-time">{time}</span>}
                </>
              ) : (
                `${t(($) => $.schedule.lastSyncedLabel)}: ${time}`
              )}
            </span>
            {merged.state === "error" ? (
              <PauseIcon size={12} className="today-sync-pause-icon" aria-hidden="true" />
            ) : (
              <RefreshIcon size={13} className={`today-sync-refresh-icon${isSyncing ? " is-spinning" : ""}`} />
            )}
          </button>
        </div>
      </div>
      {merged.percent !== null && merged.state !== "error" && (
        <div
          className={`today-timeline-progress-track today-sync-tooltip-target ${isSyncing ? "is-syncing" : ""}`}
          data-tooltip={tooltip}
          aria-label={tooltip}
          role="progressbar"
          aria-valuenow={Math.round(isSyncing ? 100 : merged.percent)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div className="today-timeline-progress-fill" style={{ width: `${isSyncing ? 100 : merged.percent}%` }} />
          {isSyncing && <span className="today-sync-progress-dot" aria-hidden="true" />}
        </div>
      )}
    </div>
  );
}
