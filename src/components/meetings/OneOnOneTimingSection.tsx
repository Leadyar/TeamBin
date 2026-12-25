import { slipLines, timingRows, type OneOnOneTiming } from "../../lib/oneOnOneTiming";
import type { Translate } from "../../lib/i18n";
import { getWorkingHoursConfig, workingDayMinutes } from "../../lib/workingHours";

/** Timing and estimation for the 1:1 period, from recorded dates only. */
export function OneOnOneTimingSection({ timing, t }: { timing: OneOnOneTiming; t: Translate }) {
  const rows = timingRows(t, timing, workingDayMinutes(getWorkingHoursConfig()));
  const slips = slipLines(t, timing);
  return (
    <section className="mt-brief-section mt-timing">
      <h5>{t(($) => $.meetingsPage.timing.title)}</h5>
      {timing.committed === 0 && <p className="muted">{t(($) => $.meetingsPage.timing.noCommitment)}</p>}
      {rows.length > 0 && (
        <dl className="mt-timing-rows">
          {rows.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {slips.length > 0 && (
        <>
          <h6>{t(($) => $.meetingsPage.timing.worst)}</h6>
          <ul className="mt-brief-list">
            {slips.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </>
      )}
      <p className="muted mt-timing-hint">{t(($) => $.meetingsPage.timing.hint)}</p>
    </section>
  );
}
