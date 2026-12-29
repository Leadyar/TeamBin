import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { dateCheckFacts, humanizeAnalysisText } from "../../lib/aiText";
import { formatCommandError, formatDateInWorkspaceTimezone, formatInWorkspaceTimezone } from "../../lib/format";
import { intlLocale, translateValue, useI18n } from "../../lib/i18n";
import {
  analysisPeriod,
  analysisSteps,
  coverageAreas,
  defaultAnalysisRange,
  formatElapsed,
  groupDateIssues,
  type TaskDateIssue,
} from "../../lib/oneOnOneAnalysis";
import { isInAgenda } from "./meetingRules";
import { getAgentSettings } from "../../lib/tauri/documents";
import {
  cancelOneOnOneAnalysis,
  deleteOneOnOneAnalysis,
  getOneOnOneAnalysisProgress,
  listOneOnOneAnalyses,
  runOneOnOneAnalysis,
  type AnalysisCoverage,
  type AnalysisProgress,
  type DateCheckKind,
  type OneOnOneAnalysis,
} from "../../lib/tauri/meetings";
import { DatePicker } from "../shared/DatePicker";
import {
  AlertCircleIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  ExternalLinkIcon,
  PlusIcon,
  SettingsIcon,
  SparklesIcon,
  TrashIcon,
} from "../shared/Icons";

type Props = {
  workspaceId: string;
  timezone: string;
  /** The saved note, or null while the 1:1 is new. */
  noteId: string | null;
  /** The team member's name (shown only on this device; Claude sees P1). */
  personName: string;
  previousHeldAt: string | null;
  heldAt: string;
  taskNames: Record<string, string>;
  /** Saves the 1:1 when needed and returns its id (analyses belong to a note). */
  ensureSaved: () => Promise<string>;
  onAddToAgenda: (lines: string[]) => void;
  onAddActionItem: (title: string) => void;
  onRemoveFromAgenda: (line: string) => void;
  /** The agenda text, to show which talking points are already in it. */
  agenda: string;
  onOpenAiSettings?: () => void;
  onInspectTask?: (taskId: string) => void;
};

const POLL_MS = 1000;
/** Talking points shown before "Show all" (older analyses can have many). */
const TALKING_POINTS_SHOWN = 5;

type Outcome = { kind: "finished"; at: string; elapsedMs: number } | { kind: "stopped" };

/**
 * Claude's read of the member's activity for this 1:1. The summary and the
 * talking points come first; everything else is folded away until needed.
 * Stored with the note; it never changes tasks or scores.
 */
