import { useMemo, type CSSProperties } from "react";
import {
  getJiraIssueLabels,
  type JiraConnection,
  type JiraIssueRecord,
  type JiraUser,
  type TaskJiraLink,
} from "../../lib/tauri/jira";
import {
  getTaskAssigneeIds,
  getTaskLabels,
  type Person,
  type TaskInstance,
  type TaskLabel,
  type TaskTemplate,
  type Team,
} from "../../lib/tauri";
import { formatInWorkspaceTimezone } from "../../lib/format";
import { formatList, useI18n } from "../../lib/i18n";
import { openExternalUrl } from "../../lib/tauri";
import { PersonAvatar } from "../shared/PersonAvatar";
import {
  ClockIcon,
  CornerLeftUpIcon,
  ExternalLinkIcon,
  LinkIcon,
  PlusIcon,
  RefreshIcon,
  UserIcon,
  XIcon,
} from "../shared/Icons";
import { getPersonDisplayName } from "../../lib/people";

export interface JiraIssueCardProps {
  issue: JiraIssueRecord;
  connections: JiraConnection[];
  linkedTasks: TaskJiraLink[];
  tasks: TaskInstance[];
  templateMap: Map<string, TaskTemplate>;
  workspaceTimezone: string;
  jiraUsers?: JiraUser[];
  people?: Person[];
  teams?: Team[];
  taskLabels?: TaskLabel[];
  onRemoveTaskLink: (linkId: string) => Promise<void>;
  onStartLinking: (issue: JiraIssueRecord) => void;
  onImportOrRefresh: (issueKey: string) => Promise<void>;
  onCreateTaskFromIssue?: (issue: JiraIssueRecord) => void;
}

