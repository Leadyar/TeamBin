import { createContext, useContext, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n";

/** The active workspace's name, for the eyebrow every page header shows. */
export const PageWorkspaceContext = createContext<string | null>(null);

export type PageHeaderProps = {
  /** Id for the heading, so the page section can point aria-labelledby at it. */
  titleId: string;
  title: ReactNode;
  subtitle?: ReactNode;
  /** Replaces the "Workspace · name" eyebrow, e.g. with a person's team. */
  eyebrow?: ReactNode;
  /** Shown before the title block, e.g. a person's avatar. */
  leading?: ReactNode;
  /** Buttons on the end side, e.g. the page's primary action. */
  actions?: ReactNode;
  className?: string;
};

/**
 * The header every screen starts with, on the canvas rather than in a card:
 * workspace eyebrow, the page title as the one h1, a summary line, and the
 * page's actions on the end side. Matches the board pages' header (Home,
 * Follow-ups, Review…), which share its classes and CSS.
 */
export function PageHeader({ titleId, title, subtitle, eyebrow, leading, actions, className = "" }: PageHeaderProps) {
  const { t } = useI18n();
  const workspaceName = useContext(PageWorkspaceContext);

  return (
    <header className={`task-board-header page-header ${className}`.trim()}>
      {leading && <div className="page-header-leading">{leading}</div>}
      <div className="task-board-heading">
        <div className="task-board-eyebrow">
          <span className="task-board-workspace-dot" aria-hidden="true" />
          {eyebrow ?? (
            <>
              <span>{t(($) => $.nav.workspaceEyebrow)}</span>
              {workspaceName && (
                <>
                  <span className="task-board-eyebrow-separator" aria-hidden="true">
                    ·
                  </span>
                  <span className="task-board-workspace-name">{workspaceName}</span>
                </>
              )}
            </>
          )}
        </div>
        <div className="task-board-title-row">
          <h1 id={titleId}>{title}</h1>
        </div>
        {subtitle && <p className="task-board-subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="task-board-header-end page-header-actions">{actions}</div>}
    </header>
  );
}
