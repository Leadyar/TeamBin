import { useI18n } from "../../lib/i18n";

export interface RhythmDayData {
  dateKey: string;
  dayNumberLabel: string;
  weekdayLabel: string;
  isToday: boolean;
  inboundCount: number;
  completedCount: number;
  postponedCount: number;
  cancelledCount: number;
  totalDayVolume: number;
}

export interface OperationalFlowRhythmProps {
  weeklyRhythmDays: RhythmDayData[];
}

export function OperationalFlowRhythm({ weeklyRhythmDays }: OperationalFlowRhythmProps) {
  const { t } = useI18n();

  return (
    <div className="flow-rhythm-section">
      <div className="flow-rhythm-header">
        <h4 className="rhythm-title">{t(($) => $.analytics.weeklyRhythmTitle)}</h4>
        <div className="rhythm-legend">
          <span className="legend-chip">
            <span className="legend-box color-inbound" /> {t(($) => $.analytics.inboundThisWeek)}
          </span>
          <span className="legend-chip">
            <span className="legend-box color-completed" /> {t(($) => $.today.digestCompleted)}
          </span>
          <span className="legend-chip">
            <span className="legend-box color-postponed" /> {t(($) => $.today.digestPostponed)}
          </span>
          <span className="legend-chip">
            <span className="legend-box color-cancelled" /> {t(($) => $.today.digestCancelled)}
          </span>
        </div>
      </div>

      <div className="rhythm-bars-strip">
        {weeklyRhythmDays.map((day) => {
          const maxVolume = Math.max(1, ...weeklyRhythmDays.map((d) => d.totalDayVolume));
          const barHeightPct = Math.max(15, Math.round((day.totalDayVolume / maxVolume) * 100));

          return (
            <div
              key={day.dateKey}
              className={`rhythm-day-col ${day.isToday ? "is-today" : ""}`}
              title={`${day.weekdayLabel} ${day.dayNumberLabel}: ${day.inboundCount} ${t(($) => $.analytics.inboundThisWeek)}, ${day.completedCount} ${t(($) => $.today.digestCompleted)}, ${day.postponedCount} ${t(($) => $.today.digestPostponed)}, ${day.cancelledCount} ${t(($) => $.today.digestCancelled)}`}
            >
              <div className="rhythm-bar-track">
                <div className="rhythm-bar-fill" style={{ height: `${barHeightPct}%` }}>
                  {day.inboundCount > 0 && (
                    <div className="segment segment-inbound" style={{ flex: day.inboundCount }} />
                  )}
                  {day.completedCount > 0 && (
                    <div
                      className="segment segment-completed"
                      style={{ flex: day.completedCount }}
                    />
                  )}
                  {day.postponedCount > 0 && (
                    <div
                      className="segment segment-postponed"
                      style={{ flex: day.postponedCount }}
                    />
                  )}
                  {day.cancelledCount > 0 && (
                    <div
                      className="segment segment-cancelled"
                      style={{ flex: day.cancelledCount }}
                    />
                  )}
                </div>
              </div>
              <span className="rhythm-day-label">{day.weekdayLabel}</span>
              <span className="rhythm-day-num">{day.dayNumberLabel}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