export function JiraIssueCard({
  issue,
  connections,
  linkedTasks,
  tasks,
  templateMap,
  workspaceTimezone,
  jiraUsers = [],
  people = [],
  teams = [],
  taskLabels = [],
  onRemoveTaskLink,
  onStartLinking,
  onImportOrRefresh,
  onCreateTaskFromIssue,
}: JiraIssueCardProps) {
  const { t, locale, calendarSystem } = useI18n();

  const isLinkedToTask = linkedTasks.length > 0;
  const conn = connections.find((c) => c.id === issue.connectionId);
  const issueUrl = conn?.baseUrl
    ? `${conn.baseUrl.replace(/\/+$/, "")}/browse/${issue.issueKey}`
    : null;
  const jiraLabels = getJiraIssueLabels(issue);

  const jiraAssignee = useMemo(() => {
    if (!issue.assigneeJiraUserId || !jiraUsers.length) return null;
    return jiraUsers.find((u) => u.id === issue.assigneeJiraUserId) ?? null;
  }, [issue.assigneeJiraUserId, jiraUsers]);

  const matchedPerson = useMemo(() => {
    if (!jiraAssignee?.personId || !people.length) return null;
    return people.find((p) => p.id === jiraAssignee.personId) ?? null;
  }, [jiraAssignee?.personId, people]);

  const createdText = issue.createdAt
    ? formatInWorkspaceTimezone(issue.createdAt, workspaceTimezone, locale, calendarSystem)
    : null;
  const normalizedSummary = issue.summary.trim().toLowerCase();

  // Two lines: key, summary, status and actions; then type, parent, labels,
  // assignee and created date. Linked tasks follow as a quiet third line.
  return (
    <div className={`jira-issue-card ${isLinkedToTask ? "is-linked" : ""}`}>
      <div className="jira-issue-card-top">
        <span className="task-jira-chip">
          <span className="jira-chip-key">{issue.issueKey}</span>
        </span>
        <bdi className="jira-issue-card-summary" dir="auto">
          {issue.summary}
        </bdi>
        {issue.status && <span className="jira-issue-status-badge">{issue.status}</span>}

        <div className="jira-issue-card-actions">
          {!isLinkedToTask && onCreateTaskFromIssue && (
            <button
              type="button"
              className="calendar-btn-action btn-jira-create-task"
              onClick={() => onCreateTaskFromIssue(issue)}
              title={t(($) => $.integrations.createNewTaskFromThis)}
            >
              <PlusIcon size={13} />
              <span>{t(($) => $.today.addTaskBtn)}</span>
            </button>
          )}

          {!isLinkedToTask && tasks.length > 0 && (
            <button
              type="button"
              className="calendar-tool-btn"
              onClick={() => onStartLinking(issue)}
              title={t(($) => $.integrations.linkToTaskBtn)}
              aria-label={t(($) => $.integrations.linkToTaskBtn)}
            >
              <LinkIcon size={14} />
            </button>
          )}

          {issueUrl && (
            <button
              type="button"
              className="calendar-tool-btn"
              onClick={() => void openExternalUrl(issueUrl)}
              title={t(($) => $.integrations.viewInJira, { issueKey: issue.issueKey })}
              aria-label={t(($) => $.integrations.viewInJira, { issueKey: issue.issueKey })}
            >
              <ExternalLinkIcon size={14} />
            </button>
          )}

          <button
            type="button"
            className="calendar-tool-btn"
            onClick={() => void onImportOrRefresh(issue.issueKey)}
            title={t(($) => $.integrations.refreshIssue)}
            aria-label={t(($) => $.integrations.refreshIssue)}
          >
            <RefreshIcon size={14} />
          </button>
        </div>
      </div>

      <div className="jira-issue-card-tags">
        {issue.issueType && <span className="jira-type-tag">{issue.issueType}</span>}
        {issue.parentIssueKey && (
          <span className="jira-parent-tag">
            <CornerLeftUpIcon size={11} className="rtl-flip" />
            <span>{issue.parentIssueKey}</span>
          </span>
        )}
        {jiraLabels.map((lbl) => (
          <span key={lbl} className="jira-issue-label-badge" title={`Jira: ${lbl}`}>
            {lbl}
          </span>
        ))}

        {jiraAssignee ? (
          <span
            className="jira-issue-assignee-pill"
            title={`${t(($) => $.integrations.jiraAssigneeLabel)} ${jiraAssignee.displayName}${jiraAssignee.email ? ` (${jiraAssignee.email})` : ""}`}
          >
            {matchedPerson ? (
              <PersonAvatar person={matchedPerson} teams={teams} size={16} showTooltip={false} />
            ) : jiraAssignee.avatarUrl ? (
              <img src={jiraAssignee.avatarUrl} alt="" className="jira-user-mini-avatar" />
            ) : (
              <UserIcon size={12} className="jira-user-mini-icon" />
            )}
            <span className="jira-issue-assignee-name">{jiraAssignee.displayName}</span>
          </span>
        ) : (
          <span className="jira-issue-unassigned-pill" title={t(($) => $.integrations.jiraUnassignedLabel)}>
            <UserIcon size={12} />
            <span>{t(($) => $.integrations.taskUnassigned)}</span>
          </span>
        )}

        {createdText && (
          <span
            className="jira-issue-date-pill"
            title={`${t(($) => $.integrations.issueCreatedInJira)}${createdText}`}
          >
            <ClockIcon size={12} />
            <span>{createdText}</span>
          </span>
        )}
      </div>

      {isLinkedToTask && (
        <div
          className="jira-issue-linked-tasks"
          title={t(($) => $.integrations.linkedTasksCount, { count: linkedTasks.length })}
        >
          <span className="jira-linked-tasks-label" aria-hidden="true">
            <LinkIcon size={12} />
          </span>
          {linkedTasks.map((link) => {
            const linkedTask = tasks.find((tk) => tk.id === link.taskInstanceId);
            const taskTitle = linkedTask
              ? templateMap.get(linkedTask.templateId)?.name ?? t(($) => $.taskRow.fallbackTask)
              : link.note || link.issueSummary || t(($) => $.taskRow.fallbackTask);
            // Tasks created from the issue share its summary; don't repeat it
            const showTitle = taskTitle.trim().toLowerCase() !== normalizedSummary;
            const labels = linkedTask ? getTaskLabels(linkedTask) : [];
            const assigneeIds = linkedTask ? getTaskAssigneeIds(linkedTask) : [];
            const assignedPeople = people.filter((p) => assigneeIds.includes(p.id));
            const assigneeNames = formatList(locale, assignedPeople.map((p) => getPersonDisplayName(p)));
            return (
              <span key={link.id} className="jira-task-link-pill" title={taskTitle}>
                {labels.map((lbl) => {
                  const labelDef = taskLabels.find((l) => l.name === lbl);
                  return (
                    <span
                      key={lbl}
                      className="jira-task-link-label-badge"
                      style={{ "--label-color": labelDef?.color ?? "var(--accent)" } as CSSProperties}
                    >
                      {lbl}
                    </span>
                  );
                })}
                {(showTitle || labels.length === 0) && (
                  <bdi className="jira-task-link-title" dir="auto">{taskTitle}</bdi>
                )}

                {assignedPeople.length > 0 ? (
                  <span
                    className="jira-task-link-assignee"
                    title={`${t(($) => $.integrations.taskAssignee)} ${assigneeNames}`}
                  >
                    <span className="jira-assignee-avatar-cluster">
                      {assignedPeople.map((p) => (
                        <PersonAvatar key={p.id} person={p} teams={teams} size={16} showTooltip={false} />
                      ))}
                    </span>
                    <span className="jira-assignee-name">{assigneeNames}</span>
                  </span>
                ) : (
                  <span className="jira-task-link-unassigned" title={t(($) => $.integrations.taskUnassigned)}>
                    <UserIcon size={11} />
                    <span>{t(($) => $.integrations.taskUnassigned)}</span>
                  </span>
                )}

                <button
                  type="button"
                  className="jira-unlink-mini-btn"
                  onClick={() => void onRemoveTaskLink(link.id)}
                  title={t(($) => $.drawer.unlinkJiraBtn)}
                  aria-label={t(($) => $.drawer.unlinkJiraBtn)}
                >
                  <XIcon size={11} />
                </button>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
