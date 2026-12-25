import type { Translate } from "./i18n";
export const TASKS_AUTO_SYNC_MINUTES_KEY = "teambin.tasksAutoSyncMinutes";
export const LAST_TASKS_SYNC_TIME_KEY = "teambin.lastTasksSyncTime";
export const TASKS_AUTO_SYNC_EVENT = "teambin:tasks-auto-sync-interval-changed";
export const TASKS_SYNCED_EVENT = "teambin:tasks-synced";

export function getTasksAutoSyncMinutes(): number {
  try {
    const saved = localStorage.getItem(TASKS_AUTO_SYNC_MINUTES_KEY);
    return saved !== null ? Number(saved) : 15;
  } catch {
    return 15;
  }
}

export function setTasksAutoSyncMinutes(minutes: number): void {
  try {
    localStorage.setItem(TASKS_AUTO_SYNC_MINUTES_KEY, String(minutes));
    window.dispatchEvent(new CustomEvent(TASKS_AUTO_SYNC_EVENT, { detail: minutes }));
  } catch {
    // ignore
  }
}

export const TASKS_AUTO_SYNC_PAUSED_KEY = "teambin.tasksAutoSyncPausedError";
export const TASKS_AUTO_SYNC_PAUSED_EVENT = "teambin:tasks-auto-sync-paused-changed";

/** Error that froze automatic Jira task sync; null when auto-sync is active. */
export function getTasksAutoSyncPausedError(): string | null {
  try {
    return localStorage.getItem(TASKS_AUTO_SYNC_PAUSED_KEY);
  } catch {
    return null;
  }
}

/** Pause automatic sync after a Jira failure; pass null after a successful manual sync to resume. */
export function setTasksAutoSyncPausedError(message: string | null): void {
  try {
    if (message === null) {
      if (localStorage.getItem(TASKS_AUTO_SYNC_PAUSED_KEY) === null) return;
      localStorage.removeItem(TASKS_AUTO_SYNC_PAUSED_KEY);
    } else {
      localStorage.setItem(TASKS_AUTO_SYNC_PAUSED_KEY, message);
    }
    window.dispatchEvent(new CustomEvent(TASKS_AUTO_SYNC_PAUSED_EVENT, { detail: message }));
  } catch {
    // ignore
  }
}

export function getLastTasksSyncTime(): number | null {
  try {
    const saved = localStorage.getItem(LAST_TASKS_SYNC_TIME_KEY);
    return saved ? Number(saved) : null;
  } catch {
    return null;
  }
}

export function setLastTasksSyncTime(timeMs: number): void {
  try {
    localStorage.setItem(LAST_TASKS_SYNC_TIME_KEY, String(timeMs));
    window.dispatchEvent(new CustomEvent(TASKS_SYNCED_EVENT, { detail: timeMs }));
  } catch {
    // ignore
  }
}

export interface TasksSyncProgress {
  elapsedSec: number;
  totalSec: number;
  remainingSec: number;
  percent: number;
  isOverdue: boolean;
}

export function calculateTasksSyncProgress(
  lastSyncMs: number | null,
  autoSyncMinutes: number,
  nowMs: number = Date.now(),
): TasksSyncProgress {
  if (autoSyncMinutes <= 0) {
    return {
      elapsedSec: 0,
      totalSec: 0,
      remainingSec: 0,
      percent: 0,
      isOverdue: false,
    };
  }
  const totalSec = autoSyncMinutes * 60;
  if (!lastSyncMs || lastSyncMs <= 0) {
    return {
      elapsedSec: totalSec,
      totalSec,
      remainingSec: 0,
      percent: 100,
      isOverdue: true,
    };
  }
  const elapsedSec = Math.max(0, (nowMs - lastSyncMs) / 1000);
  const remainingSec = Math.max(0, totalSec - elapsedSec);
  const percent = Math.min(100, Math.max(0, (elapsedSec / totalSec) * 100));
  const isOverdue = elapsedSec >= totalSec;
  return {
    elapsedSec,
    totalSec,
    remainingSec,
    percent,
    isOverdue,
  };
}

export function formatTasksAutoSyncTooltip(
  isSyncing: boolean,
  autoSyncMinutes: number,
  remainingSec: number,
  t: Translate,
): string {
  if (isSyncing) {
    return t(($) => $.integrations.tasksAutoSyncSyncingTooltip);
  }
  if (autoSyncMinutes <= 0) {
    return t(($) => $.integrations.tasksAutoSyncDisabled);
  }
  const m = Math.floor(remainingSec / 60);
  const s = Math.floor(remainingSec % 60);
  const timeText = m > 0 ? t(($) => $.duration.minutesSeconds, { m, s }) : t(($) => $.duration.seconds, { s });
  return t(($) => $.integrations.tasksAutoSyncProgressTooltip, { timeText, intervalMin: autoSyncMinutes });
}
