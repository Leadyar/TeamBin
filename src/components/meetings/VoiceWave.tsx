import { useEffect, useRef, type RefObject } from "react";
import { loudness } from "../../lib/transcript";

/** Bars drawn for each chunk of audio. */
const BARS_PER_CHUNK = 3;
const BAR = 3;
const STEP = 6;
const MAX_BARS = 600;

export type VoiceLevels = { bars: number[]; chunkAt: number; chunkMs: number };

export const noLevels = (): VoiceLevels => ({ bars: [], chunkAt: 0, chunkMs: 128 });

/** Adds a chunk of microphone audio to the wave. */
export function addLevels(levels: VoiceLevels, samples: Int16Array) {
  const size = Math.ceil(samples.length / BARS_PER_CHUNK);
  for (let from = 0; from < samples.length; from += size) levels.bars.push(loudness(samples.subarray(from, from + size)));
  levels.bars.splice(0, levels.bars.length - MAX_BARS);
  levels.chunkAt = performance.now();
}

/**
 * Moves the computer's wave on by one microphone chunk, so both waves share one
 * clock. `waiting` holds the levels that came in since; silence sends none.
 */
export function addWaitingLevels(levels: VoiceLevels, waiting: number[]) {
  // Not further behind than one chunk.
  const next = waiting.splice(0).slice(-2 * BARS_PER_CHUNK);
  waiting.push(...next.splice(BARS_PER_CHUNK));
  const last = next.at(-1) ?? 0;
  while (next.length < BARS_PER_CHUNK) next.push(last);
  levels.bars.push(...next);
  levels.bars.splice(0, levels.bars.length - MAX_BARS);
  levels.chunkAt = performance.now();
}

/**
 * The voice of the last seconds, newest at the end. It reads a ref on every
 * frame, so the audio does not render the whole transcript again.
 */
export function VoiceWave({ levels, moving }: { levels: RefObject<VoiceLevels>; moving: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!moving) return;
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      const { clientWidth: width, clientHeight: height } = canvas;
      if (width === 0) return;
      const ratio = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      context.fillStyle = getComputedStyle(canvas).color;
      const { bars, chunkAt, chunkMs } = levels.current;
      // New bars wait behind the edge and slide in until the next chunk comes.
      const shown = smooth ? Math.min(1, Math.max(0, now - chunkAt) / chunkMs) : 1;
      const edge = width - BAR + (1 - shown) * BARS_PER_CHUNK * STEP;
      for (let back = 0; edge - back * STEP > -BAR; back += 1) {
        const level = bars[bars.length - 1 - back] ?? 0;
        // Squared, so that syllables stand out from each other.
        const size = Math.max(BAR, level ** 2 * height);
        context.globalAlpha = level > 0.04 ? 1 : 0.4;
        context.beginPath();
        context.roundRect(edge - back * STEP, (height - size) / 2, BAR, size, BAR / 2);
        context.fill();
      }
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [levels, moving]);

  return <canvas ref={canvasRef} className="mt-wave" aria-hidden="true" />;
}
