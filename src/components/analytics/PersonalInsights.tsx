import { useState } from "react";
import type {
  PersonalBlocker,
  PersonalFlowMetrics,
  PersonalImprovement,
  PersonalScorecard,
  ReportSeverity,
  ScoreConfidence,
} from "../../lib/tauri";
import { formatInWorkspaceTimezone } from "../../lib/format";
import { formatList, translateValue, type CalendarSystem, type Translate } from "../../lib/i18n";
import { AlertIcon, CheckCircleIcon, ClockIcon, SparklesIcon } from "../shared/Icons";
import { workDurationText } from "../../lib/oneOnOneTiming";
import { getWorkingHoursConfig, workingDayMinutes } from "../../lib/workingHours";

type SectionProps = {
  t: Translate;
  locale: string;
  workspaceTimezone: string;
  calendarSystem: CalendarSystem;
};

const SEVERITY_BADGE: Record<ReportSeverity, string> = {
  high: "danger",
  medium: "warning",
  low: "muted",
};

const CONFIDENCE_BADGE: Record<ScoreConfidence, string> = {
  high: "success",
  medium: "",
  low: "warning",
  none: "muted",
};

/** Working minutes as working days, hours or minutes, in the UI's digits. */
function minutesLabel(t: Translate, minutes: number) {
  return workDurationText(t, minutes, workingDayMinutes(getWorkingHoursConfig()));
}

/** A 0–1 share as a percentage in the UI's digits. */
function percentage(t: Translate, value: number) {
  return t(($) => $.analytics.personalReport.headline.percent, { value: Math.round(value * 100) });
}

function SeverityBadge({ t, severity }: { t: Translate; severity: ReportSeverity }) {
  return (
    <span className={`badge ${SEVERITY_BADGE[severity]}`}>
      {translateValue(t, "analytics.personalReport.severity", severity)}
    </span>
  );
}

function ConfidenceBadge({ t, confidence }: { t: Translate; confidence: ScoreConfidence }) {
  return (
    <span className={`badge ${CONFIDENCE_BADGE[confidence]}`}>
      {translateValue(t, "analytics.personalReport.confidence", confidence)}
    </span>
  );
}

