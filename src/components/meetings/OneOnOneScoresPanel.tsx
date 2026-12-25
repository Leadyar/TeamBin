import { useEffect, useMemo, useRef, useState } from "react";
import {
  getOneOnOneScores,
  listCompetencies,
  saveOneOnOneScore,
  type Competency,
  type CompetencyScore,
} from "../../lib/tauri/competencies";
import {
  BAND_KEYS,
  BAND_RANGES,
  competenciesForNote,
  isMisaligned,
  leadChange,
  questionnaireText,
  resolveCompetency,
  scoreGap,
  SCORE_MAX,
  SCORE_MIN,
  type CompetencyEvidence,
} from "../../lib/competencies";
import { formatCommandError, formatDateInWorkspaceTimezone } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { orchestraItems } from "../../lib/scoreOrchestra";
import { ScoreOrchestra } from "./ScoreOrchestra";
import { AlertCircleIcon, CheckIcon, ChevronDownIcon, CopyIcon } from "../shared/Icons";

type Props = {
  workspaceId: string;
  timezone: string;
  noteId: string | null;
  personName: string;
  heldAt: string;
  /** Saves the note first when it is new, and returns its id. */
  ensureSaved: () => Promise<string>;
  /** Evidence from the app's own data for some competencies; never a score. */
  evidence?: Partial<Record<CompetencyEvidence, string>>;
  onOpenSettings?: () => void;
};

type Row = { selfScore: number | null; leadScore: number | null; note: string };

const SCORES = Array.from({ length: SCORE_MAX - SCORE_MIN + 1 }, (_, index) => SCORE_MIN + index);

/**
 * Competency scores of a 1:1: the member's self-assessment (from the
 * questionnaire they filled in) and the lead's own score, 1-10. Gaps of 3 or
 * more are flagged; the lead's change since the previous scored 1:1 is shown.
 */
