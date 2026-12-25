import type { HeadlineTile } from "../../lib/personalReport";
import type { Translate } from "../../lib/i18n";
import { AlertIcon, BarChartIcon, CheckCircleIcon, ClockIcon, StarIcon } from "../shared/Icons";

const ICONS = {
  delivery: CheckCircleIcon,
  onTime: AlertIcon,
  speed: ClockIcon,
  load: BarChartIcon,
  quality: StarIcon,
} as const;

/** The five headline figures of a person's report section. */
export function PersonHeadline({ tiles, t }: { tiles: HeadlineTile[]; t: Translate }) {
  return (
    <section className="pr-headline" aria-label={t(($) => $.analytics.personalReport.headline.delivery)}>
      <div className="pr-tiles">
        {tiles.map((tile) => {
          const Icon = ICONS[tile.key];
          return (
            <article key={tile.key} className={`pr-tile is-${tile.tone}`}>
              <header>
                <span>{tile.label}</span>
                <Icon size={15} />
              </header>
              <strong>{tile.value}</strong>
              <ul>
                {tile.details.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </article>
          );
        })}
      </div>
      <p className="pr-footnote">{t(($) => $.analytics.personalReport.headline.medians)}</p>
    </section>
  );
}
