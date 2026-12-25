import type {
  AndroidImportance,
  NotificationGroupKey,
  NotificationGroupPreference,
  NotificationPlatform,
  NotificationPlatformStatus,
  OsNotificationMode,
} from "../../lib/tauri/notifications";
import { useI18n } from "../../lib/i18n";
import {
  BellIcon,
  CalendarIcon,
  JiraIcon,
  LaptopIcon,
  SlidersIcon,
  SmartphoneIcon,
} from "../shared/Icons";

type NotificationGroupControlsProps = {
  preferences: NotificationGroupPreference[];
  platformStatus: NotificationPlatformStatus | null;
  busyKey: string | null;
  onUpdatePreference: (input: {
    platform: NotificationPlatform;
    groupKey: NotificationGroupKey;
    enabled: boolean;
    leadMinutes?: number;
    delaySeconds?: number;
    osNotificationMode?: OsNotificationMode;
    androidImportance?: AndroidImportance;
  }) => Promise<void>;
  onRequestPermission: () => Promise<boolean>;
  onOpenChannelSettings: (groupKey: NotificationGroupKey) => Promise<boolean>;
};

const PLATFORMS: NotificationPlatform[] = ["desktop", "android"];
const GROUPS: NotificationGroupKey[] = ["calendar_meeting", "jira_status"];

