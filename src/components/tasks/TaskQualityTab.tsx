import { useState, type FormEvent } from "react";
import type {
  FollowUpAction,
  ImportanceLevel,
  Observation,
  ObservationEntryKind,
  Person,
  Review,
} from "../../lib/tauri";
import { useI18n } from "../../lib/i18n";
import { AssigneePicker } from "../shared/AssigneePicker";
import { AlertIcon, SlidersIcon } from "../shared/Icons";
import { PrioritySelect } from "../shared/PrioritySelect";
import { TaskFollowUpsSection } from "./TaskFollowUpsSection";
import { TaskReviewsSection, type SemanticTone } from "./TaskReviewsSection";
import { TaskObservationsSection } from "./TaskObservationsSection";

export { reviewOutcomeTone, type SemanticTone } from "./TaskReviewsSection";

export interface TaskQualityTabProps {
  workspaceTimezone: string;
  people: Person[];
  reviews: Review[];
  taskObservations: Observation[];
  followUpActions: FollowUpAction[];
  /** The saves resolve to whether they worked; a form keeps its text if not. */
  onAddReview: (data: {
    outcome: Review["outcome"];
    notes: string;
    qualityScore: number | null;
    reviewerId: string;
    issueFlag: boolean;
  }) => Promise<boolean>;
  onAddObservation: (data: {
    kind: ObservationEntryKind;
    importance: ImportanceLevel;
    title: string;
    detail: string;
  }) => Promise<boolean>;
  onSaveReviewEdit: (data: {
    reviewId: string;
    outcome: Review["outcome"];
    notes: string;
    qualityScore: number | null;
    reviewerId: string;
    issueFlag: boolean;
  }) => Promise<boolean>;
  onDeleteReview: (reviewId: string) => Promise<void>;
  onCreateFollowUp: (data: {
    title: string;
    description: string;
    ownerType: FollowUpAction["ownerType"];
    assigneePersonId: string | null;
    dueAt: string;
  }) => Promise<boolean>;
  onFollowUpStatus: (action: FollowUpAction, nextStatus: FollowUpAction["status"]) => Promise<void>;
}

