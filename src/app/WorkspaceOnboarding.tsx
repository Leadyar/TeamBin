import { useState, type FormEvent } from "react";
import { QrCodeIcon, TimezoneSelect, WorkspaceColorField } from "../components/shared";
import { SyncConfirmModal, SyncQrCode, SyncQrScannerModal } from "../components/sync";
import { useI18n } from "../lib/i18n";
import { isAndroid } from "../lib/platform";
import {
  acceptSyncPairingCode,
  createSyncPairingCode,
  formatSyncError,
  previewSyncPeer,
  type SyncPreviewReport,
} from "../lib/tauri/sync";
import { LanguageSwitcher } from "../components/shared/LanguageSwitcher";

type WorkspaceOnboardingProps = {
  theme: "light" | "dark";
  workspaceName: string;
  timezone: string;
  workspaceColor: string;
  seedingSample: boolean;
  onThemeChange: (theme: "light" | "dark") => void;
  onNameChange: (name: string) => void;
  onTimezoneChange: (timezone: string) => void;
  onColorChange: (color: string) => void;
  onCreate: (event: FormEvent) => void;
  onSeedSample: () => Promise<void>;
};

export function WorkspaceOnboarding({
  theme,
  workspaceName,
  timezone,
  workspaceColor,
  seedingSample,
  onThemeChange,
  onNameChange,
  onTimezoneChange,
  onColorChange,
  onCreate,
  onSeedSample,
}: WorkspaceOnboardingProps) {
  const { t } = useI18n();
  // A phone usually joins a desktop that already has the data.
  const [onboardingMode, setOnboardingMode] = useState<"sync" | "create">(() =>
    isAndroid() ? "sync" : "create",
  );
  const [pairCodeInput, setPairCodeInput] = useState("");
  const [generatedCode, setGeneratedCode] = useState("");
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [syncErr, setSyncErr] = useState<string | null>(null);
  const [syncPreview, setSyncPreview] = useState<SyncPreviewReport | null>(null);
  const [showQrScanner, setShowQrScanner] = useState(false);

  async function pairWithCode(rawCode: string) {
    const trimmed = rawCode.trim();
    if (!trimmed) return;
    setSyncBusy(true);
    setSyncErr(null);
    setSyncMsg(null);
    try {
      const result = await acceptSyncPairingCode(trimmed);
      const peerId =
        result?.pairedPeerId ??
        result?.snapshot?.peers?.[result.snapshot.peers.length - 1]?.peerDeviceId ??
        (result as unknown as { peers?: Array<{ peerDeviceId: string }> })?.peers?.slice(-1)[0]
          ?.peerDeviceId;
      if (!peerId) {
        throw new Error(
          t(($) => $.onboarding.pairedPeerIdWasMissing),
        );
      }
      setPairCodeInput("");
      const preview = await previewSyncPeer(peerId);
      setSyncPreview(preview);
    } catch (err) {
      setSyncErr(formatSyncError(err, t));
    } finally {
      setSyncBusy(false);
    }
  }

  async function handlePairAndSync(event: FormEvent) {
    event.preventDefault();
    await pairWithCode(pairCodeInput);
  }

  function handleQrScanned(scannedCode: string) {
    setShowQrScanner(false);
    setPairCodeInput(scannedCode);
    void pairWithCode(scannedCode);
  }

  async function handleGenerateCode() {
    setSyncErr(null);
    setSyncMsg(null);
    try {
      const code = await createSyncPairingCode();
      setGeneratedCode(code);
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(code).catch(() => {});
      }
      setSyncMsg(
        t(($) => $.onboarding.pairingCodeCopiedPasteIt),
      );
    } catch (err) {
      setSyncErr(formatSyncError(err, t));
    }
  }

  return (
    <section className="panel-card onboarding-card">
      <div className="operations-heading">
        <p className="eyebrow">{t(($) => $.onboarding.eyebrow)}</p>
        <div className="onboarding-controls">
          <div className="segmented-control" role="group" aria-label={t(($) => $.settings.themeLabel)}>
            <button
              type="button"
              className={theme === "light" ? "active" : ""}
              onClick={() => onThemeChange("light")}
            >
              {t(($) => $.settings.themeLight)}
            </button>
            <button
              type="button"
              className={theme === "dark" ? "active" : ""}
              onClick={() => onThemeChange("dark")}
            >
              {t(($) => $.settings.themeDark)}
            </button>
          </div>
          <LanguageSwitcher />
        </div>
      </div>
      <h1>{t(($) => $.onboarding.title)}</h1>
      <p className="muted">{t(($) => $.onboarding.subtitle)}</p>

      <div
        className="segmented-control spaced-top"
        role="group"
        aria-label={t(($) => $.onboarding.setupMode)}
        style={{ width: "fit-content" }}
      >
        <button
          type="button"
          className={onboardingMode === "sync" ? "active" : ""}
          onClick={() => setOnboardingMode("sync")}
        >
          {t(($) => $.onboarding.syncFromDesktop)}
        </button>
        <button
          type="button"
          className={onboardingMode === "create" ? "active" : ""}
          onClick={() => setOnboardingMode("create")}
        >
          {t(($) => $.onboarding.createWorkspace)}
        </button>
      </div>

      {onboardingMode === "sync" ? (
        <div className="subcard stack-form spaced-top">
          <h3>
            {t(($) => $.onboarding.syncExistingDataFromDesktop)}
          </h3>
          <p className="muted">
            {t(($) => $.onboarding.ifYouAlreadyHaveData)}
          </p>
          {syncErr && <p className="error">{syncErr}</p>}
          {syncMsg && <p className="integration-status">{syncMsg}</p>}
          {syncPreview && (
            <SyncConfirmModal
              preview={syncPreview}
              onClose={() => setSyncPreview(null)}
            />
          )}
          {showQrScanner && (
            <SyncQrScannerModal
              onScan={handleQrScanned}
              onClose={() => setShowQrScanner(false)}
            />
          )}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className="secondary-btn"
              disabled={syncBusy}
              onClick={() => setShowQrScanner(true)}
            >
              <QrCodeIcon size={15} />
              <span>{t(($) => $.onboarding.scanDesktopQrCode)}</span>
            </button>
          </div>
          <form onSubmit={handlePairAndSync} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input
              type="text"
              value={pairCodeInput}
              onChange={(e) => setPairCodeInput(e.target.value)}
              placeholder={
                t(($) => $.onboarding.pasteDesktopPairingCodeTpsync1)
              }
              style={{ flex: 1, minWidth: 220 }}
            />
            <button type="submit" disabled={syncBusy || !pairCodeInput.trim()}>
              {syncBusy
                ? t(($) => $.common.connecting)
                : t(($) => $.onboarding.pairSync)}
            </button>
          </form>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <button type="button" className="secondary-btn" onClick={() => void handleGenerateCode()}>
              {t(($) => $.onboarding.orGenerateCodeForDesktop)}
            </button>
            {generatedCode && (
              <div style={{ display: "grid", gap: 8, width: "100%" }}>
                <SyncQrCode value={generatedCode} size={172} />
                <input
                  type="text"
                  readOnly
                  value={generatedCode}
                  onClick={(e) => (e.target as HTMLInputElement).select()}
                  style={{ width: "100%", fontFamily: "monospace", fontSize: 12 }}
                />
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="two-col-grid spaced-top">
        <form className="subcard stack-form" onSubmit={onCreate}>
          <h3>{t(($) => $.onboarding.blankTitle)}</h3>
          <input
            aria-label={t(($) => $.onboarding.workspaceNamePlaceholder)}
            placeholder={t(($) => $.onboarding.workspaceNamePlaceholder)}
            value={workspaceName}
            onChange={(e) => onNameChange(e.target.value)}
            required
          />
          <TimezoneSelect
            label={t(($) => $.workspaces.timezoneLabel)}
            value={timezone}
            onChange={onTimezoneChange}
            required
          />
          <WorkspaceColorField
            label={t(($) => $.workspaces.colorLabel)}
            value={workspaceColor}
            onChange={onColorChange}
          />
          <button type="submit">{t(($) => $.onboarding.createBtn)}</button>
        </form>

        <div className="subcard stack-form">
          <h3>{t(($) => $.onboarding.sampleTitle)}</h3>
          <p className="muted">{t(($) => $.onboarding.sampleDesc)}</p>
          <button
            type="button"
            disabled={seedingSample}
            onClick={() => void onSeedSample()}
          >
            {seedingSample ? t(($) => $.onboarding.creatingSample) : t(($) => $.onboarding.sampleBtn)}
          </button>
        </div>
      </div>
      )}
    </section>
  );
}
