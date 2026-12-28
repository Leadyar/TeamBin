import { Fragment, useRef, type ReactNode } from "react";
import { printWebview, type ReportSnapshot, type WeeklyReport, type WeeklyTask } from "../../lib/tauri";
import { formatList, translateValue, useI18n, type CalendarSystem } from "../../lib/i18n";
import { AlertIcon, CheckCircleIcon, ClockIcon, SparklesIcon, UsersIcon } from "../shared/Icons";
import { groupByLabel, groupByTeam, weeklyFormatters, weeklyReportMarkdown } from "./weeklyReportMarkdown";
import { WeeklyReportOverview } from "./WeeklyReportOverview";

type WeeklyReportViewProps = {
  snapshot: ReportSnapshot;
  report: WeeklyReport;
  workspaceTimezone: string;
  locale: string;
  calendarSystem: CalendarSystem;
  copiedNotice: string | null;
  onCopyMarkdown: (markdown: string) => void;
  onDownloadJson: (snapshot: ReportSnapshot) => void;
};

const SEVERITY_BADGE: Record<string, string> = { high: "danger", medium: "warning", low: "muted" };

/** A detail section, collapsed until opened so the overview stays first. */
function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <details className="weekly-section">
      <summary className="weekly-section-title">
        <span>{title}</span>
        {count !== undefined && <span className="weekly-section-count">{count}</span>}
      </summary>
      <div className="weekly-section-body">{children}</div>
    </details>
  );
}

/** A full-width row naming the group (a team) the rows below belong to. */
function GroupRow({ span, children }: { span: number; children: ReactNode }) {
  return (
    <tr className="weekly-table-group">
      <th colSpan={span} scope="colgroup">
        {children}
      </th>
    </tr>
  );
}

