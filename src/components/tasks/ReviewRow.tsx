import { useMemo, useRef } from "react";
import { openExternalUrl, type Person, type Review, type TaskInstance, type Team } from "../../lib/tauri";
import type { TaskJiraLink } from "../../lib/tauri/jira";
import { formatInWorkspaceTimezone } from "../../lib/format";
import { intlLocale, useI18n, type CalendarSystem } from "../../lib/i18n";
import { CheckIcon, ClockIcon, EditIcon, JiraIcon, MessageSquareIcon, RotateCcwIcon, UserIcon, XIcon } from "../shared/Icons";
import { VisibilityBadge } from "../shared/Badges";
import { PersonAvatar } from "../shared/PersonAvatar";
import { getPersonDisplayName } from "../../lib/people";

/** What the lead writes in the note form of a task before a verdict is chosen. */
export interface ReviewDraft {
  note: string;
  score: number | null;
}

export const EMPTY_REVIEW_DRAFT: ReviewDraft = { note: "", score: null };

export interface ReviewRowProps {
  task: TaskInstance;
  title: string;
  assignees: Person[];
  teams?: Team[];
  label: { name: string; color: string } | null;
  jiraLinks: TaskJiraLink[];
  lastReview: Review | null;
  overdue: boolean;
  ageText?: string;
  ageTitle?: string;
  workspaceTimezone: string;
  busy: boolean;
  /** Why the last change of this task failed. */
  error: string | null;
  noteOpen: boolean;
  draft: ReviewDraft;
  onDraftChange: (draft: ReviewDraft) => void;
  onInspect: () => void;
  onVerdict: (verdict: TaskInstance["verificationStatus"]) => void;
  onToggleNote: () => void;
  onSubmitNote: (verdict: "approved" | "rejected", draft: ReviewDraft) => void;
}

