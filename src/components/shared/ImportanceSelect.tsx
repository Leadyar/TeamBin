import type { ImportanceLevel } from "../../lib/tauri";
import { useI18n } from "../../lib/i18n";

export interface ImportanceSelectProps {
  value: ImportanceLevel;
  onChange: (level: ImportanceLevel) => void;
  mode?: "filter" | "exact";
  className?: string;
  ariaLabel?: string;
  disabled?: boolean;
}

export function ImportanceSelect({
  value,
  onChange,
  mode = "exact",
  className = "",
  ariaLabel,
  disabled = false,
}: ImportanceSelectProps) {
  const { t } = useI18n();

  if (mode === "filter") {
    return (
      <select
        className={className}
        aria-label={ariaLabel ?? t(($) => $.common.allPriorities)}
        value={value}
        onChange={(e) => onChange(e.target.value as ImportanceLevel)}
        disabled={disabled}
      >
        <option value="low">{t(($) => $.common.allPriorities)}</option>
        <option value="medium">{t(($) => $.today.medPlus)}</option>
        <option value="high">{t(($) => $.today.highPlus)}</option>
        <option value="critical">{t(($) => $.today.criticalOnly)}</option>
      </select>
    );
  }

  return (
    <select
      className={className}
      aria-label={ariaLabel ?? t(($) => $.common.priority)}
      value={value}
      onChange={(e) => onChange(e.target.value as ImportanceLevel)}
      disabled={disabled}
    >
      <option value="critical">{t(($) => $.badges.importance.critical)}</option>
      <option value="high">{t(($) => $.badges.importance.high)}</option>
      <option value="medium">{t(($) => $.badges.importance.medium)}</option>
      <option value="low">{t(($) => $.badges.importance.low)}</option>
    </select>
  );
}
