import { useEffect, useMemo, useRef, useState } from "react";
import type { AppNotification, NotificationCounts } from "../../lib/tauri/notifications";
import { formatInWorkspaceTimezone } from "../../lib/format";
import { intlLocale, useI18n } from "../../lib/i18n";
import {
  BellIcon,
  CalendarIcon,
  CheckIcon,
  ClockIcon,
  JiraIcon,
  XCircleIcon,
} from "../shared/Icons";
import {
  formatAlertCountdown,
  getNotificationPopoverItems,
  localizeNotification,
} from "./notificationUtils";

type NotificationBellMenuProps = {
  notifications: AppNotification[];
  counts: NotificationCounts;
  workspaceTimezone: string;
  onOpenCenter: (selectedId?: string) => void;
  onOpenNotification: (notification: AppNotification) => void;
  onMarkRead: (notification: AppNotification, isRead: boolean) => void;
  onMarkAllRead: () => void;
  onCancelScheduled: (notification: AppNotification) => void;
  onBeforeOpen?: () => void;
  onRefresh?: () => void | Promise<void>;
};

export function NotificationBellMenu({
  notifications,
  counts,
  workspaceTimezone,
  onOpenCenter,
  onOpenNotification,
  onMarkRead,
  onMarkAllRead,
  onCancelScheduled,
  onBeforeOpen,
  onRefresh,
}: NotificationBellMenuProps) {
  const { locale, calendarSystem, t } = useI18n();
  const [open, setOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const wrapRef = useRef<HTMLDivElement>(null);

  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );

  useEffect(() => {
    if (!open) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 15_000);
    function handleOutside(event: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  const popoverItems = useMemo(() => getNotificationPopoverItems(notifications), [notifications]);

  const badgeCount = counts.unread;
  const hasUnread = counts.unread > 0;

  return (
    <div className="notif-bell-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`search-pill notif-bell-btn ${open ? "active" : ""} ${hasUnread ? "has-unread" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t(($) => $.notifications.bellAria, { unread: counts.unread, scheduled: counts.scheduled })}
        data-tooltip={t(($) => $.notifications.bellAria, { unread: counts.unread, scheduled: counts.scheduled })}
        onClick={() => {
          onBeforeOpen?.();
          void onRefresh?.();
          setOpen((curr) => !curr);
        }}
      >
        <BellIcon size={15} />
        {badgeCount > 0 && (
          <span className={`notif-bell-count ${hasUnread ? "is-unread" : "is-scheduled"}`}>
            {numFmt.format(badgeCount)}
          </span>
        )}
      </button>

      {open && (
        <div
          className="notif-popover"
          role="dialog"
          aria-label={t(($) => $.notifications.popoverTitle)}
        >
          <div className="notif-popover-head">
            <div className="notif-popover-title">
              <BellIcon size={14} className="tone-accent" />
              <strong>{t(($) => $.notifications.popoverTitle)}</strong>
              {counts.unread > 0 && (
                <span className="notif-count-pill">{numFmt.format(counts.unread)}</span>
              )}
            </div>
            <div className="notif-popover-head-actions">
              {counts.unread > 0 && (
                <button
                  type="button"
                  className="btn-ghost notif-link-btn"
                  onClick={() => onMarkAllRead()}
                >
                  {t(($) => $.notifications.markAllRead)}
                </button>
              )}
              <button
                type="button"
                className="btn-ghost notif-link-btn"
                onClick={() => {
                  setOpen(false);
                  onOpenCenter();
                }}
              >
                {t(($) => $.notifications.actions.viewAll)}
              </button>
            </div>
          </div>

          <div className="notif-popover-list">
            {popoverItems.length === 0 ? (
              <p className="notif-popover-empty">{t(($) => $.notifications.emptyPopover)}</p>
            ) : (
              popoverItems.map((item) => {
                const isMeeting = item.groupKey === "calendar_meeting";
                const isScheduled = item.status === "scheduled";
                const formattedAlert = formatInWorkspaceTimezone(
                  item.alertAt,
                  workspaceTimezone,
                  locale,
                  calendarSystem,
                );
                const countdown = isScheduled
                  ? formatAlertCountdown(item.alertAt, nowMs, t)
                  : "";

                return (
                  <div
                    key={item.id}
                    className={`notif-popover-item ${!item.isRead ? "is-unread" : ""} ${isScheduled ? "is-scheduled" : ""}`}
                  >
                    <button
                      type="button"
                      className="notif-popover-item-main"
                      onClick={() => {
                        setOpen(false);
                        onOpenNotification(item);
                      }}
                    >
                      <span className={`notif-popover-icon ${isMeeting ? "tone-accent" : "icon-jira"}`}>
                        {isMeeting ? <CalendarIcon size={14} /> : <JiraIcon size={14} />}
                      </span>
                      <span className="notif-popover-copy">
                        {(() => {
                          const text = localizeNotification(item, t);
                          return (
                            <>
                              <strong dir="auto">{text.title}</strong>
                              {text.body && <small dir="auto">{text.body}</small>}
                            </>
                          );
                        })()}
                        <span className="notif-popover-meta tabular-nums">
                          <ClockIcon size={11} />
                          <span>{formattedAlert}</span>
                          {countdown && (
                            <span className="notif-countdown-chip">{countdown}</span>
                          )}
                        </span>
                      </span>
                    </button>

                    <div className="notif-popover-item-actions">
                      {isScheduled && (
                        <button
                          type="button"
                          className="notif-mini-action is-danger"
                          title={t(($) => $.notifications.actions.cancelBeforeNotify)}
                          aria-label={t(($) => $.notifications.actions.cancelBeforeNotify)}
                          onClick={() => onCancelScheduled(item)}
                        >
                          <XCircleIcon size={13} />
                        </button>
                      )}
                      {!item.isRead && (
                        <button
                          type="button"
                          className="notif-mini-action"
                          title={t(($) => $.notifications.actions.markRead)}
                          aria-label={t(($) => $.notifications.actions.markRead)}
                          onClick={() => onMarkRead(item, true)}
                        >
                          <CheckIcon size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="notif-popover-foot">
            <button
              type="button"
              className="btn-secondary notif-popover-open-btn"
              onClick={() => {
                setOpen(false);
                onOpenCenter();
              }}
            >
              {t(($) => $.notifications.openCenter)}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
