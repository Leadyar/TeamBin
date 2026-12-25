import { useMemo, useState, type FormEvent } from "react";
import type { TaskInstance, TaskTemplate, OutcomeVisibility } from "../../lib/tauri";
import type { JiraConnection, JiraIssueRecord, TaskJiraLink } from "../../lib/tauri/jira";
import { dateKeyInTimezone, dateKeyToDueIso, toLocalDateTimeInput } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { DatePicker } from "../shared/DatePicker";
import { LinkPickerForm } from "../shared/LinkPickerForm";
import {
  ClockIcon,
  EyeIcon,
  EyeOffIcon,
  FlagIcon,
  LinkIcon,
  PlusIcon,
  SlidersIcon,
  SparklesIcon,
} from "../shared/Icons";

export type SecondaryLayer = "reschedule" | "deadline" | "jira" | "details" | "status_followup" | null;
export type StatusPromptKind = "rejected" | "cancelled" | "approved" | null;

export interface TaskLayerSheetProps {
  activeLayer: SecondaryLayer;
  statusPrompt: StatusPromptKind;
  task: TaskInstance;
  template: TaskTemplate | null;
  workspaceTimezone: string;
  jiraConnections: JiraConnection[];
  jiraIssues: JiraIssueRecord[];
  jiraLinks: TaskJiraLink[];
  onClose: () => void;
  onQuickPresetPostpone: (days: number, label: string) => Promise<void>;
  onPostpone: (dueAt: string, reason: string) => Promise<void>;
  onMetaUpdate: (partial: {
    deadlineAt?: string | null;
    outcomeVisibility?: OutcomeVisibility;
    clearDeadline?: boolean;
    clearDueAt?: boolean;
  }) => Promise<void>;
  onLinkJira: (issueId: string, note: string) => Promise<void>;
  onOpenCreateJiraModal: () => void;
  onStatusFollowup: (score: number | null, note: string) => Promise<void>;
}

