import { describe, expect, it } from "vitest";
import {
  computeEdgeScrollDelta,
  resolvePointerMoveAction,
} from "./usePointerListReorder";

describe("usePointerListReorder helpers", () => {
  it("computes smooth upward/downward auto-scroll deltas near viewport edges", () => {
    expect(computeEdgeScrollDelta(0, 800)).toBeLessThan(0);
    expect(computeEdgeScrollDelta(36, 800)).toBeLessThan(0);
    expect(computeEdgeScrollDelta(400, 800)).toBe(0);
    expect(computeEdgeScrollDelta(780, 800)).toBeGreaterThan(0);
    expect(computeEdgeScrollDelta(800, 800)).toBeGreaterThan(0);
    expect(computeEdgeScrollDelta(20, 0)).toBe(0);
  });

  it("activates touch drag quickly when started from the drag handle", () => {
    expect(
      resolvePointerMoveAction({
        distancePx: 3,
        holdReady: true,
        isActive: false,
        isTouchLike: true,
        fromHandle: true,
      }),
    ).toBe("wait_hold");

    expect(
      resolvePointerMoveAction({
        distancePx: 4,
        holdReady: true,
        isActive: false,
        isTouchLike: true,
        fromHandle: true,
      }),
    ).toBe("activate");

    expect(
      resolvePointerMoveAction({
        distancePx: 20,
        holdReady: true,
        isActive: true,
        isTouchLike: true,
        fromHandle: true,
      }),
    ).toBe("move");
  });

  it("yields to vertical scrolling when swiping a card body before hold completes", () => {
    expect(
      resolvePointerMoveAction({
        distancePx: 3,
        holdReady: false,
        isActive: false,
        isTouchLike: true,
        fromHandle: false,
      }),
    ).toBe("wait_hold");

    expect(
      resolvePointerMoveAction({
        distancePx: 9,
        holdReady: false,
        isActive: false,
        isTouchLike: true,
        fromHandle: false,
      }),
    ).toBe("cancel_for_scroll");
  });
});
