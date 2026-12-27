/** What the speech recognition expects. */
const SAMPLE_RATE = 16_000;

export type MicrophoneFailure = "denied" | "missing" | "unavailable";

export function microphoneFailure(reason: unknown): MicrophoneFailure | null {
  const name = reason instanceof Error || reason instanceof DOMException ? reason.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "denied";
  if (name === "NotFoundError") return "missing";
  if (name === "NotSupportedError" || name === "NotReadableError") return "unavailable";
  return null;
}

/**
 * Opens the microphone and passes 16 kHz mono samples to `onSamples` until the
 * returned function is called. `onEnded` runs when the device goes away.
 */
export async function openMicrophone(onSamples: (samples: Int16Array) => void, onEnded: () => void): Promise<() => void> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new DOMException("no microphone access in this window", "NotSupportedError");
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    // Echo cancellation would remove the people who speak through the loudspeaker.
    audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true },
  });
  let context: AudioContext | null = null;
  const close = () => {
    for (const track of stream.getTracks()) track.stop();
    void context?.close();
    context = null;
  };
  try {
    context = new AudioContext({ sampleRate: SAMPLE_RATE });
    await context.audioWorklet.addModule("/pcm-worklet.js");
    const worklet = new AudioWorkletNode(context, "pcm-worklet", {
      numberOfOutputs: 0,
      channelCount: 1,
      channelCountMode: "explicit",
    });
    worklet.port.onmessage = (event: MessageEvent<Int16Array>) => onSamples(event.data);
    context.createMediaStreamSource(stream).connect(worklet);
    for (const track of stream.getTracks()) track.addEventListener("ended", onEnded);
    await context.resume();
  } catch (reason) {
    close();
    throw reason;
  }
  return close;
}