export function TaskLayerSheet({
  activeLayer,
  statusPrompt,
  task,
  template,
  workspaceTimezone,
  jiraConnections,
  jiraIssues,
  jiraLinks,
  onClose,
  onQuickPresetPostpone,
  onPostpone,
  onMetaUpdate,
  onLinkJira,
  onOpenCreateJiraModal,
  onStatusFollowup,
}: TaskLayerSheetProps) {
  const { t, dir } = useI18n();

  // Reschedule state
  const [postponeAt, setPostponeAt] = useState(() =>
    toLocalDateTimeInput(new Date(task.dueAt || task.createdAt)),
  );
  const [postponeReason, setPostponeReason] = useState("");

  // Deadline state
  const [deadlineDraft, setDeadlineDraft] = useState(() =>
    task.deadlineAt ? dateKeyInTimezone(task.deadlineAt, workspaceTimezone) : ""
  );

  // Jira link state
  const [jiraStatusFilter, setJiraStatusFilter] = useState<string>("all");
  const [isLinkingJira, setIsLinkingJira] = useState(false);

  // Status followup state
  const [qualityScore, setQualityScore] = useState<number | null>(5);
  const [statusNoteDraft, setStatusNoteDraft] = useState("");

  const jiraIssueCounts = useMemo(() => {
    let open = 0;
    let inProgress = 0;
    let ready_for_deploy = 0;
    let done = 0;
    for (const iss of jiraIssues) {
      const s = (iss.status ?? "").toLowerCase();
      if (s.includes("done") || s.includes("close") || s.includes("resolved")) {
        done++;
      } else if (s.includes("deploy") || s.includes("release") || s.includes("test")) {
        ready_for_deploy++;
      } else if (s.includes("progress") || s.includes("doing") || s.includes("review")) {
        inProgress++;
      } else {
        open++;
      }
    }
    return { open, inProgress, ready_for_deploy, done };
  }, [jiraIssues]);

  if (!activeLayer) return null;

  async function handlePostponeSubmit(e: FormEvent) {
    e.preventDefault();
    await onPostpone(postponeAt, postponeReason);
    onClose();
  }

  async function handleStatusFollowupSubmit(e: FormEvent) {
    e.preventDefault();
    if (!statusNoteDraft.trim()) return;
    await onStatusFollowup(qualityScore, statusNoteDraft.trim());
    onClose();
  }

  return (
    <div className="drawer-layer-backdrop" onClick={onClose}>
      <div className="drawer-layer-sheet" onClick={(event) => event.stopPropagation()}>
        {/* RESCHEDULE LAYER */}
        {activeLayer === "reschedule" && (
          <>
            <div className="drawer-card-head">
              <h3 className="drawer-card-label">
                <ClockIcon size={14} />
                <span>{t(($) => $.drawer.postponeHeading)}</span>
              </h3>
              <button type="button" className="btn-ghost btn-sm" onClick={onClose}>
                {t(($) => $.common.close)}
              </button>
            </div>
            <div className="popover-presets">
              <button
                type="button"
                className="btn-sm"
                onClick={() => void onQuickPresetPostpone(1, t(($) => $.taskRow.tomorrow))}
              >
                {t(($) => $.taskRow.tomorrow)}
              </button>
              <button
                type="button"
                className="btn-sm"
                onClick={() => void onQuickPresetPostpone(2, t(($) => $.taskRow.plusTwoDays))}
              >
                {t(($) => $.taskRow.plusTwoDays)}
              </button>
              <button
                type="button"
                className="btn-sm"
                onClick={() => void onQuickPresetPostpone(7, t(($) => $.taskRow.plusOneWeek))}
              >
                {t(($) => $.taskRow.plusOneWeek)}
              </button>
              {task.dueAt && (
                <button
                  type="button"
                  className="chip"
                  onClick={() => {
                    void onMetaUpdate({ clearDueAt: true });
                    onClose();
                  }}
                >
                  {t(($) => $.taskDates.removeDue)}
                </button>
              )}
            </div>
            <form className="stack-form" onSubmit={(e) => void handlePostponeSubmit(e)}>
              <DatePicker
                ariaLabel={t(($) => $.common.plannedDate)}
                mode="datetime"
                compact
                value={postponeAt}
                onChange={(next) => setPostponeAt(next)}
              />
              <input
                aria-label={t(($) => $.drawer.postponeReason)}
                placeholder={t(($) => $.drawer.postponeReason)}
                value={postponeReason}
                onChange={(event) => setPostponeReason(event.target.value)}
              />
              <button type="submit" className="btn-sm btn-primary">
                {t(($) => $.drawer.postponeBtn)}
              </button>
            </form>
          </>
        )}

        {/* DEADLINE LAYER */}
        {activeLayer === "deadline" && (
          <>
            <div className="drawer-card-head">
              <h3 className="drawer-card-label">
                <FlagIcon size={14} />
                <span>{t(($) => $.common.hardDeadline)}</span>
              </h3>
              <button type="button" className="btn-ghost btn-sm" onClick={onClose}>
                {t(($) => $.common.close)}
              </button>
            </div>
            <div className="stack-form">
              <div className="chip-row">
                {task.deadlineAt && (
                  <button
                    type="button"
                    className="chip"
                    onClick={() => {
                      void onMetaUpdate({ clearDeadline: true });
                      onClose();
                    }}
                  >
                    {t(($) => $.deadline.clearDeadline)}
                  </button>
                )}
              </div>
              <div className="inline-form">
                <DatePicker
                  ariaLabel={t(($) => $.deadline.label)}
                  value={
                    deadlineDraft || dateKeyInTimezone(new Date().toISOString(), workspaceTimezone)
                  }
                  onChange={(nextKey) => setDeadlineDraft(nextKey)}
                  compact
                />
                <button
                  type="button"
                  className="btn-sm btn-primary"
                  onClick={() => {
                    if (!deadlineDraft) return;
                    void onMetaUpdate({ deadlineAt: dateKeyToDueIso(deadlineDraft) });
                    onClose();
                  }}
                >
                  {t(($) => $.drawer.saveMeta)}
                </button>
              </div>
            </div>
          </>
        )}

        {/* JIRA LINK LAYER */}
        {activeLayer === "jira" && (
          <>
            <div className="drawer-card-head">
              <h3 className="drawer-card-label">
                <LinkIcon size={14} />
                <span>{t(($) => $.drawer.triggerLinkJira)}</span>
              </h3>
              <button type="button" className="btn-ghost btn-sm" onClick={onClose}>
                {t(($) => $.common.close)}
              </button>
            </div>

            {jiraConnections.length > 0 && jiraLinks.length === 0 && (
              <div className="jira-create-issue-trigger-banner">
                <div>
                  <strong style={{ fontSize: "0.85rem", display: "block" }}>
                    {t(($) => $.integrations.notInJiraYetBanner)}
                  </strong>
                  <span style={{ fontSize: "0.76rem", color: "var(--muted)" }}>
                    {t(($) => $.integrations.createIssueModalDesc, { title: template?.name ?? "" })}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn-sm btn-primary"
                  onClick={onOpenCreateJiraModal}
                  style={{ whiteSpace: "nowrap" }}
                >
                  <PlusIcon size={14} />
                  <span>{t(($) => $.integrations.createIssueBtn)}</span>
                </button>
              </div>
            )}

            <LinkPickerForm
              items={jiraIssues}
              getKey={(issue) => issue.id}
              isAlreadyLinked={(issue) =>
                jiraLinks.some((l) => l.jiraIssueId === issue.id || l.issueKey === issue.issueKey)
              }
              matchesSearch={(issue, q) =>
                issue.issueKey.toLowerCase().includes(q) ||
                (issue.summary ?? "").toLowerCase().includes(q) ||
                (issue.status ?? "").toLowerCase().includes(q) ||
                (issue.issueType ?? "").toLowerCase().includes(q)
              }
              filters={[
                { id: "all", label: t(($) => $.common.all), count: jiraIssues.length },
                { id: "open", label: t(($) => $.drawer.filterOpen), count: jiraIssueCounts.open },
                { id: "in_progress", label: t(($) => $.drawer.filterInProgress), count: jiraIssueCounts.inProgress },
                {
                  id: "ready_for_deploy",
                  label: t(($) => $.drawer.filterDeployment),
                  count: jiraIssueCounts.ready_for_deploy,
                },
                { id: "done", label: t(($) => $.drawer.filterDone), count: jiraIssueCounts.done },
              ]}
              activeFilter={jiraStatusFilter}
              onFilterChange={setJiraStatusFilter}
              matchesFilter={(issue, filterId) => {
                const s = (issue.status ?? "").toLowerCase();
                if (filterId === "done") {
                  return s.includes("done") || s.includes("close") || s.includes("resolved");
                }
                if (filterId === "ready_for_deploy") {
                  return s.includes("deploy") || s.includes("release") || s.includes("test");
                }
                if (filterId === "in_progress") {
                  return s.includes("progress") || s.includes("doing") || s.includes("review");
                }
                if (filterId === "open") {
                  return !(
                    s.includes("done") ||
                    s.includes("close") ||
                    s.includes("resolved") ||
                    s.includes("deploy") ||
                    s.includes("release") ||
                    s.includes("test") ||
                    s.includes("progress") ||
                    s.includes("doing") ||
                    s.includes("review")
                  );
                }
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
              submitLabel={(issue) =>
                issue ? t(($) => $.drawer.linkSelectedJira, { key: issue.issueKey }) : t(($) => $.drawer.linkJiraBtn)
              }
              cancelLabel={t(($) => $.common.close)}
              isSubmitting={isLinkingJira}
              onCancel={onClose}
              onSubmit={async (issue) => {
                setIsLinkingJira(true);
                try {
                  await onLinkJira(issue.id, "");
                  onClose();
                } finally {
                  setIsLinkingJira(false);
                }
              }}
            />
          </>
        )}

        {/* DETAILS LAYER */}
        {activeLayer === "details" && (
          <>
            <div className="drawer-card-head">
              <h3 className="drawer-card-label">
                <SlidersIcon size={14} />
                <span>{t(($) => $.drawer.moreOptionsHeading)}</span>
              </h3>
              <button type="button" className="btn-ghost btn-sm" onClick={onClose}>
                {t(($) => $.common.close)}
              </button>
            </div>
            <div className="drawer-status-row">
              <span className="drawer-row-kicker">{t(($) => $.drawer.visibility)}</span>
              <div className="drawer-worktype-grid">
                <button
                  type="button"
                  className={`drawer-worktype-option ${
                    task.outcomeVisibility === "observable" ? "active" : ""
                  }`}
                  aria-pressed={task.outcomeVisibility === "observable"}
                  onClick={() => {
                    void onMetaUpdate({ outcomeVisibility: "observable" });
                    onClose();
                  }}
                >
                  <EyeIcon size={14} />
                  <span>{t(($) => $.quickCapture.observableResult)}</span>
                </button>
                <button
                  type="button"
                  className={`drawer-worktype-option ${
                    task.outcomeVisibility === "non_observable" ? "active" : ""
                  }`}
                  aria-pressed={task.outcomeVisibility === "non_observable"}
                  onClick={() => {
                    void onMetaUpdate({ outcomeVisibility: "non_observable" });
                    onClose();
                  }}
                >
                  <EyeOffIcon size={14} />
                  <span>{t(($) => $.quickCapture.nonObservableResult)}</span>
                </button>
              </div>
            </div>
          </>
        )}

        {/* STATUS FOLLOWUP LAYER */}
        {activeLayer === "status_followup" && statusPrompt && (
          <>
            <div className="drawer-card-head">
              <h3 className="drawer-card-label">
                <SparklesIcon size={14} />
                <span>
                  {statusPrompt === "rejected"
                    ? t(($) => $.drawer.promptRejectedCta)
                    : statusPrompt === "cancelled"
                      ? t(($) => $.drawer.promptCancelledCta)
                      : t(($) => $.drawer.promptApprovedCta)}
                </span>
              </h3>
              <button type="button" className="btn-ghost btn-sm" onClick={onClose}>
                {t(($) => $.common.close)}
              </button>
            </div>
            <form className="stack-form" onSubmit={(e) => void handleStatusFollowupSubmit(e)}>
              {statusPrompt === "approved" && (
                <div className="drawer-score-pips" role="group" aria-label={t(($) => $.drawer.qualityScoreLabel)}>
                  {[1, 2, 3, 4, 5].map((score) => (
                    <button
                      key={score}
                      type="button"
                      className={`drawer-score-pip ${qualityScore === score ? "active" : ""}`}
                      aria-pressed={qualityScore === score}
                      onClick={() => setQualityScore(score)}
                    >
                      {score}
                    </button>
                  ))}
                </div>
              )}
              <textarea
                aria-label={t(($) => $.drawer.reviewNotesPlaceholder)}
                rows={3}
                placeholder={t(($) => $.drawer.reviewNotesPlaceholder)}
                value={statusNoteDraft}
                onChange={(e) => setStatusNoteDraft(e.target.value)}
                required
                autoFocus
              />
              <button type="submit" className="btn-sm btn-primary">
                {statusPrompt === "cancelled" ? t(($) => $.drawer.submitObs) : t(($) => $.drawer.submitReview)}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
