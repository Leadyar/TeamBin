use chrono::{DateTime, Datelike, NaiveDate, NaiveDateTime, TimeZone, Utc};
use reqwest::Client;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use thiserror::Error;

use crate::infrastructure::jira::BoxFuture;

#[derive(Debug, Error)]
pub enum CalendarSyncError {
    #[error("invalid calendar URL or identifier")]
    InvalidSource,
    #[error("calendar authentication failed: please check credentials or access token")]
    Unauthorized,
    #[error("the server rejected the credentials (HTTP {status}){hint}")]
    AuthRejected { status: u16, hint: String },
    #[error("calendar request blocked by security firewall (WAF / VPN required): {0}")]
    FirewallBlocked(String),
    #[error("the server answered HTTP {status}{detail}")]
    Remote { status: u16, detail: String },
    #[error("could not reach the calendar server: {0}")]
    Network(String),
    #[error("failed to parse calendar feed: {0}")]
    Parse(String),
    #[error("Exchange ActiveSync {0}")]
    ActiveSync(String),
}

impl From<reqwest::Error> for CalendarSyncError {
    fn from(err: reqwest::Error) -> Self {
        let kind = if err.is_timeout() {
            "timed out"
        } else if err.is_connect() {
            "connection failed"
        } else if err.is_redirect() {
            "too many redirects"
        } else if err.is_decode() || err.is_body() {
            "invalid response"
        } else {
            "request failed"
        };
        // Walk the source chain: TLS, DNS and proxy errors only show up there.
        let mut detail = kind.to_owned();
        let mut source = std::error::Error::source(&err);
        while let Some(cause) = source {
            detail.push_str(": ");
            detail.push_str(&cause.to_string());
            source = cause.source();
        }
        Self::Network(detail)
    }
}

#[derive(Debug, Clone)]
pub struct ParsedCalendarEvent {
    pub external_uid: String,
    pub title: String,
    pub description: Option<String>,
    pub location: Option<String>,
    pub meeting_url: Option<String>,
    pub starts_at: String,
    pub ends_at: String,
    pub all_day: bool,
    pub organizer: Option<String>,
    pub is_recurring: bool,
    pub attendees: Option<String>,
    /// The calendar still lists the event, but as cancelled.
    pub cancelled: bool,
}

#[derive(Debug, Clone, Default)]
pub struct CalendarFetch {
    pub events: Vec<ParsedCalendarEvent>,
    /// The answer holds every event of the window, so an event that is missing from it is no
    /// longer in the calendar. False for a cut-off answer, and for invitations read from mail.
    pub complete: bool,
}

pub trait CalendarClient: Send + Sync {
    fn fetch_events<'a>(
        &'a self,
        provider: &'a str,
        calendar_url: &'a str,
        token: Option<&'a str>,
        time_min_utc: &'a str,
        time_max_utc: &'a str,
    ) -> BoxFuture<'a, Result<CalendarFetch, CalendarSyncError>>;
}

pub struct HttpCalendarClient {
    http: Client,
    /// Identifies this installation to Exchange ActiveSync, so it stays one device.
    device_seed: Option<String>,
    device_type: &'static str,
}

impl HttpCalendarClient {
    pub fn new(http: Client) -> Self {
        Self {
            http,
            device_seed: None,
            device_type: super::activesync_calendar::device_type(None),
        }
    }

    pub fn with_device_seed(mut self, seed: Option<String>) -> Self {
        self.device_seed = seed.filter(|seed| !seed.trim().is_empty());
        self
    }

    pub fn with_device_type(mut self, device_type: &'static str) -> Self {
        self.device_type = device_type;
        self
    }
}

pub fn normalize_calendar_source(provider: &str, raw: &str) -> Result<String, CalendarSyncError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() && provider != "exchange" {
        return Err(CalendarSyncError::InvalidSource);
    }
    match provider {
        "ics" | "caldav" => {
            if trimmed == "local://ics"
                || trimmed.starts_with("webcal://")
                || trimmed.starts_with("https://")
                || trimmed.starts_with("http://")
            {
                Ok(trimmed.to_owned())
            } else if trimmed.contains('/') {
                Ok(format!("https://{trimmed}"))
            } else {
                Err(CalendarSyncError::InvalidSource)
            }
        }
        "exchange" => {
            if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("default") {
                return Ok("https://outlook.office365.com/EWS/Exchange.asmx".to_owned());
            }
            // Users paste OWA, Autodiscover or EWS URLs; EWS always lives at the host root, so
            // connections saved with a longer path are repaired on the next sync.
            Ok(format!("{}/EWS/Exchange.asmx", server_origin(trimmed)?))
        }
        "activesync" => Ok(format!(
            "{}{}",
            server_origin(trimmed)?,
            super::activesync_calendar::ENDPOINT_PATH
        )),
        "imap" => {
            let address = super::imap_calendar::parse_imap_address(trimmed)?;
            Ok(super::imap_calendar::format_imap_address(&address))
        }
        "google" | "outlook" => Ok(trimmed.to_owned()),
        _ => Err(CalendarSyncError::InvalidSource),
    }
}

/// `scheme://host[:port]` of a server address typed with or without a scheme or a path.
fn server_origin(raw: &str) -> Result<String, CalendarSyncError> {
    let trimmed = raw.trim().trim_end_matches('/');
    let with_proto = if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        trimmed.to_owned()
    } else {
        format!("https://{trimmed}")
    };
    let scheme_len = with_proto.find("://").map(|i| i + 3).unwrap_or(0);
    let host_end = with_proto[scheme_len..]
        .find(['/', '?', '#'])
        .map(|i| i + scheme_len)
        .unwrap_or(with_proto.len());
    if host_end <= scheme_len {
        return Err(CalendarSyncError::InvalidSource);
    }
    Ok(with_proto[..host_end].to_owned())
}

pub fn parse_auth_credentials(
    secret_opt: Option<&str>,
) -> Result<(String, String), CalendarSyncError> {
    let secret = secret_opt
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or(CalendarSyncError::Unauthorized)?;

    #[derive(Deserialize)]
    struct AuthPayload {
        username: Option<String>,
        password: Option<String>,
        token: Option<String>,
    }

    if let Ok(payload) = serde_json::from_str::<AuthPayload>(secret) {
        if let (Some(u), Some(p)) = (payload.username, payload.password) {
            return Ok((u, p));
        }
        if let Some(t) = payload.token {
            if let Some((u, p)) = t.split_once(':') {
                return Ok((u.to_owned(), p.to_owned()));
            }
        }
    }

    if let Some((u, p)) = secret.split_once(':') {
        return Ok((u.to_owned(), p.to_owned()));
    }

    Err(CalendarSyncError::Unauthorized)
}

fn unescape_xml(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&#39;", "'")
}

fn extract_xml_tag(xml: &str, tag: &str) -> Option<String> {
    let mut cursor = xml;
    while let Some(open_idx) = cursor.find('<') {
        let tag_start = open_idx + 1;
        let tag_close_idx = cursor[tag_start..].find('>')? + tag_start;
        let tag_decl = &cursor[tag_start..tag_close_idx];

        let tag_name = tag_decl.split_whitespace().next().unwrap_or(tag_decl);
        let actual_tag = tag_name.rsplit(':').next().unwrap_or(tag_name);

        if actual_tag == tag {
            if tag_decl.ends_with('/') {
                return None;
            }
            let inner_start = tag_close_idx + 1;
            let rest = &cursor[inner_start..];

            let mut search_cursor = rest;
            while let Some(close_start) = search_cursor.find("</") {
                let close_tag_start = close_start + 2;
                let close_tag_end = search_cursor[close_tag_start..].find('>')? + close_tag_start;
                let close_tag_decl = &search_cursor[close_tag_start..close_tag_end];
                let close_actual_tag = close_tag_decl.rsplit(':').next().unwrap_or(close_tag_decl);
                if close_actual_tag == tag {
                    let full_close_idx = rest.len() - search_cursor.len() + close_start;
                    return Some(unescape_xml(rest[..full_close_idx].trim()));
                }
                search_cursor = &search_cursor[close_tag_end + 1..];
            }
        }
        cursor = &cursor[open_idx + 1..];
    }
    None
}

fn extract_xml_attr(xml: &str, tag: &str, attr: &str) -> Option<String> {
    let mut cursor = xml;
    while let Some(open_idx) = cursor.find('<') {
        let tag_start = open_idx + 1;
        let tag_close_idx = cursor[tag_start..].find('>')? + tag_start;
        let tag_decl = &cursor[tag_start..tag_close_idx];

        let tag_name = tag_decl.split_whitespace().next().unwrap_or(tag_decl);
        let actual_tag = tag_name.rsplit(':').next().unwrap_or(tag_name);

        if actual_tag == tag {
            let attr_pattern = format!("{attr}=\"");
            if let Some(attr_idx) = tag_decl.find(&attr_pattern) {
                let val_start = attr_idx + attr_pattern.len();
                let val_end = tag_decl[val_start..].find('"')? + val_start;
                return Some(unescape_xml(&tag_decl[val_start..val_end]));
            }
        }
        cursor = &cursor[open_idx + 1..];
    }
    None
}

fn parse_iso_or_naive_utc(raw: &str) -> Option<String> {
    let clean = raw.trim();
    if let Ok(dt) = DateTime::parse_from_rfc3339(clean) {
        return Some(dt.with_timezone(&Utc).to_rfc3339());
    }
    let without_millis = clean
        .split('.')
        .next()
        .unwrap_or(clean)
        .trim_end_matches('Z');
    if let Ok(naive) = NaiveDateTime::parse_from_str(without_millis, "%Y-%m-%dT%H:%M:%S") {
        return Some(Utc.from_utc_datetime(&naive).to_rfc3339());
    }
    None
}

