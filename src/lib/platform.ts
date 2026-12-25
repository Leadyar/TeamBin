/** Platform checks for chrome that differs between the desktop and Android shells. */

/**
 * macOS desktop app. Its main window uses an overlay title bar, so the top bar
 * sits under the traffic-light buttons and must leave room for them.
 */
export function isMacDesktopApp(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  return (
    "__TAURI_INTERNALS__" in window &&
    /Macintosh/.test(navigator.userAgent) &&
    navigator.maxTouchPoints === 0
  );
}

export function isAndroid(): boolean {
  return typeof navigator !== "undefined" && /android/i.test(navigator.userAgent);
}

type AndroidSystemBars = { setTheme(theme: string): void };

/**
 * Android: paint the status and navigation bars in the app theme (see
 * MainActivity.kt). Elsewhere the bridge is absent and this does nothing.
 */
export function syncAndroidSystemBars(theme: "dark" | "light"): void {
  if (typeof window === "undefined") return;
  (window as Window & { TeamBinAndroid?: AndroidSystemBars }).TeamBinAndroid?.setTheme(theme);
}
