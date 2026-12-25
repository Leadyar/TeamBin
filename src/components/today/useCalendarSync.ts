import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type CalendarConnection, syncCalendarConnection } from "../../lib/tauri/calendars";
import { formatCommandError } from "../../lib/format";
import { buildCalendarSyncTooltip, getLatestSyncConnection } from "../../lib/timeline";
import {
  getWorkingHoursConfig,
  isWithinWorkingHours,
  WORKING_HOURS_CHANGED_EVENT,
  type WorkingHoursConfig,
} from "../../lib/workingHours";
import { intlLocale, useI18n } from "../../lib/i18n";

const CALENDAR_AUTO_SYNC_PAUSED_KEY = "teambin.calendarAutoSyncPausedError";

/** Persist the error that froze calendar auto-sync; null resumes it. */
function persistCalendarSyncError(message: string | null): void {
  try {
    if (message === null) localStorage.removeItem(CALENDAR_AUTO_SYNC_PAUSED_KEY);
    else localStorage.setItem(CALENDAR_AUTO_SYNC_PAUSED_KEY, message);
  } catch {
    // ignore
  }
}

export interface UseCalendarSyncOptions {
  workspaceId: string;
  connections: CalendarConnection[];
  workspaceTimezone: string;
  onRefreshCalendars?: () => Promise<void>;
  onSyncError?: (error: string | null) => void;
  enabled?: boolean;
}

