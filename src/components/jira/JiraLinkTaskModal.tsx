import { useMemo } from "react";
import { getTaskLabels, type TaskInstance, type TaskLabel, type TaskTemplate } from "../../lib/tauri";
import type { JiraIssueRecord, TaskJiraLink } from "../../lib/tauri/jira";
import { formatInWorkspaceTimezone } from "../../lib/format";
import { useI18n, type CalendarSystem } from "../../lib/i18n";
import { LinkPickerForm } from "../shared/LinkPickerForm";
import { JiraIcon, LinkIcon, PlusIcon, XIcon } from "../shared/Icons";

export interface JiraLinkTaskModalProps {
  linkingIssue: JiraIssueRecord | null;
  tasks: TaskInstance[];
  templates: TaskTemplate[];
  taskJiraLinks: TaskJiraLink[];
  isLinkingTask: boolean;
  workspaceTimezone: string;
  locale: string;
  calendarSystem: CalendarSystem;
  taskLabels?: TaskLabel[];
  onClose: () => void;
  onLink: (taskId: string, note: string) => Promise<void>;
  onCreateTaskFromIssue?: (issue: JiraIssueRecord) => void;
}

export function JiraLinkTaskModal({
  linkingIssue,
  tasks,
  templates,
  taskJiraLinks,
  isLinkingTask,
  workspaceTimezone,
  locale,
  calendarSystem,
  taskLabels = [],
  onClose,
  onLink,
  onCreateTaskFromIssue,
}: JiraLinkTaskModalProps) {
  const { t } = useI18n();

  const templateMap = useMemo(() => {
    const map = new Map<string, TaskTemplate>();
    for (const tpl of templates) {
      map.set(tpl.id, tpl);
    }
    return map;
  }, [templates]);

  if (!linkingIssue) return null;

  return (
    <div
      className="modal-backdrop calendar-modal-backdrop"
      onClick={() => {
        if (!isLinkingTask) onClose();
      }}
    >
      <div
        className="modal-card jira-link-task-modal"
        style={{ maxWidth: "600px", width: "min(600px, 94vw)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="modal-title-with-icon">
            <div className="modal-icon-badge" aria-hidden="true">
              <LinkIcon size={18} />
            </div>
            <div>
              <h3>{t(($) => $.integrations.selectTaskToLinkTitle)}</h3>
              <p className="modal-subtitle">{t(($) => $.integrations.linkTaskSubtitle)}</p>
            </div>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            disabled={isLinkingTask}
            title={t(($) => $.common.close)}
            aria-label={t(($) => $.common.close)}
          >
            <XIcon size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: "0.75rem", padding: "1rem 1.2rem" }}>
          <div className="jira-link-strip">
            <span className="task-jira-chip" style={{ margin: 0, flexShrink: 0 }}>
              <JiraIcon size={12} />
              <span className="jira-chip-key">{linkingIssue.issueKey}</span>
            </span>
            <bdi className="jira-link-strip-summary" dir="auto" title={linkingIssue.summary}>
              {linkingIssue.summary}
            </bdi>
            {linkingIssue.status && (
              <span className="jira-issue-status-badge" style={{ flexShrink: 0 }}>
                {linkingIssue.status}
              </span>
            )}
          </div>

          <LinkPickerForm
            items={tasks}
            getKey={(tk) => tk.id}
            isAlreadyLinked={(tk) =>
              taskJiraLinks.some(
                (l) =>
                  l.taskInstanceId === tk.id &&
                  (l.jiraIssueId === linkingIssue.id ||
                    l.jiraIssueId === linkingIssue.jiraIssueId ||
                    (Boolean(l.issueKey) &&
                      Boolean(linkingIssue.issueKey) &&
                      l.issueKey.toUpperCase() === linkingIssue.issueKey.toUpperCase())),
              )
            }
            matchesSearch={(tk, q) =>
              (templateMap.get(tk.templateId)?.name ?? "").toLowerCase().includes(q)
            }
            renderItem={(tk) => {
              const title = templateMap.get(tk.templateId)?.name ?? t(($) => $.common.untitledTask);
              return (
                <>
                  <div className="link-picker-row-head">
                    <strong className="jira-task-picker-title">{title}</strong>
                    {getTaskLabels(tk).map((lbl) => {
                      const def = taskLabels.find((l) => l.name === lbl);
                      return (
                        <span
                          key={lbl}
                          className="jira-task-link-label-badge"
                          style={{ backgroundColor: def?.color ?? "var(--accent, #2563eb)" }}
                        >
                          {lbl}
                        </span>
                      );
                    })}
                  </div>
                  <div className="jira-task-picker-meta">
                    <span className={`jira-task-status-pill status-${tk.executionStatus}`}>
                      {t(($) => $.badges.execution[tk.executionStatus])}
                    </span>
                    <small className="muted">
                      {formatInWorkspaceTimezone(
                        tk.dueAt,
                        workspaceTimezone,
                        locale,
                        calendarSystem,
                      )}
                    </small>
                  </div>
                </>
              );
            }}
            searchPlaceholder={t(($) => $.integrations.searchTasksPlaceholder)}
            emptyMessage={t(($) => $.integrations.noTasksMatchSearch)}
            noResultsMessage={t(($) => $.integrations.noTasksMatchSearch)}
            alreadyLinkedLabel={t(($) => $.integrations.taskAlreadyLinked)}
            submitLabel={() => (isLinkingTask ? "..." : t(($) => $.drawer.linkJiraBtn))}
            cancelLabel={t(($) => $.common.cancel)}
            isSubmitting={isLinkingTask}
            onCancel={onClose}
            secondaryAction={
              onCreateTaskFromIssue ? (
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => {
                    onClose();
                    onCreateTaskFromIssue(linkingIssue);
                  }}
                >
                  <PlusIcon size={13} />
                  <span>{t(($) => $.integrations.createNewTask)}</span>
                </button>
              ) : undefined
            }
            onSubmit={async (tk) => {
              await onLink(tk.id, "");
            }}
          />
        </div>
      </div>
    </div>
  );
}
