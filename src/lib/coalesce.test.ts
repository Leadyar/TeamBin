import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCoalescedRunner } from "./coalesce";

describe("createCoalescedRunner", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("runs once for a burst of triggers", async () => {
    const task = vi.fn().mockResolvedValue(undefined);
    const runner = createCoalescedRunner(task, 100);
    for (let i = 0; i < 30; i++) runner.trigger();
    await vi.advanceTimersByTimeAsync(150);
    expect(task).toHaveBeenCalledTimes(1);
  });

  it("never overlaps runs and follows up once after triggers during a run", async () => {
    let active = 0;
    let maxActive = 0;
    let finish: () => void = () => {};
    const task = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          active += 1;
          maxActive = Math.max(maxActive, active);
          finish = () => {
            active -= 1;
            resolve();
          };
        }),
    );
    const runner = createCoalescedRunner(task, 50);
    runner.trigger();
    await vi.advanceTimersByTimeAsync(60);
    expect(task).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 10; i++) runner.trigger();
    finish();
    await vi.advanceTimersByTimeAsync(60);
    expect(task).toHaveBeenCalledTimes(2);
    finish();
    await vi.advanceTimersByTimeAsync(200);
    expect(task).toHaveBeenCalledTimes(2);
    expect(maxActive).toBe(1);
  });

  it("does nothing after dispose", async () => {
    const task = vi.fn().mockResolvedValue(undefined);
    const runner = createCoalescedRunner(task, 50);
    runner.trigger();
    runner.dispose();
    await vi.advanceTimersByTimeAsync(100);
    expect(task).not.toHaveBeenCalled();
  });
});