export function useCalendarSync({
  workspaceId,
  connections,
  workspaceTimezone,
  onRefreshCalendars,
  onSyncError,
  enabled = true,
}: UseCalendarSyncOptions) {
  const { locale, calendarSystem, t } = useI18n();
  const [isSyncing, setIsSyncing] = useState(false);
  // A sync error freezes automatic sync (persisted across remounts) until a manual sync succeeds.
  const [syncError, setSyncErrorState] = useState<string | null>(() => {
    try {
      return localStorage.getItem(CALENDAR_AUTO_SYNC_PAUSED_KEY);
    } catch {
      return null;
    }
  });
  const setSyncError = useCallback((message: string | null) => {
    setSyncErrorState(message);
    persistCalendarSyncError(message);
  }, []);
  const [now, setNow] = useState(() => new Date());
  const [autoSyncMinutes, setAutoSyncMinutes] = useState<number>(() => {
    try {
      const saved = localStorage.getItem("teambin.calendarAutoSyncMinutes");
      return saved !== null ? Number(saved) : 15;
    } catch {
      return 15;
    }
  });

  const [workingHoursConfig, setWorkingHoursConfigState] = useState<WorkingHoursConfig>(() =>
    getWorkingHoursConfig(),
  );
  const [localSyncMs, setLocalSyncMs] = useState<number | null>(() => {
    try {
      const saved = localStorage.getItem("teambin.lastCalendarSyncTime");
      return saved ? Number(saved) : null;
    } catch {
      return null;
    }
  });
  const lastAutoTriggerAtRef = useRef<number>(0);

  // Live 1-second clock for countdowns and progress calculation
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    const onSyncIntervalChange = (e: Event) => {
      const customEvent = e as CustomEvent<number>;
      if (typeof customEvent.detail === "number") {
        setAutoSyncMinutes(customEvent.detail);
      }
    };
    const onCalendarSynced = (e: Event) => {
      const customEvent = e as CustomEvent<number>;
      if (typeof customEvent.detail === "number") {
        setLocalSyncMs(customEvent.detail);
      }
    };
    const onWorkingHoursChanged = (e: Event) => {
      const customEvent = e as CustomEvent<WorkingHoursConfig>;
      if (customEvent.detail) {
        setWorkingHoursConfigState(customEvent.detail);
      }
    };
    window.addEventListener("calendar-autosync-changed", onSyncIntervalChange);
    window.addEventListener("teambin:auto-sync-interval-changed", onSyncIntervalChange);
    window.addEventListener("calendar-synced", onCalendarSynced);
    window.addEventListener(WORKING_HOURS_CHANGED_EVENT, onWorkingHoursChanged);
    return () => {
      window.removeEventListener("calendar-autosync-changed", onSyncIntervalChange);
      window.removeEventListener("teambin:auto-sync-interval-changed", onSyncIntervalChange);
      window.removeEventListener("calendar-synced", onCalendarSynced);
      window.removeEventListener(WORKING_HOURS_CHANGED_EVENT, onWorkingHoursChanged);
    };
  }, [enabled]);

  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );

  const latestSyncConn = useMemo(
    () => getLatestSyncConnection(connections),
    [connections],
  );

  const lastSyncMs = useMemo(() => {
    if (localSyncMs) return localSyncMs;
    if (!latestSyncConn?.lastSyncedAt) return null;
    return new Date(latestSyncConn.lastSyncedAt).getTime();
  }, [localSyncMs, latestSyncConn]);

  const isWithinWorkSchedule = useMemo(
    () => isWithinWorkingHours(now, workspaceTimezone, workingHoursConfig),
    [now, workspaceTimezone, workingHoursConfig],
  );

  const { isOverdue, syncProgressPercent, remainingSec } = useMemo(() => {
    if (syncError || !lastSyncMs || autoSyncMinutes <= 0) {
      return {
        isOverdue: false,
        syncProgressPercent: 0,
        remainingSec: 0,
      };
    }
    const intervalMs = autoSyncMinutes * 60 * 1000;
    const elapsedMs = now.getTime() - lastSyncMs;
    const remainMs = intervalMs - elapsedMs;

    if (remainMs <= 0) {
      return {
        isOverdue: true,
        syncProgressPercent: 100,
        remainingSec: 0,
      };
    }

    const pct = Math.min(100, Math.max(0, (elapsedMs / intervalMs) * 100));
    const sec = Math.ceil(remainMs / 1000);
    return {
      isOverdue: false,
      syncProgressPercent: pct,
      remainingSec: sec,
    };
  }, [syncError, lastSyncMs, autoSyncMinutes, now]);

  const syncTooltip = useMemo(
    () =>
      buildCalendarSyncTooltip(
        connections,
        workspaceTimezone,
        locale,
        calendarSystem,
        t(($) => $.schedule.neverSynced),
        autoSyncMinutes,
      ),
    [connections, workspaceTimezone, locale, calendarSystem, t, autoSyncMinutes],
  );

  const autoSyncProgressTooltip = useMemo(() => {
    if (isSyncing) {
      return t(($) => $.schedule.autoSyncSyncingTooltip);
    }
    if (syncError) {
      return `${t(($) => $.schedule.autoSyncPausedOnError)}\n${syncError}`;
    }
    if (!isWithinWorkSchedule && workingHoursConfig.enabled) {
      return t(($) => $.schedule.autoSyncPausedOutsideHours);
    }
    if (autoSyncMinutes <= 0) {
      return t(($) => $.schedule.autoSyncDisabled);
    }
    const m = Math.floor(remainingSec / 60);
    const s = Math.floor(remainingSec % 60);
    const timeStr = m > 0 ? t(($) => $.duration.minutesSeconds, { m, s }) : t(($) => $.duration.seconds, { s });
    return t(($) => $.schedule.autoSyncProgressTooltip, { timeText: timeStr, intervalMin: autoSyncMinutes });
  }, [
    isSyncing,
    syncError,
    isWithinWorkSchedule,
    workingHoursConfig.enabled,
    autoSyncMinutes,
    remainingSec,
    locale,
    numFmt,
    t,
  ]);

  const handleSync = useCallback(async () => {
    if (isSyncing || connections.length === 0) return;
    setIsSyncing(true);

    const remote = connections.filter(
      (c) => c.isActive === 1 && c.calendarUrl !== "local://ics",
    );

    const errors: string[] = [];

    try {
      if (remote.length > 0) {
        for (const connection of remote) {
          try {
            await syncCalendarConnection(workspaceId, connection.id);
          } catch (reason) {
            const errStr = formatCommandError(reason);
            const formatted =
              remote.length > 1
                ? `${connection.name}: ${errStr}`
                : errStr;
            errors.push(formatted);
          }
        }
      }

      if (onRefreshCalendars) {
        try {
          await onRefreshCalendars();
        } catch (refreshReason) {
          const refErr = formatCommandError(refreshReason);
          if (!errors.includes(refErr)) {
            errors.push(refErr);
          }
        }
      }

      const finishMs = Date.now();
      lastAutoTriggerAtRef.current = finishMs;
      setLocalSyncMs(finishMs);
      try {
        localStorage.setItem("teambin.lastCalendarSyncTime", String(finishMs));
      } catch {
        // ignore
      }

      if (errors.length > 0) {
        const fullError = errors.join(" | ");
        setSyncError(fullError);
        onSyncError?.(fullError);
      } else {
        setSyncError(null);
        onSyncError?.(null);
      }
    } catch (err) {
      const errMsg = formatCommandError(err);
      setSyncError(errMsg);
      onSyncError?.(errMsg);
    } finally {
      setIsSyncing(false);
    }
  }, [isSyncing, connections, workspaceId, onRefreshCalendars, onSyncError, setSyncError]);

  const clearSyncError = useCallback(() => {
    setSyncError(null);
    onSyncError?.(null);
  }, [onSyncError, setSyncError]);

  // Periodic automatic sync
  useEffect(() => {
    if (
      !enabled ||
      autoSyncMinutes <= 0 ||
      isSyncing ||
      connections.length === 0 ||
      !isWithinWorkSchedule ||
      Boolean(syncError)
    ) {
      return;
    }
    if (isOverdue) {
      const nowMs = Date.now();
      if (nowMs - lastAutoTriggerAtRef.current < 60_000) {
        return;
      }
      lastAutoTriggerAtRef.current = nowMs;
      void handleSync();
    }
  }, [
    enabled,
    autoSyncMinutes,
    isSyncing,
    connections.length,
    isWithinWorkSchedule,
    isOverdue,
    syncError,
    handleSync,
  ]);

  return {
    now,
    isSyncing,
    syncError,
    clearSyncError,
    isOverdue,
    syncProgressPercent,
    syncTooltip,
    autoSyncProgressTooltip,
    latestSyncConn,
    isWithinWorkSchedule,
    autoSyncMinutes,
    handleSync,
  };
}
