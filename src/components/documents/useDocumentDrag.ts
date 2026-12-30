import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { canDrop, DROP_TARGET_ATTR, fileDragPoint, parseDropTarget, type DragPayload, type DropTarget } from "../../lib/documentsDrag";
import { isMacPlatform } from "../../lib/format";
import type { DocumentFolder } from "../../lib/tauri/documents";

/** Mouse and pen drags start after this many pixels of movement. */
const DRAG_THRESHOLD = 5;
/** Touch drags start after a still press this long, so swipes keep scrolling. */
const LONG_PRESS_MS = 400;
const TOUCH_SLOP = 8;

function targetAt(x: number, y: number): { key: string; target: DropTarget } | null {
  const element = document.elementFromPoint(x, y)?.closest(`[${DROP_TARGET_ATTR}]`);
  const key = element?.getAttribute(DROP_TARGET_ATTR) ?? null;
  const target = parseDropTarget(key);
  return key && target ? { key, target } : null;
}

function copyHeld(event: { altKey: boolean; ctrlKey: boolean }): boolean {
  return isMacPlatform() ? event.altKey : event.ctrlKey || event.altKey;
}

/** Stops the click that follows a drag from also selecting or opening. */
function swallowNextClick() {
  const swallow = (event: MouseEvent) => {
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener("click", swallow, { capture: true, once: true });
  window.setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
}

type DocumentDragOptions = {
  enabled: boolean;
  folders: DocumentFolder[];
  /** Text of the label that follows the pointer. */
  label: (payload: DragPayload, copy: boolean) => string;
  onDrop: (payload: DragPayload, target: DropTarget, copy: boolean) => void;
};

/**
 * Dragging documents and folders onto folders inside the library, built on
 * pointer events rather than HTML5 drag and drop: the native layer keeps
 * file drops from the computer (`dragDropEnabled`), which makes in-page HTML5
 * drags unreliable, and pointer events also work with touch. Drop targets
 * carry `data-drop-target`; Escape cancels. Holding Option (Ctrl outside
 * macOS) copies instead of moving, also when pressed mid-drag.
 */
export function useDocumentDrag({ enabled, folders, label, onDrop }: DocumentDragOptions) {
  const [dragging, setDragging] = useState<DragPayload | null>(null);
  const [overKey, setOverKey] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const latest = useRef({ folders, label, onDrop });
  latest.current = { folders, label, onDrop };
  const stopRef = useRef<(() => void) | null>(null);

  useEffect(() => () => stopRef.current?.(), []);
  useEffect(() => {
    if (!enabled) stopRef.current?.();
  }, [enabled]);

  const begin = useCallback(
    (event: ReactPointerEvent, getPayload: () => DragPayload | null) => {
      if (!enabled || event.button !== 0 || !event.isPrimary) return;
      stopRef.current?.();
      const pointerId = event.pointerId;
      const touch = event.pointerType === "touch";
      const startX = event.clientX;
      const startY = event.clientY;
      let payload: DragPayload | null = null;
      let ghost: HTMLDivElement | null = null;
      let currentKey: string | null = null;
      let copy = false;
      let lastX = startX;
      let lastY = startY;
      let timer: number | undefined;

      const setCopy = (held: boolean) => {
        const next = payload?.kind === "archive" || held;
        if (next === copy) return;
        copy = next;
        setCopying(next);
        if (ghost && payload) {
          ghost.classList.toggle("is-copy", next);
          ghost.textContent = latest.current.label(payload, next);
        }
      };

      const place = (x: number, y: number) => {
        lastX = x;
        lastY = y;
        if (ghost) ghost.style.transform = `translate(${x + 14}px, ${y + 14}px)`;
        const hit = targetAt(x, y);
        const valid = hit && payload && canDrop(payload, hit.target, latest.current.folders, copy) ? hit : null;
        const key = valid?.key ?? null;
        if (key !== currentKey) {
          currentKey = key;
          setOverKey(key);
        }
        return valid?.target ?? null;
      };

      const activate = (x: number, y: number) => {
        payload = getPayload();
        if (!payload) {
          stop();
          return;
        }
        setDragging(payload);
        ghost = document.createElement("div");
        ghost.className = "docs-drag-ghost";
        ghost.setAttribute("aria-hidden", "true");
        ghost.textContent = latest.current.label(payload, false);
        document.body.appendChild(ghost);
        document.body.classList.add("docs-dragging");
        place(x, y);
      };

      const move = (e: PointerEvent) => {
        if (e.pointerId !== pointerId) return;
        if (!payload) {
          const distance = Math.hypot(e.clientX - startX, e.clientY - startY);
          if (touch) {
            if (distance > TOUCH_SLOP) stop();
            return;
          }
          if (distance < DRAG_THRESHOLD) return;
          activate(e.clientX, e.clientY);
          setCopy(copyHeld(e));
          return;
        }
        setCopy(copyHeld(e));
        place(e.clientX, e.clientY);
      };

      const up = (e: PointerEvent) => {
        if (e.pointerId !== pointerId) return;
        const dropped = payload;
        if (dropped && !touch) setCopy(copyHeld(e));
        const target = dropped ? place(e.clientX, e.clientY) : null;
        const asCopy = copy;
        if (dropped) swallowNextClick();
        stop();
        if (dropped && target) latest.current.onDrop(dropped, target, asCopy);
      };

      const key = (e: KeyboardEvent) => {
        if (e.key !== "Escape" || !payload) return;
        e.preventDefault();
        e.stopPropagation();
        stop();
      };

      const modifier = (e: KeyboardEvent) => {
        if (!payload || (e.key !== "Alt" && e.key !== "Control")) return;
        e.preventDefault();
        setCopy(copyHeld(e));
        place(lastX, lastY);
      };

      // Once a touch drag is on, the finger moves the item, not the page.
      const touchMove = (e: TouchEvent) => {
        if (payload && e.cancelable) e.preventDefault();
      };

      function stop() {
        window.clearTimeout(timer);
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", stop);
        window.removeEventListener("keydown", key, { capture: true });
        window.removeEventListener("keydown", modifier);
        window.removeEventListener("keyup", modifier);
        window.removeEventListener("touchmove", touchMove);
        ghost?.remove();
        ghost = null;
        if (payload) {
          document.body.classList.remove("docs-dragging");
          setDragging(null);
          setOverKey(null);
          setCopying(false);
        }
        payload = null;
        stopRef.current = null;
      }

      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", stop);
      window.addEventListener("keydown", key, { capture: true });
      window.addEventListener("keydown", modifier);
      window.addEventListener("keyup", modifier);
      window.addEventListener("touchmove", touchMove, { passive: false });
      if (touch) {
        timer = window.setTimeout(() => {
          activate(startX, startY);
          setCopy(false);
        }, LONG_PRESS_MS);
      }
      stopRef.current = stop;
    },
    [enabled],
  );

  /** Pointer handler for a draggable element; `getPayload` runs when the drag starts. */
  const dragSource = useCallback(
    (getPayload: () => DragPayload | null) => ({
      onPointerDown: (event: ReactPointerEvent) => begin(event, getPayload),
    }),
    [begin],
  );

  return { dragging, overKey, copying, dragSource };
}

type FileDropOptions = {
  enabled: boolean;
  /** Only drops over this element count; elsewhere in the window they are ignored. */
  containerRef: RefObject<HTMLElement | null>;
  /** Paths dropped from the computer, with the drop target under the cursor (if any). */
  onDrop: (paths: string[], target: DropTarget | null) => void;
};

/**
 * Files and folders dragged in from Finder or Explorer. The native layer
 * reports their paths and position; the target under the cursor is found the same way as for in-app drags.
 */
export function useFileDrop({ enabled, containerRef, onDrop }: FileDropOptions) {
  const [active, setActive] = useState(false);
  const [overKey, setOverKey] = useState<string | null>(null);
  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;

  useEffect(() => {
    if (!enabled || typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    // "over" events carry no paths; remember whether "enter" had any.
    let hasPaths = false;
    /** Whether the point is over the library, and the drop target there. */
    const resolve = (position: { x: number; y: number }) => {
      const point = fileDragPoint(position, window.devicePixelRatio, /Windows/i.test(navigator.userAgent));
      const element = document.elementFromPoint(point.x, point.y);
      const inside = Boolean(element && containerRef.current?.contains(element));
      const hit = inside ? targetAt(point.x, point.y) : null;
      setOverKey(hit?.key ?? null);
      return { inside, target: hit?.target ?? null };
    };
    getCurrentWebview()
      .onDragDropEvent((event) => {
        const drag = event.payload;
        if (drag.type === "enter") {
          hasPaths = drag.paths.length > 0;
          setActive(hasPaths && resolve(drag.position).inside);
        } else if (drag.type === "over") {
          setActive(hasPaths && resolve(drag.position).inside);
        } else if (drag.type === "drop") {
          const { inside, target } = resolve(drag.position);
          setActive(false);
          setOverKey(null);
          if (inside && drag.paths.length > 0) onDropRef.current(drag.paths, target);
        } else {
          setActive(false);
          setOverKey(null);
        }
      })
      .then((stop) => {
        // React may clean up (StrictMode) before the listener resolves.
        if (cancelled) stop();
        else unlisten = stop;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      unlisten?.();
      setActive(false);
      setOverKey(null);
    };
  }, [enabled, containerRef]);

  return { active, overKey };
}
