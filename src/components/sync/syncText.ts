import { intlLocale, type Translate } from "../../lib/i18n";
import type { SyncPeerConnectionState } from "../../lib/tauri/sync";

export function isPhonePlatform(platform: string): boolean {
  const lower = platform.toLowerCase();
  return lower === "android" || lower === "ios";
}

const PLATFORM_NAMES: Record<string, string> = {
  macos: "macOS",
  windows: "Windows",
  linux: "Linux",
  android: "Android",
  ios: "iOS",
};

/** Product names are not translated. */
export function platformLabel(platform: string): string {
  return PLATFORM_NAMES[platform.toLowerCase()] ?? platform;
}

/** Plain-language connection state for a paired device. */
export function peerStatusLabel(state: SyncPeerConnectionState, t: Translate): string {
  switch (state) {
    case "online_lan":
      return t(($) => $.sync.hub.stateLan);
    case "online_p2p_direct":
    case "online_p2p_relay":
      return t(($) => $.sync.hub.stateInternet);
    case "online_relay":
      return t(($) => $.sync.hub.stateRelay);
    default:
      return t(($) => $.sync.hub.stateOffline);
  }
}

/** "just now", "5 minutes ago", "yesterday"… in the UI language. */
export function formatSyncAgo(iso: string, locale: string, now: number = Date.now()): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return "";
  const seconds = Math.round((at - now) / 1000);
  const rtf = new Intl.RelativeTimeFormat(intlLocale(locale), { numeric: "auto" });
  const abs = Math.abs(seconds);
  if (abs < 45) return rtf.format(0, "second");
  if (abs < 3600) return rtf.format(Math.round(seconds / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(seconds / 3600), "hour");
  if (abs < 86400 * 30) return rtf.format(Math.round(seconds / 86400), "day");
  return new Date(at).toLocaleDateString(intlLocale(locale));
}
