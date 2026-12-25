import { useEffect, useState, type FormEvent } from "react";
import { getCalendarConnectionUsername, testCalendarConnection, type CalendarConnection, type CalendarProvider } from "../../lib/tauri/calendars";
import { formatCommandError } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import {
  AlertCircleIcon,
  CalendarIcon,
  CheckIcon,
  ZapIcon,
  EditIcon,
  EyeIcon,
  EyeOffIcon,
  LinkIcon,
  MailIcon,
  PlusIcon,
  XIcon,
} from "../shared/Icons";

export const CALENDAR_COLORS = [
  "#0D9488",
  "#2563EB",
  "#7C3AED",
  "#DB2777",
  "#EA580C",
  "#16A34A",
  "#4B5563",
];

type Security = "ssl" | "starttls" | "none";
type ServerProvider = "exchange" | "activesync" | "imap";

function isServerProvider(provider: CalendarProvider): provider is ServerProvider {
  return provider === "exchange" || provider === "activesync" || provider === "imap";
}

/** Exchange (EWS) and ActiveSync are HTTPS endpoints at the server's root; IMAP is not. */
function usesHttp(provider: ServerProvider): boolean {
  return provider !== "imap";
}

/** Splits a stored or pasted server address into the fields shown in the form. */
function parseServerAddress(
  raw: string,
  provider: ServerProvider,
): { host: string; port: string; security: Security; folder: string } {
  const value = raw.trim();
  let security: Security = "ssl";
  if (usesHttp(provider)) security = /^http:\/\//i.test(value) ? "none" : "ssl";
  else if (/^imap\+starttls:\/\//i.test(value)) security = "starttls";
  else if (/^imap:\/\//i.test(value)) security = "none";
  const withoutScheme = value.replace(/^[a-z+]+:\/\//i, "");
  const [authority = "", ...pathParts] = withoutScheme.split("/");
  const match = authority.split(/[?#]/)[0].match(/^(.*?)(?::(\d{1,5}))?$/);
  let folder = "";
  try {
    folder = decodeURIComponent(pathParts.join("/"));
  } catch {
    folder = pathParts.join("/");
  }
  return { host: match?.[1] ?? authority, port: match?.[2] ?? "", security, folder };
}

const DEFAULT_PORTS: Record<ServerProvider, Record<Security, string>> = {
  exchange: { ssl: "443", starttls: "443", none: "80" },
  activesync: { ssl: "443", starttls: "443", none: "80" },
  imap: { ssl: "993", starttls: "143", none: "143" },
};

/** Exchange and ActiveSync need scheme, host and port (the backend adds the endpoint path); IMAP also takes a folder. */
function buildServerAddress(
  provider: ServerProvider,
  host: string,
  port: string,
  security: Security,
  folder: string,
): string {
  const cleanHost = parseServerAddress(host, provider).host.trim();
  if (!cleanHost) return "";
  const cleanPort = port.trim();
  const isDefault = cleanPort === "" || cleanPort === DEFAULT_PORTS[provider][security];
  const authority = `${cleanHost}${isDefault ? "" : `:${cleanPort}`}`;
  if (usesHttp(provider)) return `${security === "none" ? "http" : "https"}://${authority}`;
  const scheme = security === "ssl" ? "imaps" : security === "starttls" ? "imap+starttls" : "imap";
  const cleanFolder = folder.trim();
  return `${scheme}://${authority}${cleanFolder ? `/${encodeURIComponent(cleanFolder)}` : ""}`;
}

/** DOMAIN\user unless the user already typed a domain or an email. */
function buildExchangeUsername(domain: string, username: string): string {
  const user = username.trim();
  const dom = domain.trim();
  if (!user || !dom || /[\\@]/.test(user)) return user;
  return `${dom}\\${user}`;
}

export interface CalendarConnectionModalProps {
  workspaceId: string;
  isOpen: boolean;
  editingConnection: CalendarConnection | null;
  onClose: () => void;
  onSubmit: (data: {
    editingId: string | null;
    provider: CalendarProvider;
    name: string;
    calendarUrl: string;
    username?: string;
    password?: string;
    token?: string;
    color: string;
    isActive?: boolean;
  }) => Promise<void>;
}

export function CalendarConnectionModal({
  workspaceId,
  isOpen,
  editingConnection,
  onClose,
  onSubmit,
}: CalendarConnectionModalProps) {
  const { t } = useI18n();

  const [provider, setProvider] = useState<CalendarProvider>(
    editingConnection?.provider ?? "ics"
  );
  const [name, setName] = useState(editingConnection?.name ?? "");
  const [calendarUrl, setCalendarUrl] = useState(
    editingConnection?.calendarUrl === "local://ics" ? "" : (editingConnection?.calendarUrl ?? "")
  );
  const [username, setUsername] = useState("");
  const [loadedUsername, setLoadedUsername] = useState("");
  const [domain, setDomain] = useState("");
  const [serverPort, setServerPort] = useState("");
  const [security, setSecurity] = useState<Security>("ssl");
  const [folder, setFolder] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [token, setToken] = useState("");
  const [color, setColor] = useState(editingConnection?.color ?? CALENDAR_COLORS[0]);
  const [isActive, setIsActive] = useState<boolean>(() =>
    editingConnection ? editingConnection.isActive === 1 : true
  );
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setUsername("");
    setDomain("");
    setPassword("");
    setToken("");
    setShowPassword(false);
    setModalError(null);
    setTestResult(null);
    setLoadedUsername("");

    if (!editingConnection) {
      setProvider("ics");
      setName("");
      setCalendarUrl("");
      setServerPort("");
      setSecurity("ssl");
      setFolder("");
      setColor(CALENDAR_COLORS[0]);
      setIsActive(true);
      return;
    }

    setProvider(editingConnection.provider);
    setName(editingConnection.name);
    setColor(editingConnection.color ?? CALENDAR_COLORS[0]);
    setIsActive(editingConnection.isActive === 1);
    if (isServerProvider(editingConnection.provider)) {
      const parsed = parseServerAddress(editingConnection.calendarUrl ?? "", editingConnection.provider);
      setCalendarUrl(parsed.host);
      setServerPort(parsed.port);
      setSecurity(parsed.security);
      setFolder(parsed.folder === "INBOX" ? "" : parsed.folder);
    } else {
      setCalendarUrl(editingConnection.calendarUrl === "local://ics" ? "" : (editingConnection.calendarUrl ?? ""));
      setServerPort("");
      setSecurity("ssl");
      setFolder("");
    }

    // The sign-in name lives in the credential store; the password is intentionally not loaded.
    if (isOpen) {
      void getCalendarConnectionUsername(editingConnection.workspaceId, editingConnection.id)
        .then((saved) => {
          if (cancelled || !saved) return;
          setLoadedUsername(saved);
          const split = saved.match(/^([^\\]+)\\(.+)$/);
          if (split && isServerProvider(editingConnection.provider)) {
            setDomain(split[1]);
            setUsername(split[2]);
          } else {
            setUsername(saved);
          }
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [editingConnection, isOpen]);

  if (!isOpen) return null;

  const editingConnectionId = editingConnection?.id ?? null;

  // Port, security and folder mean different things per provider (443 vs 993), so a value typed for
  // one provider must not carry over to another.
  function selectProvider(next: CalendarProvider) {
    if (next === provider) return;
    setProvider(next);
    setServerPort("");
    setSecurity("ssl");
    setFolder("");
  }

  const isExchange = provider === "exchange";
  const isServer = isServerProvider(provider);
  const serverAddress = () =>
    isServer ? buildServerAddress(provider as ServerProvider, calendarUrl, serverPort, security, folder) : calendarUrl.trim();
  const isFeed = provider === "ics" || provider === "caldav";

  async function handleTest() {
    setTestResult(null);
    const url = serverAddress();
    const fullUsername = isServer ? buildExchangeUsername(domain, username) : username.trim();
    if (isFeed && !url) {
      setTestResult({ ok: false, text: t(($) => $.schedule.testNeedsUrl) });
      return;
    }
    const hasTyped = Boolean(fullUsername && password.trim());
    if (isServer && !url) {
      setTestResult({ ok: false, text: t(($) => $.schedule.testNeedsUrl) });
      return;
    }
    if (isServer && !hasTyped && !editingConnectionId) {
      setTestResult({ ok: false, text: t(($) => $.schedule.testNeedsCredentials) });
      return;
    }
    setTesting(true);
    try {
      const result = await testCalendarConnection({
        workspaceId,
        connectionId: editingConnectionId,
        provider,
        calendarUrl: url,
        username: fullUsername || null,
        password: password.trim() || null,
        token: token.trim() || null,
      });
      setTestResult({ ok: true, text: t(($) => $.schedule.testConnectionOk, { count: result.eventCount }) });
    } catch (err: unknown) {
      setTestResult({ ok: false, text: formatCommandError(err) });
    } finally {
      setTesting(false);
    }
  }

  async function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    const composedUsername = isServer ? buildExchangeUsername(domain, username) : username.trim();
    if (
      editingConnectionId &&
      composedUsername &&
      composedUsername !== loadedUsername &&
      !password.trim()
    ) {
      // A new sign-in name without its password would be dropped silently by the backend.
      setModalError(t(($) => $.schedule.passwordNeededForNewUsername));
      return;
    }
    setSubmitting(true);
    setModalError(null);
    try {
      await onSubmit({
        editingId: editingConnectionId,
        provider,
        name,
        calendarUrl: serverAddress(),
        username: isServer ? buildExchangeUsername(domain, username) : username,
        password,
        token,
        color,
        isActive,
      });
      onClose();
    } catch (err: unknown) {
      setModalError(formatCommandError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div
        className="modal-card calendar-modal-card"
        onClick={(e) => e.stopPropagation()}
        aria-labelledby="calendar-modal-title"
      >
        {/* Modal Header */}
        <div className="modal-header">
          <div className="modal-title-with-icon">
            <span className="modal-icon-badge" aria-hidden="true">
              <CalendarIcon size={18} />
            </span>
            <div>
              <h3 id="calendar-modal-title">
                {editingConnectionId
                  ? t(($) => $.schedule.editingCalendarTitle)
                  : t(($) => $.schedule.newCalendarBtn)}
              </h3>
              <p className="modal-subtitle">
                {editingConnectionId
                  ? t(($) => $.schedule.editConnectionDetailsAndUrl)
                  : t(($) => $.schedule.calendarsModalSubtitle)}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            disabled={submitting}
            aria-label={t(($) => $.common.close)}
          >
            <XIcon size={16} />
          </button>
        </div>

        {modalError && (
          <div className="team-error-banner" role="alert" style={{ margin: "0.75rem 1.4rem 0" }}>
            <span>{modalError}</span>
            <button
              type="button"
              className="close-banner-btn"
              aria-label={t(($) => $.common.close)}
              onClick={() => setModalError(null)}
            >
              <XIcon size={14} />
            </button>
          </div>
        )}

        {/* Modal Form */}
        <form onSubmit={(e) => void handleFormSubmit(e)}>
          <div className="calendar-modal-body">
            {/* Provider Selector Cards (when adding new) */}
            {!editingConnectionId && (
              <div className="calendar-provider-selector">
                <div
                  className={`calendar-provider-card ${provider === "ics" ? "is-selected" : ""}`}
                  onClick={() => selectProvider("ics")}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") selectProvider("ics");
                  }}
                >
                  <div className="calendar-provider-radio" aria-hidden="true">
                    <div className="calendar-provider-radio-dot" />
                  </div>
                  <div className="calendar-provider-info">
                    <div className="calendar-provider-title-row">
                      <span className="calendar-provider-name">{t(($) => $.schedule.providerIcsShort)}</span>
                      <span className="calendar-rec-badge">
                        {t(($) => $.schedule.recommended)}
                      </span>
                    </div>
                    <span className="calendar-provider-desc">{t(($) => $.schedule.providerIcsDesc)}</span>
                  </div>
                </div>

                <div
                  className={`calendar-provider-card ${
                    provider === "exchange" ? "is-selected" : ""
                  }`}
                  onClick={() => selectProvider("exchange")}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") selectProvider("exchange");
                  }}
                >
                  <div className="calendar-provider-radio" aria-hidden="true">
                    <div className="calendar-provider-radio-dot" />
                  </div>
                  <div className="calendar-provider-info">
                    <div className="calendar-provider-title-row">
                      <span className="calendar-provider-name">
                        {t(($) => $.schedule.providerExchangeShort)}
                      </span>
                    </div>
                    <span className="calendar-provider-desc">
                      {t(($) => $.schedule.providerExchangeDesc)}
                    </span>
                  </div>
                </div>

                <div
                  className={`calendar-provider-card ${
                    provider === "activesync" ? "is-selected" : ""
                  }`}
                  onClick={() => selectProvider("activesync")}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") selectProvider("activesync");
                  }}
                >
                  <div className="calendar-provider-radio" aria-hidden="true">
                    <div className="calendar-provider-radio-dot" />
                  </div>
                  <div className="calendar-provider-info">
                    <div className="calendar-provider-title-row">
                      <span className="calendar-provider-name">
                        {t(($) => $.schedule.providerActiveSyncShort)}
                      </span>
                    </div>
                    <span className="calendar-provider-desc">
                      {t(($) => $.schedule.providerActiveSyncDesc)}
                    </span>
                  </div>
                </div>

                <div
                  className={`calendar-provider-card ${
                    provider === "imap" ? "is-selected" : ""
                  }`}
                  onClick={() => selectProvider("imap")}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") selectProvider("imap");
                  }}
                >
                  <div className="calendar-provider-radio" aria-hidden="true">
                    <div className="calendar-provider-radio-dot" />
                  </div>
                  <div className="calendar-provider-info">
                    <div className="calendar-provider-title-row">
                      <span className="calendar-provider-name">
                        {t(($) => $.schedule.providerImapShort)}
                      </span>
                    </div>
                    <span className="calendar-provider-desc">
                      {t(($) => $.schedule.providerImapDesc)}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Name Field */}
            <label className="field-stack">
              <span>{t(($) => $.schedule.calendarNameLabel)}</span>
              <input
                type="text"
                required
                autoFocus
                value={name}
                placeholder={t(($) => $.schedule.calendarNamePlaceholder)}
                onChange={(e) => setName(e.target.value)}
              />
            </label>

            {/* iCal / Webcal Fields */}
            {!isServer && (
              <div className="calendar-field-group">
                <label className="field-stack">
                  <span>{t(($) => $.schedule.calendarUrlLabel)}</span>
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={calendarUrl}
                    placeholder={
                      provider === "google" || provider === "outlook"
                        ? t(($) => $.schedule.calendarGoogleIdPlaceholder)
                        : t(($) => $.schedule.webcalMailCompanyComReachcalendar)
                    }
                    onChange={(e) => setCalendarUrl(e.target.value)}
                  />
                </label>

                <div className="calendar-help-box">
                  <LinkIcon size={16} className="calendar-help-box-icon" />
                  <span>{t(($) => $.schedule.calendarIcsHelp)}</span>
                </div>
                {isFeed && (
                  <details className="calendar-auth-disclosure">
                    <summary>{t(($) => $.schedule.icsAuthTitle)}</summary>
                    <p>{t(($) => $.schedule.icsAuthDesc)}</p>
                    <div className="two-col-grid">
                      <label className="field-stack">
                        <span>{t(($) => $.schedule.calendarUsernameOptional)}</span>
                        <input
                          type="text"
                          dir="ltr"
                          autoComplete="off"
                          value={username}
                          placeholder={t(($) => $.schedule.calendarEmailPlaceholder)}
                          onChange={(e) => setUsername(e.target.value)}
                        />
                      </label>
                      <label className="field-stack">
                        <span>{t(($) => $.schedule.calendarPasswordLabel)}</span>
                        <input
                          type="password"
                          dir="ltr"
                          autoComplete="new-password"
                          value={password}
                          placeholder={
                            editingConnectionId
                              ? t(($) => $.schedule.calendarPasswordEditPlaceholder)
                              : t(($) => $.schedule.calendarPasswordPlaceholder)
                          }
                          onChange={(e) => setPassword(e.target.value)}
                        />
                      </label>
                    </div>
                  </details>
                )}
              </div>
            )}

            {/* Exchange Fields */}
            {isServer && (
              <div className="calendar-field-group">
                <div className="two-col-grid">
                  <label className="field-stack">
                    <span>{t(($) => $.schedule.calendarDomainLabel)}</span>
                    <input
                      type="text"
                      dir="ltr"
                      autoComplete="off"
                      value={domain}
                      placeholder={t(($) => $.schedule.calendarDomainPlaceholder)}
                      onChange={(e) => setDomain(e.target.value)}
                    />
                  </label>
                  <label className="field-stack">
                    <span>{t(($) => $.schedule.calendarEmailLabel)}</span>
                    <input
                      type="text"
                      required={!editingConnectionId}
                      value={username}
                      dir="ltr"
                      autoComplete="off"
                      placeholder={t(($) => $.schedule.calendarEmailPlaceholder)}
                      onChange={(e) => setUsername(e.target.value)}
                    />
                  </label>
                </div>

                <label className="field-stack">
                  <span>{t(($) => $.schedule.calendarPasswordLabel)}</span>
                  <div className="calendar-password-input-wrap">
                    <input
                      type={showPassword ? "text" : "password"}
                      required={!editingConnectionId}
                      value={password}
                      dir="ltr"
                      placeholder={
                        editingConnectionId
                          ? t(($) => $.schedule.calendarPasswordEditPlaceholder)
                          : t(($) => $.schedule.calendarPasswordPlaceholder)
                      }
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      className="password-toggle-btn"
                      onClick={() => setShowPassword((v) => !v)}
                      title={showPassword ? (t(($) => $.schedule.hide)) : (t(($) => $.schedule.showPassword))}
                      tabIndex={-1}
                    >
                      {showPassword ? <EyeOffIcon size={14} /> : <EyeIcon size={14} />}
                    </button>
                  </div>
              </label>

                <div className="calendar-server-row">
                  <label className="field-stack">
                    <span>{t(($) => $.schedule.calendarServerUrlLabel)}</span>
                    <input
                      type="text"
                      required
                      dir="ltr"
                      value={calendarUrl}
                      placeholder={t(($) => $.schedule.calendarServerUrlPlaceholder)}
                      onChange={(e) => setCalendarUrl(e.target.value)}
                    />
                  </label>
                  <label className="field-stack">
                    <span>{t(($) => $.schedule.calendarPortLabel)}</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={5}
                      dir="ltr"
                      value={serverPort}
                      placeholder={DEFAULT_PORTS[provider as ServerProvider][security]}
                      onChange={(e) => setServerPort(e.target.value.replace(/\D/g, ""))}
                    />
                  </label>
                  <label className="field-stack">
                    <span>{t(($) => $.schedule.calendarSecurityLabel)}</span>
                    <select value={security} onChange={(e) => setSecurity(e.target.value as Security)}>
                      <option value="ssl">{t(($) => provider === "imap" ? $.schedule.calendarSecurityImapSsl : $.schedule.calendarSecuritySsl)}</option>
                      {provider === "imap" && <option value="starttls">{t(($) => $.schedule.calendarSecurityStartTls)}</option>}
                      <option value="none">{t(($) => $.schedule.calendarSecurityNone)}</option>
                    </select>
                  </label>
                </div>

                {provider === "imap" && (
                  <label className="field-stack">
                    <span>{t(($) => $.schedule.calendarFolderLabel)}</span>
                    <input
                      type="text"
                      dir="ltr"
                      value={folder}
                      placeholder="INBOX"
                      onChange={(e) => setFolder(e.target.value)}
                    />
                  </label>
                )}

                <div className="calendar-help-box">
                  <MailIcon size={16} className="calendar-help-box-icon" />
                  <span>
                    {provider === "imap"
                      ? t(($) => $.schedule.calendarImapHelp)
                      : provider === "activesync"
                        ? t(($) => $.schedule.calendarActiveSyncHelp)
                        : t(($) => $.schedule.calendarExchangeHelp)}
                  </span>
                </div>
              </div>
            )}

            {/* Token (for Google / Outlook legacy) */}
            {(provider === "google" || provider === "outlook") && (
              <label className="field-stack">
                <span>{t(($) => $.schedule.calendarTokenLabel)}</span>
                <input
                  type="password"
                  value={token}
                  placeholder={
                    editingConnectionId
                      ? t(($) => $.schedule.calendarTokenEditPlaceholder)
                      : t(($) => $.schedule.calendarTokenPlaceholder)
                  }
                  onChange={(e) => setToken(e.target.value)}
                />
              </label>
            )}

            {/* Color Selection */}
            <div className="calendar-color-row">
              <span>{t(($) => $.schedule.calendarColorLabel)}</span>
              <div className="calendar-color-swatches">
                {CALENDAR_COLORS.map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    aria-label={swatch}
                    className={`calendar-color-dot ${color === swatch ? "is-selected" : ""}`}
                    style={{ backgroundColor: swatch }}
                    onClick={() => setColor(swatch)}
                  />
                ))}
              </div>
            </div>

            {/* Active Status Row */}
            <label className="calendar-active-toggle-row">
              <div className="calendar-active-toggle-info">
                <span className="calendar-active-toggle-title">
                  {t(($) => $.common.active)}
                </span>
                <span className="calendar-active-toggle-desc">
                  {t(($) => $.schedule.showEventsAndEnablePeriodic)}
                </span>
              </div>
              <input
                type="checkbox"
                className="calendar-active-checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
              />
            </label>
          </div>

          {testResult && (
            <div className={`calendar-test-result ${testResult.ok ? "is-ok" : "is-error"}`} role="status">
              {testResult.ok ? <CheckIcon size={15} /> : <AlertCircleIcon size={15} />}
              <span>{testResult.text}</span>
            </div>
          )}

          {/* Modal Footer */}
          <div className="calendar-modal-footer">
            <button
              type="button"
              className="btn-modal-cancel calendar-test-btn"
              onClick={() => void handleTest()}
              disabled={submitting || testing}
            >
              <ZapIcon size={14} />
              <span>
                {testing
                  ? t(($) => $.schedule.testingConnection)
                  : t(($) => $.schedule.testConnectionBtn)}
              </span>
            </button>
            <button
              type="button"
              className="btn-modal-cancel"
              onClick={onClose}
              disabled={submitting}
            >
              {t(($) => $.common.cancel)}
            </button>
            <button type="submit" className="btn-primary" disabled={submitting}>
              {editingConnectionId ? <EditIcon size={14} /> : <PlusIcon size={14} />}
              <span>
                {submitting
                  ? t(($) => $.common.connecting)
                  : editingConnectionId
                  ? t(($) => $.schedule.updateCalendarBtn)
                  : t(($) => $.schedule.connectCalendarBtn)}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
