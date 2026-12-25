import { useI18n } from "../../lib/i18n";
import { formatCommandError } from "../../lib/format";
import { widgetShowHud, widgetToggleMini, widgetTogglePopover } from "../../lib/tauri";
import { LanguageSwitcher } from "../shared/LanguageSwitcher";
import { LaptopIcon, PinIcon, ZapIcon } from "../shared/Icons";
import { SettingsGroup, SettingsRow } from "../shared/SettingsLayout";

export interface SettingsAppearanceSectionProps {
  theme?: "dark" | "light";
  onThemeChange?: (theme: "dark" | "light") => void;
  onError: (err: string) => void;
}

export function SettingsAppearanceSection({
  theme = "light",
  onThemeChange,
  onError,
}: SettingsAppearanceSectionProps) {
  const { calendarSystem, setCalendarSystem, t } = useI18n();
  const run = (action: () => Promise<unknown>) => () =>
    void action().catch((e) => onError(formatCommandError(e)));

  const widgets = [
    {
      key: "hud",
      icon: <ZapIcon size={16} />,
      label: t(($) => $.settings.hudName),
      hint: t(($) => $.settings.hudDesc),
      action: t(($) => $.settings.openWidgetBtn),
      aria: t(($) => $.settings.openHudBtn),
      onClick: run(widgetShowHud),
    },
    {
      key: "popover",
      icon: <PinIcon size={16} />,
      label: t(($) => $.settings.popoverName),
      hint: t(($) => $.settings.popoverDesc),
      action: t(($) => $.settings.toggleWidgetBtn),
      aria: t(($) => $.settings.togglePopoverBtn),
      onClick: run(widgetTogglePopover),
    },
    {
      key: "mini",
      icon: <LaptopIcon size={16} />,
      label: t(($) => $.settings.miniName),
      hint: t(($) => $.settings.miniDesc),
      action: t(($) => $.settings.toggleWidgetBtn),
      aria: t(($) => $.settings.toggleMiniBtn),
      onClick: run(widgetToggleMini),
    },
  ];

  return (
    <>
      <SettingsGroup
        title={t(($) => $.settings.languageGroupTitle)}
        description={t(($) => $.settings.languageGroupDesc)}
      >
        <div className="sx-card">
          <SettingsRow label={t(($) => $.settings.languageLabel)} hint={t(($) => $.settings.languageDesc)}>
            <LanguageSwitcher />
          </SettingsRow>
          <SettingsRow
            label={t(($) => $.settings.calendarSystemLabel)}
            hint={t(($) => $.settings.calendarSystemDesc)}
          >
            <div
              className="segmented-control"
              role="group"
              aria-label={t(($) => $.settings.calendarSystemLabel)}
            >
              <button
                type="button"
                className={calendarSystem === "gregorian" ? "active" : ""}
                aria-pressed={calendarSystem === "gregorian"}
                onClick={() => setCalendarSystem("gregorian")}
              >
                {t(($) => $.settings.calendarGregorian)}
              </button>
              <button
                type="button"
                className={calendarSystem === "jalali" ? "active" : ""}
                aria-pressed={calendarSystem === "jalali"}
                onClick={() => setCalendarSystem("jalali")}
              >
                {t(($) => $.settings.calendarJalali)}
              </button>
            </div>
          </SettingsRow>
        </div>
      </SettingsGroup>

      {onThemeChange && (
        <SettingsGroup
          title={t(($) => $.settings.themeGroupTitle)}
          description={t(($) => $.settings.themeGroupDesc)}
        >
          <div className="sx-theme-options" role="radiogroup" aria-label={t(($) => $.settings.themeLabel)}>
            {(["light", "dark"] as const).map((option) => (
              <label key={option} className={`sx-theme ${theme === option ? "is-selected" : ""}`}>
                <input
                  type="radio"
                  name="settings-theme"
                  checked={theme === option}
                  onChange={() => onThemeChange(option)}
                />
                <span className={`sx-theme-preview is-${option}`} aria-hidden="true">
                  <span className="sx-theme-bar" />
                  <span className="sx-theme-line" />
                  <span className="sx-theme-line is-short" />
                </span>
                <span className="sx-theme-name">
                  {option === "light" ? t(($) => $.settings.themeLight) : t(($) => $.settings.themeDark)}
                </span>
              </label>
            ))}
          </div>
        </SettingsGroup>
      )}

      <SettingsGroup
        title={t(($) => $.settings.widgetsGroupTitle)}
        description={t(($) => $.settings.appearanceWidgetsDesc)}
      >
        <div className="sx-card">
          {widgets.map((widget) => (
            <SettingsRow
              key={widget.key}
              label={
                <span className="sx-row-label-icon">
                  <span className="sx-icon-chip" aria-hidden="true">
                    {widget.icon}
                  </span>
                  {widget.label}
                </span>
              }
              hint={widget.hint}
            >
              <button type="button" className="sx-btn" aria-label={widget.aria} onClick={widget.onClick}>
                {widget.action}
              </button>
            </SettingsRow>
          ))}
        </div>
      </SettingsGroup>
    </>
  );
}
