import { useEffect, type ReactNode } from "react";
import { XIcon } from "./Icons";
import { useI18n } from "../../lib/i18n";

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
  className?: string;
  closeOnBackdropClick?: boolean;
  closeOnEscape?: boolean;
  ariaLabel?: string;
}

export function Modal({
  isOpen,
  onClose,
  title,
  subtitle,
  children,
  footer,
  size = "md",
  className = "",
  closeOnBackdropClick = true,
  closeOnEscape = true,
  ariaLabel,
}: ModalProps) {
  const { t } = useI18n();
  useEffect(() => {
    if (!isOpen || !closeOnEscape) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, closeOnEscape, onClose]);

  if (!isOpen) return null;

  const sizeClass = size === "sm" ? "modal-card-sm" : size === "lg" ? "modal-card-lg" : size === "xl" ? "modal-card-xl" : "";

  return (
    <div
      className="modal-backdrop"
      onClick={closeOnBackdropClick ? onClose : undefined}
      role="presentation"
    >
      <div
        className={`modal-card ${sizeClass} ${className}`}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : ariaLabel}
        onClick={(e) => e.stopPropagation()}
      >
        {(title || subtitle) && (
          <div className="modal-header">
            <div>
              {title && (typeof title === "string" ? <h3 className="modal-title">{title}</h3> : title)}
              {subtitle && (typeof subtitle === "string" ? <p className="modal-subtitle">{subtitle}</p> : subtitle)}
            </div>
            <button
              type="button"
              className="modal-close"
              onClick={onClose}
              aria-label={t(($) => $.common.closeDialog)}
            >
              <XIcon size={16} />
            </button>
          </div>
        )}

        <div className="modal-body">{children}</div>

        {footer && <div className="modal-actions">{footer}</div>}
      </div>
    </div>
  );
}
