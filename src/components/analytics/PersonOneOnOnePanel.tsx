import { useEffect, useMemo, useState } from "react";
import type { FollowUpAction } from "../../lib/tauri";
import { listMeetingNotes, listOneOnOneOpenItems, oneOnOneOverview, type MeetingNote, type OneOnOneStatus } from "../../lib/tauri/meetings";
import { getOneOnOneScores, listCompetencies, type Competency, type CompetencyScore } from "../../lib/tauri/competencies";
import { competenciesForNote, isMisaligned, resolveCompetency, scoreGap } from "../../lib/competencies";
import { averageScore, orchestraItems } from "../../lib/scoreOrchestra";
import { formatDateInWorkspaceTimezone } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { ScoreOrchestra } from "../meetings/ScoreOrchestra";
import { MessageSquareIcon } from "../shared/Icons";

type Props = {
  workspaceId: string;
  personId: string;
  periodStart: string;
  periodEnd: string;
  timezone: string;
};

type Loaded = {
  status: OneOnOneStatus | null;
  notes: MeetingNote[];
  open: FollowUpAction[];
  competencies: Competency[];
  scores: CompetencyScore[];
  scoredAt: string | null;
};

/**
 * What the 1:1s say about the person: how recent the last 1:1 is against the
 * cadence, how many were held in the period, open agreed actions and the
 * latest competency scores. Read live, so a saved report shows today's 1:1
 * state; the heading says so.
 */
export function PersonOneOnOnePanel({ workspaceId, personId, periodStart, periodEnd, timezone }: Props) {
  const { t, locale, calendarSystem } = useI18n();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const p = ($: Parameters<Parameters<typeof t>[0]>[0]) => $.analytics.personalReport.oneOnOnes;
  const n = (value: number) => t(($) => p($).number, { value });
  const date = (iso: string) => formatDateInWorkspaceTimezone(iso, timezone, locale, calendarSystem, true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [overview, notes, open, competencies] = await Promise.all([
        oneOnOneOverview(workspaceId),
        listMeetingNotes(workspaceId, { personId, kind: "one_on_one" }),
        listOneOnOneOpenItems(workspaceId, personId),
        listCompetencies(workspaceId),
      ]);
      // The latest 1:1 held by the end of the period; its scores, or the
      // last scored one before it.
      const latest = notes
        .filter((note) => Date.parse(note.heldAt) <= Date.parse(periodEnd))
        .sort((a, b) => Date.parse(b.heldAt) - Date.parse(a.heldAt))[0];
      let scores: CompetencyScore[] = [];
      let scoredAt: string | null = null;
      if (latest) {
        const result = await getOneOnOneScores(workspaceId, latest.id);
        if (result.scores.length > 0) {
          scores = result.scores;
          scoredAt = latest.heldAt;
        } else if (result.previous.length > 0) {
          scores = result.previous;
          scoredAt = result.previousHeldAt;
        }
      }
      if (!cancelled) {
        setLoaded({
          status: overview.find((row) => row.personId === personId) ?? null,
          notes,
          open,
          competencies,
          scores,
          scoredAt,
        });
      }
    })().catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, personId, periodEnd]);

  const chart = useMemo(() => {
    if (!loaded || loaded.scores.length === 0) return [];
    const list = competenciesForNote(loaded.competencies, loaded.scores).map((item) => resolveCompetency(item, t));
    return orchestraItems(list, loaded.scores, (score) => isMisaligned(scoreGap(score)));
  }, [loaded, t]);

  if (failed) return <p className="error">{t(($) => p($).loadFailed)}</p>;
  if (!loaded) return <p className="muted pr-loading">{t(($) => p($).loading)}</p>;

  const { status, notes, open } = loaded;
  const [from, to] = [Date.parse(periodStart), Date.parse(periodEnd)];
  const inPeriod = notes.filter((note) => Date.parse(note.heldAt) >= from && Date.parse(note.heldAt) <= to).length;
  const now = Date.now();
  const overdueActions = open.filter((item) => Date.parse(item.dueAt) < now).length;
  const leadAverage = averageScore(chart.map((item) => item.lead));
  const gaps = chart.filter((item) => item.flagged).length;

  return (
    <section className="pr-section pr-oneonone" aria-labelledby={`pr-11-${personId}`}>
      <header className="pr-section-head">
        <h4 id={`pr-11-${personId}`}>
          <MessageSquareIcon size={15} />
          {t(($) => p($).title)}
        </h4>
        <span className="muted">{t(($) => p($).live)}</span>
      </header>

      <dl className="pr-facts">
        <div>
          <dt>{t(($) => p($).last)}</dt>
          <dd className={status?.overdue ? "is-warn" : undefined}>
            {status?.lastHeldAt ? date(status.lastHeldAt) : t(($) => p($).never)}
            {status?.overdue && <small>{t(($) => p($).overdue)}</small>}
          </dd>
        </div>
        <div>
          <dt>{t(($) => p($).cadence)}</dt>
          <dd>{status?.cadenceDays ? t(($) => p($).everyDays, { count: status.cadenceDays }) : t(($) => p($).noCadence)}</dd>
        </div>
        <div>
          <dt>{t(($) => p($).inPeriod)}</dt>
          <dd>{n(inPeriod)}</dd>
        </div>
        <div>
          <dt>{t(($) => p($).openActions)}</dt>
          <dd className={overdueActions > 0 ? "is-warn" : undefined}>
            {n(open.length)}
            {overdueActions > 0 && <small>{t(($) => p($).overdueActions, { count: overdueActions })}</small>}
          </dd>
        </div>
      </dl>

      {open.length > 0 && (
        <ul className="pr-actions">
          {open.slice(0, 5).map((item) => (
            <li key={item.id} className={Date.parse(item.dueAt) < now ? "is-overdue" : undefined}>
              <span className="pr-action-title">{item.title}</span>
              <span className="muted">{t(($) => p($).due, { date: date(item.dueAt) })}</span>
            </li>
          ))}
          {open.length > 5 && <li className="muted">{t(($) => p($).more, { count: open.length - 5 })}</li>}
        </ul>
      )}

      {chart.length > 0 && loaded.scoredAt ? (
        <div className="pr-competencies">
          <p className="pr-competencies-head">
            <strong>{t(($) => p($).scoresFrom, { date: date(loaded.scoredAt) })}</strong>
            <span className="muted">
              {t(($) => p($).scoresSummary, {
                average: leadAverage === null ? "—" : n(leadAverage),
                count: gaps,
              })}
            </span>
          </p>
          <ScoreOrchestra items={chart} />
        </div>
      ) : (
        <p className="muted">{t(($) => p($).noScores)}</p>
      )}
    </section>
  );
}
