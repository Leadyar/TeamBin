import { useEffect, useRef, useState } from "react";
import type { ImportanceLevel } from "../../lib/tauri";
import { useI18n } from "../../lib/i18n";
import { IMPORTANCE_ORDER } from "./Badges";
import { CheckIcon, ChevronDownIcon } from "./Icons";

export interface PrioritySelectProps {
  value: ImportanceLevel;
  onChange: (level: ImportanceLevel) => void;
  variant?: "pills" | "dropdown";
  compact?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

/**
 * Unified task priority / importance selector used across all task and issue forms.
 * Supports `pills` (4-option segmented bar) and `dropdown` (compact menu trigger).
 */
export function PrioritySelect({
  value,
  onChange,
  variant = "pills",
  compact = false,
  disabled = false,
  ariaLabel,
  className = "",
}: PrioritySelectProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  const currentLabel = t(($) => $.badges.importance[value]) ?? t(($) => $.badges.importance.medium);
  const label = ariaLabel ?? t(($) => $.common.priority);

  if (variant === "pills") {
    return (
      <div
        className={`priority-select-pills ${compact ? "is-compact" : ""} ${className}`}
        role="group"
        aria-label={label}
      >
        {IMPORTANCE_ORDER.map((level) => {
          const isActive = value === level;
          return (
            <button
              key={level}
              type="button"
              disabled={disabled}
              className={`priority-select-pill priority-${level} ${isActive ? "is-active" : ""}`}
              aria-pressed={isActive}
              onClick={() => onChange(level)}
            >
              <span className={`priority-dot priority-dot-${level}`} aria-hidden="true" />
              <span>{t(($) => $.badges.importance[level])}</span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={`priority-select-dropdown ${compact ? "is-compact" : ""} ${className}`}
    >
      <button
        type="button"
        disabled={disabled}
        className={`priority-select-trigger priority-${value}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((curr) => !curr)}
      >
        <span className={`priority-dot priority-dot-${value}`} aria-hidden="true" />
        <span className="priority-select-trigger-label">{currentLabel}</span>
        <ChevronDownIcon size={12} className={`priority-select-chevron ${open ? "is-open" : ""}`} />
      </button>

      {open && (
        <div className="priority-select-menu" role="listbox" aria-label={label}>
          {IMPORTANCE_ORDER.map((level) => {
            const isActive = value === level;
            return (
              <button
                key={level}
                type="button"
                role="option"
                aria-selected={isActive}
                className={`priority-select-option priority-${level} ${isActive ? "is-active" : ""}`}
                onClick={() => {
                  onChange(level);
                  setOpen(false);
                }}
              >
                <span className={`priority-dot priority-dot-${level}`} aria-hidden="true" />
                <span>{t(($) => $.badges.importance[level])}</span>
                {isActive && <CheckIcon size={12} className="priority-select-check" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
