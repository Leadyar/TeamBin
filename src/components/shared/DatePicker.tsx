import { useEffect, useMemo, useRef, useState } from "react";
import {
  dateKeyToJalali,
  formatDateKeyShort,
  gregorianMonthName,
  jalaliMonthLength,
  jalaliMonthName,
  jalaliToDateKey,
} from "../../lib/jalali";
import { intlLocale, useI18n } from "../../lib/i18n";
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon, ClockIcon, XIcon } from "./Icons";
import { TimePicker } from "./TimePicker";
import {
  getCalendarWeekdayOrder,
  getWorkingHoursConfig,
  isWithinWorkingHours,
  WORKING_HOURS_CHANGED_EVENT,
  type WorkingHoursConfig,
} from "../../lib/workingHours";

type DatePickerProps = {
  value: string;
  onChange: (nextValue: string) => void;
  mode?: "date" | "datetime";
  ariaLabel?: string;
  placeholder?: string;
  yearSelect?: boolean;
  clearable?: boolean;
  className?: string;
  compact?: boolean;
  disabled?: boolean;
  alignEnd?: boolean;
  workingHoursTimezone?: string;
};

type GridCell = {
  day: number;
  dateKey: string;
};

function todayIsoKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function splitDateTime(raw: string): { dateKey: string; timePart: string } {
  if (!raw) return { dateKey: todayIsoKey(), timePart: "17:00" };
  const [d, t] = raw.split("T");
  const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(d ?? "") ? d : todayIsoKey();
  const timePart = t && /^\d{2}:\d{2}/.test(t) ? t.slice(0, 5) : "17:00";
  return { dateKey, timePart };
}

/**
 * Unified calendar date & datetime picker supporting both Gregorian and Solar Hijri (Jalali).
 * Accepts and emits canonical Gregorian ISO strings (`YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`).
 */