export function TaskQualityTab({
  workspaceTimezone,
  people,
  reviews,
  taskObservations,
  followUpActions,
  onAddReview,
  onAddObservation,
  onSaveReviewEdit,
  onDeleteReview,
  onCreateFollowUp,
  onFollowUpStatus,
}: TaskQualityTabProps) {
  const { t } = useI18n();

  const [qualityMode, setQualityMode] = useState<"review" | "note">("review");
  const [reviewOutcome, setReviewOutcome] = useState<Review["outcome"]>("approved");
  const [qualityScore, setQualityScore] = useState<number | null>(5);
  const [reviewNotes, setReviewNotes] = useState("");
  const [reviewerId, setReviewerId] = useState("");
  const [issueFlag, setIssueFlag] = useState(false);
  const [showReviewExtras, setShowReviewExtras] = useState(false);

  // Observation form
  const [obsKind, setObsKind] = useState<ObservationEntryKind>("problem");
  const [obsImportance, setObsImportance] = useState<ImportanceLevel>("medium");
  const [obsTitle, setObsTitle] = useState("");
  const [obsDetail, setObsDetail] = useState("");
  const [showObsExtras, setShowObsExtras] = useState(false);

  async function handleAddReviewSubmit(e: FormEvent) {
    e.preventDefault();
    if (!reviewNotes.trim()) return;
    const saved = await onAddReview({
      outcome: reviewOutcome,
      notes: reviewNotes.trim(),
      qualityScore,
      reviewerId,
      issueFlag,
    });
    if (!saved) return;
    setReviewNotes("");
    setShowReviewExtras(false);
  }

  async function handleAddObservationSubmit(e: FormEvent) {
    e.preventDefault();
    if (!obsTitle.trim() || !obsDetail.trim()) return;
    const saved = await onAddObservation({
      kind: obsKind,
      importance: obsImportance,
      title: obsTitle.trim(),
      detail: obsDetail.trim(),
    });
    if (!saved) return;
    setObsTitle("");
    setObsDetail("");
    setShowObsExtras(false);
  }

  return (
    <>
      <div className="drawer-card">
        <div className="segmented-control" role="tablist" style={{ width: "100%" }}>
          <button
            type="button"
            role="tab"
            aria-selected={qualityMode === "review"}
            className={qualityMode === "review" ? "active" : ""}
            style={{ flex: 1 }}
            onClick={() => setQualityMode("review")}
          >
            {t(($) => $.drawer.reviewHeading)}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={qualityMode === "note"}
            className={qualityMode === "note" ? "active" : ""}
            style={{ flex: 1 }}
            onClick={() => setQualityMode("note")}
          >
            {t(($) => $.drawer.obsHeading)}
          </button>
        </div>

        {qualityMode === "review" ? (
          <form className="stack-form" onSubmit={(e) => void handleAddReviewSubmit(e)}>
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
                  className={`drawer-pill-btn tone-${tone} ${reviewOutcome === outcome ? "active" : ""}`}
                  aria-pressed={reviewOutcome === outcome}
                  onClick={() => setReviewOutcome(outcome)}
                >
                  <span className="pill-state-dot" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            <textarea
              aria-label={t(($) => $.drawer.reviewNotesPlaceholder)}
              rows={2}
              placeholder={t(($) => $.drawer.reviewNotesPlaceholder)}
              value={reviewNotes}
              onChange={(e) => setReviewNotes(e.target.value)}
              required
            />

            <button
              type="button"
              className="drawer-extras-toggle"
              aria-expanded={showReviewExtras}
              onClick={() => setShowReviewExtras((curr) => !curr)}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: ".35rem" }}>
                <SlidersIcon size={12} />
                <span>{t(($) => $.drawer.reviewExtrasToggle)}</span>
              </span>
              <span>{showReviewExtras ? "−" : "+"}</span>
            </button>

            {showReviewExtras && (
              <div className="drawer-extras-panel">
                <div className="drawer-card-head">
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

                  <AssigneePicker
                    people={people}
                    value={reviewerId ? [reviewerId] : []}
                    onChange={(ids) => setReviewerId(ids[0] ?? "")}
                    label={t(($) => $.drawer.unassigned)}
                    compact
                    multiple={false}
                    className="drawer-reviewer-picker"
                  />
                </div>

                <button
                  type="button"
                  className={`drawer-pill-btn tone-red ${issueFlag ? "active" : ""}`}
                  aria-pressed={issueFlag}
                  onClick={() => setIssueFlag((curr) => !curr)}
                >
                  <AlertIcon size={12} />
                  <span>{t(($) => $.drawer.issueFlagLabel)}</span>
                </button>
              </div>
            )}

            <button type="submit" className="btn-primary btn-sm">
              {t(($) => $.drawer.submitReview)}
            </button>
          </form>
        ) : (
          <form className="stack-form" onSubmit={(e) => void handleAddObservationSubmit(e)}>
            <div className="drawer-card-head">
              <div className="drawer-pills-wrap" role="group" aria-label={t(($) => $.quickCapture.modeIssue)}>
                {(
                  [
                    ["problem", t(($) => $.quickCapture.kindProblem), "red"],
                    ["recognition", t(($) => $.quickCapture.kindRecognition), "green"],
                    ["note", t(($) => $.quickCapture.kindNote), "neutral"],
                  ] as Array<[ObservationEntryKind, string, SemanticTone]>
                ).map(([kind, label, tone]) => (
                  <button
                    key={kind}
                    type="button"
                    className={`drawer-pill-btn tone-${tone} ${obsKind === kind ? "active" : ""}`}
                    aria-pressed={obsKind === kind}
                    onClick={() => setObsKind(kind)}
                  >
                    <span className="pill-state-dot" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>

              <button
                type="button"
                className="stage-cancel-btn"
                aria-expanded={showObsExtras}
                onClick={() => setShowObsExtras((curr) => !curr)}
              >
                <SlidersIcon size={11} />
                <span>{t(($) => $.badges.importance[obsImportance])}</span>
              </button>
            </div>

            {showObsExtras && (
              <div className="drawer-extras-panel">
                <div className="drawer-prop-field">
                  <span>{t(($) => $.common.priority)}</span>
                  <PrioritySelect
                    variant="pills"
                    compact
                    value={obsImportance}
                    onChange={setObsImportance}
                  />
                </div>
              </div>
            )}

            <input
              aria-label={t(($) => $.drawer.obsTitlePlaceholder)}
              placeholder={t(($) => $.drawer.obsTitlePlaceholder)}
              value={obsTitle}
              onChange={(e) => setObsTitle(e.target.value)}
              required
            />
            <textarea
              aria-label={t(($) => $.drawer.obsDetailPlaceholder)}
              rows={2}
              placeholder={t(($) => $.drawer.obsDetailPlaceholder)}
              value={obsDetail}
              onChange={(e) => setObsDetail(e.target.value)}
              required
            />
            <button type="submit" className="btn-primary btn-sm">
              {t(($) => $.drawer.submitObs)}
            </button>
          </form>
        )}
      </div>

      <TaskFollowUpsSection
        followUpActions={followUpActions}
        people={people}
        workspaceTimezone={workspaceTimezone}
        onCreateFollowUp={onCreateFollowUp}
        onFollowUpStatus={onFollowUpStatus}
      />

      <TaskReviewsSection
        reviews={reviews}
        people={people}
        workspaceTimezone={workspaceTimezone}
        onSaveReviewEdit={onSaveReviewEdit}
        onDeleteReview={onDeleteReview}
      />

      <TaskObservationsSection
        taskObservations={taskObservations}
        workspaceTimezone={workspaceTimezone}
      />
    </>
  );
}
