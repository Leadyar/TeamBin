import {
  useState,
  useEffect,
  useMemo,
  useRef,
  type KeyboardEvent,
  type ChangeEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { intlLocale, useI18n } from "../../lib/i18n";
import {
  getWorkingHoursConfig,
  WORKING_HOURS_CHANGED_EVENT,
  type WorkingHoursConfig,
} from "../../lib/workingHours";

export type TimePickerProps = {
  value: string; // "HH:mm"
  onChange: (nextTime: string) => void;
  disabled?: boolean;
  compact?: boolean;
  showPresets?: boolean;
  className?: string;
  ariaLabel?: string;
};

export function parseTime(raw: string): { hour: number; minute: number } {
  if (!raw || typeof raw !== "string") {
    return { hour: 12, minute: 0 };
  }
  const [hStr, mStr] = raw.split(":");
  const h = parseInt(hStr ?? "", 10);
  const m = parseInt(mStr ?? "", 10);
  return {
    hour: isNaN(h) ? 12 : Math.max(0, Math.min(23, h)),
    minute: isNaN(m) ? 0 : Math.max(0, Math.min(59, m)),
  };
}

export function formatTime(hour: number, minute: number): string {
  const h = Math.max(0, Math.min(23, hour));
  const m = Math.max(0, Math.min(59, minute));
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function getRelativeTimePreset(deltaMinutes: number): string {
  const d = new Date(Date.now() + deltaMinutes * 60_000);
  return formatTime(d.getHours(), d.getMinutes());
}

const HOUR_TICKS = [0, 3, 6, 9, 12, 15, 18, 21, 24];
const MINUTE_TICKS = [0, 15, 30, 45, 59];

export function TimePicker({
  value,
  onChange,
  disabled = false,
  compact = false,
  className = "",
  ariaLabel,
}: TimePickerProps) {
  const { locale, t } = useI18n();
  const { hour, minute } = useMemo(() => parseTime(value), [value]);

  const hourInputRef = useRef<HTMLInputElement>(null);
  const minuteInputRef = useRef<HTMLInputElement>(null);

  const [rawHour, setRawHour] = useState(() => String(hour).padStart(2, "0"));
  const [rawMinute, setRawMinute] = useState(() => String(minute).padStart(2, "0"));

  useEffect(() => {
    setRawHour(String(hour).padStart(2, "0"));
  }, [hour]);

  useEffect(() => {
    setRawMinute(String(minute).padStart(2, "0"));
  }, [minute]);

  const [activeDrag, setActiveDrag] = useState<"hour" | "minute" | null>(null);
  const hourTrackRef = useRef<HTMLDivElement>(null);
  const minuteTrackRef = useRef<HTMLDivElement>(null);

  const [workingHoursConfig, setWorkingHoursConfig] = useState<WorkingHoursConfig>(() =>
    getWorkingHoursConfig(),
  );

  useEffect(() => {
    const refresh = () => setWorkingHoursConfig(getWorkingHoursConfig());
    window.addEventListener(WORKING_HOURS_CHANGED_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(WORKING_HOURS_CHANGED_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  const { startHourNum, endHourNum } = useMemo(() => {
    const s = parseInt(workingHoursConfig.startHour.split(":")[0], 10);
    const e = parseInt(workingHoursConfig.endHour.split(":")[0], 10);
    return {
      startHourNum: isNaN(s) ? 9 : Math.max(0, Math.min(23, s)),
      endHourNum: isNaN(e) ? 17 : Math.max(0, Math.min(24, e)),
    };
  }, [workingHoursConfig]);

  const isWorkingTimeNow = useMemo(() => {
    if (!workingHoursConfig.enabled) return true;
    return hour >= startHourNum && hour < endHourNum;
  }, [workingHoursConfig.enabled, hour, startHourNum, endHourNum]);

  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );

  function stepHour(delta: number) {
    if (disabled) return;
    const nextH = (hour + delta + 24) % 24;
    onChange(formatTime(nextH, minute));
  }

  function stepMinute(delta: number) {
    if (disabled) return;
    const nextM = (minute + delta + 60) % 60;
    onChange(formatTime(hour, nextM));
  }

  function handleHourChange(e: ChangeEvent<HTMLInputElement>) {
    const text = e.target.value.replace(/\D/g, "").slice(0, 2);
    setRawHour(text);
    if (text.length > 0) {
      const num = parseInt(text, 10);
      if (!isNaN(num) && num >= 0 && num <= 23) {
        onChange(formatTime(num, minute));
        if (text.length === 2 || num >= 3) {
          minuteInputRef.current?.focus();
          minuteInputRef.current?.select();
        }
      }
    }
  }

  function handleHourBlur() {
    const num = parseInt(rawHour, 10);
    const finalH = isNaN(num) ? hour : Math.max(0, Math.min(23, num));
    setRawHour(String(finalH).padStart(2, "0"));
    onChange(formatTime(finalH, minute));
  }

  function handleMinuteChange(e: ChangeEvent<HTMLInputElement>) {
    const text = e.target.value.replace(/\D/g, "").slice(0, 2);
    setRawMinute(text);
    if (text.length > 0) {
      const num = parseInt(text, 10);
      if (!isNaN(num) && num >= 0 && num <= 59) {
        onChange(formatTime(hour, num));
      }
    }
  }

  function handleMinuteBlur() {
    const num = parseInt(rawMinute, 10);
    const finalM = isNaN(num) ? minute : Math.max(0, Math.min(59, num));
    setRawMinute(String(finalM).padStart(2, "0"));
    onChange(formatTime(hour, finalM));
  }

  function handleHourKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowUp") {
      e.preventDefault();
      stepHour(1);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      stepHour(-1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      minuteInputRef.current?.focus();
      minuteInputRef.current?.select();
    } else if (e.key === "Enter") {
      (e.target as HTMLInputElement).blur();
    }
  }

  function handleMinuteKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowUp") {
      e.preventDefault();
      stepMinute(e.shiftKey ? 5 : 1);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      stepMinute(e.shiftKey ? -5 : -1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      hourInputRef.current?.focus();
      hourInputRef.current?.select();
    } else if (
      e.key === "Backspace" &&
      (rawMinute === "" || (e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === rawMinute.length))
    ) {
      e.preventDefault();
      hourInputRef.current?.focus();
      hourInputRef.current?.select();
    } else if (e.key === "Enter") {
      (e.target as HTMLInputElement).blur();
    }
  }

  // Pointer drag handler for Hour track
  function handleHourPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (disabled) return;
    e.preventDefault();
    setActiveDrag("hour");

    const track = hourTrackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();

    const updateHour = (clientX: number) => {
      const fraction = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      const nextH = Math.min(23, Math.max(0, Math.round(fraction * 23)));
      onChange(formatTime(nextH, minute));
    };

    updateHour(e.clientX);

    const onPointerMove = (ev: PointerEvent) => {
      ev.preventDefault();
      updateHour(ev.clientX);
    };

    const onPointerUp = () => {
      setActiveDrag(null);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  }

  // Pointer drag handler for Minute track
  function handleMinutePointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (disabled) return;
    e.preventDefault();
    setActiveDrag("minute");

    const track = minuteTrackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();

    const updateMinute = (clientX: number) => {
      const fraction = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      const nextM = Math.min(59, Math.max(0, Math.round(fraction * 59)));
      onChange(formatTime(hour, nextM));
    };

    updateMinute(e.clientX);

    const onPointerMove = (ev: PointerEvent) => {
      ev.preventDefault();
      updateMinute(ev.clientX);
    };

    const onPointerUp = () => {
      setActiveDrag(null);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  }

  function handleHourThumbKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      e.preventDefault();
      stepHour(1);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      e.preventDefault();
      stepHour(-1);
    } else if (e.key === "Home") {
      e.preventDefault();
      onChange(formatTime(0, minute));
    } else if (e.key === "End") {
      e.preventDefault();
      onChange(formatTime(23, minute));
    }
  }

  function handleMinuteThumbKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      e.preventDefault();
      stepMinute(e.shiftKey ? 1 : 5);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      e.preventDefault();
      stepMinute(e.shiftKey ? -1 : -5);
    } else if (e.key === "Home") {
      e.preventDefault();
      onChange(formatTime(hour, 0));
    } else if (e.key === "End") {
      e.preventDefault();
      onChange(formatTime(hour, 59));
    }
  }

  // Segment percentages for hour track
  const startRatio = (startHourNum / 24) * 100;
  const workRatio = ((endHourNum - startHourNum) / 24) * 100;
  const endRatio = ((24 - endHourNum) / 24) * 100;

  const hourThumbPercent = (hour / 23) * 100;
  const minuteThumbPercent = (minute / 59) * 100;

  return (
    <div
      className={`dual-timeline-timepicker ${compact ? "compact" : ""} ${disabled ? "is-disabled" : ""} ${className}`}
      role="group"
      aria-label={ariaLabel ?? t(($) => $.calendar.timeLabel)}
    >
      {/* Header: Unified interactive input card with integrated working hours status */}
      <div className="timeline-header-row">
        <div
          className={`timeline-unified-input ${isWorkingTimeNow ? "is-working" : "is-off"}`}
        >
          <div className="timeline-input-segments">
            <input
              ref={hourInputRef}
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={2}
              className="timeline-segment-input"
              value={rawHour}
              onChange={handleHourChange}
              onBlur={handleHourBlur}
              onKeyDown={handleHourKeyDown}
              onFocus={(e) => e.target.select()}
              aria-label={t(($) => $.timePicker.hoursLabel)}
            />
            <span className="timeline-segment-colon" aria-hidden="true">:</span>
            <input
              ref={minuteInputRef}
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={2}
              className="timeline-segment-input"
              value={rawMinute}
              onChange={handleMinuteChange}
              onBlur={handleMinuteBlur}
              onKeyDown={handleMinuteKeyDown}
              onFocus={(e) => e.target.select()}
              aria-label={t(($) => $.timePicker.minutesLabel)}
            />
          </div>

          <div className="timeline-integrated-status">
            <span className="timeline-status-dot" aria-hidden="true" />
            <span className="timeline-status-text">
              {isWorkingTimeNow ? t(($) => $.timePicker.workingHoursZone) : t(($) => $.timePicker.outsideWorkingHoursZone)}
            </span>
          </div>
        </div>
      </div>

      {/* TRACK 1: HOURS (24 Hours with delicate zones and ticks) */}
      <div className="timeline-slider-section">
        <div className="timeline-slider-labels-top">
          {HOUR_TICKS.map((h) => {
            const pos = (h / 24) * 100;
            return (
              <span
                key={`h-lbl-${h}`}
                className="timeline-tick-label"
                style={{ left: `${pos}%` }}
              >
                {numFmt.format(h)}
              </span>
            );
          })}
        </div>

        <div
          ref={hourTrackRef}
          className={`timeline-track timeline-track-hour ${activeDrag === "hour" ? "is-dragging" : ""}`}
          onPointerDown={handleHourPointerDown}
        >
          {/* Segment 1: Off-hours morning (Red) */}
          <div
            className="timeline-zone timeline-zone-off"
            style={{ width: `${startRatio}%` }}
            title={`${t(($) => $.timePicker.outsideWorkingHoursZone)} (00:00 - ${startHourNum}:00)`}
          />
          {/* Segment 2: Working hours (Green) */}
          <div
            className="timeline-zone timeline-zone-work"
            style={{ width: `${workRatio}%` }}
            title={`${t(($) => $.timePicker.workingHoursZone)} (${startHourNum}:00 - ${endHourNum}:00)`}
          />
          {/* Segment 3: Off-hours evening (Red) */}
          <div
            className="timeline-zone timeline-zone-off"
            style={{ width: `${endRatio}%` }}
            title={`${t(($) => $.timePicker.outsideWorkingHoursZone)} (${endHourNum}:00 - 24:00)`}
          />

          {/* Hour Thumb */}
          <div
            className={`timeline-thumb ${activeDrag === "hour" ? "is-active" : ""}`}
            style={{ left: `${hourThumbPercent}%` }}
            tabIndex={disabled ? -1 : 0}
            role="slider"
            aria-label={t(($) => $.timePicker.hoursLabel)}
            aria-valuemin={0}
            aria-valuemax={23}
            aria-valuenow={hour}
            aria-valuetext={`${hour} ${t(($) => $.timePicker.hoursLabel)}`}
            onKeyDown={handleHourThumbKeyDown}
          >
            <span className="timeline-thumb-tooltip">{numFmt.format(hour)}</span>
          </div>
        </div>
      </div>

      {/* TRACK 2: MINUTES (00 to 59 - Visually uniform with Track 1) */}
      <div className="timeline-slider-section minute-section">
        <div className="timeline-slider-labels-top">
          {MINUTE_TICKS.map((m) => {
            const pos = (m / 59) * 100;
            return (
              <span
                key={`m-lbl-${m}`}
                className="timeline-tick-label"
                style={{ left: `${pos}%` }}
              >
                {String(m).padStart(2, "0").replace(/\d/g, (d) => numFmt.format(Number(d)))}
              </span>
            );
          })}
        </div>

        <div
          ref={minuteTrackRef}
          className={`timeline-track timeline-track-minute ${activeDrag === "minute" ? "is-dragging" : ""}`}
          onPointerDown={handleMinutePointerDown}
        >
          {/* Subtle tick markers every 5 minutes */}
          {Array.from({ length: 12 }).map((_, i) => {
            const tickM = i * 5;
            const pos = (tickM / 59) * 100;
            return <div key={`m-tick-${tickM}`} className="timeline-subtick" style={{ left: `${pos}%` }} />;
          })}

          {/* Minute Thumb */}
          <div
            className={`timeline-thumb minute-thumb ${activeDrag === "minute" ? "is-active" : ""}`}
            style={{ left: `${minuteThumbPercent}%` }}
            tabIndex={disabled ? -1 : 0}
            role="slider"
            aria-label={t(($) => $.timePicker.minutesLabel)}
            aria-valuemin={0}
            aria-valuemax={59}
            aria-valuenow={minute}
            aria-valuetext={`${minute} ${t(($) => $.timePicker.minutesLabel)}`}
            onKeyDown={handleMinuteThumbKeyDown}
          >
            <span className="timeline-thumb-tooltip">
              {String(minute).padStart(2, "0").replace(/\d/g, (d) => numFmt.format(Number(d)))}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
