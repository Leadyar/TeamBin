import type { Workspace } from "../../lib/tauri";
import { formatDayHeading } from "../../lib/format";
import { useI18n, type CalendarSystem } from "../../lib/i18n";
import { ExternalLinkIcon, FlagIcon, PlusIcon, XIcon } from "../shared/Icons";

export type WidgetMode = "popover" | "hud" | "widget";

export interface WidgetHeaderProps {
  allWorkspaces: Workspace[];
  workspace: Workspace;
  urgentDeadlineCount: number;
  todayKey: string;
  locale: string;
  calendarSystem: CalendarSystem;
  numFmt: Intl.NumberFormat;
  mode: WidgetMode;
  onWorkspaceChange: (wsId: string) => void;
  onOpenCreateModal: () => void;
  onShowHud?: () => void;
  onOpenMain: () => void;
  onHideWindow: () => void;
}

export function WidgetHeader({
  allWorkspaces,
  workspace,
  urgentDeadlineCount,
  todayKey,
  locale,
  calendarSystem,
  numFmt,
  onWorkspaceChange,
  onOpenCreateModal,
  onOpenMain,
  onHideWindow,
}: WidgetHeaderProps) {
  const { t } = useI18n();

  return (
    <header className="widget-header">
      <div className="widget-header-info">
        <div className="widget-title-row">
          {allWorkspaces.length > 1 ? (
            <select
              className="widget-ws-select"
              value={workspace.id}
              onChange={(e) => onWorkspaceChange(e.target.value)}
              title={t(($) => $.nav.workspaceSwitcherTitle)}
              aria-label={t(($) => $.nav.workspaceSwitcherTitle)}
            >
              {allWorkspaces.map((ws) => (
                <option key={ws.id} value={ws.id}>
                  {ws.name}
                </option>
              ))}
            </select>
          ) : (
            <strong className="widget-ws-name" title={workspace.name}>
              {workspace.name}
            </strong>
          )}
          {urgentDeadlineCount > 0 && (
            <span
              className="deadline-chip urgency-today is-compact"
              data-tooltip={t(($) => $.deadline.urgentAlert, { count: urgentDeadlineCount })}
              aria-label={t(($) => $.deadline.urgentAlert, { count: urgentDeadlineCount })}
            >
              <FlagIcon size={10} /> {numFmt.format(urgentDeadlineCount)}
            </span>
          )}
        </div>
        {/* Date only: the active tab already shows the stage and its count */}
        <small className="block-small widget-subtitle">
          {formatDayHeading(todayKey, locale, calendarSystem)}
        </small>
      </div>
      <div className="widget-actions">
        <button
          type="button"
          className="widget-icon-btn widget-btn-add"
          aria-label={t(($) => $.today.createNewTaskBtn)}
          data-tooltip={t(($) => $.today.createNewTaskBtn)}
          onClick={onOpenCreateModal}
        >
          <PlusIcon size={14} />
        </button>
        <button
          type="button"
          className="widget-icon-btn"
          aria-label={t(($) => $.widget.openApp)}
          data-tooltip={t(($) => $.widget.openApp)}
          onClick={onOpenMain}
        >
          <ExternalLinkIcon size={14} />
        </button>
        <button
          type="button"
          className="widget-icon-btn widget-btn-close"
          aria-label={t(($) => $.widget.hide)}
          data-tooltip={t(($) => $.widget.hide)}
          onClick={onHideWindow}
        >
          <XIcon size={14} />
        </button>
      </div>
    </header>
  );
}
