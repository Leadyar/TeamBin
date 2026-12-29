import { useI18n } from "../../lib/i18n";
import { syncSourceStatus, type SyncSourceState } from "../../lib/syncStatus";
import { CalendarIcon, JiraIcon, RefreshIcon } from "../shared/Icons";

export type TodaySyncSource = SyncSourceState & {
  kind: "calendar" | "jira";
  /** This source's own status line, shown in the tooltip of its button. */
  tooltip: string;
  onSync: () => void;
};

/**
 * One button for each background sync on Home. While all is well it is quiet:
 * the last sync time is in the tooltip. A late sync adds a dot, and a stopped
 * one says so in words.
 */
export function TodaySyncButtons({ sources }: { sources: TodaySyncSource[] }) {
  const { t } = useI18n();
  if (sources.length === 0) return null;

  return (
    <div className="today-hero-sync">
      {sources.map((source) => {
        const status = syncSourceStatus(source);
        const action =
          source.kind === "calendar"
            ? t(($) => $.today.syncSources.syncCalendar)
            : t(($) => $.today.syncSources.syncJira);
        const label = `${action}\n${source.tooltip}`;
        const SourceIcon = source.kind === "calendar" ? CalendarIcon : JiraIcon;
        return (
          <button
            key={source.kind}
            type="button"
            className={`today-hero-sync-btn today-sync-tooltip-target is-${status}`}
            onClick={source.onSync}
            disabled={source.syncing}
            aria-busy={source.syncing}
            data-tooltip={label}
            aria-label={label}
          >
            <SourceIcon size={15} />
            {status === "error" && <span>{t(($) => $.schedule.syncPausedTag)}</span>}
            <RefreshIcon size={12} className={`today-hero-sync-arrow${source.syncing ? " spin" : ""}`} />
          </button>
        );
      })}
    </div>
  );
}
