import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

export type MenuEntry =
  | { id: string; label: string; icon: ReactNode; hint?: string; disabled?: boolean; danger?: boolean; onSelect: () => void }
  | "separator";

export type MenuState = { x: number; y: number; label: string; entries: MenuEntry[] };

/** Right-click menu of the file manager, kept inside the window. */
export function DocumentsMenu({ menu, onClose }: { menu: MenuState; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: menu.x, top: menu.y });

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const { width, height } = element.getBoundingClientRect();
    const rtl = document.documentElement.dir === "rtl";
    const left = rtl ? menu.x - width : menu.x;
    setPosition({
      left: Math.max(8, Math.min(left, window.innerWidth - width - 8)),
      top: Math.max(8, Math.min(menu.y, window.innerHeight - height - 8)),
    });
    const previous = document.activeElement as HTMLElement | null;
    element.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    return () => previous?.focus?.();
  }, [menu]);

  useEffect(() => {
    const down = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    // Capture, so Escape closes the menu and nothing behind it.
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", onClose);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  function onKeyDown(event: KeyboardEvent) {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(index + step + buttons.length) % buttons.length]?.focus();
  }

  return createPortal(
    <div ref={ref} className="docs-menu" role="menu" aria-label={menu.label} style={position} onKeyDown={onKeyDown} onContextMenu={(event) => event.preventDefault()}>
      {menu.entries.map((entry, index) =>
        entry === "separator" ? (
          <hr key={`separator-${index}`} />
        ) : (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            className={entry.danger ? "is-danger" : undefined}
            disabled={entry.disabled}
            onClick={() => {
              onClose();
              entry.onSelect();
            }}
          >
            {entry.icon}
            <span>{entry.label}</span>
            {entry.hint && <kbd>{entry.hint}</kbd>}
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}
