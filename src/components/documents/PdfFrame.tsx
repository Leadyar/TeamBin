import { useEffect, useRef } from "react";

/** How long after loading a focus change is the viewer's doing, not a click. */
const SETTLE_MS = 1500;

/**
 * PDF in the webview's own viewer. Chromium's viewer takes keyboard focus when
 * it loads, which would swallow the list's keys (Space, arrows, Escape), so
 * that first grab is undone. A later click into the PDF keeps focus there.
 */
export function PdfFrame({ title, base64 }: { title: string; base64: string }) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const settledAt = useRef(Infinity);

  useEffect(() => {
    let last = document.activeElement as HTMLElement | null;
    let timer = 0;
    settledAt.current = Infinity;
    const onFocusIn = (event: FocusEvent) => {
      if (event.target !== frameRef.current) last = event.target as HTMLElement;
    };
    // Focus is still moving during the blur event; look once it has settled.
    const onBlur = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (document.activeElement === frameRef.current && performance.now() < settledAt.current) last?.focus();
      });
    };
    document.addEventListener("focusin", onFocusIn);
    window.addEventListener("blur", onBlur);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("blur", onBlur);
    };
  }, [base64]);

  return (
    <iframe
      ref={frameRef}
      className="docs-preview-pdf"
      title={title}
      src={`data:application/pdf;base64,${base64}`}
      onLoad={() => {
        settledAt.current = performance.now() + SETTLE_MS;
      }}
    />
  );
}
