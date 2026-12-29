import { useEffect, useMemo, useRef, useState } from "react";
import type { ScreenId } from "../components/shared";
import { CakeIcon, KeyboardIcon, LayoutGridIcon, PersonAvatar, SearchIcon } from "../components/shared";
import { SyncStatusPill } from "../components/sync/SyncStatusPill";
import { NotificationBellMenu } from "../components/notifications/NotificationBellMenu";
import { WorkspaceSwitcher } from "../components/workspace";
import { modKeyLabel } from "../lib/format";
import { isMacDesktopApp } from "../lib/platform";
import { formatDateKeyShort } from "../lib/jalali";
import { intlLocale, useI18n } from "../lib/i18n";
import { getPersonDisplayName, getUpcomingBirthdays } from "../lib/people";
import type { HealthStatus, Person, Team, Workspace } from "../lib/tauri";
import type { AppNotification, NotificationCounts } from "../lib/tauri/notifications";
import { MoreMenu } from "./MoreMenu";
import { MyTeamMenu } from "./MyTeamMenu";
import { QuickRecordMenu } from "./QuickRecordMenu";
import { PRIMARY_NAV, SECONDARY_NAV_IDS, primaryNavIcon } from "./navigation";

type AppHeaderProps = {
  activeScreen: ScreenId;
  activeWorkspace: Workspace | null;
  activeWorkspaceId: string | null;
  workspaces: Workspace[];
  people?: Person[];
  todayKey?: string;
  health: HealthStatus | null;
  openDueCount: number;
  activeFollowUpsCount?: number;
  pendingReviewCount?: number;
  theme: "dark" | "light";
  moreMenuOpen: boolean;
  onMoreMenuChange: (open: boolean) => void;
  onNavigate: (screen: ScreenId) => void;
  onWorkspaceChange: (id: string) => void;
  onOpenSearch: () => void;
  onOpenShortcuts: () => void;
  onToggleTheme: () => void;
  notifications?: AppNotification[];
  notificationCounts?: NotificationCounts;
  workspaceTimezone?: string;
  onOpenNotificationCenter?: (selectedId?: string) => void;
  onOpenNotification?: (notification: AppNotification) => void;
  onMarkNotificationRead?: (notification: AppNotification, isRead: boolean) => void;
  onMarkAllNotificationsRead?: () => void;
  onCancelScheduledNotification?: (notification: AppNotification) => void;
  onRefreshNotifications?: () => void | Promise<void>;
  /** My team and its members; the top-bar team menu shows only when set. */
  myTeam?: Team | null;
  myTeamMembers?: Person[];
  onOpenProfile?: (personId: string) => void;
};

