/**
 * Collapses bursts of triggers into few runs of an async task: at most one run
 * is in flight, and triggers that arrive meanwhile (or within `delayMs`) lead
 * to exactly one more run afterwards. Used for backend events that can fire
 * many times per second (for example one `sync://updated` per synced page),
 * where every run reloads a lot of data.
 */
export function createCoalescedRunner(task: () => Promise<unknown>, delayMs = 400) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let again = false;
  let disposed = false;

  const run = async () => {
    timer = null;
    if (disposed) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      await task();
    } catch {
      // The caller's task reports its own errors.
    } finally {
      running = false;
      if (again && !disposed) {
        again = false;
        timer = setTimeout(() => void run(), delayMs);
      }
    }
  };

  return {
    trigger() {
      if (disposed) return;
      if (running) {
        again = true;
        return;
      }
      if (timer === null) timer = setTimeout(() => void run(), delayMs);
    },
    dispose() {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}
