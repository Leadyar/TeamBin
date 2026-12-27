import { useEffect, useRef, useState, type ReactNode } from "react";
import { trapTab } from "../../lib/focusTrap";
import { useI18n } from "../../lib/i18n";
import { XIcon } from "../shared/Icons";

const INNER_POPOVER_SELECTOR =
  ".datepicker-popover, .assignee-picker-menu, .priority-select-menu, .rich-code-menu-dropdown";

export interface FollowUpModalShellProps {
  isOpen: boolean;
  onClose: () => void;
  /** While it saves, the dialog stays open so that an error is not lost. */
  busy?: boolean;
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
  busy = false,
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
  /** True once something was typed: then Escape or a click outside asks first. */
  const edited = useRef(false);
  const [askDiscard, setAskDiscard] = useState(false);
  const keepEditingRef = useRef<HTMLButtonElement>(null);
  /** Read while rendering, because a field inside takes the focus before any effect runs. */
  const opener = useRef<Element | null>(null);
  if (!isOpen) opener.current = null;
  else if (typeof document !== "undefined") opener.current ??= document.activeElement;

  useEffect(() => {
    if (!isOpen) return;
    const previous = opener.current;
    edited.current = false;
    setAskDiscard(false);
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [isOpen]);

  useEffect(() => {
    if (askDiscard) keepEditingRef.current?.focus();
  }, [askDiscard]);

  function close() {
    if (!busy) onClose();
  }

  function leave() {
    if (edited.current && !busy) setAskDiscard(true);
    else close();
  }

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
        if (askDiscard) setAskDiscard(false);
        else leave();
        return;
      }

      if (onSubmitShortcut && (event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        onSubmitShortcut();
      }
    }

    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  });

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
      // Not onClick: a text selection that ends outside the card is not a click on the backdrop.
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        leave();
      }}
    >
      <div
        ref={panelRef}
        className={`modal-card followup-modal-card ${sizeClass}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onInput={() => {
          edited.current = true;
        }}
        onKeyDown={(event) => trapTab(event, panelRef.current)}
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
            onClick={close}
            aria-label={t(($) => $.common.close)}
          >
            <XIcon size={16} />
          </button>
        </div>

        <div className="followup-modal-body">{children}</div>

        {askDiscard ? (
          <div className="followup-modal-footer" role="alert">
            <div className="followup-modal-footer-row">
              <span>{t(($) => $.followupsHub.discardQuestion)}</span>
              <div className="followup-modal-footer-actions">
                <button ref={keepEditingRef} type="button" className="btn-ghost" onClick={() => setAskDiscard(false)}>
                  {t(($) => $.followupsHub.keepEditing)}
                </button>
                <button type="button" className="btn-danger-solid" onClick={close}>
                  {t(($) => $.followupsHub.discardBtn)}
                </button>
              </div>
            </div>
          </div>
        ) : (
          footer && <div className="followup-modal-footer">{footer}</div>
        )}
      </div>
    </div>
  );
}