export function AppHeader({
  activeScreen,
  activeWorkspace,
  activeWorkspaceId,
  workspaces,
  people = [],
  todayKey = "",
  health,
  openDueCount,
  activeFollowUpsCount,
  pendingReviewCount,
  theme,
  moreMenuOpen,
  onMoreMenuChange,
  onNavigate,
  onWorkspaceChange,
  onOpenSearch,
  onOpenShortcuts,
  onToggleTheme,
  notifications = [],
  notificationCounts = { total: 0, unread: 0, scheduled: 0, notified: 0, cancelled: 0 },
  workspaceTimezone = "UTC",
  onOpenNotificationCenter,
  onOpenNotification,
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  onCancelScheduledNotification,
  onRefreshNotifications,
  myTeam = null,
  myTeamMembers = [],
  onOpenProfile,
}: AppHeaderProps) {
  const { locale, calendarSystem, t } = useI18n();
  const mod = modKeyLabel();
  const macOverlay = useMemo(isMacDesktopApp, []);
  const isSecondaryScreen = SECONDARY_NAV_IDS.some((id) => id === activeScreen);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const birthdayMenuRef = useRef<HTMLDivElement>(null);
  const [birthdayMenuOpen, setBirthdayMenuOpen] = useState(false);

  const upcomingBirthdays = useMemo(
    () => (todayKey ? getUpcomingBirthdays(people, todayKey, calendarSystem, 3) : []),
    [people, todayKey, calendarSystem],
  );
  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );

  useEffect(() => {
    if (!birthdayMenuOpen) return;
    function handleOutside(event: MouseEvent) {
      if (birthdayMenuRef.current && !birthdayMenuRef.current.contains(event.target as Node)) {
        setBirthdayMenuOpen(false);
      }
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") setBirthdayMenuOpen(false);
    }
    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleKey);
    };
  }, [birthdayMenuOpen]);

  useEffect(() => {
    if (!moreMenuOpen) return;
    function onPointerDown(event: PointerEvent) {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) {
        onMoreMenuChange(false);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [moreMenuOpen, onMoreMenuChange]);

  return (
    // data-tauri-drag-region: on macOS the bar doubles as the window title bar,
    // so its empty space (not its controls) drags the window.
    <header className={`topbar no-print ${macOverlay ? "is-mac-overlay" : ""}`} data-tauri-drag-region>
      <div className="topbar-start" data-tauri-drag-region>
        <svg className="brand-mark" viewBox="0 0 96 96" aria-hidden="true" data-tauri-drag-region>
          <path className="brand-mark-letter" d="M20 12V68a14 14 0 0 0 14 14H66a14 14 0 0 0 14-14V48a14 14 0 0 0-14-14H20" />
          <path className="brand-mark-check" d="M37 58l9 9 17-18" />
        </svg>
        <span className="brand-wordmark" data-tauri-drag-region>{t(($) => $.nav.brand)}</span>
        {/* Workspace as a breadcrumb after the brand: TeamBin / Workspace ▾ */}
        {activeWorkspace && workspaces.length > 1 && (
          <>
            <span className="topbar-crumb-sep" aria-hidden="true" data-tauri-drag-region>/</span>
            <WorkspaceSwitcher
              workspaces={workspaces}
              activeWorkspaceId={activeWorkspaceId}
              onChange={(workspaceId) => {
                onWorkspaceChange(workspaceId);
                onMoreMenuChange(false);
              }}
              onOpenSettings={() => {
                onNavigate("workspaces");
                onMoreMenuChange(false);
              }}
            />
          </>
        )}
      </div>

      {activeWorkspace && (
        <nav className="topbar-nav" aria-label={t(($) => $.nav.primaryAria)}>
          {PRIMARY_NAV.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-current={activeScreen === item.id ? "page" : undefined}
              className={`topbar-nav-item ${activeScreen === item.id ? "active" : ""}`}
              onClick={() => {
                onNavigate(item.id);
                onMoreMenuChange(false);
              }}
            >
              {primaryNavIcon(item.id)}
              <span>
                {item.id === "schedule"
                  ? t(($) => $.nav.calendar)
                  : item.id === "followups"
                    ? t(($) => $.nav.followups)
                    : t(($) => $.nav[item.id])}
              </span>
              {item.id === "today" && openDueCount > 0 && (
                <span className="nav-count">{numFmt.format(openDueCount)}</span>
              )}
              {item.id === "followups" && activeFollowUpsCount !== undefined && activeFollowUpsCount > 0 && (
                <span className="nav-count tone-amber">{numFmt.format(activeFollowUpsCount)}</span>
              )}
              {item.id === "reviews" && pendingReviewCount !== undefined && pendingReviewCount > 0 && (
                <span className="nav-count">{numFmt.format(pendingReviewCount)}</span>
              )}
            </button>
          ))}
        </nav>
      )}

      <div className="topbar-end" data-tauri-drag-region>
        {activeWorkspace && (
          <>
            {/* One search for tasks and Jira; the shortcut is in the tooltip. */}
            <button
              type="button"
              className="search-pill"
              aria-haspopup="dialog"
              aria-label={`${t(($) => $.nav.searchLabel)} (${mod}K)`}
              data-tooltip={`${t(($) => $.nav.searchLabel)} · ${mod}K`}
              onClick={onOpenSearch}
            >
              <SearchIcon size={16} />
            </button>

            <QuickRecordMenu
              workspaceId={activeWorkspace.id}
              onBeforeOpen={() => {
                onMoreMenuChange(false);
                setBirthdayMenuOpen(false);
              }}
            />

            {myTeam && onOpenProfile && activeWorkspace && (
              <MyTeamMenu
                workspaceId={activeWorkspace.id}
                team={myTeam}
                members={myTeamMembers}
                onOpenProfile={onOpenProfile}
                onOpenTeamPage={() => onNavigate("team")}
                onOpenOneOnOnes={() => onNavigate("meetings")}
                onBeforeOpen={() => {
                  onMoreMenuChange(false);
                  setBirthdayMenuOpen(false);
                }}
              />
            )}

            {upcomingBirthdays.length > 0 && (
              <div className="birthday-popover-wrap" ref={birthdayMenuRef}>
                <button
                  type="button"
                  className={`search-pill birthday-alert-btn ${birthdayMenuOpen ? "active" : ""}`}
                  aria-haspopup="dialog"
                  aria-expanded={birthdayMenuOpen}
                  aria-label={t(($) => $.nav.birthdayAlertAria, { count: upcomingBirthdays.length })}
                  data-tooltip={t(($) => $.nav.birthdayAlertAria, { count: upcomingBirthdays.length })}
                  onClick={() => {
                    onMoreMenuChange(false);
                    setBirthdayMenuOpen((open) => !open);
                  }}
                >
                  <CakeIcon size={15} />
                  <span className="birthday-alert-count">{numFmt.format(upcomingBirthdays.length)}</span>
                </button>

                {birthdayMenuOpen && (
                  <div
                    className="birthday-popover"
                    role="dialog"
                    aria-label={t(($) => $.nav.birthdayAlertTitle)}
                  >
                    <div className="birthday-popover-head">
                      <CakeIcon size={14} className="tone-amber" />
                      <strong>{t(($) => $.nav.birthdayAlertTitle)}</strong>
                    </div>
                    <div className="birthday-popover-list">
                      {upcomingBirthdays.map(({ person, daysUntil }) => {
                        const countdown =
                          daysUntil === 0
                            ? t(($) => $.nav.birthdayToday)
                            : daysUntil === 1
                              ? t(($) => $.nav.birthdayTomorrow)
                              : t(($) => $.nav.birthdayInDays, { days: daysUntil });
                        const formattedDob = person.dateOfBirth
                          ? formatDateKeyShort(person.dateOfBirth, locale, calendarSystem)
                          : "";
                        return (
                          <button
                            key={person.id}
                            type="button"
                            className="birthday-popover-item"
                            onClick={() => {
                              setBirthdayMenuOpen(false);
                              onNavigate("team");
                            }}
                          >
                            <PersonAvatar person={person} size={26} showTooltip={false} />
                            <span className="birthday-popover-copy">
                              <strong>{getPersonDisplayName(person)}</strong>
                              {formattedDob && <small>{formattedDob}</small>}
                            </span>
                            <span className={`birthday-countdown-pill ${daysUntil === 0 ? "is-today" : ""}`}>
                              {countdown}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
            {onOpenNotificationCenter &&
              onOpenNotification &&
              onMarkNotificationRead &&
              onMarkAllNotificationsRead &&
              onCancelScheduledNotification && (
                <NotificationBellMenu
                  notifications={notifications}
                  counts={notificationCounts}
                  workspaceTimezone={workspaceTimezone}
                  onOpenCenter={(selectedId) => {
                    onMoreMenuChange(false);
                    setBirthdayMenuOpen(false);
                    onOpenNotificationCenter(selectedId);
                  }}
                  onOpenNotification={(notif) => {
                    onMoreMenuChange(false);
                    setBirthdayMenuOpen(false);
                    onOpenNotification(notif);
                  }}
                  onMarkRead={onMarkNotificationRead}
                  onMarkAllRead={onMarkAllNotificationsRead}
                  onCancelScheduled={onCancelScheduledNotification}
                  onBeforeOpen={() => {
                    onMoreMenuChange(false);
                    setBirthdayMenuOpen(false);
                  }}
                  onRefresh={onRefreshNotifications}
                />
              )}
          </>
        )}
        <SyncStatusPill
          onOpenSettings={() => {
            onNavigate("sync");
            onMoreMenuChange(false);
          }}
        />
        {activeWorkspace ? (
          <>
            <span className="topbar-divider" aria-hidden="true" data-tauri-drag-region />
            <div className="more-popover-wrap" ref={moreMenuRef}>
              <button
                type="button"
                className={`more-trigger ${isSecondaryScreen || moreMenuOpen ? "active" : ""}`}
                aria-haspopup="dialog"
                aria-expanded={moreMenuOpen}
                aria-label={t(($) => $.nav.moreMenuAria)}
                data-tooltip={t(($) => $.nav.moreTrigger)}
                onClick={() => onMoreMenuChange(!moreMenuOpen)}
              >
                <LayoutGridIcon size={15} />
                {isSecondaryScreen && <span className="more-trigger-dot" aria-hidden="true" />}
              </button>

              {moreMenuOpen && (
                <MoreMenu
                  activeScreen={activeScreen}
                  theme={theme}
                  health={health}
                  onNavigate={onNavigate}
                  onClose={() => onMoreMenuChange(false)}
                  onToggleTheme={onToggleTheme}
                  onOpenShortcuts={onOpenShortcuts}
                />
              )}
            </div>
          </>
        ) : (
          <button
            type="button"
            className="topbar-shortcuts-pill"
            aria-label={`${t(($) => $.shortcutsModal.title)} (?)`}
            data-tooltip={`${t(($) => $.shortcutsModal.title)} · ?`}
            onClick={() => onOpenShortcuts()}
          >
            <KeyboardIcon size={14} />
            <span>{t(($) => $.shortcutsModal.title)}</span>
            <kbd>?</kbd>
          </button>
        )}
      </div>
    </header>
  );
}
