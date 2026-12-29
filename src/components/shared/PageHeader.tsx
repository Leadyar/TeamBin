import type { ReactNode } from "react";

export type PageHeaderProps = {
  /** Id for the heading, so the page section can point aria-labelledby at it. */
  titleId: string;
  title: ReactNode;
  /** Only for something the page itself does not show, e.g. what is late. */
  subtitle?: ReactNode;
  /** A line above the title, e.g. a person's team. */
  eyebrow?: ReactNode;
  /** Shown before the title block, e.g. a person's avatar. */
  leading?: ReactNode;
  /** Buttons on the end side, e.g. the page's primary action. */
  actions?: ReactNode;
  className?: string;
};

/**
 * The header every screen starts with, on the canvas rather than in a card:
 * the page title as the one h1, and the page's actions on the end side.
 * Matches the board pages' header (Home, Follow-ups, Review…), which share its
 * classes and CSS.
 */
export function PageHeader({ titleId, title, subtitle, eyebrow, leading, actions, className = "" }: PageHeaderProps) {
  return (
    <header className={`task-board-header page-header ${className}`.trim()}>
      {leading && <div className="page-header-leading">{leading}</div>}
      <div className="task-board-heading">
        {eyebrow && (
          <div className="task-board-eyebrow">
            <span className="task-board-workspace-dot" aria-hidden="true" />
            {eyebrow}
          </div>
        )}
        <h1 id={titleId}>{title}</h1>
        {subtitle && <p className="task-board-subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="task-board-header-end page-header-actions">{actions}</div>}
    </header>
  );
}
