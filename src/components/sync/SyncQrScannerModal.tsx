import { useEffect, useRef, useState } from "react";
import jsQR from "jsqr";
import { CameraIcon, QrCodeIcon, RefreshIcon, SettingsIcon, XIcon } from "../shared";
import { useI18n } from "../../lib/i18n";
import { isAndroid } from "../../lib/platform";
import { openAppSettings } from "../../lib/tauri";

type SyncQrScannerModalProps = {
  onScan: (code: string) => void;
  onClose: () => void;
};

type CameraFailureKind =
  | "insecure_context"
  | "permission_denied"
  | "not_found"
  | "in_use"
  | "unknown";

async function acquireCameraStream(): Promise<MediaStream> {
  const candidates: MediaStreamConstraints[] = [
    {
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    },
    { video: { facingMode: "environment" }, audio: false },
    { video: true, audio: false },
  ];

  let lastError: unknown;
  for (const constraints of candidates) {
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      lastError = err;
      const name = err instanceof Error ? err.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
        throw err;
      }
    }
  }
  throw lastError;
}

function classifyCameraError(err: unknown): { kind: CameraFailureKind; detail: string | null } {
  if (!(err instanceof Error)) {
    return { kind: "unknown", detail: null };
  }
  const name = err.name || "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return { kind: "permission_denied", detail: name };
  }
  if (name === "SecurityError") {
    return { kind: "insecure_context", detail: name };
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return { kind: "not_found", detail: name };
  }
  if (name === "NotReadableError" || name === "TrackStartError" || name === "AbortError") {
    return { kind: "in_use", detail: name };
  }
  return { kind: "unknown", detail: name || err.message || null };
}