export function PersonalBlockersPanel({
  blockers,
  t,
  locale,
  workspaceTimezone,
  calendarSystem,
  limit,
}: SectionProps & {
  blockers: PersonalBlocker[];
  /** Show only the first `limit` (most severe) with a "Show all" button. */
  limit?: number;
}) {
  const [showAll, setShowAll] = useState(false);
  const visible = limit && !showAll ? blockers.slice(0, limit) : blockers;
  return (
    <section className="subcard personal-insight-card" aria-label={t(($) => $.analytics.personalReport.blockersTitle)}>
      <div className="operations-heading">
        <div>
          <h3 className="personal-insight-title">
            <AlertIcon size={15} />
            {t(($) => $.analytics.personalReport.blockersTitle)} ({blockers.length})
          </h3>
          <p className="muted">{t(($) => $.analytics.personalReport.blockersDesc)}</p>
        </div>
      </div>
      {blockers.length === 0 ? (
        <p className="muted kpi-empty-inline">{t(($) => $.analytics.personalReport.noBlockers)}</p>
      ) : (
        <ul className="personal-blocker-list">
          {visible.map((blocker) => (
            <li key={`${blocker.kind}-${blocker.sourceId}`} className={`personal-blocker is-${blocker.severity}`}>
              <div className="personal-blocker-head">
                <SeverityBadge t={t} severity={blocker.severity} />
                <strong>{translateValue(t, "analytics.personalReport.blockerKinds", blocker.kind)}</strong>
                <span className="personal-blocker-title" dir="auto">
                  {blocker.title}
                </span>
              </div>
              <p className="muted personal-blocker-meta">
                <ClockIcon size={12} />
                {t(($) => $.analytics.personalReport.since, {
                  date: formatInWorkspaceTimezone(blocker.since, workspaceTimezone, locale, calendarSystem),
                  age: minutesLabel(t, blocker.ageMinutes),
                })}
              </p>
              {blocker.detail && (
                <p className="personal-blocker-detail" dir="auto">
                  {blocker.detail}
                </p>
              )}
              {blocker.reasons.length > 0 && (
                <p className="muted personal-blocker-detail" dir="auto">
                  {t(($) => $.analytics.personalReport.reasons, {
                    reasons: formatList(locale, blocker.reasons, "conjunction"),
                  })}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {limit !== undefined && blockers.length > limit && (
        <ShowAllToggle t={t} expanded={showAll} total={blockers.length} onToggle={() => setShowAll((value) => !value)} />
      )}
    </section>
  );
}

function measurement(t: Translate, item: PersonalImprovement): string {
  const format = (value: number) => {
    if (item.unit === "ratio") return percentage(t, value);
    if (item.unit === "minutes") return minutesLabel(t, value);
    return t(($) => $.analytics.personalReport.headline.number, { value });
  };
  const value = format(item.value);
  if (item.kind === "strength" || (item.unit === "count" && item.threshold <= 0)) {
    return value;
  }
  const threshold = format(item.threshold);
  // Ratio rules compare against a target; counts and durations against a limit.
  const isTarget = item.unit === "ratio" && item.value < item.threshold;
  return isTarget
    ? t(($) => $.analytics.personalReport.valueVsTarget, { value, threshold })
    : t(($) => $.analytics.personalReport.valueVsLimit, { value, threshold });
}

function ImprovementItem({
  item,
  t,
  locale,
  taskNames,
}: {
  item: PersonalImprovement;
  t: Translate;
  locale: string;
  taskNames: Record<string, string>;
}) {
  const names = item.taskIds.map((id) => taskNames[id]).filter((name): name is string => Boolean(name));
  return (
    <li className={`personal-improvement is-${item.kind}`}>
      <div className="personal-blocker-head">
        {item.kind === "improvement" && <SeverityBadge t={t} severity={item.severity} />}
        <strong>{translateValue(t, "analytics.personalReport.improvementCodes", item.code)}</strong>
      </div>
      <p className="muted personal-blocker-meta">
        {measurement(t, item)} · {t(($) => $.analytics.personalReport.sample, { count: item.sampleSize })}
      </p>
      {names.length > 0 && (
        <p className="muted personal-blocker-detail" dir="auto">
          {t(($) => $.analytics.personalReport.relatedTasks, { count: names.length })}:{" "}
          {formatList(locale, names.slice(0, 3), "conjunction")}
          {names.length > 3 ? "…" : ""}
        </p>
      )}
    </li>
  );
}

export function PersonalImprovementsPanel({
  improvements,
  taskNames,
  t,
  locale,
  limit,
}: Pick<SectionProps, "t" | "locale"> & {
  improvements: PersonalImprovement[];
  taskNames: Record<string, string>;
  /** Show only the first `limit` focus items with a "Show all" button. */
  limit?: number;
}) {
  const [showAll, setShowAll] = useState(false);
  const focus = improvements.filter((item) => item.kind === "improvement");
  const visibleFocus = limit && !showAll ? focus.slice(0, limit) : focus;
  const strengths = improvements.filter((item) => item.kind === "strength");
  return (
    <section className="subcard personal-insight-card" aria-label={t(($) => $.analytics.personalReport.improvementsTitle)}>
      <div className="operations-heading">
        <div>
          <h3 className="personal-insight-title">
            <SparklesIcon size={15} />
            {t(($) => $.analytics.personalReport.improvementsTitle)} ({focus.length})
          </h3>
          <p className="muted">{t(($) => $.analytics.personalReport.improvementsDesc)}</p>
        </div>
      </div>
      {focus.length === 0 ? (
        <p className="muted kpi-empty-inline">{t(($) => $.analytics.personalReport.noImprovements)}</p>
      ) : (
        <ul className="personal-blocker-list">
          {visibleFocus.map((item) => (
            <ImprovementItem key={item.code} item={item} t={t} locale={locale} taskNames={taskNames} />
          ))}
        </ul>
      )}
      {limit !== undefined && focus.length > limit && (
        <ShowAllToggle t={t} expanded={showAll} total={focus.length} onToggle={() => setShowAll((value) => !value)} />
      )}
      {strengths.length > 0 && (
        <>
          <h4 className="personal-insight-subtitle">
            <CheckCircleIcon size={14} />
            {t(($) => $.analytics.personalReport.strengthsTitle)}
          </h4>
          <ul className="personal-blocker-list">
            {strengths.map((item) => (
              <ImprovementItem key={item.code} item={item} t={t} locale={locale} taskNames={taskNames} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export function PersonalScorecardPanel({ scorecard, t }: { scorecard: PersonalScorecard; t: Translate }) {
  if (scorecard.dimensions.length === 0) return null;
  return (
    <section className="subcard personal-insight-card" aria-label={t(($) => $.analytics.personalReport.scorecardTitle)}>
      <div className="operations-heading">
        <div>
          <h3 className="personal-insight-title">{t(($) => $.analytics.personalReport.scorecardTitle)}</h3>
          <p className="muted">{t(($) => $.analytics.personalReport.scorecardDesc)}</p>
        </div>
        <div className="personal-scorecard-overall">
          <span className="muted">{t(($) => $.analytics.personalReport.overall)}</span>
          <strong>{scorecard.overall === null ? "—" : Math.round(scorecard.overall)}</strong>
          {scorecard.overall === null ? (
            <small className="muted">{t(($) => $.analytics.personalReport.overallNeedsData)}</small>
          ) : (
            <ConfidenceBadge t={t} confidence={scorecard.overallConfidence} />
          )}
        </div>
      </div>
      <div className="personal-scorecard-grid">
        {scorecard.dimensions.map((dimension) => (
          <div key={dimension.key} className="personal-scorecard-dimension">
            <div className="personal-scorecard-dimension-head">
              <strong>{translateValue(t, "analytics.personalReport.dimensions", dimension.key)}</strong>
              <span className="personal-scorecard-value">
                {dimension.score === null ? t(($) => $.analytics.personalReport.notMeasured) : Math.round(dimension.score)}
              </span>
            </div>
            <div
              className="personal-scorecard-bar"
              role="meter"
              aria-label={translateValue(t, "analytics.personalReport.dimensions", dimension.key)}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={dimension.score === null ? undefined : Math.round(dimension.score)}
            >
              <span style={{ inlineSize: `${dimension.score ?? 0}%` }} />
            </div>
            <ConfidenceBadge t={t} confidence={dimension.confidence} />
            <ul className="personal-scorecard-inputs">
              {dimension.inputs.map((input) => (
                <li key={input.key}>
                  <span>{translateValue(t, "analytics.personalReport.inputs", input.key)}</span>
                  <span className="muted">
                    {percentage(t, input.value)} · {t(($) => $.analytics.personalReport.sample, { count: input.sampleSize })}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

export function PersonalFlowPanel({ flow, t }: { flow: PersonalFlowMetrics; t: Translate }) {
  const duration = (minutes: number | null) => (minutes === null ? "—" : minutesLabel(t, minutes));
  const items: Array<[string, string | number]> = [
    [t(($) => $.analytics.personalReport.flow.wip), flow.wipCount],
    [t(($) => $.analytics.personalReport.flow.stalled), flow.stalledCount],
    [t(($) => $.analytics.personalReport.flow.overdueOpen), flow.overdueOpenCount],
    [t(($) => $.analytics.personalReport.flow.carriedOver), flow.carriedOverCount],
    [t(($) => $.analytics.personalReport.flow.reopened), flow.reopenedCount],
    [t(($) => $.analytics.personalReport.flow.cycleMedian), duration(flow.cycleTimeMedianMinutes)],
    [t(($) => $.analytics.personalReport.flow.cycleP85), duration(flow.cycleTimeP85Minutes)],
    [t(($) => $.analytics.personalReport.flow.leadMedian), duration(flow.leadTimeMedianMinutes)],
    [t(($) => $.analytics.personalReport.flow.deployWaitMedian), duration(flow.deployWaitMedianMinutes)],
  ];
  return (
    <section className="subcard personal-insight-card" aria-label={t(($) => $.analytics.personalReport.flowTitle)}>
      <h3 className="personal-insight-title">{t(($) => $.analytics.personalReport.flowTitle)}</h3>
      <dl className="personal-flow-grid">
        {items.map(([label, value]) => (
          <div key={label}>
            <dt className="muted">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function ShowAllToggle({
  t,
  expanded,
  total,
  onToggle,
}: {
  t: Translate;
  expanded: boolean;
  total: number;
  onToggle: () => void;
}) {
  return (
    <button type="button" className="sx-btn is-sm is-ghost personal-show-all" aria-expanded={expanded} onClick={onToggle}>
      {expanded ? t(($) => $.common.showFewer) : t(($) => $.common.showAllCount, { count: total })}
    </button>
  );
}
