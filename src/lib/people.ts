import type { CalendarSystem } from "./i18n";
import { dateKeyToJalali, jalaliMonthLength, jalaliToDateKey } from "./jalali";
import type { Person } from "./tauri";

export type UpcomingBirthday = {
  person: Person;
  daysUntil: number;
  birthdayDateKey: string;
};

function parseIsoDateKey(raw: string | null | undefined): { y: number; m: number; d: number } | null {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const [y, m, d] = raw.split("-").map(Number);
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return null;
  return { y, m, d };
}

function utcDayNumber(dateKey: string): number {
  const parsed = parseIsoDateKey(dateKey);
  if (!parsed) return NaN;
  return Math.floor(Date.UTC(parsed.y, parsed.m - 1, parsed.d) / 86_400_000);
}

/**
 * Calculate completed age in years for an ISO `YYYY-MM-DD` date of birth.
 */
export function calculateAge(
  dateOfBirth: string | null | undefined,
  todayKey?: string,
): number | null {
  const dob = parseIsoDateKey(dateOfBirth);
  if (!dob) return null;
  const refKey = todayKey ?? new Date().toLocaleDateString("en-CA");
  const today = parseIsoDateKey(refKey);
  if (!today) return null;

  let age = today.y - dob.y;
  if (today.m < dob.m || (today.m === dob.m && today.d < dob.d)) {
    age -= 1;
  }
  return age >= 0 ? age : null;
}

function occurrenceDateKeyInYear(
  dob: string,
  targetYear: number,
  calendarSystem: CalendarSystem,
): string | null {
  if (calendarSystem === "jalali") {
    const { jm, jd } = dateKeyToJalali(dob);
    const maxDay = jalaliMonthLength(targetYear, jm);
    return jalaliToDateKey(targetYear, jm, Math.min(jd, maxDay));
  }
  const parsed = parseIsoDateKey(dob);
  if (!parsed) return null;
  const maxDay = new Date(Date.UTC(targetYear, parsed.m, 0)).getUTCDate();
  const day = Math.min(parsed.d, maxDay);
  return `${targetYear}-${String(parsed.m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Return workspace people whose next birthday falls within `0..=windowDays` days of `todayKey`.
 */
export function getUpcomingBirthdays(
  people: Person[],
  todayKey: string,
  calendarSystem: CalendarSystem = "gregorian",
  windowDays = 3,
): UpcomingBirthday[] {
  const todayParsed = parseIsoDateKey(todayKey);
  if (!todayParsed) return [];
  const todayDay = utcDayNumber(todayKey);
  const currentCalYear = calendarSystem === "jalali" ? dateKeyToJalali(todayKey).jy : todayParsed.y;

  const upcoming: UpcomingBirthday[] = [];
  for (const person of people) {
    if (!person.dateOfBirth || !parseIsoDateKey(person.dateOfBirth)) continue;

    let bestKey: string | null = null;
    let bestDays = Infinity;
    for (const candidateYear of [currentCalYear, currentCalYear + 1]) {
      const candidateKey = occurrenceDateKeyInYear(person.dateOfBirth, candidateYear, calendarSystem);
      if (!candidateKey) continue;
      const diff = utcDayNumber(candidateKey) - todayDay;
      if (diff >= 0 && diff < bestDays) {
        bestDays = diff;
        bestKey = candidateKey;
      }
    }

    if (bestKey && bestDays >= 0 && bestDays <= windowDays) {
      upcoming.push({ person, daysUntil: bestDays, birthdayDateKey: bestKey });
    }
  }

  upcoming.sort(
    (a, b) =>
      a.daysUntil - b.daysUntil ||
      getPersonDisplayName(a.person).localeCompare(getPersonDisplayName(b.person)),
  );
  return upcoming;
}

/** A person's name: first and last name, the only name the app stores. */
export function getPersonDisplayName(person: Pick<Person, "firstName" | "lastName">): string {
  const fullName = `${person.firstName?.trim() ?? ""} ${person.lastName?.trim() ?? ""}`.trim();
  return fullName || "Unnamed";
}

/** The name of a person who may be missing (a lookup that found nothing). */
export function nameOf(person: Pick<Person, "firstName" | "lastName"> | null | undefined): string | undefined {
  return person ? getPersonDisplayName(person) : undefined;
}

export function personMatchesSearch(person: Person, query: string): boolean {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (!normalizedQuery) return true;

  return [
    getPersonDisplayName(person),
    person.email ?? "",
    person.role ?? "",
  ].some((value) => value.toLocaleLowerCase().includes(normalizedQuery));
}
