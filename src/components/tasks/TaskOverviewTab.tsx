import { useEffect, useMemo, useState } from "react";
import {
  type TaskInstance,
  type TaskTemplate,
  type TaskEvent,
  getTemplateAssigneeIds,
  updateTaskTemplate,
  openExternalUrl,
} from "../../lib/tauri";
import { taskExecutionStatusTimestamp } from "../../lib/taskTimeline";
import {
  buildInitialStageDrafts,
  computeTransitionStages,
  resolveStageTimestamps,
  type StageDraft,
} from "../../lib/taskTransition";
import type { JiraConnection, JiraIssueRecord, TaskJiraLink } from "../../lib/tauri/jira";
import {
  formatCommandError,
  toLocalDateTimeInput,
  formatInWorkspaceTimezone,
  formatDurationHuman,
} from "../../lib/format";
import { useI18n, type CalendarSystem, translateValue } from "../../lib/i18n";
import {
  DatePicker,
  RichDescriptionEditor,
  FormattedDescriptionView,
} from "../shared";
import {
  ClockIcon,
  CheckIcon,
  EditIcon,
  ExecutionStatusIcon,
  EyeIcon,
  AlertIcon,
  FileTextIcon,
  PlusIcon,
  ExternalLinkIcon,
  JiraIcon,
  LinkIcon,
  RefreshIcon,
  SparklesIcon,
  XIcon,
} from "../shared/Icons";

export type TaskExecutionStatus = TaskInstance["executionStatus"];
export type TaskVerificationStatus = TaskInstance["verificationStatus"];

export interface TaskOverviewTabProps {
  task: TaskInstance;
  template: TaskTemplate | null | undefined;
  events: TaskEvent[];
  workspaceTimezone: string;
  workspaceId: string;
  locale: string;
  calendarSystem: CalendarSystem;
  isAllDone: boolean;
  isCancelled: boolean;
  workflowIndex: number;
  workflowStages: Array<{ status: TaskExecutionStatus; label: string; tone: string }>;
  verificationOptions: Array<[TaskVerificationStatus, string, string]>;
  jiraLinks: TaskJiraLink[];
  jiraIssues: JiraIssueRecord[];
  jiraConnections: JiraConnection[];
  isSyncingLinkedJira?: boolean;
  statusPrompt: TaskVerificationStatus | "cancelled" | null;
  deploymentAt?: string | null;

  onTransitionExecution: (
    targetStatus: TaskExecutionStatus,
    stages: Array<{ status: TaskExecutionStatus; occurredAt: string }>,
    cancellationReason?: string | null,
  ) => Promise<void>;
  onVerification: (status: TaskVerificationStatus) => Promise<void>;
  onTemplateUpdated?: (template: TaskTemplate) => void;
  onOpenJira: () => void;
  onOpenCreateJira: () => void;
  onSyncLinkedJiraTasks?: (taskId: string) => Promise<void>;
  onRemoveJiraLink: (linkId: string) => Promise<void>;
  onStatusPromptDismiss: () => void;
  onStatusPromptAction: () => void;
  onError: (msg: string | null) => void;
}