/** Modal that scans a `TPSYNC1:...` QR code using the device camera or a fallback photo. */
export function SyncQrScannerModal({ onScan, onClose }: SyncQrScannerModalProps) {
  const { t } = useI18n();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cameraCaptureInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scannedRef = useRef(false);
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  const [cameraState, setCameraState] = useState<"starting" | "active" | "unavailable">("starting");
  const [cameraFailure, setCameraFailure] = useState<{
    kind: CameraFailureKind;
    detail: string | null;
  } | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const isAndroidUa = isAndroid();

  useEffect(() => {
    let cancelled = false;
    let timerId: number | undefined;

    function stopStream() {
      if (timerId !== undefined) {
        window.clearInterval(timerId);
        timerId = undefined;
      }
      if (streamRef.current) {
        for (const track of streamRef.current.getTracks()) {
          track.stop();
        }
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
    }

    async function startCamera() {
      setCameraState("starting");
      setCameraFailure(null);

      if (!navigator.mediaDevices?.getUserMedia) {
        if (!cancelled) {
          setCameraState("unavailable");
          setCameraFailure({ kind: "insecure_context", detail: null });
        }
        return;
      }

      try {
        const stream = await acquireCameraStream();

        if (cancelled) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          if (video.readyState < 1) {
            await new Promise<void>((resolve) => {
              const onLoaded = () => {
                video.removeEventListener("loadedmetadata", onLoaded);
                resolve();
              };
              video.addEventListener("loadedmetadata", onLoaded, { once: true });
              window.setTimeout(resolve, 1200);
            });
          }
          await video.play().catch(() => {});
        }
        if (cancelled) {
          stopStream();
          return;
        }
        setCameraState("active");

        timerId = window.setInterval(() => {
          if (cancelled || scannedRef.current) return;
          const v = videoRef.current;
          const canvas = canvasRef.current;
          if (!v || !canvas || v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0) {
            return;
          }

          canvas.width = v.videoWidth;
          canvas.height = v.videoHeight;
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (!ctx) return;

          ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
            inversionAttempts: "attemptBoth",
          });

          if (decoded?.data?.trim()) {
            scannedRef.current = true;
            stopStream();
            onScanRef.current(decoded.data.trim());
          }
        }, 160);
      } catch (err) {
        if (!cancelled) {
          setCameraState("unavailable");
          setCameraFailure(classifyCameraError(err));
        }
      }
    }

    void startCamera();

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [retryToken]);

  async function handlePhotoSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setPhotoError(null);

    try {
      const bitmap = await createImageBitmap(file);
      const canvas = canvasRef.current ?? document.createElement("canvas");
      const maxDim = 1600;
      const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) {
        bitmap.close();
        return;
      }
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();

      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: "attemptBoth",
      });

      if (decoded?.data?.trim()) {
        scannedRef.current = true;
        onScanRef.current(decoded.data.trim());
      } else {
        setPhotoError(
          t(($) => $.sync.noValidQrCodeFound),
        );
      }
    } catch {
      setPhotoError(
        t(($) => $.sync.couldNotReadTheSelected),
      );
    }
  }

  const cameraErrorMessage = (() => {
    if (!cameraFailure) return null;
    if (cameraFailure.kind === "insecure_context") {
      return t(($) => $.sync.liveCameraAccessIsUnavailable);
    }
    if (cameraFailure.kind === "permission_denied") {
      return t(($) => $.sync.cameraPermissionWasDeniedEnable);
    }
    if (cameraFailure.kind === "not_found") {
      return t(($) => $.sync.noCameraDeviceWasFound);
    }
    if (cameraFailure.kind === "in_use") {
      return t(($) => $.sync.cameraCouldNotStartOr);
    }
    const suffix = cameraFailure.detail ? ` (${cameraFailure.detail})` : "";
    return t(($) => $.sync.cameraIsUnavailableYouCan, { suffix });
  })();

  const displayError = photoError ?? cameraErrorMessage;

  return (
    <div
      className="modal-backdrop sync-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t(($) => $.sync.scanSyncQrCode)}
    >
      <div className="sync-modal-panel sync-qr-scanner-modal">
        <div className="sync-modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: "0.55rem" }}>
            <QrCodeIcon size={20} />
            <div>
              <h2 style={{ margin: 0, fontSize: "1.05rem" }}>
                {t(($) => $.sync.scanDesktopQrCode)}
              </h2>
              <p className="muted" style={{ margin: "0.15rem 0 0", fontSize: "0.8rem" }}>
                {t(($) => $.sync.pointTheCameraAtThe)}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label={t(($) => $.common.close)}
          >
            <XIcon size={16} />
          </button>
        </div>

        <div className="sync-modal-body">
          <div className="sync-qr-viewport">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="sync-qr-video"
              style={{ display: cameraState === "unavailable" ? "none" : "block" }}
            />
            {cameraState === "active" && <div className="sync-qr-reticle" aria-hidden="true" />}
            {cameraState === "starting" && (
              <div className="sync-qr-viewport-msg">
                {t(($) => $.sync.startingCamera)}
              </div>
            )}
            {cameraState === "unavailable" && (
              <div className="sync-qr-viewport-msg">
                <CameraIcon size={28} />
                <span>
                  {t(($) => $.sync.liveCameraUnavailable)}
                </span>
              </div>
            )}
          </div>

          <canvas ref={canvasRef} style={{ display: "none" }} />

          {displayError && (
            <p className="error" style={{ margin: 0, fontSize: "0.82rem" }}>
              {displayError}
            </p>
          )}

          <input
            ref={cameraCaptureInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            style={{ display: "none" }}
            onChange={(e) => void handlePhotoSelected(e)}
          />
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*"
            style={{ display: "none" }}
            onChange={(e) => void handlePhotoSelected(e)}
          />
        </div>

        <div className="sync-modal-footer sync-qr-footer">
          {cameraState === "unavailable" && (
            <button
              type="button"
              className="secondary-btn"
              onClick={() => setRetryToken((n) => n + 1)}
            >
              <RefreshIcon size={15} />
              <span>{t(($) => $.sync.retryCamera)}</span>
            </button>
          )}
          {cameraState === "unavailable" &&
            cameraFailure?.kind === "permission_denied" &&
            isAndroidUa && (
              <button
                type="button"
                className="secondary-btn"
                onClick={() => void openAppSettings().catch(() => {})}
              >
                <SettingsIcon size={15} />
                <span>{t(($) => $.sync.appSettings)}</span>
              </button>
            )}
          <button
            type="button"
            className="secondary-btn"
            onClick={() => cameraCaptureInputRef.current?.click()}
          >
            <CameraIcon size={15} />
            <span>{t(($) => $.sync.takePhoto)}</span>
          </button>
          <button
            type="button"
            className="secondary-btn"
            onClick={() => galleryInputRef.current?.click()}
          >
            <QrCodeIcon size={15} />
            <span>{t(($) => $.sync.chooseImage)}</span>
          </button>
          <button type="button" className="secondary-btn" onClick={onClose}>
            {t(($) => $.common.cancel)}
          </button>
        </div>
      </div>
    </div>
  );
}
