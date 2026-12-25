import { useState, type FormEvent } from "react";
import type { BackupProtectionMode, BackupRecord, Workspace } from "../../lib/tauri";
import { formatInWorkspaceTimezone } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { CheckCircleIcon, DownloadIcon, FolderIcon, KeyIcon, RotateCcwIcon } from "../shared/Icons";
import { SettingsGroup } from "../shared/SettingsLayout";

export interface SettingsBackupsSectionProps {
  activeWorkspace: Workspace | null;
  backups: BackupRecord[];
  message?: string | null;
  onCreateBackup: (mode: BackupProtectionMode, passphrase?: string) => Promise<void>;
  onValidateBackup: (backup: BackupRecord, passphrase?: string) => Promise<void>;
  onRestoreBackup: (backup: BackupRecord, passphrase?: string) => Promise<void>;
}

export function SettingsBackupsSection({
  activeWorkspace,
  backups,
  message,
  onCreateBackup,
  onValidateBackup,
  onRestoreBackup,
}: SettingsBackupsSectionProps) {
  const { locale, calendarSystem, t } = useI18n();
  const [protectionMode, setProtectionMode] = useState<BackupProtectionMode>("plain");
  const [backupPassphrase, setBackupPassphrase] = useState("");
  const [unlockPassphrase, setUnlockPassphrase] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const modes: Array<{ value: BackupProtectionMode; label: string; hint: string }> = [
    { value: "plain", label: t(($) => $.settings.plainMode), hint: t(($) => $.settings.plainModeHint) },
    {
      value: "passphrase",
      label: t(($) => $.settings.passphraseMode),
      hint: t(($) => $.settings.passphraseModeHint),
    },
    {
      value: "os_keychain",
      label: t(($) => $.settings.keychainMode),
      hint: t(($) => $.settings.keychainModeHint),
    },
  ];

  const modeLabel = (mode: BackupProtectionMode) =>
    mode === "passphrase"
      ? t(($) => $.settings.modePassphrase)
      : mode === "os_keychain"
        ? t(($) => $.settings.modeKeychain)
        : t(($) => $.settings.modePlain);

  const hasEncryptedBackups = backups.some((b) => b.protectionMode === "passphrase");

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setBusyId("create");
    try {
      await onCreateBackup(
        protectionMode,
        protectionMode === "passphrase" ? backupPassphrase : undefined,
      );
      setBackupPassphrase("");
    } finally {
      setBusyId(null);
    }
  }

  async function runFor(backup: BackupRecord, action: typeof onValidateBackup) {
    setBusyId(backup.id);
    try {
      await action(backup, backup.protectionMode === "passphrase" ? unlockPassphrase : undefined);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <SettingsGroup
        title={t(($) => $.settings.backupCreateTitle)}
        description={t(($) => $.settings.createGroupDesc)}
      >
        <form className="sx-card sx-card-pad" onSubmit={handleCreate}>
          <fieldset className="sx-choice-list">
            <legend className="sx-field-label">{t(($) => $.settings.backupProtectionLabel)}</legend>
            {modes.map((mode) => (
              <label key={mode.value} className={`sx-choice ${protectionMode === mode.value ? "is-selected" : ""}`}>
                <input
                  type="radio"
                  name="backup-protection"
                  value={mode.value}
                  checked={protectionMode === mode.value}
                  onChange={() => setProtectionMode(mode.value)}
                />
                <span className="sx-choice-copy">
                  <span className="sx-choice-label">{mode.label}</span>
                  <span className="sx-choice-hint">{mode.hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {protectionMode === "passphrase" && (
            <input
              className="sx-input"
              aria-label={t(($) => $.settings.passphrasePlaceholder)}
              type="password"
              autoComplete="new-password"
              placeholder={t(($) => $.settings.passphrasePlaceholder)}
              value={backupPassphrase}
              onChange={(e) => setBackupPassphrase(e.target.value)}
              required
            />
          )}
          <div className="sx-card-actions">
            <button type="submit" className="sx-btn is-primary" disabled={busyId !== null}>
              <DownloadIcon size={15} />
              <span>{t(($) => $.settings.createBackupBtn)}</span>
            </button>
          </div>
        </form>
        {message && (
          <p className="sx-msg is-success" role="status">
            <CheckCircleIcon size={15} />
            <span>{message}</span>
          </p>
        )}
      </SettingsGroup>

      <SettingsGroup
        title={t(($) => $.settings.backupHistoryTitle)}
        description={t(($) => $.settings.historyGroupDesc)}
        aside={<span className="sx-count">{backups.length}</span>}
      >
        {hasEncryptedBackups && (
          <label className="sx-field">
            <span className="sx-field-label">
              <KeyIcon size={13} />
              {t(($) => $.settings.unlockLabel)}
            </span>
            <input
              className="sx-input"
              type="password"
              autoComplete="current-password"
              placeholder={t(($) => $.settings.unlockPlaceholder)}
              value={unlockPassphrase}
              onChange={(e) => setUnlockPassphrase(e.target.value)}
            />
          </label>
        )}

        {backups.length === 0 ? (
          <div className="sx-empty">
            <FolderIcon size={32} className="muted" />
            <p>{t(($) => $.settings.backupsEmpty)}</p>
          </div>
        ) : (
          <ul className="sx-card sx-backups">
            {backups.map((b) => (
              <li key={b.id} className="sx-row">
                <div className="sx-row-copy">
                  <span className="sx-row-label sx-tabular">
                    {formatInWorkspaceTimezone(
                      b.createdAt,
                      activeWorkspace?.timezone ?? "UTC",
                      locale,
                      calendarSystem,
                    )}
                  </span>
                  <span className="sx-backup-meta">
                    <span className={`sx-badge is-${b.protectionMode}`}>{modeLabel(b.protectionMode)}</span>
                    <span>{t(($) => $.settings.backupAttachments, { count: b.attachmentCount })}</span>
                    <code dir="ltr">{b.databaseSha256.slice(0, 10)}…</code>
                  </span>
                </div>
                <div className="sx-row-control sx-row-actions">
                  <button
                    type="button"
                    className="sx-btn is-sm"
                    disabled={busyId !== null}
                    onClick={() => void runFor(b, onValidateBackup)}
                  >
                    {t(($) => $.settings.validateBtn)}
                  </button>
                  <button
                    type="button"
                    className="sx-btn is-sm is-danger"
                    disabled={busyId !== null}
                    onClick={() => void runFor(b, onRestoreBackup)}
                  >
                    <RotateCcwIcon size={13} />
                    <span>{t(($) => $.settings.restoreBtn)}</span>
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SettingsGroup>
    </>
  );
}
