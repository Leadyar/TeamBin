import { useMemo, useState } from "react";
import {
  createCalendarConnection,
  deleteCalendarConnection,
  importCalendarIcs,
  syncCalendarConnection,
  toggleCalendarConnection,
  updateCalendarConnection,
  type CalendarConnection,
  type CalendarEvent,
  type CalendarProvider,
} from "../../lib/tauri/calendars";
import { formatCommandError } from "../../lib/format";
import { intlLocale, useI18n } from "../../lib/i18n";
import { AlertCircleIcon, CalendarIcon, CheckCircleIcon, PlusIcon, RefreshIcon, XIcon } from "../shared/Icons";
import { SettingsGroup, SettingsRow } from "../shared/SettingsLayout";
import { CalendarConnectionRow } from "./CalendarConnectionRow";
import { CalendarConnectionModal, CALENDAR_COLORS } from "./CalendarConnectionModal";
import { CalendarDeleteModal } from "./CalendarDeleteModal";
import { PageHeader } from "../shared/PageHeader";

export type CalendarConnectionsPanelProps = {
  workspaceId: string;
  workspaceTimezone: string;
  connections: CalendarConnection[];
  calendarEvents: CalendarEvent[];
  onConnectionsChanged: () => Promise<void>;
  workspaceName: string;
};

