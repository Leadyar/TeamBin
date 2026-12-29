import type { Person } from "./tauri";
import type { FollowUpStats } from "./followups";
import type { AvailabilityOverview } from "./tauri/availability";
import type { OneOnOneStatus } from "./tauri/meetings";
import { getPersonDisplayName } from "./people";

/** A thing a team lead should look at today, in the order it is shown. */
export type LeadBriefItem =
  | { kind: "holiday"; name: string }
  | { kind: "blockers"; count: number }
  | { kind: "overdueFollowUps"; count: number }
  | { kind: "overdueOneOnOnes"; people: Person[] }
  | { kind: "awayToday"; people: Person[] };

export type LeadBriefInput = {
  todayKey: string;
  people: Person[];
  followUpStats: FollowUpStats | null;
  oneOnOnes: OneOnOneStatus[] | null;
  availability: AvailabilityOverview | null;
};

/**
 * What needs the lead today, beyond the counts the top bar already shows:
 * a holiday, open blockers, overdue follow-ups, overdue 1:1s and who is
 * away. Empty items are left out, so an empty list means nothing is due.
 */
export function buildLeadBrief({ todayKey, people, followUpStats, oneOnOnes, availability }: LeadBriefInput): LeadBriefItem[] {
  const byId = new Map(people.map((person) => [person.id, person]));
  const items: LeadBriefItem[] = [];

  const holiday = availability?.holidays.find((h) => h.date === todayKey);
  if (holiday) items.push({ kind: "holiday", name: holiday.name });

  if (followUpStats && followUpStats.openBlockers > 0) {
    items.push({ kind: "blockers", count: followUpStats.openBlockers });
  }
  if (followUpStats && followUpStats.overdueActions > 0) {
    items.push({ kind: "overdueFollowUps", count: followUpStats.overdueActions });
  }

  const overdueOneOnOnes = (oneOnOnes ?? [])
    .filter((status) => status.overdue)
    // Longest overdue first; a missing due date sorts last.
    .sort((a, b) => (a.nextDueAt ?? "￿").localeCompare(b.nextDueAt ?? "￿"))
    .map((status) => byId.get(status.personId))
    .filter((person): person is Person => Boolean(person));
  if (overdueOneOnOnes.length > 0) items.push({ kind: "overdueOneOnOnes", people: overdueOneOnOnes });

  const away = (availability?.people ?? [])
    .filter((entry) => entry.awayNow)
    .map((entry) => byId.get(entry.personId))
    .filter((person): person is Person => Boolean(person))
    .sort((a, b) => getPersonDisplayName(a).localeCompare(getPersonDisplayName(b)));
  if (away.length > 0) items.push({ kind: "awayToday", people: away });

  return items;
}

/**
 * The one step to suggest from the brief: the longest overdue 1:1 with
 * someone who is here today. A plain rule over stored data, not AI.
 */
export function suggestedOneOnOne(items: LeadBriefItem[]): Person | null {
  if (items.some((item) => item.kind === "holiday")) return null;
  const away = new Set(items.flatMap((item) => (item.kind === "awayToday" ? item.people.map((person) => person.id) : [])));
  const overdue = items.flatMap((item) => (item.kind === "overdueOneOnOnes" ? item.people : []));
  return overdue.find((person) => !away.has(person.id)) ?? null;
}

/** Up to `max` names joined for display, and how many more were left out. */
export function summarizeNames(people: Person[], max = 2): { names: string[]; more: number } {
  return { names: people.slice(0, max).map((person) => getPersonDisplayName(person)), more: Math.max(people.length - max, 0) };
}