export function NotificationGroupControls({
  preferences,
  platformStatus,
  busyKey,
  onUpdatePreference,
  onRequestPermission,
  onOpenChannelSettings,
}: NotificationGroupControlsProps) {
  const { t } = useI18n();
  const activePlatform = platformStatus?.platform ?? "desktop";

  function findPref(platform: NotificationPlatform, groupKey: NotificationGroupKey) {
    return preferences.find((p) => p.platform === platform && p.groupKey === groupKey);
  }

  return (
    <div className="notif-controls-wrap">
      {activePlatform === "android" && (
        <div
          className={`notif-permission-banner ${platformStatus?.permissionGranted ? "is-granted" : "is-missing"}`}
        >
          <div className="notif-permission-copy">
            <BellIcon size={16} />
            <span>
              {platformStatus?.permissionGranted
                ? t(($) => $.notifications.androidPermissionGranted)
                : t(($) => $.notifications.androidPermissionMissing)}
            </span>
          </div>
          {!platformStatus?.permissionGranted && (
            <button
              type="button"
              className="btn-primary"
              onClick={() => void onRequestPermission()}
            >
              {t(($) => $.notifications.actions.grantPermission)}
            </button>
          )}
        </div>
      )}

      <div className="notif-platform-grid">
        {/* This device first */}
        {[...PLATFORMS].sort((a, b) => Number(b === activePlatform) - Number(a === activePlatform)).map((platform) => {
          const isCurrent = platform === activePlatform;
          return (
            <section
              key={platform}
              className={`subcard notif-platform-card ${isCurrent ? "is-current-platform" : ""}`}
            >
              <header className="notif-platform-head">
                <div className="notif-platform-title">
                  <span className="notif-platform-icon">
                    {platform === "android" ? (
                      <SmartphoneIcon size={17} />
                    ) : (
                      <LaptopIcon size={17} />
                    )}
                  </span>
                  <div>
                    <div className="notif-platform-name-row">
                      <h3>{t(($) => $.notifications.platforms[platform])}</h3>
                      {isCurrent && (
                        <span className="badge notif-this-device-badge">
                          {t(($) => $.notifications.platforms.thisDevice)}
                        </span>
                      )}
                    </div>
                    <p className="notif-platform-desc">
                      {platform === "android"
                        ? t(($) => $.notifications.platforms.androidDesc)
                        : t(($) => $.notifications.platforms.desktopDesc)}
                    </p>
                  </div>
                </div>
              </header>

              <div className="notif-group-list">
                {GROUPS.map((groupKey) => {
                  const pref = findPref(platform, groupKey);
                  const enabled = pref?.enabled ?? true;
                  const leadMinutes = pref?.leadMinutes ?? 10;
                  const delaySeconds = pref?.delaySeconds ?? 0;
                  const osMode = pref?.osNotificationMode ?? "always";
                  const androidImp = pref?.androidImportance ?? (groupKey === "calendar_meeting" ? "high" : "default");
                  const rowKey = `${platform}:${groupKey}`;
                  const busy = busyKey === rowKey;
                  const isMeeting = groupKey === "calendar_meeting";

                  return (
                    <div
                      key={rowKey}
                      className={`subcard-nested notif-group-card ${enabled ? "" : "is-muted"}`}
                    >
                      <div className="notif-group-top">
                        <div className="notif-group-info">
                          <span className={`notif-group-badge ${isMeeting ? "tone-accent" : "icon-jira"}`}>
                            {isMeeting ? <CalendarIcon size={15} /> : <JiraIcon size={15} />}
                          </span>
                          <div>
                            <strong>{t(($) => $.notifications.groups[groupKey])}</strong>
                            <small>
                              {isMeeting
                                ? t(($) => $.notifications.groups.calendar_meeting_desc)
                                : t(($) => $.notifications.groups.jira_status_desc)}
                            </small>
                          </div>
                        </div>

                        <label className="notif-toggle-label">
                          <input
                            type="checkbox"
                            checked={enabled}
                            disabled={busy}
                            onChange={(event) => {
                              void onUpdatePreference({
                                platform,
                                groupKey,
                                enabled: event.target.checked,
                                leadMinutes,
                                delaySeconds,
                                osNotificationMode: osMode,
                                androidImportance: androidImp,
                              });
                            }}
                          />
                          <span>{t(($) => $.notifications.fields.groupEnabled)}</span>
                        </label>
                      </div>

                      <div className="notif-group-settings-grid">
                        {isMeeting ? (
                          <label className="notif-field">
                            <span>{t(($) => $.notifications.fields.leadMinutes)}</span>
                            <select
                              value={leadMinutes}
                              disabled={busy || !enabled}
                              onChange={(event) => {
                                void onUpdatePreference({
                                  platform,
                                  groupKey,
                                  enabled,
                                  leadMinutes: Number(event.target.value),
                                  delaySeconds,
                                  osNotificationMode: osMode,
                                  androidImportance: androidImp,
                                });
                              }}
                            >
                              <option value={0}>{t(($) => $.notifications.leadOptions.m0)}</option>
                              <option value={5}>{t(($) => $.notifications.leadOptions.m5)}</option>
                              <option value={10}>{t(($) => $.notifications.leadOptions.m10)}</option>
                              <option value={15}>{t(($) => $.notifications.leadOptions.m15)}</option>
                              <option value={30}>{t(($) => $.notifications.leadOptions.m30)}</option>
                            </select>
                          </label>
                        ) : (
                          <label className="notif-field">
                            <span>{t(($) => $.notifications.fields.delaySeconds)}</span>
                            <select
                              value={delaySeconds}
                              disabled={busy || !enabled}
                              onChange={(event) => {
                                void onUpdatePreference({
                                  platform,
                                  groupKey,
                                  enabled,
                                  leadMinutes,
                                  delaySeconds: Number(event.target.value),
                                  osNotificationMode: osMode,
                                  androidImportance: androidImp,
                                });
                              }}
                            >
                              <option value={0}>{t(($) => $.notifications.delayOptions.s0)}</option>
                              <option value={10}>{t(($) => $.notifications.delayOptions.s10)}</option>
                              <option value={30}>{t(($) => $.notifications.delayOptions.s30)}</option>
                              <option value={60}>{t(($) => $.notifications.delayOptions.s60)}</option>
                            </select>
                          </label>
                        )}

                        {platform === "desktop" ? (
                          <label className="notif-field">
                            <span>{t(($) => $.notifications.fields.osBannerMode)}</span>
                            <select
                              value={osMode}
                              disabled={busy || !enabled}
                              onChange={(event) => {
                                void onUpdatePreference({
                                  platform,
                                  groupKey,
                                  enabled,
                                  leadMinutes,
                                  delaySeconds,
                                  osNotificationMode: event.target.value as OsNotificationMode,
                                  androidImportance: androidImp,
                                });
                              }}
                            >
                              <option value="when_unfocused">
                                {t(($) => $.notifications.osModes.when_unfocused)}
                              </option>
                              <option value="always">{t(($) => $.notifications.osModes.always)}</option>
                              <option value="never">{t(($) => $.notifications.osModes.never)}</option>
                            </select>
                          </label>
                        ) : (
                          <label className="notif-field">
                            <span>{t(($) => $.notifications.fields.androidImportance)}</span>
                            <select
                              value={androidImp}
                              disabled={busy || !enabled}
                              onChange={(event) => {
                                void onUpdatePreference({
                                  platform,
                                  groupKey,
                                  enabled,
                                  leadMinutes,
                                  delaySeconds,
                                  osNotificationMode: osMode,
                                  androidImportance: event.target.value as AndroidImportance,
                                });
                              }}
                            >
                              <option value="high">{t(($) => $.notifications.importanceOptions.high)}</option>
                              <option value="default">
                                {t(($) => $.notifications.importanceOptions.default)}
                              </option>
                              <option value="low">{t(($) => $.notifications.importanceOptions.low)}</option>
                            </select>
                          </label>
                        )}
                      </div>

                      {platform === "android" && activePlatform === "android" && (
                        <div className="notif-android-channel-row">
                          <button
                            type="button"
                            className="btn-ghost notif-channel-btn"
                            onClick={() => void onOpenChannelSettings(groupKey)}
                          >
                            <SlidersIcon size={13} />
                            <span>{t(($) => $.notifications.actions.channelSettings)}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
