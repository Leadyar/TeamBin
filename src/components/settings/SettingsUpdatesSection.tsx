import { useEffect } from "react";
import {
  checkForUpdate,
  loadUpdateSettings,
  openUpdateDialog,
  setUpdateChannel,
  setUpdatesAutomatic,
  useAppUpdates,
} from "../../lib/appUpdates";
import { formatCommandError } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { DownloadIcon, RefreshIcon } from "../shared/Icons";
import { SettingsGroup, SettingsRow } from "../shared/SettingsLayout";

export function SettingsUpdatesSection({ onError }: { onError: (error: string) => void }) {
  const { t } = useI18n();
  const { phase, current, channel, automatic, update, checked, error, dialogOpen } = useAppUpdates();
  const busy = phase !== "idle";

  useEffect(() => {
    if (!current) void loadUpdateSettings().catch((reason) => onError(formatCommandError(reason)));
  }, [current, onError]);

  const status =
    phase === "checking"
      ? t(($) => $.updates.checking)
      : error !== null && !dialogOpen
        ? formatCommandError(error)
        : update
          ? t(($) => $.updates.available, { version: update.version })
          : checked
            ? t(($) => $.updates.upToDate)
            : undefined;

  return (
    <SettingsGroup title={t(($) => $.updates.title)} description={t(($) => $.updates.description)}>
      <div className="sx-card">
        <SettingsRow
          label={current ? t(($) => $.updates.version, { version: current }) : t(($) => $.updates.title)}
          hint={<span role="status">{status}</span>}
        >
          {update ? (
            <button type="button" className="sx-btn is-primary" disabled={busy} onClick={openUpdateDialog}>
              <DownloadIcon size={14} />
              <span>{t(($) => $.updates.whatsNew)}</span>
            </button>
          ) : (
            <button type="button" className="sx-btn" disabled={busy} onClick={() => void checkForUpdate()}>
              <RefreshIcon size={14} className={phase === "checking" ? "spin" : ""} />
              <span>{t(($) => $.updates.check)}</span>
            </button>
          )}
        </SettingsRow>
        <SettingsRow
          label={t(($) => $.updates.automatic)}
          hint={t(($) => $.updates.automaticHint)}
          labelId="updates-automatic-label"
        >
          <label className="sx-switch">
            <input
              type="checkbox"
              role="switch"
              aria-labelledby="updates-automatic-label"
              checked={automatic}
              onChange={(event) => setUpdatesAutomatic(event.target.checked)}
            />
            <span className="sx-switch-track" aria-hidden="true" />
          </label>
        </SettingsRow>
        <SettingsRow label={t(($) => $.updates.channel)} hint={t(($) => $.updates.channelHint)}>
          <div className="segmented-control" role="group" aria-label={t(($) => $.updates.channel)}>
            {(["stable", "prerelease"] as const).map((option) => (
              <button
                key={option}
                type="button"
                className={channel === option ? "active" : ""}
                aria-pressed={channel === option}
                disabled={busy}
                onClick={() => setUpdateChannel(option)}
              >
                {option === "stable" ? t(($) => $.updates.stable) : t(($) => $.updates.prerelease)}
              </button>
            ))}
          </div>
        </SettingsRow>
      </div>
    </SettingsGroup>
  );
}
