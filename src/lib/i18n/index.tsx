import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import i18next, { type TFunction } from "i18next";
import { I18nextProvider, initReactI18next, useTranslation } from "react-i18next";
import en from "../../locales/en.json";
import fa from "../../locales/fa.json";

/**
 * Localization runtime.
 *
 * All user-visible text lives in one catalog per language: `src/locales/en.json`
 * (source of truth) and `src/locales/fa.json`. Messages use i18next syntax:
 * `{{name}}` interpolation, `{{n, number(useGrouping: false)}}` formatting, and
 * `_one` / `_other` plural keys selected by `count`. See docs/development/i18n.md.
 */

export type AppLocale = "en" | "fa";
export type TextDirection = "ltr" | "rtl";
export type CalendarSystem = "gregorian" | "jalali";
export type Translate = TFunction<"translation">;

export const SUPPORTED_LOCALES: readonly AppLocale[] = ["en", "fa"];
const LOCALE_STORAGE_KEY = "teambin.locale";
const CALENDAR_STORAGE_KEY = "teambin.calendar";

export const resources = {
  en: { translation: en },
  fa: { translation: fa },
} as const;

export function readStoredLocale(): AppLocale {
  try {
    const raw = localStorage.getItem(LOCALE_STORAGE_KEY);
    return raw === "fa" ? "fa" : "en";
  } catch {
    return "en";
  }
}

export function readStoredCalendarSystem(): CalendarSystem {
  try {
    const raw = localStorage.getItem(CALENDAR_STORAGE_KEY);
    if (raw === "jalali" || raw === "gregorian") return raw;
    return readStoredLocale() === "fa" ? "jalali" : "gregorian";
  } catch {
    return "gregorian";
  }
}

export function directionForLocale(locale: AppLocale): TextDirection {
  return locale === "fa" ? "rtl" : "ltr";
}

/** BCP 47 tag for `Intl` formatters (`fa-IR` renders Persian digits). */
export function intlLocale(locale: AppLocale | string | undefined): string {
  return locale === "fa" ? "fa-IR" : "en-US";
}

/** The shared i18next instance. Initialized synchronously: catalogs are bundled. */
export const i18n = i18next.createInstance();
void i18n.use(initReactI18next).init({
  resources,
  lng: typeof localStorage === "undefined" ? "en" : readStoredLocale(),
  fallbackLng: "en",
  supportedLngs: SUPPORTED_LOCALES as string[],
  defaultNS: "translation",
  initAsync: false,
  // React already escapes rendered text.
  interpolation: { escapeValue: false },
  returnNull: false,
});

/** Sets the page language and text direction; RTL CSS keys off `html[dir]`. */
function applyDocumentLocale(locale: AppLocale) {
  if (typeof document === "undefined") return;
  document.documentElement.lang = locale;
  document.documentElement.dir = directionForLocale(locale);
}

// Before React's first paint, so a Persian window never renders left-to-right
// even if public/boot.js could not run.
applyDocumentLocale(i18n.language === "fa" ? "fa" : "en");

/**
 * Locale-aware list: "Ali, Sara, Reza" (unit) or "Ali, Sara, and Reza" (conjunction);
 * Persian uses its own separators. Never join UI lists with a hard-coded separator.
 */
export function formatList(
  locale: AppLocale | string | undefined,
  items: readonly string[],
  type: "unit" | "conjunction" = "unit",
): string {
  return new Intl.ListFormat(intlLocale(locale === "fa" ? "fa" : "en"), { style: "long", type }).format(items);
}

/** Catalog groups that label runtime values such as statuses and event types. */
export type ValueLabelGroup =
  | "badges.execution"
  | "badges.verification"
  | "badges.importance"
  | "badges.entryKind"
  | "availability.kinds"
  | "availability.location.places"
  | "competencies.builtin"
  | "drawer.eventTypes"
  | "today.boardStages"
  | "analytics.methodologyItems"
  | "analytics.personalReport.blockerKinds"
  | "analytics.personalReport.confidence"
  | "analytics.personalReport.dimensions"
  | "analytics.personalReport.improvementCodes"
  | "analytics.personalReport.inputs"
  | "analytics.personalReport.severity"
  | "analytics.weeklyReport.followUpStatus"
  | "analytics.weeklyReport.methodology"
  | "analytics.weeklyReport.outcomes"
  | "analytics.weeklyReport.overview.granularity"
  | "analytics.weeklyReport.priorities"
  | "timezones"
  | "errors.entities"
  | "errors.fields"
  | "errors.codes";

