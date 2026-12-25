import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../../lib/i18n";
import { XIcon } from "../shared/Icons";

const POPOVER_WIDTH = 300;
const VIEWPORT_MARGIN = 8;
const ANCHOR_GAP = 6;

export interface CalendarGroupPopoverProps {
  anchor: HTMLElement;
  kind: "meetings" | "cancelled" | "input" | "output" | "deadlines";
  title: string;
  dateLabel: string;
  onClose: () => void;
  children: ReactNode;
}

/**
 * Floating list of one day's group (meetings, tasks or deadlines), anchored
 * to the group chip that opened it. Rendered in a portal so it is never
 * clipped by the calendar grid; closes on outside click, Escape, scroll or
 * resize.
 */
export function CalendarGroupPopover({
  anchor,
  kind,
  title,
  dateLabel,
  onClose,
  children,
}: CalendarGroupPopoverProps) {
  const { t, dir } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    const rect = anchor.getBoundingClientRect();
    const height = ref.current?.offsetHeight ?? 0;
    const width = Math.min(POPOVER_WIDTH, window.innerWidth - VIEWPORT_MARGIN * 2);
    const preferredLeft = dir === "rtl" ? rect.right - width : rect.left;
    const left = Math.min(
      Math.max(preferredLeft, VIEWPORT_MARGIN),
      window.innerWidth - width - VIEWPORT_MARGIN,
    );
    const below = rect.bottom + ANCHOR_GAP;
    const fitsBelow = below + height <= window.innerHeight - VIEWPORT_MARGIN;
    const top = fitsBelow ? below : Math.max(VIEWPORT_MARGIN, rect.top - ANCHOR_GAP - height);
    setPosition({ top, left });
  }, [anchor, dir]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (ref.current?.contains(target) || anchor.contains(target)) return;
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        anchor.focus();
      }
    };
    const onViewportChange = (event: Event) => {
      if (event.target instanceof Node && ref.current?.contains(event.target)) return;
      onClose();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onViewportChange, true);
    window.addEventListener("resize", onViewportChange);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onViewportChange, true);
      window.removeEventListener("resize", onViewportChange);
    };
  }, [anchor, onClose]);

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={`${title} · ${dateLabel}`}
      dir={dir}
      className={`calendar-group-popover is-${kind}`}
      style={{
        top: position?.top ?? 0,
        left: position?.left ?? 0,
        width: Math.min(POPOVER_WIDTH, window.innerWidth - VIEWPORT_MARGIN * 2),
        visibility: position ? "visible" : "hidden",
      }}
    >
      <div className="calendar-group-popover-head">
        <div className="calendar-group-popover-heading">
          <strong>{title}</strong>
          <span>{dateLabel}</span>
        </div>
        <button
          type="button"
          className="icon-btn calendar-group-popover-close"
          aria-label={t(($) => $.common.close)}
          title={t(($) => $.common.close)}
          onClick={onClose}
        >
          <XIcon size={14} />
        </button>
      </div>
      <div className="calendar-group-popover-list">{children}</div>
    </div>,
    document.body,
  );
}
