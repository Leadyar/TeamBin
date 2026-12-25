import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import QRCode from "qrcode";
import { I18nProvider } from "../../lib/i18n";
import { SyncQrCode } from "./SyncQrCode";
import { SyncQrScannerModal } from "./SyncQrScannerModal";

describe("Sync QR pairing components", () => {
  it("generates a valid data URL QR code for a TPSYNC1 pairing payload", async () => {
    const payload = "TPSYNC1:eyJkZXZpY2VJZCI6ImRldi0xIn0=";
    const url = await QRCode.toDataURL(payload, { width: 200, margin: 2 });
    expect(url.startsWith("data:image/png;base64,")).toBe(true);
  });

  it("renders SyncQrCode card and SyncQrScannerModal cleanly", () => {
    const qrMarkup = renderToStaticMarkup(
      createElement(
        I18nProvider,
        null,
        createElement(SyncQrCode, { value: "TPSYNC1:test", size: 180 }),
      ),
    );
    expect(qrMarkup).toContain("sync-qr-card");
    expect(qrMarkup).toContain("sync-qr-caption");

    const scannerMarkup = renderToStaticMarkup(
      createElement(
        I18nProvider,
        null,
        createElement(SyncQrScannerModal, {
          onScan: () => undefined,
          onClose: () => undefined,
        }),
      ),
    );
    expect(scannerMarkup).toContain("sync-qr-scanner-modal");
    expect(scannerMarkup).toContain("sync-qr-viewport");
  });
});
