import { describe, expect, it, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  cancelAllScheduledNotifications,
  cancelNotification,
  getNotificationCounts,
  listNotificationGroupPreferences,
  listNotifications,
  markNotificationRead,
  sendTestNotification,
  updateNotificationGroupPreference,
  type AppNotification,
} from "../../lib/tauri/notifications";
import { getTranslator } from "../../lib/i18n";
import {
  formatAlertCountdown,
  getNotificationPopoverItems,
  jiraBatchChanges,
  localizeNotification,
  notificationMatchesFilter,
  parseNotificationPayload,
} from "./notificationUtils";

const tEn = getTranslator("en");
const tFa = getTranslator("fa");

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

const sampleMeetingNotif: AppNotification = {
  id: "cal_meeting:ev-1",
  workspaceId: "w-1",
  groupKey: "calendar_meeting",
  sourceType: "calendar_event",
  sourceId: "ev-1",
  title: "Architecture Review",
  body: "Starts in 10 min · Room A",
  payloadJson: JSON.stringify({
    eventId: "ev-1",
    startsAt: "2026-12-01T12:00:00Z",
    endsAt: "2026-12-01T12:30:00Z",
    meetingUrl: "https://meet.example.com/arch",
    leadMinutes: 10,
  }),
  alertAt: "2026-12-01T11:50:00Z",
  status: "scheduled",
  isRead: false,
  readAt: null,
  notifiedAt: null,
  cancelledAt: null,
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T10:00:00Z",
};

const sampleJiraNotif: AppNotification = {
  id: "n-jira-1",
  workspaceId: "w-1",
  groupKey: "jira_status",
  sourceType: "task_instance",
  sourceId: "t-1",
  title: "SHOP-99: Checkout timeout fix",
  body: "Status changed from Open to In progress (Jira: In Progress)",
  payloadJson: JSON.stringify({
    taskInstanceId: "t-1",
    issueKey: "SHOP-99",
    jiraStatus: "In Progress",
    fromExecutionStatus: "pending",
    toExecutionStatus: "in_progress",
    issueUrl: "https://jira.example.com/browse/SHOP-99",
  }),
  alertAt: "2026-12-01T10:15:00Z",
  status: "notified",
  isRead: true,
  readAt: "2026-12-01T10:16:00Z",
  notifiedAt: "2026-12-01T10:15:00Z",
  cancelledAt: null,
  createdAt: "2026-12-01T10:15:00Z",
  updatedAt: "2026-12-01T10:16:00Z",
};

