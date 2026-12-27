import type { ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import { XIcon } from "./Icons";

/** The messages of a page, at the bottom of the screen. Keep it mounted, so screen readers hear new ones. */
export function PageNotices({ children }: { children: ReactNode }) {
  return (
    <div className="page-notices" role="status" aria-atomic="false">
      {children}
    </div>
  );
}

export interface PageNoticeProps {
  children: ReactNode;
  isError?: boolean;
  action?: { icon: ReactNode; label: string; busy?: boolean; onClick: () => void };
  onDismiss: () => void;
}

export function PageNotice({ children, isError = false, action, onDismiss }: PageNoticeProps) {
  const { t } = useI18n();
  return (
    <div className={`page-notice ${isError ? "is-error" : ""}`}>
      <span className="page-notice-text">{children}</span>
      {action && (
        <button type="button" className="page-notice-action" aria-disabled={action.busy} onClick={action.onClick}>
          {action.icon}
          <span>{action.label}</span>
        </button>
      )}
      <button
        type="button"
        className="page-notice-close"
        aria-label={isError ? t(($) => $.common.dismissError) : t(($) => $.common.dismissFeedback)}
        onClick={onDismiss}
      >
        <XIcon size={14} />
      </button>
    </div>
  );
}
