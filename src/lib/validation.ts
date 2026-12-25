/**
 * Pure input validators. They return a `validation.*` catalog key (or null when
 * the input is valid) so this module stays free of user-facing text; callers
 * translate the key with `t(($) => $.validation[error])`.
 */
export type ValidationError =
  | "recurrenceFormat"
  | "recurrenceRange"
  | "periodInvalidDates"
  | "periodEndBeforeStart"
  | "jiraUrlProtocol"
  | "jiraUrlCredentials"
  | "jiraUrlInvalid";

export function validateCustomRecurrenceRule(rule: string): ValidationError | null {
  const match = /^days:(\d+)$/.exec(rule.trim());
  if (!match) {
    return "recurrenceFormat";
  }
  const days = Number(match[1]);
  if (days < 1 || days > 365) {
    return "recurrenceRange";
  }
  return null;
}

export function validatePeriodRange(startIso: string, endIso: string): ValidationError | null {
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) {
    return "periodInvalidDates";
  }
  if (start >= end) {
    return "periodEndBeforeStart";
  }
  return null;
}

export function validateJiraBaseUrl(url: string): ValidationError | null {
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return "jiraUrlProtocol";
    }
    if (parsed.username || parsed.password) {
      return "jiraUrlCredentials";
    }
    return null;
  } catch {
    return "jiraUrlInvalid";
  }
}
