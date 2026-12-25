import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  getMailAttachmentData,
  getMailBody,
  getMailInbox,
  listMailAccounts,
  saveMailAttachment,
  type MailAccount,
  type MailAttachment,
  type MailBody,
  type MailInbox,
  type MailMessage,
} from "../../lib/tauri/mail";
import { openExternalUrl } from "../../lib/tauri";
import {
  dateKeyInTimezone,
  formatCommandError,
  formatDateInWorkspaceTimezone,
  formatDayHeading,
  formatInWorkspaceTimezone,
  formatTimeInTimezone,
} from "../../lib/format";
import {
  groupMailByDay,
  linkifyMailText,
  mailAvatarTone,
  mailInitials,
  matchesMailQuery,
  type MailDayGroup,
} from "../../lib/mail";
import { attachmentKind, isPreviewableImage, normalizeContentId, sanitizeMailHtml } from "../../lib/mail-html";
import { intlLocale, useI18n } from "../../lib/i18n";
import {
  AlertIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronUpIcon,
  DownloadIcon,
  FileTextIcon,
  ImageOffIcon,
  InboxIcon,
  MailIcon,
  PaperclipIcon,
  RefreshIcon,
  SearchIcon,
  XIcon,
} from "../shared";

type ReadFilter = "all" | "unread";
type BodyState = { status: "loading" } | { status: "ready"; body: MailBody } | { status: "error"; message: string };

const DAY_OPTIONS = [7, 14, 30] as const;
/** Checks for new mail while the page is open. */
const AUTO_REFRESH_MS = 5 * 60 * 1000;

