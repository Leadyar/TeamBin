import { useI18n } from "../../lib/i18n";
import {
  BanIcon,
  CalendarIcon,
  CheckCircleIcon,
  ClockIcon,
  HourglassIcon,
  InboxIcon,
  ZapIcon,
} from "../shared/Icons";

export type FlowReportTab = "active" | "postponed" | "cancelled" | "inbound";

export interface OperationalFlowMetricsProps {
  inboundWeekCount: number;
  inboundMonthCount: number;
  activeCount: number;
  inProgressCount: number;
  readyForQaCount: number;
  readyForDeployCount: number;
  blockedCount: number;
  postponedCount: number;
  postponedPercent: number;
  completedWeekCount: number;
  avgCompletionDays: number;
  cancelledCount: number;
  cancellationRate: number;
  activeTab: FlowReportTab;
  onTabChange: (tab: FlowReportTab) => void;
  numFmt: Intl.NumberFormat;
}

export function OperationalFlowMetrics({
  inboundWeekCount,
  inboundMonthCount,
  activeCount,
  inProgressCount,
  readyForQaCount,
  readyForDeployCount,
  blockedCount,
  postponedCount,
  postponedPercent,
  completedWeekCount,
  avgCompletionDays,
  cancelledCount,
  cancellationRate,
  activeTab,
  onTabChange,
  numFmt,
}: OperationalFlowMetricsProps) {
  const { t } = useI18n();

  return (
    <div className="flow-kpi-grid">
      {/* 1. Inbound Week */}
      <div className="flow-kpi-tile">
        <span className="flow-kpi-kicker">
          <InboxIcon size={13} className="tone-blue" />
          <span>{t(($) => $.analytics.inboundThisWeek)}</span>
        </span>
        <strong className="flow-kpi-val">{numFmt.format(inboundWeekCount)}</strong>
        <span className="flow-kpi-note">
          <CalendarIcon size={12} />
          <span>{t(($) => $.analytics.inboundThisMonth)}: {numFmt.format(inboundMonthCount)}</span>
        </span>
      </div>

      {/* 2. Active Ongoing Tasks */}
      <div
        className={`flow-kpi-tile is-clickable ${activeTab === "active" ? "tile-active" : ""}`}
        onClick={() => onTabChange("active")}
        role="button"
        tabIndex={0}
      >
        <span className="flow-kpi-kicker">
          <ZapIcon size={13} className="tone-accent" />
          <span>{t(($) => $.analytics.activeOngoing)}</span>
        </span>
        <strong className="flow-kpi-val text-accent">{numFmt.format(activeCount)}</strong>
        <span className="flow-kpi-note">
          {inProgressCount} {t(($) => $.badges.execution.in_progress)}
          {readyForQaCount > 0 && ` · ${readyForQaCount} ${t(($) => $.badges.execution.ready_for_qa)}`}
          {readyForDeployCount > 0 &&
            ` · ${readyForDeployCount} ${t(($) => $.badges.execution.ready_for_deploy)}`}
          {blockedCount > 0 && ` · ${blockedCount} ${t(($) => $.badges.execution.blocked)}`}
        </span>
      </div>

      {/* 3. Postponed to Future */}
      <div
        className={`flow-kpi-tile is-clickable ${activeTab === "postponed" ? "tile-active" : ""}`}
        onClick={() => onTabChange("postponed")}
        role="button"
        tabIndex={0}
      >
        <span className="flow-kpi-kicker">
          <HourglassIcon size={13} className="tone-amber" />
          <span>{t(($) => $.analytics.postponedToFuture)}</span>
        </span>
        <strong className="flow-kpi-val text-warn">{numFmt.format(postponedCount)}</strong>
        <span className="flow-kpi-note">
          {activeCount > 0 ? `${postponedPercent}% ${t(($) => $.today.digestPostponed)}` : "0%"}
        </span>
      </div>

      {/* 4. Completed Timing this Week */}
      <div className="flow-kpi-tile">
        <span className="flow-kpi-kicker">
          <CheckCircleIcon size={13} className="tone-green" />
          <span>{t(($) => $.analytics.completedTiming)}</span>
        </span>
        <strong className="flow-kpi-val text-success">
          {numFmt.format(completedWeekCount)}
        </strong>
        <span className="flow-kpi-note" title={t(($) => $.analytics.leadTimeLegend, { days: avgCompletionDays })}>
          <ClockIcon size={12} />
          <span>{t(($) => $.analytics.avgDaysFormat, { days: avgCompletionDays })}</span>
        </span>
      </div>

      {/* 5. Cancelled Tasks */}
      <div
        className={`flow-kpi-tile is-clickable ${activeTab === "cancelled" ? "tile-active" : ""}`}
        onClick={() => onTabChange("cancelled")}
        role="button"
        tabIndex={0}
      >
        <span className="flow-kpi-kicker">
          <BanIcon size={13} className="tone-muted" />
          <span>{t(($) => $.analytics.cancelledCount)}</span>
        </span>
        <strong className="flow-kpi-val text-muted">{numFmt.format(cancelledCount)}</strong>
        <span className="flow-kpi-note">
          {t(($) => $.analytics.cancellationRate)}: {numFmt.format(cancellationRate)}%
        </span>
      </div>
    </div>
  );
}