pub fn parse_ews_calendar_events(
    xml_body: &str,
) -> Result<Vec<ParsedCalendarEvent>, CalendarSyncError> {
    if let Some(reason) = ews_error_reason(xml_body) {
        if !xml_body.contains("CalendarItem") {
            return Err(CalendarSyncError::Parse(reason));
        }
    }
    if !xml_body.contains("FindItemResponseMessage") && !xml_body.contains("CalendarItem") {
        return Err(CalendarSyncError::Parse(format!(
            "the server did not answer with Exchange calendar data (check the server address): {}",
            extract_error_reason(xml_body)
        )));
    }
    let mut events = Vec::new();
    let mut cursor = xml_body;

    while let Some(open_rel) = cursor
        .find("<t:CalendarItem")
        .or_else(|| cursor.find("<CalendarItem"))
    {
        let start = open_rel;
        let after_start = &cursor[start..];
        let end_tag = if let Some(end) = after_start.find("</t:CalendarItem>") {
            end + "</t:CalendarItem>".len()
        } else if let Some(end) = after_start.find("</CalendarItem>") {
            end + "</CalendarItem>".len()
        } else {
            break;
        };

        let item_xml = &after_start[..end_tag];
        cursor = &after_start[end_tag..];

        let external_uid = extract_xml_attr(item_xml, "ItemId", "Id")
            .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());

        let title = extract_xml_tag(item_xml, "Subject")
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "(No title)".to_owned());

        let cancelled = extract_xml_tag(item_xml, "IsCancelled")
            .map(|s| s.eq_ignore_ascii_case("true") || s == "1")
            .unwrap_or(false);

        let starts_at = match extract_xml_tag(item_xml, "Start")
            .as_deref()
            .and_then(parse_iso_or_naive_utc)
        {
            Some(dt) => dt,
            None => continue,
        };

        let ends_at = match extract_xml_tag(item_xml, "End")
            .as_deref()
            .and_then(parse_iso_or_naive_utc)
        {
            Some(dt) => dt,
            None => starts_at.clone(),
        };

        let all_day = extract_xml_tag(item_xml, "IsAllDayEvent")
            .map(|s| s.eq_ignore_ascii_case("true") || s == "1")
            .unwrap_or(false);

        let location = extract_xml_tag(item_xml, "Location").filter(|s| !s.is_empty());
        let description = extract_xml_tag(item_xml, "Body").filter(|s| !s.is_empty());

        let organizer_name = extract_xml_tag(item_xml, "Name");
        let organizer_email = extract_xml_tag(item_xml, "EmailAddress");
        let organizer = match (organizer_name, organizer_email) {
            (Some(name), Some(email)) => Some(format!("{name} <{email}>")),
            (Some(name), None) => Some(name),
            (None, Some(email)) => Some(email),
            (None, None) => None,
        };

        let meeting_url = extract_meeting_url(&[location.as_deref(), description.as_deref()]);

        let item_type = extract_xml_tag(item_xml, "CalendarItemType").unwrap_or_default();
        let is_recurring = item_type.contains("Recurring")
            || item_type.contains("Occurrence")
            || item_type.contains("Exception");

        let mut attendees = Vec::new();
        let mut att_cursor = item_xml;
        while let Some(att_pos) = att_cursor
            .find("<t:Attendee>")
            .or_else(|| att_cursor.find("<Attendee>"))
        {
            let att_slice = &att_cursor[att_pos..];
            let end_tag = att_slice
                .find("</t:Attendee>")
                .or_else(|| att_slice.find("</Attendee>"));
            let Some(end_idx) = end_tag else {
                break;
            };
            let attendee_xml = &att_slice[..end_idx];
            att_cursor = &att_slice[end_idx..];
            let name = extract_xml_tag(attendee_xml, "Name");
            let email = extract_xml_tag(attendee_xml, "EmailAddress");
            if let Some(att_str) = match (name, email) {
                (Some(n), Some(e)) if !n.trim().is_empty() && !e.trim().is_empty() => {
                    Some(format!("{n} <{e}>"))
                }
                (Some(n), _) if !n.trim().is_empty() => Some(n),
                (_, Some(e)) if !e.trim().is_empty() => Some(e),
                _ => None,
            } {
                attendees.push(att_str);
            }
        }
        let attendees_json = if !attendees.is_empty() {
            serde_json::to_string(&attendees).ok()
        } else {
            None
        };

        events.push(ParsedCalendarEvent {
            external_uid,
            title,
            description,
            location,
            meeting_url,
            starts_at,
            ends_at,
            all_day,
            organizer,
            is_recurring,
            attendees: attendees_json,
            cancelled,
        });
    }

    Ok(events)
}

const BROWSER_USER_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
const CLIENT_USER_AGENT: &str = "TeamBin/0.1 (calendar sync)";
const ICS_USER_AGENTS: [&str; 2] = [BROWSER_USER_AGENT, CLIENT_USER_AGENT];
const EWS_USER_AGENTS: [&str; 2] = [CLIENT_USER_AGENT, BROWSER_USER_AGENT];

/// The user agents a sync sends, in the order they are tried. IMAP has none.
pub fn user_agents(provider: &str, calendar_url: &str) -> Vec<&'static str> {
    match provider {
        "ics" | "caldav" if calendar_url != "local://ics" => ICS_USER_AGENTS.to_vec(),
        "exchange" => EWS_USER_AGENTS.to_vec(),
        "activesync" => super::activesync_calendar::USER_AGENTS.to_vec(),
        _ => Vec::new(),
    }
}

/// Pulls a human-readable reason out of an HTTP error body: a SOAP/EWS fault when
/// there is one, otherwise the first part of the page text with markup removed.
pub fn extract_error_reason(body: &str) -> String {
    if let Some(reason) = ews_error_reason(body) {
        return reason;
    }
    if let Some(reason) = firewall_error_reason(body) {
        return reason;
    }
    let head: String = body.chars().take(20_000).collect();
    let lower = head.to_ascii_lowercase();
    // Error pages open with CSS; the <title> says what happened, and the body text is the fallback.
    let title = lower.find("<title").and_then(|start| {
        let open_end = lower[start..].find('>')? + start + 1;
        let close = lower[open_end..].find("</title")? + open_end;
        Some(head[open_end..close].to_owned())
    });
    let mut text = String::with_capacity(head.len().min(4096));
    let mut skip_until: Option<&str> = None;
    let mut in_tag = false;
    let mut i = 0;
    while i < head.len() {
        let rest = &lower[i..];
        if let Some(end) = skip_until {
            match rest.find(end) {
                Some(pos) => {
                    i += pos + end.len();
                    skip_until = None;
                    continue;
                }
                None => break,
            }
        }
        let ch = head[i..].chars().next().unwrap();
        if !in_tag && ch == '<' {
            if rest.starts_with("<style") {
                skip_until = Some("</style>");
                continue;
            }
            if rest.starts_with("<script") {
                skip_until = Some("</script>");
                continue;
            }
            if rest.starts_with("<title") {
                skip_until = Some("</title>");
                continue;
            }
            in_tag = true;
        } else if in_tag && ch == '>' {
            in_tag = false;
            text.push(' ');
        } else if !in_tag {
            text.push(ch);
        }
        i += ch.len_utf8();
    }
    let collapse = |value: &str| value.split_whitespace().collect::<Vec<_>>().join(" ");
    let body_text = collapse(&text);
    let title = title.map(|t| collapse(&t)).filter(|t| !t.is_empty());
    let combined = match (title, body_text.is_empty()) {
        (Some(title), true) => title,
        (Some(title), false) => format!("{title} - {body_text}"),
        (None, _) => body_text,
    };
    combined.chars().take(200).collect()
}

/// EWS reports failures as a SOAP fault or as `ResponseClass="Error"`, sometimes with HTTP 200.
pub fn ews_error_reason(body: &str) -> Option<String> {
    let is_error = body.contains("ResponseClass=\"Error\"")
        || body.contains("faultstring")
        || body.contains("ErrorSchemaValidation");
    if !is_error {
        return None;
    }
    let message =
        extract_xml_tag(body, "MessageText").or_else(|| extract_xml_tag(body, "faultstring"));
    let code = extract_xml_tag(body, "ResponseCode");
    match (code, message) {
        (Some(code), Some(message)) => Some(format!("{code}: {message}")),
        (Some(only), None) | (None, Some(only)) => Some(only),
        (None, None) => Some("the server returned an EWS error".to_owned()),
    }
}

