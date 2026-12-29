import type { OneOnOneStatus } from "../../lib/tauri/meetings";

/** Cadences offered for 1:1s, in days (null = not tracked). */
export const CADENCE_OPTIONS: Array<number | null> = [null, 7, 14, 21, 30];

/** Days from `now` until `iso` (negative when it is in the past), rounded toward zero. */
export function daysUntil(iso: string, now: Date = new Date()): number {
  return Math.trunc((new Date(iso).getTime() - now.getTime()) / 86_400_000);
}

/**
 * People ordered for the 1:1 list: overdue first (oldest due first), then
 * due soon, then people with a cadence, then everyone else by name.
 */
export function sortForOneOnOnes<T extends { personId: string; name: string }>(
  people: T[],
  status: Map<string, OneOnOneStatus>,
): T[] {
  const rank = (s: OneOnOneStatus | undefined) => (!s?.cadenceDays ? 2 : s.overdue ? 0 : 1);
  return [...people].sort((a, b) => {
    const sa = status.get(a.personId);
    const sb = status.get(b.personId);
    const byRank = rank(sa) - rank(sb);
    if (byRank !== 0) return byRank;
    if (sa?.nextDueAt && sb?.nextDueAt && sa.nextDueAt !== sb.nextDueAt) return sa.nextDueAt < sb.nextDueAt ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

/** Appends bullet lines to an agenda, skipping lines it already contains. */
export function appendAgenda(agenda: string, lines: string[]): string {
  const existing = new Set(agenda.split("\n").map((line) => line.trim()));
  const fresh = lines.map((line) => `- ${line}`).filter((line) => !existing.has(line));
  if (fresh.length === 0) return agenda;
  const base = agenda.trimEnd();
  return `${base}${base ? "\n" : ""}${fresh.join("\n")}\n`;
}

/** Whether `appendAgenda` already put this line in the agenda. */
export function isInAgenda(agenda: string, line: string): boolean {
  return agenda.split("\n").some((entry) => entry.trim() === `- ${line}`);
}

/** Takes back a line `appendAgenda` added. A line edited since then stays. */
export function removeFromAgenda(agenda: string, line: string): string {
  return agenda
    .split("\n")
    .filter((entry) => entry.trim() !== `- ${line}`)
    .join("\n");
}

/** Team filter: "all", "none" (people without a team), or a team id. */
export function matchesTeamFilter(teamId: string | null | undefined, filter: string): boolean {
  if (filter === "all") return true;
  if (filter === "none") return !teamId;
  return teamId === filter;
}
