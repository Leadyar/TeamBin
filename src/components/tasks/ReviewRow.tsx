import { useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { openExternalUrl, type Person, type Review, type TaskInstance, type Team } from "../../lib/tauri";
import type { TaskJiraLink } from "../../lib/tauri/jira";
import { formatInWorkspaceTimezone } from "../../lib/format";
import { intlLocale, useI18n, type CalendarSystem } from "../../lib/i18n";
import { CheckIcon, ChevronDownIcon, JiraIcon, UserIcon, XIcon } from "../shared/Icons";
import { PersonAvatar } from "../shared/PersonAvatar";
import { getPersonDisplayName } from "../../lib/people";

/** A note and score that are not saved yet. The page keeps them, so a closed task loses nothing. */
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
  /** Whole days until the due date, below zero when it is late. Null without a due date. */
  daysLeft: number | null;
  startedOn: string;
  workspaceTimezone: string;
  /** For a list with several verdicts: say which one this task has. */
  showVerdict: boolean;
  busy: boolean;
  /** Why the last change of this task failed. */
  error: string | null;
  open: boolean;
  draft: ReviewDraft;
  onDraftChange: (draft: ReviewDraft) => void;
  onToggle: () => void;
  onInspect: () => void;
  onVerdict: (verdict: TaskInstance["verificationStatus"]) => void;
  onSubmitNote: (verdict: "approved" | "rejected", draft: ReviewDraft) => void;
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="rv-fact">
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/**
 * One task of the review queue. Closed, it says who, what and how much time is left. Open, it
 * has everything that is needed for a verdict, and the verdict itself.
 */
export function ReviewRow({
  task,
  title,
  assignees,
  teams,
  label,
  jiraLinks,
  lastReview,
  daysLeft,
  startedOn,
  workspaceTimezone,
  showVerdict,
  busy,
  error,
  open,
  draft,
  onDraftChange,
  onToggle,
  onInspect,
  onVerdict,
  onSubmitNote,
}: ReviewRowProps) {
  const { t, locale, calendarSystem } = useI18n();
  const numFmt = useMemo(() => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }), [locale]);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const titleId = `review-title-${task.id}`;
  const panelId = `review-panel-${task.id}`;

  // The field is as high as its text. While it is empty it has two lines, and the score
  // takes the place of the second one, so the form hardly moves.
  useLayoutEffect(() => {
    const field = noteRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
  }, [open, draft.note]);

  const hasNote = draft.note.trim() !== "";
  const lead = assignees[0] ?? null;
  const verdict = task.verificationStatus;
  const isUrgent = task.importance === "critical" || task.importance === "high";

  const timeLeft =
    daysLeft === null
      ? t(($) => $.reviewsHub.dueNone)
      : daysLeft < 0
        ? t(($) => $.reviewsHub.dueLate, { count: -daysLeft })
        : daysLeft === 0
          ? t(($) => $.reviewsHub.dueToday)
          : daysLeft === 1
            ? t(($) => $.reviewsHub.dueTomorrow)
            : t(($) => $.reviewsHub.dueLeft, { count: daysLeft });
  const timeTone = daysLeft === null || daysLeft > 1 ? "" : daysLeft < 0 ? "is-late" : "is-soon";

  /** A note is saved as a review with the verdict; without one only the verdict changes. */
  function decide(next: "approved" | "rejected") {
    if (busy) return;
    if (hasNote) onSubmitNote(next, draft);
    else onVerdict(next);
  }

  return (
    <li className={`rv-row ${open ? "is-open" : ""}`} data-id={task.id}>
      <h3 className="rv-row-head">
        <button
          ref={toggleRef}
          type="button"
          className="rv-row-toggle"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
        >
          <span className="rv-row-owner" aria-hidden="true">
            {lead ? (
              <PersonAvatar person={lead} teams={teams} size={32} showTooltip={false} />
            ) : (
              <span className="rv-row-owner-icon">
                <UserIcon size={14} />
              </span>
            )}
          </span>

          <span className="rv-row-text">
            <span className="rv-row-title">
              <bdi id={titleId} dir="auto">{title}</bdi>
            </span>
            <span className="rv-row-who">
              {lead ? assignees.map(getPersonDisplayName).join(", ") : t(($) => $.taskRow.unassigned)}
            </span>
          </span>

          <span className="rv-row-tags">
            {!open && hasNote && <span className="rv-tag">{t(($) => $.reviewsHub.unsavedNote)}</span>}
            {showVerdict && verdict !== "unverified" && (
              <span className={`rv-tag is-${verdict}`}>
                {verdict === "approved" ? t(($) => $.reviewsHub.tabApproved) : t(($) => $.reviewsHub.tabRejected)}
              </span>
            )}
            {isUrgent && (
              <span className={`rv-tag is-${task.importance}`}>{t(($) => $.badges.importance[task.importance])}</span>
            )}
          </span>

          <span className={`rv-row-time ${timeTone}`}>{timeLeft}</span>
          <ChevronDownIcon size={16} className="rv-row-chevron" aria-hidden="true" />
        </button>
      </h3>

      {error && (
        <p className="rv-row-error" role="alert">
          {error}
        </p>
      )}

      {open && (
        <div
          id={panelId}
          className="rv-panel-open"
          role="group"
          aria-labelledby={titleId}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.stopPropagation();
            toggleRef.current?.focus();
            onToggle();
          }}
        >
          <div className="rv-decide">
            {lastReview && (
              <figure className="rv-last-note">
                <figcaption>
                  {t(($) => $.reviewsHub.lastNote)}
                  {lastReview.qualityScore !== null && (
                    <span
                      className="rv-last-score"
                      role="img"
                      aria-label={t(($) => $.reviewsHub.scorePipAria, { score: numFmt.format(lastReview.qualityScore) })}
                    >
                      {numFmt.format(lastReview.qualityScore)}/{numFmt.format(5)}
                    </span>
                  )}
                </figcaption>
                <blockquote dir="auto">{lastReview.notes}</blockquote>
              </figure>
            )}

            <div className="rv-note-box">
              <textarea
                ref={noteRef}
                className="rv-note-input"
                aria-label={t(($) => $.reviewsHub.noteInputLabel)}
                rows={hasNote ? 1 : 2}
                placeholder={t(($) => $.reviewsHub.noteInputPlaceholder)}
                value={draft.note}
                readOnly={busy}
                onChange={(event) => onDraftChange({ ...draft, note: event.target.value })}
              />
              {/* A score is a part of the note, so there is nothing to score before one is written. */}
              {(hasNote || draft.score !== null) && (
                <div className="rv-score" role="group" aria-label={t(($) => $.reviewsHub.scoreGroupLabel)}>
                  <span className="rv-score-name">{t(($) => $.reviewsHub.scoreLabel)}</span>
                  <span className="rv-score-low">{t(($) => $.reviewsHub.scoreLow)}</span>
                  {[1, 2, 3, 4, 5].map((score) => (
                    <button
                      key={score}
                      type="button"
                      aria-pressed={draft.score === score}
                      aria-label={t(($) => $.reviewsHub.scorePipAria, { score: numFmt.format(score) })}
                      className={`rv-score-pip ${draft.score === score ? "is-active" : ""}`}
                      onClick={() => onDraftChange({ ...draft, score: draft.score === score ? null : score })}
                    >
                      {numFmt.format(score)}
                    </button>
                  ))}
                  <span className="rv-score-high">{t(($) => $.reviewsHub.scoreHigh)}</span>
                  {!hasNote && <span className="rv-score-hint">{t(($) => $.reviewsHub.scoreNeedsNote)}</span>}
                </div>
              )}
            </div>

            <div className="rv-actions">
              {/* With a note, the verdict that the task already has can be given again. */}
              {(verdict !== "approved" || hasNote) && (
                <button
                  type="button"
                  // Only finished work asks for a verdict; for the rest it is possible, not expected.
                  className={`rv-btn is-approve ${task.executionStatus === "ready_for_deploy" ? "is-expected" : ""}`}
                  aria-disabled={busy}
                  onClick={() => decide("approved")}
                >
                  <CheckIcon size={16} />
                  <span>{t(($) => $.reviewsHub.approveBtn)}</span>
                </button>
              )}
              {(verdict !== "rejected" || hasNote) && (
                <button type="button" className="rv-btn is-reject" aria-disabled={busy} onClick={() => decide("rejected")}>
                  <XIcon size={16} />
                  <span>{t(($) => $.reviewsHub.rejectBtn)}</span>
                </button>
              )}
              {verdict !== "unverified" && (
                <button
                  type="button"
                  className="rv-btn is-quiet"
                  aria-disabled={busy}
                  onClick={() => !busy && onVerdict("unverified")}
                >
                  {t(($) => $.reviewsHub.resetBtnAria)}
                </button>
              )}
              <button type="button" className="rv-btn is-quiet rv-open-task" onClick={onInspect}>
                {t(($) => $.reviewsHub.openTask)}
              </button>
            </div>
          </div>

          <dl className="rv-facts">
            {task.dueAt && (
              <Fact name={t(($) => $.followupsHub.dueLabel)}>
                {formatInWorkspaceTimezone(task.dueAt, workspaceTimezone, locale, calendarSystem as CalendarSystem)}
              </Fact>
            )}
            <Fact name={t(($) => $.createTaskModal.startAtCustomLabel)}>{startedOn}</Fact>
            {/* A high priority is next to the title already. */}
            {!isUrgent && (
              <Fact name={t(($) => $.common.priority)}>{t(($) => $.badges.importance[task.importance])}</Fact>
            )}
            {label && (
              <Fact name={t(($) => $.createTaskModal.labelField)}>
                <span className="rv-label-swatch" style={{ backgroundColor: label.color }} aria-hidden="true" />
                <bdi>{label.name}</bdi>
              </Fact>
            )}
            {task.outcomeVisibility === "non_observable" && (
              <Fact name={t(($) => $.createTaskModal.visibilityLabel)}>
                {t(($) => $.badges.visibility.non_observable)}
              </Fact>
            )}
            {jiraLinks.map((link) => {
              const status =
                link.issueStatus === "Deleted in Jira"
                  ? t(($) => $.notifications.deletedInJiraBadge)
                  : link.issueStatus;
              const { issueUrl } = link;
              return (
                <Fact key={link.id} name={t(($) => $.palette.scopeJira)}>
                  <JiraIcon size={12} aria-hidden="true" />
                  {issueUrl ? (
                    <button
                      type="button"
                      className="rv-jira"
                      title={t(($) => $.taskRow.jiraOpenBrowser, { key: link.issueKey })}
                      onClick={() => void openExternalUrl(issueUrl)}
                    >
                      <bdi>{link.issueKey}</bdi>
                    </button>
                  ) : (
                    <bdi>{link.issueKey}</bdi>
                  )}
                  {status && <bdi className="rv-jira-status">{status}</bdi>}
                </Fact>
              );
            })}
          </dl>
        </div>
      )}
    </li>
  );
}
