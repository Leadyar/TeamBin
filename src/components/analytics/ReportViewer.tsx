import {
  printWebview,
  type ImportanceLevel,
  type OutcomeVisibility,
  type PersonEffectivenessSummary,
  type ReportSnapshot,
} from "../../lib/tauri";
import {
  addDaysToDateKey,
  dateKeyInTimezone,
  formatDayHeading,
  formatInWorkspaceTimezone,
} from "../../lib/format";
import { useI18n, type CalendarSystem, translateValue } from "../../lib/i18n";
import { ImportanceBadge, VisibilityBadge } from "../shared/Badges";
import {
  AlertIcon,
  BarChartIcon,
  CheckCircleIcon,
  ClockIcon,
  EyeIcon,
  SparklesIcon,
} from "../shared/Icons";

export type ParsedValue = { value: number; unit: string };
export type ParsedCalc = {
  metricType: string;
  numerator: number;
  denominator: number;
  periodStart: string;
  periodEnd: string;
  source: string;
};
export type ParsedReport = {
  reportName: string;
  periodStart: string;
  periodEnd: string;
  source: string;
  minImportance?: ImportanceLevel;
  includeNonObservable?: boolean;
  excludedLowCount?: number;
  markdownSummary?: string;
  kpis: Array<{
    key: string;
    name: string;
    description: string;
    value: ParsedValue;
    calculation: ParsedCalc;
  }>;
  deliveries?: Array<{
    taskId: string;
    name: string;
    assigneeName: string | null;
    importance: ImportanceLevel;
    outcomeVisibility: OutcomeVisibility;
    dueAt?: string;
    originalDueAt?: string;
    verificationStatus: string;
    postponed: boolean;
  }>;
  problems?: Array<{
    id: string;
    title: string;
    detail: string;
    importance: ImportanceLevel;
    subjectName: string | null;
    resolved: boolean;
  }>;
  recognitions?: Array<{
    id: string;
    title: string;
    detail: string;
    importance: ImportanceLevel;
    subjectName: string | null;
  }>;
  postponedItems?: Array<{
    taskId: string;
    name: string;
    previousDueAt: string;
    newDueAt: string;
    reason: string | null;
  }>;
  teamHighlights?: PersonEffectivenessSummary[];
};

export interface ReportViewerProps {
  activeReport: ReportSnapshot | null;
  activeReportData: ParsedReport | null;
  workspaceTimezone: string;
  locale: string;
  calendarSystem: CalendarSystem;
  copiedNotice: string | null;
  onCopyMarkdown: (reportData: ParsedReport) => void;
  onDownloadJson: (report: ReportSnapshot) => void;
}

