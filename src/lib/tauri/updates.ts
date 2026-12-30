import { Channel, invoke } from "@tauri-apps/api/core";

export type UpdateChannel = "stable" | "prerelease";

export type UpdateInfo = {
  version: string;
  /** What changed, in Markdown. */
  notes: string;
  /** The release on GitHub, to download it by hand. */
  url: string;
};

export function checkUpdate(channel: UpdateChannel): Promise<UpdateInfo | null> {
  return invoke("update_check", { channel });
}

/** Downloads and installs the checked update. The app restarts at the end. */
export function installUpdate(version: string, onPercent: (percent: number) => void): Promise<void> {
  const onProgress = new Channel<number>();
  onProgress.onmessage = onPercent;
  return invoke("update_install", { version, onProgress });
}
