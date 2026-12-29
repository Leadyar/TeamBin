import { invoke } from "@tauri-apps/api/core";
import type { ImportanceLevel, QuickCreatedTask } from "../tauri";

export type CalendarProvider =
  | "ics"
  | "google"
  | "outlook"
  | "caldav"
  | "exchange"
  | "activesync"
  | "imap";

export type CalendarControlStatus = "planned" | "attending" | "prepared" | "done" | "skipped";

export type CalendarConnection = {
  id: string;
  workspaceId: string;
  name: string;
  provider: CalendarProvider;
  calendarUrl: string;
  color: string;
  isActive: number;
  lastSyncedAt: string | null;
  createdAt: string;
};

export type CalendarEvent = {
  id: string;
  workspaceId: string;
  connectionId: string;
  externalUid: string;
  title: string;
  description: string | null;
  location: string | null;
  meetingUrl: string | null;
  startsAt: string;
  endsAt: string;
  allDay: number;
  organizer: string | null;
  controlStatus: CalendarControlStatus;
  linkedTaskId: string | null;
  notes: string | null;
  createdAt: string;
  isRecurring: number;
  attendees: string | null;
};

export type CalendarSyncResult = {
  connection: CalendarConnection;
  importedCount: number;
  updatedCount: number;
};

export type CreatedCalendarTaskResult = {
  event: CalendarEvent;
  createdTask: QuickCreatedTask;
};

export function listCalendarConnections(workspaceId: string): Promise<CalendarConnection[]> {
  return invoke<CalendarConnection[]>("calendar_connection_list", {
    input: { workspaceId },
  });
}

export function createCalendarConnection(input: {
  workspaceId: string;
  name: string;
  provider: CalendarProvider;
  calendarUrl: string;
  token?: string | null;
  username?: string | null;
  password?: string | null;
  color?: string | null;
  isActive?: boolean;
}): Promise<CalendarConnection> {
  return invoke<CalendarConnection>("calendar_connection_create", {
    input: {
      workspaceId: input.workspaceId,
      name: input.name,
      provider: input.provider,
      calendarUrl: input.calendarUrl,
      token: input.token ?? null,
      username: input.username ?? null,
      password: input.password ?? null,
      color: input.color ?? null,
      isActive: input.isActive ?? true,
    },
  });
}

export function updateCalendarConnection(input: {
  workspaceId: string;
  connectionId: string;
  name: string;
  provider: CalendarProvider;
  calendarUrl: string;
  token?: string | null;
  username?: string | null;
  password?: string | null;
  color?: string | null;
  isActive?: boolean;
}): Promise<CalendarConnection> {
  return invoke<CalendarConnection>("calendar_connection_update", {
    input: {
      workspaceId: input.workspaceId,
      connectionId: input.connectionId,
      name: input.name,
      provider: input.provider,
      calendarUrl: input.calendarUrl,
      token: input.token ?? null,
      username: input.username ?? null,
      password: input.password ?? null,
      color: input.color ?? null,
      isActive: input.isActive ?? null,
    },
  });
}

export function toggleCalendarConnection(
  workspaceId: string,
  connectionId: string,
  isActive: boolean,
): Promise<CalendarConnection> {
  return invoke<CalendarConnection>("calendar_connection_toggle", {
    input: { workspaceId, connectionId, isActive },
  });
}

export function deleteCalendarConnection(
  workspaceId: string,
  connectionId: string,
): Promise<void> {
  return invoke<void>("calendar_connection_delete", {
    input: { workspaceId, connectionId },
  });
}

export function syncCalendarConnection(
  workspaceId: string,
  connectionId: string,
): Promise<CalendarSyncResult> {
  return invoke<CalendarSyncResult>("calendar_connection_sync", {
    input: { workspaceId, connectionId },
  });
}

/** The saved sign-in name (never the password), so the edit form can show it. */
export function getCalendarConnectionUsername(
  workspaceId: string,
  connectionId: string,
): Promise<string | null> {
  return invoke<string | null>("calendar_connection_username", {
    input: { workspaceId, connectionId },
  });
}

/** What the mail server sees of this app, and why the last sync on this computer failed. */
export type CalendarDiagnostics = {
  /** Exchange ActiveSync only. */
  deviceId: string | null;
  deviceType: string | null;
  /** In the order they are tried. */
  userAgents: string[];
  /** `error` is what the sync command threw; see `formatCommandError`. */
  lastError: { error: unknown; failedAt: string } | null;
};

export function getCalendarDiagnostics(workspaceId: string, connectionId: string): Promise<CalendarDiagnostics> {
  return invoke<CalendarDiagnostics>("calendar_connection_diagnostics", { input: { workspaceId, connectionId } });
}

export type CalendarTestResult = { eventCount: number; endpoint: string };

/** Fetches the feed once with the form values, without saving anything. */
export function testCalendarConnection(input: {
  workspaceId: string;
  connectionId?: string | null;
  provider: CalendarProvider;
  calendarUrl: string;
  token?: string | null;
  username?: string | null;
  password?: string | null;
}): Promise<CalendarTestResult> {
  return invoke<CalendarTestResult>("calendar_connection_test", {
    input: {
      workspaceId: input.workspaceId,
      connectionId: input.connectionId ?? null,
      provider: input.provider,
      calendarUrl: input.calendarUrl,
      token: input.token ?? null,
      username: input.username ?? null,
      password: input.password ?? null,
    },
  });
}

export function importCalendarIcs(
  workspaceId: string,
  connectionId: string,
  icsContent: string,
): Promise<CalendarSyncResult> {
  return invoke<CalendarSyncResult>("calendar_import_ics", {
    input: { workspaceId, connectionId, icsContent },
  });
}

export function listCalendarEvents(input: {
  workspaceId: string;
  startUtc?: string | null;
  endUtc?: string | null;
}): Promise<CalendarEvent[]> {
  return invoke<CalendarEvent[]>("calendar_event_list", {
    input: {
      workspaceId: input.workspaceId,
      startUtc: input.startUtc ?? null,
      endUtc: input.endUtc ?? null,
    },
  });
}

export function controlCalendarEvent(input: {
  workspaceId: string;
  eventId: string;
  controlStatus: CalendarControlStatus;
  notes?: string | null;
}): Promise<CalendarEvent> {
  return invoke<CalendarEvent>("calendar_event_control", {
    input: {
      workspaceId: input.workspaceId,
      eventId: input.eventId,
      controlStatus: input.controlStatus,
      notes: input.notes ?? null,
    },
  });
}

export function createTaskFromCalendarEvent(input: {
  workspaceId: string;
  eventId: string;
  assigneeId?: string | null;
  importance?: ImportanceLevel | null;
}): Promise<CreatedCalendarTaskResult> {
  return invoke<CreatedCalendarTaskResult>("calendar_event_create_task", {
    input: {
      workspaceId: input.workspaceId,
      eventId: input.eventId,
      assigneeId: input.assigneeId ?? null,
      importance: input.importance ?? null,
    },
  });
}
