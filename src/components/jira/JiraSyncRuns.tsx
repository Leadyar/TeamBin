import { formatInWorkspaceTimezone } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import type { JiraSyncRun } from "../../lib/tauri/jira";
import { CheckIcon, ClockIcon, XIcon } from "../shared/Icons";

type JiraSyncRunsProps = {
  syncRuns: JiraSyncRun[];
  workspaceTimezone: string;
};

export function JiraSyncRuns({ syncRuns, workspaceTimezone }: JiraSyncRunsProps) {
  const { t, locale, calendarSystem } = useI18n();

  return (
    <div className="panel-card jira-tab-panel">
      {syncRuns.length === 0 ? (
        <p className="jira-empty-line">{t(($) => $.integrations.noSyncRunsYet)}</p>
      ) : (
        <div className="jira-runs-list">
          {syncRuns.map((run) => {
            const succeeded = run.status === "succeeded";
            return (
              <div key={run.id} className={`jira-run-card ${succeeded ? "" : "is-failed"}`}>
                <span className={`jira-run-status ${succeeded ? "is-succeeded" : "is-failed"}`}>
                  {succeeded ? <CheckIcon size={12} /> : <XIcon size={12} />}
                  <span>
                    {succeeded
                      ? t(($) => $.integrations.syncRunSucceeded)
                      : t(($) => $.integrations.syncRunFailed)}
                  </span>
                </span>

                <div className="jira-run-body">
                  <strong className="jira-run-summary">
                    {t(($) => $.integrations.syncRunSummary, { imported: run.importedCount, updated: run.updatedCount })}
                  </strong>
                  <span className="jira-run-time">
                    <ClockIcon size={12} />
                    {formatInWorkspaceTimezone(run.startedAt, workspaceTimezone, locale, calendarSystem)}
                  </span>
                  {run.errorSummary && <span className="jira-run-error">{run.errorSummary}</span>}
                </div>

                {run.cursor && (
                  <small className="jira-run-cursor" title={t(($) => $.integrations.cursorLabel)}>
                    {/* An ISO timestamp: keep it left-to-right inside RTL text */}
                    <bdi dir="ltr">{run.cursor.slice(0, 19).replace("T", " ")}</bdi>
                  </small>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
