import { useEffect, useRef, type KeyboardEvent } from "react";
import type { ScreenId } from "../components/shared";
import { KeyboardIcon } from "../components/shared";
import { LanguageSwitcher } from "../components/shared/LanguageSwitcher";
import { modKeyLabel } from "../lib/format";
import { useI18n } from "../lib/i18n";
import type { HealthStatus } from "../lib/tauri";
import { MORE_MENU_GROUPS, secondaryNavIcon } from "./navigation";

type MoreMenuProps = {
  activeScreen: ScreenId;
  theme: "dark" | "light";
  health: HealthStatus | null;
  onNavigate: (screen: ScreenId) => void;
  onClose: () => void;
  onToggleTheme: () => void;
  onOpenShortcuts: () => void;
};

/**
 * The top-bar "More" panel: every secondary screen grouped in columns with a
 * one-line description, plus a footer of quick preferences.
 */
export function MoreMenu({
  activeScreen,
  theme,
  health,
  onNavigate,
  onClose,
  onToggleTheme,
  onOpenShortcuts,
}: MoreMenuProps) {
  const { t } = useI18n();
  const mod = modKeyLabel();
  const panelRef = useRef<HTMLDivElement>(null);

  // Opening the panel moves focus to the current screen (or the first entry).
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const target =
      panel.querySelector<HTMLButtonElement>(".mm-item.is-active") ??
      panel.querySelector<HTMLButtonElement>(".mm-item");
    const opener = document.activeElement as HTMLElement | null;
    target?.focus({ preventScroll: true });
    // Closing returns focus to the trigger unless something else took it.
    return () => {
      if (document.activeElement === document.body || panel.contains(document.activeElement)) {
        opener?.focus({ preventScroll: true });
      }
    };
  }, []);

  // Up/Down walk the entries in reading order; Home/End jump to the ends.
  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = Array.from(panelRef.current?.querySelectorAll<HTMLButtonElement>(".mm-item") ?? []);
    if (items.length === 0) return;
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    let next = 0;
    if (event.key === "ArrowDown") next = index < 0 ? 0 : (index + 1) % items.length;
    if (event.key === "ArrowUp") next = index < 0 ? items.length - 1 : (index - 1 + items.length) % items.length;
    if (event.key === "End") next = items.length - 1;
    event.preventDefault();
    items[next].focus();
  }

  const setTheme = (next: "dark" | "light") => {
    if (next !== theme) onToggleTheme();
  };

  return (
    <div
      ref={panelRef}
      className="more-menu mm"
      role="dialog"
      aria-label={t(($) => $.nav.moreMenuAria)}
      onKeyDown={handleKeyDown}
    >
      <div className="mm-groups">
        {MORE_MENU_GROUPS.map((group) => (
          <div className="mm-group" key={group.labelKey} role="group" aria-labelledby={`mm-${group.labelKey}`}>
            <p className="mm-group-label" id={`mm-${group.labelKey}`}>
              {t(($) => $.nav[group.labelKey])}
            </p>
            {group.ids.map((id) => {
              const active = activeScreen === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  className={`mm-item ${active ? "is-active" : ""}`}
                  onClick={() => {
                    onNavigate(id);
                    onClose();
                  }}
                >
                  <span className="mm-item-icon" aria-hidden="true">
                    {secondaryNavIcon(id)}
                  </span>
                  <span className="mm-item-copy">
                    <span className="mm-item-title">
                      {t(($) => $.nav[id])}
                      {id === "settings" && (
                        <kbd className="mm-kbd" dir="ltr">
                          {mod},
                        </kbd>
                      )}
                    </span>
                    <span className="mm-item-desc">{t(($) => $.nav.moreDesc[id])}</span>
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>

      <div className="mm-foot">
        <div className="mm-pref">
          <span className="mm-pref-label">{t(($) => $.nav.moreThemeLabel)}</span>
          <div className="segmented-control" role="group" aria-label={t(($) => $.nav.moreThemeLabel)}>
            <button
              type="button"
              className={theme === "light" ? "active" : ""}
              aria-pressed={theme === "light"}
              onClick={() => setTheme("light")}
            >
              {t(($) => $.settings.themeLight)}
            </button>
            <button
              type="button"
              className={theme === "dark" ? "active" : ""}
              aria-pressed={theme === "dark"}
              onClick={() => setTheme("dark")}
            >
              {t(($) => $.settings.themeDark)}
            </button>
          </div>
        </div>
        <div className="mm-pref">
          <span className="mm-pref-label">{t(($) => $.nav.moreLanguageLabel)}</span>
          <LanguageSwitcher />
        </div>
        <div className="mm-foot-end">
          <button
            type="button"
            className="mm-link"
            onClick={() => {
              onOpenShortcuts();
              onClose();
            }}
          >
            <KeyboardIcon size={14} />
            <span>{t(($) => $.shortcutsModal.title)}</span>
            <kbd className="mm-kbd">?</kbd>
          </button>
          {health && (
            <span className="mm-meta" dir="ltr">
              {t(($) => $.nav.appVersion, { version: health.appVersion, schema: health.schemaVersion })}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
