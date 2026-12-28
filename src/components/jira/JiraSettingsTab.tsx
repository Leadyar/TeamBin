import { useEffect, useRef, useState } from "react";
import type {
  JiraBoard,
  JiraConnection,
  JiraExecutionStatus,
  JiraProject,
  JiraStatusMapping,
} from "../../lib/tauri/jira";
import { useI18n } from "../../lib/i18n";
import { SettingsGroup, SettingsRow } from "../shared/SettingsLayout";
import { JiraTimeRepair } from "./JiraTimeRepair";
import { CheckIcon, FileTextIcon, KeyIcon, PlusIcon, RefreshIcon, TrashIcon } from "../shared/Icons";

export interface JiraSettingsTabProps {
  connection: JiraConnection;
  testStatus?: string;
  testing: boolean;
  onTest: () => void;
  onEditPat: () => void;
  onDelete: () => void;
  onAddConnection: () => void;

  projects: JiraProject[];
  discoveringProjects: boolean;
  linkingProject: boolean;
  onDiscoverProjects: () => void;
  onSelectProject: (projectKey: string) => void;

  autoSyncInterval: number;
  onAutoSyncChange: (minutes: number) => void;

  issueType: string;
  labels: string;
  targetStatus: string;
  savingCreation: boolean;
  onSaveCreation: (data: { issueType: string; labels: string; targetStatus: string }) => Promise<void>;

  boards: JiraBoard[];
  selectedBoardId: string;
  loadingBoards: boolean;
  loadingColumns: boolean;
  savingMappings: boolean;
  mappings: JiraStatusMapping[];
  columnByStatusId: Map<string, string>;
  onLoadBoards: () => Promise<void>;
  onSelectBoard: (boardId: string) => Promise<void>;
  onMappingChange: (statusId: string, executionStatus: JiraExecutionStatus) => void;
  onSaveMappings: () => Promise<void>;
}

const AUTO_SYNC_OPTIONS = [0, 5, 10, 15, 30, 60] as const;

