import { useState } from "react";
import type { Team } from "../../lib/tauri";
import { setMyTeam } from "../../lib/tauri/preferences";
import { formatCommandError } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { existingTeam } from "../../lib/myTeam";
import { AlertCircleIcon } from "../shared/Icons";
import { SettingsGroup, SettingsRow } from "../shared/SettingsLayout";

type Props = {
  workspaceId: string;
  teams: Team[];
  /** Undefined while it loads. */
  myTeamId: string | null | undefined;
  onChanged?: (teamId: string | null) => void;
};

/** The lead's own team: Team, 1:1s, and reports open on it. Synced to the other devices. */
export function SettingsMyTeamSection({ workspaceId, teams, myTeamId, onChanged }: Props) {
  const { t } = useI18n();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function change(value: string) {
    const next = value || null;
    setSaving(true);
    try {
      await setMyTeam(workspaceId, next);
      onChanged?.(next);
      setError(null);
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setSaving(false);
    }
  }

  return (
    <SettingsGroup title={t(($) => $.settings.myTeam.title)} description={t(($) => $.settings.myTeam.desc)}>
      <div className="sx-card">
        <SettingsRow label={t(($) => $.settings.myTeam.label)} hint={t(($) => $.settings.myTeam.hint)} labelId="my-team-label">
          <select
            className="quiet-select"
            aria-labelledby="my-team-label"
            value={existingTeam(myTeamId, teams) ?? ""}
            disabled={myTeamId === undefined || saving || teams.length === 0}
            onChange={(event) => void change(event.target.value)}
          >
            <option value="">{t(($) => $.settings.myTeam.none)}</option>
            {teams.map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </select>
        </SettingsRow>
      </div>
      {teams.length === 0 && <p className="sx-hint">{t(($) => $.settings.myTeam.noTeams)}</p>}
      {error && (
        <p className="sx-msg is-error" role="alert">
          <AlertCircleIcon size={15} />
          <span>{error}</span>
        </p>
      )}
    </SettingsGroup>
  );
}