export function OneOnOneScoresPanel({ workspaceId, timezone, noteId, personName, heldAt, ensureSaved, evidence, onOpenSettings }: Props) {
  const { t, locale, calendarSystem } = useI18n();
  const [list, setList] = useState<Competency[] | null>(null);
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [previous, setPrevious] = useState<{ heldAt: string | null; scores: CompetencyScore[] }>({ heldAt: null, scores: [] });
  const [open, setOpen] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The note this panel opened with; a new note gets its id on the first score, and
  // reloading then would race the save, so scores load once.
  const initialNoteId = useRef(noteId);

  useEffect(() => {
    let cancelled = false;
    const id = initialNoteId.current;
    Promise.all([listCompetencies(workspaceId), id ? getOneOnOneScores(workspaceId, id) : null])
      .then(([competencies, scores]) => {
        if (cancelled) return;
        setList(competencies);
        setRows(Object.fromEntries((scores?.scores ?? []).map((s) => [s.competencyId, { selfScore: s.selfScore, leadScore: s.leadScore, note: s.note }])));
        setPrevious({ heldAt: scores?.previousHeldAt ?? null, scores: scores?.previous ?? [] });
        setError(null);
      })
      .catch((reason) => !cancelled && setError(formatCommandError(reason)));
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  const shown = useMemo(() => {
    const scored = Object.keys(rows).map((competencyId) => ({ competencyId }) as CompetencyScore);
    return competenciesForNote(list ?? [], scored).map((item) => resolveCompetency(item, t));
  }, [list, rows, t]);

  const number = (value: number) => t(($) => $.meetingsPage.scores.number, { value });
  const scoredCount = shown.filter((item) => rows[item.id]?.leadScore != null).length;
  const gapCount = shown.filter((item) => isMisaligned(scoreGap(rows[item.id]))).length;
  const chartItems = useMemo(
    () =>
      orchestraItems(
        shown,
        Object.entries(rows).map(([competencyId, row]) => ({ competencyId, ...row })),
        (score) => isMisaligned(scoreGap(score)),
      ),
    [shown, rows],
  );
  const previousById = new Map(previous.scores.map((score) => [score.competencyId, score]));
  const previousDate = previous.heldAt
    ? formatDateInWorkspaceTimezone(previous.heldAt, timezone, locale, calendarSystem, false)
    : null;

  async function update(competencyId: string, patch: Partial<Row>) {
    const next = { ...(rows[competencyId] ?? { selfScore: null, leadScore: null, note: "" }), ...patch };
    setRows((current) => ({ ...current, [competencyId]: next }));
    try {
      const id = await ensureSaved();
      await saveOneOnOneScore({ workspaceId, meetingNoteId: id, competencyId, ...next });
      setError(null);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  async function copyQuestionnaire() {
    const date = formatDateInWorkspaceTimezone(heldAt, timezone, locale, calendarSystem, true);
    try {
      await navigator.clipboard.writeText(questionnaireText(t, shown, personName, date));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  if (!list) {
    return error ? <ErrorLine text={error} /> : <p className="muted">{t(($) => $.meetingsPage.scores.loading)}</p>;
  }

  return (
    <div className="mt-scores">
      <p className="muted mt-scores-intro">{t(($) => $.meetingsPage.scores.intro)}</p>
      <div className="mt-scores-bar">
        <span className="muted">
          {t(($) => $.meetingsPage.scores.progress, { count: scoredCount, total: shown.length })}
          {gapCount > 0 && <> · <span className="mt-scores-gapcount">{t(($) => $.meetingsPage.scores.gaps, { count: gapCount })}</span></>}
        </span>
        <button type="button" className="ghost mt-ai-link" onClick={() => void copyQuestionnaire()}>
          {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
          <span>{copied ? t(($) => $.meetingsPage.scores.copied) : t(($) => $.meetingsPage.scores.copyForm)}</span>
        </button>
      </div>
      {error && <ErrorLine text={error} />}
      {chartItems.length > 0 && <ScoreOrchestra items={chartItems} compact />}

      <ul className="mt-scores-list">
        {shown.map((item) => {
          const row = rows[item.id];
          const gap = scoreGap(row);
          const change = leadChange(row as CompetencyScore | undefined, previousById.get(item.id));
          const expanded = open === item.id;
          const proof = item.evidence ? evidence?.[item.evidence] : undefined;
          return (
            <li key={item.id} className={isMisaligned(gap) ? "is-gap" : undefined}>
              <div className="mt-score-row">
                <div className="mt-score-title">
                  <button
                    type="button"
                    className="mt-score-name"
                    aria-expanded={expanded}
                    onClick={() => setOpen(expanded ? null : item.id)}
                  >
                    <span>{item.name}</span>
                    <ChevronDownIcon size={13} className="mt-ai-chevron" />
                  </button>
                  {item.definition && !expanded && <p className="mt-score-summary">{item.definition}</p>}
                  {(isMisaligned(gap) || change) && (
                    <p className="mt-score-flags">
                      {isMisaligned(gap) && (
                        <span className="mt-score-gap">
                          <AlertCircleIcon size={12} />
                          {t(($) => (gap! > 0 ? $.meetingsPage.scores.gapHigher : $.meetingsPage.scores.gapLower), { count: Math.abs(gap!) })}
                        </span>
                      )}
                      {change ? (
                        <span className={change > 0 ? "mt-score-up" : "mt-score-down"}>
                          {t(($) => (change > 0 ? $.meetingsPage.scores.up : $.meetingsPage.scores.down), {
                            count: Math.abs(change),
                            date: previousDate ?? "",
                          })}
                        </span>
                      ) : null}
                    </p>
                  )}
                </div>
                <div className="mt-score-values" role="group" aria-label={item.name}>
                  {(["selfScore", "leadScore"] as const).map((field) => {
                    const value = row?.[field] ?? null;
                    return (
                      <label key={field} className={field === "leadScore" ? "mt-score-field is-lead" : "mt-score-field"}>
                        <span className="mt-score-field-label">
                          {field === "selfScore" ? t(($) => $.meetingsPage.scores.self) : t(($) => $.meetingsPage.scores.lead)}
                        </span>
                        <span className="mt-score-meter" aria-hidden="true">
                          {value !== null && <span style={{ inlineSize: `${value * 10}%` }} />}
                        </span>
                        <select
                          className="mt-score-select"
                          value={value ?? ""}
                          aria-label={t(($) => (field === "selfScore" ? $.meetingsPage.scores.selfFor : $.meetingsPage.scores.leadFor), { name: item.name })}
                          onChange={(event) => void update(item.id, { [field]: event.target.value ? Number(event.target.value) : null })}
                        >
                          <option value="">–</option>
                          {SCORES.map((score) => (
                            <option key={score} value={score}>
                              {number(score)}
                            </option>
                          ))}
                        </select>
                      </label>
                    );
                  })}
                </div>
              </div>
              {expanded && (
                <div className="mt-score-detail">
                  {item.definition && <p>{item.definition}</p>}
                  <dl className="mt-score-bands">
                    {BAND_KEYS.filter((band) => item.bands[band]).map((band) => (
                      <div key={band}>
                        <dt>{t(($) => $.meetingsPage.scores.band, { from: BAND_RANGES[band][0], to: BAND_RANGES[band][1] })}</dt>
                        <dd>{item.bands[band]}</dd>
                      </div>
                    ))}
                  </dl>
                  {proof && <p className="mt-score-proof">{t(($) => $.meetingsPage.scores.evidence, { text: proof })}</p>}
                  <textarea
                    className="mt-score-note"
                    dir="auto"
                    rows={2}
                    maxLength={500}
                    placeholder={t(($) => $.meetingsPage.scores.notePlaceholder)}
                    defaultValue={row?.note ?? ""}
                    onBlur={(event) => {
                      if (event.target.value.trim() !== (row?.note ?? "")) void update(item.id, { note: event.target.value.trim() });
                    }}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {onOpenSettings && (
        <button type="button" className="ghost mt-ai-link mt-scores-settings" onClick={onOpenSettings}>
          {t(($) => $.meetingsPage.scores.editList)}
        </button>
      )}
    </div>
  );
}

function ErrorLine({ text }: { text: string }) {
  return (
    <p className="sx-msg is-error" role="alert">
      <AlertCircleIcon size={15} />
      <span>{text}</span>
    </p>
  );
}