export function MailView({
  workspaceId,
  workspaceName,
  workspaceTimezone,
  onOpenCalendarSettings,
}: {
  workspaceId: string;
  workspaceName?: string;
  workspaceTimezone: string;
  onOpenCalendarSettings: () => void;
}) {
  const { t, locale, calendarSystem } = useI18n();
  const numFmt = useMemo(() => new Intl.NumberFormat(intlLocale(locale)), [locale]);
  const [accounts, setAccounts] = useState<MailAccount[] | null>(null);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [days, setDays] = useState<number>(14);
  const [inbox, setInbox] = useState<MailInbox | null>(null);
  const [loading, setLoading] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ReadFilter>("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [bodies, setBodies] = useState<Record<string, BodyState>>({});
  const requestRef = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);
  const readerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setAccounts(null);
    void listMailAccounts(workspaceId)
      .then((list) => {
        if (cancelled) return;
        setAccounts(list);
        setAccountId((current) => (current && list.some((a) => a.id === current) ? current : (list[0]?.id ?? null)));
      })
      .catch((err) => {
        if (!cancelled) {
          setAccounts([]);
          setError(formatCommandError(err, locale));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, locale]);

  const loadInbox = useCallback(async () => {
    if (!accountId) return;
    const request = ++requestRef.current;
    setLoading(true);
    setError(null);
    try {
      const next = await getMailInbox(workspaceId, accountId, days);
      if (request !== requestRef.current) return;
      setInbox(next);
      setUpdatedAt(new Date().toISOString());
      setSelectedId((current) => (current && next.messages.some((m) => m.serverId === current) ? current : null));
    } catch (err) {
      if (request === requestRef.current) setError(formatCommandError(err, locale));
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [workspaceId, accountId, days, locale]);

  useEffect(() => {
    setInbox(null);
    setBodies({});
    void loadInbox();
  }, [loadInbox]);

  useEffect(() => {
    if (!accountId) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadInbox();
    }, AUTO_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [accountId, loadInbox]);

  const messages = useMemo(() => inbox?.messages ?? [], [inbox]);
  const unreadCount = useMemo(() => messages.filter((m) => !m.isRead).length, [messages]);
  const visible = useMemo(
    () => messages.filter((m) => (filter === "all" || !m.isRead) && matchesMailQuery(m, query)),
    [messages, filter, query],
  );
  const todayKey = dateKeyInTimezone(new Date().toISOString(), workspaceTimezone);
  const groups = useMemo(
    () => groupMailByDay(visible, workspaceTimezone, todayKey),
    [visible, workspaceTimezone, todayKey],
  );
  const selectedIndex = visible.findIndex((m) => m.serverId === selectedId);
  const selected =
    selectedIndex >= 0 ? visible[selectedIndex] : (messages.find((m) => m.serverId === selectedId) ?? null);
  const account = accounts?.find((a) => a.id === accountId) ?? null;

  const openMessage = useCallback(
    (message: MailMessage) => {
      setSelectedId(message.serverId);
      readerRef.current?.scrollTo({ top: 0 });
      if (!inbox || !accountId) return;
      const key = message.serverId;
      setBodies((curr) => {
        if (curr[key]?.status === "ready" || curr[key]?.status === "loading") return curr;
        void getMailBody(workspaceId, accountId, inbox.folderId, key)
          .then((body) =>
            setBodies((next) => ({
              ...next,
              [key]: { status: "ready", body },
            })),
          )
          .catch((err) =>
            setBodies((next) => ({
              ...next,
              [key]: {
                status: "error",
                message: formatCommandError(err, locale),
              },
            })),
          );
        return { ...curr, [key]: { status: "loading" } };
      });
    },
    [inbox, accountId, workspaceId, locale],
  );

  const step = useCallback(
    (delta: number) => {
      if (visible.length === 0) return;
      const from = selectedIndex < 0 ? (delta > 0 ? -1 : visible.length) : selectedIndex;
      const next = visible[Math.min(visible.length - 1, Math.max(0, from + delta))];
      if (!next) return;
      openMessage(next);
      listRef.current
        ?.querySelector<HTMLElement>(`[data-mail-id="${CSS.escape(next.serverId)}"]`)
        ?.scrollIntoView({ block: "nearest" });
    },
    [visible, selectedIndex, openMessage],
  );

  function handleClientKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (target.closest("input, select, textarea")) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowDown" || event.key === "j") {
      event.preventDefault();
      step(1);
    } else if (event.key === "ArrowUp" || event.key === "k") {
      event.preventDefault();
      step(-1);
    } else if (event.key === "Escape" && selectedId) {
      event.preventDefault();
      setSelectedId(null);
    }
  }

  const sender = (m: MailMessage) => m.fromName ?? m.fromEmail ?? t(($) => $.mail.unknownSender);
  const rowTime = (iso: string | null) => {
    if (!iso) return "";
    return dateKeyInTimezone(iso, workspaceTimezone) === todayKey
      ? formatTimeInTimezone(iso, workspaceTimezone, locale)
      : formatDateInWorkspaceTimezone(iso, workspaceTimezone, locale, calendarSystem);
  };
  const groupLabel = (group: MailDayGroup) =>
    group.kind === "today"
      ? t(($) => $.mail.groupToday)
      : group.kind === "yesterday"
        ? t(($) => $.mail.groupYesterday)
        : group.kind === "undated"
          ? t(($) => $.mail.groupUndated)
          : formatDayHeading(group.key, locale, calendarSystem);

  const summary = !accountId
    ? t(($) => $.mail.subtitle)
    : inbox
      ? [
          unreadCount > 0 ? t(($) => $.mail.summaryUnread, { count: unreadCount }) : t(($) => $.mail.summaryAllRead),
          t(($) => $.mail.summaryTotal, { count: messages.length }),
          account?.name,
        ]
          .filter(Boolean)
          .join(" · ")
      : t(($) => $.mail.loading);

  const refreshLabel = loading
    ? t(($) => $.mail.refreshing)
    : updatedAt
      ? t(($) => $.mail.updatedAt, {
          time: formatTimeInTimezone(updatedAt, workspaceTimezone, locale),
        })
      : t(($) => $.mail.refresh);

  const noAccount = accounts !== null && accounts.length === 0;

  return (
    <section className="daily-stage task-board-stage mail-stage" aria-labelledby="mail-heading">
      <header className="task-board-header">
        <div className="task-board-heading">
          <div className="task-board-eyebrow">
            <span className="task-board-workspace-dot" aria-hidden="true" />
            <span>{t(($) => $.nav.workspaceEyebrow)}</span>
            {workspaceName && (
              <>
                <span className="task-board-eyebrow-separator" aria-hidden="true">
                  ·
                </span>
                <span className="task-board-workspace-name">{workspaceName}</span>
              </>
            )}
          </div>
          <div className="task-board-title-row">
            <h1 id="mail-heading">{t(($) => $.mail.title)}</h1>
          </div>
          <p className="task-board-subtitle">{summary}</p>
        </div>

        {!noAccount && (
          <div className="task-board-header-end">
            <div className="task-board-actions">
              {accounts && accounts.length > 1 && (
                <select
                  className="quiet-select mail-account-select"
                  aria-label={t(($) => $.mail.accountLabel)}
                  value={accountId ?? ""}
                  onChange={(e) => setAccountId(e.target.value)}
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                className={`today-timeline-sync-pill mail-refresh-pill ${loading ? "is-syncing" : ""}`}
                disabled={loading || !accountId}
                aria-label={t(($) => $.mail.refresh)}
                data-tooltip={t(($) => $.mail.refreshHint)}
                onClick={() => void loadInbox()}
              >
                <RefreshIcon size={13} className={loading ? "spin" : undefined} />
                <span className="tabular-nums">{refreshLabel}</span>
              </button>
            </div>
          </div>
        )}
      </header>

      {error && (
        <div className="banner-error mail-banner" role="alert">
          <AlertIcon size={15} />
          <span dir="auto">{error}</span>
        </div>
      )}

      {noAccount ? (
        <div className="today-board-card mail-onboarding">
          <span className="mail-onboarding-icon" aria-hidden="true">
            <MailIcon size={26} />
          </span>
          <h2>{t(($) => $.mail.noAccountTitle)}</h2>
          <p>{t(($) => $.mail.noAccount)}</p>
          <button type="button" className="task-board-create-btn" onClick={onOpenCalendarSettings}>
            {t(($) => $.mail.connectAccount)}
          </button>
        </div>
      ) : (
        <div
          className={`today-board-card mail-client ${selected ? "has-selection" : ""}`}
          onKeyDown={handleClientKeyDown}
        >
          <div className="mail-list-pane">
            <div className="mail-list-head">
              <label className="mail-search">
                <SearchIcon size={15} aria-hidden="true" />
                <input
                  type="search"
                  dir="auto"
                  value={query}
                  placeholder={t(($) => $.mail.searchPlaceholder)}
                  aria-label={t(($) => $.mail.searchPlaceholder)}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {query && (
                  <button
                    type="button"
                    className="mail-search-clear"
                    aria-label={t(($) => $.mail.clearSearch)}
                    onClick={() => setQuery("")}
                  >
                    <XIcon size={13} />
                  </button>
                )}
              </label>
              <div className="mail-list-controls">
                <div className="mail-tabs" role="tablist" aria-label={t(($) => $.mail.filterLabel)}>
                  {(["all", "unread"] as const).map((key) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={filter === key}
                      className="mail-tab"
                      onClick={() => setFilter(key)}
                    >
                      {key === "all" ? t(($) => $.mail.filterAll) : t(($) => $.mail.filterUnread)}
                      {key === "unread" && unreadCount > 0 && (
                        <span className="mail-tab-count tabular-nums">{numFmt.format(unreadCount)}</span>
                      )}
                    </button>
                  ))}
                </div>
                <select
                  className="quiet-select"
                  aria-label={t(($) => $.mail.rangeLabel)}
                  value={days}
                  onChange={(e) => setDays(Number(e.target.value))}
                >
                  {DAY_OPTIONS.map((d) => (
                    <option key={d} value={d}>
                      {t(($) => $.mail.lastDays, { count: d })}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="mail-list-scroll" ref={listRef}>
              {!inbox && (loading || accounts === null) ? (
                <ul className="mail-skeleton" aria-label={t(($) => $.mail.loading)}>
                  {Array.from({ length: 7 }, (_, i) => (
                    <li key={i}>
                      <span className="mail-skeleton-avatar" />
                      <span className="mail-skeleton-lines">
                        <span />
                        <span />
                        <span />
                      </span>
                    </li>
                  ))}
                </ul>
              ) : visible.length === 0 ? (
                <div className="mail-list-empty">
                  <InboxIcon size={28} />
                  <p>
                    {query.trim()
                      ? t(($) => $.mail.noResults)
                      : filter === "unread"
                        ? t(($) => $.mail.noUnread)
                        : t(($) => $.mail.empty)}
                  </p>
                </div>
              ) : (
                groups.map((group) => (
                  <section key={group.key} className="mail-group" aria-label={groupLabel(group)}>
                    <h2 className="mail-group-head">{groupLabel(group)}</h2>
                    <ul className="mail-rows">
                      {group.messages.map((m) => {
                        const isSelected = m.serverId === selectedId;
                        return (
                          <li key={m.serverId}>
                            <button
                              type="button"
                              data-mail-id={m.serverId}
                              className={`mail-row ${m.isRead ? "" : "is-unread"} ${isSelected ? "is-selected" : ""}`}
                              aria-current={isSelected ? "true" : undefined}
                              onClick={() => openMessage(m)}
                            >
                              <MailAvatar message={m} />
                              <span className="mail-row-copy">
                                <span className="mail-row-line">
                                  <span className="mail-row-sender" dir="auto">
                                    {sender(m)}
                                  </span>
                                  <span className="mail-row-time tabular-nums">{rowTime(m.receivedAt)}</span>
                                </span>
                                <span className="mail-row-line">
                                  <span className="mail-row-subject" dir="auto">
                                    {m.subject || t(($) => $.mail.noSubject)}
                                  </span>
                                  <span className="mail-row-marks">
                                    {m.importance === 2 && (
                                      <span
                                        className="mail-mark-important"
                                        role="img"
                                        aria-label={t(($) => $.mail.highImportance)}
                                        title={t(($) => $.mail.highImportance)}
                                      >
                                        !
                                      </span>
                                    )}
                                    {m.hasAttachments && (
                                      <PaperclipIcon size={13} aria-label={t(($) => $.mail.hasAttachments)} />
                                    )}
                                  </span>
                                </span>
                                {m.preview && (
                                  <span className="mail-row-preview" dir="auto">
                                    {m.preview}
                                  </span>
                                )}
                              </span>
                              {!m.isRead && (
                                <span className="mail-unread-dot" role="img" aria-label={t(($) => $.mail.unread)} />
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ))
              )}
            </div>
          </div>

          <article
            className="mail-reader"
            aria-live="polite"
            aria-label={selected ? undefined : t(($) => $.mail.selectToRead)}
          >
            {!selected ? (
              <div className="mail-reader-empty">
                <span className="mail-reader-empty-icon" aria-hidden="true">
                  <MailIcon size={26} />
                </span>
                <p>{t(($) => $.mail.selectToRead)}</p>
                {visible.length > 0 && <p className="mail-reader-hint">{t(($) => $.mail.keyboardHint)}</p>}
              </div>
            ) : (
              <>
                <div className="mail-reader-bar">
                  <button
                    type="button"
                    className="icon-btn mail-reader-back"
                    aria-label={t(($) => $.mail.backToList)}
                    title={t(($) => $.mail.backToList)}
                    onClick={() => setSelectedId(null)}
                  >
                    <ChevronLeftIcon size={16} className="rtl-flip" />
                  </button>
                  {selectedIndex >= 0 && (
                    <span className="mail-reader-position tabular-nums">
                      {t(($) => $.mail.position, {
                        index: numFmt.format(selectedIndex + 1),
                        total: numFmt.format(visible.length),
                      })}
                    </span>
                  )}
                  <span className="mail-reader-bar-spacer" />
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t(($) => $.mail.previous)}
                    title={t(($) => $.mail.previous)}
                    disabled={selectedIndex <= 0}
                    onClick={() => step(-1)}
                  >
                    <ChevronUpIcon size={16} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t(($) => $.mail.next)}
                    title={t(($) => $.mail.next)}
                    disabled={selectedIndex < 0 || selectedIndex >= visible.length - 1}
                    onClick={() => step(1)}
                  >
                    <ChevronDownIcon size={16} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn mail-reader-close"
                    aria-label={t(($) => $.mail.closeReader)}
                    title={t(($) => $.mail.closeReader)}
                    onClick={() => setSelectedId(null)}
                  >
                    <XIcon size={16} />
                  </button>
                </div>

                <div className="mail-reader-scroll" ref={readerRef}>
                  <div className="mail-reader-inner">
                    <h2 className="mail-reader-subject" dir="auto">
                      {selected.subject || t(($) => $.mail.noSubject)}
                      {selected.importance === 2 && (
                        <span className="mail-important-badge">{t(($) => $.mail.highImportance)}</span>
                      )}
                    </h2>

                    <div className="mail-sender-card">
                      <MailAvatar message={selected} large />
                      <div className="mail-sender-copy">
                        <div className="mail-sender-line">
                          <span className="mail-sender-name" dir="auto">
                            {sender(selected)}
                          </span>
                          {selected.fromName && selected.fromEmail && (
                            <span className="mail-sender-address" dir="ltr">
                              {selected.fromEmail}
                            </span>
                          )}
                        </div>
                        {selected.to && (
                          <div className="mail-recipients" dir="auto">
                            <span className="mail-recipients-label">{t(($) => $.mail.to)}</span> {selected.to}
                          </div>
                        )}
                        {selected.cc && (
                          <div className="mail-recipients" dir="auto">
                            <span className="mail-recipients-label">{t(($) => $.mail.cc)}</span> {selected.cc}
                          </div>
                        )}
                      </div>
                      {selected.receivedAt && (
                        <time className="mail-sender-time tabular-nums" dateTime={selected.receivedAt}>
                          {formatInWorkspaceTimezone(selected.receivedAt, workspaceTimezone, locale, calendarSystem)}
                        </time>
                      )}
                    </div>

                    <MailBodyView
                      state={bodies[selected.serverId]}
                      preview={selected.preview}
                      workspaceId={workspaceId}
                      accountId={accountId}
                    />
                  </div>
                </div>
              </>
            )}
          </article>
        </div>
      )}
    </section>
  );
}

function MailAvatar({ message, large = false }: { message: MailMessage; large?: boolean }) {
  const key = message.fromEmail ?? message.fromName ?? "?";
  return (
    <span className={`mail-avatar mail-tone-${mailAvatarTone(key)} ${large ? "is-large" : ""}`} aria-hidden="true">
      {mailInitials(message.fromName, message.fromEmail)}
    </span>
  );
}

function MailBodyView({
  state,
  preview,
  workspaceId,
  accountId,
}: {
  state: BodyState | undefined;
  preview: string;
  workspaceId: string;
  accountId: string | null;
}) {
  const { t } = useI18n();
  const body = state?.status === "ready" ? state.body : null;
  const sanitized = useMemo(() => (body?.html ? sanitizeMailHtml(body.html) : null), [body]);
  const inlineImages = useInlineImages(workspaceId, accountId, body, sanitized?.inlineImageIds);

  if (!state || state.status === "loading") {
    return (
      <div className="mail-body is-loading" aria-busy="true">
        {preview && <p dir="auto">{preview}</p>}
        <span className="mail-body-shimmer" />
        <span className="mail-body-shimmer is-short" />
        <p className="mail-body-note">{t(($) => $.mail.loadingBody)}</p>
      </div>
    );
  }
  if (state.status === "error" || !body) {
    return (
      <div className="banner-error mail-banner" role="alert">
        <AlertIcon size={15} />
        <span dir="auto">{state.status === "error" ? state.message : ""}</span>
      </div>
    );
  }

  // Inline images the HTML shows itself are part of the message, not files to list.
  const shownInline = new Set(sanitized?.inlineImageIds ?? []);
  const files = body.attachments.filter((a) => !(a.contentId && shownInline.has(normalizeContentId(a.contentId))));

  return (
    <>
      {files.length > 0 && accountId && (
        <MailAttachments attachments={files} workspaceId={workspaceId} accountId={accountId} />
      )}
      {sanitized ? (
        <>
          {sanitized.remoteImages > 0 && (
            <p className="mail-remote-note">
              <ImageOffIcon size={14} />
              {t(($) => $.mail.remoteImagesBlocked)}
            </p>
          )}
          <MailHtmlFrame document={sanitized.document} inlineImages={inlineImages} />
        </>
      ) : (
        <div className="mail-body" dir="auto">
          {body.text ? (
            linkifyMailText(body.text).map((segment, i) =>
              segment.type === "link" ? (
                <a
                  key={i}
                  href={segment.value}
                  dir="ltr"
                  onClick={(event) => {
                    event.preventDefault();
                    void openExternalUrl(segment.value);
                  }}
                >
                  {segment.value}
                </a>
              ) : (
                <span key={i}>{segment.value}</span>
              ),
            )
          ) : (
            <span className="mail-body-note">{t(($) => $.mail.emptyBody)}</span>
          )}
        </div>
      )}
      {body.truncated && <p className="mail-body-note">{t(($) => $.mail.truncated)}</p>}
    </>
  );
}

/** Inline images larger than this stay hidden rather than slow the reader down. */
const MAX_INLINE_IMAGE_BYTES = 5 * 1024 * 1024;
/** Image attachments up to this size get a thumbnail. */
const MAX_THUMBNAIL_BYTES = 8 * 1024 * 1024;
/** Downloaded attachment data for this session, as data URLs. */
const attachmentDataCache = new Map<string, Promise<string>>();

function attachmentDataUrl(workspaceId: string, accountId: string, attachment: MailAttachment): Promise<string> {
  const key = `${workspaceId}:${accountId}:${attachment.fileReference}`;
  let pending = attachmentDataCache.get(key);
  if (!pending) {
    if (attachmentDataCache.size > 80) attachmentDataCache.clear();
    pending = getMailAttachmentData(workspaceId, accountId, attachment.fileReference).then(
      (data) => `data:${imageType(attachment, data.contentType)};base64,${data.dataBase64}`,
    );
    pending.catch(() => attachmentDataCache.delete(key));
    attachmentDataCache.set(key, pending);
  }
  return pending;
}

function imageType(attachment: MailAttachment, fromServer: string | null): string {
  const declared = (fromServer ?? attachment.contentType ?? "").split(";")[0].trim().toLowerCase();
  if (/^image\/(png|gif|jpe?g|webp|bmp)$/.test(declared)) return declared;
  const ext = /\.([a-z]+)$/i.exec(attachment.name)?.[1]?.toLowerCase();
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "gif" || ext === "webp" || ext === "bmp") return `image/${ext}`;
  return "image/png";
}

/** Data URLs for the `cid:` images an HTML body references, keyed by content id. */
function useInlineImages(
  workspaceId: string,
  accountId: string | null,
  body: MailBody | null,
  ids: string[] | undefined,
): Record<string, string> {
  const [images, setImages] = useState<Record<string, string>>({});
  useEffect(() => {
    setImages({});
    if (!accountId || !body || !ids?.length) return;
    let cancelled = false;
    const wanted = new Set(ids);
    for (const attachment of body.attachments) {
      const id = attachment.contentId ? normalizeContentId(attachment.contentId) : null;
      if (!id || !wanted.has(id) || (attachment.size ?? 0) > MAX_INLINE_IMAGE_BYTES) continue;
      void attachmentDataUrl(workspaceId, accountId, attachment)
        .then((url) => {
          if (!cancelled) setImages((current) => ({ ...current, [id]: url }));
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [workspaceId, accountId, body, ids]);
  return images;
}

/**
 * The HTML body in a sandboxed frame: the sender's styles apply inside it only, and
 * nothing in it can run. The frame grows to fit, so the reader scrolls as one page.
 */
function MailHtmlFrame({ document, inlineImages }: { document: string; inlineImages: Record<string, string> }) {
  const { t } = useI18n();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const observerRef = useRef<ResizeObserver | null>(null);
  const [height, setHeight] = useState(240);

  const measure = useCallback(() => {
    const doc = frameRef.current?.contentDocument;
    if (!doc?.documentElement) return;
    setHeight(Math.ceil(Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight ?? 0)));
  }, []);

  const fillImages = useCallback(() => {
    const doc = frameRef.current?.contentDocument;
    if (!doc) return;
    for (const image of Array.from(doc.querySelectorAll<HTMLImageElement>("img[data-mail-cid]"))) {
      const url = inlineImages[image.getAttribute("data-mail-cid") ?? ""];
      if (url && image.getAttribute("src") !== url) image.setAttribute("src", url);
    }
  }, [inlineImages]);

  useEffect(fillImages, [fillImages]);
  useEffect(() => () => observerRef.current?.disconnect(), []);

  function handleLoad() {
    const doc = frameRef.current?.contentDocument;
    if (!doc) return;
    // Links open in the browser; nothing navigates the frame itself.
    doc.addEventListener(
      "click",
      (event) => {
        const anchor = (event.target as Element | null)?.closest?.("a[href]");
        if (!anchor) return;
        event.preventDefault();
        const href = anchor.getAttribute("href") ?? "";
        if (/^https?:\/\//i.test(href)) void openExternalUrl(href);
      },
      true,
    );
    // Images change the height as they arrive.
    doc.addEventListener("load", measure, true);
    observerRef.current?.disconnect();
    if (typeof ResizeObserver !== "undefined") {
      observerRef.current = new ResizeObserver(measure);
      observerRef.current.observe(doc.documentElement);
    }
    fillImages();
    measure();
  }

  return (
    <div className="mail-html">
      <iframe
        ref={frameRef}
        className="mail-html-frame"
        title={t(($) => $.mail.messageFrameTitle)}
        sandbox="allow-same-origin"
        srcDoc={document}
        style={{ height }}
        onLoad={handleLoad}
      />
    </div>
  );
}

type SaveState = { status: "saving" } | { status: "saved"; opened: boolean } | { status: "error"; message: string };

function MailAttachments({
  attachments,
  workspaceId,
  accountId,
}: {
  attachments: MailAttachment[];
  workspaceId: string;
  accountId: string;
}) {
  const { t, locale } = useI18n();
  const [saving, setSaving] = useState<Record<string, SaveState>>({});
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    for (const attachment of attachments) {
      if (!isPreviewableImage(attachment.name, attachment.contentType)) continue;
      if ((attachment.size ?? 0) > MAX_THUMBNAIL_BYTES) continue;
      void attachmentDataUrl(workspaceId, accountId, attachment)
        .then((url) => {
          if (!cancelled)
            setThumbnails((current) => ({
              ...current,
              [attachment.fileReference]: url,
            }));
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [attachments, workspaceId, accountId]);

  async function save(attachment: MailAttachment, open: boolean) {
    const key = attachment.fileReference;
    if (saving[key]?.status === "saving") return;
    setSaving((current) => ({ ...current, [key]: { status: "saving" } }));
    try {
      const result = await saveMailAttachment(workspaceId, accountId, attachment, open);
      setSaving((current) => ({
        ...current,
        [key]: { status: "saved", opened: result.opened },
      }));
    } catch (err) {
      setSaving((current) => ({
        ...current,
        [key]: { status: "error", message: formatCommandError(err, locale) },
      }));
    }
  }

  const images = attachments.filter((a) => isPreviewableImage(a.name, a.contentType));
  const files = attachments.filter((a) => !isPreviewableImage(a.name, a.contentType));

  const card = (attachment: MailAttachment) => {
    const state = saving[attachment.fileReference];
    const thumbnail = thumbnails[attachment.fileReference];
    const isImage = isPreviewableImage(attachment.name, attachment.contentType);
    const kind = attachmentKind(attachment.name);
    const detail =
      state?.status === "saving"
        ? t(($) => $.mail.downloading)
        : state?.status === "saved"
          ? t(($) => $.mail.savedToDownloads)
          : state?.status === "error"
            ? t(($) => $.mail.attachmentFailed)
            : formatFileSize(attachment.size, locale);
    return (
      <li
        key={attachment.fileReference}
        className={`mail-attachment ${isImage ? "is-image" : ""} ${state ? `is-${state.status}` : ""}`}
      >
        <button
          type="button"
          className="mail-attachment-open"
          title={state?.status === "error" ? state.message : attachment.name}
          aria-label={t(($) => $.mail.openAttachment, {
            name: attachment.name,
          })}
          aria-busy={state?.status === "saving"}
          onClick={() => void save(attachment, true)}
        >
          {isImage && (
            <span className="mail-attachment-thumb" aria-hidden="true">
              {thumbnail ? <img src={thumbnail} alt="" /> : <span className="mail-attachment-thumb-wait" />}
            </span>
          )}
          <span className="mail-attachment-row">
            <span className={`mail-attachment-kind mail-kind-${kindTone(kind)}`} aria-hidden="true">
              {kind.length > 4 ? <FileTextIcon size={14} /> : kind}
            </span>
            <span className="mail-attachment-copy">
              <span className="mail-attachment-name" dir="auto">
                {attachment.name}
              </span>
              <span className="mail-attachment-meta tabular-nums">{detail}</span>
            </span>
          </span>
        </button>
        <button
          type="button"
          className="icon-btn mail-attachment-reveal"
          aria-label={t(($) => $.mail.showInFolder)}
          title={t(($) => $.mail.showInFolder)}
          onClick={() => void save(attachment, false)}
        >
          <DownloadIcon size={14} />
        </button>
      </li>
    );
  };

  return (
    <section className="mail-attachments" aria-label={t(($) => $.mail.attachments)}>
      <h3 className="mail-attachments-title">
        <PaperclipIcon size={14} />
        {t(($) => $.mail.attachmentsCount, { count: attachments.length })}
      </h3>
      {images.length > 0 && <ul className="mail-attachment-grid is-images">{images.map(card)}</ul>}
      {files.length > 0 && <ul className="mail-attachment-grid">{files.map(card)}</ul>}
    </section>
  );
}

/** Colour family of a file badge, so documents, sheets and archives are told apart at a glance. */
function kindTone(kind: string): string {
  if (kind === "PDF") return "pdf";
  if (["XLS", "XLSX", "CSV", "ODS", "NUMBERS"].includes(kind)) return "sheet";
  if (["DOC", "DOCX", "RTF", "ODT", "TXT", "MD", "PAGES"].includes(kind)) return "doc";
  if (["PPT", "PPTX", "KEY", "ODP"].includes(kind)) return "slides";
  if (["ZIP", "RAR", "7Z", "GZ", "TAR"].includes(kind)) return "archive";
  if (["PNG", "JPG", "JPEG", "GIF", "WEBP", "BMP", "HEIC", "SVG"].includes(kind)) return "image";
  return "other";
}

function formatFileSize(bytes: number | null, locale: string): string {
  if (bytes == null) return "";
  const kb = bytes / 1024;
  const [value, unit] = kb >= 1024 ? [kb / 1024, "megabyte"] : [Math.max(kb, 1), "kilobyte"];
  return new Intl.NumberFormat(intlLocale(locale), {
    style: "unit",
    unit,
    unitDisplay: "short",
    maximumFractionDigits: value < 10 ? 1 : 0,
  }).format(value);
}
