import { useMemo, useState, useEffect } from "react";
import { intlLocale, translateValue, useI18n } from "../../lib/i18n";

/** IANA time zones offered in the picker. Display names live in the `timezones` catalog section. */
export const COMMON_TIMEZONE_IDS: readonly string[] = [
  // Pacific / Americas
  "Pacific/Honolulu",
  "America/Anchorage",
  "America/Los_Angeles",
  "America/Denver",
  "America/Chicago",
  "America/New_York",
  "America/Sao_Paulo",
  "America/Buenos_Aires",
  "Atlantic/Reykjavik",
  // UTC / Western Europe
  "UTC",
  "Europe/London",
  "Europe/Paris",
  "Europe/Stockholm",
  "Europe/Zurich",
  "Europe/Athens",
  // Eastern Europe & Middle East
  "Europe/Istanbul",
  "Europe/Moscow",
  "Asia/Riyadh",
  "Asia/Kuwait",
  "Asia/Qatar",
  "Asia/Bahrain",
  "Asia/Baghdad",
  // Iran & Caucasus & Central Asia
  "Asia/Tehran",
  "Asia/Dubai",
  "Asia/Baku",
  "Asia/Yerevan",
  "Asia/Tbilisi",
  "Asia/Kabul",
  "Asia/Karachi",
  "Asia/Tashkent",
  "Asia/Almaty",
  // South & East Asia
  "Asia/Kolkata",
  "Asia/Bangkok",
  "Asia/Singapore",
  "Asia/Hong_Kong",
  "Asia/Shanghai",
  "Asia/Seoul",
  "Asia/Tokyo",
  // Oceania
  "Australia/Perth",
  "Australia/Sydney",
  "Pacific/Auckland",
];

export function getOffsetMinutes(timeZone: string): number {
  if (!timeZone || timeZone === "UTC" || timeZone === "Etc/UTC") return 0;
  const match = /^([+-])(\d{1,2}):?(\d{2})?$/.exec(timeZone.trim());
  if (match) {
    const sign = match[1] === "+" ? 1 : -1;
    const h = parseInt(match[2], 10);
    const m = match[3] ? parseInt(match[3], 10) : 0;
    return sign * (h * 60 + m);
  }
  try {
    const now = new Date();
    const utcStr = now.toLocaleString("en-US", { timeZone: "UTC" });
    const tzStr = now.toLocaleString("en-US", { timeZone: timeZone.trim() });
    return Math.round((new Date(tzStr).getTime() - new Date(utcStr).getTime()) / 60000);
  } catch {
    return 0;
  }
}

export function formatUtcOffset(mins: number): string {
  const sign = mins >= 0 ? "+" : "-";
  const abs = Math.abs(mins);
  const h = String(Math.floor(abs / 60)).padStart(2, "0");
  const m = String(abs % 60).padStart(2, "0");
  return `UTC${sign}${h}:${m}`;
}

export function getLocalTimePreview(timezone: string, locale: string): string {
  if (!timezone) return "";
  try {
    return new Date().toLocaleTimeString(intlLocale(locale), {
      timeZone: timezone.trim(),
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    const mins = getOffsetMinutes(timezone);
    const date = new Date(Date.now() + mins * 60_000);
    return date.toLocaleTimeString(intlLocale(locale), {
      timeZone: "UTC",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
}

export interface TimezoneSelectProps {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  className?: string;
}

export function TimezoneSelect({
  label,
  value,
  onChange,
  required = false,
  className = "",
}: TimezoneSelectProps) {
  const { locale, t } = useI18n();
  const [isManual, setIsManual] = useState(false);

  // Prepare full list sorted by offset
  const sortedOptions = useMemo(() => {
    const systemTz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "Asia/Tehran";
    const ids = [...COMMON_TIMEZONE_IDS];

    // Ensure system timezone is present
    if (systemTz && !ids.includes(systemTz)) {
      ids.push(systemTz);
    }

    // Ensure currently selected value is present if valid
    const current = value?.trim();
    if (current && !ids.includes(current)) {
      ids.push(current);
    }

    return ids
      .map((id) => {
        const offsetMins = getOffsetMinutes(id);
        const offsetStr = formatUtcOffset(offsetMins);
        // Zones without a catalog entry (for example an unusual system zone) show their IANA id.
        const displayName = translateValue(t, "timezones", id);
        return {
          id,
          offsetMins,
          offsetStr,
          label: `${offsetStr} — ${displayName} (${id})`,
        };
      })
      .sort((a, b) => a.offsetMins - b.offsetMins);
  }, [value, t]);

  // If value matches an option, keep standard select mode
  const matchingOption = sortedOptions.find((opt) => opt.id === value?.trim());

  useEffect(() => {
    if (!matchingOption && value?.trim() && !isManual) {
      // If value is unknown and not empty, allow it
    }
  }, [matchingOption, value, isManual]);

  const timePreview = useMemo(() => {
    return getLocalTimePreview(value, locale);
  }, [value, locale]);

  function handleSelect(newTz: string) {
    if (newTz === "__custom__") {
      setIsManual(true);
    } else {
      setIsManual(false);
      onChange(newTz);
    }
  }

  return (
    <div className={`timezone-select-field ${className}`}>
      <label className="small-field">
        {label && <span>{label}</span>}
        <select
          className="timezone-select"
          value={isManual ? "__custom__" : (matchingOption ? value : "__custom__")}
          onChange={(e) => handleSelect(e.target.value)}
          aria-label={label || t(($) => $.workspaces.timezoneLabel)}
          required={required && !isManual}
        >
          {sortedOptions.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.label}
            </option>
          ))}
          <option value="__custom__">{t(($) => $.workspaces.timezoneCustom)}</option>
        </select>
      </label>

      {isManual && (
        <input
          type="text"
          className="timezone-custom-input"
          placeholder={t(($) => $.workspaces.timezoneCustomPlaceholder)}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-label={t(($) => $.workspaces.timezoneCustom)}
          required={required}
          autoFocus
        />
      )}

      {timePreview && (
        <small className="timezone-preview-hint muted">
          <span>{t(($) => $.workspaces.timezoneCurrentTime)}</span> <strong>{timePreview}</strong>
        </small>
      )}
    </div>
  );
}
