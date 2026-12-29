/** Who spoke: into the microphone, or through the computer in an online meeting. */
export type Speaker = "me" | "others";

export type TranscriptLine = {
  /** Seconds from the start of its recording; null when the line has no time. */
  seconds: number | null;
  /** Null when the voices were not separated. */
  speaker: Speaker | null;
  text: string;
};

/**
 * Splits a stored transcript into its recordings; an empty line comes before
 * each. Separated voices are recognized on their own, so their lines can be
 * stored slightly out of order and are sorted here.
 */
export function transcriptRecordings(transcript: string): TranscriptLine[][] {
  const recordings: TranscriptLine[][] = [];
  let startNew = true;
  let previous = 0;
  for (const line of transcript.split("\n")) {
    if (!line.trim()) {
      startNew = true;
      continue;
    }
    const match = /^\[(\d+):(\d\d):(\d\d)(?: (me|others))?\] (.*)$/.exec(line);
    const seconds = match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : null;
    const speaker = (match?.[4] as Speaker | undefined) ?? null;
    if (startNew || (seconds !== null && !speaker && seconds < previous)) recordings.push([]);
    startNew = false;
    previous = seconds ?? previous;
    recordings[recordings.length - 1].push({ seconds, speaker, text: match ? match[5] : line });
  }
  for (const lines of recordings) {
    if (lines.some((line) => line.speaker)) lines.sort((a, b) => (a.seconds ?? 0) - (b.seconds ?? 0));
  }
  return recordings;
}

/** 65 becomes 01:05, in the digits of the language; hours only when there are any. */
export function clockText(seconds: number, intlLocale: string): string {
  const digits = new Intl.NumberFormat(intlLocale, { minimumIntegerDigits: 2, useGrouping: false });
  const parts = [Math.floor(seconds / 60) % 60, Math.floor(seconds) % 60];
  if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600));
  return parts.map((part) => digits.format(part)).join(":");
}

/** Loudness from 0 (silence) to 1 (loud), on a decibel scale as people hear it. */
export function loudness(samples: Int16Array): number {
  let sum = 0;
  for (const sample of samples) sum += (sample / 32768) ** 2;
  const decibels = 10 * Math.log10(sum / Math.max(1, samples.length) + 1e-9);
  return Math.min(1, Math.max(0, (decibels + 55) / 45));
}
