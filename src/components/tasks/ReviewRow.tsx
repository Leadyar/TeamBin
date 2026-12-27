import { useEffect, useMemo, useState } from "react";
import type { Person, TaskInstance, Team } from "../../lib/tauri";
import type { TaskJiraLink } from "../../lib/tauri/jira";
import { formatInWorkspaceTimezone } from "../../lib/format";
import { intlLocale, useI18n, type CalendarSystem } from "../../lib/i18n";
import { AlertIcon, CheckIcon, ClockIcon, EditIcon, JiraIcon, RotateCcwIcon, UserIcon } from "../shared/Icons";
import { PersonAvatar } from "../shared/PersonAvatar";
import { getPersonDisplayName } from "../../lib/people";

export interface ReviewRowProps {
  task: TaskInstance;
  title: string;
  assignees: Person[];
  teams?: Team[];
  label: { name: string; color: string } | null;
  jiraLinks: TaskJiraLink[];
  ageText?: string;
  ageTitle?: string;
  workspaceTimezone: string;
  busy: boolean;
  /** Why the last change of this task failed. */
  error: string | null;
  noteOpen: boolean;
  onInspect: () => void;
  onVerdict: (verdict: TaskInstance["verificationStatus"]) => void;
  onToggleNote: () => void;
  onSubmitNote: (verdict: "approved" | "rejected", note: string, score: number | null) => void;
}

