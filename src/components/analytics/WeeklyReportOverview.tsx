/**
 * The first view of a weekly report: aggregates only, always in the same
 * order (output, output by team, inputs and outputs by date range, work by
 * label, work in flight, health, people by team), so readers find each
 * figure in the same place every week. Details live in the collapsible
 * sections below it.
 */
import type { ReactNode } from "react";
import type { WeeklyReport } from "../../lib/tauri";
import { translateValue, type CalendarSystem, type Translate } from "../../lib/i18n";
import { groupByTeam, weeklyFormatters } from "./weeklyReportMarkdown";

type OverviewProps = {
  report: WeeklyReport;
  t: Translate;
  locale: string;
  workspaceTimezone: string;
  calendarSystem: CalendarSystem;
};

type Tile = { key: string; label: string; value: ReactNode; sub?: string; tone?: "good" | "warn" | "bad" };

function TileGrid({ tiles }: { tiles: Tile[] }) {
  return (
    <div className="weekly-tiles">
      {tiles.map((tile) => (
        <div key={tile.key} className={`weekly-tile${tile.tone ? ` is-${tile.tone}` : ""}`}>
          <span className="weekly-tile-label">{tile.label}</span>
          <strong className="weekly-tile-value">{tile.value}</strong>
          {tile.sub && <small className="weekly-tile-sub">{tile.sub}</small>}
        </div>
      ))}
    </div>
  );
}

type Cell = { value: ReactNode; tone?: "warn" | "bad" };
type Row = { key: string; name: ReactNode; cells: Cell[] };

/**
 * A table that stays a table on wide screens and becomes one card per row
 * on phones, each value under its column name (`data-label`).
 */
