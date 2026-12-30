import { getVersion } from "@tauri-apps/api/app";
import { useSyncExternalStore } from "react";
import { checkUpdate, installUpdate, type UpdateChannel, type UpdateInfo } from "./tauri/updates";

const CHANNEL_KEY = "teambin.updateChannel";
const AUTOMATIC_KEY = "teambin.updateAutomatic";
/** The version the user answered "Later" to; only the settings still offer it. */
const SKIPPED_KEY = "teambin.updateSkipped";
const DAY_MS = 24 * 60 * 60 * 1000;

export type AppUpdates = {
  phase: "idle" | "checking" | "installing";
  /** The version of this app, once known. */
  current: string | null;
  channel: UpdateChannel;
  automatic: boolean;
  update: UpdateInfo | null;
  /** A check has ended well since the start or the last change of channel. */
  checked: boolean;
  /** Null while the size of the download is not known. */
  percent: number | null;
  dialogOpen: boolean;
  error: unknown;
};

let state: AppUpdates = {
  phase: "idle",
  current: null,
  channel: "stable",
  automatic: true,
  update: null,
  checked: false,
  percent: null,
  dialogOpen: false,
  error: null,
};
const listeners = new Set<() => void>();

function set(changes: Partial<AppUpdates>) {
  state = { ...state, ...changes };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const getAppUpdates = () => state;
export const useAppUpdates = () => useSyncExternalStore(subscribe, getAppUpdates);

/** Someone who installed a beta stays on betas until they choose otherwise. */
export async function loadUpdateSettings() {
  const current = await getVersion();
  const saved = localStorage.getItem(CHANNEL_KEY);
  const channel = saved === "stable" || saved === "prerelease" ? saved : current.includes("-") ? "prerelease" : "stable";
  set({ current, channel, automatic: localStorage.getItem(AUTOMATIC_KEY) !== "off" });
}

export function setUpdatesAutomatic(automatic: boolean) {
  localStorage.setItem(AUTOMATIC_KEY, automatic ? "on" : "off");
  set({ automatic });
}

export function setUpdateChannel(channel: UpdateChannel) {
  if (state.phase !== "idle" || channel === state.channel) return;
  localStorage.setItem(CHANNEL_KEY, channel);
  set({ channel, update: null, checked: false, error: null });
}

/** The user asked: always shows the result. */
export async function checkForUpdate() {
  if (state.phase !== "idle") return;
  set({ phase: "checking", error: null });
  try {
    const update = await checkUpdate(state.channel);
    set({ phase: "idle", update, checked: true, dialogOpen: update !== null });
  } catch (error) {
    set({ phase: "idle", error });
  }
}

/** The app asked: silent without news, without a connection, and while the user is busy. */
async function checkQuietly(isBusy: () => boolean) {
  if (!state.automatic || state.phase !== "idle" || state.dialogOpen) return;
  set({ phase: "checking" });
  try {
    const update = await checkUpdate(state.channel);
    const skipped = update?.version === localStorage.getItem(SKIPPED_KEY);
    set({ phase: "idle", update, checked: true, error: null, dialogOpen: update !== null && !skipped && !isBusy() });
  } catch (error) {
    console.warn("Update check failed", error);
    set({ phase: "idle" });
  }
}

/** Checks now and once a day. Returns how to stop. */
export function startUpdateChecks(isBusy: () => boolean): () => void {
  let stopped = false;
  void loadUpdateSettings()
    .then(() => (stopped ? undefined : checkQuietly(isBusy)))
    .catch((error) => console.warn("Update settings failed to load", error));
  const timer = window.setInterval(() => void checkQuietly(isBusy), DAY_MS);
  return () => {
    stopped = true;
    window.clearInterval(timer);
  };
}

export const openUpdateDialog = () => set({ dialogOpen: true, error: null });

export function postponeUpdate() {
  if (state.phase === "installing") return;
  if (state.update) localStorage.setItem(SKIPPED_KEY, state.update.version);
  set({ dialogOpen: false, error: null });
}

/** On success the app restarts, so the phase stays "installing". */
export async function runUpdate() {
  if (!state.update || state.phase !== "idle") return;
  set({ phase: "installing", percent: null, error: null });
  try {
    await installUpdate(state.update.version, (percent) => set({ percent }));
  } catch (error) {
    set({ phase: "idle", error });
  }
}
