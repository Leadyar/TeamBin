import type { FormEvent } from "react";
import { useI18n } from "../../lib/i18n";
import { PlusIcon, SparklesIcon } from "../shared/Icons";
import { SettingsGroup } from "../shared/SettingsLayout";
import { WorkspaceColorField } from "../shared/WorkspaceColorField";
import { TimezoneSelect } from "../shared/TimezoneSelect";

export interface WorkspaceCreateFormProps {
  newName: string;
  onNewNameChange: (name: string) => void;
  newTimezone: string;
  onNewTimezoneChange: (tz: string) => void;
  newColor: string;
  onNewColorChange: (color: string) => void;
  seedingSample: boolean;
  onSubmit: (e: FormEvent) => void;
  onSeedSample: () => void;
}

export function WorkspaceCreateForm({
  newName,
  onNewNameChange,
  newTimezone,
  onNewTimezoneChange,
  newColor,
  onNewColorChange,
  seedingSample,
  onSubmit,
  onSeedSample,
}: WorkspaceCreateFormProps) {
  const { t } = useI18n();

  return (
    <div className="ws-details">
      <SettingsGroup
        title={t(($) => $.workspaces.createTitle)}
        description={t(($) => $.workspaces.createSubtitle)}
      >
        <form className="sx-card sx-card-pad ws-fields" onSubmit={onSubmit}>
          <label className="sx-field">
            <span className="sx-field-label">{t(($) => $.workspaces.nameLabel)}</span>
            <input
              className="sx-input"
              placeholder={t(($) => $.workspaces.namePlaceholder)}
              value={newName}
              onChange={(event) => onNewNameChange(event.target.value)}
              required
            />
          </label>
          <TimezoneSelect
            label={t(($) => $.workspaces.timezoneLabel)}
            value={newTimezone}
            onChange={onNewTimezoneChange}
            required
          />
          <WorkspaceColorField
            label={t(($) => $.workspaces.colorLabel)}
            value={newColor}
            onChange={onNewColorChange}
          />
          <div className="sx-card-actions">
            <button type="submit" className="sx-btn is-primary">
              <PlusIcon size={14} />
              <span>{t(($) => $.workspaces.createButton)}</span>
            </button>
          </div>
        </form>

        <div className="sx-card">
          <div className="sx-row">
            <div className="sx-row-copy">
              <span className="sx-row-label sx-row-label-icon">
                <span className="sx-icon-chip" aria-hidden="true">
                  <SparklesIcon size={15} />
                </span>
                {t(($) => $.workspaces.sampleTitle)}
              </span>
              <span className="sx-row-hint">{t(($) => $.workspaces.sampleSubtitle)}</span>
            </div>
            <button type="button" className="sx-btn" disabled={seedingSample} onClick={onSeedSample}>
              {seedingSample ? t(($) => $.workspaces.sampleLoading) : t(($) => $.workspaces.sampleButton)}
            </button>
          </div>
        </div>
      </SettingsGroup>
    </div>
  );
}
