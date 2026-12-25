import { useEffect, useRef, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import { XIcon } from "../shared/Icons";

const INNER_POPOVER_SELECTOR =
  ".datepicker-popover, .assignee-picker-menu, .priority-select-menu, .rich-code-menu-dropdown";

export interface FollowUpModalShellProps {
  isOpen: boolean;
  onClose: () => void;
  titleId: string;
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  iconTone?: "accent" | "green" | "danger" | "amber";
  size?: "sm" | "md" | "lg";
  children: ReactNode;
  footer?: ReactNode;
  onSubmitShortcut?: () => void;
}

export function FollowUpModalShell({
  isOpen,
  onClose,
  titleId,
  title,
  subtitle,
  icon,
  iconTone = "accent",
  size = "md",
  children,
  footer,
  onSubmitShortcut,
}: FollowUpModalShellProps) {
  const { t } = useI18n();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        const hasOpenInnerPopover = Boolean(
          panelRef.current?.querySelector(INNER_POPOVER_SELECTOR),
        );
        if (hasOpenInnerPopover) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }

      if (onSubmitShortcut && (event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        onSubmitShortcut();
      }
    }

    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [isOpen, onClose, onSubmitShortcut]);

  if (!isOpen) return null;

  const sizeClass =
    size === "sm"
      ? "is-sm"
      : size === "lg"
        ? "is-lg"
        : "";

  return (
    <div
      className="modal-backdrop followups-modal-backdrop"
      role="presentation"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        className={`modal-card followup-modal-card ${sizeClass}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header followup-modal-header">
          <div className="modal-title-with-icon">
            {icon && (
              <div className={`modal-icon-badge tone-${iconTone}`} aria-hidden="true">
                {icon}
              </div>
            )}
            <div className="followup-modal-heading-copy">
              <h3 id={titleId}>{title}</h3>
              {subtitle && <p className="modal-subtitle">{subtitle}</p>}
            </div>
          </div>

          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            aria-label={t(($) => $.common.close)}
          >
            <XIcon size={16} />
          </button>
        </div>

        <div className="followup-modal-body">{children}</div>

        {footer && <div className="followup-modal-footer">{footer}</div>}
      </div>
    </div>
  );
}
