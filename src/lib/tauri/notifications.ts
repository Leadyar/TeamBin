import { invoke } from "@tauri-apps/api/core";

export type NotificationGroupKey = "calendar_meeting" | "jira_status";
export type NotificationPlatform = "desktop" | "android";
export type NotificationStatus = "scheduled" | "notified" | "cancelled";
export type OsNotificationMode = "always" | "when_unfocused" | "never";
export type AndroidImportance = "high" | "default" | "low";

export type AppNotification = {
  id: string;
  workspaceId: string;
  groupKey: NotificationGroupKey;
  sourceType: "calendar_event" | "task_instance" | "custom";
  sourceId: string;
  title: string;
  body: string;
  payloadJson: string;
  alertAt: string;
  status: NotificationStatus;
  isRead: boolean;
  readAt: string | null;
  notifiedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type NotificationCounts = {
  total: number;
  unread: number;
  scheduled: number;
  notified: number;
  cancelled: number;
};

export type NotificationGroupPreference = {
  id: string;
  platform: NotificationPlatform;
  groupKey: NotificationGroupKey;
  enabled: boolean;
  leadMinutes: number;
  delaySeconds: number;
  osNotificationMode: OsNotificationMode;
  androidImportance: AndroidImportance;
  updatedAt: string;
};

export type NotificationPlatformStatus = {
  platform: NotificationPlatform;
  permissionGranted: boolean;
  supportsChannels: boolean;
};

export type NotificationListFilter = {
  workspaceId: string;
  status?: NotificationStatus | null;
  groupKey?: NotificationGroupKey | null;
  unreadOnly?: boolean;
  limit?: number;
  offset?: number;
};

export function listNotifications(filter: NotificationListFilter): Promise<AppNotification[]> {
  return invoke<AppNotification[]>("notification_list", {
    input: {
      workspaceId: filter.workspaceId,
      status: filter.status ?? null,
      groupKey: filter.groupKey ?? null,
      unreadOnly: filter.unreadOnly ?? false,
      limit: filter.limit ?? 200,
      offset: filter.offset ?? 0,
    },
  });
}

export function getNotificationCounts(workspaceId: string): Promise<NotificationCounts> {
  return invoke<NotificationCounts>("notification_counts", { input: { workspaceId } });
}

export function markNotificationRead(
  workspaceId: string,
  notificationId: string,
  isRead: boolean,
): Promise<AppNotification> {
  return invoke<AppNotification>("notification_mark_read", {
    input: { workspaceId, notificationId, isRead },
  });
}

export function markAllNotificationsRead(
  workspaceId: string,
  groupKey?: NotificationGroupKey | null,
): Promise<number> {
  return invoke<number>("notification_mark_all_read", {
    input: { workspaceId, groupKey: groupKey ?? null },
  });
}

export function cancelNotification(
  workspaceId: string,
  notificationId: string,
): Promise<AppNotification> {
  return invoke<AppNotification>("notification_cancel", {
    input: { workspaceId, notificationId },
  });
}

export function cancelAllScheduledNotifications(
  workspaceId: string,
  groupKey?: NotificationGroupKey | null,
): Promise<number> {
  return invoke<number>("notification_cancel_all_scheduled", {
    input: { workspaceId, groupKey: groupKey ?? null },
  });
}

export function rescheduleNotification(
  workspaceId: string,
  notificationId: string,
  alertAt: string,
): Promise<AppNotification> {
  return invoke<AppNotification>("notification_reschedule", {
    input: { workspaceId, notificationId, alertAt },
  });
}

export function deleteNotification(workspaceId: string, notificationId: string): Promise<void> {
  return invoke<void>("notification_delete", {
    input: { workspaceId, notificationId },
  });
}

export function clearNotificationHistory(workspaceId: string): Promise<number> {
  return invoke<number>("notification_clear_history", { input: { workspaceId } });
}

export function createCustomNotification(input: {
  workspaceId: string;
  groupKey?: NotificationGroupKey;
  title: string;
  body?: string;
  alertAt: string;
}): Promise<AppNotification> {
  return invoke<AppNotification>("notification_create_custom", {
    input: {
      workspaceId: input.workspaceId,
      groupKey: input.groupKey ?? "calendar_meeting",
      title: input.title,
      body: input.body ?? null,
      alertAt: input.alertAt,
    },
  });
}

export function listNotificationGroupPreferences(): Promise<NotificationGroupPreference[]> {
  return invoke<NotificationGroupPreference[]>("notification_group_preferences_list");
}

export function updateNotificationGroupPreference(input: {
  platform: NotificationPlatform;
  groupKey: NotificationGroupKey;
  enabled: boolean;
  leadMinutes?: number;
  delaySeconds?: number;
  osNotificationMode?: OsNotificationMode;
  androidImportance?: AndroidImportance;
}): Promise<NotificationGroupPreference> {
  return invoke<NotificationGroupPreference>("notification_group_preference_update", {
    input: {
      platform: input.platform,
      groupKey: input.groupKey,
      enabled: input.enabled,
      leadMinutes: input.leadMinutes ?? null,
      delaySeconds: input.delaySeconds ?? null,
      osNotificationMode: input.osNotificationMode ?? null,
      androidImportance: input.androidImportance ?? null,
    },
  });
}

export function reconcileCalendarNotifications(workspaceId: string): Promise<number> {
  return invoke<number>("notification_reconcile_calendar", { input: { workspaceId } });
}

export function getNotificationPlatformStatus(): Promise<NotificationPlatformStatus> {
  return invoke<NotificationPlatformStatus>("notification_platform_status");
}

export function requestNotificationPlatformPermission(): Promise<boolean> {
  return invoke<boolean>("notification_request_platform_permission");
}

export function openAndroidChannelSettings(groupKey: NotificationGroupKey): Promise<void> {
  return invoke<void>("notification_open_android_channel_settings", { groupKey });
}

export function consumePendingOpenedNotification(): Promise<string | null> {
  return invoke<string | null>("notification_consume_pending_open");
}

export function sendTestNotification(input?: {
  title?: string;
  body?: string;
  subtitle?: string;
  groupKey?: NotificationGroupKey;
}): Promise<void> {
  return invoke<void>("notification_send_test", {
    input: input
      ? {
          title: input.title ?? null,
          body: input.body ?? null,
          subtitle: input.subtitle ?? null,
          groupKey: input.groupKey ?? null,
        }
      : null,
  });
}
