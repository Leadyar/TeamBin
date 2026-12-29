/** One background sync (calendars, linked Jira tasks) as the header sees it. */
export type SyncSourceState = {
  lastSyncedAt: string | null;
  syncing: boolean;
  /** Auto-sync stopped on an error. */
  error: boolean;
  /** Auto-sync is late inside working hours. */
  overdue: boolean;
};

export type SyncSourceStatus = "syncing" | "error" | "overdue" | "never" | "ok";

/** The one state to show: what needs attention first wins. */
export function syncSourceStatus(source: SyncSourceState): SyncSourceStatus {
  if (source.syncing) return "syncing";
  if (source.error) return "error";
  if (source.overdue) return "overdue";
  return source.lastSyncedAt ? "ok" : "never";
}
