import { workingScheduleRequest } from "../../lib/workingHours";
import { useEffect, useState } from "react";
import {
  getPersonalKpiAnalysis,
  type FollowUpAction,
  type PersonalKpiPersonSummary,
} from "../../lib/tauri";
import { listOneOnOneOpenItems } from "../../lib/tauri/meetings";
import { getAvailabilityOverview, type DayCounts } from "../../lib/tauri/availability";
import { AvailabilityLine } from "../availability/AvailabilityLine";
import { formatCommandError, formatDateInWorkspaceTimezone } from "../../lib/format";
import { translateValue, useI18n } from "../../lib/i18n";
import { PersonalBlockersPanel, PersonalImprovementsPanel } from "../analytics/PersonalInsights";
import { AlertCircleIcon, PlusIcon } from "../shared/Icons";
import { oneOnOneTiming, type OneOnOneTiming } from "../../lib/oneOnOneTiming";
import { OneOnOneTimingSection } from "./OneOnOneTimingSection";

type Props = {
  workspaceId: string;
  personId: string;
  timezone: string;
  /** Start of the brief: the previous 1:1, else 30 days before `until`. */
  since: string | null;
  until: string;
  /** Action items of the note being edited (excluded from carry-over). */
  currentNoteId: string | null;
  /** Task id → title, for the tasks improvement items point to. */
  taskNames: Record<string, string>;
  onAddToAgenda: (lines: string[]) => void;
  /** Timing figures once loaded, so the Scores tab can show them as evidence. */
  onTiming?: (timing: OneOnOneTiming | null) => void;
};

/**
 * What to talk about in a 1:1, built from recorded data only: blockers and
 * improvement focus from the personal report for the period since the last
 * 1:1, and open action items carried over from earlier 1:1s.
 */
export function OneOnOneBrief({ workspaceId, personId, timezone, since, until, currentNoteId, taskNames, onAddToAgenda, onTiming }: Props) {
  const { t, locale, calendarSystem } = useI18n();
  const [summary, setSummary] = useState<PersonalKpiPersonSummary | null>(null);
  const [carried, setCarried] = useState<FollowUpAction[]>([]);
  const [days, setDays] = useState<DayCounts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const periodStart = since ?? new Date(new Date(until).getTime() - 30 * 86_400_000).toISOString();

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      getPersonalKpiAnalysis(workspaceId, periodStart, until, "custom", personId, null, undefined, workingScheduleRequest()),
      listOneOnOneOpenItems(workspaceId, personId),
      getAvailabilityOverview(workspaceId, periodStart, until).catch(() => null),
    ])
      .then(([analysis, open, availability]) => {
        if (cancelled) return;
        setDays(availability?.people.find((row) => row.personId === personId)?.days ?? null);
        const person = analysis.people.find((row) => row.personId === personId) ?? null;
        setSummary(person);
        onTiming?.(person ? oneOnOneTiming(person) : null);
        setCarried(open.filter((item) => item.meetingNoteId !== currentNoteId));
        setError(null);
      })
      .catch((reason) => !cancelled && setError(formatCommandError(reason)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
    // onTiming is a setter from the editor; it does not change what is loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, personId, periodStart, until, currentNoteId]);

  const agendaLines = () => {
    const lines: string[] = [];
    for (const item of carried) lines.push(t(($) => $.meetingsPage.brief.carryLine, { title: item.title }));
    for (const blocker of summary?.blockers.slice(0, 5) ?? []) {
      lines.push(
        t(($) => $.meetingsPage.brief.blockerLine, {
          kind: translateValue(t, "analytics.personalReport.blockerKinds", blocker.kind),
          title: blocker.title,
        }),
      );
    }
    for (const item of summary?.improvements.filter((entry) => entry.kind === "improvement").slice(0, 3) ?? []) {
      lines.push(
        t(($) => $.meetingsPage.brief.focusLine, {
          focus: translateValue(t, "analytics.personalReport.improvementCodes", item.code),
        }),
      );
    }
    for (const item of summary?.improvements.filter((entry) => entry.kind === "strength").slice(0, 2) ?? []) {
      lines.push(
        t(($) => $.meetingsPage.brief.strengthLine, {
          strength: translateValue(t, "analytics.personalReport.improvementCodes", item.code),
        }),
      );
    }
    return lines;
  };

  return (
    <div className="mt-brief">
      <div className="mt-brief-head">
        <div>
          <p className="muted">
            {t(($) => $.meetingsPage.brief.period, {
              from: formatDateInWorkspaceTimezone(periodStart, timezone, locale, calendarSystem),
            })}
          </p>
        </div>
        <button
          type="button"
          className="sx-btn is-sm"
          disabled={loading || Boolean(error)}
          onClick={() => onAddToAgenda(agendaLines())}
        >
          <PlusIcon size={13} />
          <span>{t(($) => $.meetingsPage.brief.addToAgenda)}</span>
        </button>
      </div>

      {error && (
        <p className="sx-msg is-error" role="alert">
          <AlertCircleIcon size={15} />
          <span>{error}</span>
        </p>
      )}
      {loading && !error && <p className="muted">{t(($) => $.meetingsPage.brief.loading)}</p>}

      {!loading && !error && (
        <>
          {days && <AvailabilityLine days={days} t={t} />}
          {summary && (
            <dl className="mt-brief-stats">
              <div>
                <dt>{t(($) => $.meetingsPage.brief.completed)}</dt>
                <dd>{summary.completedCount}</dd>
              </div>
              <div>
                <dt>{t(($) => $.meetingsPage.brief.open)}</dt>
                <dd>{summary.openCount}</dd>
              </div>
              <div>
                <dt>{t(($) => $.meetingsPage.brief.recognitions)}</dt>
                <dd>{summary.recognitionCount}</dd>
              </div>
              <div>
                <dt>{t(($) => $.meetingsPage.brief.problems)}</dt>
                <dd>{summary.unresolvedProblemCount}</dd>
              </div>
            </dl>
          )}

          {summary && <OneOnOneTimingSection timing={oneOnOneTiming(summary)} t={t} />}

          <section className="mt-brief-section">
            <h5>{t(($) => $.meetingsPage.brief.carriedTitle, { count: carried.length })}</h5>
            {carried.length === 0 ? (
              <p className="muted">{t(($) => $.meetingsPage.brief.noCarried)}</p>
            ) : (
              <ul className="mt-brief-list">
                {carried.map((item) => (
                  <li key={item.id} dir="auto">
                    {item.title}
                    <small className="muted">
                      {" · "}
                      {formatDateInWorkspaceTimezone(item.dueAt, timezone, locale, calendarSystem)}
                    </small>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {summary ? (
            <>
              <PersonalBlockersPanel
                limit={3}
                blockers={summary.blockers}
                t={t}
                locale={locale}
                workspaceTimezone={timezone}
                calendarSystem={calendarSystem}
              />
              <PersonalImprovementsPanel limit={3} improvements={summary.improvements} taskNames={taskNames} t={t} locale={locale} />
            </>
          ) : (
            <p className="muted">{t(($) => $.meetingsPage.brief.noActivity)}</p>
          )}
        </>
      )}
    </div>
  );
}
