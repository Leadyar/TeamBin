// Collects microphone samples into 16-bit chunks. Loaded by src/lib/microphone.ts.
const CHUNK = 2048;

class PcmWorklet extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunk = new Int16Array(CHUNK);
    this.length = 0;
  }

  process(inputs) {
    const samples = inputs[0][0];
    if (!samples) return true;
    for (const sample of samples) {
      this.chunk[this.length++] = Math.max(-1, Math.min(1, sample)) * 32767;
      if (this.length === CHUNK) {
        this.port.postMessage(this.chunk.slice());
        this.length = 0;
      }
    }
    return true;
  }
}

registerProcessor("pcm-worklet", PcmWorklet);
