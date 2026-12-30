import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  createBackup,
  restoreBackup,
  validateBackup,
  type BackupProtectionMode,
  type BackupRecord,
  type MigrationStatus,
  type Team,
  type Workspace,
} from "../../lib/tauri";
import type { CalendarConnection, CalendarEvent } from "../../lib/tauri/calendars";
import { sendTestNotification } from "../../lib/tauri/notifications";
import { dateKeyInTimezone, formatCommandError, formatInWorkspaceTimezone } from "../../lib/format";
import {
  getWorkingHoursConfig,
  setWorkingHoursConfig,
  isWithinWorkingHours,
  WORKING_HOURS_CHANGED_EVENT,
  type WorkingHoursConfig,
} from "../../lib/workingHours";
import { saveWorkingHours } from "../../lib/analyticsSettings";
import { useI18n } from "../../lib/i18n";
import {
  AlertCircleIcon,
  ArrowForwardIcon,
  BellIcon,
  CalendarIcon,
  CheckCircleIcon,
  ClockIcon,
  FolderIcon,
  KeyIcon,
  SettingsIcon,
  SlidersIcon,
  StarIcon,
  SparklesIcon,
} from "../shared";
import { SettingsAppearanceSection } from "./SettingsAppearanceSection";
import { SettingsWorkingHoursSection } from "./SettingsWorkingHoursSection";
import { SettingsReportThresholdsSection } from "./SettingsReportThresholdsSection";
import { SettingsMigrationSection } from "./SettingsMigrationSection";
import { SettingsBackupsSection } from "./SettingsBackupsSection";
import { SettingsCertificatesSection } from "./SettingsCertificatesSection";
import { SettingsHolidaysSection } from "./SettingsHolidaysSection";
import { SettingsMyTeamSection } from "./SettingsMyTeamSection";
import { SettingsUpdatesSection } from "./SettingsUpdatesSection";
import { SettingsAiSection } from "./SettingsAiSection";
import { SettingsCompetenciesSection } from "./SettingsCompetenciesSection";
import { SettingsGroup, SettingsRow } from "../shared/SettingsLayout";
import { PageHeader } from "../shared/PageHeader";
import { useConfirm } from "../shared/useConfirm";

export type SettingsTabId =
  | "general"
  | "hours"
  | "holidays"
  | "thresholds"
  | "competencies"
  | "notifications"
  | "certificates"
  | "ai"
  | "data";

type SettingsViewProps = {
  activeWorkspace: Workspace | null;
  /** Teams of the active workspace, for the "My team" choice. */
  teams?: Team[];
  /** My team; undefined while it loads. */
  myTeamId?: string | null;
  onMyTeamChanged?: (teamId: string | null) => void;
  workspaceTimezone?: string;
  /** Tab to open first (for example "certificates" from the certificate banner). */
  initialTab?: SettingsTabId;
  migrationStatus: MigrationStatus | null;
  backups: BackupRecord[];
  calendarConnections?: CalendarConnection[];
  calendarEvents?: CalendarEvent[];
  theme?: "dark" | "light";
  onThemeChange?: (theme: "dark" | "light") => void;
  onCalendarsChanged?: () => Promise<void>;
  onOpenNotifications?: () => void;
  onBackupCreated: (backup: BackupRecord) => void;
  onDatabaseRestored: () => Promise<void>;
};

