import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import type {
  AndroidImportance,
  AppNotification,
  NotificationCounts,
  NotificationGroupKey,
  NotificationGroupPreference,
  NotificationPlatform,
  NotificationPlatformStatus,
  OsNotificationMode,
} from "../../lib/tauri/notifications";
import { openExternalUrl } from "../../lib/tauri";
import { formatInWorkspaceTimezone, toLocalDateTimeInput } from "../../lib/format";
import { intlLocale, useI18n } from "../../lib/i18n";
import {
  AlertIcon,
  BellIcon,
  BellOffIcon,
  CalendarIcon,
  CheckCircleIcon,
  CheckIcon,
  ClockIcon,
  ExternalLinkIcon,
  JiraIcon,
  LinkIcon,
  MoreVerticalIcon,
  PlusIcon,
  RefreshIcon,
  RotateCcwIcon,
  SlidersIcon,
  TrashIcon,
  VideoIcon,
  XCircleIcon,
  XIcon,
} from "../shared/Icons";
import { NotificationGroupControls } from "./NotificationGroupControls";
import {
  executionStatusLabel,
  formatAlertCountdown,
  jiraBatchChanges,
  localizeNotification,
  notificationMatchesFilter,
  parseNotificationPayload,
} from "./notificationUtils";
import { PageHeader } from "../shared/PageHeader";

/** The actions report their own failures and resolve to whether they worked. */
export type NotificationsViewProps = {
  workspaceId: string;
  workspaceTimezone: string;
  notifications: AppNotification[];
  counts: NotificationCounts;
  preferences: NotificationGroupPreference[];
  platformStatus: NotificationPlatformStatus | null;
  selectedNotificationId: string | null;
  onSelectNotificationId: (id: string | null) => void;
  onMarkRead: (notification: AppNotification, isRead: boolean) => Promise<boolean>;
  onMarkAllRead: (groupKey?: NotificationGroupKey | null) => Promise<boolean>;
  onCancelNotification: (notification: AppNotification) => Promise<boolean>;
  onCancelAllScheduled: (groupKey?: NotificationGroupKey | null) => Promise<boolean>;
  onRescheduleNotification: (notification: AppNotification, alertAtIso: string) => Promise<boolean>;
  onDeleteNotification: (notification: AppNotification) => Promise<boolean>;
  onClearHistory: () => Promise<boolean>;
  onCreateCustomNotification: (input: {
    groupKey: NotificationGroupKey;
    title: string;
    body?: string;
    alertAt: string;
  }) => Promise<boolean>;
  onReconcileCalendar: () => Promise<boolean>;
  onUpdatePreference: (input: {
    platform: NotificationPlatform;
    groupKey: NotificationGroupKey;
    enabled: boolean;
    leadMinutes?: number;
    delaySeconds?: number;
    osNotificationMode?: OsNotificationMode;
    androidImportance?: AndroidImportance;
  }) => Promise<boolean>;
  onRequestPermission: () => Promise<boolean>;
  onOpenChannelSettings: (groupKey: NotificationGroupKey) => Promise<boolean>;
  onOpenTaskId: (taskId: string) => void;
  onOpenSchedule: () => void;
  onHandleDeletedJiraTaskStatus?: (
    notification: AppNotification,
    taskId: string,
    status: "cancelled" | "completed",
  ) => Promise<boolean>;
  onUnlinkDeletedJiraIssue?: (
    notification: AppNotification,
    linkId: string,
  ) => Promise<boolean>;
};

type StatusTab = "all" | "unread" | "scheduled" | "notified" | "cancelled";
type MainTab = "inbox" | "controls";

