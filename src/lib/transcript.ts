export type TranscriptLine = {
  /** Seconds from the start of its recording; null when the line has no time. */
  seconds: number | null;
  text: string;
};

/** Splits a stored transcript into its recordings: the time starts again in each one. */
export function transcriptRecordings(transcript: string): TranscriptLine[][] {
  const recordings: TranscriptLine[][] = [];
  let previous = Infinity;
  for (const line of transcript.split("\n")) {
    if (!line.trim()) continue;
    const match = /^\[(\d+):(\d\d):(\d\d)\] (.*)$/.exec(line);
    const seconds = match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : null;
    if (recordings.length === 0 || (seconds !== null && seconds < previous)) recordings.push([]);
    if (seconds !== null) previous = seconds;
    recordings[recordings.length - 1].push({ seconds, text: match ? match[4] : line });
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
