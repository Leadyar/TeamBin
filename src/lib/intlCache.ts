/**
 * Shared Intl formatters.
 *
 * Building an Intl.DateTimeFormat or Intl.NumberFormat loads locale data and
 * costs far more than formatting with one (WebKit spends most of that time in
 * ICU). Helpers such as dateKeyInTimezone run per task, sometimes several
 * times per task per render, so building a fresh formatter on every call can
 * lock the page up on large workspaces. These return one formatter per
 * locale and option set and reuse it.
 *
 * A constructor that throws (for example an unknown time zone) is not
 * cached, so callers' try/catch fallbacks behave as before.
 */

const dateTimeFormats = new Map<string, Intl.DateTimeFormat>();
const numberFormats = new Map<string, Intl.NumberFormat>();

function cacheKey(locale: string | undefined, options: object | undefined): string {
  return `${locale ?? ""}|${options ? JSON.stringify(options) : ""}`;
}

export function cachedDateTimeFormat(
  locale?: string,
  options?: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const key = cacheKey(locale, options);
  let format = dateTimeFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, options);
    dateTimeFormats.set(key, format);
  }
  return format;
}

export function cachedNumberFormat(
  locale?: string,
  options?: Intl.NumberFormatOptions,
): Intl.NumberFormat {
  const key = cacheKey(locale, options);
  let format = numberFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale, options);
    numberFormats.set(key, format);
  }
  return format;
}
