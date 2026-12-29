import { useI18n } from "../../lib/i18n";
import { syncSourceStatus, type SyncSourceState } from "../../lib/syncStatus";
import { CalendarIcon, JiraIcon, MailIcon, RefreshIcon } from "./Icons";

export type SyncSource = SyncSourceState & {
  kind: "calendar" | "jira" | "mail";
  /** This source's own status line, shown in the tooltip of its button. */
  tooltip: string;
  onSync: () => void;
};

const SOURCE_ICONS = { calendar: CalendarIcon, jira: JiraIcon, mail: MailIcon };

/**
 * One button for each background sync, on Today, Calendar and Inbox. While all is well it is quiet:
 * the last sync time is in the tooltip. A late sync adds a dot, and a stopped
 * one says so in words.
 */
export function SyncButtons({ sources }: { sources: SyncSource[] }) {
  const { t } = useI18n();
  if (sources.length === 0) return null;

  return (
    <div className="source-sync">
      {sources.map((source) => {
        const status = syncSourceStatus(source);
        const action = {
          calendar: t(($) => $.today.syncSources.syncCalendar),
          jira: t(($) => $.today.syncSources.syncJira),
          mail: t(($) => $.mail.refresh),
        }[source.kind];
        const label = `${action}\n${source.tooltip}`;
        const SourceIcon = SOURCE_ICONS[source.kind];
        return (
          <button
            key={source.kind}
            type="button"
            className={`source-sync-btn today-sync-tooltip-target is-${status}`}
            onClick={source.onSync}
            disabled={source.syncing}
            aria-busy={source.syncing}
            data-tooltip={label}
            aria-label={label}
          >
            <SourceIcon size={15} />
            {status === "error" && <span>{t(($) => $.schedule.syncPausedTag)}</span>}
            <RefreshIcon size={12} className={`source-sync-arrow${source.syncing ? " spin" : ""}`} />
          </button>
        );
      })}
    </div>
  );
}