export function SettingsView({
  activeWorkspace,
  teams = [],
  myTeamId,
  onMyTeamChanged,
  workspaceTimezone = "Asia/Tehran",
  initialTab = "general",
  migrationStatus,
  backups,
  calendarConnections = [],
  calendarEvents = [],
  theme = "light",
  onThemeChange,
  onCalendarsChanged: _onCalendarsChanged,
  onOpenNotifications,
  onBackupCreated,
  onDatabaseRestored,
}: SettingsViewProps) {
  const { locale, calendarSystem, t } = useI18n();
  const { confirm, confirmDialog } = useConfirm();
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [notificationFeedback, setNotificationFeedback] = useState<string | null>(null);
  const [sendingTestNotification, setSendingTestNotification] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab);
  const tabRefs = useRef<Partial<Record<SettingsTabId, HTMLButtonElement | null>>>({});

  // On narrow screens the tab strip scrolls; keep the selected tab visible.
  useEffect(() => {
    tabRefs.current[activeTab]?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeTab]);

  // Working hours state
  const [workingConfig, setWorkingConfigState] = useState<WorkingHoursConfig>(() =>
    getWorkingHoursConfig(),
  );
  const [isCurrentlyActive, setIsCurrentlyActive] = useState<boolean>(() =>
    isWithinWorkingHours(new Date(), workspaceTimezone, getWorkingHoursConfig()),
  );

  // Re-check currently active status every 10 seconds
  useEffect(() => {
    const updateActiveStatus = () => {
      setIsCurrentlyActive(isWithinWorkingHours(new Date(), workspaceTimezone, workingConfig));
    };
    updateActiveStatus();
    const interval = setInterval(updateActiveStatus, 10_000);
    return () => clearInterval(interval);
  }, [workspaceTimezone, workingConfig]);

  // A schedule synced from another device replaces the one shown here.
  useEffect(() => {
    const refresh = () => setWorkingConfigState(getWorkingHoursConfig());
    window.addEventListener(WORKING_HOURS_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(WORKING_HOURS_CHANGED_EVENT, refresh);
  }, []);

  // The schedule is stored per workspace and synced; pickers change it step by
  // step, so the save waits until editing pauses.
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [workingHoursError, setWorkingHoursError] = useState<string | null>(null);
  useEffect(
    () => () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    },
    [],
  );

  const updateWorkingConfig = (next: Partial<WorkingHoursConfig>) => {
    const updated: WorkingHoursConfig = {
      ...workingConfig,
      ...next,
    };
    setWorkingConfigState(updated);
    setWorkingHoursConfig(updated);
    const workspaceId = activeWorkspace?.id;
    if (!workspaceId) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveWorkingHours(workspaceId, updated)
        .then(() => setWorkingHoursError(null))
        .catch((reason) => setWorkingHoursError(formatCommandError(reason)));
    }, 600);
  };

  const toggleWorkingDay = (day: number) => {
    const exists = workingConfig.workingDays.includes(day);
    const nextDays = exists
      ? workingConfig.workingDays.filter((d) => d !== day)
      : [...workingConfig.workingDays, day].sort();
    updateWorkingConfig({ workingDays: nextDays });
  };

  async function handleCreateBackup(mode: BackupProtectionMode, passphrase?: string) {
    setError(null);
    try {
      const backup = await createBackup(
        activeWorkspace?.id ?? null,
        mode,
        mode === "passphrase" ? passphrase : undefined,
      );
      onBackupCreated(backup);
      setBackupMessage(t(($) => $.settings.backupCreated, { count: backup.attachmentCount }));
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  async function handleValidateBackup(backup: BackupRecord, passphrase?: string) {
    setError(null);
    try {
      const report = await validateBackup(
        backup.id,
        backup.protectionMode === "passphrase" ? passphrase : undefined,
      );
      setBackupMessage(t(($) => $.settings.backupValidated, { count: report.verifiedAttachments }));
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  async function handleRestoreBackup(backup: BackupRecord, passphrase?: string) {
    const date = formatInWorkspaceTimezone(
      backup.createdAt,
      activeWorkspace?.timezone ?? "UTC",
      locale,
      calendarSystem,
    );
    if (!(await confirm(t(($) => $.settings.restoreConfirm, { date }), t(($) => $.settings.restoreBtn)))) return;
    setError(null);
    try {
      const report = await restoreBackup(
        backup.id,
        backup.protectionMode === "passphrase" ? passphrase : undefined,
      );
      await onDatabaseRestored();
      setBackupMessage(t(($) => $.settings.backupRestored, { count: report.restoredAttachments }));
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  async function handleSendTestNotification() {
    setError(null);
    setNotificationFeedback(null);
    setSendingTestNotification(true);
    try {
      await sendTestNotification({
        title: t(($) => $.notifications.testNotificationTitle),
        subtitle: t(($) => $.notifications.testNotificationSubtitle),
        body: t(($) => $.notifications.testNotificationBody),
      });
      setNotificationFeedback(t(($) => $.notifications.testNotificationSent));
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setSendingTestNotification(false);
    }
  }

  const tabs: Array<{ id: SettingsTabId; label: string; icon: ReactNode }> = [
    { id: "general", label: t(($) => $.settings.nav.general), icon: <SettingsIcon size={15} /> },
    { id: "hours", label: t(($) => $.settings.nav.hours), icon: <ClockIcon size={15} /> },
    ...(activeWorkspace
      ? [
          { id: "holidays" as const, label: t(($) => $.settings.nav.holidays), icon: <CalendarIcon size={15} /> },
          { id: "thresholds" as const, label: t(($) => $.settings.nav.thresholds), icon: <SlidersIcon size={15} /> },
          { id: "competencies" as const, label: t(($) => $.settings.nav.competencies), icon: <StarIcon size={15} /> },
        ]
      : []),
    { id: "notifications", label: t(($) => $.settings.nav.notifications), icon: <BellIcon size={15} /> },
    { id: "certificates", label: t(($) => $.settings.nav.certificates), icon: <KeyIcon size={15} /> },
    ...(activeWorkspace
      ? [{ id: "ai" as const, label: t(($) => $.settings.nav.ai), icon: <SparklesIcon size={15} /> }]
      : []),
    { id: "data", label: t(($) => $.settings.nav.data), icon: <FolderIcon size={15} /> },
  ];
  const currentTab = tabs.some((tab) => tab.id === activeTab) ? activeTab : "general";

  // Arrow keys move between tabs, following the WAI-ARIA tabs pattern.
  function handleTabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const rtl = document.documentElement.dir === "rtl";
    const step =
      event.key === (rtl ? "ArrowLeft" : "ArrowRight") ? 1 : event.key === (rtl ? "ArrowRight" : "ArrowLeft") ? -1 : 0;
    let nextIndex: number | null = null;
    if (step) nextIndex = (index + step + tabs.length) % tabs.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = tabs.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const next = tabs[nextIndex].id;
    setActiveTab(next);
    tabRefs.current[next]?.focus();
  }

  return (
    <section className="panel-card app-page sx-page" aria-labelledby="settings-title">
      <PageHeader titleId="settings-title" title={t(($) => $.settings.title)} />

      <div className="sx-tabs" role="tablist" aria-label={t(($) => $.settings.navLabel)}>
        {tabs.map((tab, index) => {
          const selected = currentTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(node) => {
                tabRefs.current[tab.id] = node;
              }}
              type="button"
              role="tab"
              id={`settings-tab-${tab.id}`}
              aria-selected={selected}
              aria-controls="settings-tabpanel"
              tabIndex={selected ? 0 : -1}
              className={`sx-tab ${selected ? "is-active" : ""}`}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(event) => handleTabKey(event, index)}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {error && (
        <p className="sx-msg is-error" role="alert">
          <AlertCircleIcon size={15} />
          <span>{error}</span>
        </p>
      )}

      <div
        className="sx-panel"
        role="tabpanel"
        id="settings-tabpanel"
        aria-labelledby={`settings-tab-${currentTab}`}
        key={currentTab}
      >
        {currentTab === "general" && (
          <>
            <SettingsAppearanceSection theme={theme} onThemeChange={onThemeChange} onError={setError} />
            {activeWorkspace && <SettingsMyTeamSection
                workspaceId={activeWorkspace.id}
                teams={teams}
                myTeamId={myTeamId}
                onChanged={onMyTeamChanged}
              />}
            <SettingsUpdatesSection onError={setError} />
          </>
        )}

        {currentTab === "hours" && (
          <SettingsWorkingHoursSection
            workingConfig={workingConfig}
            isCurrentlyActive={isCurrentlyActive}
            saveError={workingHoursError}
            onUpdateConfig={updateWorkingConfig}
            onToggleDay={toggleWorkingDay}
          />
        )}

        {currentTab === "ai" && activeWorkspace && (
          <SettingsAiSection workspaceId={activeWorkspace.id} onError={setError} />
        )}

        {currentTab === "thresholds" && activeWorkspace && (
          <SettingsReportThresholdsSection workspaceId={activeWorkspace.id} />
        )}

        {currentTab === "notifications" && (
          <SettingsGroup
            title={t(($) => $.notifications.title)}
            description={t(($) => $.notifications.subtitle)}
          >
            <div className="sx-card">
              <SettingsRow label={t(($) => $.settings.notifTestTitle)} hint={t(($) => $.settings.notifTestDesc)}>
                <button
                  type="button"
                  className="sx-btn"
                  disabled={sendingTestNotification}
                  onClick={() => void handleSendTestNotification()}
                >
                  <BellIcon size={14} />
                  <span>
                    {sendingTestNotification
                      ? t(($) => $.notifications.testNotificationSending)
                      : t(($) => $.notifications.testNotificationBtn)}
                  </span>
                </button>
              </SettingsRow>
              {onOpenNotifications && (
                <SettingsRow
                  label={t(($) => $.notifications.tabControls)}
                  hint={t(($) => $.settings.notifControlsDesc)}
                >
                  <button type="button" className="sx-btn" onClick={onOpenNotifications}>
                    <span>{t(($) => $.notifications.tabControls)}</span>
                    <ArrowForwardIcon size={14} className="rtl-flip" />
                  </button>
                </SettingsRow>
              )}
            </div>
            {notificationFeedback && (
              <p className="sx-msg is-success" role="status">
                <CheckCircleIcon size={15} />
                <span>{notificationFeedback}</span>
              </p>
            )}
          </SettingsGroup>
        )}

        {currentTab === "holidays" && activeWorkspace && (
          <SettingsHolidaysSection
            workspaceId={activeWorkspace.id}
            today={dateKeyInTimezone(new Date().toISOString(), workspaceTimezone)}
          />
        )}

        {currentTab === "competencies" && activeWorkspace && <SettingsCompetenciesSection workspaceId={activeWorkspace.id} />}

        {currentTab === "certificates" && <SettingsCertificatesSection timezone={workspaceTimezone} />}

        {currentTab === "data" && (
          <>
            <SettingsMigrationSection migrationStatus={migrationStatus} />
            <SettingsBackupsSection
              activeWorkspace={activeWorkspace}
              backups={backups}
              message={backupMessage}
              onCreateBackup={handleCreateBackup}
              onValidateBackup={handleValidateBackup}
              onRestoreBackup={handleRestoreBackup}
            />
          </>
        )}
      </div>
      {confirmDialog}
    </section>
  );
}
