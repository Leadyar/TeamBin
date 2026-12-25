import { useEffect, useMemo, useState } from "react";
import { getPersonalKpiAnalysis, saveOneOnOnePdf, saveTextFile, type FollowUpAction, type Person } from "../../lib/tauri";
import { listMeetingActionItems, listOneOnOneOpenItems } from "../../lib/tauri/meetings";
import { getOneOnOneScores, listCompetencies, type Competency, type OneOnOneScores } from "../../lib/tauri/competencies";
import { competenciesForNote, isMisaligned, resolveCompetency, scoreGap } from "../../lib/competencies";
import { orchestraItems } from "../../lib/scoreOrchestra";
import { oneOnOneTiming, type OneOnOneTiming } from "../../lib/oneOnOneTiming";
import { buildOneOnOneReport, oneOnOneReportMarkdown, type OneOnOneReport, type ReportInput } from "../../lib/oneOnOneReport";
import { buildOneOnOnePdf } from "../../lib/oneOnOnePdf";
import { formatCommandError, formatDateInWorkspaceTimezone } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { AlertCircleIcon, CheckIcon, CopyIcon, DownloadIcon, FileTextIcon } from "../shared/Icons";
import { Modal } from "../shared/Modal";
import { getWorkingHoursConfig, workingDayMinutes, workingScheduleRequest } from "../../lib/workingHours";
import { ScoreOrchestra } from "./ScoreOrchestra";
import { nameOf } from "../../lib/people";

type Props = {
  workspaceId: string;
  timezone: string;
  noteId: string;
  personId: string;
  personName: string;
  people: Person[];
  heldAt: string;
  /** Start of the activity period: the previous 1:1, else 30 days before. */
  since: string | null;
  onClose: () => void;
};

type Loaded = {
  agreed: FollowUpAction[];
  carried: FollowUpAction[];
  competencies: Competency[];
  scores: OneOnOneScores;
  timing: OneOnOneTiming | null;
};

/**
 * The after-session report for managers: actions agreed, scores and timing.
 * Copy it as Markdown, save it as a .md file, or save PDF slides with charts
 * (rendered in Rust).
 */
