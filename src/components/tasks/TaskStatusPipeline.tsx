import {
  ExecutionStatusIcon,
  ExternalLinkIcon,
  JiraIcon,
} from "../shared/Icons";
import { openExternalUrl, type TaskInstance } from "../../lib/tauri";
import type { TaskJiraLink } from "../../lib/tauri/jira";
import { classifyJiraStatus } from "../../lib/taskBoard";
import { useI18n } from "../../lib/i18n";

type TaskStatusPipelineProps = {
  task: TaskInstance;
  linkedJira?: TaskJiraLink;
  compact?: boolean;
  workspaceTimezone?: string;
  ageText?: string;
  ageTitle?: string;
};

const STATUS_CLASS_MAP: Record<TaskInstance["executionStatus"], string> = {
  pending: "step-pending",
  in_progress: "step-progress",
  ready_for_qa: "step-ready-for-qa",
  ready_for_deploy: "step-ready-for-deploy",
  blocked: "step-blocked",
  completed: "step-done",
  cancelled: "step-cancelled",
};

export function TaskStatusPipeline({
  task,
  linkedJira,
  compact = false,
  ageText,
  ageTitle,
}: TaskStatusPipelineProps) {
  const { t } = useI18n();
  const jiraStage = classifyJiraStatus(linkedJira?.issueStatus);
  const labels = {
    pending: t(($) => $.today.boardStages.open),
    in_progress: t(($) => $.today.boardStages.in_progress),
    ready_for_qa: t(($) => $.today.boardStages.ready_for_qa),
    ready_for_deploy: t(($) => $.today.boardStages.ready_for_deploy),
    blocked: t(($) => $.today.boardStages.blocked),
    completed: t(($) => $.today.boardStages.completed),
  } as const;

  const label =
    task.executionStatus === "cancelled"
      ? t(($) => $.badges.execution.cancelled)
      : labels[task.executionStatus as keyof typeof labels] || labels.pending;
  const iconClass = STATUS_CLASS_MAP[task.executionStatus] ?? "step-pending";
  const statusTooltip = ageTitle ? `${label} · ${ageTitle}` : label;

  const statusChip = (
    <div
      className="task-status-compact-chip"
      data-tooltip={statusTooltip}
      aria-label={statusTooltip}
    >
      <span className={`compact-status-icon ${iconClass}`}>
        <ExecutionStatusIcon status={task.executionStatus} size={compact ? 11 : 12} />
      </span>
      <span className="compact-status-text">
        {label}
        {ageText && <span className="compact-status-age"> ({ageText})</span>}
      </span>
    </div>
  );

  if (!linkedJira) {
    return statusChip;
  }

  return (
    <div
      className={`jira-workflow-pipeline${compact ? " is-compact" : ""}`}
      aria-label={t(($) => $.drawer.executionStatus)}
    >
      {statusChip}
      <div
        className={`jira-board-strip${compact ? " is-compact" : ""}`}
        aria-label={`Jira: ${linkedJira.issueKey}`}
      >
        <button
          type="button"
          data-no-drag="true"
          className="jira-strip-link-btn"
          onClick={async (e) => {
            e.stopPropagation();
            if (linkedJira.issueUrl) {
              await openExternalUrl(linkedJira.issueUrl);
            }
          }}
          title={t(($) => $.taskRow.jiraOpenBrowser, { key: linkedJira.issueKey })}
          data-tooltip={t(($) => $.taskRow.jiraOpenBrowser, { key: linkedJira.issueKey })}
          aria-label={t(($) => $.taskRow.jiraOpenBrowser, { key: linkedJira.issueKey })}
        >
          <JiraIcon size={12} className="task-jira-icon" />
          <span className="task-jira-key">{linkedJira.issueKey}</span>
          {linkedJira.issueUrl && (
            <ExternalLinkIcon size={10} className="task-jira-ext-icon" />
          )}
        </button>
        <span className="jira-strip-divider" aria-hidden="true" />
        <span
          className={`jira-issue-real-status status-${jiraStage}`}
          title={t(($) => $.badges.pipelineJiraStatus, { status: linkedJira.issueStatus || t(($) => $.badges.pipelineUnspecified) })}
        >
          <span className="jira-status-dot" aria-hidden="true" />
          {linkedJira.issueStatus || t(($) => $.badges.pipelineUnspecified)}
        </span>
      </div>
    </div>
  );
}