function Table({ headers, children }: { headers: string[]; children: ReactNode }) {
  return (
    <div className="table-scroll">
      <table className="weekly-table">
        <thead>
          <tr>
            {headers.map((header) => (
              <th key={header} scope="col">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function WeeklyReportView({
  snapshot,
  report,
  workspaceTimezone,
  locale,
  calendarSystem,
  copiedNotice,
  onCopyMarkdown,
  onDownloadJson,
}: WeeklyReportViewProps) {
  const { t } = useI18n();
  const context = { t, locale, workspaceTimezone, calendarSystem };
  const f = weeklyFormatters(context);
  const period = f.period(report.periodStart, report.periodEnd);
  const empty = <p className="muted kpi-empty-inline">{t(($) => $.analytics.weeklyReport.empty)}</p>;

  const notes = (task: WeeklyTask) => (
    <span className="weekly-task-notes">
      {task.onTime === true && <span className="badge success">{t(($) => $.analytics.weeklyReport.badges.onTime)}</span>}
      {task.onTime === false && <span className="badge warning">{t(($) => $.analytics.weeklyReport.badges.late)}</span>}
      {task.overdue && <span className="badge danger">{t(($) => $.analytics.weeklyReport.badges.overdue)}</span>}
      {task.postponementCount > 0 && (
        <span className="badge warning" title={task.postponementReasons.join(" · ") || undefined}>
          {t(($) => $.analytics.weeklyReport.badges.postponedTimes, { count: task.postponementCount })}
        </span>
      )}
      {task.openFlag && <span className="badge danger">{t(($) => $.analytics.weeklyReport.badges.openFlag)}</span>}
    </span>
  );

  const taskName = (task: WeeklyTask) => (
    <div className="weekly-task-name">
      <strong dir="auto">{task.name}</strong>
      {/* The first label is the group heading; the rest are shown here. */}
      {(task.jiraKeys.length > 0 || task.labels.length > 1) && (
        <small className="muted">{[...task.jiraKeys, ...task.labels.slice(1).map((label) => `#${label}`)].join(" · ")}</small>
      )}
    </div>
  );

  /** A task list split under its first labels, largest group first. */
  const byLabel = (tasks: WeeklyTask[], render: (grouped: WeeklyTask[]) => ReactNode) =>
    groupByLabel(tasks).map((group) => (
      <div key={group.label} className="weekly-subgroup">
        <h4>
          <span dir="auto">{f.label(group.label)}</span>
          <span className="weekly-section-count">{group.tasks.length}</span>
        </h4>
        {render(group.tasks)}
      </div>
    ));
  /** Rows under a heading row per team; old snapshots have no teams. */
  const byTeam = <T extends { teamId?: string | null; teamName?: string | null }>(
    rows: T[],
    span: number,
    render: (row: T) => ReactNode,
  ) =>
    report.teams === undefined
      ? rows.map(render)
      : groupByTeam(rows, report.teams).map((group) => (
          <Fragment key={group.teamId ?? ""}>
            <GroupRow span={span}>{f.team(group.name)}</GroupRow>
            {group.rows.map(render)}
          </Fragment>
        ));

  const root = useRef<HTMLDivElement>(null);
  /** Prints every section: closed details would be left out of the PDF. */
  async function printAll() {
    const closed = Array.from(root.current?.querySelectorAll("details:not([open])") ?? []);
    closed.forEach((section) => section.setAttribute("open", ""));
    try {
      await printWebview();
    } finally {
      closed.forEach((section) => section.removeAttribute("open"));
    }
  }

  return (
    <div className="weekly-report" ref={root}>
      {copiedNotice && <p className="notice">{copiedNotice}</p>}
      <div className="report-hero-banner">
        <div>
          <h3 className="weekly-report-title">{report.reportName}</h3>
          <p className="weekly-report-period">
            {period.start} – {period.end} ·{" "}
            {report.teamName
              ? t(($) => $.analytics.weeklyReport.teamScope, { team: report.teamName })
              : t(($) => $.analytics.weeklyReport.workspaceScope)}
          </p>
          <p className="muted weekly-report-meta">
            {t(($) => $.analytics.personalReport.measuredAt, { date: f.date(report.asOf) })}
          </p>
          {report.excludedCount > 0 && (
            <p className="muted weekly-report-meta">
              {t(($) => $.analytics.weeklyReport.filterNote, {
                count: report.excludedCount,
                importance: f.importance(report.minImportance),
              })}
            </p>
          )}
        </div>
        <div className="task-actions no-print">
          <button type="button" onClick={() => onCopyMarkdown(weeklyReportMarkdown(report, context))}>
            {t(($) => $.analytics.copyMarkdown)}
          </button>
          <button type="button" onClick={() => void printAll()}>
            {t(($) => $.analytics.printPdf)}
          </button>
          <button type="button" className="btn-ghost" onClick={() => onDownloadJson(snapshot)}>
            {t(($) => $.analytics.exportJson)}
          </button>
        </div>
      </div>

      <WeeklyReportOverview
        report={report}
        t={t}
        locale={locale}
        workspaceTimezone={workspaceTimezone}
        calendarSystem={calendarSystem}
      />

      <div className="weekly-details-head">
        <h3>{t(($) => $.analytics.weeklyReport.overview.details)}</h3>
        <p className="muted">{t(($) => $.analytics.weeklyReport.overview.detailsHint)}</p>
      </div>

      <Section title={t(($) => $.analytics.weeklyReport.sections.risks)} count={report.risks.length}>
        {report.risks.length === 0 ? (
          empty
        ) : (
          <ul className="personal-blocker-list">
            {report.risks.map((risk) => (
              <li key={`${risk.kind}-${risk.sourceId}`} className={`personal-blocker is-${risk.severity}`}>
                <div className="personal-blocker-head">
                  <span className={`badge ${SEVERITY_BADGE[risk.severity] ?? "muted"}`}>
                    {translateValue(t, "analytics.personalReport.severity", risk.severity)}
                  </span>
                  <strong>{translateValue(t, "analytics.personalReport.blockerKinds", risk.kind)}</strong>
                  <span className="personal-blocker-title" dir="auto">
                    {risk.title}
                  </span>
                </div>
                <p className="muted personal-blocker-meta">
                  <UsersIcon size={12} /> {f.riskOwner(risk)} · <ClockIcon size={12} />{" "}
                  {t(($) => $.analytics.weeklyReport.since, { date: f.date(risk.since) })} ({f.minutes(risk.ageMinutes)})
                </p>
                {risk.detail && (
                  <p className="personal-blocker-detail" dir="auto">
                    {risk.detail}
                  </p>
                )}
                {risk.reasons.length > 0 && (
                  <p className="muted personal-blocker-detail" dir="auto">
                    {t(($) => $.analytics.weeklyReport.reasons, {
                      reasons: formatList(locale, risk.reasons, "conjunction"),
                    })}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title={t(($) => $.analytics.weeklyReport.sections.delivered)} count={report.delivered.length}>
        {report.delivered.length === 0 ? (
          empty
        ) : (
          <>
            {report.deliveredByEpic.some((group) => group.key) && (
              <div className="weekly-group-row">
                {report.deliveredByEpic.map((group) => (
                  <span key={`epic-${group.key}`} className="pill pill-info">
                    {group.key || t(($) => $.analytics.weeklyReport.noEpic)}: {group.count}
                  </span>
                ))}
              </div>
            )}
            {byLabel(report.delivered, (tasks) => (
              <Table
                headers={[
                  t(($) => $.analytics.weeklyReport.columns.task),
                  t(($) => $.analytics.weeklyReport.columns.owner),
                  t(($) => $.analytics.weeklyReport.columns.importance),
                  t(($) => $.analytics.weeklyReport.columns.completed),
                  t(($) => $.analytics.weeklyReport.columns.cycle),
                  t(($) => $.analytics.weeklyReport.columns.review),
                ]}
              >
                {tasks.map((task) => (
                  <tr key={task.taskId}>
                    <td>
                      {taskName(task)}
                      {notes(task)}
                    </td>
                    <td>{f.owners(task.assigneeNames)}</td>
                    <td>{f.importance(task.importance)}</td>
                    <td>{f.date(task.completedAt)}</td>
                    <td>{f.minutes(task.cycleMinutes)}</td>
                    <td>
                      {task.latestReviewOutcome ? f.outcome(task.latestReviewOutcome) : "—"}
                      {task.averageRating !== null && ` · ${task.averageRating.toFixed(1)}/5`}
                    </td>
                  </tr>
                ))}
              </Table>
            ))}
          </>
        )}
      </Section>

      <Section title={t(($) => $.analytics.weeklyReport.sections.current)} count={report.currentWork.length}>
        {report.currentWork.length === 0
          ? empty
          : byLabel(report.currentWork, (tasks) => (
              <Table
                headers={[
                  t(($) => $.analytics.weeklyReport.columns.task),
                  t(($) => $.analytics.weeklyReport.columns.owner),
                  t(($) => $.analytics.weeklyReport.columns.due),
                  t(($) => $.analytics.weeklyReport.columns.status),
                ]}
              >
                {tasks.map((task) => (
                  <tr key={task.taskId}>
                    <td>
                      {taskName(task)}
                      {notes(task)}
                    </td>
                    <td>{f.owners(task.assigneeNames)}</td>
                    <td>{f.date(task.dueAt)}</td>
                    <td>
                      {f.status(task.status)}
                      <small className="muted">
                        {" "}
                        {t(($) => $.analytics.weeklyReport.since, { date: f.date(task.statusSince) })}
                      </small>
                    </td>
                  </tr>
                ))}
              </Table>
            ))}
        {report.currentByPerson.length > 0 && (
          <div className="weekly-subgroup">
            <h4>{t(($) => $.analytics.weeklyReport.sections.byPerson)}</h4>
            <Table
              headers={[
                t(($) => $.analytics.weeklyReport.columns.person),
                t(($) => $.analytics.weeklyReport.stats.pending),
                t(($) => $.analytics.weeklyReport.stats.inProgress),
                t(($) => $.analytics.weeklyReport.stats.readyForQa),
                t(($) => $.analytics.weeklyReport.stats.readyForDeploy),
                t(($) => $.analytics.weeklyReport.stats.blocked),
                t(($) => $.analytics.weeklyReport.columns.overdue),
              ]}
            >
              {byTeam(report.currentByPerson, 7, (person) => (
                <tr key={person.personId}>
                  <td>{person.name}</td>
                  <td>{person.pending}</td>
                  <td>{person.inProgress}</td>
                  <td>{person.readyForQa ?? 0}</td>
                  <td>{person.readyForDeploy}</td>
                  <td>{person.blocked ?? 0}</td>
                  <td>{person.overdue}</td>
                </tr>
              ))}
            </Table>
          </div>
        )}
      </Section>

      <Section title={t(($) => $.analytics.weeklyReport.sections.slipped)} count={report.slipped.length}>
        {report.slipped.length === 0
          ? empty
          : byLabel(report.slipped, (tasks) => (
          <Table
            headers={[
              t(($) => $.analytics.weeklyReport.columns.task),
              t(($) => $.analytics.weeklyReport.columns.owner),
              t(($) => $.analytics.weeklyReport.columns.commitment),
              t(($) => $.analytics.weeklyReport.columns.slip),
            ]}
          >
            {tasks.map((task) => (
              <tr key={task.taskId}>
                <td>
                  {taskName(task)}
                  {notes(task)}
                  {task.postponementReasons.length > 0 && (
                    <small className="muted" dir="auto">
                      {t(($) => $.analytics.weeklyReport.reasons, {
                        reasons: formatList(locale, task.postponementReasons, "conjunction"),
                      })}
                    </small>
                  )}
                </td>
                <td>{f.owners(task.assigneeNames)}</td>
                <td>
                  {f.date(task.commitmentAt)}
                  {task.effectiveCommitmentAt && (
                    <small className="muted"> · {t(($) => $.availability.movedTo, { date: f.date(task.effectiveCommitmentAt) })}</small>
                  )}
                </td>
                <td>{task.slipMinutes !== null && task.slipMinutes > 0 ? f.minutes(task.slipMinutes) : "—"}</td>
              </tr>
            ))}
          </Table>
          ))}
      </Section>

      <Section title={t(($) => $.analytics.weeklyReport.sections.nextWeek)} count={report.nextWeek.length}>
        {report.nextWeek.length === 0
          ? empty
          : byLabel(report.nextWeek, (tasks) => (
          <Table
            headers={[
              t(($) => $.analytics.weeklyReport.columns.task),
              t(($) => $.analytics.weeklyReport.columns.owner),
              t(($) => $.analytics.weeklyReport.columns.due),
              t(($) => $.analytics.weeklyReport.columns.status),
            ]}
          >
            {tasks.map((task) => (
              <tr key={task.taskId}>
                <td>{taskName(task)}</td>
                <td>{f.owners(task.assigneeNames)}</td>
                <td>{f.date(task.dueAt)}</td>
                <td>{f.status(task.status)}</td>
              </tr>
            ))}
          </Table>
          ))}
      </Section>

      <Section title={t(($) => $.analytics.weeklyReport.sections.reviews)} count={report.reviews.length}>
        {report.reviews.length === 0 ? (
          empty
        ) : (
          <Table
            headers={[
              t(($) => $.analytics.weeklyReport.columns.task),
              t(($) => $.analytics.weeklyReport.columns.reviewer),
              t(($) => $.analytics.weeklyReport.columns.outcome),
              t(($) => $.analytics.weeklyReport.columns.rating),
              t(($) => $.analytics.weeklyReport.columns.notes),
            ]}
          >
            {report.reviews.map((review) => (
              <tr key={review.reviewId}>
                <td>
                  <strong dir="auto">{review.taskName}</strong>
                  <small className="muted">{f.owners(review.assigneeNames)}</small>
                </td>
                <td>{review.reviewerName ?? "—"}</td>
                <td>
                  {f.outcome(review.outcome)}
                  {(review.issueFlag || review.outcome === "needs_follow_up") && (
                    <span className={`badge ${review.resolvedAt ? "success" : "danger"}`}>
                      {review.resolvedAt
                        ? t(($) => $.analytics.weeklyReport.badges.resolved)
                        : t(($) => $.analytics.weeklyReport.badges.openFlag)}
                    </span>
                  )}
                </td>
                <td>{review.rating === null ? "—" : `${review.rating}/5`}</td>
                <td dir="auto">{review.notes || "—"}</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      <Section title={t(($) => $.analytics.weeklyReport.sections.followUps)} count={report.followUps.length}>
        {report.followUps.length === 0 ? (
          empty
        ) : (
          <Table
            headers={[
              t(($) => $.analytics.weeklyReport.columns.task),
              t(($) => $.analytics.weeklyReport.columns.owner),
              t(($) => $.analytics.weeklyReport.columns.due),
              t(($) => $.analytics.weeklyReport.columns.status),
              t(($) => $.analytics.weeklyReport.columns.latestUpdate),
            ]}
          >
            {report.followUps.map((item) => (
              <tr key={item.id}>
                <td>
                  <strong dir="auto">{item.title}</strong>
                  {item.taskName && <small className="muted">{item.taskName}</small>}
                </td>
                <td>{item.assigneeName ?? t(($) => $.analytics.weeklyReport.selfOwner)}</td>
                <td>{f.date(item.dueAt)}</td>
                <td>
                  {translateValue(t, "analytics.weeklyReport.followUpStatus", item.status)}
                  {item.overdue && <span className="badge danger">{t(($) => $.analytics.weeklyReport.badges.overdue)}</span>}
                  {item.closedInPeriod && (
                    <span className="badge success">{t(($) => $.analytics.weeklyReport.badges.closedInPeriod)}</span>
                  )}
                </td>
                <td dir="auto">{item.latestUpdate ?? "—"}</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      {(report.problems.length > 0 || report.recognitions.length > 0) && (
        <>
          <Section title={t(($) => $.analytics.weeklyReport.sections.problems)} count={report.problems.length}>
            {report.problems.length === 0 ? (
              empty
            ) : (
              <ul className="compact-list">
                {report.problems.map((problem) => (
                  <li key={problem.id}>
                    <AlertIcon size={13} /> <strong dir="auto">{problem.title}</strong>{" "}
                    <span className={`badge ${problem.resolved ? "success" : "warning"}`}>
                      {problem.resolved
                        ? t(($) => $.analytics.weeklyReport.badges.resolved)
                        : t(($) => $.analytics.weeklyReport.badges.open)}
                    </span>
                    <small className="muted"> {f.owners(problem.subjectNames)}</small>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section title={t(($) => $.analytics.weeklyReport.sections.recognitions)} count={report.recognitions.length}>
            {report.recognitions.length === 0 ? (
              empty
            ) : (
              <ul className="compact-list">
                {report.recognitions.map((item) => (
                  <li key={item.id}>
                    <SparklesIcon size={13} /> <strong dir="auto">{item.title}</strong>
                    <small className="muted"> {f.owners(item.subjectNames)}</small>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      )}

      <Section title={t(($) => $.analytics.weeklyReport.sections.team)} count={report.team.length}>
        {report.team.length === 0 ? (
          empty
        ) : (
          <Table
            headers={[
              t(($) => $.analytics.weeklyReport.columns.person),
              t(($) => $.analytics.weeklyReport.columns.assigned),
              t(($) => $.analytics.weeklyReport.columns.completed),
              t(($) => $.analytics.weeklyReport.columns.onTime),
              t(($) => $.analytics.weeklyReport.columns.carriedOver),
              t(($) => $.analytics.weeklyReport.columns.wip),
              t(($) => $.analytics.weeklyReport.columns.overdue),
              t(($) => $.analytics.weeklyReport.columns.blockers),
              t(($) => $.analytics.weeklyReport.columns.score),
            ]}
          >
            {byTeam(report.team, 9, (row) => (
              <tr key={row.personId}>
                <td>{row.name}</td>
                <td>{row.assigned}</td>
                <td>{row.completed}</td>
                <td>{row.onTimeSample > 0 ? `${row.onTime}/${row.onTimeSample}` : "—"}</td>
                <td>{row.carriedOver}</td>
                <td>{row.wip}</td>
                <td>{row.overdue}</td>
                <td>
                  {row.blockers}
                  {row.highBlockers > 0 && (
                    <span className="badge danger">
                      {t(($) => $.analytics.weeklyReport.stats.highBlockers, { count: row.highBlockers })}
                    </span>
                  )}
                </td>
                <td>
                  {row.overallScore === null ? "—" : Math.round(row.overallScore)}
                  {row.overallScore !== null && (
                    <small className="muted">
                      {" "}
                      {translateValue(t, "analytics.personalReport.confidence", row.overallConfidence)}
                    </small>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      {report.kpis.length > 0 && (
        <Section title={t(($) => $.analytics.weeklyReport.sections.kpis)} count={report.kpis.length}>
          <ul className="compact-list">
            {report.kpis.map((kpi) => {
              const value = kpi.value as { value?: number; unit?: string } | null;
              return (
                <li key={kpi.key}>
                  <CheckCircleIcon size={13} /> <strong>{kpi.name}</strong>:{" "}
                  {typeof value?.value === "number"
                    ? value.unit === "ratio"
                      ? `${Math.round(value.value * 100)}%`
                      : value.value
                    : "—"}
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      <Section title={t(($) => $.analytics.weeklyReport.sections.methodology)}>
        <ul className="personal-kpi-methodology">
          {report.methodology.map((key) => (
            <li key={key}>{translateValue(t, "analytics.weeklyReport.methodology", key)}</li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
