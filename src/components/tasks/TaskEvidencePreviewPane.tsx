import { useEffect, useRef, useState } from "react";
import type { Evidence, EvidenceContent } from "../../lib/tauri";
import { formatBytes, formatDayHeading } from "../../lib/format";
import { useI18n, type CalendarSystem } from "../../lib/i18n";
import {
  AlertIcon,
  CalendarCheckIcon,
  CheckCircleIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileTextIcon,
  LinkIcon,
  MinusIcon,
  PaperclipIcon,
  PlusIcon,
  RotateCcwIcon,
} from "../shared/Icons";

export interface TaskEvidencePreviewPaneProps {
  previewLoading: boolean;
  previewError: string | null;
  previewContent: EvidenceContent | null;
  selectedItem?: Evidence | null;
  parsedDomain: string | null;
  copied: boolean;
  onCopy: (text: string) => void;
  onDownload: (content: EvidenceContent) => void;
  locale: string;
  calendarSystem: CalendarSystem;
}

export function TaskEvidencePreviewPane({
  previewLoading,
  previewError,
  previewContent,
  selectedItem,
  parsedDomain,
  copied,
  onCopy,
  onDownload,
  locale,
  calendarSystem,
}: TaskEvidencePreviewPaneProps) {
  const { t } = useI18n();
  const [imageZoom, setImageZoom] = useState(1);
  const [imagePan, setImagePan] = useState({ x: 0, y: 0 });
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const gestureRef = useRef<{
    startDistance: number;
    startZoom: number;
    startX: number;
    startY: number;
    startPan: { x: number; y: number };
  } | null>(null);

  useEffect(() => {
    setImageZoom(1);
    setImagePan({ x: 0, y: 0 });
    pointersRef.current.clear();
    gestureRef.current = null;
  }, [previewContent?.id]);

  function clampPan(value: number, zoom = imageZoom) {
    const max = Math.max(0, (zoom - 1) * 280);
    return Math.max(-max, Math.min(max, value));
  }

  function setZoom(nextZoom: number) {
    const next = Math.max(1, Math.min(4, nextZoom));
    setImageZoom(next);
    setImagePan((current) => ({
      x: clampPan(current.x, next),
      y: clampPan(current.y, next),
    }));
  }

  function resetImageView() {
    setImageZoom(1);
    setImagePan({ x: 0, y: 0 });
  }

  function pointerDistance() {
    const [first, second] = Array.from(pointersRef.current.values());
    if (!first || !second) return 0;
    return Math.hypot(second.x - first.x, second.y - first.y);
  }

  function handleImagePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    event.currentTarget.setPointerCapture(event.pointerId);
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointersRef.current.size === 2) {
      gestureRef.current = {
        startDistance: pointerDistance(),
        startZoom: imageZoom,
        startX: event.clientX,
        startY: event.clientY,
        startPan: imagePan,
      };
    } else {
      gestureRef.current = {
        startDistance: 0,
        startZoom: imageZoom,
        startX: event.clientX,
        startY: event.clientY,
        startPan: imagePan,
      };
    }
  }

  function handleImagePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (!pointersRef.current.has(event.pointerId)) return;
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const gesture = gestureRef.current;
    if (!gesture) return;
    if (pointersRef.current.size === 2 && gesture.startDistance > 0) {
      setZoom(gesture.startZoom * (pointerDistance() / gesture.startDistance));
      return;
    }
    if (imageZoom <= 1) return;
    setImagePan({
      x: clampPan(gesture.startPan.x + event.clientX - gesture.startX),
      y: clampPan(gesture.startPan.y + event.clientY - gesture.startY),
    });
  }

  function handleImagePointerUp(event: React.PointerEvent<HTMLDivElement>) {
    pointersRef.current.delete(event.pointerId);
    if (pointersRef.current.size === 0) gestureRef.current = null;
  }

  if (previewLoading) {
    return (
      <section className="evidence-preview-pane">
        <div className="evidence-preview-loading">
          <span className="loading-spinner" aria-hidden="true" />
          <span>{t(($) => $.evidence.loadingPreview)}</span>
        </div>
      </section>
    );
  }

  if (previewError) {
    return (
      <section className="evidence-preview-pane">
        <div className="evidence-preview-error">
          <AlertIcon size={22} />
          <span>{t(($) => $.evidence.errorLoading)}{previewError}</span>
        </div>
      </section>
    );
  }

  if (!previewContent) {
    return (
      <section className="evidence-preview-pane">
        <div className="evidence-preview-placeholder">
          <PaperclipIcon size={28} />
          <span>{t(($) => $.evidence.selectPlaceholder)}</span>
        </div>
      </section>
    );
  }

  const isImage = previewContent.mimeType?.startsWith("image/");
  const isPdf = previewContent.mimeType === "application/pdf";
  const createdDateKey = selectedItem?.createdAt ? selectedItem.createdAt.slice(0, 10) : "";

  return (
    <section className="evidence-preview-pane">
      <div className="evidence-preview-content">
        {/* Preview Top Toolbar */}
        <div className="evidence-preview-top-bar">
          <div className="evidence-preview-titles">
            <h4>{previewContent.title || previewContent.originalName}</h4>
            <div className="evidence-preview-tags">
              <span className="pill pill-subtle">
                {previewContent.evidenceKind === "file"
                  ? t(($) => $.evidence.modeFile)
                  : previewContent.evidenceKind === "link"
                    ? t(($) => $.evidence.modeLink)
                    : t(($) => $.evidence.modeText)}
              </span>
              {previewContent.mimeType && (
                <span className="pill pill-subtle">{previewContent.mimeType}</span>
              )}
              {previewContent.evidenceKind === "file" && (
                <span
                  className={`pill ${
                    previewContent.verified ? "pill-success" : "badge-critical"
                  }`}
                >
                  {previewContent.verified ? (
                    <CheckCircleIcon size={12} />
                  ) : (
                    <AlertIcon size={12} />
                  )}
                  <span>
                    {previewContent.verified ? t(($) => $.evidence.verifiedSha) : t(($) => $.evidence.hashMismatch)}
                  </span>
                </span>
              )}
            </div>
          </div>

          <div className="evidence-preview-actions">
            {previewContent.evidenceKind === "file" && previewContent.contentBase64 && (
              <button
                type="button"
                className="btn-sm btn-primary"
                onClick={() => onDownload(previewContent)}
                title={t(($) => $.evidence.downloadFileTooltip)}
              >
                <DownloadIcon size={14} />
                <span>{t(($) => $.evidence.downloadFile)}</span>
              </button>
            )}

            {previewContent.evidenceKind === "link" && previewContent.url && (
              <>
                <button
                  type="button"
                  className="btn-sm btn-ghost"
                  onClick={() => onCopy(previewContent.url || "")}
                  title={t(($) => $.evidence.copyUrlTooltip)}
                >
                  {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
                  <span>{copied ? t(($) => $.common.copied) : t(($) => $.evidence.copyLink)}</span>
                </button>
                <a
                  href={previewContent.url}
                  target="_blank"
                  rel="noreferrer"
                  className="btn-sm btn-primary"
                  style={{ textDecoration: "none" }}
                >
                  <ExternalLinkIcon size={14} />
                  <span>{t(($) => $.common.openInBrowser)}</span>
                </a>
              </>
            )}

            {previewContent.evidenceKind === "text" && previewContent.textPreview && (
              <button
                type="button"
                className="btn-sm btn-ghost"
                onClick={() => onCopy(previewContent.textPreview || "")}
                title={t(($) => $.evidence.copyText)}
              >
                {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
                <span>{copied ? t(($) => $.common.copied) : t(($) => $.evidence.copyText)}</span>
              </button>
            )}
          </div>
        </div>

        {/* Preview Display Body */}
        <div className="evidence-render-viewport">
          {previewContent.evidenceKind === "link" && previewContent.url ? (
            <div className="evidence-link-display-card">
              <div className="link-card-header">
                <div className="link-card-icon" aria-hidden="true">
                  <LinkIcon size={26} />
                </div>
                <div className="link-card-meta">
                  {parsedDomain && <span className="link-domain-pill">{parsedDomain}</span>}
                  <strong className="link-title">{previewContent.title || t(($) => $.evidence.modeLink)}</strong>
                </div>
              </div>

              <div className="link-url-box">
                <a
                  href={previewContent.url}
                  target="_blank"
                  rel="noreferrer"
                  className="link-url-text"
                  dir="ltr"
                >
                  {previewContent.url}
                </a>
              </div>
            </div>
          ) : previewContent.evidenceKind === "file" ? (
            <div className="evidence-file-display-box">
              {isImage && previewContent.contentBase64 ? (
                <div className="evidence-image-preview-shell">
                  <div className="evidence-image-toolbar" role="toolbar" aria-label={t(($) => $.evidence.imageControls)}>
                    <button
                      type="button"
                      className="btn-icon evidence-image-control"
                      onClick={() => setZoom(imageZoom - 0.25)}
                      disabled={imageZoom <= 1}
                      aria-label={t(($) => $.evidence.zoomOut)}
                      title={t(($) => $.evidence.zoomOut)}
                    >
                      <MinusIcon size={15} />
                    </button>
                    <label className="evidence-image-zoom-label">
                      <span>{t(($) => $.evidence.zoomLabel)}</span>
                      <input
                        type="range"
                        min="1"
                        max="4"
                        step="0.25"
                        value={imageZoom}
                        onChange={(event) => setZoom(Number(event.target.value))}
                        aria-label={t(($) => $.evidence.zoomLabel)}
                      />
                      <output>{Math.round(imageZoom * 100)}%</output>
                    </label>
                    <button
                      type="button"
                      className="btn-icon evidence-image-control"
                      onClick={() => setZoom(imageZoom + 0.25)}
                      disabled={imageZoom >= 4}
                      aria-label={t(($) => $.evidence.zoomIn)}
                      title={t(($) => $.evidence.zoomIn)}
                    >
                      <PlusIcon size={15} />
                    </button>
                    <button
                      type="button"
                      className="btn-icon evidence-image-control"
                      onClick={resetImageView}
                      aria-label={t(($) => $.evidence.resetZoom)}
                      title={t(($) => $.evidence.resetZoom)}
                    >
                      <RotateCcwIcon size={14} />
                    </button>
                  </div>
                  <div
                    className={`evidence-image-container ${imageZoom > 1 ? "is-zoomed" : ""}`}
                    onPointerDown={handleImagePointerDown}
                    onPointerMove={handleImagePointerMove}
                    onPointerUp={handleImagePointerUp}
                    onPointerCancel={handleImagePointerUp}
                    onWheel={(event) => {
                      event.preventDefault();
                      setZoom(imageZoom + (event.deltaY < 0 ? 0.25 : -0.25));
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "+" || event.key === "=") {
                        event.preventDefault();
                        setZoom(imageZoom + 0.25);
                      } else if (event.key === "-") {
                        event.preventDefault();
                        setZoom(imageZoom - 0.25);
                      } else if (event.key === "0") {
                        event.preventDefault();
                        resetImageView();
                      }
                    }}
                    tabIndex={0}
                    role="application"
                    aria-label={t(($) => $.evidence.imageInstructions)}
                  >
                  <img
                    src={`data:${previewContent.mimeType || "image/png"};base64,${previewContent.contentBase64}`}
                    alt={previewContent.title || previewContent.originalName || t(($) => $.evidence.modeFile)}
                    className="evidence-render-img"
                    draggable={false}
                    style={{
                      transform: `translate3d(${imagePan.x}px, ${imagePan.y}px, 0) scale(${imageZoom})`,
                    }}
                  />
                  </div>
                  <p className="evidence-image-hint">{t(($) => $.evidence.imageInstructions)}</p>
                </div>
              ) : isPdf && previewContent.contentBase64 ? (
                <iframe
                  title={t(($) => $.evidence.pdfPreviewTitle)}
                  src={`data:application/pdf;base64,${previewContent.contentBase64}`}
                  className="evidence-pdf-frame"
                />
              ) : (
                <div className="evidence-generic-file-view">
                  <div className="generic-file-icon">
                    <FileTextIcon size={44} />
                  </div>
                  <strong>{previewContent.originalName || t(($) => $.evidence.modeFile)}</strong>
                  {selectedItem?.sizeBytes !== undefined && (
                    <span className="muted">{formatBytes(selectedItem.sizeBytes)}</span>
                  )}
                  {previewContent.contentBase64 && (
                    <button
                      type="button"
                      className="btn-primary btn-sm"
                      onClick={() => onDownload(previewContent)}
                      style={{ marginTop: "0.75rem" }}
                    >
                      <DownloadIcon size={14} />
                      <span>{t(($) => $.evidence.downloadFile)}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="evidence-text-display-box">
              <pre className="evidence-text-pre">{previewContent.textPreview || t(($) => $.evidence.emptyText)}</pre>
            </div>
          )}
        </div>

        {/* Footer info bar */}
        {(createdDateKey || previewContent.sha256) && (
          <div className="evidence-preview-footer">
            {createdDateKey && (
              <div className="evidence-footer-meta-item">
                <span className="evidence-footer-icon" aria-hidden="true">
                  <CalendarCheckIcon size={15} />
                </span>
                <span className="evidence-footer-meta-copy">
                  <span className="evidence-footer-label">{t(($) => $.evidence.recordedOnLabel)}</span>
                  <strong>{formatDayHeading(createdDateKey, locale, calendarSystem)}</strong>
                </span>
              </div>
            )}
            {previewContent.sha256 && (
              <div className="evidence-footer-meta-item evidence-footer-hash">
                <span className="evidence-footer-icon" aria-hidden="true">
                  {previewContent.verified ? <CheckCircleIcon size={15} /> : <AlertIcon size={15} />}
                </span>
                <span className="evidence-footer-meta-copy">
                  <span className="evidence-footer-label">{t(($) => $.evidence.hashLabel)}</span>
                  <code title={previewContent.sha256}>{previewContent.sha256}</code>
                </span>
                <button
                  type="button"
                  className="evidence-footer-copy"
                  onClick={() => onCopy(previewContent.sha256 || "")}
                  aria-label={t(($) => $.evidence.copyHash)}
                  title={t(($) => $.evidence.copyHash)}
                >
                  {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
