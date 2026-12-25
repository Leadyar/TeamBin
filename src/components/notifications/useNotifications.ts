import { useCallback, useEffect, useRef, useState } from "react";
import { createCoalescedRunner } from "../../lib/coalesce";
import { listen } from "@tauri-apps/api/event";
import { formatCommandError } from "../../lib/format";
import {
  cancelAllScheduledNotifications,
  cancelNotification,
  clearNotificationHistory,
  consumePendingOpenedNotification,
  createCustomNotification,
  deleteNotification,
  getNotificationCounts,
  getNotificationPlatformStatus,
  listNotificationGroupPreferences,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  openAndroidChannelSettings,
  reconcileCalendarNotifications,
  requestNotificationPlatformPermission,
  rescheduleNotification,
  updateNotificationGroupPreference,
  type AndroidImportance,
  type AppNotification,
  type NotificationCounts,
  type NotificationGroupKey,
  type NotificationGroupPreference,
  type NotificationPlatform,
  type NotificationPlatformStatus,
  type OsNotificationMode,
} from "../../lib/tauri/notifications";

const EMPTY_COUNTS: NotificationCounts = {
  total: 0,
  unread: 0,
  scheduled: 0,
  notified: 0,
  cancelled: 0,
};

type OnError = (message: string | null) => void;

/** Reports a failed action. The result says whether it worked. */
export function reporting<Args extends unknown[]>(onError: OnError, action: (...args: Args) => Promise<void>) {
  return async (...args: Args): Promise<boolean> => {
    try {
      await action(...args);
      onError(null);
      return true;
    } catch (reason) {
      onError(formatCommandError(reason));
      return false;
    }
  };
}