/** One task in the review queue as a compact row, in the Home task-row style. */
export function ReviewRow({
  task,
  title,
  assignees,
  teams,
  label,
  jiraLinks,
  ageText,
  ageTitle,
  workspaceTimezone,
  busy,
  error,
  noteOpen,
  onInspect,
  onVerdict,
  onToggleNote,
  onSubmitNote,
}: ReviewRowProps) {
  const { t, locale, calendarSystem } = useI18n();
  const numFmt = useMemo(() => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }), [locale]);
  const [note, setNote] = useState("");
  const [score, setScore] = useState<number | null>(null);
  const noteId = `review-note-drawer-${task.id}`;

  useEffect(() => {
    if (!noteOpen) {
      setNote("");
      setScore(null);
    }
  }, [noteOpen]);
  const lead = assignees[0] ?? null;
  const when = task.dueAt ?? task.startAt;
  const nonObservable = task.outcomeVisibility === "non_observable";

  return (
    <li
      className={[
        "rv-row",
        `priority-${task.importance}`,
        `verification-${task.verificationStatus}`,
        nonObservable ? "is-non-observable" : "is-observable",
        noteOpen ? "is-noting" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <span className="rv-row-bar" aria-hidden="true" />

      <span className="rv-row-owner">
        {lead ? (
          <PersonAvatar person={lead} teams={teams} size={28} showTooltip />
        ) : (
          <span className="rv-row-owner-icon" title={t(($) => $.taskRow.unassigned)}>
            <UserIcon size={13} />
          </span>
        )}
      </span>

      <div className="rv-row-main">
        <div className="rv-row-title-line">
          <button type="button" className="rv-row-title" onClick={onInspect}>
            <bdi dir="auto">{title}</bdi>
          </button>
          {nonObservable && <span className="rv-tag">{t(($) => $.reviewsHub.nonObservableBadge)}</span>}
        </div>

        <div className="rv-row-meta">
          <span className="rv-meta-item" title={ageTitle}>
            {task.executionStatus === "ready_for_deploy"
              ? t(($) => $.reviewsHub.stageReadyForDeploy)
              : t(($) => $.reviewsHub.stageInProgress)}
            {ageText && <span className="rv-meta-age"> · {ageText}</span>}
          </span>
          {when && (
            <span className="rv-meta-item">
              <ClockIcon size={11} aria-hidden="true" />
              {formatInWorkspaceTimezone(when, workspaceTimezone, locale, calendarSystem as CalendarSystem)}
            </span>
          )}
          <span className="rv-meta-item">
            {lead ? (
              <>
                {getPersonDisplayName(lead)}
                {assignees.length > 1 && ` +${numFmt.format(assignees.length - 1)}`}
              </>
            ) : (
              t(($) => $.taskRow.unassigned)
            )}
          </span>
          {label && (
            <span className="rv-meta-item">
              <span className="rv-label-swatch" style={{ backgroundColor: label.color }} aria-hidden="true" />
              {label.name}
            </span>
          )}
          {jiraLinks.map((link) => (
            <span
              key={link.id}
              className="rv-meta-item rv-jira"
              title={link.issueStatus ? `${link.issueKey} · ${link.issueStatus}` : link.issueKey}
            >
              <JiraIcon size={11} />
              <span>{link.issueKey}</span>
              {link.issueStatus && <span className="rv-meta-age">{link.issueStatus}</span>}
            </span>
          ))}
        </div>

        {noteOpen && (
          <div
            id={noteId}
            className="rv-note"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                onToggleNote();
              }
            }}
          >
            <textarea
              className="input rv-note-input"
              rows={2}
              aria-label={t(($) => $.reviewsHub.noteInputLabel)}
              placeholder={t(($) => $.reviewsHub.noteInputPlaceholder)}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              autoFocus
            />
            <div className="rv-note-footer">
              <div className="rv-score" role="group" aria-label={t(($) => $.reviewsHub.scoreGroupLabel)}>
                <span>{t(($) => $.reviewsHub.scoreLabel)}</span>
                {[1, 2, 3, 4, 5].map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={score === s}
                    aria-label={t(($) => $.reviewsHub.scorePipAria, { score: numFmt.format(s) })}
                    className={`rv-score-pip ${score === s ? "is-active" : ""}`}
                    onClick={() => setScore((curr) => (curr === s ? null : s))}
                  >
                    {numFmt.format(s)}
                  </button>
                ))}
              </div>
              <div className="rv-note-btns">
                <button
                  type="button"
                  className="rv-btn is-reject"
                  disabled={busy || !note.trim()}
                  onClick={() => onSubmitNote("rejected", note.trim(), score)}
                >
                  <AlertIcon size={12} />
                  <span>{t(($) => $.reviewsHub.rejectWithNoteBtn)}</span>
                </button>
                <button
                  type="button"
                  className="rv-btn is-approve is-solid"
                  disabled={busy || !note.trim()}
                  onClick={() => onSubmitNote("approved", note.trim(), score)}
                >
                  <CheckIcon size={12} />
                  <span>{t(($) => $.reviewsHub.approveWithNoteBtn)}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {error && (
          <p className="rv-row-error" role="alert">
            {error}
          </p>
        )}
      </div>

      <div className="rv-row-actions" role="group" aria-label={t(($) => $.drawer.verificationStatus)}>
        <button
          type="button"
          disabled={busy}
          aria-pressed={task.verificationStatus === "approved"}
          className={`rv-btn is-approve ${task.verificationStatus === "approved" ? "is-active" : ""}`}
          aria-label={t(($) => $.badges.verification.approved)}
          title={t(($) => $.badges.verification.approved)}
          onClick={() => onVerdict("approved")}
        >
          <CheckIcon size={12} />
          <span className="rv-btn-label" aria-hidden="true">{t(($) => $.badges.verification.approved)}</span>
        </button>
        <button
          type="button"
          disabled={busy}
          aria-pressed={task.verificationStatus === "rejected"}
          className={`rv-btn is-reject ${task.verificationStatus === "rejected" ? "is-active" : ""}`}
          aria-label={t(($) => $.badges.verification.rejected)}
          title={t(($) => $.badges.verification.rejected)}
          onClick={() => onVerdict("rejected")}
        >
          <AlertIcon size={12} />
          <span className="rv-btn-label" aria-hidden="true">{t(($) => $.badges.verification.rejected)}</span>
        </button>
        {task.verificationStatus !== "unverified" ? (
          <button
            type="button"
            disabled={busy}
            className="rv-icon-btn"
            aria-label={t(($) => $.reviewsHub.resetBtnAria)}
            title={t(($) => $.reviewsHub.resetBtnAria)}
            onClick={() => onVerdict("unverified")}
          >
            <RotateCcwIcon size={13} />
          </button>
        ) : (
          <span className="rv-icon-btn is-placeholder" aria-hidden="true" />
        )}
        <button
          type="button"
          className={`rv-icon-btn ${noteOpen ? "is-active" : ""}`}
          aria-expanded={noteOpen}
          aria-controls={noteId}
          aria-label={t(($) => $.reviewsHub.noteTriggerTitle)}
          title={t(($) => $.reviewsHub.noteTriggerTitle)}
          onClick={onToggleNote}
        >
          <EditIcon size={13} />
        </button>
      </div>
    </li>
  );
}
