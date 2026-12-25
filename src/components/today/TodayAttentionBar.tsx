import { useI18n } from "../../lib/i18n";
import { FlagIcon } from "../shared/Icons";

export interface TodayAttentionBarProps {
  urgentDeadlineCount: number;
  onlyDeadlines: boolean;
  onToggleOnlyDeadlines: () => void;
}

export function TodayAttentionBar({
  urgentDeadlineCount,
  onlyDeadlines,
  onToggleOnlyDeadlines,
}: TodayAttentionBarProps) {
  const { t } = useI18n();

  if (urgentDeadlineCount <= 0) {
    return null;
  }

  return (
    <div className="deadline-attention-bar" role="status">
      <span className="deadline-attention-text">
        <FlagIcon size={12} />
        <span>{t(($) => $.deadline.urgentAlert, { count: urgentDeadlineCount })}</span>
      </span>
      <button
        type="button"
        className={["chip-btn", onlyDeadlines ? "active" : ""].filter(Boolean).join(" ")}
        aria-pressed={onlyDeadlines}
        onClick={onToggleOnlyDeadlines}
      >
        {onlyDeadlines ? t(($) => $.common.all) : t(($) => $.deadline.onlyDeadlines)}
      </button>
    </div>
  );
}