pub(crate) fn describe_auth_challenge(headers: &reqwest::header::HeaderMap) -> String {
    let schemes: Vec<String> = headers
        .get_all(reqwest::header::WWW_AUTHENTICATE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .filter_map(|value| value.split_whitespace().next())
        .map(str::to_owned)
        .collect();
    if schemes.is_empty() {
        return String::new();
    }
    let offers_basic = schemes.iter().any(|s| s.eq_ignore_ascii_case("basic"));
    let mut hint = format!(". The server accepts: {}", schemes.join(", "));
    if !offers_basic {
        hint.push_str(". Basic sign-in is disabled there, and this app only supports Basic");
    }
    hint
}

/// Block pages from web application firewalls (FortiWeb) in front of the mail server.
pub(crate) fn looks_like_firewall_block(body: &str) -> bool {
    body.contains("Web Page Blocked") || body.contains("Attack ID:") || body.contains("fgd_icon")
}

/// Pulls the Attack ID and Message ID from a FortiWeb block page even when an inline
/// base64 image in `<style>` pushes the notice past the generic HTML scan window.
fn firewall_error_reason(body: &str) -> Option<String> {
    if !looks_like_firewall_block(body) {
        return None;
    }
    let field = |label: &str| {
        let start = body.find(label)? + label.len();
        let value: String = body[start..]
            .chars()
            .skip_while(|c| c.is_whitespace())
            .take_while(|c| !c.is_whitespace() && *c != '<')
            .collect();
        (!value.is_empty()).then_some(value)
    };
    let mut parts = Vec::new();
    if let Some(attack_id) = field("Attack ID:") {
        parts.push(format!("Attack ID: {attack_id}"));
    }
    if let Some(message_id) = field("Message ID:") {
        parts.push(format!("Message ID: {message_id}"));
    }
    (!parts.is_empty()).then(|| format!("Web Page Blocked ({})", parts.join(", ")))
}

async fn send_calendar_with_retry<F>(
    mut build: F,
    waf_message: &str,
) -> Result<String, CalendarSyncError>
where
    F: FnMut() -> reqwest::RequestBuilder,
{
    let mut last_error = CalendarSyncError::Remote {
        status: 0,
        detail: String::new(),
    };
    for attempt in 0..3u64 {
        let resp = match build().send().await {
            Ok(resp) => resp,
            Err(err) => {
                last_error = err.into();
                if attempt < 2 {
                    tokio::time::sleep(std::time::Duration::from_millis(400 * (attempt + 1))).await;
                    continue;
                }
                return Err(last_error);
            }
        };
        let status = resp.status().as_u16();
        let success = resp.status().is_success();
        let challenge = describe_auth_challenge(resp.headers());
        let final_host = resp.url().host_str().unwrap_or_default().to_owned();
        let body = resp.text().await?;
        if success {
            return Ok(body);
        }
        if status == 401 || status == 403 {
            return Err(CalendarSyncError::AuthRejected {
                status,
                hint: challenge,
            });
        }
        if looks_like_firewall_block(&body) {
            // The block page itself says why (rule, attack id, client IP); show that to the user.
            return Err(CalendarSyncError::FirewallBlocked(format!(
                "{waf_message} Server said: {}",
                extract_error_reason(&body)
            )));
        }
        let reason = extract_error_reason(&body);
        let detail = if reason.is_empty() {
            format!(" from {final_host}")
        } else {
            format!(" from {final_host}: {reason}")
        };
        last_error = CalendarSyncError::Remote { status, detail };
        // A SOAP fault is a definite answer; retrying only repeats it.
        let is_fault = ews_error_reason(&body).is_some();
        if (500..=504).contains(&status) && !is_fault && attempt < 2 {
            tokio::time::sleep(std::time::Duration::from_millis(400 * (attempt + 1))).await;
            continue;
        }
        return Err(last_error);
    }
    Err(last_error)
}

async fn read_bearer_response(resp: reqwest::Response) -> Result<String, CalendarSyncError> {
    let status = resp.status().as_u16();
    if status == 401 || status == 403 {
        return Err(CalendarSyncError::Unauthorized);
    }
    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        let reason = extract_error_reason(&body);
        let detail = if reason.is_empty() {
            String::new()
        } else {
            format!(": {reason}")
        };
        return Err(CalendarSyncError::Remote { status, detail });
    }
    Ok(resp.text().await?)
}

impl CalendarClient for HttpCalendarClient {
    fn fetch_events<'a>(
        &'a self,
        provider: &'a str,
        calendar_url: &'a str,
        token: Option<&'a str>,
        time_min_utc: &'a str,
        time_max_utc: &'a str,
    ) -> BoxFuture<'a, Result<CalendarFetch, CalendarSyncError>> {
        Box::pin(async move {
            let source = normalize_calendar_source(provider, calendar_url)?;
            match provider {
                "ics" | "caldav" => {
                    if source == "local://ics" {
                        return Ok(CalendarFetch::default());
                    }
                    let base_url = if let Some(rest) = source.strip_prefix("webcal://") {
                        format!("https://{rest}")
                    } else {
                        source.clone()
                    };
                    // Exchange OWA feeds answer HTTP 400 without layout=premium, but some servers
                    // reject unknown parameters; try the adjusted URL first and the original second.
                    let mut attempts: Vec<(String, &str)> = Vec::new();
                    if base_url.contains("/reachcalendar.ics") && !base_url.contains("layout=") {
                        let sep = if base_url.contains('?') { '&' } else { '?' };
                        attempts
                            .push((format!("{base_url}{sep}layout=premium"), BROWSER_USER_AGENT));
                    }
                    attempts.extend(ICS_USER_AGENTS.map(|agent| (base_url.clone(), agent)));

                    let mut first_error: Option<CalendarSyncError> = None;
                    let mut other_statuses: Vec<String> = Vec::new();
                    let mut feed: Option<String> = None;
                    for (fetch_url, user_agent) in &attempts {
                        let result = send_calendar_with_retry(
                            || {
                                let mut req = self
                                    .http
                                    .get(fetch_url)
                                    .header("User-Agent", *user_agent)
                                    .header("Accept", "text/calendar, text/plain, */*");
                                if let Some(secret) = token.map(str::trim).filter(|s| !s.is_empty()) {
                                    if let Ok((u, p)) = parse_auth_credentials(Some(secret)) {
                                        req = req.basic_auth(u, Some(p));
                                    } else {
                                        req = req.bearer_auth(secret);
                                    }
                                }
                                req
                            },
                            "The server's firewall (WAF) blocked the request. Connect to the corporate VPN or ask the mail admin to allow this client.",
                        )
                        .await;
                        let error = match result {
                            Ok(body) if body.contains("BEGIN:VCALENDAR") => {
                                feed = Some(body);
                                break;
                            }
                            Ok(body) => CalendarSyncError::Parse(format!(
                                "the URL did not return an iCalendar feed ({}). Check that it is the published ICS link, not a web page",
                                extract_error_reason(&body)
                            )),
                            Err(err) => err,
                        };
                        // Only a definite HTTP answer or a non-feed page can change with another URL or
                        // header. Auth, firewall and network failures would just repeat (and wait again).
                        let retryable = matches!(
                            error,
                            CalendarSyncError::Remote { .. } | CalendarSyncError::Parse(_)
                        );
                        match (&first_error, &error) {
                            (None, _) => first_error = Some(error),
                            (Some(_), CalendarSyncError::Remote { status, .. }) => {
                                other_statuses.push(format!("HTTP {status}"))
                            }
                            _ => {}
                        }
                        if !retryable {
                            break;
                        }
                    }
                    let Some(body) = feed else {
                        let mut err = first_error.unwrap_or(CalendarSyncError::InvalidSource);
                        if let (CalendarSyncError::Remote { detail, .. }, false) =
                            (&mut err, other_statuses.is_empty())
                        {
                            detail.push_str(&format!(
                                " (other URL variants: {})",
                                other_statuses.join(", ")
                            ));
                        }
                        return Err(err);
                    };
                    let win_start = DateTime::parse_from_rfc3339(time_min_utc)
                        .ok()
                        .map(|d| d.with_timezone(&Utc));
                    let win_end = DateTime::parse_from_rfc3339(time_max_utc)
                        .ok()
                        .map(|d| d.with_timezone(&Utc));
                    Ok(CalendarFetch {
                        events: parse_ics_events_within_window(&body, win_start, win_end),
                        complete: body.contains("END:VCALENDAR"),
                    })
                }
                "exchange" => {
                    let (username, password) = parse_auth_credentials(token)?;
                    let time_min_utc = ews_utc(time_min_utc);
                    let time_max_utc = ews_utc(time_max_utc);
                    let ews_request_body = format!(
                        r#"<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
               xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages"
               xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types"
               xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
  <soap:Header>
    <t:RequestServerVersion Version="Exchange2010_SP2" />
  </soap:Header>
  <soap:Body>
    <m:FindItem Traversal="Shallow">
      <m:ItemShape>
        <t:BaseShape>AllProperties</t:BaseShape>
        <t:AdditionalProperties>
          <t:FieldURI FieldURI="item:Subject" />
          <t:FieldURI FieldURI="calendar:Start" />
          <t:FieldURI FieldURI="calendar:End" />
          <t:FieldURI FieldURI="calendar:IsAllDayEvent" />
          <t:FieldURI FieldURI="calendar:Location" />
          <t:FieldURI FieldURI="calendar:Organizer" />
        </t:AdditionalProperties>
      </m:ItemShape>
      <m:CalendarView StartDate="{time_min_utc}" EndDate="{time_max_utc}" />
      <m:ParentFolderIds>
        <t:DistinguishedFolderId Id="calendar" />
      </m:ParentFolderIds>
    </m:FindItem>
  </soap:Body>
</soap:Envelope>"#
                    );

                    // EWS clients normally identify themselves honestly; try that first and fall back
                    // to the browser identity this app used before.
                    let mut result = Err(CalendarSyncError::InvalidSource);
                    for user_agent in EWS_USER_AGENTS {
                        result = send_calendar_with_retry(
                            || {
                                self.http
                                    .post(&source)
                                    .basic_auth(&username, Some(&password))
                                    .header("Content-Type", "text/xml; charset=utf-8")
                                    .header("User-Agent", user_agent)
                                    .body(ews_request_body.clone())
                            },
                            "The server's firewall (WAF) blocked the request. Connect to the corporate VPN or ask the mail admin to allow this client. If your phone syncs this mailbox as an Exchange account, try the Exchange ActiveSync connection instead.",
                        )
                        .await;
                        if !matches!(result, Err(CalendarSyncError::FirewallBlocked(_))) {
                            break;
                        }
                    }
                    let body = result?;
                    Ok(CalendarFetch {
                        events: parse_ews_calendar_events(&body)?,
                        complete: ews_error_reason(&body).is_none()
                            && !body.contains("IncludesLastItemInRange=\"false\""),
                    })
                }
                "activesync" => {
                    let (username, password) = parse_auth_credentials(token)?;
                    let account = super::activesync_calendar::ActiveSyncAccount {
                        endpoint: &source,
                        username: &username,
                        password: &password,
                        device_seed: self.device_seed.as_deref().unwrap_or("teambin"),
                        device_type: self.device_type,
                    };
                    super::activesync_calendar::fetch_activesync_events(
                        &self.http,
                        &account,
                        time_min_utc,
                        time_max_utc,
                    )
                    .await
                }
                "imap" => {
                    let (username, password) = parse_auth_credentials(token)?;
                    let address = super::imap_calendar::parse_imap_address(&source)?;
                    let events = super::imap_calendar::fetch_imap_invitations(
                        &address,
                        &username,
                        &password,
                        time_min_utc,
                        time_max_utc,
                    )
                    .await?;
                    Ok(CalendarFetch {
                        events,
                        complete: false,
                    })
                }
                "google" => {
                    let secret = token
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .ok_or(CalendarSyncError::Unauthorized)?;
                    let endpoint = if source.starts_with("https://") {
                        source
                    } else {
                        let encoded_id = url_encode_component(&source);
                        format!(
                            "https://www.googleapis.com/calendar/v3/calendars/{encoded_id}/events"
                        )
                    };
                    let resp = self
                        .http
                        .get(&endpoint)
                        .bearer_auth(secret)
                        .query(&[
                            ("singleEvents", "true"),
                            ("orderBy", "startTime"),
                            ("maxResults", "250"),
                            ("timeMin", time_min_utc),
                            ("timeMax", time_max_utc),
                        ])
                        .send()
                        .await?;
                    let body = read_bearer_response(resp).await?;
                    Ok(CalendarFetch {
                        events: parse_google_calendar_events(&body)?,
                        complete: !body.contains("\"nextPageToken\""),
                    })
                }
                "outlook" => {
                    let secret = token
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .ok_or(CalendarSyncError::Unauthorized)?;
                    let endpoint = if source.starts_with("https://") {
                        source
                    } else {
                        "https://graph.microsoft.com/v1.0/me/calendarView".to_owned()
                    };
                    let resp = self
                        .http
                        .get(&endpoint)
                        .bearer_auth(secret)
                        .header("Prefer", "outlook.timezone=\"UTC\"")
                        .query(&[
                            ("startDateTime", time_min_utc),
                            ("endDateTime", time_max_utc),
                            ("$top", "250"),
                        ])
                        .send()
                        .await?;
                    let body = read_bearer_response(resp).await?;
                    Ok(CalendarFetch {
                        events: parse_outlook_calendar_events(&body)?,
                        complete: !body.contains("\"@odata.nextLink\""),
                    })
                }
                _ => Err(CalendarSyncError::InvalidSource),
            }
        })
    }
}

