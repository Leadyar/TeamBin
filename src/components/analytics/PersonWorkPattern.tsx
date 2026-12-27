import type { Translate } from "../../lib/i18n";

export type WorkPatternPoint = {
  dateKey: string;
  label: string;
  fullLabel: string;
  inDevelopment: number;
  inTesting: number;
  waitingRelease: number;
  completed: number;
  isOffDay: boolean;
};

/**
 * Daily work pattern: how many tasks were in development, in testing and
 * waiting for release each day (stacked bars) and how many were completed (dots). Counts
 * of tasks in flight, not hours worked.
 */
export function PersonWorkPattern({ points, t }: { points: WorkPatternPoint[]; t: Translate }) {
  if (points.length === 0) return null;
  const w = ($: Parameters<Parameters<Translate>[0]>[0]) => $.analytics.personalReport.pattern;
  const n = (value: number) => t(($) => w($).number, { value });

  const inFlight = (p: WorkPatternPoint) => p.inDevelopment + p.inTesting + p.waitingRelease;
  const maxStack = Math.max(1, ...points.map(inFlight), ...points.map((p) => p.completed));
  const workDays = points.filter((p) => !p.isOffDay);
  const idle = workDays.filter((p) => p.inDevelopment === 0).length;
  const busiest = points.reduce((best, p) => (inFlight(p) > inFlight(best) ? p : best), points[0]);
  const completed = points.reduce((sum, p) => sum + p.completed, 0);
  const perDay = workDays.length > 0 ? Math.round((completed / workDays.length) * 10) / 10 : 0;

  const width = Math.max(700, points.length * 24);
  const height = 170;
  const base = 128;
  const area = 96;
  const step = (width - 50) / points.length;
  const bar = Math.max(8, Math.min(20, step - 5));
  const every = points.length > 16 ? Math.ceil(points.length / 16) : 1;
  const y = (count: number) => Math.round((count / maxStack) * area);

  return (
    <section className="pr-section pr-pattern">
      <header className="pr-section-head">
        <div>
          <h4>{t(($) => w($).title)}</h4>
          <p className="muted">{t(($) => w($).desc)}</p>
        </div>
        <div className="chart-legend">
          <span className="chart-legend-item">
            <span className="chart-legend-color is-dev" />
            {t(($) => w($).inDevelopment)}
          </span>
          <span className="chart-legend-item">
            <span className="chart-legend-color is-testing" />
            {t(($) => w($).inTesting)}
          </span>
          <span className="chart-legend-item">
            <span className="chart-legend-color is-deploy" />
            {t(($) => w($).waitingRelease)}
          </span>
          <span className="chart-legend-item">
            <span className="chart-legend-color is-completed" />
            {t(($) => w($).completed)}
          </span>
        </div>
      </header>
      <div className="chart-summary-pills">
        <span className="chart-metric-pill">
          {t(($) => w($).completedTotal)}: <strong>{n(completed)}</strong>
        </span>
        <span className="chart-metric-pill">
          {t(($) => w($).perDay)}: <strong>{n(perDay)}</strong>
        </span>
        <span className="chart-metric-pill">
          {t(($) => w($).busiest)}: <strong>{busiest.label} ({n(inFlight(busiest))})</strong>
        </span>
        <span className="chart-metric-pill">
          {t(($) => w($).idleDays)}: <strong>{t(($) => w($).idleOf, { idle, total: workDays.length })}</strong>
        </span>
      </div>
      <div className="chart-svg-wrapper">
        <svg className="report-chart-svg" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={t(($) => w($).title)}>
          {[...new Set([Math.floor(maxStack / 2), maxStack])].filter((tick) => tick > 0).map((tick) => {
            const lineY = base - y(tick);
            return (
              <g key={tick}>
                <line x1="28" y1={lineY} x2={width - 16} y2={lineY} stroke="var(--border-subtle)" strokeDasharray="3 3" />
                <text x="22" y={lineY + 3} textAnchor="end" fontSize="9" fill="var(--muted)">
                  {n(tick)}
                </text>
              </g>
            );
          })}
          <line x1="28" y1={base} x2={width - 16} y2={base} stroke="var(--border)" />
          {points.map((p, index) => {
            const x = 32 + index * step;
            const dev = y(p.inDevelopment);
            const testing = y(p.inTesting);
            const wait = y(p.waitingRelease);
            const done = y(p.completed);
            return (
              <g key={p.dateKey} opacity={p.isOffDay ? 0.55 : 1}>
                <title>
                  {`${p.fullLabel}\n${t(($) => w($).inDevelopment)}: ${n(p.inDevelopment)}\n${t(($) => w($).inTesting)}: ${n(p.inTesting)}\n${t(($) => w($).waitingRelease)}: ${n(p.waitingRelease)}\n${t(($) => w($).completed)}: ${n(p.completed)}`}
                </title>
                {dev > 0 && <rect x={x} y={base - dev} width={bar} height={dev} rx="2" fill="var(--info)" />}
                {testing > 0 && (
                  <rect x={x} y={base - dev - testing} width={bar} height={testing} rx="2" fill="var(--warning)" />
                )}
                {wait > 0 && <rect x={x} y={base - dev - testing - wait} width={bar} height={wait} rx="2" fill="var(--purple)" />}
                {p.completed > 0 && (
                  <g>
                    <circle cx={x + bar / 2} cy={base - done} r="4.5" fill="var(--success)" stroke="var(--surface)" strokeWidth="1.5" />
                    <text x={x + bar / 2} y={base - done - 8} textAnchor="middle" fontSize="8.5" fontWeight="700" fill="var(--text-strong)">
                      {n(p.completed)}
                    </text>
                  </g>
                )}
                <text x={x + bar / 2} y={base + 14} textAnchor="middle" fontSize="9" fill="var(--muted)">
                  {index % every === 0 ? p.label : ""}
                </text>
                {p.isOffDay && <circle cx={x + bar / 2} cy={base + 24} r="2.5" fill="var(--high)" />}
              </g>
            );
          })}
        </svg>
      </div>
    </section>
  );
}