export function ReportViewer({
  activeReport,
  activeReportData,
  workspaceTimezone,
  locale,
  calendarSystem,
  copiedNotice,
  onCopyMarkdown,
  onDownloadJson,
}: ReportViewerProps) {
  const { t } = useI18n();

  return (
            <div className="subcard printable-report">
              {copiedNotice && <p className="notice spaced-bottom">{copiedNotice}</p>}
              {activeReport && activeReportData ? (() => {
                const deliveries = activeReportData.deliveries ?? [];
                const reviewedCount = deliveries.filter((d) => d.verificationStatus === "approved").length;
                const reviewedRate =
                  deliveries.length > 0 ? Math.round((reviewedCount / deliveries.length) * 100) : 0;
                const problems = activeReportData.problems ?? [];
                const openProblemsCount = problems.filter((p) => !p.resolved).length;
                const recognitions = activeReportData.recognitions ?? [];
                const postponedItems = activeReportData.postponedItems ?? [];
                const teamHighlights = activeReportData.teamHighlights ?? [];

                // Build 7-day cadence buckets anchored from period end backward (6 days prior..end)
                const endDayKey = dateKeyInTimezone(activeReportData.periodEnd, workspaceTimezone);
                const rhythmKeys = Array.from({ length: 7 }, (_, i) =>
                  addDaysToDateKey(endDayKey, i - 6),
                );
                const rhythmCounts = new Map<string, number>();
                for (const d of deliveries) {
                  const key = d.dueAt ? dateKeyInTimezone(d.dueAt, workspaceTimezone) : endDayKey;
                  rhythmCounts.set(key, (rhythmCounts.get(key) ?? 0) + 1);
                }
                const rhythmPoints = rhythmKeys.map((key) => ({
                  key,
                  label: formatDayHeading(key, locale, calendarSystem).split(" ")[0],
                  fullLabel: formatDayHeading(key, locale, calendarSystem),
                  count: rhythmCounts.get(key) ?? 0,
                }));
                const peakDayCount = Math.max(1, ...rhythmPoints.map((p) => p.count));

                // Priority mix donut data
                const importanceLevels: ImportanceLevel[] = ["critical", "high", "medium", "low"];
                const importanceColors: Record<ImportanceLevel, string> = {
                  critical: "var(--critical)",
                  high: "var(--high)",
                  medium: "var(--priority-medium)",
                  low: "var(--border-strong)",
                };
                const priorityCounts = importanceLevels.map((level) => ({
                  level,
                  count: deliveries.filter((d) => d.importance === level).length,
                  color: importanceColors[level],
                }));
                const deliveryTotal = Math.max(1, deliveries.length);
                const donutRadius = 42;
                const donutCirc = 2 * Math.PI * donutRadius;
                let cumulativeFraction = 0;

                const deliverableCount = deliveries.filter((d) => d.outcomeVisibility === "observable").length;
                const coordinationCount = deliveries.length - deliverableCount;

                const kpiAccents = [
                  { color: "var(--accent)", Icon: BarChartIcon },
                  { color: "var(--success)", Icon: CheckCircleIcon },
                  { color: "var(--high)", Icon: ClockIcon },
                  { color: "var(--critical)", Icon: AlertIcon },
                ];

                return (
                  <div className="stack-gap">
                    <div className="report-hero-banner">
                      <div>
                        <p className="eyebrow">{t(($) => $.analytics.eyebrowReports)}</p>
                        <h3 style={{ fontSize: "1.22rem", margin: "0.2rem 0 0.35rem" }}>
                          {activeReport.name}
                        </h3>
                        <p className="muted" style={{ margin: 0 }}>
                          {formatInWorkspaceTimezone(
                            activeReport.periodStart,
                            workspaceTimezone,
                            locale,
                            calendarSystem,
                          )}{" "}
                          –{" "}
                          {formatInWorkspaceTimezone(
                            activeReport.periodEnd,
                            workspaceTimezone,
                            locale,
                            calendarSystem,
                          )}
                          {activeReportData.minImportance && (
                            <>
                              {" · "}
                              <strong>{translateValue(t, "badges.importance", activeReportData.minImportance)}+</strong>
                            </>
                          )}
                          {typeof activeReportData.excludedLowCount === "number" &&
                            activeReportData.excludedLowCount > 0 && (
                              <> · -{activeReportData.excludedLowCount} ({t(($) => $.badges.importance.low)})</>
                            )}
                        </p>
                      </div>
                      <div className="task-actions no-print">
                        <button type="button" onClick={() => void onCopyMarkdown(activeReportData)}>
                          {t(($) => $.analytics.copyMarkdown)}
                        </button>
                        <button type="button" onClick={() => void printWebview()}>
                          {t(($) => $.analytics.printPdf)}
                        </button>
                        <button
                          type="button"
                          className="btn-ghost"
                          onClick={() => onDownloadJson(activeReport)}
                        >
                          {t(($) => $.analytics.exportJson)}
                        </button>
                      </div>
                    </div>

                    <div className="bento-stat-trio">
                      <div className="bento-stat-card is-emerald">
                        <div className="bento-card-head">
                          <span>{t(($) => $.analytics.reportDeliveriesStat)}</span>
                          <CheckCircleIcon size={16} />
                        </div>
                        <strong>{deliveries.length}</strong>
                        <small>{t(($) => $.analytics.reportReviewedSub, { n: reviewedCount })}</small>
                      </div>
                      <div className="bento-stat-card is-teal">
                        <div className="bento-card-head">
                          <span>{t(($) => $.analytics.reportReviewRateStat)}</span>
                          <EyeIcon size={16} />
                        </div>
                        <strong>{reviewedRate}%</strong>
                        <small>
                          {reviewedCount}/{deliveries.length} {t(($) => $.analytics.reportFlowReviewed)}
                        </small>
                      </div>
                      <div className="bento-stat-card is-amber">
                        <div className="bento-card-head">
                          <span>{t(($) => $.analytics.reportAttentionStat)}</span>
                          <AlertIcon size={16} />
                        </div>
                        <strong>{openProblemsCount + postponedItems.length}</strong>
                        <small>
                          {t(($) => $.analytics.reportAttentionSub, { issues: openProblemsCount, shifts: postponedItems.length })}
                        </small>
                      </div>
                    </div>

                    <div className="two-col-grid">
                      <div className="bento-chart-card">
                        <div className="toolbar-row">
                          <h4 style={{ margin: 0 }}>{t(($) => $.analytics.reportDailyRhythmTitle)}</h4>
                          <span className="pill pill-info">{deliveries.length}</span>
                        </div>
                        <svg
                          className="kpi-chart"
                          viewBox="0 0 320 142"
                          role="img"
                          aria-label={t(($) => $.analytics.reportDailyRhythmTitle)}
                        >
                          {[0.5, 1].map((step) => {
                            const y = 108 - Math.round(step * 78);
                            return (
                              <line
                                key={step}
                                x1="12"
                                y1={y}
                                x2="308"
                                y2={y}
                                stroke="var(--border)"
                                strokeDasharray="3 4"
                              />
                            );
                          })}
                          {rhythmPoints.map((pt, idx) => {
                            const isPeak = pt.count > 0 && pt.count === peakDayCount;
                            const barHeight =
                              pt.count > 0 ? Math.max(12, Math.round((pt.count / peakDayCount) * 78)) : 6;
                            const x = 18 + idx * 42;
                            const y = 108 - barHeight;
                            return (
                              <g key={pt.key}>
                                <title>
                                  {pt.fullLabel}: {pt.count}
                                </title>
                                <rect
                                  x={x}
                                  y="28"
                                  width="24"
                                  height="80"
                                  rx="7"
                                  fill="var(--surface-2)"
                                />
                                <rect
                                  data-bar="true"
                                  x={x}
                                  y={y}
                                  width="24"
                                  height={barHeight}
                                  rx="7"
                                  fill={
                                    pt.count === 0
                                      ? "var(--border-strong)"
                                      : isPeak
                                        ? "var(--accent)"
                                        : "color-mix(in srgb, var(--accent) 45%, transparent)"
                                  }
                                />
                                {pt.count > 0 && (
                                  <text
                                    x={x + 12}
                                    y={y - 5}
                                    textAnchor="middle"
                                    fill="var(--text-strong)"
                                    fontSize="10"
                                    fontWeight="600"
                                  >
                                    {pt.count}
                                  </text>
                                )}
                                <text
                                  x={x + 12}
                                  y="128"
                                  textAnchor="middle"
                                  fill={isPeak ? "var(--accent-hover)" : "var(--muted)"}
                                  fontSize="10"
                                  fontWeight={isPeak ? "700" : "500"}
                                >
                                  {pt.label}
                                </text>
                                {isPeak && <circle cx={x + 12} cy="136" r="2.2" fill="var(--accent)" />}
                              </g>
                            );
                          })}
                        </svg>
                      </div>

                      <div className="bento-chart-card">
                        <div className="toolbar-row">
                          <h4 style={{ margin: 0 }}>{t(($) => $.analytics.reportPriorityMixTitle)}</h4>
                          <span className="pill pill-subtle">
                            {deliverableCount}/{coordinationCount}
                          </span>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
                          <svg
                            width="112"
                            height="112"
                            viewBox="0 0 112 112"
                            role="img"
                            aria-label={t(($) => $.analytics.reportPriorityMixTitle)}
                          >
                            <circle
                              cx="56"
                              cy="56"
                              r={donutRadius}
                              fill="none"
                              stroke="var(--surface-2)"
                              strokeWidth="12"
                            />
                            {deliveries.length > 0 &&
                              priorityCounts
                                .filter((p) => p.count > 0)
                                .map((p) => {
                                  const fraction = p.count / deliveryTotal;
                                  const segLen = Math.max(2, fraction * donutCirc);
                                  const dashOffset = -cumulativeFraction * donutCirc;
                                  cumulativeFraction += fraction;
                                  return (
                                    <circle
                                      key={p.level}
                                      cx="56"
                                      cy="56"
                                      r={donutRadius}
                                      fill="none"
                                      stroke={p.color}
                                      strokeWidth="12"
                                      strokeDasharray={`${segLen} ${donutCirc - segLen}`}
                                      strokeDashoffset={dashOffset}
                                      transform="rotate(-90 56 56)"
                                    >
                                      <title>
                                        {t(($) => $.badges.importance[p.level])}: {p.count}
                                      </title>
                                    </circle>
                                  );
                                })}
                            <text
                              x="56"
                              y="54"
                              textAnchor="middle"
                              fill="var(--text-strong)"
                              fontSize="18"
                              fontWeight="700"
                            >
                              {deliveries.length}
                            </text>
                            <text x="56" y="69" textAnchor="middle" fill="var(--muted)" fontSize="9">
                              {t(($) => $.analytics.reportTotalDeliveries)}
                            </text>
                          </svg>

                          <div className="stack-form" style={{ flex: 1, gap: "0.4rem" }}>
                            {priorityCounts.map((p) => (
                              <div key={p.level} className="toolbar-row" style={{ fontSize: "0.8rem" }}>
                                <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem" }}>
                                  <span
                                    className={`priority-dot priority-dot-${p.level}`}
                                    aria-hidden="true"
                                  />
                                  <span>{t(($) => $.badges.importance[p.level])}</span>
                                </span>
                                <strong style={{ fontVariantNumeric: "tabular-nums" }}>{p.count}</strong>
                              </div>
                            ))}
                            <div className="kpi-breakdown-row" style={{ marginTop: "0.25rem" }}>
                              <span className="pill pill-info">
                                {t(($) => $.badges.visibility.observable)}: {deliverableCount}
                              </span>
                              <span className="pill pill-subtle">
                                {t(($) => $.badges.visibility.non_observable)}: {coordinationCount}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>

                    {activeReportData.kpis.length > 0 && (
                      <div className="kpi-summary-strip">
                        {activeReportData.kpis.map((item, idx) => {
                          const palette = kpiAccents[idx % kpiAccents.length];
                          const AccentIcon = palette.Icon;
                          return (
                            <div
                              key={item.key}
                              className="metric-pill"
                              style={{ borderTop: `3px solid ${palette.color}` }}
                            >
                              <div className="toolbar-row">
                                <span className="muted" style={{ fontSize: "0.76rem", fontWeight: 500 }}>
                                  {item.name}
                                </span>
                                <span style={{ color: palette.color, display: "inline-flex" }}>
                                  <AccentIcon size={15} />
                                </span>
                              </div>
                              <strong>
                                {item.value.unit === "ratio"
                                  ? `${(item.value.value * 100).toFixed(1)}%`
                                  : item.value.value}
                              </strong>
                              {item.calculation && (
                                <small className="muted" style={{ fontSize: "0.72rem" }}>
                                  {item.calculation.numerator}/{item.calculation.denominator}
                                </small>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {recognitions.length > 0 && (
                      <div className="recognitions-card">
                        <div className="toolbar-row spaced-bottom">
                          <h4 style={{ margin: 0, display: "inline-flex", alignItems: "center", gap: "0.4rem" }}>
                            <SparklesIcon size={15} />
                            <span>{t(($) => $.analytics.reportRecognitions, { n: recognitions.length })}</span>
                          </h4>
                        </div>
                        <ul className="compact-list">
                          {recognitions.map((r) => (
                            <li key={r.id}>
                              <div>
                                <strong>{r.title}</strong>
                                <small className="block-small">
                                  {r.subjectName ? `${r.subjectName} · ` : ""}
                                  {r.detail}
                                </small>
                              </div>
                              <ImportanceBadge level={r.importance} />
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {deliveries.length > 0 && (
                      <div className="subcard-nested">
                        <h4>{t(($) => $.analytics.keyDeliveries, { n: deliveries.length })}</h4>
                        <ul className="compact-list">
                          {deliveries.map((d) => (
                            <li key={d.taskId}>
                              <div>
                                <strong>{d.name}</strong>
                                <small className="block-small">
                                  {d.assigneeName ?? t(($) => $.drawer.unassigned)} ·{" "}
                                  {translateValue(t, "badges.verification", d.verificationStatus)}
                                  {d.postponed ? ` · ${t(($) => $.team.postponed)}` : ""}
                                </small>
                              </div>
                              <div className="task-actions">
                                <ImportanceBadge level={d.importance} />
                                <VisibilityBadge visibility={d.outcomeVisibility} />
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {problems.length > 0 && (
                      <div className="subcard-nested">
                        <h4>{t(($) => $.analytics.risksIssues, { n: problems.length })}</h4>
                        <ul className="compact-list">
                          {problems.map((p) => (
                            <li key={p.id}>
                              <div>
                                <strong>{p.title}</strong>
                                <small className="block-small">
                                  {p.subjectName ? `${p.subjectName} · ` : ""}
                                  {p.detail}
                                </small>
                              </div>
                              <div className="task-actions">
                                <ImportanceBadge level={p.importance} />
                                <span className={`badge ${p.resolved ? "badge-ok" : "badge-warn"}`}>
                                  {p.resolved ? t(($) => $.history.resolvedBadge) : t(($) => $.team.openProblems)}
                                </span>
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {postponedItems.length > 0 && (
                      <div className="subcard-nested">
                        <h4>{t(($) => $.analytics.scheduleShifts, { n: postponedItems.length })}</h4>
                        <ul className="compact-list">
                          {postponedItems.map((item) => (
                            <li key={`${item.taskId}-${item.newDueAt}`}>
                              <div>
                                <strong>{item.name}</strong>
                                <small className="block-small">{item.reason ?? "—"}</small>
                              </div>
                              <small>
                                →{" "}
                                {formatInWorkspaceTimezone(
                                  item.newDueAt,
                                  workspaceTimezone,
                                  locale,
                                  calendarSystem,
                                )}
                              </small>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {teamHighlights.length > 0 && (
                      <div className="subcard-nested">
                        <h4>{t(($) => $.analytics.teamSummary)}</h4>
                        <ul className="compact-list">
                          {teamHighlights.map((m) => {
                            const pct =
                              m.assignedCount > 0
                                ? Math.min(100, Math.round((m.completedCount / m.assignedCount) * 100))
                                : 0;
                            return (
                              <li key={m.personId} style={{ alignItems: "stretch" }}>
                                <div className="flex-1">
                                  <strong>{m.displayName}</strong>
                                  <small className="block-small">
                                    {m.completedCount}/{m.assignedCount} {t(($) => $.team.completed)} · {m.approvedCount}{" "}
                                    {t(($) => $.team.verified)}
                                    {m.unresolvedProblemCount > 0
                                      ? ` · ${m.unresolvedProblemCount} ${t(($) => $.team.openProblems)}`
                                      : ""}
                                  </small>
                                  <div className="team-progress-track" aria-hidden="true">
                                    <div className="team-progress-fill" style={{ width: `${pct}%` }} />
                                  </div>
                                </div>
                                <div className="task-actions">
                                  <span className="pill pill-info">{pct}%</span>
                                  {m.averageQualityScore != null && (
                                    <span className="pill pill-success">
                                      {m.averageQualityScore.toFixed(1)}/5
                                    </span>
                                  )}
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                  </div>
                );
              })() : (
                <div className="stack-gap">
                  <h3>{t(($) => $.analytics.briefPreviewDefault)}</h3>
                  <p className="muted">{t(($) => $.analytics.selectBriefHint)}</p>
                </div>
              )}
            </div>

  );
}
