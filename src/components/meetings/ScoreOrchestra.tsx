import { useMemo } from "react";
import { useI18n } from "../../lib/i18n";
import { averageScore, orchestraLayout, type OrchestraItem, type Point } from "../../lib/scoreOrchestra";
import { AlertCircleIcon } from "../shared/Icons";

type Props = {
  items: OrchestraItem[];
  /** Smaller variant for the Scores tab. */
  compact?: boolean;
};

const points = (list: Point[]) => list.map(([x, y]) => `${x},${y}`).join(" ");

/**
 * Circular chart of one 1:1's competency scores: one numbered spoke per
 * competency with a lead bar and a self bar, guide rings at the band edges and
 * the lead average in the centre. The legend beside it names each number.
 */
export function ScoreOrchestra({ items, compact = false }: Props) {
  const { t, dir } = useI18n();
  const rtl = dir === "rtl";
  const layout = useMemo(() => orchestraLayout(items, rtl), [items, rtl]);
  const n = (value: number) => t(($) => $.meetingsPage.scores.number, { value });
  const average = averageScore(items.map((item) => item.lead));
  const selfAverage = averageScore(items.map((item) => item.self));

  return (
    <figure className={`so-chart${compact ? " is-compact" : ""}`}>
      <svg
        className="so-svg"
        viewBox="-126 -126 252 252"
        role="img"
        aria-label={t(($) => $.meetingsPage.orchestra.aria, { count: items.length })}
      >
        {layout.rings.map((ring) => (
          <circle key={ring.score} className="so-ring" r={ring.radius} />
        ))}
        {layout.spokes.map((spoke) => (
          <g key={spoke.id} className={spoke.flagged ? "so-spoke is-flagged" : "so-spoke"}>
            {spoke.lead && <polygon className="so-lead" points={points(spoke.lead)} />}
            {spoke.self && <polygon className="so-self" points={points(spoke.self)} />}
            <circle className="so-badge" cx={spoke.badge[0]} cy={spoke.badge[1]} r={8.5} />
            <text className="so-badge-text" x={spoke.badge[0]} y={spoke.badge[1]} textAnchor="middle" dominantBaseline="central">
              {n(layout.spokes.indexOf(spoke) + 1)}
            </text>
          </g>
        ))}
        <circle className="so-core" r={layout.inner - 3} />
        <text className="so-core-value" x={0} y={-2} textAnchor="middle" dominantBaseline="central">
          {average === null ? "—" : n(average)}
        </text>
        <text className="so-core-label" x={0} y={10} textAnchor="middle" dominantBaseline="central">
          {t(($) => $.meetingsPage.scores.lead)}
        </text>
      </svg>
      <figcaption className="so-side">
        <div className="so-legend-key">
          <span className="so-key is-lead" />
          <span>
            {t(($) => $.meetingsPage.scores.lead)}
            {average !== null && ` · ${n(average)}`}
          </span>
          <span className="so-key is-self" />
          <span>
            {t(($) => $.meetingsPage.scores.self)}
            {selfAverage !== null && ` · ${n(selfAverage)}`}
          </span>
        </div>
        <ol className="so-legend">
          {items.map((item, index) => (
            <li key={item.id} className={item.flagged ? "is-flagged" : undefined}>
              <span className="so-num">{n(index + 1)}</span>
              <span className="so-name">{item.name}</span>
              <span className="so-values">
                {item.lead === null ? "—" : n(item.lead)}
                <span className="so-sep">/</span>
                {item.self === null ? "—" : n(item.self)}
              </span>
              {item.flagged && (
                <span className="so-flag" title={t(($) => $.meetingsPage.orchestra.flag)}>
                  <AlertCircleIcon size={13} />
                  <span className="sr-only">{t(($) => $.meetingsPage.orchestra.flag)}</span>
                </span>
              )}
            </li>
          ))}
        </ol>
        <p className="so-hint">{t(($) => $.meetingsPage.orchestra.hint)}</p>
      </figcaption>
    </figure>
  );
}