export function TaskOverviewTab({
  task,
  template,
  events,
  workspaceTimezone,
  workspaceId,
  locale,
  calendarSystem,
  isAllDone,
  isCancelled,
  workflowIndex,
  workflowStages,
  verificationOptions,
  jiraLinks,
  jiraIssues,
  jiraConnections,
  isSyncingLinkedJira,
  statusPrompt,
  deploymentAt,
  onTransitionExecution,
  onVerification,
  onTemplateUpdated,
  onOpenJira,
  onOpenCreateJira,
  onSyncLinkedJiraTasks,
  onRemoveJiraLink,
  onStatusPromptDismiss,
  onStatusPromptAction,
  onError,
}: TaskOverviewTabProps) {
  const { t } = useI18n();

  const [draftTarget, setDraftTarget] = useState<TaskExecutionStatus | null>(null);
  const [stageDrafts, setStageDrafts] = useState<StageDraft[]>([]);
  const [cancellationReason, setCancellationReason] = useState("");
  const [isSavingTransition, setIsSavingTransition] = useState(false);

  const [isEditingDesc, setIsEditingDesc] = useState(false);
  const [descDraft, setDescDraft] = useState(template?.description || "");
  const [isSavingDesc, setIsSavingDesc] = useState(false);

  useEffect(() => {
    setDraftTarget(null);
    setStageDrafts([]);
    setCancellationReason("");
  }, [task.id, task.executionStatus]);

  const resolution = useMemo(() => resolveStageTimestamps(stageDrafts), [stageDrafts]);

  function selectTargetStage(target: TaskExecutionStatus) {
    if (draftTarget === target) {
      setDraftTarget(null);
      setStageDrafts([]);
      setCancellationReason("");
      return;
    }
    const stages = computeTransitionStages(task.executionStatus, target);
    const existingTimestamps: Partial<Record<TaskExecutionStatus, string | null>> = {
      pending: taskExecutionStatusTimestamp("pending", task, events),
      in_progress: taskExecutionStatusTimestamp("in_progress", task, events),
      ready_for_deploy: taskExecutionStatusTimestamp("ready_for_deploy", task, events),
      completed: taskExecutionStatusTimestamp("completed", task, events),
      cancelled: taskExecutionStatusTimestamp("cancelled", task, events),
    };
    setDraftTarget(target);
    setStageDrafts(buildInitialStageDrafts(stages, new Date(), existingTimestamps));
    if (target !== "cancelled") {
      setCancellationReason("");
    }
  }

  function updateStageTime(index: number, localDateTime: string) {
    setStageDrafts((curr) =>
      curr.map((item, idx) => (idx === index ? { ...item, localDateTime } : item)),
    );
  }

  function autoFixStageOrder() {
    setStageDrafts((curr) => {
      const next = [...curr];
      for (let i = 1; i < next.length; i++) {
        const prevMs = new Date(next[i - 1].localDateTime).getTime();
        const currMs = new Date(next[i].localDateTime).getTime();
        if (!Number.isNaN(prevMs) && (Number.isNaN(currMs) || currMs < prevMs + 5 * 60 * 1000)) {
          next[i] = {
            ...next[i],
            localDateTime: toLocalDateTimeInput(new Date(prevMs + 5 * 60 * 1000)),
          };
        }
      }
      return next;
    });
  }

  function statusLabelFor(status: TaskExecutionStatus): string {
    return translateValue(t, "badges.execution", status);
  }

  const allStageButtons: Array<{ status: TaskExecutionStatus; label: string; tone: string }> = [
    ...workflowStages,
    {
      status: "cancelled",
      label: t(($) => $.badges.execution.cancelled),
      tone: "red",
    },
  ];

  const effectiveTarget = draftTarget ?? task.executionStatus;
  const effectiveIndex = workflowStages.findIndex((s) => s.status === effectiveTarget);

  return (
    <div className="drawer-overview-stack">
      {/* Workflow Execution & Verification Section */}
      <section
        className={`drawer-card drawer-workflow-card ${
          isAllDone
            ? "is-done"
            : isCancelled || task.verificationStatus === "rejected"
              ? "is-alert"
              : task.executionStatus === "in_progress"
                ? "is-progress"
                : ""
        }`}
      >
        <div className="drawer-status-group">
          <div className="drawer-status-row">
            <div className="drawer-card-head">
              <span className="drawer-row-kicker">{t(($) => $.drawer.executionStatus)}</span>
              {task.completedAt && (task.startAt || task.createdAt) && (
                <div className="drawer-stage-time-item tone-duration">
                  <ClockIcon size={12} />
                  <span className="drawer-stage-time-label">{t(($) => $.drawer.workDuration)}:</span>
                  <span className="drawer-stage-time-val">
                    {formatDurationHuman(task.startAt || task.createdAt, task.completedAt, locale) || "< 1m"}
                  </span>
                </div>
              )}
            </div>

            <div
              className={`drawer-stage-track drawer-stage-track-5 ${effectiveTarget === "cancelled" ? "is-cancelled" : ""}`}
              role="group"
              aria-label={t(($) => $.drawer.executionStatus)}
            >
              <div
                className={`drawer-stage-fill ${
                  effectiveTarget === "cancelled"
                    ? "tone-red"
                    : effectiveTarget === "completed"
                      ? "tone-green"
                      : effectiveTarget === "in_progress"
                        ? "tone-teal"
                        : effectiveTarget === "ready_for_deploy"
                          ? "tone-amber"
                          : "tone-neutral"
                }`}
                style={{
                  width:
                    effectiveTarget === "cancelled"
                      ? "100%"
                      : effectiveIndex === 3
                        ? "80%"
                        : effectiveIndex === 2
                          ? "60%"
                          : effectiveIndex === 1
                            ? "40%"
                            : "20%",
                }}
              />
              {allStageButtons.map(({ status, label, tone }, idx) => {
                const isActive = task.executionStatus === status;
                const isDraft = draftTarget === status;
                const isPassed =
                  status !== "cancelled" &&
                  effectiveTarget !== "cancelled" &&
                  (effectiveIndex > idx || (draftTarget === null && !isCancelled && workflowIndex > idx));
                const stageTimestamp = taskExecutionStatusTimestamp(status, task, events);
                return (
                  <button
                    key={status}
                    type="button"
                    className={`drawer-stage-step tone-${tone} ${isActive ? "active" : ""} ${
                      isDraft ? "is-draft" : ""
                    } ${isPassed ? "passed" : ""}`}
                    aria-pressed={isActive || isDraft}
                    onClick={() => selectTargetStage(status)}
                  >
                    <ExecutionStatusIcon status={status} size={13} />
                    <span className="drawer-stage-step-content">
                      <span>{label}</span>
                      {stageTimestamp && (
                        <time className="drawer-stage-step-time" dateTime={stageTimestamp}>
                          {formatInWorkspaceTimezone(
                            stageTimestamp,
                            workspaceTimezone,
                            locale,
                            calendarSystem,
                          )}
                        </time>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>

            {draftTarget && resolution.stages.length > 0 && (
              <div
                className={`drawer-transition-composer ${draftTarget === "cancelled" ? "is-cancel" : ""}`}
                role="region"
                aria-label={t(($) => $.drawer.transitionComposerTitle)}
              >
                <div className="drawer-transition-head">
                  <div>
                    <div className="drawer-transition-title">
                      <ExecutionStatusIcon status={draftTarget} size={14} />
                      <span>
                        {t(($) => $.drawer.transitionComposerTitle)}: {statusLabelFor(draftTarget)}
                      </span>
                    </div>
                    <p className="drawer-transition-hint">
                      {resolution.stages.length > 1
                        ? t(($) => $.drawer.transitionMultiStageHint)
                        : t(($) => $.drawer.transitionSingleStageHint)}
                    </p>
                  </div>
                </div>

                <div className="drawer-transition-stages">
                  {resolution.stages.map((stage, idx) => {
                    const resolvedTimeLabel = stage.resolvedLocal.slice(11, 16);
                    return (
                      <div
                        key={stage.status}
                        className={`drawer-transition-stage-row ${stage.orderError ? "has-error" : ""}`}
                      >
                        <div className="drawer-transition-stage-top">
                          <span className="drawer-transition-stage-label">
                            {resolution.stages.length > 1 && (
                              <span className="drawer-transition-step-num">{idx + 1}</span>
                            )}
                            <ExecutionStatusIcon status={stage.status} size={12} />
                            <span>{statusLabelFor(stage.status)}</span>
                          </span>
                          <div className="drawer-transition-stage-controls">
                            {stage.autoAdjusted && !stage.orderError && (
                              <span className="drawer-transition-auto-badge">
                                <ClockIcon size={11} />
                                <span>{t(($) => $.drawer.transitionAutoSpacedBadge, { time: resolvedTimeLabel })}</span>
                              </span>
                            )}
                            <DatePicker
                              mode="datetime"
                              compact
                              value={stage.localDateTime}
                              onChange={(val) => updateStageTime(idx, val)}
                              ariaLabel={statusLabelFor(stage.status)}
                              workingHoursTimezone={workspaceTimezone}
                            />
                          </div>
                        </div>

                        {stage.orderError && (
                          <div className="drawer-transition-error-row">
                            <span>{t(($) => $.drawer.transitionOrderError)}</span>
                            <button
                              type="button"
                              className="btn-ghost btn-sm"
                              onClick={autoFixStageOrder}
                            >
                              {t(($) => $.drawer.transitionFixOrderBtn)}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {draftTarget === "cancelled" && (
                  <div className="drawer-transition-cancel-box">
                    <label htmlFor="task-cancel-reason-input">
                      {t(($) => $.drawer.cancellationReasonLabel)}
                    </label>
                    <textarea
                      id="task-cancel-reason-input"
                      className="input"
                      rows={2}
                      value={cancellationReason}
                      onChange={(e) => setCancellationReason(e.target.value)}
                      placeholder={t(($) => $.drawer.cancellationReasonPlaceholder)}
                    />
                  </div>
                )}

                <div className="drawer-transition-footer">
                  <button
                    type="button"
                    className="btn-sm btn-ghost"
                    disabled={isSavingTransition}
                    onClick={() => {
                      setDraftTarget(null);
                      setStageDrafts([]);
                      setCancellationReason("");
                    }}
                  >
                    {t(($) => $.common.cancel)}
                  </button>
                  <button
                    type="button"
                    className={draftTarget === "cancelled" ? "btn-sm btn-danger" : "btn-sm btn-primary"}
                    disabled={isSavingTransition || resolution.hasOrderError}
                    onClick={async () => {
                      if (!draftTarget || resolution.hasOrderError || isSavingTransition) return;
                      setIsSavingTransition(true);
                      try {
                        await onTransitionExecution(
                          draftTarget,
                          resolution.stages.map((s) => ({
                            status: s.status,
                            occurredAt: s.resolvedIso,
                          })),
                          draftTarget === "cancelled" ? cancellationReason : null,
                        );
                        setDraftTarget(null);
                        setStageDrafts([]);
                        setCancellationReason("");
                      } finally {
                        setIsSavingTransition(false);
                      }
                    }}
                  >
                    <CheckIcon size={13} />
                    <span>
                      {isSavingTransition
                        ? t(($) => $.common.submitting)
                        : t(($) => $.drawer.transitionSaveBtn)}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="drawer-status-row">
            <div className="drawer-card-head">
              <span className="drawer-row-kicker">
                <EyeIcon size={12} />
                <span>{t(($) => $.drawer.verificationStatus)}</span>
              </span>
            </div>
            <div
              className="drawer-verdict-switch"
              role="group"
              aria-label={t(($) => $.drawer.verificationStatus)}
            >
              {verificationOptions.map(([status, label, tone]) => {
                const isActive = task.verificationStatus === status;
                return (
                  <button
                    key={status}
                    type="button"
                    className={`drawer-verdict-btn tone-${tone} ${isActive ? "active" : ""}`}
                    aria-pressed={isActive}
                    onClick={() => void onVerification(status)}
                  >
                    {status === "approved" ? (
                      <CheckIcon size={13} />
                    ) : status === "rejected" ? (
                      <AlertIcon size={13} />
                    ) : (
                      <span className="verdict-dot" aria-hidden="true" />
                    )}
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Smart Status Prompt */}
      {statusPrompt && (
        <div
          className={`drawer-smart-prompt ${
            statusPrompt === "rejected"
              ? "tone-red"
              : statusPrompt === "cancelled"
                ? "tone-amber"
                : "tone-green"
          }`}
        >
          <span className="drawer-smart-prompt-text">
            <SparklesIcon size={13} />
            <span>
              {statusPrompt === "rejected"
                ? t(($) => $.drawer.promptRejected)
                : statusPrompt === "cancelled"
                  ? t(($) => $.drawer.promptCancelled)
                  : t(($) => $.drawer.promptApproved)}
            </span>
          </span>
          <div className="drawer-smart-prompt-actions">
            <button
              type="button"
              className="btn-sm btn-primary"
              onClick={onStatusPromptAction}
            >
              {statusPrompt === "rejected"
                ? t(($) => $.drawer.promptRejectedCta)
                : statusPrompt === "cancelled"
                  ? t(($) => $.drawer.promptCancelledCta)
                  : t(($) => $.drawer.promptApprovedCta)}
            </button>
            <button
              type="button"
              className="btn-ghost btn-sm"
              aria-label={t(($) => $.drawer.dismissPrompt)}
              title={t(($) => $.drawer.dismissPrompt)}
              onClick={onStatusPromptDismiss}
            >
              <XIcon size={14} />
            </button>
          </div>
        </div>
      )}

      {/* Task Description Section */}
      {template && (
        <section className={`drawer-card drawer-desc-card ${isEditingDesc ? "is-editing" : ""}`}>
          <div className="drawer-card-head">
            <span className="drawer-row-kicker">
              <FileTextIcon size={13} />
              <span>{t(($) => $.common.description)}</span>
            </span>
            {!isEditingDesc && template.description && (
              <button
                type="button"
                className="btn-sm btn-ghost drawer-desc-header-edit-btn"
                onClick={() => {
                  setDescDraft(template.description || "");
                  setIsEditingDesc(true);
                }}
                title={t(($) => $.drawer.editDescription)}
              >
                <EditIcon size={12} />
                <span>{t(($) => $.drawer.editDescription)}</span>
              </button>
            )}
          </div>

          {!isEditingDesc ? (
            template.description ? (
              <div className="drawer-desc-content">
                <FormattedDescriptionView content={template.description} />
              </div>
            ) : (
              <div className="drawer-desc-empty">
                <p className="drawer-desc-empty-hint">{t(($) => $.drawer.descriptionEmptyHint)}</p>
                <button
                  type="button"
                  className="btn-sm btn-secondary drawer-desc-add-btn"
                  onClick={() => {
                    setDescDraft("");
                    setIsEditingDesc(true);
                  }}
                >
                  <PlusIcon size={12} />
                  <span>{t(($) => $.drawer.addDescription)}</span>
                </button>
              </div>
            )
          ) : (
            <div className="drawer-desc-editor-box">
              <RichDescriptionEditor
                value={descDraft}
                onChange={setDescDraft}
                placeholder={t(($) => $.drawer.descriptionPlaceholder)}
                rows={10}
                minHeight="14rem"
                autoFocus
              />
              <div className="drawer-desc-actions">
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  disabled={isSavingDesc}
                  onClick={async () => {
                    setIsSavingDesc(true);
                    try {
                      const updated = await updateTaskTemplate(
                        workspaceId,
                        template.id,
                        template.name,
                        template.recurrenceType,
                        template.recurrenceRule,
                        {
                          description: descDraft.trim() || null,
                          checklistTemplateId: template.checklistTemplateId,
                          defaultAssigneeId: template.defaultAssigneeId,
                          defaultAssigneeIds: getTemplateAssigneeIds(template),
                          importance: template.importance,
                          outcomeVisibility: template.outcomeVisibility,
                        },
                      );
                      onTemplateUpdated?.(updated);
                      setIsEditingDesc(false);
                    } catch (err) {
                      onError(formatCommandError(err));
                    } finally {
                      setIsSavingDesc(false);
                    }
                  }}
                >
                  {isSavingDesc ? t(($) => $.drawer.savingDescription) : t(($) => $.drawer.saveDescription)}
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  disabled={isSavingDesc}
                  onClick={() => {
                    setDescDraft(template.description || "");
                    setIsEditingDesc(false);
                  }}
                >
                  {t(($) => $.common.cancel)}
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Jira Linked Issues Section */}
      {(jiraLinks.length > 0 || jiraIssues.length > 0 || jiraConnections.length > 0) && (
        <section className="drawer-card">
          <div className="drawer-card-head">
            <h3 className="drawer-card-label">
              <JiraIcon size={14} className="icon-jira" />
              <span>
                {t(($) => $.drawer.jiraHeading)}
                {jiraLinks.length > 0 ? ` (${jiraLinks.length})` : ""}
              </span>
            </h3>
            <div className="jira-section-actions">
              {onSyncLinkedJiraTasks && jiraLinks.length > 0 && (
                <button
                  type="button"
                  className="btn-ghost btn-icon btn-sm"
                  onClick={() => void onSyncLinkedJiraTasks(task.id)}
                  disabled={isSyncingLinkedJira}
                  title={t(($) => $.integrations.syncLinkedTasksTooltip)}
                  aria-label={t(($) => $.integrations.syncLinkedTasksBtn)}
                >
                  <RefreshIcon size={13} className={isSyncingLinkedJira ? "spin" : ""} />
                </button>
              )}
              {jiraIssues.length > 0 && (
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={onOpenJira}
                >
                  <LinkIcon size={12} />
                  <span>{t(($) => $.drawer.triggerLinkJira)}</span>
                </button>
              )}
              {jiraConnections.length > 0 && jiraLinks.length === 0 && (
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={onOpenCreateJira}
                >
                  <PlusIcon size={12} />
                  <span>{t(($) => $.integrations.createIssueBtn)}</span>
                </button>
              )}
            </div>
          </div>

          {jiraLinks.length > 0 && (
            <div className="jira-link-strip-list">
              {jiraLinks.map((link) => (
                <div key={link.id} className="jira-link-strip">
                  <button
                    type="button"
                    className="task-jira-chip is-clickable"
                    style={{ margin: 0, flexShrink: 0 }}
                    onClick={() => {
                      if (link.issueUrl) {
                        void openExternalUrl(link.issueUrl);
                      }
                    }}
                    title={
                      link.issueUrl ? `${link.issueKey} · ${t(($) => $.common.openInBrowser)}` : link.issueKey
                    }
                  >
                    <span className="jira-chip-key">{link.issueKey}</span>
                    {link.issueUrl && <ExternalLinkIcon size={11} />}
                  </button>
                  <bdi className="jira-link-strip-summary" dir="auto" title={link.issueSummary}>
                    {link.issueSummary}
                  </bdi>
                  {link.issueStatus && (
                    <span
                      className={`jira-issue-status-badge ${
                        link.issueStatus === "Deleted in Jira" ? "is-deleted" : ""
                      }`}
                      style={{ flexShrink: 0 }}
                    >
                      {link.issueStatus === "Deleted in Jira"
                        ? t(($) => $.notifications.deletedInJiraBadge)
                        : link.issueStatus}
                    </span>
                  )}
                  <button
                    type="button"
                    className="jira-link-strip-unlink"
                    onClick={() => void onRemoveJiraLink(link.id)}
                    title={t(($) => $.drawer.unlinkJiraBtn)}
                    aria-label={t(($) => $.drawer.unlinkJiraBtn)}
                  >
                    <XIcon size={13} />
                  </button>
                </div>
              ))}

              {jiraLinks
                .filter((link) => link.issueStatus === "Deleted in Jira")
                .map((deletedLink) => (
                  <div key={`deleted-${deletedLink.id}`} className="notif-deleted-callout">
                    <p className="notif-deleted-callout-text">
                      <AlertIcon size={14} />
                      <span>
                        <strong>{deletedLink.issueKey}:</strong>{" "}
                        {t(($) => $.notifications.deletedIssuePrompt)}
                      </span>
                    </p>
                    <div className="notif-deleted-callout-actions">
                      {task.executionStatus !== "cancelled" && (
                        <button
                          type="button"
                          className="btn-secondary btn-sm is-danger"
                          onClick={() => selectTargetStage("cancelled")}
                        >
                          <span>{t(($) => $.notifications.actions.cancelTask)}</span>
                        </button>
                      )}
                      {task.executionStatus !== "completed" && (
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={() => selectTargetStage("completed")}
                        >
                          <span>{t(($) => $.notifications.actions.completeTask)}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-ghost btn-sm"
                        onClick={() => void onRemoveJiraLink(deletedLink.id)}
                      >
                        <span>{t(($) => $.notifications.actions.unlinkJira)}</span>
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
