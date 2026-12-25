import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { useI18n } from "../../lib/i18n";

type SyncQrCodeProps = {
  value: string;
  size?: number;
  caption?: string;
};

/** Renders a high-contrast QR code for a pairing bundle payload (`TPSYNC1:...`). */
export function SyncQrCode({ value, size = 260, caption }: SyncQrCodeProps) {
  const { t } = useI18n();
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState(false);

  useEffect(() => {
    let active = true;
    setQrError(false);

    if (!value) {
      setDataUrl(null);
      return;
    }

    void QRCode.toDataURL(value, {
      width: size * 2,
      margin: 3,
      errorCorrectionLevel: "M",
      color: {
        dark: "#000000",
        light: "#ffffff",
      },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) {
          setDataUrl(null);
          setQrError(true);
        }
      });

    return () => {
      active = false;
    };
  }, [value, size]);

  if (!value || qrError) return null;

  return (
    <div className="sync-qr-card">
      {dataUrl ? (
        <img
          src={dataUrl}
          alt={t(($) => $.sync.syncPairingQrCode)}
          width={size}
          height={size}
          className="sync-qr-image"
        />
      ) : (
        <div
          className="sync-qr-placeholder"
          style={{ width: size, height: size }}
          aria-busy="true"
        />
      )}
      <p className="sync-qr-caption">
        {caption ??
          (t(($) => $.sync.scanThisQrCodeWith))}
      </p>
    </div>
  );
}
