import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  DEFAULT_REPORT_THRESHOLDS,
  REPORT_THRESHOLDS_CHANGED_EVENT,
  getStoredReportThresholds,
  hydrateAnalyticsSettings,
  resetAnalyticsSettingsCache,
  saveReportThresholds,
  saveWorkingHours,
} from "./analyticsSettings";
import { WORKING_HOURS_CHANGED_EVENT, WORKING_HOURS_STORAGE_KEY, getWorkingHoursConfig } from "./workingHours";
import type { AnalyticsSettings, PersonalReportThresholds } from "./tauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

/** Minimal in-memory localStorage; the test environment is node, not jsdom. */
function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key: string) => (data.has(key) ? data.get(key)! : null),
    key: (index: number) => Array.from(data.keys())[index] ?? null,
    removeItem: (key: string) => {
      data.delete(key);
    },
    setItem: (key: string, value: string) => {
      data.set(key, String(value));
    },
  } as Storage;
}

const storedSchedule = {
  workingHoursEnabled: false,
  workingStartHour: "08:00",
  workingEndHour: "16:00",
  workingDays: [6, 0, 1],
};

function settingsRow(overrides: Partial<AnalyticsSettings> = {}): AnalyticsSettings {
  return {
    workspaceId: "ws-1",
    ...storedSchedule,
    personalThresholds: null,
    updatedAt: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

const customThresholds: PersonalReportThresholds = { ...DEFAULT_REPORT_THRESHOLDS, wipLimit: 5, onTimeTarget: 0.9 };

function lastInvokeInput(command: string): unknown {
  const calls = vi.mocked(invoke).mock.calls.filter(([name]) => name === command);
  const last = calls[calls.length - 1];
  return (last?.[1] as { input: unknown } | undefined)?.input;
}

describe("analytics settings", () => {
  let listener: Mock<(event: Event) => void>;

  beforeEach(() => {
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("localStorage", createMemoryStorage());
    vi.mocked(invoke).mockReset();
    resetAnalyticsSettingsCache();
    listener = vi.fn<(event: Event) => void>();
    window.addEventListener(WORKING_HOURS_CHANGED_EVENT, listener);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads the stored row into the local cache and announces the change", async () => {
    const stored = settingsRow();
    vi.mocked(invoke).mockResolvedValueOnce(stored);
    const thresholdsListener = vi.fn();
    window.addEventListener(REPORT_THRESHOLDS_CHANGED_EVENT, thresholdsListener);

    await expect(hydrateAnalyticsSettings("ws-1")).resolves.toEqual(stored);

    expect(invoke).toHaveBeenCalledWith("analytics_settings_get", { input: { workspaceId: "ws-1" } });
    expect(getWorkingHoursConfig()).toEqual({
      enabled: false,
      startHour: "08:00",
      endHour: "16:00",
      workingDays: [6, 0, 1],
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(thresholdsListener).toHaveBeenCalledTimes(1);
  });

  it("saves this device's schedule when the workspace has no stored row", async () => {
    localStorage.setItem(
      WORKING_HOURS_STORAGE_KEY,
      JSON.stringify({ enabled: true, startHour: "07:30", endHour: "15:30", workingDays: [1, 2, 3] }),
    );
    const saved = settingsRow({ workspaceId: "ws-2", workingStartHour: "07:30", workingEndHour: "15:30", workingDays: [1, 2, 3], workingHoursEnabled: true });
    vi.mocked(invoke).mockResolvedValueOnce(null).mockResolvedValueOnce(saved);

    await expect(hydrateAnalyticsSettings("ws-2")).resolves.toEqual(saved);

    expect(invoke).toHaveBeenNthCalledWith(1, "analytics_settings_get", { input: { workspaceId: "ws-2" } });
    expect(invoke).toHaveBeenNthCalledWith(2, "analytics_settings_save", {
      input: {
        workspaceId: "ws-2",
        workingHoursEnabled: true,
        workingStartHour: "07:30",
        workingEndHour: "15:30",
        workingDays: [1, 2, 3],
        personalThresholds: null,
      },
    });
  });

  it("resolves to null when there is no stored row and saving it fails", async () => {
    vi.mocked(invoke)
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error("database is locked"));

    await expect(hydrateAnalyticsSettings("ws-3")).resolves.toBeNull();
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("exposes the hydrated thresholds and announces them as event detail", async () => {
    vi.mocked(invoke).mockResolvedValueOnce(settingsRow({ personalThresholds: customThresholds }));
    const thresholdsListener = vi.fn();
    window.addEventListener(REPORT_THRESHOLDS_CHANGED_EVENT, thresholdsListener);

    await hydrateAnalyticsSettings("ws-1");

    expect(getStoredReportThresholds()).toEqual(customThresholds);
    expect(thresholdsListener).toHaveBeenCalledTimes(1);
    const event = thresholdsListener.mock.calls[0][0] as CustomEvent;
    expect(event.detail).toEqual(customThresholds);
  });

  it("keeps the workspace's stored thresholds when saving the working hours", async () => {
    vi.mocked(invoke).mockResolvedValueOnce(settingsRow({ personalThresholds: customThresholds }));
    await hydrateAnalyticsSettings("ws-1");

    vi.mocked(invoke).mockResolvedValueOnce(settingsRow({ personalThresholds: customThresholds }));
    await saveWorkingHours("ws-1", {
      enabled: true,
      startHour: "10:00",
      endHour: "19:00",
      workingDays: [1, 2, 3, 4],
    });

    expect(invoke).toHaveBeenLastCalledWith("analytics_settings_save", {
      input: {
        workspaceId: "ws-1",
        workingHoursEnabled: true,
        workingStartHour: "10:00",
        workingEndHour: "19:00",
        workingDays: [1, 2, 3, 4],
        personalThresholds: customThresholds,
      },
    });
  });

  it("resets thresholds to null while keeping the stored schedule", async () => {
    vi.mocked(invoke).mockResolvedValueOnce(settingsRow({ personalThresholds: customThresholds }));
    await hydrateAnalyticsSettings("ws-1");

    vi.mocked(invoke).mockResolvedValueOnce(settingsRow({ personalThresholds: null }));
    await saveReportThresholds("ws-1", null);

    expect(lastInvokeInput("analytics_settings_save")).toEqual({
      workspaceId: "ws-1",
      workingHoursEnabled: false,
      workingStartHour: "08:00",
      workingEndHour: "16:00",
      workingDays: [6, 0, 1],
      personalThresholds: null,
    });
  });
});
