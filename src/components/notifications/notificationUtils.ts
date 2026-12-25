import { translateValue, type Translate } from "../../lib/i18n";
import type { AppNotification } from "../../lib/tauri/notifications";

/** One task moved by a Jira sync; batch notifications carry a list of these. */
export type JiraStatusChangeEntry = {
  taskInstanceId?: string;
  taskTitle?: string;
  issueKey?: string;
  jiraStatus?: string;
  fromExecutionStatus?: string;
  toExecutionStatus?: string;
  issueUrl?: string | null;
};

export type ParsedNotificationPayload = {
  eventId?: string;
  startsAt?: string;
  endsAt?: string;
  meetingUrl?: string | null;
  location?: string | null;
  organizer?: string | null;
  leadMinutes?: number;
  taskTitle?: string;
  taskInstanceId?: string;
  linkId?: string;
  issueKey?: string;
  jiraStatus?: string;
  issueDeleted?: boolean;
  fromExecutionStatus?: string;
  toExecutionStatus?: string;
  issueUrl?: string | null;
  batch?: boolean;
  changes?: JiraStatusChangeEntry[];
};

export function parseNotificationPayload(payloadJson: string): ParsedNotificationPayload {
  try {
    const parsed = JSON.parse(payloadJson || "{}");
    if (parsed && typeof parsed === "object") {
      return parsed as ParsedNotificationPayload;
    }
    return {};
  } catch {
    return {};
  }
}

/**
 * Title and body in the current UI language, rendered from the structured
 * payload. Stored text is canonical English (see the Rust `localize_notification`,
 * which applies the same rules to OS notifications); custom notifications and
 * payloads from older versions keep their stored text.
 */
/** The changes listed by a batch Jira notification; empty for every other payload. */
export function jiraBatchChanges(payload: ParsedNotificationPayload): JiraStatusChangeEntry[] {
  return payload.batch === true && Array.isArray(payload.changes) ? payload.changes : [];
}

export function executionStatusLabel(t: Translate, value: string): string {
  return translateValue(t, "badges.execution", value, t(($) => $.notifications.messages.statusUpdated));
}

/** "Done: 3 · In progress: 2" — target statuses by count, most frequent first. */
function jiraBatchBody(changes: JiraStatusChangeEntry[], t: Translate): string {
  const counts = new Map<string, number>();
  for (const change of changes) {
    if (change.toExecutionStatus) {
      counts.set(change.toExecutionStatus, (counts.get(change.toExecutionStatus) ?? 0) + 1);
    }
  }
  // Array sort is stable, so equal counts keep first-seen order (as in Rust).
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([status, amount]) =>
      t(($) => $.notifications.messages.jiraBatchStatusCount, { status: executionStatusLabel(t, status), amount }),
    )
    .join(t(($) => $.notifications.messages.bodySeparator));
}

export function localizeNotification(item: AppNotification, t: Translate): { title: string; body: string } {
  const payload = parseNotificationPayload(item.payloadJson);
  let { title, body } = item;
  if (item.groupKey === "calendar_meeting" && typeof payload.leadMinutes === "number") {
    const parts = [
      payload.leadMinutes > 0
        ? t(($) => $.notifications.messages.meetingStartsIn, { minutes: payload.leadMinutes })
        : t(($) => $.notifications.messages.meetingStartingNow),
      ...[payload.location, payload.organizer].map((v) => v?.trim()).filter((v): v is string => Boolean(v)),
    ];
    body = parts.join(t(($) => $.notifications.messages.bodySeparator));
  } else if (item.groupKey === "jira_status") {
    const status = (value: string) => executionStatusLabel(t, value);
    const changes = jiraBatchChanges(payload);
    if (changes.length > 0) {
      title = t(($) => $.notifications.messages.jiraBatchTitle, { count: changes.length });
      body = jiraBatchBody(changes, t);
    } else if (payload.issueDeleted) {
      if (payload.issueKey && payload.taskTitle) {
        title = t(($) => $.notifications.messages.jiraDeletedTitle, {
          issueKey: payload.issueKey,
          taskTitle: payload.taskTitle,
        });
      }
      body = t(($) => $.notifications.messages.jiraDeletedBody);
    } else if (payload.fromExecutionStatus && payload.toExecutionStatus && payload.jiraStatus) {
      body = t(($) => $.notifications.messages.jiraStatusChanged, {
        from: status(payload.fromExecutionStatus),
        to: status(payload.toExecutionStatus),
        jiraStatus: payload.jiraStatus,
      });
    }
  }
  return { title, body };
}

export function getNotificationPopoverItems(notifications: AppNotification[]): AppNotification[] {
  const recentUnread = notifications
    .filter((n) => n.status === "notified" && !n.isRead)
    .sort((a, b) => b.alertAt.localeCompare(a.alertAt));
  const upcoming = notifications
    .filter((n) => n.status === "scheduled")
    .sort((a, b) => a.alertAt.localeCompare(b.alertAt));
  const fallbackRecent = notifications
    .filter((n) => n.status === "notified" && n.isRead)
    .sort((a, b) => b.alertAt.localeCompare(a.alertAt));
  return [...recentUnread, ...upcoming, ...fallbackRecent].slice(0, 8);
}

export function formatAlertCountdown(
  alertAtIso: string,
  nowMs: number,
  t: Translate,
): string {
  const targetMs = Date.parse(alertAtIso);
  if (Number.isNaN(targetMs)) return "";
  const diffMs = targetMs - nowMs;
  if (diffMs <= 30_000) return t(($) => $.notifications.countdownNow);
  const totalMin = Math.ceil(diffMs / 60_000);
  if (totalMin < 60) return t(($) => $.notifications.countdownInMin, { m: totalMin });
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? t(($) => $.notifications.countdownInHrMin, { h, m }) : t(($) => $.notifications.countdownInHr, { h });
}

export function notificationMatchesFilter(
  item: AppNotification,
  statusFilter: "all" | "unread" | "scheduled" | "notified" | "cancelled",
  groupFilter: "all" | AppNotification["groupKey"],
): boolean {
  if (groupFilter !== "all" && item.groupKey !== groupFilter) return false;
  switch (statusFilter) {
    case "unread":
      return !item.isRead && item.status === "notified";
    case "scheduled":
      return item.status === "scheduled";
    case "notified":
      return item.status === "notified";
    case "cancelled":
      return item.status === "cancelled";
    default:
      return item.status !== "scheduled";
  }
}
