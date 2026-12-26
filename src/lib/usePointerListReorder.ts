import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { computeReorderedIds } from "./taskOrder";

export type ListDragSession = {
  taskId: string;
  title: string;
  pointerId: number;
  startX: number;
  startY: number;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  x: number;
  y: number;
  active: boolean;
};

export type ListDropTarget = {
  overTaskId: string;
  position: "before" | "after";
};

/**
 * Lifts the dragged row out of the list and keeps it under the pointer. The row itself
 * moves, not a copy, so it looks the same in every layout. Undefined for every other row.
 */
export function dragRowStyle(session: ListDragSession | null, rowId: string): CSSProperties | undefined {
  if (!session?.active || session.taskId !== rowId) return undefined;
  return {
    position: "fixed",
    top: 0,
    left: 0,
    width: session.width,
    transform: `translate3d(${session.x - session.offsetX}px, ${session.y - session.offsetY}px, 0)`,
  };
}

type UsePointerListReorderOptions = {
  containerRef: RefObject<HTMLUListElement | null>;
  orderedIds: string[];
  enabled?: boolean;
  onReorder: (nextIds: string[]) => Promise<void> | void;
};

const DRAG_IGNORE_SELECTOR =
  'a, button:not(.task-reorder-handle):not(.task-drag-grip):not([data-drag-handle="true"]), input, textarea, select, [role="dialog"], .inline-popover, [data-no-drag="true"]';
const DRAG_HANDLE_SELECTOR =
  '.task-reorder-handle, .task-drag-grip, [data-drag-handle="true"]';
const TOUCH_HOLD_DELAY_MS = 220;
const EDGE_SCROLL_ZONE_PX = 72;
const EDGE_SCROLL_STEP_PX = 14;

/**
 * Pure helper computing vertical viewport auto-scroll delta during an active drag.
 */
export function computeEdgeScrollDelta(clientY: number, viewportHeight: number): number {
  if (viewportHeight <= 0) return 0;
  if (clientY < EDGE_SCROLL_ZONE_PX) {
    const ratio = Math.max(0.25, (EDGE_SCROLL_ZONE_PX - clientY) / EDGE_SCROLL_ZONE_PX);
    return -Math.ceil(EDGE_SCROLL_STEP_PX * ratio);
  }
  if (clientY > viewportHeight - EDGE_SCROLL_ZONE_PX) {
    const ratio = Math.max(0.25, (clientY - (viewportHeight - EDGE_SCROLL_ZONE_PX)) / EDGE_SCROLL_ZONE_PX);
    return Math.ceil(EDGE_SCROLL_STEP_PX * ratio);
  }
  return 0;
}

/**
 * Pure decision helper determining how pointer movement transitions drag state
 * across mouse, touch handle drag, and touch card hold-to-drag interactions.
 */
export function resolvePointerMoveAction(input: {
  distancePx: number;
  holdReady: boolean;
  isActive: boolean;
  isTouchLike: boolean;
  fromHandle: boolean;
}): "cancel_for_scroll" | "wait_hold" | "activate" | "move" {
  if (!input.holdReady) {
    return input.distancePx >= 8 ? "cancel_for_scroll" : "wait_hold";
  }
  if (input.isActive) {
    return "move";
  }
  const threshold = input.isTouchLike && input.fromHandle ? 4 : 6;
  return input.distancePx >= threshold ? "activate" : "wait_hold";
}

/**
 * Pointer-based vertical list drag-and-drop hook compatible with desktop WebView
 * and mobile touch screens. Supports immediate handle drag (`touch-action: none`),
 * touch hold-to-drag on card bodies without blocking vertical scroll, active drag
 * scroll locking, and viewport edge auto-scrolling.
 */