/// EWS validates dates against xs:dateTime; plain `YYYY-MM-DDTHH:MM:SSZ` is always accepted.
fn ews_utc(raw: &str) -> String {
    DateTime::parse_from_rfc3339(raw)
        .map(|dt| {
            dt.with_timezone(&Utc)
                .format("%Y-%m-%dT%H:%M:%SZ")
                .to_string()
        })
        .unwrap_or_else(|_| raw.to_owned())
}

pub(crate) fn url_encode_component(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for b in raw.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char);
            }
            _ => {
                out.push('%');
                out.push_str(&format!("{:02X}", b));
            }
        }
    }
    out
}

pub fn unfold_ics_lines(raw: &str) -> Vec<String> {
    let normalized = raw.replace("\r\n", "\n").replace('\r', "\n");
    let mut unfolded: Vec<String> = Vec::new();
    for line in normalized.split('\n') {
        if let Some(cont) = line.strip_prefix(' ').or_else(|| line.strip_prefix('\t')) {
            if let Some(last) = unfolded.last_mut() {
                last.push_str(cont);
                continue;
            }
        }
        unfolded.push(line.to_owned());
    }
    unfolded
}

fn unescape_ics_text(raw: &str) -> String {
    raw.replace("\\n", "\n")
        .replace("\\N", "\n")
        .replace("\\,", ",")
        .replace("\\;", ";")
        .replace("\\\\", "\\")
}

pub(crate) fn extract_meeting_url(candidates: &[Option<&str>]) -> Option<String> {
    for candidate in candidates.iter().flatten() {
        for token in candidate.split_whitespace() {
            let clean =
                token.trim_matches(|c: char| matches!(c, '<' | '>' | '"' | '\'' | ',' | ';'));
            if (clean.starts_with("https://") || clean.starts_with("http://"))
                && (clean.contains("meet.google.com")
                    || clean.contains("zoom.us")
                    || clean.contains("teams.microsoft.com")
                    || clean.contains("webex.com")
                    || clean.contains("whereby.com"))
            {
                return Some(clean.to_owned());
            }
        }
    }
    None
}

fn parse_tz_offset_minutes(key_part: &str) -> Option<i32> {
    if let Some(pos) = key_part.find('+').or_else(|| key_part.find('-')) {
        let sign = if key_part.as_bytes()[pos] == b'-' {
            -1
        } else {
            1
        };
        let slice = &key_part[pos + 1..];
        let digits: String = slice
            .chars()
            .take_while(|c| c.is_ascii_digit() || *c == ':')
            .collect();
        let parts: Vec<&str> = digits.split(':').collect();
        if parts.len() >= 2 {
            if let (Ok(h), Ok(m)) = (parts[0].parse::<i32>(), parts[1].parse::<i32>()) {
                return Some(sign * (h * 60 + m));
            }
        } else if digits.len() == 4 {
            if let (Ok(h), Ok(m)) = (digits[..2].parse::<i32>(), digits[2..].parse::<i32>()) {
                return Some(sign * (h * 60 + m));
            }
        }
    }
    if key_part.to_ascii_lowercase().contains("tehran") {
        return Some(210); // UTC+03:30
    }
    None
}

fn parse_ics_datetime(key_part: &str, value: &str) -> Option<(String, bool)> {
    let v = value.trim();
    if v.is_empty() {
        return None;
    }
    if v.len() == 8 && v.chars().all(|c| c.is_ascii_digit()) {
        let d = NaiveDate::parse_from_str(v, "%Y%m%d").ok()?;
        let dt = Utc.from_utc_datetime(&d.and_hms_opt(0, 0, 0)?);
        return Some((dt.to_rfc3339(), true));
    }
    if let Ok(dt) = NaiveDateTime::parse_from_str(v, "%Y%m%dT%H%M%SZ") {
        return Some((Utc.from_utc_datetime(&dt).to_rfc3339(), false));
    }
    if let Ok(dt) = NaiveDateTime::parse_from_str(v, "%Y%m%dT%H%M%S") {
        if let Some(offset_mins) = parse_tz_offset_minutes(key_part) {
            let utc_dt = dt - chrono::Duration::minutes(offset_mins as i64);
            return Some((Utc.from_utc_datetime(&utc_dt).to_rfc3339(), false));
        }
        return Some((Utc.from_utc_datetime(&dt).to_rfc3339(), false));
    }
    if let Ok(dt) = DateTime::parse_from_rfc3339(v) {
        return Some((dt.with_timezone(&Utc).to_rfc3339(), false));
    }
    None
}

