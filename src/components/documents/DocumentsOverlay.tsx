import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useI18n } from "../../lib/i18n";
import { XIcon } from "../shared/Icons";
import { DocumentsView, type DocumentsViewProps } from "./DocumentsView";

const FOCUSABLE = "button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex='0']";

/** The file manager in a layer above the current screen, which stays as it was. */
export function DocumentsOverlay({ onClose, ...view }: DocumentsViewProps & { onClose: () => void }) {
  const { t } = useI18n();
  const panelRef = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();
    // Capture: the screen behind must not react to keys meant for this layer.
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (document.querySelector(".docs-menu, .docs-drag-ghost, .docs-search-pop") || panelRef.current?.querySelector("[aria-modal='true'], [role='menu']")) return;
      event.preventDefault();
      event.stopPropagation();
      close.current();
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      previous?.focus?.();
    };
  }, []);

  function trapFocus(event: ReactKeyboardEvent) {
    if (event.key !== "Tab") return;
    const stops = [...(panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((element) => element.offsetParent !== null);
    const edge = event.shiftKey ? stops[0] : stops[stops.length - 1];
    if (document.activeElement !== edge && !(event.shiftKey && document.activeElement === panelRef.current)) return;
    event.preventDefault();
    (event.shiftKey ? stops[stops.length - 1] : stops[0])?.focus();
  }

  return (
    <div className="docs-overlay">
      <div className="docs-overlay-scrim" onClick={onClose} aria-hidden="true" />
      <div ref={panelRef} className="docs-overlay-panel" role="dialog" aria-modal="true" aria-label={t(($) => $.documents.pageTitle)} tabIndex={-1} onKeyDown={trapFocus}>
        <button type="button" className="tm-icon-btn docs-overlay-close" onClick={onClose} aria-label={t(($) => $.common.close)} title={t(($) => $.common.close)}>
          <XIcon size={17} />
        </button>
        <DocumentsView {...view} />
      </div>
    </div>
  );
}