describe("notifications utilities & Tauri client", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("parses notification payloads safely", () => {
    const meetingPayload = parseNotificationPayload(sampleMeetingNotif.payloadJson);
    expect(meetingPayload.meetingUrl).toBe("https://meet.example.com/arch");
    expect(meetingPayload.leadMinutes).toBe(10);

    const jiraPayload = parseNotificationPayload(sampleJiraNotif.payloadJson);
    expect(jiraPayload.taskInstanceId).toBe("t-1");
    expect(jiraPayload.issueKey).toBe("SHOP-99");

    const deletedPayload = parseNotificationPayload(
      JSON.stringify({
        taskInstanceId: "t-2",
        linkId: "link-222",
        issueKey: "APP-222",
        jiraStatus: "Deleted in Jira",
        issueDeleted: true,
      }),
    );
    expect(deletedPayload.issueDeleted).toBe(true);
    expect(deletedPayload.linkId).toBe("link-222");
    expect(deletedPayload.issueKey).toBe("APP-222");

    expect(parseNotificationPayload("{invalid-json")).toEqual({});
  });

  it("formats countdown labels accurately", () => {
    const nowMs = Date.parse("2026-12-01T11:35:00Z");
    expect(
      formatAlertCountdown("2026-12-01T11:50:00Z", nowMs, tEn),
    ).toBe("In 15m");
    expect(
      formatAlertCountdown("2026-12-01T13:05:00Z", nowMs, tEn),
    ).toBe("In 1h 30m");
    expect(
      formatAlertCountdown("2026-12-01T11:35:10Z", nowMs, tEn),
    ).toBe("Due now");
  });

  it("filters notifications by status, unread state, and group", () => {
    expect(notificationMatchesFilter(sampleMeetingNotif, "all", "all")).toBe(false);
    expect(notificationMatchesFilter(sampleMeetingNotif, "unread", "all")).toBe(false);
    expect(notificationMatchesFilter(sampleJiraNotif, "all", "all")).toBe(true);
    expect(notificationMatchesFilter(sampleJiraNotif, "unread", "all")).toBe(false);
    expect(
      notificationMatchesFilter({ ...sampleMeetingNotif, status: "notified" }, "unread", "all"),
    ).toBe(true);
    expect(notificationMatchesFilter(sampleMeetingNotif, "scheduled", "calendar_meeting")).toBe(
      true,
    );
    expect(notificationMatchesFilter(sampleMeetingNotif, "scheduled", "jira_status")).toBe(false);
    expect(notificationMatchesFilter(sampleJiraNotif, "notified", "jira_status")).toBe(true);
  });

  it("includes upcoming scheduled notifications in the bell popover", () => {
    expect(getNotificationPopoverItems([sampleMeetingNotif])).toEqual([sampleMeetingNotif]);
  });

  it("provides matching English and Persian notification translations", () => {
    expect(tEn(($) => $.notifications.groups.calendar_meeting)).toBe("Calendar Meetings");
    expect(tFa(($) => $.notifications.groups.calendar_meeting)).toBe("جلسات تقویم");
    expect(tEn(($) => $.notifications.actions.cancelBeforeNotify)).toBeTruthy();
    expect(tFa(($) => $.notifications.actions.cancelBeforeNotify)).toBeTruthy();
  });

  it("invokes notification commands with expected DTO payloads", async () => {
    vi.mocked(invoke).mockResolvedValueOnce([sampleMeetingNotif]);
    const list = await listNotifications({
      workspaceId: "w-1",
      status: "scheduled",
      groupKey: "calendar_meeting",
      unreadOnly: true,
    });
    expect(list).toHaveLength(1);
    expect(invoke).toHaveBeenCalledWith("notification_list", {
      input: {
        workspaceId: "w-1",
        status: "scheduled",
        groupKey: "calendar_meeting",
        unreadOnly: true,
        limit: 200,
        offset: 0,
      },
    });

    vi.mocked(invoke).mockResolvedValueOnce({
      total: 2,
      unread: 1,
      scheduled: 1,
      notified: 1,
      cancelled: 0,
    });
    await getNotificationCounts("w-1");
    expect(invoke).toHaveBeenCalledWith("notification_counts", {
      input: { workspaceId: "w-1" },
    });

    vi.mocked(invoke).mockResolvedValueOnce({ ...sampleMeetingNotif, isRead: true });
    await markNotificationRead("w-1", "cal_meeting:ev-1", true);
    expect(invoke).toHaveBeenCalledWith("notification_mark_read", {
      input: {
        workspaceId: "w-1",
        notificationId: "cal_meeting:ev-1",
        isRead: true,
      },
    });

    vi.mocked(invoke).mockResolvedValueOnce({ ...sampleMeetingNotif, status: "cancelled" });
    await cancelNotification("w-1", "cal_meeting:ev-1");
    expect(invoke).toHaveBeenCalledWith("notification_cancel", {
      input: {
        workspaceId: "w-1",
        notificationId: "cal_meeting:ev-1",
      },
    });

    vi.mocked(invoke).mockResolvedValueOnce(1);
    await cancelAllScheduledNotifications("w-1", "calendar_meeting");
    expect(invoke).toHaveBeenCalledWith("notification_cancel_all_scheduled", {
      input: {
        workspaceId: "w-1",
        groupKey: "calendar_meeting",
      },
    });

    vi.mocked(invoke).mockResolvedValueOnce([]);
    await listNotificationGroupPreferences();
    expect(invoke).toHaveBeenCalledWith("notification_group_preferences_list");

    vi.mocked(invoke).mockResolvedValueOnce({
      id: "android:jira_status",
      platform: "android",
      groupKey: "jira_status",
      enabled: false,
      leadMinutes: 10,
      delaySeconds: 10,
      osNotificationMode: "when_unfocused",
      androidImportance: "default",
      updatedAt: "2026-12-01T10:00:00Z",
    });
    await updateNotificationGroupPreference({
      platform: "android",
      groupKey: "jira_status",
      enabled: false,
      delaySeconds: 10,
    });
    expect(invoke).toHaveBeenCalledWith("notification_group_preference_update", {
      input: {
        platform: "android",
        groupKey: "jira_status",
        enabled: false,
        leadMinutes: null,
        delaySeconds: 10,
        osNotificationMode: null,
        androidImportance: null,
      },
    });

    vi.mocked(invoke).mockResolvedValueOnce(undefined);
    await sendTestNotification();
    expect(invoke).toHaveBeenCalledWith("notification_send_test", { input: null });

    vi.mocked(invoke).mockResolvedValueOnce(undefined);
    await sendTestNotification({
      title: tEn(($) => $.notifications.testNotificationTitle),
      subtitle: tEn(($) => $.notifications.testNotificationSubtitle),
      body: tEn(($) => $.notifications.testNotificationBody),
    });
    expect(invoke).toHaveBeenCalledWith("notification_send_test", {
      input: {
        title: tEn(($) => $.notifications.testNotificationTitle),
        subtitle: tEn(($) => $.notifications.testNotificationSubtitle),
        body: tEn(($) => $.notifications.testNotificationBody),
        groupKey: null,
      },
    });
  });

  it("provides localized test notification strings in English and Persian", () => {
    expect(tEn(($) => $.notifications.testNotificationBtn).length).toBeGreaterThan(0);
    expect(tFa(($) => $.notifications.testNotificationBtn).length).toBeGreaterThan(0);
    expect(tEn(($) => $.notifications.testNotificationSent).length).toBeGreaterThan(0);
    expect(tFa(($) => $.notifications.testNotificationSent).length).toBeGreaterThan(0);
  });

  it("renders notification text in the UI language from the payload", () => {
    const base: AppNotification = {
      id: "n-1",
      workspaceId: "ws-1",
      groupKey: "calendar_meeting",
      sourceType: "calendar_event",
      sourceId: "ev-1",
      title: "Weekly sync",
      body: "Starts in 10 min · Room 4",
      payloadJson: JSON.stringify({ leadMinutes: 10, location: "Room 4" }),
      alertAt: "2026-12-01T10:00:00Z",
      status: "scheduled",
      isRead: false,
      readAt: null,
      notifiedAt: null,
      cancelledAt: null,
      createdAt: "2026-12-01T09:00:00Z",
      updatedAt: "2026-12-01T09:00:00Z",
    };
    expect(localizeNotification(base, tEn)).toEqual({ title: "Weekly sync", body: "Starts in 10 min · Room 4" });
    const fa = localizeNotification(base, tFa);
    expect(fa.title).toBe("Weekly sync");
    expect(fa.body.startsWith("۱۰ دقیقه دیگر")).toBe(true);

    const status = {
      ...base,
      groupKey: "jira_status" as const,
      title: "APP-1: Fix login",
      body: "Status changed from Open to Done (Jira: Closed)",
      payloadJson: JSON.stringify({ fromExecutionStatus: "pending", toExecutionStatus: "completed", jiraStatus: "Closed" }),
    };
    expect(localizeNotification(status, tEn).body).toBe(status.body);
    expect(localizeNotification(status, tFa).body).toContain("Closed");
    expect(localizeNotification(status, tFa).body).not.toContain("Status changed");

    const custom = { ...base, groupKey: "jira_status" as const, payloadJson: "{}" };
    expect(localizeNotification(custom, tFa)).toEqual({ title: base.title, body: base.body });
  });

  it("summarises a batch Jira sync in one notification, matching the backend text", () => {
    const changes = [
      { taskInstanceId: "t-1", issueKey: "ENG-1", fromExecutionStatus: "in_progress", toExecutionStatus: "completed" },
      { taskInstanceId: "t-2", issueKey: "ENG-2", fromExecutionStatus: "pending", toExecutionStatus: "in_progress" },
      { taskInstanceId: "t-3", issueKey: "ENG-3", fromExecutionStatus: "in_progress", toExecutionStatus: "completed" },
    ];
    const batch: AppNotification = {
      ...sampleJiraNotif,
      sourceType: "custom",
      title: "stored title",
      body: "stored body",
      payloadJson: JSON.stringify({ batch: true, changes }),
    };
    expect(jiraBatchChanges(parseNotificationPayload(batch.payloadJson))).toEqual(changes);
    expect(jiraBatchChanges(parseNotificationPayload(sampleJiraNotif.payloadJson))).toEqual([]);
    // Same strings as the Rust batch test, so in-app and OS text agree.
    expect(localizeNotification(batch, tEn)).toEqual({
      title: "3 tasks changed status in Jira",
      body: "Done: 2 · In progress: 1",
    });
    const fa = localizeNotification(batch, tFa);
    expect(fa.title).toContain("۳");
    expect(fa.title).not.toContain("tasks");
    expect(fa.body).toContain("۲");
    expect(fa.body).not.toContain("Done");
  });
});
