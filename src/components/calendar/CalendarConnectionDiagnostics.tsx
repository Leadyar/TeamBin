import { useEffect, useState } from "react";
import { formatCommandError, formatInWorkspaceTimezone } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { getCalendarDiagnostics, type CalendarDiagnostics } from "../../lib/tauri/calendars";
import { AlertIcon } from "../shared/Icons";

type Props = {
  workspaceId: string;
  connectionId: string;
  workspaceTimezone: string;
  /** Reads again when it changes, for example after a sync. */
  refresh: unknown;
};

/** Why the last sync failed, and what the mail server sees of this app. */
export function CalendarConnectionDiagnostics({ workspaceId, connectionId, workspaceTimezone, refresh }: Props) {
  const { t, locale, calendarSystem } = useI18n();
  const [diagnostics, setDiagnostics] = useState<CalendarDiagnostics | null>(null);
  const [failure, setFailure] = useState<unknown>(null);

  useEffect(() => {
    let cancelled = false;
    getCalendarDiagnostics(workspaceId, connectionId)
      .then((next) => {
        if (cancelled) return;
        setDiagnostics(next);
        setFailure(null);
      })
      .catch((reason) => !cancelled && setFailure(reason));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, connectionId, refresh]);

  if (failure) {
    return (
      <p className="sx-msg is-error cal-conn-diagnostics" role="alert">
        {formatCommandError(failure)}
      </p>
    );
  }
  if (!diagnostics) return null;

  const { deviceId, deviceType, userAgents, lastError } = diagnostics;
  const facts = [
    { label: t(($) => $.schedule.diagnostics.deviceId), values: deviceId ? [deviceId] : [] },
    { label: t(($) => $.schedule.diagnostics.deviceType), values: deviceType ? [deviceType] : [] },
    { label: t(($) => $.schedule.diagnostics.userAgent), values: userAgents },
  ].filter(({ values }) => values.length > 0);
  if (!lastError && facts.length === 0) return null;

  return (
    <div className="cal-conn-diagnostics">
      {lastError && (
        <div className="sx-msg is-error cal-conn-error">
          <strong>
            <AlertIcon size={13} />
            {t(($) => $.schedule.diagnostics.lastError, {
              time: formatInWorkspaceTimezone(lastError.failedAt, workspaceTimezone, locale, calendarSystem),
            })}
          </strong>
          <p dir="auto">{formatCommandError(lastError.error)}</p>
        </div>
      )}
      {facts.length > 0 && (
        <details>
          <summary>{t(($) => $.schedule.diagnostics.title)}</summary>
          <dl>
            {facts.map(({ label, values }) => (
              <div key={label}>
                <dt>{label}</dt>
                {values.map((value) => (
                  <dd key={value}>
                    <code dir="ltr">{value}</code>
                  </dd>
                ))}
              </div>
            ))}
          </dl>
        </details>
      )}
    </div>
  );
}
