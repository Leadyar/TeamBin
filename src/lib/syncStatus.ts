/** One background sync (calendars, linked Jira tasks) as the header sees it. */
export type SyncSourceState = {
  lastSyncedAt: string | null;
  syncing: boolean;
  /** Auto-sync stopped on an error. */
  error: boolean;
  /** Auto-sync is late inside working hours. */
  overdue: boolean;
  /** Auto-sync is off; the user syncs by hand. */
  manual: boolean;
  /** Progress to the next auto-sync (0-100), or null when none is scheduled. */
  percent: number | null;
};

export type MergedSyncState = {
  state: "syncing" | "error" | "overdue" | "never" | "manual" | "ok";
  /** The oldest last-sync time: everything shown is at least this fresh. */
  lastSyncedAt: string | null;
  /** The auto-sync that comes next, or null when none is scheduled. */
  percent: number | null;
};

/**
 * Folds several syncs into the one status the header shows. The worst
 * state wins (syncing, then error, overdue, never synced), so a problem
 * with either source is never hidden behind the other's good news.
 */
export function mergeSyncSources(sources: SyncSourceState[]): MergedSyncState {
  const synced = sources.map((s) => s.lastSyncedAt).filter((at): at is string => Boolean(at));
  const neverSynced = synced.length < sources.length;
  const lastSyncedAt = neverSynced ? null : synced.reduce<string | null>((oldest, at) => (!oldest || Date.parse(at) < Date.parse(oldest) ? at : oldest), null);
  const percents = sources.filter((s) => !s.error && s.percent !== null).map((s) => s.percent as number);

  let state: MergedSyncState["state"] = "ok";
  if (sources.some((s) => s.syncing)) state = "syncing";
  else if (sources.some((s) => s.error)) state = "error";
  else if (sources.some((s) => s.overdue)) state = "overdue";
  else if (neverSynced) state = "never";
  else if (sources.length > 0 && sources.every((s) => s.manual)) state = "manual";

  return { state, lastSyncedAt, percent: percents.length > 0 ? Math.max(...percents) : null };
}
