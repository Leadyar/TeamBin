import { useCallback, useEffect, useState } from "react";
import {
  listCertificates,
  removeTrustedCertificate,
  trustCertificate,
  type BlockedCertificate,
  type TlsCertificates,
} from "../../lib/tauri/certificates";
import { formatCommandError, formatInWorkspaceTimezone } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { AlertCircleIcon, KeyIcon, RefreshIcon, TrashIcon } from "../shared";
import { SettingsGroup, SettingsRow } from "../shared/SettingsLayout";

/**
 * Certificates blocked in this session and certificates the user trusted.
 * Trusting needs an explicit confirmation that shows the full fingerprint.
 */
export function SettingsCertificatesSection({ timezone }: { timezone: string }) {
  const { t, locale, calendarSystem } = useI18n();
  const formatDateTime = (iso: string) => formatInWorkspaceTimezone(iso, timezone, locale, calendarSystem);
  const [data, setData] = useState<TlsCertificates | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<BlockedCertificate | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setData(await listCertificates());
      setError(null);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    try {
      await action();
      setConfirming(null);
      await refresh();
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <SettingsGroup
        title={t(($) => $.settings.certificates.blockedTitle)}
        description={t(($) => $.settings.certificates.blockedDesc)}
        aside={
          <button
            type="button"
            className="sx-btn is-sm is-ghost"
            onClick={() => void refresh()}
            aria-label={t(($) => $.settings.certificates.refresh)}
            title={t(($) => $.settings.certificates.refresh)}
          >
            <RefreshIcon size={14} />
          </button>
        }
      >
        {error && (
          <p className="sx-msg is-error" role="alert">
            <AlertCircleIcon size={15} />
            <span>{error}</span>
          </p>
        )}
        {!data ? (
          <p className="sx-hint">{t(($) => $.settings.certificates.loading)}</p>
        ) : data.blocked.length === 0 ? (
          <div className="sx-empty">
            <p>{t(($) => $.settings.certificates.blockedEmpty)}</p>
          </div>
        ) : (
          <div className="sx-card">
            {data.blocked.map((cert) => {
              const open = confirming?.host === cert.host && confirming.sha256 === cert.sha256;
              return (
                <div key={`${cert.host}-${cert.sha256}`} className="sx-cert">
                  <SettingsRow
                    label={cert.host}
                    hint={t(($) => $.settings.certificates.blockedHint, {
                      reason: cert.reason,
                      time: formatDateTime(cert.lastSeenAt),
                    })}
                  >
                    {!open && (
                      <button type="button" className="sx-btn is-sm" onClick={() => setConfirming(cert)}>
                        <KeyIcon size={14} />
                        <span>{t(($) => $.settings.certificates.review)}</span>
                      </button>
                    )}
                  </SettingsRow>
                  {open && (
                    <div className="sx-cert-confirm" role="group" aria-label={t(($) => $.settings.certificates.confirmTitle)}>
                      <p className="sx-hint">{t(($) => $.settings.certificates.confirmDesc, { host: cert.host })}</p>
                      <code className="sx-cert-fp" dir="ltr">
                        {cert.sha256}
                      </code>
                      <div className="sx-cert-actions">
                        <button
                          type="button"
                          className="sx-btn is-sm is-ghost"
                          disabled={busy}
                          onClick={() => setConfirming(null)}
                        >
                          {t(($) => $.settings.certificates.cancel)}
                        </button>
                        <button
                          type="button"
                          className="sx-btn is-sm"
                          disabled={busy}
                          onClick={() => void run(() => trustCertificate(cert.host, cert.sha256))}
                        >
                          {t(($) => $.settings.certificates.trust)}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </SettingsGroup>

      <SettingsGroup
        title={t(($) => $.settings.certificates.trustedTitle)}
        description={t(($) => $.settings.certificates.trustedDesc)}
      >
        {data && data.trusted.length === 0 ? (
          <div className="sx-empty">
            <p>{t(($) => $.settings.certificates.trustedEmpty)}</p>
          </div>
        ) : (
          data && (
            <div className="sx-card">
              {data.trusted.map((cert) => (
                <SettingsRow
                  key={cert.id}
                  label={cert.host}
                  hint={t(($) => $.settings.certificates.trustedHint, {
                    fingerprint: cert.sha256.slice(0, 23),
                    time: formatDateTime(cert.createdAt),
                  })}
                >
                  <button
                    type="button"
                    className="sx-btn is-sm is-ghost"
                    disabled={busy}
                    onClick={() => void run(() => removeTrustedCertificate(cert.id))}
                    aria-label={t(($) => $.settings.certificates.remove, { host: cert.host })}
                    title={t(($) => $.settings.certificates.remove, { host: cert.host })}
                  >
                    <TrashIcon size={14} />
                  </button>
                </SettingsRow>
              ))}
            </div>
          )
        )}
      </SettingsGroup>
    </>
  );
}