/** Connection, project, sync and Jira-board settings in the Settings-page layout. */
export function JiraSettingsTab(props: JiraSettingsTabProps) {
  const { t } = useI18n();
  const { connection } = props;

  const [issueType, setIssueType] = useState(props.issueType);
  const [labels, setLabels] = useState(props.labels);
  const [targetStatus, setTargetStatus] = useState(props.targetStatus);
  const [savedCreation, setSavedCreation] = useState(false);

  useEffect(() => {
    setIssueType(props.issueType);
    setLabels(props.labels);
    setTargetStatus(props.targetStatus);
  }, [props.issueType, props.labels, props.targetStatus]);

  // Boards come from Jira itself: fetch them once, the first time this tab opens.
  const boardsRequested = useRef(false);
  useEffect(() => {
    if (boardsRequested.current || props.boards.length > 0 || props.loadingBoards) return;
    boardsRequested.current = true;
    void props.onLoadBoards();
  }, [props]);

  const linkedProject = connection.selectedProjectKey
    ? props.projects.find((p) => p.projectKey === connection.selectedProjectKey)
    : undefined;

  const autoSyncLabel = (minutes: number) => {
    switch (minutes) {
      case 5:
        return t(($) => $.schedule.autoSyncEvery5Min);
      case 10:
        return t(($) => $.schedule.autoSyncEvery10Min);
      case 15:
        return t(($) => $.schedule.autoSyncEvery15Min);
      case 30:
        return t(($) => $.schedule.autoSyncEvery30Min);
      case 60:
        return t(($) => $.schedule.autoSyncEvery60Min);
      default:
        return t(($) => $.schedule.autoSyncDisabled);
    }
  };

  return (
    <div className="jira-settings">
      <SettingsGroup
        title={t(($) => $.integrations.settingsConnectionTitle)}
        description={t(($) => $.integrations.settingsConnectionDesc)}
      >
        <div className="sx-card">
          <SettingsRow label={connection.name} hint={connection.baseUrl}>
            <span className={`sx-badge jira-test-badge ${props.testStatus === "ok" ? "is-ok" : ""}`}>
              {props.testStatus === "ok" && <CheckIcon size={12} />}
              {props.testing
                ? t(($) => $.integrations.testing)
                : props.testStatus === "ok"
                  ? t(($) => $.integrations.statusConnected)
                  : t(($) => $.integrations.statusNotTested)}
            </span>
            <button type="button" className="sx-btn is-sm" onClick={props.onTest} disabled={props.testing}>
              <RefreshIcon size={13} className={props.testing ? "spin" : ""} />
              <span>{t(($) => $.integrations.testConn)}</span>
            </button>
          </SettingsRow>
          <SettingsRow label={t(($) => $.integrations.settingsTokenLabel)} hint={t(($) => $.integrations.settingsTokenHint)}>
            <button type="button" className="sx-btn is-sm" onClick={props.onEditPat}>
              <KeyIcon size={13} />
              <span>{t(($) => $.integrations.editPatBtn)}</span>
            </button>
          </SettingsRow>
          <SettingsRow label={t(($) => $.integrations.settingsRemoveLabel)} hint={t(($) => $.integrations.settingsRemoveHint)}>
            <button type="button" className="sx-btn is-sm is-danger" onClick={props.onDelete}>
              <TrashIcon size={13} />
              <span>{t(($) => $.common.delete)}</span>
            </button>
          </SettingsRow>
        </div>
        <div>
          <button type="button" className="sx-btn is-ghost is-sm" onClick={props.onAddConnection}>
            <PlusIcon size={13} />
            <span>{t(($) => $.integrations.addConnection)}</span>
          </button>
        </div>
      </SettingsGroup>

      <SettingsGroup
        title={t(($) => $.integrations.linkedProjectTitle)}
        description={t(($) => $.integrations.noProjectLinkedDesc)}
      >
        <div className="sx-card">
          <SettingsRow
            label={
              linkedProject
                ? `${linkedProject.projectKey} — ${linkedProject.name}`
                : (connection.selectedProjectKey ?? t(($) => $.integrations.settingsNoProject))
            }
            hint={t(($) => $.integrations.settingsProjectHint)}
          >
            {props.projects.length > 0 && (
              <select
                className="sx-input jira-settings-select"
                value={connection.selectedProjectKey ?? ""}
                onChange={(e) => props.onSelectProject(e.target.value)}
                disabled={props.linkingProject}
                aria-label={t(($) => $.integrations.linkedProjectTitle)}
              >
                <option value="">{t(($) => $.integrations.selectLinkedProject)}</option>
                {props.projects.map((p) => (
                  <option key={p.id} value={p.projectKey}>
                    {p.projectKey} — {p.name}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              className="sx-btn is-sm"
              onClick={props.onDiscoverProjects}
              disabled={props.discoveringProjects}
            >
              <FileTextIcon size={13} />
              <span>
                {props.discoveringProjects
                  ? t(($) => $.integrations.discoveringProjects)
                  : t(($) => $.integrations.discoverProjects)}
              </span>
            </button>
            {connection.selectedProjectKey && props.projects.length === 0 && (
              <button
                type="button"
                className="sx-btn is-sm is-ghost"
                onClick={() => props.onSelectProject("")}
                disabled={props.linkingProject}
              >
                {t(($) => $.integrations.unlinkProject)}
              </button>
            )}
          </SettingsRow>
        </div>
      </SettingsGroup>

      <SettingsGroup
        title={t(($) => $.integrations.tasksAutoSyncIntervalTitle)}
        description={t(($) => $.integrations.tasksAutoSyncIntervalDesc)}
      >
        <div className="sx-card">
          <SettingsRow label={t(($) => $.integrations.settingsAutoSyncLabel)}>
            <select
              className="sx-input jira-settings-select"
              value={props.autoSyncInterval}
              onChange={(e) => props.onAutoSyncChange(Number(e.target.value))}
              aria-label={t(($) => $.integrations.tasksAutoSyncIntervalTitle)}
            >
              {AUTO_SYNC_OPTIONS.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {autoSyncLabel(minutes)}
                </option>
              ))}
            </select>
          </SettingsRow>
        </div>
      </SettingsGroup>

      <SettingsGroup
        title={t(($) => $.integrations.creationSettingsTitle)}
        description={t(($) => $.integrations.creationSettingsDesc)}
      >
        <form
          className="sx-card sx-card-pad"
          onSubmit={(event) => {
            event.preventDefault();
            void props.onSaveCreation({ issueType, labels, targetStatus }).then(() => {
              setSavedCreation(true);
              window.setTimeout(() => setSavedCreation(false), 3000);
            });
          }}
        >
          <div className="sx-field-grid">
            <label className="sx-field">
              <span className="sx-field-label">{t(($) => $.integrations.defaultIssueTypeLabel)}</span>
              <input
                id="jira-setting-issue-type"
                className="sx-input"
                value={issueType}
                onChange={(e) => setIssueType(e.target.value)}
                placeholder={t(($) => $.integrations.defaultIssueTypePlaceholder)}
              />
            </label>
            <label className="sx-field">
              <span className="sx-field-label">{t(($) => $.integrations.defaultTargetStatusLabel)}</span>
              <input
                className="sx-input"
                value={targetStatus}
                onChange={(e) => setTargetStatus(e.target.value)}
                placeholder={t(($) => $.integrations.defaultTargetStatusPlaceholder)}
              />
              <span className="sx-hint">{t(($) => $.integrations.defaultTargetStatusHint)}</span>
            </label>
            <label className="sx-field jira-settings-wide">
              <span className="sx-field-label">{t(($) => $.integrations.defaultLabelsLabel)}</span>
              <input
                className="sx-input"
                value={labels}
                onChange={(e) => setLabels(e.target.value)}
                placeholder={t(($) => $.integrations.defaultLabelsPlaceholder)}
              />
              <span className="sx-hint">{t(($) => $.integrations.defaultLabelsHint)}</span>
            </label>
          </div>
          <div className="sx-card-actions">
            {savedCreation && (
              <span className="sx-msg is-success" role="status">
                {t(($) => $.integrations.settingsSavedSuccess)}
              </span>
            )}
            <button type="submit" className="sx-btn is-primary" disabled={props.savingCreation}>
              {props.savingCreation ? t(($) => $.integrations.savingSettings) : t(($) => $.integrations.saveSettingsBtn)}
            </button>
          </div>
        </form>
      </SettingsGroup>

      <SettingsGroup
        title={t(($) => $.integrations.jiraStatusMappingTitle)}
        description={t(($) => $.integrations.jiraStatusMappingDesc)}
      >
        <div className="sx-card">
          <SettingsRow label={t(($) => $.integrations.jiraBoardLabel)} hint={t(($) => $.integrations.jiraBoardHint)}>
            <select
              id="jira-status-board"
              className="sx-input jira-settings-select"
              value={props.selectedBoardId}
              onChange={(e) => void props.onSelectBoard(e.target.value)}
              aria-label={t(($) => $.integrations.jiraBoardLabel)}
            >
              <option value="">
                {props.loadingBoards ? t(($) => $.integrations.loadingJiraBoards) : t(($) => $.integrations.selectJiraBoard)}
              </option>
              {props.boards.map((board) => (
                <option key={board.id} value={board.id}>
                  {board.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="sx-btn is-sm is-ghost"
              onClick={() => void props.onLoadBoards()}
              disabled={props.loadingBoards}
              aria-label={t(($) => $.integrations.loadJiraBoards)}
              title={t(($) => $.integrations.loadJiraBoards)}
            >
              <RefreshIcon size={13} className={props.loadingBoards ? "spin" : ""} />
            </button>
          </SettingsRow>
          {props.loadingColumns && (
            <SettingsRow label={t(($) => $.integrations.loadingJiraColumns)}>
              <RefreshIcon size={13} className="spin" />
            </SettingsRow>
          )}
          {props.mappings.map((mapping) => {
            const column = props.columnByStatusId.get(mapping.jiraStatusId);
            return (
              <SettingsRow key={mapping.jiraStatusId} label={mapping.jiraStatusName} hint={column}>
                <select
                  className="sx-input jira-settings-select"
                  value={mapping.executionStatus}
                  aria-label={`${t(($) => $.integrations.jiraStatusMappingLabel)}: ${mapping.jiraStatusName}`}
                  onChange={(e) => props.onMappingChange(mapping.jiraStatusId, e.target.value as JiraExecutionStatus)}
                >
                  <option value="pending">{t(($) => $.integrations.jiraTaskStatusPending)}</option>
                  <option value="in_progress">{t(($) => $.integrations.jiraTaskStatusInProgress)}</option>
                  <option value="ready_for_qa">{t(($) => $.badges.execution.ready_for_qa)}</option>
                  <option value="ready_for_deploy">{t(($) => $.integrations.jiraTaskStatusDeployment)}</option>
                  <option value="blocked">{t(($) => $.badges.execution.blocked)}</option>
                  <option value="completed">{t(($) => $.integrations.jiraTaskStatusCompleted)}</option>
                  <option value="cancelled">{t(($) => $.integrations.jiraTaskStatusCancelled)}</option>
                </select>
              </SettingsRow>
            );
          })}
        </div>
        <div className="sx-card-actions jira-settings-actions">
          <button
            type="button"
            className="sx-btn is-primary"
            onClick={() => void props.onSaveMappings()}
            disabled={props.savingMappings || !props.selectedBoardId}
          >
            {props.savingMappings ? t(($) => $.integrations.savingSettings) : t(($) => $.integrations.saveJiraStatusMapping)}
          </button>
        </div>
      </SettingsGroup>

      <JiraTimeRepair workspaceId={connection.workspaceId} />
    </div>
  );
}