/** One task in the review queue as a compact row, in the Home task-row style. */
export function ReviewRow({
  task,
  title,
  assignees,
  teams,
  label,
  jiraLinks,
  lastReview,
  overdue,
  ageText,
  ageTitle,
  workspaceTimezone,
  busy,
  error,
  noteOpen,
  draft,
  onDraftChange,
  onInspect,
  onVerdict,
  onToggleNote,
  onSubmitNote,
}: ReviewRowProps) {
  const { t, locale, calendarSystem } = useI18n();
  const numFmt = useMemo(() => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }), [locale]);
  const noteId = `review-note-drawer-${task.id}`;
  const noteToggleRef = useRef<HTMLButtonElement>(null);
  /** Set by the click that opens the note: a row that comes back must not take the focus. */
  const focusNote = useRef(false);
  const titleId = `review-title-${task.id}`;

  const hasNote = draft.note.trim() !== "";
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
      <span
        className="rv-row-bar"
        role="img"
        aria-label={`${t(($) => $.common.priority)}: ${t(($) => $.badges.importance[task.importance])}`}
        title={`${t(($) => $.common.priority)}: ${t(($) => $.badges.importance[task.importance])}`}
      />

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
            <bdi id={titleId} dir="auto">{title}</bdi>
          </button>
          {nonObservable && <VisibilityBadge visibility={task.outcomeVisibility} />}
        </div>

        <div className="rv-row-meta">
          {when && (
            <span className={`rv-meta-item ${overdue ? "is-overdue" : ""}`}>
              <ClockIcon size={12} aria-hidden="true" />
              {overdue && <span>{t(($) => $.common.overdue)} ·</span>}
              {formatInWorkspaceTimezone(when, workspaceTimezone, locale, calendarSystem as CalendarSystem)}
            </span>
          )}
          <span
            className="rv-meta-item"
            title={assignees.length > 1 ? assignees.map(getPersonDisplayName).join(", ") : undefined}
          >
            {lead ? (
              <>
                {getPersonDisplayName(lead)}
                {assignees.length > 1 && ` +${numFmt.format(assignees.length - 1)}`}
              </>
            ) : (
              t(($) => $.taskRow.unassigned)
            )}
          </span>
          {ageText && (
            <span className="rv-meta-item" title={ageTitle}>
              {ageText}
            </span>
          )}
          {label && (
            <span className="rv-meta-item">
              <span className="rv-label-swatch" style={{ backgroundColor: label.color }} aria-hidden="true" />
              {label.name}
            </span>
          )}
          {jiraLinks.map((link) => {
            const status =
              link.issueStatus === "Deleted in Jira"
                ? t(($) => $.notifications.deletedInJiraBadge)
                : link.issueStatus;
            const content = (
              <>
                <JiraIcon size={12} aria-hidden="true" />
                <bdi>{link.issueKey}</bdi>
                {status && <bdi className="rv-meta-age">{status}</bdi>}
              </>
            );
            const { issueUrl } = link;
            return issueUrl ? (
              <button
                key={link.id}
                type="button"
                className="rv-meta-item rv-jira"
                title={t(($) => $.taskRow.jiraOpenBrowser, { key: link.issueKey })}
                onClick={() => void openExternalUrl(issueUrl)}
              >
                {content}
              </button>
            ) : (
              <span key={link.id} className="rv-meta-item rv-jira">
                {content}
              </span>
            );
          })}
        </div>

        {lastReview && (
          <p className="rv-last-note" title={lastReview.notes}>
            <span className="sr-only">{t(($) => $.reviewsHub.lastNote)} </span>
            <MessageSquareIcon size={12} aria-hidden="true" />
            <bdi dir="auto">{lastReview.notes}</bdi>
            {lastReview.qualityScore !== null && (
              <span
                className="rv-last-score"
                role="img"
                aria-label={t(($) => $.reviewsHub.scorePipAria, { score: numFmt.format(lastReview.qualityScore) })}
              >
                {numFmt.format(lastReview.qualityScore)}/{numFmt.format(5)}
              </span>
            )}
          </p>
        )}

        {noteOpen && (
          <div
            id={noteId}
            className="rv-note"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                noteToggleRef.current?.focus();
                onToggleNote();
              }
            }}
          >
            <textarea
              className="input rv-note-input"
              rows={2}
              aria-label={t(($) => $.reviewsHub.noteInputLabel)}
              placeholder={t(($) => $.reviewsHub.noteInputPlaceholder)}
              value={draft.note}
              readOnly={busy}
              onChange={(e) => onDraftChange({ ...draft, note: e.target.value })}
              ref={(node) => {
                if (!node || !focusNote.current) return;
                focusNote.current = false;
                node.focus();
              }}
            />
            <div className="rv-note-footer">
              <div className="rv-score" role="group" aria-label={t(($) => $.reviewsHub.scoreGroupLabel)}>
                <span>{t(($) => $.reviewsHub.scoreLabel)}</span>
                {[1, 2, 3, 4, 5].map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={draft.score === s}
                    aria-label={t(($) => $.reviewsHub.scorePipAria, { score: numFmt.format(s) })}
                    className={`rv-score-pip ${draft.score === s ? "is-active" : ""}`}
                    onClick={() => onDraftChange({ ...draft, score: draft.score === s ? null : s })}
                  >
                    {numFmt.format(s)}
                  </button>
                ))}
              </div>
              <div className="rv-note-btns">
                <button
                  type="button"
                  className="rv-btn is-approve is-solid"
                  disabled={!hasNote}
                  aria-disabled={busy}
                  onClick={() => onSubmitNote("approved", draft)}
                >
                  <CheckIcon size={14} />
                  <span>{t(($) => $.reviewsHub.approveWithNoteBtn)}</span>
                </button>
                <button
                  type="button"
                  className="rv-btn is-reject"
                  disabled={!hasNote}
                  aria-disabled={busy}
                  onClick={() => onSubmitNote("rejected", draft)}
                >
                  <XIcon size={14} />
                  <span>{t(($) => $.reviewsHub.rejectWithNoteBtn)}</span>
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

      <div className="rv-row-actions" role="group" aria-labelledby={titleId}>
        {/* The note form has its own verdict buttons. */}
        {!noteOpen && (
          <>
            {task.verificationStatus !== "unverified" && (
              <button
                type="button"
                aria-disabled={busy}
                className="rv-icon-btn"
                aria-label={t(($) => $.reviewsHub.resetBtnAria)}
                title={t(($) => $.reviewsHub.resetBtnAria)}
                onClick={() => onVerdict("unverified")}
              >
                <RotateCcwIcon size={14} />
              </button>
            )}
            <button
              type="button"
              aria-disabled={busy}
              className={`rv-btn is-approve ${task.verificationStatus === "approved" ? "is-active" : ""}`}
              onClick={() => onVerdict("approved")}
            >
              <CheckIcon size={14} />
              <span>
                {task.verificationStatus === "approved"
                  ? t(($) => $.reviewsHub.tabApproved)
                  : t(($) => $.reviewsHub.approveBtn)}
              </span>
            </button>
            <button
              type="button"
              aria-disabled={busy}
              className={`rv-btn is-reject ${task.verificationStatus === "rejected" ? "is-active" : ""}`}
              onClick={() => onVerdict("rejected")}
            >
              <XIcon size={14} />
              <span>
                {task.verificationStatus === "rejected"
                  ? t(($) => $.reviewsHub.tabRejected)
                  : t(($) => $.reviewsHub.rejectBtn)}
              </span>
            </button>
          </>
        )}
        <button
          ref={noteToggleRef}
          type="button"
          className={`rv-icon-btn ${noteOpen || hasNote ? "is-active" : ""}`}
          aria-expanded={noteOpen}
          aria-controls={noteId}
          aria-label={t(($) => $.reviewsHub.noteTriggerTitle)}
          title={t(($) => $.reviewsHub.noteTriggerTitle)}
          onClick={() => {
            focusNote.current = !noteOpen;
            onToggleNote();
          }}
        >
          <EditIcon size={14} />
        </button>
      </div>
    </li>
  );
}
