import { useState, type FormEvent } from "react";
import type { JiraConnection } from "../../lib/tauri/jira";
import type { Person, TaskInstance, TaskTemplate } from "../../lib/tauri";
import { getTaskAssigneeIds } from "../../lib/tauri";
import { formatCommandError } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { JiraIcon, PlusIcon, XIcon } from "../shared/Icons";
import { RichDescriptionEditor } from "../shared/RichDescription";
import { getPersonDisplayName } from "../../lib/people";

export interface TaskCreateJiraModalProps {
  isOpen: boolean;
  task: TaskInstance;
  template: TaskTemplate | null;
  jiraConnections: JiraConnection[];
  people: Person[];
  isCreating: boolean;
  onClose: () => void;
  onSubmit: (data: {
    connectionId: string;
    summary: string;
    description: string;
    issueType: string;
    priority: string;
    labels: string[];
    targetStatus: string;
  }) => Promise<void>;
}

export function TaskCreateJiraModal({
  isOpen,
  task,
  template,
  jiraConnections,
  people,
  isCreating,
  onClose,
  onSubmit,
}: TaskCreateJiraModalProps) {
  const { t } = useI18n();

  const activeConnection =
    jiraConnections.find((c) => c.selectedProjectKey) ?? jiraConnections[0] ?? null;

  const [selectedConnId, setSelectedConnId] = useState(activeConnection?.id ?? "");
  const [summary, setSummary] = useState(template?.name ?? "");
  const [desc, setDesc] = useState(template?.description ?? "");
  const [issueType, setIssueType] = useState(activeConnection?.defaultIssueType ?? "Task");
  const [priority, setPriority] = useState("Medium");
  const [labels, setLabels] = useState<string[]>([]);
  const [labelInput, setLabelInput] = useState("");
  const [targetStatus, setTargetStatus] = useState(activeConnection?.defaultTargetStatus ?? "");
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  function handleAddLabel() {
    const trimmed = labelInput.trim();
    if (!trimmed) return;
    if (!labels.includes(trimmed)) {
      setLabels((curr) => [...curr, trimmed]);
    }
    setLabelInput("");
  }

  function handleRemoveLabel(lbl: string) {
    setLabels((curr) => curr.filter((l) => l !== lbl));
  }

  async function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    if (!summary.trim() || isCreating) return;
    setError(null);
    try {
      await onSubmit({
        connectionId: selectedConnId || (activeConnection?.id ?? ""),
        summary: summary.trim(),
        description: desc,
        issueType: issueType.trim() || "Task",
        priority,
        labels,
        targetStatus: targetStatus.trim(),
      });
      onClose();
    } catch (err: unknown) {
      setError(formatCommandError(err));
    }
  }

  const firstAssigneeId = getTaskAssigneeIds(task)[0] ?? null;
  const firstAssigneePerson = firstAssigneeId ? people.find((p) => p.id === firstAssigneeId) : null;

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!isCreating) onClose();
      }}
    >
      <div
        className="modal-card jira-collaborator-modal"
        style={{ width: "min(38rem, 95vw)" }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="jira-create-issue-title"
      >
        <div className="modal-header">
          <div className="modal-title-with-icon">
            <div className="modal-icon-badge is-jira" aria-hidden="true">
              <JiraIcon size={20} />
            </div>
            <div>
              <h3 id="jira-create-issue-title">{t(($) => $.integrations.createIssueModalTitle)}</h3>
              <p className="modal-subtitle">
                {t(($) => $.integrations.createIssueModalDesc, { title: template?.name ?? "" })}
              </p>
            </div>
          </div>

          <button
            type="button"
            className="modal-close-btn"
            onClick={() => {
              if (!isCreating) onClose();
            }}
            disabled={isCreating}
            aria-label={t(($) => $.common.close)}
          >
            <XIcon size={16} />
          </button>
        </div>

        <form onSubmit={(e) => void handleFormSubmit(e)}>
          <div className="calendar-modal-body">
            {error && (
              <div className="jira-error-banner" style={{ margin: 0 }}>
                <span>{error}</span>
              </div>
            )}

            {/* Connection Selector if multiple */}
            {jiraConnections.length > 1 && (
              <div className="form-group" style={{ display: "flex", flexDirection: "column", gap: "0.45rem", width: "100%" }}>
                <label className="form-label" style={{ display: "block", textAlign: "start" }}>
                  {t(($) => $.integrations.issueProjectLabel)}
                </label>
                <select
                  className="form-select"
                  value={selectedConnId}
                  onChange={(e) => {
                    const connId = e.target.value;
                    setSelectedConnId(connId);
                    const c = jiraConnections.find((x) => x.id === connId);
                    if (c) {
                      if (c.defaultIssueType) setIssueType(c.defaultIssueType);
                      if (c.defaultTargetStatus) setTargetStatus(c.defaultTargetStatus);
                    }
                  }}
                >
                  {jiraConnections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.selectedProjectKey ? `(${c.selectedProjectKey})` : ""}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Summary */}
            <div className="form-group" style={{ display: "flex", flexDirection: "column", gap: "0.45rem", width: "100%" }}>
              <label className="form-label" htmlFor="jira-create-summary" style={{ display: "block", textAlign: "start" }}>
                {t(($) => $.integrations.issueSummaryLabel)}
              </label>
              <input
                id="jira-create-summary"
                type="text"
                className="form-input"
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                required
                autoFocus
              />
            </div>

            {/* Description */}
            <div className="form-group" style={{ display: "flex", flexDirection: "column", gap: "0.45rem", width: "100%" }}>
              <label className="form-label" htmlFor="jira-create-desc" style={{ display: "block", textAlign: "start" }}>
                {t(($) => $.integrations.issueDescLabel)}
              </label>
              <RichDescriptionEditor
                id="jira-create-desc"
                value={desc}
                onChange={setDesc}
                rows={4}
                minHeight="5rem"
                placeholder={t(($) => $.drawer.createJiraDescriptionPlaceholder)}
              />
            </div>

            {/* Issue Type & Priority */}
            <div className="form-row-two" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.85rem", width: "100%" }}>
              <div className="form-group" style={{ display: "flex", flexDirection: "column", gap: "0.45rem", width: "100%" }}>
                <label className="form-label" htmlFor="jira-create-type" style={{ display: "block", textAlign: "start" }}>
                  {t(($) => $.integrations.issueTypeLabel)}
                </label>
                <input
                  id="jira-create-type"
                  type="text"
                  className="form-input"
                  value={issueType}
                  onChange={(e) => setIssueType(e.target.value)}
                  placeholder="Task"
                />
              </div>

              <div className="form-group" style={{ display: "flex", flexDirection: "column", gap: "0.45rem", width: "100%" }}>
                <label className="form-label" htmlFor="jira-create-priority" style={{ display: "block", textAlign: "start" }}>
                  {t(($) => $.integrations.issuePriorityLabel)}
                </label>
                <select
                  id="jira-create-priority"
                  className="form-select"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value)}
                >
                  <option value="Highest">{t(($) => $.integrations.highest)}</option>
                  <option value="High">{t(($) => $.integrations.high)}</option>
                  <option value="Medium">{t(($) => $.integrations.medium)}</option>
                  <option value="Low">{t(($) => $.integrations.low)}</option>
                  <option value="Lowest">{t(($) => $.integrations.lowest)}</option>
                </select>
              </div>
            </div>

            {/* Assignee Note */}
            <div className="jira-source-info-card" style={{ padding: "0.75rem 1rem" }}>
              <div className="jira-source-meta">
                <span style={{ fontSize: "0.82rem", fontWeight: 600 }}>
                  {firstAssigneePerson
                    ? t(($) => $.integrations.issueAssigneeMappedNote, { name: getPersonDisplayName(firstAssigneePerson), username: firstAssigneePerson.email ?? getPersonDisplayName(firstAssigneePerson) })
                    : t(($) => $.integrations.issueAssigneeNoneNote)}
                </span>
              </div>
            </div>

            {/* Labels Chips */}
            <div className="form-group" style={{ display: "flex", flexDirection: "column", gap: "0.45rem", width: "100%" }}>
              <label className="form-label" style={{ display: "block", textAlign: "start" }}>
                {t(($) => $.integrations.issueLabelsLabel)}
              </label>
              <div className="jira-tag-chips-wrap">
                {labels.map((lbl) => (
                  <span key={lbl} className="jira-tag-chip-item">
                    <span>{lbl}</span>
                    <button
                      type="button"
                      className="jira-tag-chip-delete"
                      onClick={() => handleRemoveLabel(lbl)}
                      aria-label={t(($) => $.integrations.issueLabelRemove, { label: lbl })}
                    >
                      <XIcon size={11} />
                    </button>
                  </span>
                ))}
                <input
                  type="text"
                  className="jira-tag-input-inline"
                  placeholder={t(($) => $.integrations.issueLabelsPlaceholder)}
                  value={labelInput}
                  onChange={(e) => setLabelInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === "," || e.key === " ") {
                      e.preventDefault();
                      handleAddLabel();
                    }
                  }}
                  onBlur={() => handleAddLabel()}
                />
              </div>
              <span className="jira-creation-field-hint">
                {t(($) => $.integrations.defaultLabelsHint)}
              </span>
            </div>

            {/* Target Status */}
            <div className="form-group" style={{ display: "flex", flexDirection: "column", gap: "0.45rem", width: "100%" }}>
              <label className="form-label" htmlFor="jira-create-target-status" style={{ display: "block", textAlign: "start" }}>
                {t(($) => $.integrations.issueTargetStatusLabel)}
              </label>
              <input
                id="jira-create-target-status"
                type="text"
                className="form-input"
                value={targetStatus}
                onChange={(e) => setTargetStatus(e.target.value)}
                placeholder="ready to develop"
              />
              <span className="jira-creation-field-hint">
                {t(($) => $.integrations.defaultTargetStatusHint)}
              </span>
            </div>
          </div>

          <div className="calendar-modal-footer">
            <button
              type="button"
              className="btn-modal-cancel"
              onClick={onClose}
              disabled={isCreating}
            >
              {t(($) => $.common.cancel)}
            </button>
            <button
              type="submit"
              className="btn-submit-jira-collab"
              disabled={isCreating || !summary.trim()}
            >
              <PlusIcon size={15} />
              <span>
                {isCreating
                  ? t(($) => $.integrations.creatingIssue)
                  : t(($) => $.integrations.submitCreateIssueBtn)}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