pub fn split_ics_property(line: &str) -> Option<(&str, &str)> {
    let mut in_quotes = false;
    for (i, b) in line.bytes().enumerate() {
        match b {
            b'"' => in_quotes = !in_quotes,
            b':' if !in_quotes => return Some((&line[..i], &line[i + 1..])),
            _ => {}
        }
    }
    None
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RRuleFreq {
    Daily,
    Weekly,
    Monthly,
    Yearly,
}

#[derive(Debug, Clone)]
pub struct RRule {
    pub freq: RRuleFreq,
    pub interval: usize,
    pub until: Option<DateTime<Utc>>,
    pub count: Option<usize>,
    pub by_day: Vec<chrono::Weekday>,
}

pub fn parse_rrule(value: &str) -> Option<RRule> {
    let mut freq = None;
    let mut interval = 1usize;
    let mut until = None;
    let mut count = None;
    let mut by_day = Vec::new();

    for part in value.split(';') {
        let trimmed = part.trim();
        let Some((k, v)) = trimmed.split_once('=') else {
            continue;
        };
        match k.to_ascii_uppercase().as_str() {
            "FREQ" => {
                freq = match v.to_ascii_uppercase().as_str() {
                    "DAILY" => Some(RRuleFreq::Daily),
                    "WEEKLY" => Some(RRuleFreq::Weekly),
                    "MONTHLY" => Some(RRuleFreq::Monthly),
                    "YEARLY" => Some(RRuleFreq::Yearly),
                    _ => None,
                };
            }
            "INTERVAL" => {
                if let Ok(num) = v.parse::<usize>() {
                    interval = num.max(1);
                }
            }
            "UNTIL" => {
                let v_clean = v.trim();
                if let Ok(dt) = NaiveDateTime::parse_from_str(v_clean, "%Y%m%dT%H%M%SZ") {
                    until = Some(Utc.from_utc_datetime(&dt));
                } else if let Ok(dt) = NaiveDateTime::parse_from_str(v_clean, "%Y%m%dT%H%M%S") {
                    until = Some(Utc.from_utc_datetime(&dt));
                } else if let Ok(d) = NaiveDate::parse_from_str(v_clean, "%Y%m%d") {
                    if let Some(dt) = d.and_hms_opt(23, 59, 59) {
                        until = Some(Utc.from_utc_datetime(&dt));
                    }
                }
            }
            "COUNT" => {
                if let Ok(num) = v.parse::<usize>() {
                    count = Some(num);
                }
            }
            "BYDAY" => {
                for item in v.split(',') {
                    let s = item.trim().to_ascii_uppercase();
                    let code =
                        s.trim_start_matches(|c: char| c.is_ascii_digit() || c == '+' || c == '-');
                    let wd = match code {
                        "SU" => Some(chrono::Weekday::Sun),
                        "MO" => Some(chrono::Weekday::Mon),
                        "TU" => Some(chrono::Weekday::Tue),
                        "WE" => Some(chrono::Weekday::Wed),
                        "TH" => Some(chrono::Weekday::Thu),
                        "FR" => Some(chrono::Weekday::Fri),
                        "SA" => Some(chrono::Weekday::Sat),
                        _ => None,
                    };
                    if let Some(w) = wd {
                        if !by_day.contains(&w) {
                            by_day.push(w);
                        }
                    }
                }
            }
            _ => {}
        }
    }

    let freq = freq?;
    Some(RRule {
        freq,
        interval,
        until,
        count,
        by_day,
    })
}

#[derive(Debug, Clone)]
struct RawParsedIcsEvent {
    base_uid: String,
    external_uid: String,
    title: String,
    description: Option<String>,
    location: Option<String>,
    meeting_url: Option<String>,
    starts_at: String,
    ends_at: String,
    all_day: bool,
    organizer: Option<String>,
    rrule: Option<String>,
    exdates: HashSet<String>,
    is_recurring: bool,
    attendees: Option<String>,
    cancelled: bool,
}

fn expand_rrule(
    raw_ev: &RawParsedIcsEvent,
    rrule: &RRule,
    window_start: Option<DateTime<Utc>>,
    window_end: Option<DateTime<Utc>>,
) -> Vec<ParsedCalendarEvent> {
    let Ok(start_dt) = DateTime::parse_from_rfc3339(&raw_ev.starts_at) else {
        return vec![ParsedCalendarEvent {
            external_uid: raw_ev.external_uid.clone(),
            title: raw_ev.title.clone(),
            description: raw_ev.description.clone(),
            location: raw_ev.location.clone(),
            meeting_url: raw_ev.meeting_url.clone(),
            starts_at: raw_ev.starts_at.clone(),
            ends_at: raw_ev.ends_at.clone(),
            all_day: raw_ev.all_day,
            organizer: raw_ev.organizer.clone(),
            is_recurring: true,
            attendees: raw_ev.attendees.clone(),
            cancelled: raw_ev.cancelled,
        }];
    };
    let start_dt = start_dt.with_timezone(&Utc);
    let end_dt = DateTime::parse_from_rfc3339(&raw_ev.ends_at)
        .map(|d| d.with_timezone(&Utc))
        .unwrap_or(start_dt);
    let duration = end_dt.signed_duration_since(start_dt);

    let eff_window_start = window_start.unwrap_or_else(|| start_dt - chrono::Duration::days(1));
    let eff_window_end = window_end.unwrap_or_else(|| {
        rrule
            .until
            .unwrap_or_else(|| start_dt + chrono::Duration::days(180))
    });

    let mut occurrences = Vec::new();
    let mut total_count = 0usize;

    let make_occ = |uid: String, s_at: String, e_at: String| ParsedCalendarEvent {
        external_uid: uid,
        title: raw_ev.title.clone(),
        description: raw_ev.description.clone(),
        location: raw_ev.location.clone(),
        meeting_url: raw_ev.meeting_url.clone(),
        starts_at: s_at,
        ends_at: e_at,
        all_day: raw_ev.all_day,
        organizer: raw_ev.organizer.clone(),
        is_recurring: true,
        attendees: raw_ev.attendees.clone(),
        cancelled: raw_ev.cancelled,
    };

    let mut push_if_in_window = |occ_dt: DateTime<Utc>| {
        let occ_iso = occ_dt.to_rfc3339();
        let occ_date_str = occ_dt.date_naive().format("%Y-%m-%d").to_string();
        if raw_ev.exdates.contains(&occ_date_str) || raw_ev.exdates.contains(&occ_iso) {
            return;
        }
        if (occ_dt + duration) >= eff_window_start && occ_dt <= eff_window_end {
            let occurrence_uid = format!("{}_{}", raw_ev.base_uid, occ_iso);
            occurrences.push(make_occ(
                occurrence_uid,
                occ_iso,
                (occ_dt + duration).to_rfc3339(),
            ));
        }
    };

    match rrule.freq {
        RRuleFreq::Weekly => {
            let mut by_day = rrule.by_day.clone();
            if by_day.is_empty() {
                by_day.push(start_dt.weekday());
            }
            by_day.sort_by_key(|w| w.num_days_from_monday());

            let days_from_monday = start_dt.weekday().num_days_from_monday() as i64;
            let mut current_week_monday =
                start_dt.date_naive() - chrono::Duration::days(days_from_monday);

            let max_iter = 1200usize;
            let mut iter = 0usize;

            'outer_weekly: while iter < max_iter {
                iter += 1;
                if current_week_monday > eff_window_end.date_naive() {
                    break 'outer_weekly;
                }
                if let Some(until) = rrule.until {
                    if current_week_monday > until.date_naive() {
                        break 'outer_weekly;
                    }
                }

                for &target_day in &by_day {
                    let offset = target_day.num_days_from_monday() as i64;
                    let occ_date = current_week_monday + chrono::Duration::days(offset);
                    let occ_naive = occ_date.and_time(start_dt.time());
                    let occ_dt = Utc.from_utc_datetime(&occ_naive);

                    if occ_dt < start_dt {
                        continue;
                    }
                    if let Some(until) = rrule.until {
                        if occ_dt > until {
                            continue;
                        }
                    }

                    total_count += 1;
                    if let Some(max_count) = rrule.count {
                        if total_count > max_count {
                            break 'outer_weekly;
                        }
                    }

                    push_if_in_window(occ_dt);
                }

                current_week_monday += chrono::Duration::weeks(rrule.interval as i64);
            }
        }
        RRuleFreq::Daily => {
            let mut current = start_dt;
            let mut iter = 0usize;
            let max_iter = 2000usize;

            while iter < max_iter {
                iter += 1;
                if current > eff_window_end {
                    break;
                }
                if let Some(until) = rrule.until {
                    if current > until {
                        break;
                    }
                }

                total_count += 1;
                if let Some(max_count) = rrule.count {
                    if total_count > max_count {
                        break;
                    }
                }

                push_if_in_window(current);

                current += chrono::Duration::days(rrule.interval as i64);
            }
        }
        RRuleFreq::Monthly => {
            let mut iter = 0usize;
            let max_iter = 120usize;
            let start_year = start_dt.year();
            let start_month = start_dt.month();
            let start_day = start_dt.day();

            while iter < max_iter {
                let total_months = (start_year as i64 * 12 + (start_month as i64 - 1))
                    + (iter as i64 * rrule.interval as i64);
                let cur_year = (total_months / 12) as i32;
                let cur_month = ((total_months % 12) + 1) as u32;

                iter += 1;

                let max_days = if cur_month == 12 {
                    NaiveDate::from_ymd_opt(cur_year + 1, 1, 1)
                        .and_then(|d| d.pred_opt())
                        .map(|d| d.day())
                        .unwrap_or(31)
                } else {
                    NaiveDate::from_ymd_opt(cur_year, cur_month + 1, 1)
                        .and_then(|d| d.pred_opt())
                        .map(|d| d.day())
                        .unwrap_or(30)
                };
                let target_day = start_day.min(max_days);
                let Some(occ_date) = NaiveDate::from_ymd_opt(cur_year, cur_month, target_day)
                else {
                    continue;
                };
                let occ_naive = occ_date.and_time(start_dt.time());
                let occ_dt = Utc.from_utc_datetime(&occ_naive);

                if occ_dt > eff_window_end {
                    break;
                }
                if let Some(until) = rrule.until {
                    if occ_dt > until {
                        break;
                    }
                }

                total_count += 1;
                if let Some(max_count) = rrule.count {
                    if total_count > max_count {
                        break;
                    }
                }

                push_if_in_window(occ_dt);
            }
        }
        RRuleFreq::Yearly => {
            let mut iter = 0usize;
            let max_iter = 50usize;

            while iter < max_iter {
                let cur_year = start_dt.year() + (iter as i32 * rrule.interval as i32);
                iter += 1;

                let Some(occ_date) =
                    NaiveDate::from_ymd_opt(cur_year, start_dt.month(), start_dt.day())
                else {
                    continue;
                };
                let occ_naive = occ_date.and_time(start_dt.time());
                let occ_dt = Utc.from_utc_datetime(&occ_naive);

                if occ_dt > eff_window_end {
                    break;
                }
                if let Some(until) = rrule.until {
                    if occ_dt > until {
                        break;
                    }
                }

                total_count += 1;
                if let Some(max_count) = rrule.count {
                    if total_count > max_count {
                        break;
                    }
                }

                push_if_in_window(occ_dt);
            }
        }
    }

    if occurrences.is_empty()
        && (start_dt + duration >= eff_window_start && start_dt <= eff_window_end)
    {
        occurrences.push(make_occ(
            raw_ev.external_uid.clone(),
            raw_ev.starts_at.clone(),
            raw_ev.ends_at.clone(),
        ));
    }

    occurrences
}

fn parse_ics_attendee(key_part: &str, val_part: &str) -> Option<String> {
    for param in key_part.split(';') {
        let p = param.trim();
        if let Some(rest) = p.strip_prefix("CN=") {
            let name = rest.trim_matches('"').trim();
            if !name.is_empty() {
                return Some(name.to_owned());
            }
        }
    }
    let cleaned = val_part
        .trim()
        .strip_prefix("mailto:")
        .or_else(|| val_part.trim().strip_prefix("MAILTO:"))
        .unwrap_or(val_part.trim());
    if !cleaned.is_empty() {
        Some(cleaned.to_owned())
    } else {
        None
    }
}

#[allow(dead_code)]
pub fn parse_ics_events(raw: &str) -> Vec<ParsedCalendarEvent> {
    parse_ics_events_within_window(raw, None, None)
}

