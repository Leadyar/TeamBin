//! Calendar events from meeting-invitation emails in an IMAP mailbox.
//!
//! IMAP has no calendar of its own. Invitations arrive as messages carrying a
//! `text/calendar` part, so this scans recent mail for such parts and feeds them to
//! the ICS parser. `METHOD:CANCEL` messages mark the matching events as cancelled.

use std::collections::HashMap;
use std::time::Duration;

use async_imap::Client;
use chrono::{DateTime, Utc};
use futures::TryStreamExt;
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::TcpStream;
use tokio_rustls::rustls::pki_types::ServerName;
use tokio_rustls::TlsConnector;

use super::calendars::{parse_ics_events_within_window, CalendarSyncError, ParsedCalendarEvent};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_MESSAGES: usize = 300;
const MAX_MESSAGE_BYTES: u32 = 5 * 1024 * 1024;
const SEARCH_DAYS: i64 = 120;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImapSecurity {
    /// Implicit TLS (usually port 993).
    Tls,
    /// Plain connection upgraded with STARTTLS (usually port 143).
    StartTls,
    /// No encryption.
    None,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImapAddress {
    pub security: ImapSecurity,
    pub host: String,
    pub port: u16,
    pub folder: String,
}

fn percent_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() + 0 {
            if let Ok(value) = u8::from_str_radix(&raw[i + 1..i + 3], 16) {
                out.push(value);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Parses `imaps://host[:port][/folder]`, `imap+starttls://…` and `imap://…`.
pub fn parse_imap_address(raw: &str) -> Result<ImapAddress, CalendarSyncError> {
    let raw = raw.trim();
    let (security, rest, default_port) = if let Some(rest) = raw.strip_prefix("imaps://") {
        (ImapSecurity::Tls, rest, 993)
    } else if let Some(rest) = raw.strip_prefix("imap+starttls://") {
        (ImapSecurity::StartTls, rest, 143)
    } else if let Some(rest) = raw.strip_prefix("imap://") {
        (ImapSecurity::None, rest, 143)
    } else if !raw.contains("://") && !raw.is_empty() {
        (ImapSecurity::Tls, raw, 993)
    } else {
        return Err(CalendarSyncError::InvalidSource);
    };
    let (authority, folder) = match rest.split_once('/') {
        Some((authority, folder)) => (authority, percent_decode(folder)),
        None => (rest, String::new()),
    };
    let (host, port) = match authority.rsplit_once(':') {
        Some((host, port)) => (
            host,
            port.parse::<u16>()
                .map_err(|_| CalendarSyncError::InvalidSource)?,
        ),
        None => (authority, default_port),
    };
    if host.trim().is_empty() || host.contains(char::is_whitespace) {
        return Err(CalendarSyncError::InvalidSource);
    }
    Ok(ImapAddress {
        security,
        host: host.trim().to_owned(),
        port,
        folder: if folder.trim().is_empty() {
            "INBOX".to_owned()
        } else {
            folder
        },
    })
}

/// The canonical stored form of an IMAP address.
pub fn format_imap_address(address: &ImapAddress) -> String {
    let scheme = match address.security {
        ImapSecurity::Tls => "imaps",
        ImapSecurity::StartTls => "imap+starttls",
        ImapSecurity::None => "imap",
    };
    let mut folder = String::new();
    for b in address.folder.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b'/' => {
                folder.push(b as char)
            }
            _ => folder.push_str(&format!("%{b:02X}")),
        }
    }
    format!("{scheme}://{}:{}/{folder}", address.host, address.port)
}

fn imap_error(err: async_imap::error::Error) -> CalendarSyncError {
    CalendarSyncError::Network(format!("IMAP: {err}"))
}

fn tls_connector() -> Result<TlsConnector, CalendarSyncError> {
    // Same verification and pinned certificates as the shared HTTP client.
    let config = crate::infrastructure::tls::client_config()
        .map_err(|err| CalendarSyncError::Network(format!("TLS setup failed: {err}")))?;
    Ok(TlsConnector::from(config))
}

async fn tls_handshake(
    connector: &TlsConnector,
    host: &str,
    stream: TcpStream,
) -> Result<tokio_rustls::client::TlsStream<TcpStream>, CalendarSyncError> {
    let name =
        ServerName::try_from(host.to_owned()).map_err(|_| CalendarSyncError::InvalidSource)?;
    tokio::time::timeout(CONNECT_TIMEOUT, connector.connect(name, stream))
        .await
        .map_err(|_| CalendarSyncError::Network("TLS handshake timed out".to_owned()))?
        .map_err(|err| {
            CalendarSyncError::Network(format!(
                "TLS handshake with {host} failed: {err}. If the server uses a private certificate, review it in Settings > Certificates"
            ))
        })
}

pub async fn fetch_imap_invitations(
    address: &ImapAddress,
    username: &str,
    password: &str,
    time_min_utc: &str,
    time_max_utc: &str,
) -> Result<Vec<ParsedCalendarEvent>, CalendarSyncError> {
    let tcp = tokio::time::timeout(
        CONNECT_TIMEOUT,
        TcpStream::connect((address.host.as_str(), address.port)),
    )
    .await
    .map_err(|_| {
        CalendarSyncError::Network(format!(
            "connecting to {}:{} timed out (is the VPN connected?)",
            address.host, address.port
        ))
    })?
    .map_err(|err| {
        CalendarSyncError::Network(format!(
            "could not connect to {}:{}: {err}",
            address.host, address.port
        ))
    })?;

    let window_start = DateTime::parse_from_rfc3339(time_min_utc)
        .ok()
        .map(|d| d.with_timezone(&Utc));
    let window_end = DateTime::parse_from_rfc3339(time_max_utc)
        .ok()
        .map(|d| d.with_timezone(&Utc));

    match address.security {
        ImapSecurity::None => {
            let mut client = Client::new(tcp);
            read_greeting(&mut client).await?;
            scan_mailbox(
                client,
                address,
                username,
                password,
                window_start,
                window_end,
            )
            .await
        }
        ImapSecurity::Tls => {
            let connector = tls_connector()?;
            let tls = tls_handshake(&connector, &address.host, tcp).await?;
            let mut client = Client::new(tls);
            read_greeting(&mut client).await?;
            scan_mailbox(
                client,
                address,
                username,
                password,
                window_start,
                window_end,
            )
            .await
        }
        ImapSecurity::StartTls => {
            let connector = tls_connector()?;
            let mut plain = Client::new(tcp);
            read_greeting(&mut plain).await?;
            plain
                .run_command_and_check_ok("STARTTLS", None)
                .await
                .map_err(imap_error)?;
            let tls = tls_handshake(&connector, &address.host, plain.into_inner()).await?;
            let client = Client::new(tls);
            scan_mailbox(
                client,
                address,
                username,
                password,
                window_start,
                window_end,
            )
            .await
        }
    }
}

async fn read_greeting<T>(client: &mut Client<T>) -> Result<(), CalendarSyncError>
where
    T: AsyncRead + AsyncWrite + Unpin + std::fmt::Debug + Send,
{
    match tokio::time::timeout(CONNECT_TIMEOUT, client.read_response()).await {
        Ok(Some(Ok(_))) => Ok(()),
        Ok(Some(Err(err))) => Err(CalendarSyncError::Network(format!("IMAP greeting: {err}"))),
        Ok(None) => Err(CalendarSyncError::Network(
            "the server closed the connection before greeting".to_owned(),
        )),
        Err(_) => Err(CalendarSyncError::Network(
            "the server did not send an IMAP greeting".to_owned(),
        )),
    }
}

async fn scan_mailbox<T>(
    client: Client<T>,
    address: &ImapAddress,
    username: &str,
    password: &str,
    window_start: Option<DateTime<Utc>>,
    window_end: Option<DateTime<Utc>>,
) -> Result<Vec<ParsedCalendarEvent>, CalendarSyncError>
where
    T: AsyncRead + AsyncWrite + Unpin + std::fmt::Debug + Send,
{
    let mut session = client
        .login(username, password)
        .await
        .map_err(|(err, _)| match err {
            async_imap::error::Error::No(message) => CalendarSyncError::AuthRejected {
                status: 401,
                hint: format!(
                    ". Signed in as \"{username}\" ({message}). Exchange accepts DOMAIN\\user, user@domain or the short user name; check which one your mailbox uses and that IMAP is enabled for it"
                ),
            },
            other => imap_error(other),
        })?;

    session.select(&address.folder).await.map_err(|err| {
        CalendarSyncError::Network(format!("cannot open folder '{}': {err}", address.folder))
    })?;

    let since = (Utc::now() - chrono::Duration::days(SEARCH_DAYS))
        .format("%d-%b-%Y")
        .to_string();
    let mut uids: Vec<u32> = session
        .uid_search(format!("SINCE {since}"))
        .await
        .map_err(imap_error)?
        .into_iter()
        .collect();
    uids.sort_unstable();
    if uids.len() > MAX_MESSAGES {
        uids.drain(..uids.len() - MAX_MESSAGES);
    }

    let mut candidates: Vec<u32> = Vec::new();
    if !uids.is_empty() {
        let set = uids
            .iter()
            .map(u32::to_string)
            .collect::<Vec<_>>()
            .join(",");
        let fetches: Vec<_> = session
            .uid_fetch(&set, "(UID RFC822.SIZE BODYSTRUCTURE)")
            .await
            .map_err(imap_error)?
            .try_collect()
            .await
            .map_err(imap_error)?;
        for fetch in &fetches {
            let (Some(uid), Some(structure)) = (fetch.uid, fetch.bodystructure()) else {
                continue;
            };
            if fetch.size.is_some_and(|size| size > MAX_MESSAGE_BYTES) {
                continue;
            }
            let shape = format!("{structure:?}").to_ascii_lowercase();
            if shape.contains("calendar") || shape.contains(".ics") || shape.contains("/ics") {
                candidates.push(uid);
            }
        }
        candidates.sort_unstable();
    }

    let mut events: HashMap<String, ParsedCalendarEvent> = HashMap::new();
    for uid in candidates {
        let messages: Vec<_> = session
            .uid_fetch(uid.to_string(), "BODY.PEEK[]")
            .await
            .map_err(imap_error)?
            .try_collect()
            .await
            .map_err(imap_error)?;
        let Some(raw) = messages.iter().find_map(|m| m.body()) else {
            continue;
        };
        for ics in extract_calendar_parts(raw) {
            if ics.to_ascii_uppercase().contains("METHOD:CANCEL") {
                apply_cancellation(&mut events, &ics, window_start, window_end);
                continue;
            }
            for event in parse_ics_events_within_window(&ics, window_start, window_end) {
                events.insert(event.external_uid.clone(), event);
            }
        }
    }
    let _ = session.logout().await;

    let mut result: Vec<ParsedCalendarEvent> = events.into_values().collect();
    result.sort_by(|a, b| a.starts_at.cmp(&b.starts_at));
    Ok(result)
}

/// Marks what a `METHOD:CANCEL` message names: one occurrence when it has a `RECURRENCE-ID`,
/// otherwise the meeting with all its occurrences. The message may leave out the times.
fn apply_cancellation(
    events: &mut HashMap<String, ParsedCalendarEvent>,
    ics: &str,
    window_start: Option<DateTime<Utc>>,
    window_end: Option<DateTime<Utc>>,
) {
    for mut event in parse_ics_events_within_window(ics, window_start, window_end) {
        event.cancelled = true;
        events.insert(event.external_uid.clone(), event);
    }
    if ics.to_ascii_uppercase().contains("RECURRENCE-ID") {
        return;
    }
    for uid in ics_uids(ics) {
        for (key, event) in events.iter_mut() {
            if key
                .strip_prefix(&uid)
                .is_some_and(|rest| rest.is_empty() || rest.starts_with('_'))
            {
                event.cancelled = true;
            }
        }
    }
}

/// Calendar bodies from a raw RFC 822 message, including nested multipart messages.
pub fn extract_calendar_parts(raw: &[u8]) -> Vec<String> {
    fn walk(part: &mailparse::ParsedMail<'_>, out: &mut Vec<String>) {
        let mime = part.ctype.mimetype.to_ascii_lowercase();
        let named_ics = part
            .ctype
            .params
            .get("name")
            .is_some_and(|name| name.to_ascii_lowercase().ends_with(".ics"))
            || part
                .get_content_disposition()
                .params
                .get("filename")
                .is_some_and(|name| name.to_ascii_lowercase().ends_with(".ics"));
        if mime == "text/calendar" || mime == "application/ics" || named_ics {
            if let Ok(body) = part.get_body() {
                if body.contains("BEGIN:VCALENDAR") {
                    out.push(body);
                }
            }
        }
        for sub in &part.subparts {
            walk(sub, out);
        }
    }
    let mut out = Vec::new();
    if let Ok(parsed) = mailparse::parse_mail(raw) {
        walk(&parsed, &mut out);
    }
    out
}

fn ics_uids(ics: &str) -> Vec<String> {
    super::calendars::unfold_ics_lines(ics)
        .iter()
        .filter_map(|line| {
            line.strip_prefix("UID:")
                .or_else(|| line.strip_prefix("uid:"))
        })
        .map(|uid| uid.trim().to_owned())
        .filter(|uid| !uid.is_empty())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_formats_imap_addresses() {
        let a = parse_imap_address("imaps://mail.co.com").unwrap();
        assert_eq!(
            (a.security, a.port, a.folder.as_str()),
            (ImapSecurity::Tls, 993, "INBOX")
        );
        let b = parse_imap_address("imap+starttls://mail.co.com:1143/Calendar%20Invites").unwrap();
        assert_eq!(
            (b.security, b.port, b.folder.as_str()),
            (ImapSecurity::StartTls, 1143, "Calendar Invites")
        );
        assert_eq!(
            format_imap_address(&b),
            "imap+starttls://mail.co.com:1143/Calendar%20Invites"
        );
        assert_eq!(parse_imap_address("mail.co.com").unwrap().port, 993);
        assert!(parse_imap_address("imaps://:993").is_err());
        assert!(parse_imap_address("imaps://host:abc").is_err());
        assert!(parse_imap_address("").is_err());
    }

    #[test]
    fn finds_calendar_parts_in_nested_invitations() {
        let message = concat!(
            "From: boss@co.com\r\nSubject: Invitation\r\nMIME-Version: 1.0\r\n",
            "Content-Type: multipart/mixed; boundary=outer\r\n\r\n",
            "--outer\r\nContent-Type: multipart/alternative; boundary=inner\r\n\r\n",
            "--inner\r\nContent-Type: text/plain\r\n\r\nPlease join\r\n",
            "--inner\r\nContent-Type: text/calendar; method=REQUEST\r\n\r\n",
            "BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\nUID:abc-1\r\nSUMMARY:Planning\r\n",
            "DTSTART:20261201T090000Z\r\nDTEND:20261201T100000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n",
            "--inner--\r\n--outer--\r\n"
        );
        let parts = extract_calendar_parts(message.as_bytes());
        assert_eq!(parts.len(), 1);
        let events = parse_ics_events_within_window(&parts[0], None, None);
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].title, "Planning");
        assert_eq!(ics_uids(&parts[0]), vec!["abc-1"]);
    }

    #[test]
    fn a_cancellation_marks_one_occurrence_or_the_whole_meeting() {
        let invitation = "BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\nUID:daily\r\nDTSTART:20261201T090000Z\r\nDTEND:20261201T100000Z\r\nRRULE:FREQ=DAILY;COUNT=3\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:daily-2\r\nDTSTART:20261205T090000Z\r\nDTEND:20261205T100000Z\r\nEND:VEVENT\r\nEND:VCALENDAR";
        let mut events: HashMap<String, ParsedCalendarEvent> =
            parse_ics_events_within_window(invitation, None, None)
                .into_iter()
                .map(|event| (event.external_uid.clone(), event))
                .collect();
        let cancelled = |events: &HashMap<String, ParsedCalendarEvent>| {
            let mut keys: Vec<String> = events
                .values()
                .filter(|event| event.cancelled)
                .map(|event| event.external_uid.clone())
                .collect();
            keys.sort();
            keys
        };

        let one = "BEGIN:VCALENDAR\r\nMETHOD:CANCEL\r\nBEGIN:VEVENT\r\nUID:daily\r\nRECURRENCE-ID:20261202T090000Z\r\nDTSTART:20261202T090000Z\r\nDTEND:20261202T100000Z\r\nEND:VEVENT\r\nEND:VCALENDAR";
        apply_cancellation(&mut events, one, None, None);
        assert_eq!(cancelled(&events), ["daily_2026-12-02T09:00:00+00:00"]);

        let all = "BEGIN:VCALENDAR\r\nMETHOD:CANCEL\r\nBEGIN:VEVENT\r\nUID:daily\r\nEND:VEVENT\r\nEND:VCALENDAR";
        apply_cancellation(&mut events, all, None, None);
        assert_eq!(cancelled(&events).len(), 3);
        assert!(!events["daily-2"].cancelled);
    }
}