export function NotificationsView({
  workspaceTimezone,
  notifications,
  counts,
  preferences,
  platformStatus,
  selectedNotificationId,
  onSelectNotificationId,
  onMarkRead,
  onMarkAllRead,
  onCancelNotification,
  onCancelAllScheduled,
  onRescheduleNotification,
  onDeleteNotification,
  onClearHistory,
  onCreateCustomNotification,
  onReconcileCalendar,
  onUpdatePreference,
  onRequestPermission,
  onOpenChannelSettings,
  onOpenTaskId,
  onOpenSchedule,
  onHandleDeletedJiraTaskStatus,
  onUnlinkDeletedJiraIssue,
}: NotificationsViewProps) {
  const { locale, calendarSystem, t } = useI18n();
  const [mainTab, setMainTab] = useState<MainTab>("inbox");
  const [statusFilter, setStatusFilter] = useState<StatusTab>("all");
  const [groupFilter, setGroupFilter] = useState<"all" | NotificationGroupKey>("all");
  const [busyPrefKey, setBusyPrefKey] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customTitle, setCustomTitle] = useState("");
  const [customBody, setCustomBody] = useState("");
  const [customGroup, setCustomGroup] = useState<NotificationGroupKey>("calendar_meeting");
  const [customAlertLocal, setCustomAlertLocal] = useState(() =>
    toLocalDateTimeInput(new Date(Date.now() + 5 * 60_000)),
  );

  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const filtered = useMemo(() => {
    const items = notifications.filter((item) =>
      notificationMatchesFilter(item, statusFilter, groupFilter),
    );
    if (statusFilter === "scheduled") {
      return [...items].sort((a, b) => a.alertAt.localeCompare(b.alertAt));
    }
    return [...items].sort((a, b) => b.alertAt.localeCompare(a.alertAt));
  }, [notifications, statusFilter, groupFilter]);

  const selectedNotification = useMemo(
    () => notifications.find((n) => n.id === selectedNotificationId) ?? null,
    [notifications, selectedNotificationId],
  );

  const selectedPayload = useMemo(
    () => (selectedNotification ? parseNotificationPayload(selectedNotification.payloadJson) : {}),
    [selectedNotification],
  );

  async function handleSelectAndRead(item: AppNotification) {
    onSelectNotificationId(item.id);
    if (!item.isRead) {
      await onMarkRead(item, true);
    }
  }

  async function handleCreateCustom(event: FormEvent) {
    event.preventDefault();
    const trimmed = customTitle.trim();
    if (!trimmed) return;
    const parsedDate = new Date(customAlertLocal);
    const alertAt = Number.isNaN(parsedDate.getTime())
      ? new Date(Date.now() + 5 * 60_000).toISOString()
      : parsedDate.toISOString();
    const saved = await onCreateCustomNotification({
      groupKey: customGroup,
      title: trimmed,
      body: customBody.trim() || undefined,
      alertAt,
    });
    if (!saved) return;
    setCustomTitle("");
    setCustomBody("");
    setShowCustomForm(false);
  }

  async function handlePrefUpdate(input: Parameters<typeof onUpdatePreference>[0]) {
    const key = `${input.platform}:${input.groupKey}`;
    setBusyPrefKey(key);
    try {
      await onUpdatePreference(input);
    } finally {
      setBusyPrefKey(null);
    }
  }

  function snoozeFromNow(item: AppNotification, minutes: number) {
    const baseMs = Math.max(Date.now(), Date.parse(item.alertAt) || Date.now());
    const targetIso = new Date(baseMs + minutes * 60_000).toISOString();
    return onRescheduleNotification(item, targetIso);
  }


  // Escape closes the reader (the bottom sheet on phones)
  useEffect(() => {
    if (!selectedNotification) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented) onSelectNotificationId(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedNotification, onSelectNotificationId]);

  const fmtTime = (iso: string) =>
    formatInWorkspaceTimezone(iso, workspaceTimezone, locale, calendarSystem);

  const groupScope = groupFilter === "all" ? null : groupFilter;
  const moreActions: NotifMenuItem[] = [
    {
      key: "sync",
      icon: <RefreshIcon size={14} />,
      label: t(($) => $.notifications.syncCalendarAlerts),
      onSelect: () => void onReconcileCalendar(),
    },
  ];
  if (counts.scheduled > 0) {
    moreActions.push({
      key: "cancel-all",
      icon: <XCircleIcon size={14} />,
      label: t(($) => $.notifications.cancelAllScheduled),
      onSelect: () => void onCancelAllScheduled(groupScope),
      danger: true,
    });
  }
  if (counts.notified > 0 || counts.cancelled > 0) {
    moreActions.push({
      key: "clear",
      icon: <TrashIcon size={14} />,
      label: t(($) => $.notifications.clearHistory),
      onSelect: () => void onClearHistory(),
      danger: true,
    });
  }

  return (
    <section className="panel-card app-page notif-center-panel" aria-labelledby="notifications-title">
      <PageHeader
        titleId="notifications-title"
        title={t(($) => $.notifications.title)}
        subtitle={t(($) => $.notifications.subtitle)}
        actions={
            <div className="nc-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={mainTab === "inbox"}
                className="nc-tab"
                onClick={() => setMainTab("inbox")}
              >
                <BellIcon size={15} />
                <span>{t(($) => $.notifications.tabInboxShort)}</span>
                {counts.unread > 0 && <span className="nc-tab-count">{numFmt.format(counts.unread)}</span>}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mainTab === "controls"}
                className="nc-tab"
                onClick={() => setMainTab("controls")}
              >
                <SlidersIcon size={15} />
                <span>{t(($) => $.notifications.tabControlsShort)}</span>
              </button>
            </div>
        }
      />

      {mainTab === "controls" ? (
        <NotificationGroupControls
          preferences={preferences}
          platformStatus={platformStatus}
          busyKey={busyPrefKey}
          onUpdatePreference={handlePrefUpdate}
          onRequestPermission={onRequestPermission}
          onOpenChannelSettings={onOpenChannelSettings}
        />
      ) : (
        <>
          <div className="nc-toolbar">
            <div className="nc-filters" role="group" aria-label={t(($) => $.notifications.tabInbox)}>
              {(
                [
                  ["all", counts.notified + counts.cancelled],
                  ["unread", counts.unread],
                  ["scheduled", counts.scheduled],
                  ["notified", counts.notified],
                  ["cancelled", counts.cancelled],
                ] as const
              ).map(([key, count]) => (
                <button
                  key={key}
                  type="button"
                  className="nc-chip"
                  aria-pressed={statusFilter === key}
                  onClick={() => setStatusFilter(key)}
                >
                  <span>{t(($) => $.notifications.filters[key])}</span>
                  <span className="nc-chip-count tabular-nums">{numFmt.format(count)}</span>
                </button>
              ))}
            </div>

            <div className="nc-toolbar-actions">
              <select
                className="nc-group-select"
                aria-label={t(($) => $.notifications.filters.allGroups)}
                value={groupFilter}
                onChange={(event) => setGroupFilter(event.target.value as "all" | NotificationGroupKey)}
              >
                <option value="all">{t(($) => $.notifications.filters.allGroups)}</option>
                <option value="calendar_meeting">{t(($) => $.notifications.groups.calendar_meeting)}</option>
                <option value="jira_status">{t(($) => $.notifications.groups.jira_status)}</option>
              </select>

              {counts.unread > 0 && (
                <button
                  type="button"
                  className="nc-btn"
                  onClick={() => void onMarkAllRead(groupScope)}
                >
                  <CheckIcon size={14} />
                  <span>{t(($) => $.notifications.markAllRead)}</span>
                </button>
              )}

              <button
                type="button"
                className="btn-cta"
                aria-expanded={showCustomForm}
                onClick={() => setShowCustomForm((open) => !open)}
              >
                <span className="btn-cta-icon" aria-hidden="true"><PlusIcon size={16} /></span>
                <span className="btn-cta-label">{t(($) => $.notifications.scheduleCustom)}</span>
              </button>

              <NotifMoreMenu label={t(($) => $.notifications.moreActions)} items={moreActions} />
            </div>
          </div>

          {showCustomForm && (
            <form className="nc-custom-form" onSubmit={(e) => void handleCreateCustom(e)}>
              <div className="nc-custom-grid">
                <input
                  type="text"
                  required
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  placeholder={t(($) => $.notifications.customTitlePlaceholder)}
                  aria-label={t(($) => $.notifications.customTitlePlaceholder)}
                />
                <input
                  type="text"
                  value={customBody}
                  onChange={(e) => setCustomBody(e.target.value)}
                  placeholder={t(($) => $.notifications.customBodyPlaceholder)}
                  aria-label={t(($) => $.notifications.customBodyPlaceholder)}
                />
                <label className="nc-field">
                  <span>{t(($) => $.notifications.customGroupLabel)}</span>
                  <select
                    value={customGroup}
                    onChange={(e) => setCustomGroup(e.target.value as NotificationGroupKey)}
                  >
                    <option value="calendar_meeting">{t(($) => $.notifications.groups.calendar_meeting)}</option>
                    <option value="jira_status">{t(($) => $.notifications.groups.jira_status)}</option>
                  </select>
                </label>
                <label className="nc-field">
                  <span>{t(($) => $.notifications.customTimeLabel)}</span>
                  <input
                    type="datetime-local"
                    required
                    value={customAlertLocal}
                    onChange={(e) => setCustomAlertLocal(e.target.value)}
                  />
                </label>
              </div>
              <div className="nc-custom-actions">
                <button type="button" className="nc-btn" onClick={() => setShowCustomForm(false)}>
                  {t(($) => $.common.dismiss)}
                </button>
                <button type="submit" className="nc-btn is-primary">
                  {t(($) => $.notifications.createCustomBtn)}
                </button>
              </div>
            </form>
          )}

          <div className={`nc-layout ${selectedNotification ? "has-selection" : ""}`}>
            <div className="nc-list-panel">
              {filtered.length === 0 ? (
                <div className="nc-empty">
                  <BellOffIcon size={28} />
                  <p>{t(($) => $.notifications.emptyInbox)}</p>
                </div>
              ) : (
                <ul className="nc-list">
                  {filtered.map((item) => {
                    const isMeeting = item.groupKey === "calendar_meeting";
                    const isSelected = selectedNotification?.id === item.id;
                    const isScheduled = item.status === "scheduled";
                    const isCancelled = item.status === "cancelled";
                    const isUnread = !item.isRead && !isCancelled;
                    const countdown = isScheduled ? formatAlertCountdown(item.alertAt, nowMs, t) : "";
                    const text = localizeNotification(item, t);
                    const readLabel = item.isRead
                      ? t(($) => $.notifications.actions.markUnread)
                      : t(($) => $.notifications.actions.markRead);

                    return (
                      <li
                        key={item.id}
                        className={`nc-row ${isUnread ? "is-unread" : ""} ${isSelected ? "is-selected" : ""} ${isCancelled ? "is-cancelled" : ""}`}
                      >
                        <button
                          type="button"
                          className="nc-row-main"
                          aria-current={isSelected ? "true" : undefined}
                          onClick={() => void handleSelectAndRead(item)}
                        >
                          <span className={`nc-row-icon ${isMeeting ? "is-meeting" : "is-jira"}`} aria-hidden="true">
                            {isMeeting ? <CalendarIcon size={15} /> : <JiraIcon size={15} />}
                          </span>
                          <span className="nc-row-copy">
                            <span className="nc-row-title" dir="auto">{text.title}</span>
                            {text.body && <span className="nc-row-body" dir="auto">{text.body}</span>}
                            <span className="nc-row-meta tabular-nums">
                              <span>{t(($) => $.notifications.groups[item.groupKey])}</span>
                              <span className="nc-dot" aria-hidden="true">·</span>
                              <span>{fmtTime(item.alertAt)}</span>
                              {countdown && <span className="notif-countdown-chip">{countdown}</span>}
                              {item.status !== "notified" && (
                                <span className={`notif-status-pill is-${item.status}`}>
                                  {t(($) => $.notifications.statuses[item.status])}
                                </span>
                              )}
                            </span>
                          </span>
                          {isUnread && (
                            <span className="nc-unread-dot" role="img" aria-label={t(($) => $.notifications.fields.unreadBadge)} />
                          )}
                        </button>

                        <div className="nc-row-actions">
                          {isScheduled && (
                            <button
                              type="button"
                              className="nc-icon-btn is-danger"
                              title={t(($) => $.notifications.actions.cancelBeforeNotify)}
                              aria-label={t(($) => $.notifications.actions.cancelBeforeNotify)}
                              onClick={() => void onCancelNotification(item)}
                            >
                              <XCircleIcon size={15} />
                            </button>
                          )}
                          {!isCancelled && (
                            <button
                              type="button"
                              className="nc-icon-btn"
                              title={readLabel}
                              aria-label={readLabel}
                              onClick={() => void onMarkRead(item, !item.isRead)}
                            >
                              {item.isRead ? <BellIcon size={15} /> : <CheckIcon size={15} />}
                            </button>
                          )}
                          <button
                            type="button"
                            className="nc-icon-btn is-danger"
                            title={t(($) => $.common.delete)}
                            aria-label={t(($) => $.common.delete)}
                            onClick={() => void onDeleteNotification(item)}
                          >
                            <TrashIcon size={15} />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {selectedNotification && (
              <div className="nc-sheet-backdrop" aria-hidden="true" onClick={() => onSelectNotificationId(null)} />
            )}

            <aside
              className={`nc-reader ${selectedNotification ? "is-open" : ""}`}
              aria-live="polite"
              aria-label={selectedNotification ? t(($) => $.notifications.details) : undefined}
            >
              {!selectedNotification ? (
                <div className="nc-reader-empty">
                  <BellIcon size={26} />
                  <p>{t(($) => $.notifications.selectToRead)}</p>
                </div>
              ) : (
                <NotifReader
                  item={selectedNotification}
                  payload={selectedPayload}
                  countdown={
                    selectedNotification.status === "scheduled"
                      ? formatAlertCountdown(selectedNotification.alertAt, nowMs, t)
                      : ""
                  }
                  fmtTime={fmtTime}
                  onClose={() => onSelectNotificationId(null)}
                  onMarkRead={onMarkRead}
                  onCancelNotification={onCancelNotification}
                  onDeleteNotification={onDeleteNotification}
                  onSnooze={snoozeFromNow}
                  onOpenTaskId={onOpenTaskId}
                  onOpenSchedule={onOpenSchedule}
                  onHandleDeletedJiraTaskStatus={onHandleDeletedJiraTaskStatus}
                  onUnlinkDeletedJiraIssue={onUnlinkDeletedJiraIssue}
                />
              )}
            </aside>
          </div>
        </>
      )}
    </section>
  );
}

type NotifMenuItem = {
  key: string;
  icon: ReactNode;
  label: string;
  onSelect: () => void;
  danger?: boolean;
};

/** Overflow menu for the rarer bulk actions */
function NotifMoreMenu({ label, items }: { label: string; items: NotifMenuItem[] }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent) {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="nc-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className="nc-icon-btn nc-menu-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => setOpen((v) => !v)}
      >
        <MoreVerticalIcon size={16} />
      </button>
      {open && (
        <div className="nc-menu" role="menu">
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              className={`nc-menu-item ${item.danger ? "is-danger" : ""}`}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

type NotifReaderProps = {
  item: AppNotification;
  payload: ReturnType<typeof parseNotificationPayload>;
  countdown: string;
  fmtTime: (iso: string) => string;
  onClose: () => void;
  onSnooze: (item: AppNotification, minutes: number) => Promise<boolean>;
} & Pick<
  NotificationsViewProps,
  | "onMarkRead"
  | "onCancelNotification"
  | "onDeleteNotification"
  | "onOpenTaskId"
  | "onOpenSchedule"
  | "onHandleDeletedJiraTaskStatus"
  | "onUnlinkDeletedJiraIssue"
>;

/** Reader: side panel on desktop, bottom sheet on phones */
function NotifReader({
  item,
  payload,
  countdown,
  fmtTime,
  onClose,
  onSnooze,
  onMarkRead,
  onCancelNotification,
  onDeleteNotification,
  onOpenTaskId,
  onOpenSchedule,
  onHandleDeletedJiraTaskStatus,
  onUnlinkDeletedJiraIssue,
}: NotifReaderProps) {
  const { t } = useI18n();
  const isMeeting = item.groupKey === "calendar_meeting";
  const isCancelled = item.status === "cancelled";
  const text = localizeNotification(item, t);
  const opensCalendar = isMeeting && item.sourceType === "calendar_event";
  const batchChanges = jiraBatchChanges(payload);
  const hasPrimary = Boolean(payload.meetingUrl || payload.taskInstanceId || opensCalendar || payload.issueUrl);

  return (
    <div className="nc-reader-card">
      <span className="nc-sheet-handle" aria-hidden="true" />

      <div className="nc-reader-head">
        <span className={`nc-row-icon ${isMeeting ? "is-meeting" : "is-jira"}`} aria-hidden="true">
          {isMeeting ? <CalendarIcon size={15} /> : <JiraIcon size={15} />}
        </span>
        <span className="nc-reader-kind">{t(($) => $.notifications.groups[item.groupKey])}</span>
        <span className={`notif-status-pill is-${item.status}`}>
          {t(($) => $.notifications.statuses[item.status])}
        </span>
        {payload.issueDeleted && (
          <span className="notif-status-pill is-deleted">
            <AlertIcon size={12} />
            <span>{t(($) => $.notifications.deletedInJiraBadge)}</span>
          </span>
        )}
        <button
          type="button"
          className="nc-icon-btn nc-reader-close"
          aria-label={t(($) => $.notifications.closeReader)}
          title={t(($) => $.notifications.closeReader)}
          onClick={onClose}
        >
          <XIcon size={16} />
        </button>
      </div>

      <div className="nc-reader-scroll">
        <h3 className="nc-reader-title" dir="auto">{text.title}</h3>
        {text.body && <p className="nc-reader-text" dir="auto">{text.body}</p>}

        <p className="nc-reader-when tabular-nums">
          <ClockIcon size={13} />
          <span>{fmtTime(item.alertAt)}</span>
          {countdown && <span className="notif-countdown-chip">{countdown}</span>}
        </p>

        {batchChanges.length > 0 && (
          <section className="nc-batch">
            <h4 className="nc-batch-heading">{t(($) => $.notifications.batchChangesHeading)}</h4>
            <ul className="nc-batch-list">
              {batchChanges.map((change, index) => (
                <li key={`${change.taskInstanceId ?? "task"}:${index}`} className="nc-batch-item">
                  <button
                    type="button"
                    className="nc-batch-open"
                    disabled={!change.taskInstanceId}
                    onClick={() => onOpenTaskId(change.taskInstanceId!)}
                  >
                    <span className="nc-batch-line">
                      {change.issueKey && <span className="nc-batch-key">{change.issueKey}</span>}
                      <span className="nc-batch-title" dir="auto">{change.taskTitle || change.issueKey}</span>
                    </span>
                    <span className="nc-batch-meta">
                      {change.fromExecutionStatus && change.toExecutionStatus && (
                        <span>
                          {t(($) => $.notifications.batchChangeStatus, {
                            from: executionStatusLabel(t, change.fromExecutionStatus),
                            to: executionStatusLabel(t, change.toExecutionStatus),
                          })}
                        </span>
                      )}
                      {change.jiraStatus && (
                        <span dir="auto">{t(($) => $.notifications.batchChangeJira, { jiraStatus: change.jiraStatus })}</span>
                      )}
                    </span>
                  </button>
                  {change.issueUrl && (
                    <button
                      type="button"
                      className="nc-icon-btn"
                      aria-label={`${t(($) => $.notifications.actions.openJira)} ${change.issueKey ?? ""}`.trim()}
                      title={t(($) => $.notifications.actions.openJira)}
                      onClick={() => void openExternalUrl(change.issueUrl!)}
                    >
                      <JiraIcon size={14} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {payload.issueDeleted && payload.taskInstanceId && (
          <div className="notif-deleted-callout" role="region">
            <p className="notif-deleted-callout-text">
              <AlertIcon size={14} />
              <span>{t(($) => $.notifications.deletedIssuePrompt)}</span>
            </p>
            <div className="notif-deleted-callout-actions">
              {onHandleDeletedJiraTaskStatus && (
                <>
                  <button
                    type="button"
                    className="nc-btn is-danger"
                    onClick={() => void onHandleDeletedJiraTaskStatus(item, payload.taskInstanceId!, "cancelled")}
                  >
                    <XCircleIcon size={14} />
                    <span>{t(($) => $.notifications.actions.cancelTask)}</span>
                  </button>
                  <button
                    type="button"
                    className="nc-btn"
                    onClick={() => void onHandleDeletedJiraTaskStatus(item, payload.taskInstanceId!, "completed")}
                  >
                    <CheckCircleIcon size={14} />
                    <span>{t(($) => $.notifications.actions.completeTask)}</span>
                  </button>
                </>
              )}
              {payload.linkId && onUnlinkDeletedJiraIssue && (
                <button
                  type="button"
                  className="nc-btn"
                  onClick={() => void onUnlinkDeletedJiraIssue(item, payload.linkId!)}
                >
                  <LinkIcon size={14} />
                  <span>{t(($) => $.notifications.actions.unlinkJira)}</span>
                </button>
              )}
            </div>
          </div>
        )}

        {hasPrimary && (
          <div className="nc-reader-primary">
            {payload.meetingUrl && (
              <button
                type="button"
                className="nc-btn is-primary"
                onClick={() => void openExternalUrl(payload.meetingUrl!)}
              >
                <VideoIcon size={14} />
                <span>{t(($) => $.notifications.actions.joinMeeting)}</span>
              </button>
            )}
            {payload.taskInstanceId && (
              <button
                type="button"
                className={`nc-btn ${payload.meetingUrl ? "" : "is-primary"}`}
                onClick={() => onOpenTaskId(payload.taskInstanceId!)}
              >
                <ExternalLinkIcon size={14} />
                <span>{t(($) => $.notifications.actions.openTarget)}</span>
              </button>
            )}
            {opensCalendar && !payload.taskInstanceId && (
              <button
                type="button"
                className={`nc-btn ${payload.meetingUrl ? "" : "is-primary"}`}
                onClick={() => onOpenSchedule()}
              >
                <CalendarIcon size={14} />
                <span>{t(($) => $.notifications.actions.openTarget)}</span>
              </button>
            )}
            {payload.issueUrl && (
              <button
                type="button"
                className="nc-btn"
                onClick={() => void openExternalUrl(payload.issueUrl!)}
              >
                <JiraIcon size={14} />
                <span>{t(($) => $.notifications.actions.openJira)}</span>
              </button>
            )}
          </div>
        )}

        <div className="nc-reader-secondary">
          {isCancelled ? (
            <button type="button" className="nc-chip-btn" onClick={() => void onSnooze(item, 5)}>
              <RotateCcwIcon size={13} />
              <span>{t(($) => $.notifications.actions.restore)}</span>
            </button>
          ) : (
            <>
              <button type="button" className="nc-chip-btn" onClick={() => void onSnooze(item, 5)}>
                <ClockIcon size={13} />
                <span>{t(($) => $.notifications.actions.snooze5m)}</span>
              </button>
              <button type="button" className="nc-chip-btn" onClick={() => void onSnooze(item, 15)}>
                <ClockIcon size={13} />
                <span>{t(($) => $.notifications.actions.snooze15m)}</span>
              </button>
              <button type="button" className="nc-chip-btn" onClick={() => void onMarkRead(item, !item.isRead)}>
                {item.isRead ? <BellIcon size={13} /> : <CheckIcon size={13} />}
                <span>
                  {item.isRead
                    ? t(($) => $.notifications.actions.markUnread)
                    : t(($) => $.notifications.actions.markRead)}
                </span>
              </button>
            </>
          )}
          {item.status === "scheduled" && (
            <button type="button" className="nc-chip-btn is-danger" onClick={() => void onCancelNotification(item)}>
              <XCircleIcon size={13} />
              <span>{t(($) => $.notifications.actions.cancelBeforeNotify)}</span>
            </button>
          )}
          <button type="button" className="nc-chip-btn is-danger" onClick={() => void onDeleteNotification(item)}>
            <TrashIcon size={13} />
            <span>{t(($) => $.common.delete)}</span>
          </button>
        </div>

        <details className="nc-reader-details">
          <summary>{t(($) => $.notifications.details)}</summary>
          <dl className="tabular-nums">
            <div>
              <dt>{t(($) => $.notifications.fields.alertTime)}</dt>
              <dd>{fmtTime(item.alertAt)}</dd>
            </div>
            {item.notifiedAt && (
              <div>
                <dt>{t(($) => $.notifications.fields.notifiedAt)}</dt>
                <dd>{fmtTime(item.notifiedAt)}</dd>
              </div>
            )}
            {item.readAt && (
              <div>
                <dt>{t(($) => $.notifications.fields.readAt)}</dt>
                <dd>{fmtTime(item.readAt)}</dd>
              </div>
            )}
            {item.cancelledAt && (
              <div>
                <dt>{t(($) => $.notifications.fields.cancelledAt)}</dt>
                <dd>{fmtTime(item.cancelledAt)}</dd>
              </div>
            )}
            <div>
              <dt>{t(($) => $.notifications.fields.createdAt)}</dt>
              <dd>{fmtTime(item.createdAt)}</dd>
            </div>
          </dl>
        </details>
      </div>
    </div>
  );
}