export function OneOnOneAiPanel({
  workspaceId,
  timezone,
  noteId,
  personName,
  previousHeldAt,
  heldAt,
  taskNames,
  ensureSaved,
  onAddToAgenda,
  onRemoveFromAgenda,
  agenda,
  onAddActionItem,
  onOpenAiSettings,
  onInspectTask,
}: Props) {
  const { t, locale, calendarSystem } = useI18n();
  const initialRange = useMemo(() => defaultAnalysisRange(previousHeldAt, heldAt, timezone), [previousHeldAt, heldAt, timezone]);
  // Null until the user picks a date, so the default can follow the 1:1.
  const [pickedFrom, setFrom] = useState<string | null>(null);
  const [pickedTo, setTo] = useState<string | null>(null);
  const from = pickedFrom ?? initialRange.from;
  const to = pickedTo ?? initialRange.to;
  const [analyses, setAnalyses] = useState<OneOnOneAnalysis[]>([]);
  const [shownId, setShownId] = useState<string | null>(null);
  const [consented, setConsented] = useState<boolean | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  // The run form is folded away once there is a result.
  const [formOpen, setFormOpen] = useState(false);
  const [editRange, setEditRange] = useState(false);
  // Set when the user presses Stop, so the stop is not shown as an error.
  const stopRequested = useRef(false);
  // This panel started the run and awaits it; polling then only follows the steps.
  const ownRun = useRef(false);
  const [progress, setProgress] = useState<AnalysisProgress | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(
    async (id: string) => {
      const list = await listOneOnOneAnalyses(workspaceId, id);
      setAnalyses(list);
      setShownId((current) => (current && list.some((item) => item.id === current) ? current : list[0]?.id ?? null));
    },
    [workspaceId],
  );

  useEffect(() => {
    let cancelled = false;
    getAgentSettings(workspaceId)
      .then((settings) => !cancelled && setConsented(settings.peopleConsentedAt !== null))
      .catch(() => !cancelled && setConsented(false));
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  useEffect(() => {
    if (!noteId) return;
    void load(noteId).catch((reason) => setError(formatCommandError(reason)));
    // A run started before the editor was reopened: follow it until it ends.
    void getOneOnOneAnalysisProgress(workspaceId, noteId).then((current) => {
      if (current && !ownRun.current) {
        setProgress(current);
        setRunning(true);
      }
    });
  }, [noteId, workspaceId, load]);

  // While a run is on: follow its steps and tick the elapsed time.
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      setNow(Date.now());
      if (!noteId) return;
      void getOneOnOneAnalysisProgress(workspaceId, noteId).then((current) => {
        if (current) {
          setProgress(current);
        } else if (!ownRun.current) {
          // A run this panel did not start has ended: show what it stored.
          setRunning(false);
          setProgress(null);
          void load(noteId).then(() =>
            setOutcome(
              stopRequested.current
                ? { kind: "stopped" }
                : { kind: "finished", at: new Date().toISOString(), elapsedMs: 0 },
            ),
          );
        }
      });
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [running, noteId, workspaceId, load]);

  async function analyze() {
    setError(null);
    setOutcome(null);
    setProgress(null);
    const started = Date.now();
    setNow(started);
    setRunning(true);
    stopRequested.current = false;
    ownRun.current = true;
    try {
      const id = await ensureSaved();
      const result = await runOneOnOneAnalysis({ workspaceId, meetingNoteId: id, ...analysisPeriod(from, to, timezone), locale });
      setAnalyses((current) => [result, ...current.filter((item) => item.id !== result.id)]);
      setShownId(result.id);
      setFormOpen(false);
      setEditRange(false);
      setOutcome({ kind: "finished", at: result.createdAt, elapsedMs: Date.now() - started });
    } catch (reason) {
      if (stopRequested.current) setOutcome({ kind: "stopped" });
      else setError(formatCommandError(reason));
    } finally {
      ownRun.current = false;
      setRunning(false);
      setProgress(null);
    }
  }

  async function stop() {
    stopRequested.current = true;
    if (noteId) await cancelOneOnOneAnalysis(workspaceId, noteId).catch(() => undefined);
  }

  async function remove(id: string) {
    setConfirmDeleteId(null);
    try {
      await deleteOneOnOneAnalysis(workspaceId, id);
      setAnalyses((current) => current.filter((item) => item.id !== id));
      setShownId((current) => (current === id ? null : current));
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  const shown = analyses.find((item) => item.id === shownId) ?? analyses[0] ?? null;
  const rangeValid = Boolean(from && to && from <= to);
  const day = (iso: string) => formatDateInWorkspaceTimezone(iso, timezone, locale, calendarSystem, true);
  const dayKey = (key: string) => day(`${key}T12:00:00Z`);
  const periodLabel = (analysis: OneOnOneAnalysis) =>
    `${day(analysis.periodStart)} – ${day(new Date(new Date(analysis.periodEnd).getTime() - 1).toISOString())}`;

  if (consented === false) {
    return (
      <div className="mt-ai">
        <p className="muted mt-ai-intro">{t(($) => $.meetingsPage.ai.needsConsent)}</p>
        {onOpenAiSettings && (
          <div>
            <button type="button" className="sx-btn is-sm" onClick={onOpenAiSettings}>
              <SettingsIcon size={13} />
              <span>{t(($) => $.meetingsPage.ai.openSettings)}</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  const showForm = !running && (!shown || formOpen);

  return (
    <div className="mt-ai">
      {running && (
        <>
          <RunSteps
            progress={progress}
            personName={personName}
            elapsedMs={now - (progress ? Date.parse(progress.startedAt) : now)}
            stepElapsedMs={progress ? now - Date.parse(progress.stepStartedAt) : 0}
          />
          <div>
            <button type="button" className="sx-btn is-sm" onClick={() => void stop()}>
              {t(($) => $.meetingsPage.ai.stop)}
            </button>
          </div>
        </>
      )}

      {showForm && (
        <div className="mt-ai-form">
          {!shown && <p className="muted mt-ai-intro">{t(($) => $.meetingsPage.ai.desc)}</p>}
          {editRange ? (
            <div className="mt-ai-range">
              <div className="sx-field">
                <span className="sx-field-label">{t(($) => $.meetingsPage.ai.from)}</span>
                <DatePicker value={from} onChange={(value) => value && setFrom(value)} ariaLabel={t(($) => $.meetingsPage.ai.from)} compact />
              </div>
              <div className="sx-field">
                <span className="sx-field-label">{t(($) => $.meetingsPage.ai.to)}</span>
                <DatePicker value={to} onChange={(value) => value && setTo(value)} ariaLabel={t(($) => $.meetingsPage.ai.to)} compact />
              </div>
            </div>
          ) : (
            <p className="mt-ai-period">
              <span className="muted">{t(($) => $.meetingsPage.ai.period)}</span>{" "}
              <strong>
                {dayKey(from)} – {dayKey(to)}
              </strong>{" "}
              <button type="button" className="mt-ai-link" onClick={() => setEditRange(true)}>
                {t(($) => $.meetingsPage.ai.changeRange)}
              </button>
            </p>
          )}
          <div className="mt-ai-form-actions">
            <button
              type="button"
              className="sx-btn is-primary"
              disabled={consented === null || !rangeValid}
              onClick={() => void analyze()}
            >
              <SparklesIcon size={14} />
              <span>{t(($) => $.meetingsPage.ai.run)}</span>
            </button>
            {shown && (
              <button
                type="button"
                className="sx-btn is-ghost"
                onClick={() => {
                  setFormOpen(false);
                  setEditRange(false);
                }}
              >
                {t(($) => $.common.cancel)}
              </button>
            )}
          </div>
        </div>
      )}

      {!running && outcome?.kind === "finished" && (
        <p className="sx-msg is-success" role="status">
          <CheckCircleIcon size={15} />
          <span>
            {outcome.elapsedMs > 0
              ? t(($) => $.meetingsPage.ai.finishedIn, {
                  at: formatInWorkspaceTimezone(outcome.at, timezone, locale, calendarSystem),
                  elapsed: elapsedLabel(outcome.elapsedMs, locale),
                })
              : t(($) => $.meetingsPage.ai.finished)}
          </span>
        </p>
      )}
      {!running && outcome?.kind === "stopped" && (
        <p className="sx-msg" role="status">
          <span>{t(($) => $.errors.invalid.oneOnOneAiCancelled)}</span>
        </p>
      )}
      {error && (
        <p className="sx-msg is-error" role="alert">
          <AlertCircleIcon size={15} />
          <span>{error}</span>
        </p>
      )}

      {shown && !running && (
        <AnalysisView
          analysis={shown}
          personName={personName}
          timezone={timezone}
          taskNames={taskNames}
          periodLabel={periodLabel(shown)}
          onNewAnalysis={formOpen ? undefined : () => setFormOpen(true)}
          onAddToAgenda={onAddToAgenda}
          onRemoveFromAgenda={onRemoveFromAgenda}
          agenda={agenda}
          onAddActionItem={onAddActionItem}
          onInspectTask={onInspectTask}
          footer={
            <details className="mt-ai-about">
              <summary>{t(($) => $.meetingsPage.ai.about)}</summary>
              <div className="mt-ai-about-body">
                {shown.result.coverage && <CoverageLine coverage={shown.result.coverage} label={t(($) => $.meetingsPage.ai.read)} />}
                {shown.result.tasksSent < shown.result.taskCount && (
                  <p className="muted mt-ai-note">
                    {t(($) => $.meetingsPage.ai.tasksCapped, { sent: shown.result.tasksSent, total: shown.result.taskCount })}
                  </p>
                )}
                <p className="muted mt-ai-note">
                  {t(($) => $.meetingsPage.ai.meta, {
                    model: shown.model,
                    cost: new Intl.NumberFormat(intlLocale(locale), {
                      style: "currency",
                      currency: "USD",
                      maximumFractionDigits: 3,
                    }).format(shown.costUsd),
                    at: formatInWorkspaceTimezone(shown.createdAt, timezone, locale, calendarSystem),
                  })}
                </p>
                <div className="mt-ai-about-actions">
                  {analyses.length > 1 && (
                    <select
                      className="quiet-select"
                      value={shown.id}
                      aria-label={t(($) => $.meetingsPage.ai.history)}
                      onChange={(event) => setShownId(event.target.value)}
                    >
                      {analyses.map((item) => (
                        <option key={item.id} value={item.id}>
                          {formatInWorkspaceTimezone(item.createdAt, timezone, locale, calendarSystem)} · {periodLabel(item)}
                        </option>
                      ))}
                    </select>
                  )}
                  {confirmDeleteId === shown.id ? (
                    <span className="lb-confirm" role="group" aria-label={t(($) => $.meetingsPage.ai.deleteConfirm)}>
                      <span>{t(($) => $.meetingsPage.ai.deleteConfirm)}</span>
                      <button type="button" className="sx-btn is-sm is-danger" onClick={() => void remove(shown.id)}>
                        {t(($) => $.common.delete)}
                      </button>
                      <button type="button" className="sx-btn is-sm" onClick={() => setConfirmDeleteId(null)}>
                        {t(($) => $.common.cancel)}
                      </button>
                    </span>
                  ) : (
                    <button type="button" className="sx-btn is-sm is-ghost" onClick={() => setConfirmDeleteId(shown.id)}>
                      <TrashIcon size={13} />
                      <span>{t(($) => $.meetingsPage.ai.delete)}</span>
                    </button>
                  )}
                </div>
              </div>
            </details>
          }
        />
      )}
    </div>
  );
}

/** One stored analysis, written for reading during the 1:1. */
function AnalysisView({
  analysis,
  personName,
  timezone,
  taskNames,
  periodLabel,
  onNewAnalysis,
  onAddToAgenda,
  onRemoveFromAgenda,
  agenda,
  onAddActionItem,
  onInspectTask,
  footer,
}: {
  analysis: OneOnOneAnalysis;
  personName: string;
  timezone: string;
  taskNames: Record<string, string>;
  periodLabel: string;
  onNewAnalysis?: () => void;
  onAddToAgenda: (lines: string[]) => void;
  onRemoveFromAgenda: (line: string) => void;
  agenda: string;
  onAddActionItem: (title: string) => void;
  onInspectTask?: (taskId: string) => void;
  footer: ReactNode;
}) {
  const { t, locale, calendarSystem } = useI18n();
  const taskTitle = useCallback(
    (ref: string) => {
      const id = analysis.taskRefs[ref];
      return id ? taskNames[id] : undefined;
    },
    [analysis.taskRefs, taskNames],
  );
  const human = useMemo(() => {
    const options = {
      personName,
      otherPerson: t(($) => $.meetingsPage.ai.teammate),
      taskTitle,
      quote: (title: string) => t(($) => $.meetingsPage.ai.quote, { title, interpolation: { escapeValue: false } }),
      formatDate: (iso: string, withTime: boolean) =>
        withTime
          ? formatInWorkspaceTimezone(iso, timezone, locale, calendarSystem)
          : formatDateInWorkspaceTimezone(iso, timezone, locale, calendarSystem, true),
      statusLabel: (code: string) => translateValue(t, "badges.execution", code, "") || undefined,
    };
    return (text: string) => humanizeAnalysisText(text, options);
  }, [personName, t, taskTitle, locale, timezone, calendarSystem]);

  const { result } = analysis;
  const issues = groupDateIssues(analysis);
  const talkingPoints = result.talkingPoints.map(human);
  const [allPoints, setAllPoints] = useState(false);
  const visiblePoints = allPoints ? talkingPoints : talkingPoints.slice(0, TALKING_POINTS_SHOWN);
  const questions = result.questions.map(human);

  return (
    <article className="mt-ai-result" aria-label={t(($) => $.meetingsPage.ai.resultLabel)}>
      <header className="mt-ai-result-head">
        <div>
          <p className="mt-ai-period-title">{periodLabel}</p>
          <p className="muted mt-ai-note">{t(($) => $.meetingsPage.ai.generated)}</p>
        </div>
        {onNewAnalysis && (
          <button type="button" className="sx-btn is-sm is-ghost" onClick={onNewAnalysis}>
            <SparklesIcon size={13} />
            <span>{t(($) => $.meetingsPage.ai.runAgain)}</span>
          </button>
        )}
      </header>

      {result.summary && (
        <p className="mt-ai-summary">
          {human(result.summary)}
        </p>
      )}

      {talkingPoints.length > 0 && (
        <section className="mt-ai-block">
          <div className="mt-ai-block-head">
            <h5>{t(($) => $.meetingsPage.ai.talkingPoints)}</h5>
            <button
              type="button"
              className="sx-btn is-sm is-ghost"
              disabled={talkingPoints.every((item) => isInAgenda(agenda, item))}
              onClick={() => onAddToAgenda(talkingPoints)}
            >
              <PlusIcon size={13} />
              <span>{t(($) => $.meetingsPage.ai.addAll)}</span>
            </button>
          </div>
          <ul className="mt-ai-points">
            {visiblePoints.map((item, index) => {
              const added = isInAgenda(agenda, item);
              return (
                <li key={index}>
                  <span dir="auto">{item}</span>
                  <button
                    type="button"
                    className={`sx-btn is-sm mt-ai-point-add ${added ? "is-added" : ""}`}
                    aria-pressed={added}
                    aria-label={`${t(($) => $.meetingsPage.ai.addToAgenda)}: ${item}`}
                    onClick={() => (added ? onRemoveFromAgenda(item) : onAddToAgenda([item]))}
                  >
                    {added ? t(($) => $.meetingsPage.ai.added) : t(($) => $.meetingsPage.editor.addItem)}
                  </button>
                </li>
              );
            })}
          </ul>
          {talkingPoints.length > TALKING_POINTS_SHOWN && (
            <div>
              <button type="button" className="sx-btn is-sm is-ghost" aria-expanded={allPoints} onClick={() => setAllPoints((value) => !value)}>
                {allPoints ? t(($) => $.common.showFewer) : t(($) => $.common.showAllCount, { count: talkingPoints.length })}
              </button>
            </div>
          )}
        </section>
      )}

      <div className="mt-ai-folds">
        {issues.length > 0 && (
          <Fold title={t(($) => $.meetingsPage.ai.dateIssues)} count={issues.length} tone="warning">
            <p className="muted mt-ai-note">{t(($) => $.meetingsPage.ai.dateIssuesHint)}</p>
            <ul className="mt-ai-dates">
              {issues.map((item) => (
                <DateIssueItem
                  key={item.taskRef}
                  item={item}
                  title={taskTitle(item.taskRef)}
                  timezone={timezone}
                  human={human}
                  onInspectTask={onInspectTask}
                />
              ))}
            </ul>
          </Fold>
        )}
        {questions.length > 0 && (
          <Fold title={t(($) => $.meetingsPage.ai.questions)} count={questions.length}>
            <ul className="mt-ai-list">
              {questions.map((item, index) => (
                <li key={index}>
                  {item}
                </li>
              ))}
            </ul>
            <div>
              <button type="button" className="sx-btn is-sm is-ghost" onClick={() => onAddToAgenda(questions)}>
                <PlusIcon size={13} />
                <span>{t(($) => $.meetingsPage.ai.addToAgenda)}</span>
              </button>
            </div>
          </Fold>
        )}
        {result.concerns.length > 0 && (
          <Fold title={t(($) => $.meetingsPage.ai.concerns)} count={result.concerns.length}>
            <ul className="mt-ai-list">
              {result.concerns.map((item, index) => (
                <li key={index}>
                  {human(item)}
                </li>
              ))}
            </ul>
          </Fold>
        )}
        {result.strengths.length > 0 && (
          <Fold title={t(($) => $.meetingsPage.ai.strengths)} count={result.strengths.length}>
            <ul className="mt-ai-list">
              {result.strengths.map((item, index) => (
                <li key={index}>
                  {human(item)}
                </li>
              ))}
            </ul>
          </Fold>
        )}
        {result.followUps.length > 0 && (
          <Fold title={t(($) => $.meetingsPage.ai.followUps)} count={result.followUps.length}>
            <ul className="mt-ai-list is-plain">
              {result.followUps.map((item, index) => (
                <li key={index} className="mt-ai-follow-up">
                  <span>
                    {human(item.title)}
                    {item.detail && <span className="muted"> · {human(item.detail)}</span>}
                  </span>
                  <button
                    type="button"
                    className="tm-icon-btn"
                    onClick={() => onAddActionItem(human(item.title))}
                    aria-label={t(($) => $.meetingsPage.ai.addAsActionItem)}
                    title={t(($) => $.meetingsPage.ai.addAsActionItem)}
                  >
                    <PlusIcon size={14} />
                  </button>
                </li>
              ))}
            </ul>
          </Fold>
        )}
      </div>

      {footer}
    </article>
  );
}

function Fold({ title, count, tone, children }: { title: string; count: number; tone?: "warning"; children: ReactNode }) {
  const { locale } = useI18n();
  return (
    <details className={`mt-ai-fold${tone ? ` is-${tone}` : ""}`}>
      <summary>
        <span>{title}</span>
        <span className="mt-ai-count">{new Intl.NumberFormat(intlLocale(locale)).format(count)}</span>
        <ChevronDownIcon size={14} className="mt-ai-chevron" aria-hidden="true" />
      </summary>
      <div className="mt-ai-fold-body">{children}</div>
    </details>
  );
}

/** A suspect date in words: what is stored, what it disagrees with, and Claude's note. */
function DateIssueItem({
  item,
  title,
  timezone,
  human,
  onInspectTask,
}: {
  item: TaskDateIssue;
  title: string | undefined;
  timezone: string;
  human: (text: string) => string;
  onInspectTask?: (taskId: string) => void;
}) {
  const { t, locale, calendarSystem } = useI18n();
  const date = (iso: string | undefined) => (iso ? formatDateInWorkspaceTimezone(iso, timezone, locale, calendarSystem, true) : "—");
  const time = (iso: string | undefined) => (iso ? formatInWorkspaceTimezone(iso, timezone, locale, calendarSystem) : "—");
  const sentence = (kind: DateCheckKind, detail: string) => {
    const facts = dateCheckFacts(detail);
    const [a, b] = facts.dates;
    switch (kind) {
      case "instant_completion":
        return t(($) => $.meetingsPage.ai.checkText.instant_completion, { at: time(b ?? a) });
      case "bulk_closed":
        return t(($) => $.meetingsPage.ai.checkText.bulk_closed, { count: Math.max(1, (facts.count ?? 2) - 1), at: time(a) });
      case "in_future":
        return t(($) => $.meetingsPage.ai.checkText.in_future, {
          field: t(($) => $.meetingsPage.ai.dateFields[facts.field ?? "completion"]),
          a: date(a),
        });
      case "missing_completion_time":
        return t(($) => $.meetingsPage.ai.checkText.missing_completion_time);
      default:
        return t(($) => $.meetingsPage.ai.checkText[kind], { a: date(a), b: date(b) });
    }
  };
  // groupDateIssues puts Claude's notes most-confident first.
  const effect = item.ai.find((issue) => issue.effectOnScore)?.effectOnScore;
  const unsure = item.checks.length === 0 && item.ai.length > 0 && item.ai.every((issue) => issue.confidence === "low");
  return (
    <li className="mt-ai-date">
      <div className="mt-ai-date-head">
        <strong dir="auto">{title ?? t(($) => $.meetingsPage.ai.unknownTask)}</strong>
        {item.taskId && onInspectTask && (
          <button
            type="button"
            className="tm-icon-btn"
            onClick={() => onInspectTask(item.taskId as string)}
            aria-label={t(($) => $.meetingsPage.ai.openTask)}
            title={t(($) => $.meetingsPage.ai.openTask)}
          >
            <ExternalLinkIcon size={14} />
          </button>
        )}
      </div>
      {item.checks.map((check, index) => (
        <p key={`c${index}`} className="mt-ai-check">
          {sentence(check.kind, check.detail)}
        </p>
      ))}
      {item.checks.length > 0
        ? // The local check already says what is wrong; Claude adds how it moves the score, once.
          effect && <p className="muted">{t(($) => $.meetingsPage.ai.effectOnScore, { effect: human(effect) })}</p>
        : item.ai.map((issue, index) => (
            <p key={index} className="muted">
              {human(issue.issue)}
              {issue.effectOnScore && ` ${human(issue.effectOnScore)}`}
            </p>
          ))}
      {unsure && <p className="muted mt-ai-note">{t(($) => $.meetingsPage.ai.unsure)}</p>}
    </li>
  );
}

/** "1:12" with the locale's digits. */
function elapsedLabel(ms: number, locale: string): string {
  const { hours, minutes, seconds } = formatElapsed(ms);
  const digits = new Intl.NumberFormat(intlLocale(locale), { minimumIntegerDigits: 2, useGrouping: false });
  const plain = new Intl.NumberFormat(intlLocale(locale), { useGrouping: false });
  return hours > 0
    ? `${plain.format(hours)}:${digits.format(minutes)}:${digits.format(seconds)}`
    : `${plain.format(minutes)}:${digits.format(seconds)}`;
}

/** What was read, e.g. "12 tasks · 30 status changes · 4 reviews". */
function CoverageLine({ coverage, label }: { coverage: AnalysisCoverage; label?: string }) {
  const { t } = useI18n();
  const areas = coverageAreas(coverage);
  if (areas.length === 0) return <p className="muted mt-ai-note">{t(($) => $.meetingsPage.ai.coverageEmpty)}</p>;
  const text = areas.map(({ area, count }) => t(($) => $.meetingsPage.ai.coverage[area], { count })).join(" · ");
  return <p className="muted mt-ai-note">{label ? `${label} ${text}` : text}</p>;
}

/** The run's steps: read the activity, check dates, Claude analyzes, save. */
function RunSteps({
  progress,
  personName,
  elapsedMs,
  stepElapsedMs,
}: {
  progress: AnalysisProgress | null;
  personName: string;
  elapsedMs: number;
  stepElapsedMs: number;
}) {
  const { t, locale } = useI18n();
  const coverage = progress?.coverage ?? null;
  const steps = analysisSteps(progress);
  const currentId = steps.find((step) => step.state === "current")?.id;
  const label = {
    read: t(($) => $.meetingsPage.ai.steps.read, { name: personName }),
    check: t(($) => $.meetingsPage.ai.steps.check),
    ask: t(($) => $.meetingsPage.ai.steps.ask),
    save: t(($) => $.meetingsPage.ai.steps.save),
  };
  const detail = {
    read: coverage ? <CoverageLine coverage={coverage} /> : null,
    check: coverage ? (
      <p className="muted mt-ai-note">
        {coverage.dateFindings > 0
          ? t(($) => $.meetingsPage.ai.steps.checkFound, { count: coverage.dateFindings })
          : t(($) => $.meetingsPage.ai.steps.checkClean)}
      </p>
    ) : null,
    ask:
      currentId === "ask" ? (
        <p className="muted mt-ai-note">
          {t(($) => $.meetingsPage.ai.steps.askDetail, { elapsed: elapsedLabel(stepElapsedMs, locale) })}
        </p>
      ) : null,
    save: null,
  };
  return (
    <div className="sx-card mt-ai-steps" role="status" aria-live="polite">
      <div className="mt-ai-steps-head">
        <strong>{t(($) => $.meetingsPage.ai.running)}</strong>
        <span className="muted" aria-label={t(($) => $.meetingsPage.ai.elapsed)}>
          {elapsedLabel(elapsedMs, locale)}
        </span>
      </div>
      <ol className="mt-ai-step-list">
        {steps.map((step, index) => (
          <li key={step.id} className={`mt-ai-step is-${step.state}`} aria-current={step.state === "current" ? "step" : undefined}>
            <span className="mt-ai-step-mark" aria-hidden="true">
              {step.state === "done" ? <CheckCircleIcon size={14} /> : index + 1}
            </span>
            <div className="mt-ai-step-body">
              <span>{label[step.id]}</span>
              <span className="sx-visually-hidden">{t(($) => $.meetingsPage.ai.stepState[step.state])}</span>
              {step.state !== "pending" && detail[step.id]}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