export function OneOnOneReportModal({ workspaceId, timezone, noteId, personId, personName, people, heldAt, since, onClose }: Props) {
  const { t, locale, calendarSystem } = useI18n();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<"copied" | "saved" | "pdf" | null>(null);
  const [rendering, setRendering] = useState(false);
  const periodStart = since ?? new Date(new Date(heldAt).getTime() - 30 * 86_400_000).toISOString();

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      listMeetingActionItems(workspaceId, noteId),
      listOneOnOneOpenItems(workspaceId, personId),
      listCompetencies(workspaceId),
      getOneOnOneScores(workspaceId, noteId),
      getPersonalKpiAnalysis(workspaceId, periodStart, heldAt, "custom", personId, null, undefined, workingScheduleRequest()).catch(
        () => null,
      ),
    ])
      .then(([agreed, open, competencies, scores, analysis]) => {
        if (cancelled) return;
        const person = analysis?.people.find((row) => row.personId === personId);
        setLoaded({
          agreed,
          carried: open.filter((item) => item.meetingNoteId !== noteId),
          competencies,
          scores,
          timing: person ? oneOnOneTiming(person) : null,
        });
      })
      .catch((reason) => !cancelled && setError(formatCommandError(reason)));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, noteId, personId, periodStart, heldAt]);

  const date = (iso: string) => formatDateInWorkspaceTimezone(iso, timezone, locale, calendarSystem, true);

  const input = useMemo<ReportInput | null>(() => {
    if (!loaded) return null;
    const scored = loaded.scores.scores;
    return {
      personName,
      heldAt: date(heldAt),
      periodFrom: date(periodStart),
      agreed: loaded.agreed,
      carried: loaded.carried,
      ownerName: (action) =>
        action.ownerType === "self"
          ? t(($) => $.meetingsPage.report.ownerSelf)
          : (nameOf(people.find((person) => person.id === action.assigneePersonId)) ?? personName),
      formatDate: date,
      competencies: competenciesForNote(loaded.competencies, scored).map((item) => resolveCompetency(item, t)),
      scores: scored,
      previous: loaded.scores.previous,
      previousDate: loaded.scores.previousHeldAt ? date(loaded.scores.previousHeldAt) : null,
      timing: loaded.timing,
      dayMinutes: workingDayMinutes(getWorkingHoursConfig()),
    };
    // `date` only depends on the values listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, t, locale, calendarSystem, timezone, personName, people, heldAt, periodStart]);

  const report = useMemo<OneOnOneReport | null>(() => (input ? buildOneOnOneReport(t, input) : null), [input, t]);

  const chartItems = useMemo(
    () => (input ? orchestraItems(input.competencies, input.scores, (score) => isMisaligned(scoreGap(score))) : []),
    [input],
  );

  function flash(kind: "copied" | "saved" | "pdf") {
    setDone(kind);
    window.setTimeout(() => setDone(null), 2000);
  }

  async function copy() {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(oneOnOneReportMarkdown(report));
      flash("copied");
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  async function save() {
    if (!report) return;
    try {
      const path = await saveTextFile(
        t(($) => $.meetingsPage.report.fileName, { name: personName, date: heldAt.slice(0, 10) }),
        oneOnOneReportMarkdown(report),
      );
      if (path) flash("saved");
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  async function savePdf() {
    if (!input) return;
    setRendering(true);
    try {
      const path = await saveOneOnOnePdf(
        t(($) => $.meetingsPage.report.pdf.fileName, { name: personName, date: heldAt.slice(0, 10) }),
        buildOneOnOnePdf(t, locale, input),
      );
      if (path) flash("pdf");
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setRendering(false);
    }
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      size="lg"
      className="oo-report-modal"
      title={report?.title ?? t(($) => $.meetingsPage.report.button)}
      footer={
        <div className="oo-report-actions">
          <button type="button" className="sx-btn" disabled={!report} onClick={() => void copy()}>
            {done === "copied" ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
            <span>{done === "copied" ? t(($) => $.meetingsPage.report.copied) : t(($) => $.meetingsPage.report.copy)}</span>
          </button>
          <button type="button" className="sx-btn" disabled={!report} onClick={() => void save()}>
            {done === "saved" ? <CheckIcon size={14} /> : <DownloadIcon size={14} />}
            <span>{done === "saved" ? t(($) => $.meetingsPage.report.saved) : t(($) => $.meetingsPage.report.save)}</span>
          </button>
          <button type="button" className="sx-btn is-primary" disabled={!input || rendering} aria-busy={rendering} onClick={() => void savePdf()}>
            {done === "pdf" ? <CheckIcon size={14} /> : <FileTextIcon size={14} />}
            <span>{done === "pdf" ? t(($) => $.meetingsPage.report.saved) : t(($) => $.meetingsPage.report.pdf.save)}</span>
          </button>
        </div>
      }
    >
      {error && (
        <p className="sx-msg is-error" role="alert">
          <AlertCircleIcon size={15} />
          <span>{error}</span>
        </p>
      )}
      {!report && !error && <p className="muted">{t(($) => $.meetingsPage.report.loading)}</p>}
      {report && chartItems.length > 0 && <ScoreOrchestra items={chartItems} />}
      {report && <ReportView report={report} />}
    </Modal>
  );
}

function ReportView({ report }: { report: OneOnOneReport }) {
  return (
    <article className="oo-report">
      <ul className="oo-report-meta">
        {report.meta.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {report.sections.map((section) => (
        <section key={section.id}>
          <h2>{section.title}</h2>
          {section.table && (
            <table>
              {section.table.head.length > 0 && (
                <thead>
                  <tr>
                    {section.table.head.map((cell) => (
                      <th key={cell}>{cell}</th>
                    ))}
                  </tr>
                </thead>
              )}
              <tbody>
                {section.table.rows.map((row) => (
                  <tr key={row.join("|")}>
                    {row.map((cell, index) => (
                      <td key={index}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {section.items && section.items.length > 0 && (
            <ul>
              {section.items.map((item) => (
                <li key={item.text} className={item.done ? "is-done" : undefined}>
                  {item.done !== undefined && (
                    <span className="oo-check" aria-hidden="true">
                      {item.done && <CheckIcon size={11} />}
                    </span>
                  )}
                  {item.text}
                </li>
              ))}
            </ul>
          )}
          {section.notes?.map((note) => (
            <p key={note} className="oo-report-note">
              {note}
            </p>
          ))}
        </section>
      ))}
    </article>
  );
}
