import type { MailMessage } from "./tauri/mail";
import { addDaysToDateKey, dateKeyInTimezone } from "./format";

export const MAIL_AVATAR_TONES = 6;

/** Up to two letters for a sender avatar: "Sara Ahmadi" -> "SA", "noreply@x.com" -> "N". */
export function mailInitials(name: string | null, email: string | null): string {
  const source = (name ?? "").trim() || (email ?? "").split("@")[0].trim();
  const words = source
    .replace(/[._-]+/g, " ")
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word));
  if (words.length === 0) return "?";
  const first = (word: string) => Array.from(word.replace(/^[^\p{L}\p{N}]+/u, ""))[0] ?? "";
  const letters = words.length > 1 && !email?.startsWith(source) ? first(words[0]) + first(words[words.length - 1]) : first(words[0]);
  return letters.toLocaleUpperCase();
}

/** A stable avatar tone (0..5) per sender, so one person keeps one color. */
export function mailAvatarTone(key: string): number {
  let hash = 0;
  for (const char of key.toLowerCase()) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return hash % MAIL_AVATAR_TONES;
}

export type MailDayGroup = {
  /** "today", "yesterday", a YYYY-MM-DD date key, or "undated". */
  key: string;
  kind: "today" | "yesterday" | "date" | "undated";
  messages: MailMessage[];
};

/** Groups messages (already newest first) by their received day in the workspace time zone. */
export function groupMailByDay(messages: MailMessage[], timezone: string, todayKey: string): MailDayGroup[] {
  const yesterdayKey = addDaysToDateKey(todayKey, -1);
  const groups: MailDayGroup[] = [];
  for (const message of messages) {
    const dateKey = message.receivedAt ? dateKeyInTimezone(message.receivedAt, timezone) : null;
    const kind: MailDayGroup["kind"] = !dateKey
      ? "undated"
      : dateKey === todayKey
        ? "today"
        : dateKey === yesterdayKey
          ? "yesterday"
          : "date";
    const key = kind === "date" ? (dateKey as string) : kind;
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.messages.push(message);
    else groups.push({ key, kind, messages: [message] });
  }
  return groups;
}

/** Case-insensitive match on sender, subject, recipients and preview; every word must match. */
export function matchesMailQuery(message: MailMessage, query: string): boolean {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = [message.fromName, message.fromEmail, message.subject, message.to, message.cc, message.preview]
    .filter(Boolean)
    .join("\n")
    .toLocaleLowerCase();
  return words.every((word) => haystack.includes(word));
}

export type MailTextSegment = { type: "text" | "link"; value: string };

/** Splits plain-text mail into text and http(s) links, leaving trailing punctuation outside links. */
export function linkifyMailText(text: string): MailTextSegment[] {
  const segments: MailTextSegment[] = [];
  const pattern = /https?:\/\/[^\s<>"'‌]+/gi;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    let url = match[0];
    const trailing = url.match(/[.,;:!?)\]}>]+$/)?.[0] ?? "";
    // Keep a closing parenthesis that belongs to the URL, as in wiki links.
    const keepParen = trailing.startsWith(")") && url.includes("(");
    const cut = keepParen ? trailing.slice(1) : trailing;
    if (cut) url = url.slice(0, -cut.length);
    const start = match.index ?? 0;
    if (start > last) segments.push({ type: "text", value: text.slice(last, start) });
    segments.push({ type: "link", value: url });
    last = start + url.length;
  }
  if (last < text.length) segments.push({ type: "text", value: text.slice(last) });
  return segments;
}
