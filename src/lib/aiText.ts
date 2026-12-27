/**
 * Turns the text of a stored 1:1 analysis into something a person reads
 * easily: pseudonyms and task refs become names and titles, ISO/UTC
 * timestamps become local dates, and status codes become their labels.
 * Display only; the stored analysis is never changed.
 */

export type HumanizeOptions = {
  /** The member's name, shown for P1. */
  personName: string;
  /** Shown for P2, P3, ... (other people, sent under pseudonyms). */
  otherPerson: string;
  /** Task title for a ref such as T3, when known. */
  taskTitle: (ref: string) => string | undefined;
  /** Wraps a task title in the locale's quotes. */
  quote: (title: string) => string;
  /** Formats an ISO instant; `withTime` when the source had a time. */
  formatDate: (iso: string, withTime: boolean) => string;
  /** Label for a status code such as in_progress, when known. */
  statusLabel: (code: string) => string | undefined;
};

// 2026-10-17, 2026-10-17 08:38 UTC, 2026-10-17T08:38:00+00:00, 2026-10-17T08:38:00.000Z,
// also written with Persian or Arabic-Indic digits.
const D = "[0-9\u06F0-\u06F9\u0660-\u0669]";
const ISO_DATE = new RegExp(
  `(?<!${D})(${D}{4}-${D}{2}-${D}{2})(?:[T ](${D}{2}:${D}{2})(?::${D}{2}(?:\\.${D}+)?)?)?(?:\\s?UTC|Z|[+-]${D}{2}:?${D}{2})?(?![0-9\u06F0-\u06F9\u0660-\u0669:])`,
  "g",
);
// Quoted text (often an English task title inside Persian) is isolated so it
// does not reorder the sentence around it.
const QUOTED = /([«“])([^«»“”\u2068\u2069]+)([»”])/g;

/** Persian and Arabic-Indic digits to ASCII. */
export function asciiDigits(text: string): string {
  return text
    .replace(/[\u06F0-\u06F9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660));
}
const STATUS_CODES = /\b(in_progress|ready_for_qa|ready_for_deploy|waiting_qa|waiting_deploy|not_started|pending|completed|cancelled)\b/g;

function toIso(date: string, time: string | undefined): string {
  return `${date}T${time ?? "00:00"}:00Z`;
}

export function humanizeAnalysisText(text: string, options: HumanizeOptions): string {
  return text
    .replace(ISO_DATE, (match, date: string, time: string | undefined) => {
      const iso = toIso(asciiDigits(date), time === undefined ? undefined : asciiDigits(time));
      return Number.isNaN(Date.parse(iso)) ? match : options.formatDate(iso, Boolean(time));
    })
    .replace(/\bP1\b/g, options.personName)
    .replace(/\bP\d+\b/g, options.otherPerson)
    .replace(/\bT\d+\b/g, (ref) => {
      const title = options.taskTitle(ref);
      return title ? options.quote(title) : ref;
    })
    .replace(STATUS_CODES, (code) => options.statusLabel(code) ?? code)
    .replace(/`([^`]+)`/g, "$1")
    .replace(QUOTED, (_match, open: string, inner: string, close: string) => `${open}\u2068${inner}\u2069${close}`);
}

export type DateCheckFacts = {
  /** Timestamps in the order the check wrote them (ISO, UTC). */
  dates: string[];
  /** bulk_closed: how many tasks share the completion minute. */
  count?: number;
  /** in_future: which date is in the future. */
  field?: "start" | "qa" | "ready" | "completion";
};

const CHECK_DATE = /(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) UTC/g;

/**
 * Pulls the facts out of a stored date-check detail (written in English by
 * the backend, with "YYYY-MM-DD HH:MM UTC" dates), so the check can be shown
 * as a sentence in the user's language and calendar.
 */
export function dateCheckFacts(detail: string): DateCheckFacts {
  const dates = [...detail.matchAll(CHECK_DATE)].map((match) => toIso(match[1], match[2]));
  const facts: DateCheckFacts = { dates };
  const count = /^(\d+) tasks/.exec(detail);
  if (count) facts.count = Number(count[1]);
  if (/the start date/.test(detail)) facts.field = "start";
  else if (/the ready for QA date/.test(detail)) facts.field = "qa";
  // "deploy" in analyses stored before the stage was renamed.
  else if (/the ready for (release|deploy) date/.test(detail)) facts.field = "ready";
  else if (/the completion date/.test(detail)) facts.field = "completion";
  return facts;
}
