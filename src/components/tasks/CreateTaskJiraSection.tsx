import { useMemo, useState } from "react";
import type { JiraIssueForTask, JiraIssueRecord } from "../../lib/tauri/jira";
import { classifyJiraStatus, countJiraBoardStages } from "../../lib/taskBoard";
import { useI18n } from "../../lib/i18n";
import { LinkPickerForm } from "../shared/LinkPickerForm";
import { CheckIcon, JiraIcon, XIcon } from "../shared/Icons";

export interface CreateTaskJiraSectionProps {
  isOpen: boolean;
  loadedJiraIssue: JiraIssueForTask | null;
  jiraIssues: JiraIssueRecord[];
  isLoadingIssues?: boolean;
  isFetchingJira: boolean;
  jiraFetchError: string | null;
  onOpenSection: () => void;
  onCloseSection: () => void;
  onSelectIssue: (issue: JiraIssueRecord) => Promise<void>;
  onUnlinkIssue: () => void;
}

export function CreateTaskJiraSection({
  isOpen,
  loadedJiraIssue,
  jiraIssues,
  isLoadingIssues = false,
  isFetchingJira,
  jiraFetchError,
  onCloseSection,
  onSelectIssue,
  onUnlinkIssue,
}: CreateTaskJiraSectionProps) {
  const { t } = useI18n();
  const [statusFilter, setStatusFilter] = useState("all");

  const counts = useMemo(() => countJiraBoardStages(jiraIssues), [jiraIssues]);

  if (!isOpen && !loadedJiraIssue) {
    return null;
  }

  return (
    <div className="create-task-jira-section">
      {loadedJiraIssue ? (
        <div className="jira-link-strip-list">
          <div className="jira-link-strip create-task-jira-strip">
            <span className="task-jira-chip" style={{ margin: 0, flexShrink: 0 }}>
              <JiraIcon size={12} />
              <span className="jira-chip-key">{loadedJiraIssue.issueKey}</span>
            </span>
            <bdi
              className="jira-link-strip-summary"
              dir="auto"
              title={loadedJiraIssue.summary}
            >
              {loadedJiraIssue.summary}
            </bdi>
            {loadedJiraIssue.status && (
              <span className="jira-issue-status-badge" style={{ flexShrink: 0 }}>
                {loadedJiraIssue.status}
              </span>
            )}
            <button
              type="button"
              className="jira-link-strip-unlink"
              onClick={onUnlinkIssue}
              title={t(($) => $.createTaskModal.unlinkJiraBtn)}
              aria-label={t(($) => $.createTaskModal.unlinkJiraBtn)}
            >
              <XIcon size={13} />
            </button>
          </div>

          {(loadedJiraIssue.matchedPersonId || loadedJiraIssue.assigneeName) && (
            <div className="create-task-jira-matched-meta">
              {loadedJiraIssue.matchedPersonId ? (
                <span className="jira-matched-person-badge success">
                  <CheckIcon size={12} />
                  <span>
                    {t(($) => $.createTaskModal.jiraMatchedCollaborator, { name: loadedJiraIssue.matchedPersonName || "" })}
                  </span>
                </span>
              ) : (
                <span className="jira-matched-person-badge warning">
                  <span>
                    {t(($) => $.createTaskModal.jiraUnmatchedCollaborator, { name: loadedJiraIssue.assigneeName || "" })}
                  </span>
                </span>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="create-task-jira-picker-card">
          <div className="create-task-jira-picker-head">
            <span className="create-task-jira-picker-title">
              <JiraIcon size={14} className="icon-jira" />
              <span>{t(($) => $.drawer.triggerLinkJira)}</span>
            </span>
            <button
              type="button"
              className="create-task-jira-picker-close"
              disabled={isFetchingJira}
              onClick={onCloseSection}
              aria-label={t(($) => $.common.close)}
              title={t(($) => $.common.close)}
            >
              <XIcon size={14} />
            </button>
          </div>

          {jiraFetchError && (
            <p className="create-task-jira-error" role="alert">
              {jiraFetchError}
            </p>
          )}

          {isLoadingIssues ? (
            <p className="create-task-jira-loading">{t(($) => $.createTaskModal.loadingJiraIssues)}</p>
          ) : (
            <LinkPickerForm
              asForm={false}
              autoSubmitOnSelect
              pageSize={5}
              items={jiraIssues}
              getKey={(issue) => issue.id}
              isAlreadyLinked={() => false}
              matchesSearch={(issue, q) =>
                issue.issueKey.toLowerCase().includes(q) ||
                (issue.summary ?? "").toLowerCase().includes(q) ||
                (issue.status ?? "").toLowerCase().includes(q) ||
                (issue.issueType ?? "").toLowerCase().includes(q)
              }
              filters={[
                { id: "all", label: t(($) => $.common.all), count: jiraIssues.length },
                { id: "open", label: t(($) => $.drawer.filterOpen), count: counts.open },
                { id: "in_progress", label: t(($) => $.drawer.filterInProgress), count: counts.in_progress },
                { id: "ready_for_qa", label: t(($) => $.badges.execution.ready_for_qa), count: counts.ready_for_qa },
                { id: "ready_for_deploy", label: t(($) => $.drawer.filterDeployment), count: counts.ready_for_deploy },
                { id: "blocked", label: t(($) => $.badges.execution.blocked), count: counts.blocked },
                { id: "completed", label: t(($) => $.drawer.filterDone), count: counts.completed },
              ]}
              activeFilter={statusFilter}
              onFilterChange={setStatusFilter}
              matchesFilter={(issue, filterId) => filterId === "all" || classifyJiraStatus(issue.status) === filterId}
              renderItem={(issue) => (
                <>
                  <div className="link-picker-row-head">
                    <span className="task-jira-chip" style={{ margin: 0 }}>
                      <span className="jira-chip-key">{issue.issueKey}</span>
                    </span>
                    {issue.status && (
                      <span className="jira-issue-status-badge">{issue.status}</span>
                    )}
                    {issue.issueType && (
                      <span className="jira-type-tag">{issue.issueType}</span>
                    )}
                  </div>
                  <bdi className="link-picker-row-summary" dir="auto">
                    {issue.summary}
                  </bdi>
                </>
              )}
              searchPlaceholder={t(($) => $.drawer.searchJiraPlaceholder)}
              emptyMessage={t(($) => $.drawer.noJiraIssuesAvailable)}
              noResultsMessage={t(($) => $.drawer.noIssuesMatchSearch)}
              alreadyLinkedLabel={t(($) => $.drawer.alreadyLinked)}
              selectionHint={t(($) => $.createTaskModal.jiraPickerHint)}
              submitLabel={(issue) =>
                isFetchingJira
                  ? "..."
                  : issue
                    ? t(($) => $.drawer.linkSelectedJira, { key: issue.issueKey })
                    : t(($) => $.drawer.linkJiraBtn)
              }
              isSubmitting={isFetchingJira}
              onSubmit={onSelectIssue}
            />
          )}
        </div>
      )}
    </div>
  );
}