function RowTable({ headers, groups }: { headers: string[]; groups: { key: string; head?: ReactNode; rows: Row[] }[] }) {
  const [nameHeader, ...valueHeaders] = headers;
  return (
    <div className="weekly-rows" role="table" style={{ "--cols": valueHeaders.length } as React.CSSProperties}>
      <div className="weekly-row is-head" role="row">
        <span role="columnheader">{nameHeader}</span>
        {valueHeaders.map((header) => (
          <span key={header} role="columnheader">
            {header}
          </span>
        ))}
      </div>
      {groups.map((group) => (
        <div key={group.key} role="rowgroup" className="weekly-row-group">
          {group.head && (
            <div className="weekly-row-group-head" role="row">
              <span role="rowheader">{group.head}</span>
            </div>
          )}
          {group.rows.map((row) => (
            <div key={row.key} className="weekly-row" role="row">
              <span role="cell" className="weekly-row-name" dir="auto">
                {row.name}
              </span>
              {row.cells.map((cell, index) => (
                <span
                  key={valueHeaders[index]}
                  role="cell"
                  className={cell.tone ? `is-${cell.tone}` : undefined}
                  data-label={valueHeaders[index]}
                >
                  {cell.value}
                </span>
              ))}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function Block({
  title,
  aside,
  wide,
  children,
}: {
  title: string;
  aside?: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={`weekly-block${wide ? " is-wide" : ""}`}>
      <header className="weekly-block-head">
        <h3>{title}</h3>
        {aside}
      </header>
      {children}
    </section>
  );
}

const warnIf = (value: number): Cell => ({ value, tone: value > 0 ? "warn" : undefined });

export function WeeklyReportOverview({ report, t, locale, workspaceTimezone, calendarSystem }: OverviewProps) {
  const f = weeklyFormatters({ t, locale, workspaceTimezone, calendarSystem });
  const s = report.summary;
  const flow = report.flow;
  const o = ($: Parameters<Parameters<Translate>[0]>[0]) => $.analytics.weeklyReport.overview;
  const st = ($: Parameters<Parameters<Translate>[0]>[0]) => $.analytics.weeklyReport.stats;
  const col = ($: Parameters<Parameters<Translate>[0]>[0]) => $.analytics.weeklyReport.columns;
  const percent = f.percent;
  const blockerCell = (blockers: number, high: number): Cell => ({
    value: blockers,
    tone: high > 0 ? "bad" : blockers > 0 ? "warn" : undefined,
  });

  const output: Tile[] = [
    {
      key: "delivered",
      label: t(($) => st($).delivered),
      value: s.deliveredCount,
      sub: t(($) => st($).points, { count: s.deliveredPoints }),
      tone: "good",
    },
    {
      key: "onTime",
      label: t(($) => st($).onTime),
      value: percent(s.onTimeCount, s.onTimeSample),
      sub: s.onTimeSample > 0 ? t(($) => o($).onTimeSub, { hit: s.onTimeCount, total: s.onTimeSample }) : undefined,
    },
    {
      key: "cycle",
      label: t(($) => st($).cycleMedian),
      value: f.minutes(s.cycleTimeMedianMinutes),
      sub:
        s.cycleTimeP85Minutes === null ? undefined : t(($) => o($).cycleSub, { value: f.minutes(s.cycleTimeP85Minutes) }),
    },
    {
      key: "firstPass",
      label: t(($) => st($).firstPass),
      value: percent(s.firstPassCount, s.firstPassSample),
      sub: t(($) => o($).reviewsSub, { count: s.reviewCount }),
    },
  ];

  const inFlight: Tile[] = [
    { key: "pending", label: t(($) => st($).pending), value: s.pendingCount },
    { key: "inProgress", label: t(($) => st($).inProgress), value: s.inProgressCount },
    { key: "qa", label: t(($) => st($).readyForQa), value: s.readyForQaCount ?? 0 },
    { key: "ready", label: t(($) => st($).readyForDeploy), value: s.readyForDeployCount },
    { key: "blocked", label: t(($) => st($).blocked), value: s.blockedCount ?? 0 },
    {
      key: "overdue",
      label: t(($) => st($).overdue),
      value: s.overdueCount,
      sub: t(($) => o($).carriedSub, { count: s.carriedOverCount }),
      tone: s.overdueCount > 0 ? "warn" : undefined,
    },
  ];

  // Older saved reports have no stage times.
  const stages: Tile[] = (s.stages ?? []).map((stage) => ({
    key: stage.stage,
    label: t(($) => $.analytics.stages[stage.stage]),
    value: stage.medianMinutes === null ? t(($) => $.analytics.stageNotMeasured) : f.minutes(stage.medianMinutes),
    sub: stage.medianMinutes === null ? undefined : f.withinLimit(stage),
  }));

  const health: Tile[] = [
    {
      key: "blockers",
      label: t(($) => st($).blockers),
      value: s.blockerCount,
      sub: t(($) => st($).highBlockers, { count: s.highBlockerCount }),
      tone: s.highBlockerCount > 0 ? "bad" : s.blockerCount > 0 ? "warn" : undefined,
    },
    {
      key: "flags",
      label: t(($) => st($).openFlags),
      value: s.openFlagCount,
      tone: s.openFlagCount > 0 ? "warn" : undefined,
    },
    {
      key: "followUps",
      label: t(($) => st($).followUpsOverdue),
      value: s.followUpsOverdue,
      sub: t(($) => o($).openSub, { count: s.followUpsOpen }),
      tone: s.followUpsOverdue > 0 ? "warn" : undefined,
    },
    {
      key: "problems",
      label: t(($) => st($).problemsOpen),
      value: s.problemsOpen,
      sub: t(($) => o($).problemsSub, { created: s.problemsNew, resolved: s.problemsResolved }),
      tone: s.problemsOpen > 0 ? "warn" : undefined,
    },
  ];

  const maxBar = flow ? Math.max(1, ...flow.buckets.flatMap((b) => [b.created, b.delivered])) : 1;
  const openChange = flow ? flow.totals.openAtEnd - flow.openAtStart : 0;

  return (
    <div className="weekly-overview">
      <Block title={t(($) => o($).output)} wide>
        <TileGrid tiles={output} />
      </Block>

      {report.teams && (
        <Block title={t(($) => o($).byTeam)} wide>
          {report.teams.length === 0 ? (
            <p className="muted weekly-empty">{t(($) => o($).noTeams)}</p>
          ) : (
            <RowTable
              headers={[
                t(($) => o($).teamColumn),
                t(($) => o($).peopleColumn),
                t(($) => col($).completed),
                t(($) => col($).onTime),
                t(($) => o($).inFlightColumn),
                t(($) => col($).overdue),
                t(($) => col($).blockers),
              ]}
              groups={[
                {
                  key: "teams",
                  rows: report.teams.map((team) => ({
                    key: team.teamId ?? "",
                    name: f.team(team.name),
                    cells: [
                      { value: team.people },
                      { value: team.delivered },
                      { value: percent(team.onTime, team.onTimeSample) },
                      { value: team.inFlight },
                      warnIf(team.overdue),
                      blockerCell(team.blockers, team.highBlockers),
                    ],
                  })),
                },
              ]}
            />
          )}
        </Block>
      )}

      <Block
        wide
        title={t(($) => o($).flow)}
        aside={
          flow && (
            <span className="pill pill-subtle">
              {translateValue(t, "analytics.weeklyReport.overview.granularity", flow.granularity)}
            </span>
          )
        }
      >
        {!flow ? (
          <p className="muted weekly-empty">{t(($) => o($).noFlow)}</p>
        ) : (
          <>
            <div className="weekly-io">
              <div className="weekly-io-col is-in">
                <h4>{t(($) => o($).inputs)}</h4>
                <dl>
                  <dt>{t(($) => o($).newTasks)}</dt>
                  <dd>{flow.totals.created}</dd>
                  <dt>{t(($) => o($).followUpsOpened)}</dt>
                  <dd>{flow.totals.followUpsOpened}</dd>
                  <dt>{t(($) => o($).problemsRaised)}</dt>
                  <dd>{flow.totals.problemsRaised}</dd>
                </dl>
              </div>
              <div className="weekly-io-col is-out">
                <h4>{t(($) => o($).outputs)}</h4>
                <dl>
                  <dt>{t(($) => o($).delivered)}</dt>
                  <dd>{flow.totals.delivered}</dd>
                  <dt>{t(($) => o($).cancelled)}</dt>
                  <dd>{flow.totals.cancelled}</dd>
                  <dt>{t(($) => o($).followUpsClosed)}</dt>
                  <dd>{flow.totals.followUpsClosed}</dd>
                  <dt>{t(($) => o($).problemsResolved)}</dt>
                  <dd>{flow.totals.problemsResolved}</dd>
                  <dt>{t(($) => o($).reviewsWritten)}</dt>
                  <dd>{flow.totals.reviews}</dd>
                </dl>
              </div>
              <div className="weekly-io-col is-backlog">
                <h4>{t(($) => o($).openTasks)}</h4>
                <strong className="weekly-io-backlog">
                  {t(($) => o($).openChange, { start: flow.openAtStart, end: flow.totals.openAtEnd })}
                </strong>
                <span className={`weekly-io-delta ${openChange > 0 ? "is-up" : openChange < 0 ? "is-down" : ""}`}>
                  {openChange > 0 ? `+${openChange}` : openChange}
                </span>
              </div>
            </div>

            <h4 className="weekly-subhead">{t(($) => o($).byRange)}</h4>
            <div className="weekly-legend" aria-hidden="true">
              <span className="weekly-legend-in">{t(($) => o($).newTasks)}</span>
              <span className="weekly-legend-out">{t(($) => o($).delivered)}</span>
            </div>
            <ol className="weekly-ranges">
              {flow.buckets.map((bucket) => {
                const label = f.range(bucket);
                return (
                  <li
                    key={bucket.start}
                    className={`weekly-range${bucket.complete ? "" : " is-ongoing"}`}
                    aria-label={t(($) => o($).rangeAria, {
                      range: label,
                      created: bucket.created,
                      delivered: bucket.delivered,
                      open: bucket.openAtEnd,
                    })}
                  >
                    <span className="weekly-range-label">
                      {label}
                      {!bucket.complete && <small>{t(($) => o($).rangeOngoing)}</small>}
                    </span>
                    <span className="weekly-range-bars" aria-hidden="true">
                      <span className="weekly-bar is-in" style={{ width: `${(bucket.created / maxBar) * 100}%` }}>
                        <b>{bucket.created}</b>
                      </span>
                      <span className="weekly-bar is-out" style={{ width: `${(bucket.delivered / maxBar) * 100}%` }}>
                        <b>{bucket.delivered}</b>
                      </span>
                    </span>
                    <span className="weekly-range-open" aria-hidden="true">
                      {t(($) => o($).rangeOpen, { count: bucket.openAtEnd })}
                    </span>
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </Block>

      {report.labels && (
        <Block title={t(($) => o($).byLabel)} wide>
          {report.labels.length === 0 ? (
            <p className="muted weekly-empty">{t(($) => o($).noLabels)}</p>
          ) : (
            <RowTable
              headers={[
                t(($) => o($).labelColumn),
                t(($) => o($).newTasks),
                t(($) => col($).completed),
                t(($) => o($).cancelled),
                t(($) => o($).inFlightColumn),
                t(($) => col($).overdue),
              ]}
              groups={[
                {
                  key: "labels",
                  rows: report.labels.map((row) => ({
                    key: row.label,
                    name: f.label(row.label),
                    cells: [
                      { value: row.created },
                      { value: row.delivered },
                      { value: row.cancelled },
                      { value: row.inFlight },
                      warnIf(row.overdue),
                    ],
                  })),
                },
              ]}
            />
          )}
        </Block>
      )}

      <Block title={t(($) => o($).inFlight)}>
        <TileGrid tiles={inFlight} />
      </Block>

      <Block title={t(($) => o($).health)}>
        <TileGrid tiles={health} />
      </Block>

      {stages.length > 0 && (
        <Block title={t(($) => o($).stages)} wide>
          <TileGrid tiles={stages} />
        </Block>
      )}

      <Block title={t(($) => o($).team)} wide>
        {report.team.length === 0 ? (
          <p className="muted weekly-empty">{t(($) => o($).noPeople)}</p>
        ) : (
          <RowTable
            headers={[
              t(($) => col($).person),
              t(($) => col($).completed),
              t(($) => col($).onTime),
              t(($) => col($).wip),
              t(($) => col($).overdue),
              t(($) => col($).blockers),
            ]}
            groups={groupByTeam(report.team, report.teams).map((group) => ({
              key: group.teamId ?? "",
              // Old snapshots carry no teams: one group without a heading.
              head:
                report.teams === undefined ? undefined : (
                  <>
                    <strong dir="auto">{f.team(group.name)}</strong>
                    <small className="muted">{t(($) => o($).teamMembers, { count: group.rows.length })}</small>
                  </>
                ),
              rows: group.rows.map((row) => ({
                key: row.personId,
                name: row.name,
                cells: [
                  { value: row.completed },
                  { value: percent(row.onTime, row.onTimeSample) },
                  { value: row.wip },
                  warnIf(row.overdue),
                  blockerCell(row.blockers, row.highBlockers),
                ],
              })),
            }))}
          />
        )}
      </Block>
    </div>
  );
}
