/** Formatting shared by the personal report's sections. */

export function formatMinutes(minutes: number, shortHour: string, shortMinute: string) {
  if (minutes <= 0) return `0${shortMinute}`;
  const hours = Math.floor(minutes / 60);
  const remainder = Math.round(minutes % 60);
  if (hours === 0) return `${remainder}${shortMinute}`;
  if (remainder === 0) return `${hours}${shortHour}`;
  return `${hours}${shortHour} ${remainder}${shortMinute}`;
}

/** A 0–1 ratio as a whole percentage. */
export function percentage(value: number) {
  return `${Math.round(value * 100)}%`;
}
