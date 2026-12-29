import { useI18n } from "../../lib/i18n";
import { ChevronLeftIcon, ChevronRightIcon } from "./Icons";

/** One pill with the month between its previous and next buttons. */
export function MonthPager({
  label,
  onStep,
  previousDisabled = false,
  nextDisabled = false,
}: {
  label: string;
  onStep: (delta: -1 | 1) => void;
  previousDisabled?: boolean;
  nextDisabled?: boolean;
}) {
  const { t, dir } = useI18n();
  const Previous = dir === "rtl" ? ChevronRightIcon : ChevronLeftIcon;
  const Next = dir === "rtl" ? ChevronLeftIcon : ChevronRightIcon;
  return (
    <div className="month-pager" role="group" aria-label={t(($) => $.schedule.monthNavLabel)}>
      <button
        type="button"
        className="month-pager-btn is-previous"
        aria-label={t(($) => $.calendar.prevAria)}
        title={t(($) => $.calendar.prevAria)}
        disabled={previousDisabled}
        onClick={() => onStep(-1)}
      >
        <Previous size={18} />
      </button>
      <span className="month-pager-label" aria-live="polite">
        {/* A new key starts the fade again for each month. */}
        <span key={label}>{label}</span>
      </span>
      <button
        type="button"
        className="month-pager-btn is-next"
        aria-label={t(($) => $.calendar.nextAria)}
        title={t(($) => $.calendar.nextAria)}
        disabled={nextDisabled}
        onClick={() => onStep(1)}
      >
        <Next size={18} />
      </button>
    </div>
  );
}
