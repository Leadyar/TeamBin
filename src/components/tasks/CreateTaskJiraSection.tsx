import { useMemo, useState } from "react";
import type { JiraIssueForTask, JiraIssueRecord } from "../../lib/tauri/jira";
import { classifyJiraStatus } from "../../lib/taskBoard";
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

  const counts = useMemo(() => {
    let open = 0;
    let inProgress = 0;
    let readyForDeploy = 0;
    let done = 0;
    for (const iss of jiraIssues) {
      const stage = classifyJiraStatus(iss.status);
      if (stage === "completed") done++;
      else if (stage === "ready_for_deploy") readyForDeploy++;
      else if (stage === "in_progress") inProgress++;
      else open++;
    }
    return { open, inProgress, readyForDeploy, done };
  }, [jiraIssues]);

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
                { id: "in_progress", label: t(($) => $.drawer.filterInProgress), count: counts.inProgress },
                {
                  id: "ready_for_deploy",
                  label: t(($) => $.drawer.filterDeployment),
                  count: counts.readyForDeploy,
                },
                { id: "done", label: t(($) => $.drawer.filterDone), count: counts.done },
              ]}
              activeFilter={statusFilter}
              onFilterChange={setStatusFilter}
              matchesFilter={(issue, filterId) => {
                const stage = classifyJiraStatus(issue.status);
                if (filterId === "done") return stage === "completed";
                if (filterId === "ready_for_deploy") return stage === "ready_for_deploy";
                if (filterId === "in_progress") return stage === "in_progress";
                if (filterId === "open") return stage === "open";
                return true;
              }}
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
