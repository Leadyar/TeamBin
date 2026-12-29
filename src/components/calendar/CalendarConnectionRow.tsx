import { FileSelectButton } from "../shared/FileSelectButton";
import { useState } from "react";
import type { CalendarConnection } from "../../lib/tauri/calendars";
import { formatInWorkspaceTimezone } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { CalendarConnectionDiagnostics } from "./CalendarConnectionDiagnostics";
import { AlertIcon, EditIcon, RefreshIcon, TrashIcon, UploadIcon } from "../shared/Icons";

export interface CalendarConnectionRowProps {
  conn: CalendarConnection;
  workspaceTimezone: string;
  autoSyncInterval: number;
  syncingId: string | null;
  evCount: number;
  providerLabel: string;
  onSync: (id: string) => Promise<void>;
  onEdit: (conn: CalendarConnection) => void;
  onToggle: (conn: CalendarConnection) => Promise<void>;
  onDeleteRequest: (conn: CalendarConnection) => void;
  onImportIcs: (id: string, icsText: string) => Promise<void>;
}

/** One linked calendar inside the "Connected calendars" settings card. */
export function CalendarConnectionRow({
  conn,
  workspaceTimezone,
  autoSyncInterval,
  syncingId,
  evCount,
  providerLabel,
  onSync,
  onEdit,
  onToggle,
  onDeleteRequest,
  onImportIcs,
}: CalendarConnectionRowProps) {
  const { t, locale, calendarSystem } = useI18n();
  const [isImporting, setIsImporting] = useState(false);
  const [icsDraft, setIcsDraft] = useState("");

  const isActive = conn.isActive === 1;
  const isLocal = conn.calendarUrl === "local://ics";
  const isBusy = syncingId === conn.id || syncingId === "__all__";
  const isOverdue =
    isActive &&
    !isLocal &&
    autoSyncInterval > 0 &&
    (!conn.lastSyncedAt ||
      Date.now() - new Date(conn.lastSyncedAt).getTime() > autoSyncInterval * 60 * 1000);
  const switchLabelId = `cal-conn-${conn.id}-label`;

  async function handleImport() {
    if (!icsDraft.trim() || syncingId !== null) return;
    await onImportIcs(conn.id, icsDraft);
    setIsImporting(false);
    setIcsDraft("");
  }

  return (
    <li className={`sx-row cal-conn ${isActive ? "" : "is-disabled"}`}>
      <div className="cal-conn-main">
        <span className="cal-conn-swatch" style={{ backgroundColor: conn.color }} aria-hidden="true" />
        <div className="sx-row-copy">
          <span className="cal-conn-title">
            <span className="sx-row-label" id={switchLabelId}>
              {conn.name}
            </span>
            <span className="sx-badge">{providerLabel}</span>
            {isOverdue && (
              <span className="sx-badge cal-conn-overdue" title={t(($) => $.schedule.syncOverdueTooltip)}>
                <AlertIcon size={11} />
                <span>{t(($) => $.schedule.syncOverdueLabel)}</span>
              </span>
            )}
          </span>
          <span className="sx-row-hint">
            {t(($) => $.schedule.connEventsCount, { count: evCount })}
            {" · "}
            {conn.lastSyncedAt
              ? `${t(($) => $.schedule.lastSyncedLabel)} ${formatInWorkspaceTimezone(
                  conn.lastSyncedAt,
                  workspaceTimezone,
                  locale,
                  calendarSystem,
                )}`
              : t(($) => $.schedule.neverSynced)}
          </span>
        </div>
      </div>

      <div className="sx-row-control sx-row-actions cal-conn-actions">
        {!isLocal && (
          <button
            type="button"
            className="sx-btn is-sm"
            disabled={syncingId !== null}
            onClick={() => void onSync(conn.id)}
            title={isOverdue ? t(($) => $.schedule.syncOverdueBtnTooltip) : t(($) => $.schedule.refreshEventsBtn)}
          >
            <RefreshIcon size={13} className={isBusy ? "is-spinning" : ""} />
            <span>{t(($) => $.schedule.syncNowBtn)}</span>
          </button>
        )}
        <button
          type="button"
          className="sx-btn is-sm is-ghost cal-conn-icon"
          onClick={() => onEdit(conn)}
          aria-label={t(($) => $.schedule.editCalendarBtn)}
          title={t(($) => $.schedule.editCalendarBtn)}
        >
          <EditIcon size={14} />
        </button>
        <button
          type="button"
          className={`sx-btn is-sm is-ghost cal-conn-icon cal-conn-import-btn ${isImporting ? "is-active" : ""}`}
          onClick={() => setIsImporting((prev) => !prev)}
          aria-expanded={isImporting}
          aria-label={t(($) => $.schedule.importIcsBtn)}
          title={t(($) => $.schedule.importIcsBtn)}
        >
          <UploadIcon size={14} />
        </button>
        <button
          type="button"
          className="sx-btn is-sm is-ghost cal-conn-icon cal-conn-delete"
          onClick={() => onDeleteRequest(conn)}
          aria-label={t(($) => $.schedule.removeCalendar)}
          title={t(($) => $.schedule.removeCalendar)}
        >
          <TrashIcon size={14} />
        </button>
        <label className="sx-switch" title={isActive ? t(($) => $.common.active) : t(($) => $.common.disabled)}>
          <input
            type="checkbox"
            role="switch"
            aria-labelledby={switchLabelId}
            checked={isActive}
            onChange={() => void onToggle(conn)}
          />
          <span className="sx-switch-track" aria-hidden="true" />
        </label>
      </div>

      <CalendarConnectionDiagnostics
        workspaceId={conn.workspaceId}
        connectionId={conn.id}
        workspaceTimezone={workspaceTimezone}
        // A finished sync, here or automatic, and an edited connection.
        refresh={`${isBusy}|${conn.lastSyncedAt}|${conn.provider}|${conn.calendarUrl}`}
      />

      {isImporting && (
        <div className="cal-conn-import">
          <textarea
            className="sx-input"
            rows={3}
            value={icsDraft}
            placeholder={t(($) => $.schedule.importIcsPlaceholder)}
            onChange={(e) => setIcsDraft(e.target.value)}
          />
          <div className="cal-conn-import-actions">
            <FileSelectButton className="sx-btn is-sm" accept=".ics,text/calendar" onFiles={([file]) => void file.text().then(setIcsDraft)}>
              <UploadIcon size={13} />
              <span>.ics</span>
            </FileSelectButton>
            <button
              type="button"
              className="sx-btn is-sm is-primary"
              disabled={!icsDraft.trim() || syncingId !== null}
              onClick={() => void handleImport()}
            >
              {t(($) => $.schedule.importIcsApplyBtn)}
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