export function useNotifications(
  workspaceId: string | null,
  onError: OnError,
  onNotificationOpenedFromOs?: (notification: AppNotification) => void,
) {
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [counts, setCounts] = useState<NotificationCounts>(EMPTY_COUNTS);
  const [preferences, setPreferences] = useState<NotificationGroupPreference[]>([]);
  const [platformStatus, setPlatformStatus] = useState<NotificationPlatformStatus | null>(null);
  const [selectedNotificationId, setSelectedNotificationId] = useState<string | null>(null);
  // Callers pass a new function on every render. As a dependency of `refresh` it would
  // reload after every render, and every reload renders again.
  const onOpenedFromOsRef = useRef(onNotificationOpenedFromOs);
  onOpenedFromOsRef.current = onNotificationOpenedFromOs;

  const refresh = useCallback(async () => {
    try {
      const [prefs, status] = await Promise.all([
        listNotificationGroupPreferences(),
        getNotificationPlatformStatus(),
      ]);
      setPreferences(prefs);
      setPlatformStatus(status);
    } catch {
      // Ignore outside Tauri runtime
    }

    if (!workspaceId) {
      setNotifications([]);
      setCounts(EMPTY_COUNTS);
      return;
    }

    try {
      const [items, nextCounts] = await Promise.all([
        listNotifications({ workspaceId, limit: 200 }),
        getNotificationCounts(workspaceId),
      ]);
      setNotifications(items);
      setCounts(nextCounts);

      const openedId = await consumePendingOpenedNotification().catch(() => null);
      if (openedId) {
        const matched = items.find((n) => n.id === openedId);
        setSelectedNotificationId(openedId);
        if (matched && !matched.isRead) {
          void markNotificationRead(workspaceId, matched.id, true)
            .then(() => getNotificationCounts(workspaceId).then(setCounts))
            .catch(() => {});
        }
        if (matched) onOpenedFromOsRef.current?.(matched);
      }
    } catch {
      // Ignore outside Tauri runtime
    }
  }, [workspaceId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    let active = true;
    const unlisteners: Array<() => void> = [];
    // Sync can emit many updates per second; refresh once per burst.
    const refresher = createCoalescedRunner(() => refresh(), 250);

    const register = async () => {
      try {
        for (const name of [
          "teambin://notifications-updated",
          "teambin://notification-triggered",
          "sync://updated",
        ]) {
          const unlisten = await listen(name, () => refresher.trigger());
          // The effect may have been cleaned up while we were subscribing.
          if (active) unlisteners.push(unlisten);
          else unlisten();
        }
      } catch {
        // Ignore outside Tauri runtime
      }
    };
    void register();

    const onFocus = () => refresher.trigger();
    window.addEventListener("focus", onFocus);

    return () => {
      active = false;
      refresher.dispose();
      window.removeEventListener("focus", onFocus);
      for (const unlisten of unlisteners) {
        unlisten();
      }
    };
  }, [refresh]);

  const handleMarkRead = useCallback(
    async (notification: AppNotification, isRead: boolean) => {
      if (!workspaceId) return;
      const updated = await markNotificationRead(workspaceId, notification.id, isRead);
      setNotifications((curr) => curr.map((n) => (n.id === updated.id ? updated : n)));
      const nextCounts = await getNotificationCounts(workspaceId);
      setCounts(nextCounts);
    },
    [workspaceId],
  );

  const handleMarkAllRead = useCallback(
    async (groupKey?: NotificationGroupKey | null) => {
      if (!workspaceId) return;
      await markAllNotificationsRead(workspaceId, groupKey);
      await refresh();
    },
    [workspaceId, refresh],
  );

  const handleCancelNotification = useCallback(
    async (notification: AppNotification) => {
      if (!workspaceId) return;
      const updated = await cancelNotification(workspaceId, notification.id);
      setNotifications((curr) => curr.map((n) => (n.id === updated.id ? updated : n)));
      const nextCounts = await getNotificationCounts(workspaceId);
      setCounts(nextCounts);
    },
    [workspaceId],
  );

  const handleCancelAllScheduled = useCallback(
    async (groupKey?: NotificationGroupKey | null) => {
      if (!workspaceId) return;
      await cancelAllScheduledNotifications(workspaceId, groupKey);
      await refresh();
    },
    [workspaceId, refresh],
  );

  const handleRescheduleNotification = useCallback(
    async (notification: AppNotification, alertAtIso: string) => {
      if (!workspaceId) return;
      const updated = await rescheduleNotification(workspaceId, notification.id, alertAtIso);
      setNotifications((curr) => curr.map((n) => (n.id === updated.id ? updated : n)));
      const nextCounts = await getNotificationCounts(workspaceId);
      setCounts(nextCounts);
    },
    [workspaceId],
  );

  const handleDeleteNotification = useCallback(
    async (notification: AppNotification) => {
      if (!workspaceId) return;
      await deleteNotification(workspaceId, notification.id);
      setNotifications((curr) => curr.filter((n) => n.id !== notification.id));
      setSelectedNotificationId((curr) => (curr === notification.id ? null : curr));
      const nextCounts = await getNotificationCounts(workspaceId);
      setCounts(nextCounts);
    },
    [workspaceId],
  );

  const handleClearHistory = useCallback(async () => {
    if (!workspaceId) return;
    await clearNotificationHistory(workspaceId);
    await refresh();
  }, [workspaceId, refresh]);

  const handleCreateCustomNotification = useCallback(
    async (input: {
      groupKey: NotificationGroupKey;
      title: string;
      body?: string;
      alertAt: string;
    }) => {
      if (!workspaceId) return;
      const created = await createCustomNotification({ workspaceId, ...input });
      setSelectedNotificationId(created.id);
      await refresh();
    },
    [workspaceId, refresh],
  );

  const handleReconcileCalendar = useCallback(async () => {
    if (!workspaceId) return;
    await reconcileCalendarNotifications(workspaceId);
    await refresh();
  }, [workspaceId, refresh]);

  const handleUpdatePreference = useCallback(
    async (input: {
      platform: NotificationPlatform;
      groupKey: NotificationGroupKey;
      enabled: boolean;
      leadMinutes?: number;
      delaySeconds?: number;
      osNotificationMode?: OsNotificationMode;
      androidImportance?: AndroidImportance;
    }) => {
      const updated = await updateNotificationGroupPreference(input);
      setPreferences((curr) => {
        const exists = curr.some((p) => p.id === updated.id);
        return exists ? curr.map((p) => (p.id === updated.id ? updated : p)) : [...curr, updated];
      });
      await refresh();
    },
    [refresh],
  );

  const handleRequestPermission = useCallback(async () => {
    await requestNotificationPlatformPermission();
    await refresh();
  }, [refresh]);

  const handleOpenChannelSettings = useCallback(async (groupKey: NotificationGroupKey) => {
    await openAndroidChannelSettings(groupKey);
  }, []);

  return {
    notifications,
    counts,
    preferences,
    platformStatus,
    selectedNotificationId,
    setSelectedNotificationId,
    refresh,
    handleMarkRead: reporting(onError, handleMarkRead),
    handleMarkAllRead: reporting(onError, handleMarkAllRead),
    handleCancelNotification: reporting(onError, handleCancelNotification),
    handleCancelAllScheduled: reporting(onError, handleCancelAllScheduled),
    handleRescheduleNotification: reporting(onError, handleRescheduleNotification),
    handleDeleteNotification: reporting(onError, handleDeleteNotification),
    handleClearHistory: reporting(onError, handleClearHistory),
    handleCreateCustomNotification: reporting(onError, handleCreateCustomNotification),
    handleReconcileCalendar: reporting(onError, handleReconcileCalendar),
    handleUpdatePreference: reporting(onError, handleUpdatePreference),
    handleRequestPermission: reporting(onError, handleRequestPermission),
    handleOpenChannelSettings: reporting(onError, handleOpenChannelSettings),
  };
}
