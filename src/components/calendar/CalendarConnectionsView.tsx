import type { Workspace } from "../../lib/tauri";
import type { CalendarConnection, CalendarEvent } from "../../lib/tauri/calendars";
import { useI18n } from "../../lib/i18n";
import { CalendarConnectionsPanel } from "./CalendarConnectionsPanel";

type CalendarConnectionsViewProps = {
  activeWorkspace: Workspace | null;
  calendarConnections: CalendarConnection[];
  calendarEvents: CalendarEvent[];
  onCalendarsChanged: () => Promise<void>;
};

export function CalendarConnectionsView({
  activeWorkspace,
  calendarConnections,
  calendarEvents,
  onCalendarsChanged,
}: CalendarConnectionsViewProps) {
  const { t } = useI18n();

  if (!activeWorkspace) {
    return (
      <section className="panel-card" aria-labelledby="calendars-view-title">
        <p className="muted">{t(($) => $.schedule.noCalendarsDesc)}</p>
      </section>
    );
  }

  return (
    <CalendarConnectionsPanel
      workspaceId={activeWorkspace.id}
      workspaceTimezone={activeWorkspace.timezone}
      connections={calendarConnections}
      calendarEvents={calendarEvents}
      onConnectionsChanged={onCalendarsChanged}
      workspaceName={activeWorkspace.name}
    />
  );
}