/**
 * Label for a runtime value (for example a task status from the backend), or
 * `fallback` (default: the value itself) when the catalog has no entry for it.
 * The key is dynamic, so this is the one place that uses i18next's string-key API.
 */
export function translateValue(t: Translate, group: ValueLabelGroup, value: string, fallback: string = value): string {
  return (t as unknown as (key: string, options: { defaultValue: string }) => string)(`${group}.${value}`, {
    defaultValue: fallback,
  });
}

/** Translator bound to a locale, for code outside React (tests, pure helpers). */
export function getTranslator(locale: AppLocale | string | undefined): Translate {
  return i18n.getFixedT(locale === "fa" ? "fa" : "en", "translation");
}

type CalendarContextValue = {
  calendarSystem: CalendarSystem;
  setCalendarSystem: (system: CalendarSystem) => void;
};

const CalendarContext = createContext<CalendarContextValue>({
  calendarSystem: "gregorian",
  setCalendarSystem: () => undefined,
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [calendarSystem, setCalendarSystemState] = useState<CalendarSystem>(readStoredCalendarSystem);

  useEffect(() => {
    const apply = (lng: string) => {
      const locale: AppLocale = lng === "fa" ? "fa" : "en";
      applyDocumentLocale(locale);
      try {
        localStorage.setItem(LOCALE_STORAGE_KEY, locale);
      } catch {
        // Ignore storage failures
      }
      // The backend renders OS notifications in this language. Outside Tauri
      // (tests, browser preview) there is no backend, so failures are ignored.
      void invoke("app_locale_set", { locale }).catch(() => undefined);
    };
    apply(i18n.language);
    i18n.on("languageChanged", apply);
    return () => i18n.off("languageChanged", apply);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(CALENDAR_STORAGE_KEY, calendarSystem);
    } catch {
      // Ignore storage failures
    }
  }, [calendarSystem]);

  // Keep language and calendar in step across the main, popover, HUD, and widget windows.
  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key === LOCALE_STORAGE_KEY) {
        const next = event.newValue === "fa" ? "fa" : "en";
        if (i18n.language !== next) void i18n.changeLanguage(next);
      }
      if (event.key === CALENDAR_STORAGE_KEY && (event.newValue === "jalali" || event.newValue === "gregorian")) {
        setCalendarSystemState(event.newValue);
      }
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setCalendarSystem = useCallback((next: CalendarSystem) => setCalendarSystemState(next), []);
  const calendarValue = useMemo(() => ({ calendarSystem, setCalendarSystem }), [calendarSystem, setCalendarSystem]);

  return (
    <I18nextProvider i18n={i18n}>
      <CalendarContext.Provider value={calendarValue}>{children}</CalendarContext.Provider>
    </I18nextProvider>
  );
}

export type I18nContextValue = {
  locale: AppLocale;
  dir: TextDirection;
  calendarSystem: CalendarSystem;
  setLocale: (locale: AppLocale) => void;
  setCalendarSystem: (system: CalendarSystem) => void;
  t: Translate;
};

/** Translation, locale, and calendar settings for React components. */
export function useI18n(): I18nContextValue {
  const { t, i18n: instance } = useTranslation("translation", { i18n });
  const { calendarSystem, setCalendarSystem } = useContext(CalendarContext);
  const locale: AppLocale = instance.language === "fa" ? "fa" : "en";
  const setLocale = useCallback(
    (next: AppLocale) => {
      void instance.changeLanguage(next);
    },
    [instance],
  );
  return { locale, dir: directionForLocale(locale), calendarSystem, setLocale, setCalendarSystem, t };
}