export function DatePicker({
  value,
  onChange,
  mode = "date",
  ariaLabel,
  placeholder,
  yearSelect = false,
  clearable = false,
  className = "",
  compact = false,
  disabled = false,
  alignEnd = false,
  workingHoursTimezone,
}: DatePickerProps) {
  const { locale, dir, calendarSystem, t } = useI18n();
  const wrapRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [verticalPlacement, setVerticalPlacement] = useState<"bottom" | "top">("bottom");
  const [horizontalPlacement, setHorizontalPlacement] = useState<"start" | "end">(
    alignEnd ? "end" : "start",
  );
  const [workingHoursConfig, setWorkingHoursConfig] = useState<WorkingHoursConfig>(() =>
    getWorkingHoursConfig(),
  );

  useEffect(() => {
    const refreshWorkingHours = () => setWorkingHoursConfig(getWorkingHoursConfig());
    window.addEventListener(WORKING_HOURS_CHANGED_EVENT, refreshWorkingHours);
    window.addEventListener("storage", refreshWorkingHours);
    return () => {
      window.removeEventListener(WORKING_HOURS_CHANGED_EVENT, refreshWorkingHours);
      window.removeEventListener("storage", refreshWorkingHours);
    };
  }, []);

  const todayKey = useMemo(() => todayIsoKey(), []);
  const { dateKey: selectedDateKey, timePart } = useMemo(
    () => (mode === "datetime" ? splitDateTime(value) : { dateKey: value || todayKey, timePart: "17:00" }),
    [mode, value, todayKey],
  );

  const [viewYear, setViewYear] = useState<number>(() => {
    if (calendarSystem === "jalali") return dateKeyToJalali(selectedDateKey).jy;
    return Number(selectedDateKey.slice(0, 4)) || new Date().getFullYear();
  });
  const [viewMonth, setViewMonth] = useState<number>(() => {
    if (calendarSystem === "jalali") return dateKeyToJalali(selectedDateKey).jm;
    return Number(selectedDateKey.slice(5, 7)) || new Date().getMonth() + 1;
  });

  // Reset visible month to selected date & active calendar system whenever opened or system switches
  useEffect(() => {
    if (calendarSystem === "jalali") {
      const j = dateKeyToJalali(selectedDateKey);
      setViewYear(j.jy);
      setViewMonth(j.jm);
    } else {
      const [gy, gm] = selectedDateKey.split("-").map(Number);
      setViewYear(gy || new Date().getFullYear());
      setViewMonth(gm || new Date().getMonth() + 1);
    }
  }, [open, calendarSystem, selectedDateKey]);

  useEffect(() => {
    if (!open) return;
    function handleOutside(event: PointerEvent) {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }
    window.addEventListener("pointerdown", handleOutside);
    window.addEventListener("keydown", handleEscape);
    return () => {
      window.removeEventListener("pointerdown", handleOutside);
      window.removeEventListener("keydown", handleEscape);
    };
  }, [open]);

  // Compute placement (flip to top if not enough room below, flip/shift horizontally to fit container)
  useEffect(() => {
    if (!open) return;

    function computePlacement() {
      const wrap = wrapRef.current;
      if (!wrap) return;
      const rect = wrap.getBoundingClientRect();
      const popoverEl = popoverRef.current;
      const estimatedHeight = popoverEl?.offsetHeight || (mode === "datetime" ? 430 : 330);
      const estimatedWidth = popoverEl?.offsetWidth || 296;

      // 1. Viewport boundaries
      const viewportHeight = window.innerHeight;
      const viewportWidth = window.innerWidth;

      // 2. Nearest scrollable or dialog container
      let containerLeft = 8;
      let containerRight = viewportWidth - 8;
      let containerTop = 8;
      let containerBottom = viewportHeight - 8;

      let parent = wrap.parentElement;
      while (parent && parent !== document.body) {
        const style = window.getComputedStyle(parent);
        const hasOverflowY =
          style.overflowY === "auto" ||
          style.overflowY === "scroll" ||
          style.overflowY === "hidden";
        const hasOverflowX =
          style.overflowX === "auto" ||
          style.overflowX === "scroll" ||
          style.overflowX === "hidden";
        const isDialogOrModal =
          parent.getAttribute("role") === "dialog" ||
          parent.classList.contains("modal-panel") ||
          parent.classList.contains("create-task-modal-panel") ||
          parent.classList.contains("drawer-panel");

        if (hasOverflowY || hasOverflowX || isDialogOrModal) {
          const parentRect = parent.getBoundingClientRect();
          if (hasOverflowX || isDialogOrModal) {
            containerLeft = Math.max(containerLeft, parentRect.left + 8);
            containerRight = Math.min(containerRight, parentRect.right - 8);
          }
          if (hasOverflowY || isDialogOrModal) {
            containerTop = Math.max(containerTop, parentRect.top + 8);
            containerBottom = Math.min(containerBottom, parentRect.bottom - 8);
          }
          if (isDialogOrModal) break;
        }
        parent = parent.parentElement;
      }

      // Vertical placement
      const availableBelow = Math.max(0, containerBottom - rect.bottom);
      const availableAbove = Math.max(0, rect.top - containerTop);

      if (availableBelow < estimatedHeight + 8 && availableAbove > availableBelow) {
        setVerticalPlacement("top");
      } else {
        setVerticalPlacement("bottom");
      }

      // Horizontal placement
      let chosenPlacement: "start" | "end" = alignEnd ? "end" : "start";

      if (!alignEnd) {
        if (dir === "rtl") {
          // In RTL:
          // "start" means right: 0 (aligned to trigger's right edge). Popover extends left to rect.right - estimatedWidth.
          // "end" means left: 0 (aligned to trigger's left edge). Popover extends right to rect.left + estimatedWidth.
          const fitsStart = rect.right - estimatedWidth >= containerLeft;
          const fitsEnd = rect.left + estimatedWidth <= containerRight;
          if (!fitsStart && fitsEnd) {
            chosenPlacement = "end";
          } else {
            chosenPlacement = "start";
          }
        } else {
          // In LTR:
          // "start" means left: 0 (aligned to trigger's left edge). Popover extends right to rect.left + estimatedWidth.
          // "end" means right: 0 (aligned to trigger's right edge). Popover extends left to rect.right - estimatedWidth.
          const fitsStart = rect.left + estimatedWidth <= containerRight;
          const fitsEnd = rect.right - estimatedWidth >= containerLeft;
          if (!fitsStart && fitsEnd) {
            chosenPlacement = "end";
          } else {
            chosenPlacement = "start";
          }
        }
      }

      setHorizontalPlacement(chosenPlacement);

      // Fine-tune shift to ensure popover never clips on container edges
      let naturalLeft = 0;
      let naturalRight = 0;

      if (dir === "rtl") {
        if (chosenPlacement === "end") {
          naturalLeft = rect.left;
          naturalRight = rect.left + estimatedWidth;
        } else {
          naturalLeft = rect.right - estimatedWidth;
          naturalRight = rect.right;
        }
      } else {
        if (chosenPlacement === "end") {
          naturalLeft = rect.right - estimatedWidth;
          naturalRight = rect.right;
        } else {
          naturalLeft = rect.left;
          naturalRight = rect.left + estimatedWidth;
        }
      }

      let shiftX = 0;
      if (naturalLeft < containerLeft) {
        shiftX = containerLeft - naturalLeft;
      } else if (naturalRight > containerRight) {
        shiftX = containerRight - naturalRight;
      }

      if (popoverEl) {
        popoverEl.style.setProperty("--popover-shift-x", `${Math.round(shiftX)}px`);
      }
    }

    computePlacement();
    const rafId = requestAnimationFrame(computePlacement);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && popoverRef.current) {
      ro = new ResizeObserver(() => {
        computePlacement();
      });
      ro.observe(popoverRef.current);
    }

    window.addEventListener("resize", computePlacement, { passive: true });
    window.addEventListener("scroll", computePlacement, { passive: true, capture: true });
    return () => {
      cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener("resize", computePlacement);
      window.removeEventListener("scroll", computePlacement, { capture: true });
    };
  }, [open, mode, dir, alignEnd]);

  const { leadingBlanks, cells, monthHeading } = useMemo(() => {
    const numFmt = new Intl.NumberFormat(intlLocale(locale), {
      useGrouping: false,
    });

    if (calendarSystem === "jalali") {
      const firstKey = jalaliToDateKey(viewYear, viewMonth, 1);
      const [fy, fm, fd] = firstKey.split("-").map(Number);
      const firstUtc = new Date(Date.UTC(fy, fm - 1, fd, 12, 0, 0));
      // Jalali week starts Saturday (getUTCDay() === 6 -> 0, Sun 0 -> 1, ..., Fri 5 -> 6)
      const blanks = (firstUtc.getUTCDay() + 1) % 7;
      const len = jalaliMonthLength(viewYear, viewMonth);
      const nextCells: GridCell[] = [];
      for (let d = 1; d <= len; d++) {
        nextCells.push({ day: d, dateKey: jalaliToDateKey(viewYear, viewMonth, d) });
      }
      const mName = jalaliMonthName(locale, viewMonth);
      return {
        leadingBlanks: blanks,
        cells: nextCells,
        monthHeading: `${mName} ${numFmt.format(viewYear)}`,
      };
    }

    const firstUtc = new Date(Date.UTC(viewYear, viewMonth - 1, 1, 12, 0, 0));
    const blanks = firstUtc.getUTCDay(); // Gregorian week starts Sunday
    const len = new Date(Date.UTC(viewYear, viewMonth, 0)).getUTCDate();
    const nextCells: GridCell[] = [];
    for (let d = 1; d <= len; d++) {
      const key = `${viewYear}-${String(viewMonth).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      nextCells.push({ day: d, dateKey: key });
    }
    const mName = gregorianMonthName(locale, viewMonth);
    return {
      leadingBlanks: blanks,
      cells: nextCells,
      monthHeading: `${mName} ${numFmt.format(viewYear)}`,
    };
  }, [calendarSystem, locale, viewYear, viewMonth]);

  const weekdays =
    calendarSystem === "jalali" ? t(($) => $.calendar.weekdaysShortJalali, { returnObjects: true }) : t(($) => $.calendar.weekdaysShort, { returnObjects: true });
  const weekdayOrder = useMemo(() => getCalendarWeekdayOrder(calendarSystem), [calendarSystem]);
  const isNonWorkingDay = (dateKey: string): boolean => {
    if (!workingHoursConfig.enabled) return false;
    const [year, month, day] = dateKey.split("-").map(Number);
    const weekday = new Date(Date.UTC(year || 1970, (month || 1) - 1, day || 1, 12)).getUTCDay();
    return !workingHoursConfig.workingDays.includes(weekday);
  };
  const selectedDateOutsideWorkingHours = useMemo(() => {
    if (!workingHoursConfig.enabled) return false;
    const selectedAt = new Date(`${selectedDateKey}T${timePart}:00`);
    if (Number.isNaN(selectedAt.getTime())) return false;
    return !isWithinWorkingHours(
      selectedAt,
      workingHoursTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      workingHoursConfig,
    );
  }, [selectedDateKey, timePart, workingHoursConfig, workingHoursTimezone]);
  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );
  const localizedTimePart = useMemo(
    () => timePart.replace(/\d/g, (digit) => numFmt.format(Number(digit))),
    [numFmt, timePart],
  );

  const isPlaceholder = !value && Boolean(placeholder);
  const triggerLabel = useMemo(() => {
    if (!value && placeholder) {
      return placeholder;
    }
    const formattedDate = formatDateKeyShort(selectedDateKey, locale, calendarSystem);
    if (mode === "datetime") {
      return `${formattedDate} · ${localizedTimePart}`;
    }
    return formattedDate;
  }, [value, placeholder, selectedDateKey, locale, calendarSystem, mode, localizedTimePart]);

  const yearOptions = useMemo(() => {
    if (!yearSelect) return [];
    const maxYear =
      calendarSystem === "jalali"
        ? dateKeyToJalali(todayKey).jy
        : Number(todayKey.slice(0, 4)) || new Date().getFullYear();
    const minYear = maxYear - 100;
    const years: number[] = [];
    for (let y = maxYear; y >= minYear; y--) {
      years.push(y);
    }
    if (!years.includes(viewYear)) {
      years.push(viewYear);
      years.sort((a, b) => b - a);
    }
    return years;
  }, [yearSelect, calendarSystem, todayKey, viewYear]);

  function stepMonth(delta: number) {
    let nextMonth = viewMonth + delta;
    let nextYear = viewYear;
    if (nextMonth < 1) {
      nextMonth = 12;
      nextYear -= 1;
    } else if (nextMonth > 12) {
      nextMonth = 1;
      nextYear += 1;
    }
    setViewYear(nextYear);
    setViewMonth(nextMonth);
  }

  function selectDateKey(nextKey: string) {
    if (mode === "datetime") {
      onChange(`${nextKey}T${timePart}`);
    } else {
      onChange(nextKey);
      setOpen(false);
    }
  }

  function handleTimeChange(nextTime: string) {
    if (!nextTime) return;
    onChange(`${selectedDateKey}T${nextTime}`);
  }

  return (
    <div ref={wrapRef} className={`datepicker-wrap ${className}`}>
      <div className="datepicker-trigger-row">
        <button
          type="button"
          disabled={disabled}
          aria-label={ariaLabel}
          aria-expanded={open}
          className={`datepicker-trigger ${compact ? "datepicker-trigger-compact" : ""} ${
            isPlaceholder ? "is-placeholder" : ""
          }`}
          onClick={() => setOpen((o) => !o)}
        >
          <CalendarIcon size={13} />
          <span>{triggerLabel}</span>
        </button>
        {clearable && Boolean(value) && !disabled && (
          <button
            type="button"
            className="datepicker-clear-btn"
            aria-label={t(($) => $.common.close)}
            onClick={() => onChange("")}
          >
            <XIcon size={13} />
          </button>
        )}
      </div>

      {open && (
        <div
          ref={popoverRef}
          className={`datepicker-popover ${
            verticalPlacement === "top" ? "datepicker-popover-top" : ""
          } ${
            horizontalPlacement === "end" ? "datepicker-popover-end" : ""
          }`}
          role="dialog"
          aria-label={ariaLabel ?? t(($) => $.calendar.eyebrowPrefix)}
        >
          <div className="datepicker-header">
            <button
              type="button"
              className="icon-btn"
              aria-label={t(($) => $.calendar.prevAria)}
              onClick={() => stepMonth(-1)}
            >
              {dir === "rtl" ? <ChevronRightIcon size={15} /> : <ChevronLeftIcon size={15} />}
            </button>
            {yearSelect ? (
              <div className="datepicker-title-with-year">
                <strong className="datepicker-month-title">
                  {/* Strip a 4-digit year in Latin or Persian digits. */}
                  {monthHeading.replace(/\s*\d{4}|\s*[۰-۹]{4}/, "").trim() || monthHeading}
                </strong>
                <select
                  className="datepicker-year-select"
                  value={viewYear}
                  aria-label={ariaLabel ?? "Year"}
                  onChange={(e) => setViewYear(Number(e.target.value))}
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {numFmt.format(y)}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <strong className="datepicker-month-title">{monthHeading}</strong>
            )}
            <button
              type="button"
              className="icon-btn"
              aria-label={t(($) => $.calendar.nextAria)}
              onClick={() => stepMonth(1)}
            >
              {dir === "rtl" ? <ChevronLeftIcon size={15} /> : <ChevronRightIcon size={15} />}
            </button>
            <button
              type="button"
              className="datepicker-close-btn"
              aria-label={t(($) => $.common.close)}
              title={t(($) => $.common.close)}
              onClick={() => setOpen(false)}
            >
              <XIcon size={14} />
            </button>
          </div>

          <div className="datepicker-grid datepicker-weekdays">
            {weekdays.map((w, idx) => (
              <span
                key={`${w}-${idx}`}
                className={`datepicker-weekday ${
                  workingHoursConfig.enabled && !workingHoursConfig.workingDays.includes(weekdayOrder[idx])
                    ? "is-non-working-day"
                    : ""
                }`}
              >
                {w}
              </span>
            ))}
          </div>

          <div className="datepicker-grid">
            {Array.from({ length: leadingBlanks }).map((_, idx) => (
              <span key={`b-${idx}`} className="datepicker-blank" />
            ))}
            {cells.map((cell) => {
              const isSelected = cell.dateKey === selectedDateKey;
              const isToday = cell.dateKey === todayKey;
              const nonWorkingDay = isNonWorkingDay(cell.dateKey);
              return (
                <button
                  key={cell.dateKey}
                  type="button"
                  className={`datepicker-day ${isSelected ? "selected" : ""} ${isToday ? "is-today" : ""} ${nonWorkingDay ? "is-non-working-day" : ""}`}
                  aria-label={nonWorkingDay ? `${numFmt.format(cell.day)} · ${t(($) => $.calendar.outsideWorkingHours)}` : undefined}
                  onClick={() => selectDateKey(cell.dateKey)}
                >
                  {numFmt.format(cell.day)}
                </button>
              );
            })}
          </div>

          {mode === "datetime" && (
            <div className="datepicker-modern-time-section">
              <div className="datepicker-time-header">
                <ClockIcon size={12} />
                <span>{t(($) => $.calendar.timeLabel)}</span>
              </div>
              <TimePicker
                value={timePart}
                onChange={handleTimeChange}
                compact
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

