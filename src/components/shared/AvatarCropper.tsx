import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useI18n } from "../../lib/i18n";
import { optimizeAvatarCrop, type AvatarCrop } from "../../lib/avatar";
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, ChevronUpIcon, XIcon } from "./Icons";

const VIEWPORT_SIZE = 280;
const MAX_ZOOM = 3;
const MIN_ZOOM = 1;

type AvatarCropperProps = {
  source: string;
  onCancel: () => void;
  onApply: (optimizedImage: string) => void;
};

type Point = { x: number; y: number };

export function AvatarCropper({ source, onCancel, onApply }: AvatarCropperProps) {
  const { t } = useI18n();
  const imageRef = useRef<HTMLImageElement | null>(null);
  const [imageReady, setImageReady] = useState(false);
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 });
  const [dragStart, setDragStart] = useState<Point | null>(null);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setImageReady(false);
    setZoom(MIN_ZOOM);
    setOffset({ x: 0, y: 0 });
    setError(null);
  }, [source]);

  useEffect(() => {
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") onCancel();
    }
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [onCancel]);

  const image = imageRef.current;
  const baseScale = useMemo(() => {
    if (!image?.naturalWidth || !image.naturalHeight) return 1;
    return Math.max(VIEWPORT_SIZE / image.naturalWidth, VIEWPORT_SIZE / image.naturalHeight);
  }, [imageReady, image]);

  const scale = baseScale * zoom;
  const renderedWidth = (image?.naturalWidth ?? VIEWPORT_SIZE) * scale;
  const renderedHeight = (image?.naturalHeight ?? VIEWPORT_SIZE) * scale;

  function clampOffset(next: Point): Point {
    const maxX = Math.max(0, (renderedWidth - VIEWPORT_SIZE) / 2);
    const maxY = Math.max(0, (renderedHeight - VIEWPORT_SIZE) / 2);
    return {
      x: Math.min(maxX, Math.max(-maxX, next.x)),
      y: Math.min(maxY, Math.max(-maxY, next.y)),
    };
  }

  function moveBy(delta: Point) {
    setOffset((current) => clampOffset({ x: current.x + delta.x, y: current.y + delta.y }));
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!imageReady) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragStart({ x: event.clientX - offset.x, y: event.clientY - offset.y });
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!dragStart) return;
    setOffset(
      clampOffset({
        x: event.clientX - dragStart.x,
        y: event.clientY - dragStart.y,
      }),
    );
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDragStart(null);
  }

  function handleViewportKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const amount = event.shiftKey ? 16 : 8;
    if (event.key === "ArrowUp") {
      event.preventDefault();
      moveBy({ x: 0, y: -amount });
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      moveBy({ x: 0, y: amount });
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      moveBy({ x: -amount, y: 0 });
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      moveBy({ x: amount, y: 0 });
    }
  }

  function resetCrop() {
    setZoom(MIN_ZOOM);
    setOffset({ x: 0, y: 0 });
  }

  function applyCrop() {
    if (!image || !imageReady) return;
    setProcessing(true);
    setError(null);
    try {
      const renderedLeft = (VIEWPORT_SIZE - renderedWidth) / 2 + offset.x;
      const renderedTop = (VIEWPORT_SIZE - renderedHeight) / 2 + offset.y;
      const cropSize = VIEWPORT_SIZE / scale;
      const crop: AvatarCrop = {
        sourceX: Math.max(0, Math.min(image.naturalWidth - cropSize, -renderedLeft / scale)),
        sourceY: Math.max(0, Math.min(image.naturalHeight - cropSize, -renderedTop / scale)),
        sourceSize: Math.min(cropSize, image.naturalWidth, image.naturalHeight),
      };
      onApply(optimizeAvatarCrop(image, crop));
    } catch {
      setError(t(($) => $.avatarCropper.invalidImage));
      setProcessing(false);
    }
  }

  return (
    <div
      className="avatar-cropper-backdrop"
      role="presentation"
      onClick={(event) => {
        event.stopPropagation();
        onCancel();
      }}
    >
      <section
        className="avatar-cropper-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="avatar-cropper-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="avatar-cropper-header">
          <div>
            <p className="eyebrow">{t(($) => $.nav.team)}</p>
            <h3 id="avatar-cropper-title">{t(($) => $.avatarCropper.title)}</h3>
          </div>
          <button type="button" className="modal-close-btn" onClick={onCancel} aria-label={t(($) => $.avatarCropper.cancel)}>
            <XIcon size={16} />
          </button>
        </div>

        <div className="avatar-cropper-body">
          <p className="avatar-cropper-instructions">{t(($) => $.avatarCropper.instructions)}</p>
          <div
            className={`avatar-cropper-viewport ${dragStart ? "is-dragging" : ""}`}
            tabIndex={0}
            role="region"
            aria-label={t(($) => $.avatarCropper.instructions)}
            onKeyDown={handleViewportKeyDown}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          >
            <img
              ref={imageRef}
              src={source}
              alt=""
              className="avatar-cropper-image"
              onLoad={() => setImageReady(true)}
              onError={() => setError(t(($) => $.avatarCropper.invalidImage))}
              style={{
                width: renderedWidth,
                height: renderedHeight,
                transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px))`,
              }}
            />
            <span className="avatar-cropper-grid" aria-hidden="true" />
          </div>

          <div className="avatar-cropper-controls">
            <label className="avatar-cropper-zoom">
              <span>{t(($) => $.avatarCropper.zoomLabel)}</span>
              <input
                type="range"
                min={MIN_ZOOM}
                max={MAX_ZOOM}
                step="0.05"
                value={zoom}
                onChange={(event) => setZoom(Number(event.target.value))}
                aria-label={t(($) => $.avatarCropper.zoomLabel)}
              />
              <output>{zoom.toFixed(2)}×</output>
            </label>
            <div className="avatar-cropper-nudge" aria-label={t(($) => $.avatarCropper.instructions)}>
              <button type="button" className="icon-btn" onClick={() => moveBy({ x: 0, y: -8 })} aria-label={t(($) => $.avatarCropper.moveUp)}>
                <ChevronUpIcon size={15} />
              </button>
              <button type="button" className="icon-btn" onClick={() => moveBy({ x: 0, y: 8 })} aria-label={t(($) => $.avatarCropper.moveDown)}>
                <ChevronDownIcon size={15} />
              </button>
              <button type="button" className="icon-btn" onClick={() => moveBy({ x: -8, y: 0 })} aria-label={t(($) => $.avatarCropper.moveLeft)}>
                <ChevronLeftIcon size={15} />
              </button>
              <button type="button" className="icon-btn" onClick={() => moveBy({ x: 8, y: 0 })} aria-label={t(($) => $.avatarCropper.moveRight)}>
                <ChevronRightIcon size={15} />
              </button>
            </div>
          </div>

          {error && <p className="error">{error}</p>}
        </div>

        <div className="avatar-cropper-footer">
          <button type="button" className="btn-ghost" onClick={resetCrop} disabled={processing}>
            {t(($) => $.avatarCropper.reset)}
          </button>
          <div className="avatar-cropper-footer-actions">
            <button type="button" className="btn-ghost" onClick={onCancel} disabled={processing}>
              {t(($) => $.avatarCropper.cancel)}
            </button>
            <button type="button" className="btn-primary" onClick={applyCrop} disabled={!imageReady || processing}>
              {processing ? t(($) => $.avatarCropper.processing) : t(($) => $.avatarCropper.apply)}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