export function usePointerListReorder({
  containerRef,
  orderedIds,
  enabled = true,
  onReorder,
}: UsePointerListReorderOptions) {
  const [dragSession, setDragSession] = useState<ListDragSession | null>(null);
  const [dropTarget, setDropTarget] = useState<ListDropTarget | null>(null);

  const dragSessionRef = useRef<ListDragSession | null>(null);
  const dropTargetRef = useRef<ListDropTarget | null>(null);
  const sourceElementRef = useRef<HTMLElement | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const holdReadyRef = useRef(true);
  const isTouchInteractionRef = useRef(false);
  const dragFromHandleRef = useRef(false);
  const suppressClickRef = useRef(false);
  const orderedIdsRef = useRef<string[]>(orderedIds);
  const onReorderRef = useRef(onReorder);

  orderedIdsRef.current = orderedIds;
  onReorderRef.current = onReorder;

  useEffect(() => {
    if (!dragSession) return;

    let scrollRafId: number | null = null;

    function clearHoldTimer() {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
    }

    function stopEdgeAutoScroll() {
      if (scrollRafId !== null) {
        window.cancelAnimationFrame(scrollRafId);
        scrollRafId = null;
      }
    }

    function resolveVerticalTarget(clientY: number, draggedTaskId: string): ListDropTarget | null {
      const container = containerRef.current;
      if (!container) return null;
      const directChildren = container.querySelectorAll<HTMLElement>(":scope > [data-reorder-task-id]");
      const items = Array.from(
        directChildren.length > 0
          ? directChildren
          : container.querySelectorAll<HTMLElement>("[data-reorder-task-id]"),
      ).filter((el) => el.dataset.reorderTaskId && el.dataset.reorderTaskId !== draggedTaskId);

      if (items.length === 0) return null;

      for (const el of items) {
        const rect = el.getBoundingClientRect();
        const midY = rect.top + rect.height / 2;
        if (clientY < midY) {
          return {
            overTaskId: el.dataset.reorderTaskId!,
            position: "before",
          };
        }
      }

      const last = items[items.length - 1];
      return {
        overTaskId: last.dataset.reorderTaskId!,
        position: "after",
      };
    }

    function activateDragSession(pointerId: number, clientX: number, clientY: number) {
      const curr = dragSessionRef.current;
      if (!curr || curr.active) return;

      document.body.classList.add("is-task-dragging");
      // The drop placeholder takes the space the dragged row left.
      containerRef.current?.style.setProperty("--task-drag-height", `${curr.height}px`);
      window.getSelection()?.removeAllRanges();
      try {
        const captureEl = sourceElementRef.current;
        if (captureEl && typeof captureEl.setPointerCapture === "function") {
          captureEl.setPointerCapture(pointerId);
        }
      } catch {
        // Ignore capture errors on detached elements or synthetic tests.
      }

      const nextSession: ListDragSession = {
        ...curr,
        x: clientX,
        y: clientY,
        active: true,
      };
      dragSessionRef.current = nextSession;
      setDragSession(nextSession);

      const nextDrop = resolveVerticalTarget(clientY, curr.taskId);
      dropTargetRef.current = nextDrop;
      setDropTarget(nextDrop);
    }

    function runEdgeAutoScroll() {
      scrollRafId = null;
      const curr = dragSessionRef.current;
      if (!curr?.active) return;
      const delta = computeEdgeScrollDelta(curr.y, window.innerHeight);
      if (delta === 0) return;

      const prevY = window.scrollY;
      window.scrollBy(0, delta);
      if (window.scrollY !== prevY) {
        const nextDrop = resolveVerticalTarget(curr.y, curr.taskId);
        dropTargetRef.current = nextDrop;
        setDropTarget(nextDrop);
      }
      scrollRafId = window.requestAnimationFrame(runEdgeAutoScroll);
    }

    if (isTouchInteractionRef.current && !dragFromHandleRef.current && !holdReadyRef.current) {
      holdTimerRef.current = window.setTimeout(() => {
        holdTimerRef.current = null;
        holdReadyRef.current = true;
        const curr = dragSessionRef.current;
        if (!curr) return;
        if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
          try {
            navigator.vibrate(12);
          } catch {
            // Ignore vibrate permissions issues.
          }
        }
        activateDragSession(curr.pointerId, curr.x, curr.y);
      }, TOUCH_HOLD_DELAY_MS);
    }

    function handleSelectStart(e: Event) {
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
    }

    function handleTouchMove(e: TouchEvent) {
      if (dragSessionRef.current?.active || dragFromHandleRef.current) {
        if (e.cancelable) {
          e.preventDefault();
        }
      }
    }

    function resetDragState() {
      clearHoldTimer();
      stopEdgeAutoScroll();
      const captureEl = sourceElementRef.current;
      const activePointerId = dragSessionRef.current?.pointerId;
      sourceElementRef.current = null;
      isTouchInteractionRef.current = false;
      dragFromHandleRef.current = false;
      holdReadyRef.current = true;
      if (captureEl && activePointerId !== undefined && typeof captureEl.releasePointerCapture === "function") {
        try {
          if (captureEl.hasPointerCapture?.(activePointerId)) {
            captureEl.releasePointerCapture(activePointerId);
          }
        } catch {
          // Ignore release failures.
        }
      }
      document.body.classList.remove("is-task-dragging");
      dragSessionRef.current = null;
      dropTargetRef.current = null;
      setDragSession(null);
      setDropTarget(null);
    }

    function handlePointerMove(e: PointerEvent) {
      const curr = dragSessionRef.current;
      if (!curr || e.pointerId !== curr.pointerId) return;

      const dist = Math.hypot(e.clientX - curr.startX, e.clientY - curr.startY);
      const action = resolvePointerMoveAction({
        distancePx: dist,
        holdReady: holdReadyRef.current,
        isActive: curr.active,
        isTouchLike: isTouchInteractionRef.current,
        fromHandle: dragFromHandleRef.current,
      });

      if (action === "cancel_for_scroll") {
        resetDragState();
        return;
      }

      if (action === "wait_hold") {
        const nextSession: ListDragSession = { ...curr, x: e.clientX, y: e.clientY };
        dragSessionRef.current = nextSession;
        if (holdReadyRef.current) {
          setDragSession(nextSession);
        }
        return;
      }

      if (action === "activate") {
        activateDragSession(e.pointerId, e.clientX, e.clientY);
      } else {
        const nextSession: ListDragSession = {
          ...curr,
          x: e.clientX,
          y: e.clientY,
          active: true,
        };
        dragSessionRef.current = nextSession;
        setDragSession(nextSession);
        window.getSelection()?.removeAllRanges();
        const nextDrop = resolveVerticalTarget(e.clientY, curr.taskId);
        dropTargetRef.current = nextDrop;
        setDropTarget(nextDrop);
      }

      if (computeEdgeScrollDelta(e.clientY, window.innerHeight) !== 0 && scrollRafId === null) {
        scrollRafId = window.requestAnimationFrame(runEdgeAutoScroll);
      }
    }

    function handlePointerUp(e?: PointerEvent) {
      const curr = dragSessionRef.current;
      if (e && curr && e.pointerId !== curr.pointerId) return;
      const target = dropTargetRef.current;
      resetDragState();

      if (curr?.active) {
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 80);

        if (target) {
          const nextIds = computeReorderedIds(
            orderedIdsRef.current,
            curr.taskId,
            target.overTaskId,
            target.position,
          );
          if (nextIds) {
            void onReorderRef.current(nextIds);
          }
        }
      }
    }

    function handlePointerCancel(e: PointerEvent) {
      const curr = dragSessionRef.current;
      if (!curr || e.pointerId !== curr.pointerId) return;
      // On Android WebView, ignore stray pointercancel only while dragging from a touch-action:none handle?
      // Normally handle has touch-action: none so this only fires on real system interruption or non-handle scroll.
      resetDragState();
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        handlePointerUp();
      }
    }

    function handleWindowBlur() {
      handlePointerUp();
    }

    window.addEventListener("selectstart", handleSelectStart);
    window.addEventListener("touchmove", handleTouchMove, { passive: false });
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerCancel);
    window.addEventListener("blur", handleWindowBlur);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      clearHoldTimer();
      stopEdgeAutoScroll();
      document.body.classList.remove("is-task-dragging");
      window.removeEventListener("selectstart", handleSelectStart);
      window.removeEventListener("touchmove", handleTouchMove);
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerCancel);
      window.removeEventListener("blur", handleWindowBlur);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [Boolean(dragSession), containerRef]);

  function startPointerDrag(
    e: ReactPointerEvent<HTMLElement>,
    taskId: string,
    title: string,
  ) {
    if (!enabled || orderedIdsRef.current.length < 2) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest(DRAG_IGNORE_SELECTOR)) return;

    e.stopPropagation();

    const isTouchLike = e.pointerType === "touch" || e.pointerType === "pen";
    const fromHandle = Boolean(targetEl?.closest(DRAG_HANDLE_SELECTOR));
    const rowEl =
      e.currentTarget.closest<HTMLElement>("[data-reorder-task-id]") ?? e.currentTarget;

    if (!isTouchLike || fromHandle) {
      window.getSelection()?.removeAllRanges();
    }

    const rect = rowEl.getBoundingClientRect();
    sourceElementRef.current = rowEl;
    isTouchInteractionRef.current = isTouchLike;
    dragFromHandleRef.current = fromHandle;
    holdReadyRef.current = !isTouchLike || fromHandle;

    const next: ListDragSession = {
      taskId,
      title,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
      width: rect.width,
      height: rect.height,
      x: e.clientX,
      y: e.clientY,
      active: false,
    };
    dragSessionRef.current = next;
    setDragSession(next);
  }

  return {
    dragSession,
    dropTarget,
    suppressClickRef,
    startPointerDrag,
  };
}

