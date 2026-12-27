/**
 * Per-workspace analytics settings (working schedule and personal report
 * thresholds), stored in the synced `analytics_settings` table.
 *
 * Many parts of the app read working hours synchronously, so local storage
 * stays as a read cache: loading a workspace copies its stored schedule into
 * it. Working hours used to live only in local storage, so the first load of
 * a workspace without stored settings saves this device's schedule.
 */
import {
  analyticsSettingsGet,
  analyticsSettingsSave,
  type AnalyticsSettings,
  type PersonalReportThresholds,
} from "./tauri";
import { getWorkingHoursConfig, setWorkingHoursConfig, type WorkingHoursConfig } from "./workingHours";

export const REPORT_THRESHOLDS_CHANGED_EVENT = "teambin:report-thresholds-changed";

/** Mirrors `PersonalReportThresholds::default()` in the backend. */
export const DEFAULT_REPORT_THRESHOLDS: PersonalReportThresholds = {
  stalledWorkingDays: 3,
  waitingWorkingDays: 5,
  developmentWorkingDays: 3,
  testingWorkingDays: 2,
  waitingDeployWorkingDays: 1,
  repeatPostponementCount: 2,
  wipLimit: 3,
  onTimeTarget: 0.8,
  firstPassTarget: 0.7,
  postponementRateLimit: 0.3,
  evidenceCoverageTarget: 0.5,
  timeTrackingTarget: 0.7,
  minSample: 3,
};

let current: AnalyticsSettings | null = null;

export function settingsToWorkingHours(settings: AnalyticsSettings): WorkingHoursConfig {
  return {
    enabled: settings.workingHoursEnabled,
    startHour: settings.workingStartHour,
    endHour: settings.workingEndHour,
    workingDays: settings.workingDays,
  };
}

function sameWorkingHours(a: WorkingHoursConfig, b: WorkingHoursConfig): boolean {
  return (
    a.enabled === b.enabled &&
    a.startHour === b.startHour &&
    a.endHour === b.endHour &&
    a.workingDays.length === b.workingDays.length &&
    a.workingDays.every((day, index) => day === b.workingDays[index])
  );
}

function remember(settings: AnalyticsSettings) {
  current = settings;
  const config = settingsToWorkingHours(settings);
  if (!sameWorkingHours(config, getWorkingHoursConfig())) {
    setWorkingHoursConfig(config);
  }
  window.dispatchEvent(
    new CustomEvent(REPORT_THRESHOLDS_CHANGED_EVENT, { detail: settings.personalThresholds }),
  );
}

async function save(
  workspaceId: string,
  config: WorkingHoursConfig,
  thresholds: PersonalReportThresholds | null,
): Promise<AnalyticsSettings> {
  const saved = await analyticsSettingsSave({
    workspaceId,
    workingHoursEnabled: config.enabled,
    workingStartHour: config.startHour,
    workingEndHour: config.endHour,
    workingDays: config.workingDays,
    personalThresholds: thresholds,
  });
  remember(saved);
  return saved;
}

/** The workspace's settings, from memory if this workspace was loaded last. */
async function loadCurrent(workspaceId: string): Promise<AnalyticsSettings | null> {
  if (current?.workspaceId === workspaceId) return current;
  return analyticsSettingsGet(workspaceId);
}

/**
 * Loads a workspace's settings into the local cache. Returns null when the
 * workspace has none and this device's schedule could not be stored.
 */
export async function hydrateAnalyticsSettings(workspaceId: string): Promise<AnalyticsSettings | null> {
  const stored = await analyticsSettingsGet(workspaceId);
  if (stored) {
    remember(stored);
    return stored;
  }
  try {
    return await save(workspaceId, getWorkingHoursConfig(), null);
  } catch {
    return null;
  }
}

/** The loaded workspace's thresholds, or null for the defaults. */
export function getStoredReportThresholds(): PersonalReportThresholds | null {
  return current?.personalThresholds ?? null;
}

/** Stores a working schedule, keeping the workspace's thresholds. */
export async function saveWorkingHours(workspaceId: string, config: WorkingHoursConfig): Promise<AnalyticsSettings> {
  const existing = await loadCurrent(workspaceId);
  return save(workspaceId, config, existing?.personalThresholds ?? null);
}

/** Stores report thresholds (null restores the defaults), keeping the schedule. */
export async function saveReportThresholds(
  workspaceId: string,
  thresholds: PersonalReportThresholds | null,
): Promise<AnalyticsSettings> {
  const existing = await loadCurrent(workspaceId);
  const config = existing ? settingsToWorkingHours(existing) : getWorkingHoursConfig();
  return save(workspaceId, config, thresholds);
}

/** Test hook: forget the remembered workspace. */
export function resetAnalyticsSettingsCache() {
  current = null;
}
