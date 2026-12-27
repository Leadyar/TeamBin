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
  /** Something differs from the start values: then only Cancel closes without a question. */
  isDirty?: boolean;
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
  isDirty = false,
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
  const [askDiscard, setAskDiscard] = useState(false);
  const keepEditingRef = useRef<HTMLButtonElement>(null);
  /** The field to go back to when the user keeps editing. */
  const lastField = useRef<HTMLElement | null>(null);
  /** A picker closes on pointerdown, so mousedown is too late to see that it was open. */
  const pressClosesPicker = useRef(false);
  /** Read while rendering, because a field inside takes the focus before any effect runs. */
  const opener = useRef<Element | null>(null);
  if (!isOpen) opener.current = null;
  else if (typeof document !== "undefined") opener.current ??= document.activeElement;

  useEffect(() => {
    if (!isOpen) return;
    const previous = opener.current;
    setAskDiscard(false);
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!askDiscard) return;
    keepEditingRef.current?.focus();
    return () => {
      if (lastField.current?.isConnected) lastField.current.focus();
    };
  }, [askDiscard]);

  useEffect(() => {
    // The focus starts in the dialog, and comes back when the focused control disappears.
    const panel = panelRef.current;
    const active = document.activeElement;
    if (panel && !panel.contains(active) && (active === document.body || active === opener.current)) panel.focus();
  });

  function hasOpenPicker() {
    return Boolean(panelRef.current?.querySelector(INNER_POPOVER_SELECTOR));
  }

  function close() {
    if (busy) return;
    setAskDiscard(false);
    onClose();
  }

  function leave() {
    if (askDiscard) return;
    if (!isDirty || busy) return close();
    setAskDiscard(true);
  }

  useEffect(() => {
    if (!isOpen) return;

    function handleKeyDown(event: KeyboardEvent) {
      // The search or the shortcuts help can be open above this dialog, and then the keys are theirs.
      const layers = document.querySelectorAll('[aria-modal="true"]:not(.drawer-backdrop)');
      if ([...layers].some((layer) => layer !== panelRef.current)) return;

      if (event.key === "Escape") {
        if (hasOpenPicker()) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (askDiscard) setAskDiscard(false);
        else leave();
        return;
      }

      // A held Enter on "Keep editing" continues in the field, where it would save the form.
      if (event.key === "Enter" && event.repeat && event.target instanceof HTMLInputElement) {
        event.preventDefault();
        return;
      }

      if (onSubmitShortcut && (event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        if (!askDiscard) onSubmitShortcut();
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
      onPointerDown={() => {
        pressClosesPicker.current = hasOpenPicker();
      }}
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        if (!pressClosesPicker.current) leave();
      }}
    >
      <div
        ref={panelRef}
        className={`modal-card followup-modal-card ${sizeClass}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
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
            onClick={leave}
            aria-label={t(($) => $.common.close)}
          >
            <XIcon size={16} />
          </button>
        </div>

        <div
          className="followup-modal-body"
          inert={askDiscard}
          onFocus={(event) => {
            lastField.current = event.target;
          }}
        >
          {children}
        </div>

        {askDiscard ? (
          <div key="question" className="followup-modal-footer" role="alert">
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
          footer && (
            <div
              key="footer"
              className="followup-modal-footer"
              // The second half of a double click on "Keep editing" lands on Cancel.
              onClickCapture={(event) => {
                if (event.detail > 1) event.stopPropagation();
              }}
            >
              {footer}
            </div>
          )
        )}
      </div>
    </div>
  );
}