export function CalendarConnectionsPanel({
  workspaceId,
  workspaceTimezone,
  connections,
  calendarEvents,
  onConnectionsChanged,
  workspaceName,
}: CalendarConnectionsPanelProps) {
  const { locale, t } = useI18n();

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingConnection, setEditingConnection] = useState<CalendarConnection | null>(null);
  const [calendarToDelete, setCalendarToDelete] = useState<CalendarConnection | null>(null);
  const [isDeletingCalendar, setIsDeletingCalendar] = useState(false);

  // Panel state
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [autoSyncInterval, setAutoSyncInterval] = useState<number>(() => {
    try {
      const saved = localStorage.getItem("teambin.calendarAutoSyncMinutes");
      return saved !== null ? Number(saved) : 15;
    } catch {
      return 15;
    }
  });
  const [showTimelineDetails, setShowTimelineDetails] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("teambin.timelineCompact");
      return saved !== null ? saved !== "true" : true;
    } catch {
      return true;
    }
  });

  function handleAutoSyncChange(minutes: number) {
    setAutoSyncInterval(minutes);
    try {
      localStorage.setItem("teambin.calendarAutoSyncMinutes", String(minutes));
      window.dispatchEvent(
        new CustomEvent("teambin:auto-sync-interval-changed", { detail: minutes }),
      );
    } catch {
      // ignore
    }
  }

  function handleTimelineDetailsChange(showDetails: boolean) {
    setShowTimelineDetails(showDetails);
    try {
      localStorage.setItem("teambin.timelineCompact", String(!showDetails));
      window.dispatchEvent(
        new CustomEvent("teambin:timeline-compact-changed", { detail: !showDetails }),
      );
    } catch {
      // ignore
    }
  }

  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );

  const eventCountByConnection = useMemo(() => {
    const map = new Map<string, number>();
    for (const ev of calendarEvents) {
      map.set(ev.connectionId, (map.get(ev.connectionId) ?? 0) + 1);
    }
    return map;
  }, [calendarEvents]);

  function getProviderBadge(p: string) {
    switch (p) {
      case "ics":
        return "iCal / Webcal";
      case "exchange":
        return "Exchange / O365";
      case "activesync":
        return "Exchange ActiveSync";
      case "imap":
        return "IMAP";
      case "caldav":
        return "CalDAV";
      case "google":
        return "Google";
      case "outlook":
        return "Outlook";
      default:
        return p;
    }
  }

  async function handleModalSubmit(data: {
    editingId: string | null;
    provider: CalendarProvider;
    name: string;
    calendarUrl: string;
    username?: string;
    password?: string;
    token?: string;
    color: string;
    isActive?: boolean;
  }) {
    if (!data.name.trim()) {
      throw new Error(
        t(($) => $.schedule.pleaseEnterACalendarName),
      );
    }

    const urlToSave =
      data.provider === "exchange" || data.provider === "activesync" || data.provider === "imap"
        ? data.calendarUrl.trim()
        : (data.calendarUrl.trim() || "local://ics");

    if (data.editingId) {
      if (data.provider === "ics" && !data.calendarUrl.trim()) {
        throw new Error(
          t(($) => $.schedule.pleaseEnterTheCalendarUrl),
        );
      }

      await updateCalendarConnection({
        workspaceId,
        connectionId: data.editingId,
        name: data.name.trim(),
        provider: data.provider,
        calendarUrl: urlToSave,
        token: data.token?.trim() || null,
        username: data.username?.trim() || null,
        password: data.password?.trim() || null,
        color: data.color,
        isActive: data.isActive,
      });

      if (urlToSave !== "local://ics") {
        try {
          const syncRes = await syncCalendarConnection(workspaceId, data.editingId);
          setFeedback(
            `${t(($) => $.schedule.calendarUpdatedSuccess)} - ` +
              t(($) => $.schedule.syncResultSummary)
                .replace("{imported}", numFmt.format(syncRes.importedCount))
                .replace("{updated}", numFmt.format(syncRes.updatedCount)),
          );
        } catch (syncErr) {
          setError(formatCommandError(syncErr));
        }
      } else {
        setFeedback(t(($) => $.schedule.calendarUpdatedSuccess));
      }
      await onConnectionsChanged();
      return;
    }

    if (data.provider === "exchange" || data.provider === "activesync" || data.provider === "imap") {
      if (!data.username?.trim() || !data.password?.trim()) {
        throw new Error(
          t(($) => $.schedule.pleaseEnterYourEmailAnd),
        );
      }
    } else if (data.provider === "ics") {
      if (!data.calendarUrl.trim()) {
        throw new Error(
          t(($) => $.schedule.pleaseEnterIcsUrl),
        );
      }
    }

    const created = await createCalendarConnection({
      workspaceId,
      name: data.name.trim(),
      provider: data.provider,
      calendarUrl: urlToSave,
      token: data.token?.trim() || null,
      username: data.username?.trim() || null,
      password: data.password?.trim() || null,
      color: data.color || CALENDAR_COLORS[0],
      isActive: data.isActive,
    });

    if (urlToSave !== "local://ics") {
      try {
        const syncRes = await syncCalendarConnection(workspaceId, created.id);
        const nowMs = Date.now();
        try {
          localStorage.setItem("teambin.lastCalendarSyncTime", String(nowMs));
          window.dispatchEvent(new CustomEvent("teambin:calendar-synced", { detail: nowMs }));
        } catch {}
        setFeedback(
          t(($) => $.schedule.syncResultSummary)
            .replace("{imported}", numFmt.format(syncRes.importedCount))
            .replace("{updated}", numFmt.format(syncRes.updatedCount)),
        );
      } catch (syncErr) {
        setError(formatCommandError(syncErr));
      }
    } else {
      setFeedback(
        t(($) => $.schedule.calendarConnectedSuccessfully),
      );
    }
    await onConnectionsChanged();
  }

  async function handleSync(connectionId: string) {
    setSyncingId(connectionId);
    setError(null);
    setFeedback(null);
    try {
      const res = await syncCalendarConnection(workspaceId, connectionId);
      const nowMs = Date.now();
      try {
        localStorage.setItem("teambin.lastCalendarSyncTime", String(nowMs));
        window.dispatchEvent(new CustomEvent("teambin:calendar-synced", { detail: nowMs }));
      } catch {}
      setFeedback(
        t(($) => $.schedule.syncResultSummary)
          .replace("{imported}", numFmt.format(res.importedCount))
          .replace("{updated}", numFmt.format(res.updatedCount)),
      );
      await onConnectionsChanged();
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setSyncingId(null);
    }
  }

  async function handleSyncAll() {
    const remote = connections.filter(
      (c) => c.isActive === 1 && c.calendarUrl !== "local://ics",
    );
    if (remote.length === 0) return;
    setSyncingId("__all__");
    setError(null);
    setFeedback(null);
    let imported = 0;
    let updated = 0;
    let firstError: string | null = null;
    try {
      for (const c of remote) {
        try {
          const res = await syncCalendarConnection(workspaceId, c.id);
          imported += res.importedCount;
          updated += res.updatedCount;
        } catch (err) {
          if (!firstError) firstError = formatCommandError(err);
        }
      }
      const nowMs = Date.now();
      try {
        localStorage.setItem("teambin.lastCalendarSyncTime", String(nowMs));
        window.dispatchEvent(new CustomEvent("teambin:calendar-synced", { detail: nowMs }));
      } catch {}
      if (firstError) setError(firstError);
      if (imported > 0 || updated > 0 || !firstError) {
        setFeedback(
          t(($) => $.schedule.syncResultSummary)
            .replace("{imported}", numFmt.format(imported))
            .replace("{updated}", numFmt.format(updated)),
        );
      }
      await onConnectionsChanged();
    } finally {
      setSyncingId(null);
    }
  }

  async function handleToggle(connection: CalendarConnection) {
    setError(null);
    try {
      await toggleCalendarConnection(workspaceId, connection.id, connection.isActive === 0);
      await onConnectionsChanged();
    } catch (err) {
      setError(formatCommandError(err));
    }
  }

  async function executeDeleteCalendar(conn: CalendarConnection) {
    setError(null);
    setIsDeletingCalendar(true);
    try {
      await deleteCalendarConnection(workspaceId, conn.id);
      await onConnectionsChanged();
      setCalendarToDelete(null);
      setFeedback(t(($) => $.schedule.calendarDeletedSuccess));
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setIsDeletingCalendar(false);
    }
  }

  async function handleImportIcs(connectionId: string, icsDraft: string) {
    setSyncingId(connectionId);
    setError(null);
    setFeedback(null);
    try {
      const res = await importCalendarIcs(workspaceId, connectionId, icsDraft);
      setFeedback(
        `${t(($) => $.schedule.importIcsApplyBtn)} - ` +
          t(($) => $.schedule.syncResultSummary)
            .replace("{imported}", numFmt.format(res.importedCount))
            .replace("{updated}", numFmt.format(res.updatedCount)),
      );
      await onConnectionsChanged();
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setSyncingId(null);
    }
  }

  const hasRemoteConnections = connections.some(
    (c) => c.isActive === 1 && c.calendarUrl !== "local://ics",
  );

  function openNewCalendar() {
    setEditingConnection(null);
    setIsModalOpen(true);
  }

  const isSyncingAll = syncingId === "__all__";

  return (
    <section className="panel-card app-page sx-page tm-page cal-page" aria-labelledby="calendars-view-title">
      <PageHeader
        titleId="calendars-view-title"
        title={t(($) => $.nav.calendars)}
        subtitle={t(($) => $.schedule.calendarsModalSubtitle)}
        actions={
          <>
            {hasRemoteConnections && (
              <button
                type="button"
                className="sx-btn"
                disabled={syncingId !== null}
                onClick={() => void handleSyncAll()}
              >
                <RefreshIcon size={14} className={isSyncingAll ? "is-spinning" : ""} />
                <span>{t(($) => $.schedule.syncAllBtn)}</span>
              </button>
            )}
            <button type="button" className="btn-cta" onClick={openNewCalendar}>
              <span className="btn-cta-icon" aria-hidden="true"><PlusIcon size={16} /></span>
              <span>{t(($) => $.schedule.newCalendarBtn)}</span>
            </button>
          </>
        }
      />

      {error && !calendarToDelete && (
        <p className="sx-msg is-error cal-msg" role="alert">
          <AlertCircleIcon size={15} />
          <span>{error}</span>
          <button
            type="button"
            className="cal-msg-close"
            aria-label={t(($) => $.common.close)}
            onClick={() => setError(null)}
          >
            <XIcon size={13} />
          </button>
        </p>
      )}
      {feedback && (
        <p className="sx-msg is-success cal-msg" role="status">
          <CheckCircleIcon size={15} />
          <span>{feedback}</span>
          <button
            type="button"
            className="cal-msg-close"
            aria-label={t(($) => $.common.close)}
            onClick={() => setFeedback(null)}
          >
            <XIcon size={13} />
          </button>
        </p>
      )}

      <SettingsGroup
        title={t(($) => $.schedule.calendarsModalTitle)}
        description={t(($) => $.schedule.connectionsGroupDesc)}
        aside={connections.length > 0 ? <span className="sx-count">{numFmt.format(connections.length)}</span> : undefined}
      >
        {connections.length === 0 ? (
          <div className="sx-empty cal-empty">
            <CalendarIcon size={28} className="muted" />
            <p>{t(($) => $.schedule.noCalendarsConnected)}</p>
            <button type="button" className="sx-btn is-primary" onClick={openNewCalendar}>
              <PlusIcon size={14} />
              <span>{t(($) => $.schedule.connectCalendarBtn)}</span>
            </button>
          </div>
        ) : (
          <ul className="sx-card cal-conn-list">
            {connections.map((conn) => (
              <CalendarConnectionRow
                key={conn.id}
                conn={conn}
                workspaceTimezone={workspaceTimezone}
                autoSyncInterval={autoSyncInterval}
                syncingId={syncingId}
                evCount={eventCountByConnection.get(conn.id) ?? 0}
                providerLabel={getProviderBadge(conn.provider)}
                onSync={handleSync}
                onEdit={(target) => {
                  setEditingConnection(target);
                  setIsModalOpen(true);
                }}
                onToggle={handleToggle}
                onDeleteRequest={(target) => {
                  setError(null);
                  setCalendarToDelete(target);
                }}
                onImportIcs={handleImportIcs}
              />
            ))}
          </ul>
        )}
      </SettingsGroup>

      <SettingsGroup
        title={t(($) => $.schedule.syncGroupTitle)}
        description={t(($) => $.schedule.syncGroupDesc)}
      >
        <div className="sx-card">
          <SettingsRow
            label={t(($) => $.schedule.autoSyncIntervalTitle)}
            hint={t(($) => $.schedule.autoSyncIntervalDesc)}
            labelId="cal-autosync-label"
          >
            <select
              className="sx-input cal-select"
              value={autoSyncInterval}
              onChange={(e) => handleAutoSyncChange(Number(e.target.value))}
              aria-labelledby="cal-autosync-label"
            >
              <option value={0}>{t(($) => $.schedule.autoSyncDisabled)}</option>
              <option value={5}>{t(($) => $.schedule.autoSyncEvery5Min)}</option>
              <option value={10}>{t(($) => $.schedule.autoSyncEvery10Min)}</option>
              <option value={15}>{t(($) => $.schedule.autoSyncEvery15Min)}</option>
              <option value={30}>{t(($) => $.schedule.autoSyncEvery30Min)}</option>
              <option value={60}>{t(($) => $.schedule.autoSyncEvery60Min)}</option>
            </select>
          </SettingsRow>
          <SettingsRow
            label={t(($) => $.schedule.timelineDetailsTitle)}
            hint={t(($) => $.schedule.timelineDetailsDesc)}
            labelId="cal-timeline-label"
          >
            <label className="sx-switch">
              <input
                type="checkbox"
                role="switch"
                aria-labelledby="cal-timeline-label"
                checked={showTimelineDetails}
                onChange={(e) => handleTimelineDetailsChange(e.target.checked)}
              />
              <span className="sx-switch-track" aria-hidden="true" />
            </label>
          </SettingsRow>
        </div>
      </SettingsGroup>

      {/* Add / Edit Calendar Modal */}
      <CalendarConnectionModal
        workspaceId={workspaceId}
        key={editingConnection ? editingConnection.id : "new"}
        isOpen={isModalOpen}
        editingConnection={editingConnection}
        onClose={() => {
          setIsModalOpen(false);
          setEditingConnection(null);
        }}
        onSubmit={handleModalSubmit}
      />

      {/* Delete Calendar Modal */}
      <CalendarDeleteModal
        calendar={calendarToDelete}
        isDeleting={isDeletingCalendar}
        error={error}
        onClose={() => {
          setCalendarToDelete(null);
          setError(null);
        }}
        onConfirm={executeDeleteCalendar}
      />
    </section>
  );
}