pub fn parse_ics_events_within_window(
    raw: &str,
    window_start: Option<DateTime<Utc>>,
    window_end: Option<DateTime<Utc>>,
) -> Vec<ParsedCalendarEvent> {
    let lines = unfold_ics_lines(raw);
    let mut raw_events = Vec::new();
    let mut in_event = false;
    let mut uid = String::new();
    let mut summary = String::new();
    let mut description: Option<String> = None;
    let mut location: Option<String> = None;
    let mut explicit_url: Option<String> = None;
    let mut conference_url: Option<String> = None;
    let mut organizer: Option<String> = None;
    let mut starts_at: Option<(String, bool)> = None;
    let mut ends_at: Option<(String, bool)> = None;
    let mut rrule: Option<String> = None;
    let mut recurrence_id: Option<(String, bool)> = None;
    let mut exdates = HashSet::new();
    let mut attendees = Vec::new();
    let mut is_cancelled = false;
    let mut idx = 0usize;

    for line in lines {
        let trimmed = line.trim();
        if trimmed == "BEGIN:VEVENT" {
            in_event = true;
            is_cancelled = false;
            uid.clear();
            summary.clear();
            description = None;
            location = None;
            explicit_url = None;
            conference_url = None;
            organizer = None;
            starts_at = None;
            ends_at = None;
            rrule = None;
            recurrence_id = None;
            exdates.clear();
            attendees.clear();
            continue;
        }
        if trimmed == "END:VEVENT" {
            if in_event {
                in_event = false;
                if let Some((start_iso, all_day)) = starts_at.take() {
                    idx += 1;
                    let end_iso = ends_at
                        .take()
                        .map(|(e, _)| e)
                        .unwrap_or_else(|| start_iso.clone());
                    let title = if summary.trim().is_empty() {
                        "(Untitled meeting)".to_owned()
                    } else {
                        summary.trim().to_owned()
                    };
                    let meeting_url = conference_url
                        .take()
                        .or_else(|| {
                            extract_meeting_url(&[
                                explicit_url.as_deref(),
                                location.as_deref(),
                                description.as_deref(),
                            ])
                        })
                        .or_else(|| explicit_url.clone());
                    let base_uid = if uid.trim().is_empty() {
                        format!("ics-{idx}-{start_iso}")
                    } else {
                        uid.trim().to_owned()
                    };
                    let external_uid = if let Some((rec_iso, _)) = recurrence_id.take() {
                        format!("{base_uid}_{rec_iso}")
                    } else {
                        base_uid.clone()
                    };
                    let is_recurring = rrule.is_some() || recurrence_id.is_some();
                    let attendees_json = if !attendees.is_empty() {
                        serde_json::to_string(&attendees).ok()
                    } else {
                        None
                    };
                    raw_events.push(RawParsedIcsEvent {
                        base_uid,
                        external_uid,
                        title,
                        description: description.take(),
                        location: location.take(),
                        meeting_url,
                        starts_at: start_iso,
                        ends_at: end_iso,
                        all_day,
                        organizer: organizer.take(),
                        rrule: rrule.take(),
                        exdates: std::mem::take(&mut exdates),
                        is_recurring,
                        attendees: attendees_json,
                        cancelled: is_cancelled,
                    });
                    attendees.clear();
                }
            }
            continue;
        }
        if !in_event {
            continue;
        }
        let Some((key_part, val_part)) = split_ics_property(trimmed) else {
            continue;
        };
        let prop = key_part
            .split(';')
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_uppercase();
        match prop.as_str() {
            "UID" => uid = unescape_ics_text(val_part),
            "SUMMARY" => summary = unescape_ics_text(val_part),
            "DESCRIPTION" => {
                let text = unescape_ics_text(val_part);
                if !text.trim().is_empty() {
                    description = Some(text);
                }
            }
            "LOCATION" => {
                let text = unescape_ics_text(val_part);
                if !text.trim().is_empty() {
                    location = Some(text);
                }
            }
            "URL" => {
                let u = val_part.trim();
                if u.starts_with("http://") || u.starts_with("https://") {
                    explicit_url = Some(u.to_owned());
                }
            }
            "X-GOOGLE-CONFERENCE" => {
                let u = val_part.trim();
                if u.starts_with("http://") || u.starts_with("https://") {
                    conference_url = Some(u.to_owned());
                }
            }
            "ORGANIZER" => {
                let cleaned = val_part
                    .trim()
                    .strip_prefix("mailto:")
                    .or_else(|| val_part.trim().strip_prefix("MAILTO:"))
                    .unwrap_or(val_part.trim());
                if !cleaned.is_empty() {
                    organizer = Some(cleaned.to_owned());
                }
            }
            "ATTENDEE" => {
                if let Some(att) = parse_ics_attendee(key_part, val_part) {
                    attendees.push(att);
                }
            }
            "STATUS" => {
                if val_part.trim().eq_ignore_ascii_case("CANCELLED") {
                    is_cancelled = true;
                }
            }
            "DTSTART" => starts_at = parse_ics_datetime(key_part, val_part),
            "DTEND" => ends_at = parse_ics_datetime(key_part, val_part),
            "RRULE" => rrule = Some(val_part.trim().to_owned()),
            "RECURRENCE-ID" => recurrence_id = parse_ics_datetime(key_part, val_part),
            "EXDATE" => {
                for token in val_part.split(',') {
                    if let Some((iso, _)) = parse_ics_datetime(key_part, token) {
                        exdates.insert(iso.clone());
                        if let Some(date_part) = iso.split('T').next() {
                            exdates.insert(date_part.to_owned());
                        }
                    }
                }
            }
            _ => {}
        }
    }

    let mut events_map: HashMap<String, ParsedCalendarEvent> = HashMap::new();

    // 1. Expand recurring events
    for raw_ev in &raw_events {
        if let Some(rrule_str) = raw_ev.rrule.as_deref() {
            if let Some(rrule) = parse_rrule(rrule_str) {
                let occurrences = expand_rrule(raw_ev, &rrule, window_start, window_end);
                for occ in occurrences {
                    events_map.insert(occ.external_uid.clone(), occ);
                }
                continue;
            }
        }
    }

    // 2. Non-recurring events and specific RECURRENCE-ID overrides
    for raw_ev in raw_events {
        if raw_ev.rrule.is_some() {
            continue;
        }
        let ev = ParsedCalendarEvent {
            external_uid: raw_ev.external_uid.clone(),
            title: raw_ev.title,
            description: raw_ev.description,
            location: raw_ev.location,
            meeting_url: raw_ev.meeting_url,
            starts_at: raw_ev.starts_at,
            ends_at: raw_ev.ends_at,
            all_day: raw_ev.all_day,
            organizer: raw_ev.organizer,
            is_recurring: raw_ev.is_recurring,
            attendees: raw_ev.attendees,
            cancelled: raw_ev.cancelled,
        };
        events_map.insert(ev.external_uid.clone(), ev);
    }

    let mut result: Vec<ParsedCalendarEvent> = events_map.into_values().collect();
    result.sort_by(|a, b| a.starts_at.cmp(&b.starts_at));
    result
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoogleEventsResponse {
    #[serde(default)]
    items: Vec<GoogleEventItem>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoogleEventItem {
    id: String,
    summary: Option<String>,
    description: Option<String>,
    location: Option<String>,
    hangout_link: Option<String>,
    conference_data: Option<GoogleConferenceData>,
    organizer: Option<GoogleOrganizer>,
    start: Option<GoogleEventTime>,
    end: Option<GoogleEventTime>,
    status: Option<String>,
    #[serde(default)]
    recurring_event_id: Option<String>,
    #[serde(default)]
    recurrence: Vec<String>,
    #[serde(default)]
    attendees: Vec<GoogleAttendee>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoogleAttendee {
    email: Option<String>,
    display_name: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoogleConferenceData {
    #[serde(default)]
    entry_points: Vec<GoogleEntryPoint>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoogleEntryPoint {
    uri: Option<String>,
    entry_point_type: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoogleOrganizer {
    email: Option<String>,
    display_name: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoogleEventTime {
    date_time: Option<String>,
    date: Option<String>,
}

fn parse_google_time(t: Option<&GoogleEventTime>) -> Option<(String, bool)> {
    let time = t?;
    if let Some(dt_raw) = time.date_time.as_deref() {
        let dt = DateTime::parse_from_rfc3339(dt_raw).ok()?;
        return Some((dt.with_timezone(&Utc).to_rfc3339(), false));
    }
    if let Some(date_raw) = time.date.as_deref() {
        let d = NaiveDate::parse_from_str(date_raw, "%Y-%m-%d").ok()?;
        let dt = Utc.from_utc_datetime(&d.and_hms_opt(0, 0, 0)?);
        return Some((dt.to_rfc3339(), true));
    }
    None
}

pub fn parse_google_calendar_events(
    json_body: &str,
) -> Result<Vec<ParsedCalendarEvent>, CalendarSyncError> {
    let payload: GoogleEventsResponse =
        serde_json::from_str(json_body).map_err(|e| CalendarSyncError::Parse(e.to_string()))?;
    let mut events = Vec::new();
    for item in payload.items {
        let cancelled = item.status.as_deref() == Some("cancelled");
        let Some((starts_at, all_day)) = parse_google_time(item.start.as_ref()) else {
            continue;
        };
        let ends_at = parse_google_time(item.end.as_ref())
            .map(|(s, _)| s)
            .unwrap_or_else(|| starts_at.clone());
        let conf_uri = item.conference_data.and_then(|cd| {
            cd.entry_points
                .into_iter()
                .find(|ep| ep.entry_point_type.as_deref() == Some("video"))
                .and_then(|ep| ep.uri)
        });
        let meeting_url = conf_uri.or(item.hangout_link).or_else(|| {
            extract_meeting_url(&[item.location.as_deref(), item.description.as_deref()])
        });
        let organizer = item.organizer.and_then(|o| o.display_name.or(o.email));
        let is_recurring = item.recurring_event_id.is_some() || !item.recurrence.is_empty();
        let attendees_list: Vec<String> = item
            .attendees
            .into_iter()
            .filter_map(|a| match (a.display_name, a.email) {
                (Some(n), Some(e)) if !n.trim().is_empty() && !e.trim().is_empty() => {
                    Some(format!("{n} <{e}>"))
                }
                (Some(n), _) if !n.trim().is_empty() => Some(n),
                (_, Some(e)) if !e.trim().is_empty() => Some(e),
                _ => None,
            })
            .collect();
        let attendees = if !attendees_list.is_empty() {
            serde_json::to_string(&attendees_list).ok()
        } else {
            None
        };

        events.push(ParsedCalendarEvent {
            external_uid: item.id,
            title: item
                .summary
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "(Untitled meeting)".to_owned()),
            description: item.description.filter(|s| !s.trim().is_empty()),
            location: item.location.filter(|s| !s.trim().is_empty()),
            meeting_url,
            starts_at,
            ends_at,
            all_day,
            organizer,
            is_recurring,
            attendees,
            cancelled,
        });
    }
    Ok(events)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OutlookEventsResponse {
    #[serde(default)]
    value: Vec<OutlookEventItem>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OutlookEventItem {
    id: String,
    subject: Option<String>,
    body_preview: Option<String>,
    location: Option<OutlookLocation>,
    online_meeting: Option<OutlookOnlineMeeting>,
    online_meeting_url: Option<String>,
    organizer: Option<OutlookOrganizer>,
    start: Option<OutlookDateTime>,
    end: Option<OutlookDateTime>,
    is_all_day: Option<bool>,
    is_cancelled: Option<bool>,
    #[serde(default, rename = "type")]
    event_type: Option<String>,
    #[serde(default)]
    series_master_id: Option<String>,
    #[serde(default)]
    recurrence: Option<serde_json::Value>,
    #[serde(default)]
    attendees: Vec<OutlookAttendeeItem>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OutlookAttendeeItem {
    email_address: Option<OutlookEmailAddress>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OutlookLocation {
    display_name: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OutlookOnlineMeeting {
    join_url: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OutlookOrganizer {
    email_address: Option<OutlookEmailAddress>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OutlookEmailAddress {
    name: Option<String>,
    address: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OutlookDateTime {
    date_time: String,
}

fn parse_outlook_time(dt_opt: Option<&OutlookDateTime>) -> Option<String> {
    let raw = dt_opt?.date_time.trim();
    if let Ok(dt) = DateTime::parse_from_rfc3339(raw) {
        return Some(dt.with_timezone(&Utc).to_rfc3339());
    }
    let clean = raw.split('.').next().unwrap_or(raw);
    if let Ok(naive) = NaiveDateTime::parse_from_str(clean, "%Y-%m-%dT%H:%M:%S") {
        return Some(Utc.from_utc_datetime(&naive).to_rfc3339());
    }
    None
}

pub fn parse_outlook_calendar_events(
    json_body: &str,
) -> Result<Vec<ParsedCalendarEvent>, CalendarSyncError> {
    let payload: OutlookEventsResponse =
        serde_json::from_str(json_body).map_err(|e| CalendarSyncError::Parse(e.to_string()))?;
    let mut events = Vec::new();
    for item in payload.value {
        let cancelled = item.is_cancelled == Some(true);
        let Some(starts_at) = parse_outlook_time(item.start.as_ref()) else {
            continue;
        };
        let ends_at = parse_outlook_time(item.end.as_ref()).unwrap_or_else(|| starts_at.clone());
        let location = item
            .location
            .and_then(|l| l.display_name)
            .filter(|s| !s.trim().is_empty());
        let description = item.body_preview.filter(|s| !s.trim().is_empty());
        let meeting_url = item
            .online_meeting
            .and_then(|m| m.join_url)
            .or(item.online_meeting_url)
            .or_else(|| extract_meeting_url(&[location.as_deref(), description.as_deref()]));
        let organizer = item
            .organizer
            .and_then(|o| o.email_address)
            .and_then(|e| e.name.or(e.address));
        let is_recurring = item.series_master_id.is_some()
            || item.recurrence.is_some()
            || item.event_type.as_deref().is_some_and(|t| {
                t.eq_ignore_ascii_case("occurrence")
                    || t.eq_ignore_ascii_case("seriesMaster")
                    || t.eq_ignore_ascii_case("exception")
            });
        let attendees_list: Vec<String> = item
            .attendees
            .into_iter()
            .filter_map(|a| a.email_address)
            .filter_map(|e| match (e.name, e.address) {
                (Some(n), Some(addr)) if !n.trim().is_empty() && !addr.trim().is_empty() => {
                    Some(format!("{n} <{addr}>"))
                }
                (Some(n), _) if !n.trim().is_empty() => Some(n),
                (_, Some(addr)) if !addr.trim().is_empty() => Some(addr),
                _ => None,
            })
            .collect();
        let attendees = if !attendees_list.is_empty() {
            serde_json::to_string(&attendees_list).ok()
        } else {
            None
        };

        events.push(ParsedCalendarEvent {
            external_uid: item.id,
            title: item
                .subject
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "(Untitled meeting)".to_owned()),
            description,
            location,
            meeting_url,
            starts_at,
            ends_at,
            all_day: item.is_all_day.unwrap_or(false),
            organizer,
            is_recurring,
            attendees,
            cancelled,
        });
    }
    Ok(events)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ics_folded_events_and_meeting_urls() {
        let ics = "\
BEGIN:VCALENDAR\r
VERSION:2.0\r
BEGIN:VEVENT\r
UID:meet-1@example.com\r
DTSTART:20261112T090000Z\r
DTEND:20261112T100000Z\r
SUMMARY:Architecture Sync\r
DESCRIPTION:Agenda: review Q4 roadmap and join at https://meet.google.com/\r
 abc-defg-hij for video.\r
ORGANIZER:mailto:lead@company.com\r
END:VEVENT\r
BEGIN:VEVENT\r
UID:allday-2@example.com\r
DTSTART;VALUE=DATE:20261113\r
DTEND;VALUE=DATE:20261114\r
SUMMARY:Team Offsite\r
END:VEVENT\r
END:VCALENDAR\r\n";

        let events = parse_ics_events(ics);
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].title, "Architecture Sync");
        assert_eq!(
            events[0].meeting_url.as_deref(),
            Some("https://meet.google.com/abc-defg-hij")
        );
        assert_eq!(events[0].organizer.as_deref(), Some("lead@company.com"));
        assert!(!events[0].all_day);
        assert_eq!(events[1].title, "Team Offsite");
        assert!(events[1].all_day);
    }

    #[test]
    fn parses_google_and_outlook_calendar_payloads() {
        let google_json = r#"{
          "items": [
            {
              "id": "g-1",
              "summary": "Sprint Planning",
              "hangoutLink": "https://meet.google.com/xyz-123",
              "organizer": { "displayName": "Sara Nouri", "email": "sara@example.com" },
              "start": { "dateTime": "2026-11-12T10:30:00Z" },
              "end": { "dateTime": "2026-11-12T11:30:00Z" }
            }
          ]
        }"#;
        let g = parse_google_calendar_events(google_json).unwrap();
        assert_eq!(g.len(), 1);
        assert_eq!(g[0].title, "Sprint Planning");
        assert_eq!(g[0].organizer.as_deref(), Some("Sara Nouri"));

        let outlook_json = r#"{
          "value": [
            {
              "id": "o-1",
              "subject": "Customer Demo",
              "onlineMeeting": { "joinUrl": "https://teams.microsoft.com/l/meetup-join/123" },
              "start": { "dateTime": "2026-11-12T14:00:00.0000000" },
              "end": { "dateTime": "2026-11-12T14:45:00.0000000" }
            }
          ]
        }"#;
        let o = parse_outlook_calendar_events(outlook_json).unwrap();
        assert_eq!(o.len(), 1);
        assert_eq!(
            o[0].meeting_url.as_deref(),
            Some("https://teams.microsoft.com/l/meetup-join/123")
        );
    }

    #[test]
    fn imap_source_is_normalized_to_a_canonical_address() {
        assert_eq!(
            normalize_calendar_source("imap", "mail.co.com").unwrap(),
            "imaps://mail.co.com:993/INBOX"
        );
        assert_eq!(
            normalize_calendar_source("imap", "imap+starttls://mail.co.com:143").unwrap(),
            "imap+starttls://mail.co.com:143/INBOX"
        );
        assert!(normalize_calendar_source("imap", "").is_err());
    }

    #[test]
    fn exchange_url_reduces_owa_and_autodiscover_paths_to_the_ews_endpoint() {
        for raw in [
            "mail.co.com/owa",
            "https://mail.co.com/owa/",
            "https://mail.co.com/owa/#path=/calendar",
            "mail.co.com:444/autodiscover/autodiscover.xml",
            "https://mail.co.com?x=1",
        ] {
            let url = normalize_calendar_source("exchange", raw).unwrap();
            assert!(
                url.ends_with("/EWS/Exchange.asmx") && url.matches("/EWS/").count() == 1,
                "{raw} -> {url}"
            );
            assert!(
                !url.contains("/owa") && !url.contains("autodiscover"),
                "{url}"
            );
        }
        assert_eq!(
            normalize_calendar_source("exchange", "https://mail.co.com/owa/EWS/Exchange.asmx")
                .unwrap(),
            "https://mail.co.com/EWS/Exchange.asmx"
        );
        assert_eq!(
            normalize_calendar_source("exchange", "mail.co.com:444/owa").unwrap(),
            "https://mail.co.com:444/EWS/Exchange.asmx"
        );
    }

    #[test]
    fn soap_faults_and_error_responses_become_readable_reasons() {
        let fault = r#"<s:Envelope><s:Body><s:Fault><faultcode>a:ErrorInvalidServerVersion</faultcode><faultstring xml:lang="en-US">The specified server version is invalid.</faultstring></s:Fault></s:Body></s:Envelope>"#;
        assert_eq!(
            extract_error_reason(fault),
            "The specified server version is invalid."
        );
        let ok_with_error = r#"<m:FindItemResponseMessage ResponseClass="Error"><m:MessageText>Access is denied.</m:MessageText><m:ResponseCode>ErrorAccessDenied</m:ResponseCode></m:FindItemResponseMessage>"#;
        match parse_ews_calendar_events(ok_with_error) {
            Err(CalendarSyncError::Parse(reason)) => {
                assert_eq!(reason, "ErrorAccessDenied: Access is denied.")
            }
            other => panic!("expected parse error, got {other:?}"),
        }
        assert_eq!(
            extract_error_reason(
                "<html><body><h1>Server   Error</h1><p>Try later</p></body></html>"
            ),
            "Server Error Try later"
        );
    }

    #[test]
    fn fortiweb_block_page_reports_attack_and_message_ids_past_large_style_block() {
        let padding = "A".repeat(35_000);
        let body = format!(
            "<html><head><style>.header {{ background: url(data:image/png;base64,{padding}); }}</style><title>The URL you requested has been blocked</title></head><body><h3>Web Page Blocked!</h3><p>URL: mail.example.com/auth/login<br/>Attack ID: 20000001<br/>Message ID: 000765607223</p></body></html>"
        );
        assert_eq!(
            extract_error_reason(&body),
            "Web Page Blocked (Attack ID: 20000001, Message ID: 000765607223)"
        );
    }

    #[test]
    fn ews_dates_use_plain_utc_format() {
        assert_eq!(
            ews_utc("2026-10-01T08:30:15.123456+00:00"),
            "2026-10-01T08:30:15Z"
        );
        assert_eq!(ews_utc("2026-10-01T12:00:00+03:30"), "2026-10-01T08:30:00Z");
    }

    #[test]
    fn parses_ews_exchange_calendar_payloads_and_auth() {
        assert_eq!(
            normalize_calendar_source("exchange", "mail.company.com").unwrap(),
            "https://mail.company.com/EWS/Exchange.asmx"
        );
        assert_eq!(
            normalize_calendar_source("exchange", "https://mail.company.com/EWS").unwrap(),
            "https://mail.company.com/EWS/Exchange.asmx"
        );
        assert_eq!(
            normalize_calendar_source("exchange", "https://mail.company.com/EWS/Exchange.asmx")
                .unwrap(),
            "https://mail.company.com/EWS/Exchange.asmx"
        );
        assert_eq!(
            normalize_calendar_source("exchange", "").unwrap(),
            "https://outlook.office365.com/EWS/Exchange.asmx"
        );
        assert_eq!(
            normalize_calendar_source(
                "ics",
                "webcal://mail.example.com/owa/calendar/user@example.com/reachcalendar.ics?layout=premium"
            )
            .unwrap(),
            "webcal://mail.example.com/owa/calendar/user@example.com/reachcalendar.ics?layout=premium"
        );

        let (u, p) = parse_auth_credentials(Some(
            "{\"username\":\"john@company.com\",\"password\":\"secret123\"}",
        ))
        .unwrap();
        assert_eq!(u, "john@company.com");
        assert_eq!(p, "secret123");

        let (u2, p2) = parse_auth_credentials(Some("mary@corp.local:pass456")).unwrap();
        assert_eq!(u2, "mary@corp.local");
        assert_eq!(p2, "pass456");

        let ews_xml = r#"<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
  <s:Body>
    <m:FindItemResponse xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages" xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types">
      <m:ResponseMessages>
        <m:FindItemResponseMessage ResponseClass="Success">
          <m:RootFolder TotalItemsInView="2">
            <t:Items>
              <t:CalendarItem>
                <t:ItemId Id="AAMkAD-exchange-item-1" ChangeKey="DwAAAB..."/>
                <t:Subject>Sprint Planning &amp; Estimation</t:Subject>
                <t:Start>2026-11-14T09:00:00Z</t:Start>
                <t:End>2026-11-14T10:00:00Z</t:End>
                <t:IsAllDayEvent>false</t:IsAllDayEvent>
                <t:Location>https://teams.microsoft.com/l/meetup-join/meeting-1234</t:Location>
                <t:Organizer>
                  <t:Mailbox>
                    <t:Name>Tech Lead</t:Name>
                    <t:EmailAddress>lead@company.com</t:EmailAddress>
                  </t:Mailbox>
                </t:Organizer>
              </t:CalendarItem>
              <t:CalendarItem>
                <t:ItemId Id="BBMkBD-exchange-item-2"/>
                <t:Subject>Company Holiday</t:Subject>
                <t:Start>2026-11-15T00:00:00Z</t:Start>
                <t:End>2026-11-16T00:00:00Z</t:End>
                <t:IsAllDayEvent>true</t:IsAllDayEvent>
              </t:CalendarItem>
            </t:Items>
          </m:RootFolder>
        </m:FindItemResponseMessage>
      </m:ResponseMessages>
    </m:FindItemResponse>
  </s:Body>
</s:Envelope>"#;

        let items = parse_ews_calendar_events(ews_xml).unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].external_uid, "AAMkAD-exchange-item-1");
        assert_eq!(items[0].title, "Sprint Planning & Estimation");
        assert_eq!(items[0].starts_at, "2026-11-14T09:00:00+00:00");
        assert_eq!(items[0].ends_at, "2026-11-14T10:00:00+00:00");
        assert_eq!(
            items[0].meeting_url.as_deref(),
            Some("https://teams.microsoft.com/l/meetup-join/meeting-1234")
        );
        assert_eq!(
            items[0].organizer.as_deref(),
            Some("Tech Lead <lead@company.com>")
        );
        assert!(!items[0].all_day);

        assert_eq!(items[1].external_uid, "BBMkBD-exchange-item-2");
        assert_eq!(items[1].title, "Company Holiday");
        assert!(items[1].all_day);
    }

    #[test]
    fn parses_ics_with_quoted_timezone_having_colon() {
        let ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Team Daily\r\nDTSTART;TZID=\"(UTC+03:30) Tehran\":20261014T110000\r\nDTEND;TZID=\"(UTC+03:30) Tehran\":20261014T113000\r\nUID:sample-uid-123\r\nEND:VEVENT\r\nEND:VCALENDAR";
        let events = parse_ics_events(ics);
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].title, "Team Daily");
        assert_eq!(events[0].starts_at, "2026-10-14T07:30:00+00:00");
        assert_eq!(events[0].ends_at, "2026-10-14T08:00:00+00:00");
    }

    #[test]
    fn expands_weekly_recurring_event_into_instances() {
        let ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Team Daily\r\nDTSTART;TZID=\"(UTC+03:30) Tehran\":20261014T110000\r\nDTEND;TZID=\"(UTC+03:30) Tehran\":20261014T113000\r\nRRULE:FREQ=WEEKLY;UNTIL=20261229T073000Z;INTERVAL=1;BYDAY=SU,MO,TU,WE,SA;WKST=SA\r\nUID:cust-daily-999\r\nEND:VEVENT\r\nEND:VCALENDAR";

        let win_start = DateTime::parse_from_rfc3339("2026-11-01T00:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let win_end = DateTime::parse_from_rfc3339("2026-11-30T23:59:59Z")
            .unwrap()
            .with_timezone(&Utc);

        let events = parse_ics_events_within_window(ics, Some(win_start), Some(win_end));
        // In November 2026, there are 21 work days (SU, MO, TU, WE, SA)
        assert!(events.len() >= 20);

        // Verify occurrence on Saturday 2026-11-14 at 07:30 UTC (11:00 Tehran)
        let nov_14 = events
            .iter()
            .find(|e| e.starts_at.starts_with("2026-11-14T07:30:00"));
        assert!(nov_14.is_some(), "Expected occurrence on 2026-11-14");
        let nov_14_ev = nov_14.unwrap();
        assert_eq!(nov_14_ev.title, "Team Daily");
        assert_eq!(nov_14_ev.ends_at, "2026-11-14T08:00:00+00:00");
        assert_eq!(
            nov_14_ev.external_uid,
            "cust-daily-999_2026-11-14T07:30:00+00:00"
        );
        assert!(nov_14_ev.is_recurring);
    }

    #[test]
    fn parses_ics_attendees_and_recurrence_flag() {
        let ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Sprint Review\r\nDTSTART:20261115T090000Z\r\nDTEND:20261115T100000Z\r\nRRULE:FREQ=WEEKLY;COUNT=5\r\nATTENDEE;CN=Reza Karimi;ROLE=REQ-PARTICIPANT:mailto:reza@example.com\r\nATTENDEE;CN=\"Sara Nouri\":mailto:sara@example.com\r\nATTENDEE:mailto:guest@external.com\r\nUID:sprint-review-123\r\nEND:VEVENT\r\nEND:VCALENDAR";
        let events = parse_ics_events(ics);
        assert_eq!(events.len(), 5);
        for ev in &events {
            assert!(ev.is_recurring);
            assert!(ev.attendees.is_some());
            let att_json = ev.attendees.as_ref().unwrap();
            assert!(att_json.contains("Reza Karimi"));
            assert!(att_json.contains("Sara Nouri"));
            assert!(att_json.contains("guest@external.com"));
        }
    }

    #[test]
    fn respects_exdate_to_skip_cancelled_occurrence() {
        let ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Weekly Standup\r\nDTSTART:20261101T090000Z\r\nDTEND:20261101T100000Z\r\nRRULE:FREQ=DAILY;COUNT=3\r\nEXDATE:20261102T090000Z\r\nUID:daily-standup-uid\r\nEND:VEVENT\r\nEND:VCALENDAR";

        let events = parse_ics_events(ics);
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].starts_at, "2026-11-01T09:00:00+00:00");
        assert_eq!(events[1].starts_at, "2026-11-03T09:00:00+00:00");
    }

    #[test]
    fn marks_cancelled_ics_events() {
        let ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Active Meeting\r\nDTSTART:20261101T090000Z\r\nDTEND:20261101T100000Z\r\nUID:active-uid\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nSUMMARY:Cancelled Meeting\r\nDTSTART:20261101T110000Z\r\nDTEND:20261101T120000Z\r\nUID:cancelled-uid\r\nSTATUS:CANCELLED\r\nEND:VEVENT\r\nEND:VCALENDAR";

        let events = parse_ics_events(ics);
        let state: Vec<_> = events
            .iter()
            .map(|e| (e.external_uid.as_str(), e.cancelled))
            .collect();
        assert_eq!(state, [("active-uid", false), ("cancelled-uid", true)]);
    }

    #[test]
    fn a_cancelled_occurrence_replaces_the_plain_one_of_its_series() {
        let ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Standup\r\nDTSTART:20261101T090000Z\r\nDTEND:20261101T100000Z\r\nRRULE:FREQ=DAILY;COUNT=3\r\nUID:standup\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nSUMMARY:Standup\r\nRECURRENCE-ID:20261102T090000Z\r\nDTSTART:20261102T090000Z\r\nDTEND:20261102T100000Z\r\nUID:standup\r\nSTATUS:CANCELLED\r\nEND:VEVENT\r\nEND:VCALENDAR";

        let cancelled: Vec<bool> = parse_ics_events(ics).iter().map(|e| e.cancelled).collect();
        assert_eq!(cancelled, [false, true, false]);
    }

    #[test]
    fn marks_cancelled_events_of_exchange_google_and_outlook() {
        let ews = r#"<m:FindItemResponseMessage ResponseClass="Success"><t:CalendarItem><t:ItemId Id="gone"/><t:Subject>Canceled: Planning</t:Subject><t:Start>2026-11-14T09:00:00Z</t:Start><t:End>2026-11-14T10:00:00Z</t:End><t:IsCancelled>true</t:IsCancelled></t:CalendarItem></m:FindItemResponseMessage>"#;
        assert!(parse_ews_calendar_events(ews).unwrap()[0].cancelled);

        let google = r#"{"items":[{"id":"gone","status":"cancelled","start":{"dateTime":"2026-11-14T09:00:00Z"}}]}"#;
        assert!(parse_google_calendar_events(google).unwrap()[0].cancelled);

        let outlook = r#"{"value":[{"id":"gone","isCancelled":true,"start":{"dateTime":"2026-11-14T09:00:00"}}]}"#;
        assert!(parse_outlook_calendar_events(outlook).unwrap()[0].cancelled);
    }
}
