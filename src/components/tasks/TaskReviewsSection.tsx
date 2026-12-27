import { useState, type FormEvent } from "react";
import type { Person, Review } from "../../lib/tauri";
import { formatInWorkspaceTimezone } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { AssigneePicker } from "../shared/AssigneePicker";
import { AlertIcon, EditIcon, TrashIcon, XIcon } from "../shared/Icons";
import { getPersonDisplayName } from "../../lib/people";

export type SemanticTone = "neutral" | "teal" | "purple" | "green" | "amber" | "red";

export function reviewOutcomeTone(outcome: Review["outcome"]): SemanticTone {
  if (outcome === "approved") return "green";
  if (outcome === "needs_follow_up") return "amber";
  return "red";
}

export interface TaskReviewsSectionProps {
  reviews: Review[];
  people: Person[];
  workspaceTimezone: string;
  onSaveReviewEdit: (data: {
    reviewId: string;
    outcome: Review["outcome"];
    notes: string;
    qualityScore: number | null;
    reviewerId: string;
    issueFlag: boolean;
  }) => Promise<boolean>;
  onDeleteReview: (reviewId: string) => Promise<void>;
}

export function TaskReviewsSection({
  reviews,
  people,
  workspaceTimezone,
  onSaveReviewEdit,
  onDeleteReview,
}: TaskReviewsSectionProps) {
  const { t, locale, calendarSystem } = useI18n();

  const [editingReviewId, setEditingReviewId] = useState<string | null>(null);
  const [editReviewOutcome, setEditReviewOutcome] = useState<Review["outcome"]>("approved");
  const [editReviewQualityScore, setEditReviewQualityScore] = useState<number | null>(null);
  const [editReviewNotes, setEditReviewNotes] = useState("");
  const [editReviewerId, setEditReviewerId] = useState("");
  const [editReviewIssueFlag, setEditReviewIssueFlag] = useState(false);
  const [isSavingReviewEdit, setIsSavingReviewEdit] = useState(false);
  const [deleteReviewConfirmId, setDeleteReviewConfirmId] = useState<string | null>(null);

  function startEditReview(rev: Review) {
    setEditingReviewId(rev.id);
    setEditReviewOutcome(rev.outcome);
    setEditReviewQualityScore(rev.qualityScore);
    setEditReviewNotes(rev.notes);
    setEditReviewerId(rev.reviewerPersonId ?? "");
    setEditReviewIssueFlag(rev.issueFlag === 1);
  }

  function cancelEditReview() {
    setEditingReviewId(null);
    setDeleteReviewConfirmId(null);
  }

  async function handleSaveReviewEditSubmit(e: FormEvent) {
    e.preventDefault();
    if (!editingReviewId || !editReviewNotes.trim()) return;
    setIsSavingReviewEdit(true);
    try {
      const saved = await onSaveReviewEdit({
        reviewId: editingReviewId,
        outcome: editReviewOutcome,
        notes: editReviewNotes.trim(),
        qualityScore: editReviewQualityScore,
        reviewerId: editReviewerId,
        issueFlag: editReviewIssueFlag,
      });
      if (!saved) return;
      setEditingReviewId(null);
    } finally {
      setIsSavingReviewEdit(false);
    }
  }

  if (reviews.length === 0) {
    return null;
  }

  return (
    <div className="drawer-card">
      <h4 className="drawer-card-label">{t(($) => $.drawer.reviewsListHeading, { n: reviews.length })}</h4>
      <ul className="drawer-feed-list">
        {reviews.map((rev) => {
          if (editingReviewId === rev.id) {
            return (
              <li key={rev.id} className="drawer-feed-item drawer-review-edit-item">
                <form className="stack-form drawer-review-edit-form" onSubmit={(e) => void handleSaveReviewEditSubmit(e)}>
                  <div className="drawer-pills-wrap" role="group" aria-label={t(($) => $.drawer.outcomeLabel)}>
                    {(
                      [
                        ["approved", t(($) => $.drawer.outcomeApproved), "green"],
                        ["needs_follow_up", t(($) => $.drawer.outcomeFollowUp), "amber"],
                        ["rejected", t(($) => $.drawer.outcomeRejected), "red"],
                      ] as Array<[Review["outcome"], string, SemanticTone]>
                    ).map(([outcome, label, tone]) => (
                      <button
                        key={outcome}
                        type="button"
                        className={`drawer-pill-btn tone-${tone} ${editReviewOutcome === outcome ? "active" : ""}`}
                        aria-pressed={editReviewOutcome === outcome}
                        onClick={() => setEditReviewOutcome(outcome)}
                      >
                        <span className="pill-state-dot" />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>

                  <textarea
                    aria-label={t(($) => $.drawer.reviewNotesPlaceholder)}
                    rows={2}
                    value={editReviewNotes}
                    onChange={(e) => setEditReviewNotes(e.target.value)}
                    required
                    autoFocus
                  />

                  <div className="drawer-extras-panel" style={{ marginTop: ".35rem" }}>
                    <div className="drawer-card-head" style={{ gap: ".5rem", flexWrap: "wrap" }}>
                      <div className="drawer-score-pips" role="group" aria-label={t(($) => $.drawer.qualityScoreLabel)}>
                        {[1, 2, 3, 4, 5].map((score) => (
                          <button
                            key={score}
                            type="button"
                            className={`drawer-score-pip ${editReviewQualityScore === score ? "active" : ""}`}
                            aria-pressed={editReviewQualityScore === score}
                            onClick={() =>
                              setEditReviewQualityScore((prev) => (prev === score ? null : score))
                            }
                          >
                            {score}
                          </button>
                        ))}
                      </div>

                      <AssigneePicker
                        people={people}
                        value={editReviewerId ? [editReviewerId] : []}
                        onChange={(ids) => setEditReviewerId(ids[0] ?? "")}
                        label={t(($) => $.drawer.unassigned)}
                        compact
                        multiple={false}
                        className="drawer-reviewer-picker"
                      />
                    </div>

                    <button
                      type="button"
                      className={`drawer-pill-btn tone-red ${editReviewIssueFlag ? "active" : ""}`}
                      aria-pressed={editReviewIssueFlag}
                      onClick={() => setEditReviewIssueFlag((curr) => !curr)}
                    >
                      <AlertIcon size={12} />
                      <span>{t(($) => $.drawer.issueFlagLabel)}</span>
                    </button>
                  </div>

                  <div className="drawer-review-edit-actions">
                    <button
                      type="submit"
                      className="btn-primary btn-sm"
                      disabled={isSavingReviewEdit || !editReviewNotes.trim()}
                    >
                      {isSavingReviewEdit ? "..." : t(($) => $.drawer.saveReviewEdit)}
                    </button>
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      disabled={isSavingReviewEdit}
                      onClick={cancelEditReview}
                    >
                      {t(($) => $.common.cancel)}
                    </button>
                  </div>
                </form>
              </li>
            );
          }

          return (
            <li key={rev.id} className={`drawer-feed-item tone-${reviewOutcomeTone(rev.outcome)}`}>
              <div className="drawer-feed-main">
                <div className="row-title-line" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: ".4rem", flexWrap: "wrap" }}>
                    <strong>
                      {rev.outcome === "approved"
                        ? t(($) => $.drawer.outcomeApproved)
                        : rev.outcome === "needs_follow_up"
                          ? t(($) => $.drawer.outcomeFollowUp)
                          : t(($) => $.drawer.outcomeRejected)}
                    </strong>
                    {rev.qualityScore !== null && (
                      <span className="pill pill-info">{rev.qualityScore}/5</span>
                    )}
                    {rev.issueFlag === 1 && (
                      <span className="pill badge-critical">{t(($) => $.badges.entryKind.problem)}</span>
                    )}
                    {rev.reviewerPersonId && (() => {
                      const person = people.find((p) => p.id === rev.reviewerPersonId);
                      return person ? (
                        <span className="pill pill-neutral" style={{ fontSize: ".72rem" }}>
                          {getPersonDisplayName(person)}
                        </span>
                      ) : null;
                    })()}
                  </div>

                  <div className="drawer-feed-actions">
                    <button
                      type="button"
                      className="btn-ghost btn-icon btn-sm"
                      onClick={() => startEditReview(rev)}
                      title={t(($) => $.drawer.editReview)}
                      aria-label={t(($) => $.drawer.editReview)}
                    >
                      <EditIcon size={13} />
                    </button>
                    {deleteReviewConfirmId === rev.id ? (
                      <div className="drawer-item-confirm-delete" style={{ display: "inline-flex", alignItems: "center", gap: ".25rem" }}>
                        <button
                          type="button"
                          className="btn-danger btn-sm"
                          style={{ padding: ".15rem .45rem", fontSize: ".75rem" }}
                          onClick={() => void onDeleteReview(rev.id)}
                        >
                          {t(($) => $.drawer.deleteReview)}
                        </button>
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          style={{ padding: ".15rem .35rem", fontSize: ".75rem" }}
                          onClick={() => setDeleteReviewConfirmId(null)}
                        >
                          <XIcon size={12} />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="btn-ghost btn-icon btn-sm item-danger"
                        onClick={() => setDeleteReviewConfirmId(rev.id)}
                        title={t(($) => $.drawer.deleteReview)}
                        aria-label={t(($) => $.drawer.deleteReview)}
                      >
                        <TrashIcon size={13} />
                      </button>
                    )}
                  </div>
                </div>
                <small className="muted" style={{ fontSize: ".78rem" }}>
                  {rev.notes}
                </small>
              </div>
              <small className="drawer-feed-time">
                {formatInWorkspaceTimezone(rev.createdAt, workspaceTimezone, locale, calendarSystem)}
              </small>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
