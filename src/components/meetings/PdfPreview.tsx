import { useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { printWebview } from "../../lib/tauri";
import { useI18n } from "../../lib/i18n";
import { isMacDesktopApp } from "../../lib/platform";
import { AlertCircleIcon, DownloadIcon, PrinterIcon, XIcon } from "../shared/Icons";

type Props = {
  title: string;
  /** Page images as base64 PNG; null while rendering. */
  pages: string[] | null;
  error: string | null;
  saving: boolean;
  onSave: () => void;
  onClose: () => void;
};

/**
 * Shows the rendered PDF pages before saving. It sits directly under <body>,
 * so printing hides the rest of the app and prints exactly these pages.
 */
export function PdfPreview({ title, pages, error, saving, onSave, onClose }: Props) {
  const { t } = useI18n();
  const v = ($: Parameters<Parameters<typeof t>[0]>[0]) => $.meetingsPage.postMortem.preview;
  const closeRef = useRef<HTMLButtonElement>(null);
  const macOverlay = useMemo(isMacDesktopApp, []);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const ready = pages !== null && pages.length > 0;

  return createPortal(
    // React bubbles portal events through the editor; keep them from closing it.
    <div
      className="pdf-preview"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pdf-preview-title"
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      {/* On macOS the bar is also the window title bar: keep clear of the window buttons. */}
      <div className={`pdf-preview-bar ${macOverlay ? "is-mac-overlay" : ""}`} data-tauri-drag-region>
        <div className="pdf-preview-heading">
          <p className="eyebrow">{t(($) => v($).kicker)}</p>
          <h3 id="pdf-preview-title" dir="auto">
            {title}
          </h3>
          {ready && <span className="muted">{t(($) => v($).pages, { count: pages.length })}</span>}
        </div>
        <div className="pdf-preview-actions">
          <button type="button" className="sx-btn" disabled={!ready} onClick={() => void printWebview()}>
            <PrinterIcon size={14} />
            <span>{t(($) => v($).print)}</span>
          </button>
          <button type="button" className="sx-btn is-primary" disabled={!ready || saving} onClick={onSave}>
            <DownloadIcon size={14} />
            <span>{saving ? t(($) => v($).saving) : t(($) => v($).save)}</span>
          </button>
          <button ref={closeRef} type="button" className="modal-close-btn" onClick={onClose} aria-label={t(($) => $.common.close)}>
            <XIcon size={16} />
          </button>
        </div>
      </div>
      <div className="pdf-preview-body">
        {error ? (
          <p className="sx-msg is-error" role="alert">
            <AlertCircleIcon size={15} />
            <span>{error}</span>
          </p>
        ) : !pages ? (
          <p className="pdf-preview-status muted" role="status">
            {t(($) => v($).rendering)}
          </p>
        ) : (
          <div className="pdf-preview-pages">
            {pages.map((page, index) => (
              <img
                key={index}
                className="pdf-preview-page"
                src={`data:image/png;base64,${page}`}
                alt={t(($) => v($).pageAlt, { page: index + 1, count: pages.length })}
              />
            ))}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
