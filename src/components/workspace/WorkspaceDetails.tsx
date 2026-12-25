import type { CSSProperties, FormEvent } from "react";
import type { Workspace } from "../../lib/tauri";
import { useI18n } from "../../lib/i18n";
import { AlertIcon, CheckIcon, LinkIcon, TrashIcon } from "../shared/Icons";
import { SettingsGroup } from "../shared/SettingsLayout";
import { WorkspaceColorField } from "../shared/WorkspaceColorField";
import { TimezoneSelect } from "../shared/TimezoneSelect";
import { DEFAULT_WORKSPACE_COLOR, workspaceCssColor } from "../../lib/workspaceColor";

export function workspaceColorStyle(color: string): CSSProperties {
  return { "--ws-color": workspaceCssColor(color) } as CSSProperties;
}

export interface WorkspaceDetailsProps {
  workspace: Workspace;
  isActive: boolean;
  canDelete: boolean;
  editName: string;
  onEditNameChange: (name: string) => void;
  editTimezone: string;
  onEditTimezoneChange: (tz: string) => void;
  editColor: string;
  onEditColorChange: (color: string) => void;
  onSelect: () => void;
  onDiscard: () => void;
  onSave: (e: FormEvent) => void;
  onDeleteRequest: () => void;
}

/** The selected workspace: summary, editable details, and the danger zone. */
export function WorkspaceDetails({
  workspace,
  isActive,
  canDelete,
  editName,
  onEditNameChange,
  editTimezone,
  onEditTimezoneChange,
  editColor,
  onEditColorChange,
  onSelect,
  onDiscard,
  onSave,
  onDeleteRequest,
}: WorkspaceDetailsProps) {
  const { t } = useI18n();
  const dirty =
    editName !== workspace.name ||
    editTimezone !== workspace.timezone ||
    editColor !== (workspace.color || DEFAULT_WORKSPACE_COLOR);

  return (
    <div className="ws-details">
      <div className="sx-card ws-summary" style={workspaceColorStyle(workspace.color)}>
        <span className="ws-swatch is-lg" aria-hidden="true" />
        <div className="ws-summary-copy">
          <div className="ws-summary-title">
            <h3>{workspace.name}</h3>
            {isActive && (
              <span className="ws-active-tag">
                <CheckIcon size={11} />
                {t(($) => $.common.active)}
              </span>
            )}
          </div>
          <p>{isActive ? t(($) => $.workspaces.activeHint) : t(($) => $.workspaces.inactiveHint)}</p>
          <span className={`ws-jira ${workspace.connectedJira ? "is-on" : ""}`}>
            <LinkIcon size={12} />
            {workspace.connectedJira
              ? `${t(($) => $.workspaces.jiraLabel)} · ${workspace.connectedJira}`
              : t(($) => $.workspaces.noConnectedJira)}
          </span>
        </div>
        {!isActive && (
          <button type="button" className="sx-btn is-primary" onClick={onSelect}>
            {t(($) => $.workspaces.switchToBtn)}
          </button>
        )}
      </div>

      <form className="ws-form" onSubmit={onSave}>
        <SettingsGroup
          title={t(($) => $.workspaces.detailsTitle)}
          description={t(($) => $.workspaces.detailsDesc)}
        >
          <div className="sx-card sx-card-pad ws-fields">
            <label className="sx-field">
              <span className="sx-field-label">{t(($) => $.workspaces.nameLabel)}</span>
              <input
                className="sx-input"
                value={editName}
                onChange={(event) => onEditNameChange(event.target.value)}
                required
              />
            </label>
            <TimezoneSelect
              label={t(($) => $.workspaces.timezoneLabel)}
              value={editTimezone}
              onChange={onEditTimezoneChange}
              required
            />
            <WorkspaceColorField
              label={t(($) => $.workspaces.colorLabel)}
              value={editColor}
              onChange={onEditColorChange}
            />
          </div>
          <div className={`sx-savebar ws-savebar ${dirty ? "is-dirty" : ""}`}>
            <p className="sx-msg" role="status">
              {dirty ? t(($) => $.workspaces.unsavedChanges) : ""}
            </p>
            <button type="button" className="sx-btn is-ghost" disabled={!dirty} onClick={onDiscard}>
              {t(($) => $.workspaces.discardButton)}
            </button>
            <button type="submit" className="sx-btn is-primary" disabled={!dirty}>
              {t(($) => $.workspaces.saveButton)}
            </button>
          </div>
        </SettingsGroup>
      </form>

      <SettingsGroup
        title={t(($) => $.workspaces.dangerZoneHeading)}
        description={t(($) => $.workspaces.dangerZoneSubtitle)}
      >
        <div className="sx-card ws-danger">
          {canDelete ? (
            <div className="sx-row">
              <div className="sx-row-copy">
                <span className="sx-row-label">{t(($) => $.workspaces.deleteModalTitle)}</span>
                <span className="sx-row-hint">{t(($) => $.workspaces.deleteModalWarningTitle)}</span>
              </div>
              <button type="button" className="sx-btn is-danger" onClick={onDeleteRequest}>
                <TrashIcon size={14} />
                <span>{t(($) => $.workspaces.deleteWorkspaceBtn)}</span>
              </button>
            </div>
          ) : (
            <p className="ws-note">
              <AlertIcon size={14} />
              <span>{t(($) => $.workspaces.cannotDeleteOnlyWorkspace)}</span>
            </p>
          )}
        </div>
      </SettingsGroup>
    </div>
  );
}
