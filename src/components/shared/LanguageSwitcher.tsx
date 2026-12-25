import { directionForLocale, getTranslator, SUPPORTED_LOCALES, useI18n } from "../../lib/i18n";

/**
 * Segmented language picker. Each option shows the language's own name
 * (its catalog `langName`), marked with `lang`/`dir` for assistive technology.
 */
export function LanguageSwitcher({ className = "segmented-control" }: { className?: string }) {
  const { t, locale, setLocale } = useI18n();
  return (
    <div className={className} role="group" aria-label={t(($) => $.settings.languageLabel)}>
      {SUPPORTED_LOCALES.map((option) => (
        <button
          key={option}
          type="button"
          className={locale === option ? "active" : ""}
          aria-pressed={locale === option}
          onClick={() => setLocale(option)}
        >
          <span lang={option} dir={directionForLocale(option)}>
            {getTranslator(option)(($) => $.langName)}
          </span>
        </button>
      ))}
    </div>
  );
}
