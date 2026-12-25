import { useEffect, useMemo, useRef, useState } from "react";
import type { TaskLabel } from "../../lib/tauri";
import { useI18n } from "../../lib/i18n";
import { CheckIcon, ChevronDownIcon, PlusIcon, SearchIcon, TagIcon, XIcon } from "./Icons";

const LABEL_COLOR_PRESETS = [
  "#2563eb",
  "#7c3aed",
  "#db2777",
  "#ea580c",
  "#16a34a",
  "#0891b2",
];

export interface LabelPickerProps {
  value: string;
  onChange: (labelName: string) => void;
  taskLabels: TaskLabel[];
  onCreateLabel?: (name: string, color: string) => Promise<TaskLabel | void>;
  placeholder?: string;
  ariaLabel?: string;
  compact?: boolean;
  disabled?: boolean;
  className?: string;
}

/**
 * Modern searchable & creatable task label picker with color swatches and usage counts.
 */
export function LabelPicker({
  value,
  onChange,
  taskLabels,
  onCreateLabel,
  placeholder,
  ariaLabel,
  compact = false,
  disabled = false,
  className = "",
}: LabelPickerProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [newColor, setNewColor] = useState(LABEL_COLOR_PRESETS[0]);
  const [isCreating, setIsCreating] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const focusTimer = window.setTimeout(() => searchInputRef.current?.focus(), 20);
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
      window.clearTimeout(focusTimer);
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  const trimmedQuery = query.trim();
  const filteredLabels = useMemo(() => {
    if (!trimmedQuery) return taskLabels;
    const q = trimmedQuery.toLocaleLowerCase();
    return taskLabels.filter((l) => l.name.toLocaleLowerCase().includes(q));
  }, [taskLabels, trimmedQuery]);

  const exactMatch = useMemo(
    () =>
      trimmedQuery
        ? taskLabels.find((l) => l.name.toLocaleLowerCase() === trimmedQuery.toLocaleLowerCase())
        : undefined,
    [taskLabels, trimmedQuery],
  );

  const selectedDef = useMemo(
    () => taskLabels.find((l) => l.name === value) ?? null,
    [taskLabels, value],
  );

  async function handleCreateAndSelect() {
    if (!trimmedQuery || isCreating) return;
    if (exactMatch) {
      onChange(exactMatch.name);
      setQuery("");
      setOpen(false);
      return;
    }
    if (onCreateLabel) {
      setIsCreating(true);
      try {
        const created = await onCreateLabel(trimmedQuery, newColor);
        onChange(created?.name ?? trimmedQuery);
      } finally {
        setIsCreating(false);
      }
    } else {
      onChange(trimmedQuery);
    }
    setQuery("");
    setOpen(false);
  }

  const resolvedPlaceholder = placeholder ?? t(($) => $.createTaskModal.labelPlaceholder);
  const resolvedAriaLabel = ariaLabel ?? t(($) => $.drawer.labels);

  return (
    <div
      ref={containerRef}
      className={`label-picker ${compact ? "is-compact" : ""} ${className}`}
    >
      <div className={`label-picker-trigger-wrap ${open ? "is-open" : ""}`}>
        <button
          type="button"
          disabled={disabled}
          className="label-picker-trigger"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={resolvedAriaLabel}
          onClick={() => setOpen((curr) => !curr)}
        >
          {value ? (
            <span className="label-picker-selected-chip">
              <span
                className="label-picker-swatch"
                style={{ backgroundColor: selectedDef?.color ?? "var(--accent)" }}
                aria-hidden="true"
              />
              <span className="label-picker-selected-name">{value}</span>
            </span>
          ) : (
            <span className="label-picker-placeholder">
              <TagIcon size={13} />
              <span>{resolvedPlaceholder}</span>
            </span>
          )}
          <ChevronDownIcon size={13} className={`label-picker-chevron ${open ? "is-open" : ""}`} />
        </button>

        {value && !disabled && (
          <button
            type="button"
            className="label-picker-clear-btn"
            onClick={(e) => {
              e.stopPropagation();
              onChange("");
            }}
            aria-label={t(($) => $.createTaskModal.clearLabel)}
            title={t(($) => $.createTaskModal.clearLabel)}
          >
            <XIcon size={12} />
          </button>
        )}
      </div>

      {open && (
        <div className="label-picker-popover" role="listbox" aria-label={resolvedAriaLabel}>
          <div className="label-picker-search-row">
            <SearchIcon size={13} className="label-picker-search-icon" />
            <input
              ref={searchInputRef}
              type="text"
              className="label-picker-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (exactMatch) {
                    onChange(exactMatch.name);
                    setQuery("");
                    setOpen(false);
                  } else if (filteredLabels.length === 1 && trimmedQuery) {
                    onChange(filteredLabels[0].name);
                    setQuery("");
                    setOpen(false);
                  } else if (trimmedQuery) {
                    void handleCreateAndSelect();
                  }
                }
              }}
              placeholder={resolvedPlaceholder}
            />
          </div>

          <div className="label-picker-options">
            {filteredLabels.map((lbl) => {
              const isSelected = lbl.name === value;
              return (
                <button
                  key={lbl.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`label-picker-option ${isSelected ? "is-selected" : ""}`}
                  onClick={() => {
                    onChange(isSelected ? "" : lbl.name);
                    setQuery("");
                    setOpen(false);
                  }}
                >
                  <span
                    className="label-picker-swatch"
                    style={{ backgroundColor: lbl.color }}
                    aria-hidden="true"
                  />
                  <span className="label-picker-option-name">{lbl.name}</span>
                  {lbl.assignedTaskCount > 0 && (
                    <span className="label-picker-option-count">{lbl.assignedTaskCount}</span>
                  )}
                  {isSelected && <CheckIcon size={12} className="label-picker-option-check" />}
                </button>
              );
            })}

            {filteredLabels.length === 0 && !trimmedQuery && (
              <p className="label-picker-empty-msg">
                {t(($) => $.createTaskModal.noLabelsYet)}
              </p>
            )}
          </div>

          {trimmedQuery && !exactMatch && (
            <div className="label-picker-create-box">
              {onCreateLabel && (
                <div className="label-picker-color-dots" role="group" aria-label={t(($) => $.settings.taskLabelColor)}>
                  {LABEL_COLOR_PRESETS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`label-picker-color-dot ${newColor === c ? "is-active" : ""}`}
                      style={{ backgroundColor: c }}
                      onClick={() => setNewColor(c)}
                      aria-label={c}
                    />
                  ))}
                </div>
              )}
              <button
                type="button"
                className="label-picker-create-btn"
                disabled={isCreating}
                onClick={() => void handleCreateAndSelect()}
              >
                <PlusIcon size={13} />
                <span>
                  {t(($) => $.createTaskModal.create, { trimmedQuery })}
                </span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
