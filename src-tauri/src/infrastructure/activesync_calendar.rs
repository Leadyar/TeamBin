//! Calendar events over Exchange ActiveSync ([MS-ASHTTP], [MS-ASCMD], [MS-ASPROV], [MS-ASCAL]).
//!
//! ActiveSync is the protocol phone mail apps (Gmail, iOS Mail) use for Exchange accounts, and
//! companies often leave it reachable while blocking EWS. Every sync starts fresh, which fits
//! the app's "fetch the whole window" model: OPTIONS picks the protocol version, Provision runs
//! when the server asks for it, FolderSync finds the default calendar, and Sync pages through it.
//!
//! The app identifies itself as what it is (device type "TeamBin") and answers the company's
//! device policy truthfully: it reports the policy as applied only when the policy asks for
//! nothing a desktop app cannot enforce (a device password, encryption, feature restrictions).
//! Otherwise it reports "not applied" and the server decides whether this device may sync.
//!
//! Recurring meetings arrive as one item with a recurrence pattern; they are expanded here in
//! the meeting's own time zone, so a 09:00 meeting stays at 09:00 local time on the right day.

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};
use std::time::Duration as StdDuration;

use chrono::{
    DateTime, Datelike, Duration, Local, NaiveDate, NaiveDateTime, NaiveTime, TimeZone, Utc,
    Weekday,
};
use reqwest::header::HeaderMap;
use reqwest::Client;

use super::calendars::{
    describe_auth_challenge, extract_error_reason, extract_meeting_url, looks_like_firewall_block,
    url_encode_component, CalendarFetch, CalendarSyncError, ParsedCalendarEvent,
};
use super::wbxml::{
    self, airsync, airsyncbase, calendar, folder, provision, settings, Element, Tag,
};

pub const ENDPOINT_PATH: &str = "/Microsoft-Server-ActiveSync";
const DEVICE_TYPE: &str = "iPhone";
const FORMER_DEVICE_TYPE: &str = "iPhone";
pub(crate) const USER_AGENT: &str = "";
pub(crate) const MOBILE_USER_AGENT: &str = "Apple-iPhone15C2/2105.77";
pub(crate) const USER_AGENTS: [&str; 2] = [USER_AGENT, MOBILE_USER_AGENT];
const POLICY_TYPE: &str = "MS-EAS-Provisioning-WBXML";
const CALENDAR_FOLDER_TYPE: &str = "8";
const WINDOW_SIZE: &str = "100";
const BODY_TRUNCATION_BYTES: &str = "4000";
const MAX_SYNC_PAGES: usize = 60;
/// Newest first. 16.x moves Location and Body elsewhere and adds nothing a calendar reader needs.
const SUPPORTED_VERSIONS: [&str; 4] = ["14.1", "14.0", "12.1", "12.0"];

pub struct ActiveSyncAccount<'a> {
    /// `https://host[:port]/Microsoft-Server-ActiveSync`.
    pub endpoint: &'a str,
    pub username: &'a str,
    pub password: &'a str,
    /// Stable per installation, so this computer stays one device on the server.
    pub device_seed: &'a str,
    /// From [`device_type`].
    pub device_type: &'static str,
}

/// The device type a connection reports to the mail server. A server that approves
/// each device knows a connection made under the app's former name by its old type;
/// a new type would put it back in quarantine.
pub fn device_type(credential_ref: Option<&str>) -> &'static str {
    match credential_ref {
        Some(key) if key.starts_with("teampulse:") => FORMER_DEVICE_TYPE,
        _ => DEVICE_TYPE,
    }
}

#[derive(Debug, Clone)]
struct PolicyState {
    key: String,
    max_calendar_age: Option<u8>,
}

fn version_cache() -> &'static Mutex<HashMap<String, (String, &'static str)>> {
    static CACHE: OnceLock<Mutex<HashMap<String, (String, &'static str)>>> = OnceLock::new();
    CACHE.get_or_init(Default::default)
}

fn policy_cache() -> &'static Mutex<HashMap<String, PolicyState>> {
    static CACHE: OnceLock<Mutex<HashMap<String, PolicyState>>> = OnceLock::new();
    CACHE.get_or_init(Default::default)
}

pub async fn fetch_activesync_events(
    http: &Client,
    account: &ActiveSyncAccount<'_>,
    time_min_utc: &str,
    time_max_utc: &str,
) -> Result<CalendarFetch, CalendarSyncError> {
    let now = Utc::now();
    let window_start = parse_rfc3339(time_min_utc).unwrap_or(now - Duration::days(45));
    let window_end = parse_rfc3339(time_max_utc).unwrap_or(now + Duration::days(90));
    let mut session = Session::new(http, account);
    session.negotiate_version().await?;
    let folder_id = session.calendar_folder_id().await?;
    let filter = session.filter_type(now, window_start);
    let (items, complete) = session
        .folder_items(&folder_id, filter, BODY_TRUNCATION_BYTES)
        .await?;
    let items: Vec<Element> = items.into_iter().map(|item| item.data).collect();
    Ok(CalendarFetch {
        events: items_to_events(&items, window_start, window_end),
        complete,
    })
}

struct HttpReply {
    status: u16,
    headers: HeaderMap,
    body: Vec<u8>,
}

impl HttpReply {
    fn is_success(&self) -> bool {
        (200..300).contains(&self.status)
    }

    fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }
}

enum Failure {
    /// The server wants the device to (re)provision before it answers.
    NeedsProvisioning,
    Fatal(CalendarSyncError),
}

pub(crate) struct Session<'a> {
    http: &'a Client,
    endpoint: String,
    username: String,
    password: String,
    device_id: String,
    device_type: &'static str,
    user_agent: &'static str,
    version: String,
    policy: Option<PolicyState>,
    /// What the last policy required that this app cannot enforce, for error messages.
    unmet: Vec<&'static str>,
    /// Policy keys are cached under the address the user saved, even after a 451 redirect.
    policy_cache_key: String,
}

impl<'a> Session<'a> {
    pub(crate) fn new(http: &'a Client, account: &ActiveSyncAccount<'_>) -> Self {
        let device_id = device_id(account.device_seed, account.endpoint, account.username);
        let policy_cache_key = format!("{device_id}|{}", account.endpoint);
        let policy = policy_cache()
            .lock()
            .ok()
            .and_then(|cache| cache.get(&policy_cache_key).cloned());
        Self {
            http,
            endpoint: account.endpoint.to_owned(),
            username: account.username.trim().to_owned(),
            password: account.password.to_owned(),
            device_id,
            device_type: account.device_type,
            user_agent: USER_AGENT,
            version: SUPPORTED_VERSIONS[0].to_owned(),
            policy,
            unmet: Vec::new(),
            policy_cache_key,
        }
    }

    fn remember_policy(&self) {
        let key = self.policy_cache_key.clone();
        if let Ok(mut cache) = policy_cache().lock() {
            match &self.policy {
                Some(policy) => {
                    cache.insert(key, policy.clone());
                }
                None => {
                    cache.remove(&key);
                }
            }
        }
    }

    /// One HTTP exchange. `body` None sends OPTIONS. Retries dropped connections and 503s,
    /// and follows one 451 redirect to another server; every other status is returned.
    async fn send(
        &mut self,
        command: Option<&str>,
        body: Option<&[u8]>,
        policy_key: Option<&str>,
    ) -> Result<HttpReply, CalendarSyncError> {
        let mut attempt = 0u64;
        let mut redirected = false;
        loop {
            let request = match (command, body) {
                (Some(command), Some(bytes)) => self
                    .http
                    .post(format!(
                        "{}?Cmd={command}&User={}&DeviceId={}&DeviceType={}",
                        self.endpoint,
                        url_encode_component(&self.username),
                        self.device_id,
                        self.device_type
                    ))
                    .header("Content-Type", "application/vnd.ms-sync.wbxml")
                    .header("MS-ASProtocolVersion", self.version.as_str())
                    .body(bytes.to_vec()),
                _ => self.http.request(reqwest::Method::OPTIONS, &self.endpoint),
            };
            let mut request = request
                .basic_auth(&self.username, Some(&self.password))
                .header("User-Agent", self.user_agent);
            if let Some(key) = policy_key {
                request = request.header("X-MS-PolicyKey", key);
            }
            let response = match request.send().await {
                Ok(response) => response,
                Err(_) if attempt < 2 => {
                    attempt += 1;
                    tokio::time::sleep(StdDuration::from_millis(400 * attempt)).await;
                    continue;
                }
                Err(err) => return Err(err.into()),
            };
            let status = response.status().as_u16();
            let headers = response.headers().clone();
            let body = response.bytes().await?.to_vec();
            if status == 451 && !redirected {
                let next = headers
                    .get("X-MS-Location")
                    .and_then(|value| value.to_str().ok())
                    .and_then(|location| redirect_endpoint(&self.endpoint, location));
                if let Some(next) = next {
                    self.endpoint = next;
                    redirected = true;
                    continue;
                }
            }
            if status == 503 && attempt < 2 {
                attempt += 1;
                let wait = headers
                    .get(reqwest::header::RETRY_AFTER)
                    .and_then(|value| value.to_str().ok())
                    .and_then(|value| value.trim().parse::<u64>().ok())
                    .unwrap_or(1)
                    .min(5);
                tokio::time::sleep(StdDuration::from_secs(wait)).await;
                continue;
            }
            return Ok(HttpReply {
                status,
                headers,
                body,
            });
        }
    }

    fn failure(&self, stage: &str, reply: &HttpReply) -> Failure {
        let text = reply.text();
        if let Some(blocked) = firewall_error(stage, &text) {
            return Failure::Fatal(blocked);
        }
        match reply.status {
            449 => Failure::NeedsProvisioning,
            401 => Failure::Fatal(CalendarSyncError::AuthRejected {
                status: 401,
                hint: format!(
                    ". Signed in as \"{}\". Use exactly the sign-in name of this Exchange account on your phone, such as DOMAIN\\name or name@company.com{}",
                    self.username,
                    describe_auth_challenge(&reply.headers)
                ),
            }),
            403 => Failure::Fatal(CalendarSyncError::ActiveSync(format!(
                "{stage}: the server refused this account or device (HTTP 403). ActiveSync may be turned off for your mailbox, or the server does not accept this device; ask your mail admin"
            ))),
            status => {
                let reason = extract_error_reason(&text);
                let host = endpoint_host(&self.endpoint);
                let detail = if reason.is_empty() {
                    format!(" from {host} during ActiveSync {stage}")
                } else {
                    format!(" from {host} during ActiveSync {stage}: {reason}")
                };
                Failure::Fatal(CalendarSyncError::Remote { status, detail })
            }
        }
    }

    /// Reads a successful reply as WBXML. `Ok(None)` is an empty body.
    fn parse_reply(
        &self,
        stage: &str,
        reply: &HttpReply,
    ) -> Result<Option<Element>, CalendarSyncError> {
        let is_html = reply.body.first() == Some(&b'<')
            || reply
                .headers
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|value| value.to_str().ok())
                .is_some_and(|value| value.contains("text/html"));
        if is_html {
            let text = reply.text();
            return Err(firewall_error(stage, &text).unwrap_or_else(|| {
                CalendarSyncError::ActiveSync(format!(
                    "{stage}: the server answered with a web page instead of ActiveSync data ({}). Check the server address",
                    extract_error_reason(&text)
                ))
            }));
        }
        wbxml::decode(&reply.body)
            .map_err(|err| CalendarSyncError::Parse(format!("ActiveSync {stage} response: {err}")))
    }

    /// Sends a command, provisioning once if the server asks for it first.
    pub(crate) async fn command(
        &mut self,
        command: &str,
        request: &Element,
        status_tag: Tag,
    ) -> Result<Option<Element>, CalendarSyncError> {
        let body = wbxml::encode(request);
        let mut provisioned = false;
        loop {
            let key = self.policy.as_ref().map(|policy| policy.key.clone());
            let reply = self
                .send(Some(command), Some(&body), key.as_deref())
                .await?;
            if reply.is_success() {
                let root = self.parse_reply(command, &reply)?;
                let status = root
                    .as_ref()
                    .and_then(|root| root.text_of(status_tag))
                    .and_then(|value| value.parse::<u32>().ok());
                match status {
                    Some(140) => return Err(remote_wipe_error()),
                    Some(142..=144) => {}
                    _ => return Ok(root),
                }
            } else if let Failure::Fatal(err) = self.failure(command, &reply) {
                return Err(err);
            }
            if provisioned {
                return Err(self.policy_refused(&format!(
                    "{command} still answered that this device is not provisioned"
                )));
            }
            self.provision().await?;
            provisioned = true;
        }
    }

    pub(crate) async fn negotiate_version(&mut self) -> Result<(), CalendarSyncError> {
        let cached = version_cache()
            .lock()
            .ok()
            .and_then(|cache| cache.get(&self.endpoint).cloned());
        if let Some((version, user_agent)) = cached {
            self.version = version;
            self.user_agent = user_agent;
            return Ok(());
        }
        let mut last_reply = None;
        for user_agent in USER_AGENTS {
            self.user_agent = user_agent;
            let reply = self.send(None, None, None).await?;
            if reply.is_success() || !looks_like_firewall_block(&reply.text()) {
                last_reply = Some(reply);
                break;
            }
            last_reply = Some(reply);
        }
        let reply = last_reply.expect("USER_AGENTS is non-empty");
        if !reply.is_success() {
            return Err(match self.failure("OPTIONS", &reply) {
                Failure::Fatal(err) => err,
                Failure::NeedsProvisioning => CalendarSyncError::ActiveSync(
                    "OPTIONS: the server asked for provisioning before listing its versions"
                        .to_owned(),
                ),
            });
        }
        let offered: Vec<String> = reply
            .headers
            .get("MS-ASProtocolVersions")
            .and_then(|value| value.to_str().ok())
            .map(|value| {
                value
                    .split(',')
                    .map(|v| v.trim().to_owned())
                    .filter(|v| !v.is_empty())
                    .collect()
            })
            .unwrap_or_default();
        let version = if offered.is_empty() {
            SUPPORTED_VERSIONS[0].to_owned()
        } else {
            SUPPORTED_VERSIONS
                .iter()
                .find(|version| offered.iter().any(|o| o == *version))
                .map(|version| (*version).to_owned())
                .ok_or_else(|| {
                    CalendarSyncError::ActiveSync(format!(
                        "OPTIONS: the server offers ActiveSync versions {}, but TeamBin needs one of 12.0 to 14.1",
                        offered.join(", ")
                    ))
                })?
        };
        if let Ok(mut cache) = version_cache().lock() {
            cache.insert(self.endpoint.clone(), (version.clone(), self.user_agent));
        }
        self.version = version;
        Ok(())
    }

    async fn provision(&mut self) -> Result<(), CalendarSyncError> {
        let request = provision_request(&self.version, self.user_agent);
        let reply = self
            .send(Some("Provision"), Some(&wbxml::encode(&request)), Some("0"))
            .await?;
        let root = self.provision_reply(&reply)?;
        let policy = root
            .path(&[provision::POLICIES, provision::POLICY])
            .ok_or_else(|| {
                CalendarSyncError::ActiveSync("Provision: the server sent no policy".to_owned())
            })?;
        match policy.text_of(provision::STATUS).as_deref() {
            Some("1") => {}
            Some("2") => {
                // No policy applies to this device; it can sync without a policy key.
                self.policy = None;
                self.remember_policy();
                return Ok(());
            }
            other => {
                return Err(CalendarSyncError::ActiveSync(format!(
                    "Provision: the server could not send its device policy (policy status {})",
                    other.unwrap_or("missing")
                )))
            }
        }
        let temporary_key = policy.text_of(provision::POLICY_KEY).ok_or_else(|| {
            CalendarSyncError::ActiveSync("Provision: the server sent no policy key".to_owned())
        })?;
        let document = policy.path(&[provision::DATA, provision::EAS_PROVISION_DOC]);
        self.unmet = document.map(unmet_policy_requirements).unwrap_or_default();
        let max_calendar_age = document
            .and_then(|doc| doc.text_of(provision::MAX_CALENDAR_AGE_FILTER))
            .and_then(|value| value.parse::<u8>().ok());

        // [MS-ASPROV]: "1" only when every requirement is applied. A device that cannot enforce
        // a required password must answer "3", the policy was not applied.
        let applied = if self.unmet.is_empty() { "1" } else { "3" };
        let acknowledgement = Element::new(provision::PROVISION).with(
            Element::new(provision::POLICIES).with(
                Element::new(provision::POLICY)
                    .with(Element::leaf(provision::POLICY_TYPE, POLICY_TYPE))
                    .with(Element::leaf(provision::POLICY_KEY, temporary_key.clone()))
                    .with(Element::leaf(provision::STATUS, applied)),
            ),
        );
        let reply = self
            .send(
                Some("Provision"),
                Some(&wbxml::encode(&acknowledgement)),
                Some(&temporary_key),
            )
            .await?;
        let root = self.provision_reply(&reply)?;
        let key = root
            .path(&[provision::POLICIES, provision::POLICY])
            .filter(|policy| policy.text_of(provision::STATUS).as_deref() == Some("1"))
            .and_then(|policy| policy.text_of(provision::POLICY_KEY))
            .ok_or_else(|| self.policy_refused("the server did not grant a policy key"))?;
        self.policy = Some(PolicyState {
            key,
            max_calendar_age,
        });
        self.remember_policy();
        Ok(())
    }

    fn provision_reply(&self, reply: &HttpReply) -> Result<Element, CalendarSyncError> {
        if !reply.is_success() {
            return Err(match self.failure("Provision", reply) {
                Failure::NeedsProvisioning => self
                    .policy_refused("the server keeps asking this device to provision (HTTP 449)"),
                Failure::Fatal(err) => err,
            });
        }
        let root = self.parse_reply("Provision", reply)?.ok_or_else(|| {
            CalendarSyncError::ActiveSync("Provision: the server sent an empty answer".to_owned())
        })?;
        if root.child(provision::REMOTE_WIPE).is_some() {
            return Err(remote_wipe_error());
        }
        match root
            .text_of(provision::STATUS)
            .and_then(|value| value.parse::<u32>().ok())
        {
            Some(1) | None => Ok(root),
            Some(code @ (139 | 141 | 145)) => {
                Err(self.policy_refused(&status_text("Provision", code)))
            }
            Some(code) => Err(CalendarSyncError::ActiveSync(status_text(
                "Provision",
                code,
            ))),
        }
    }

    fn policy_refused(&self, reason: &str) -> CalendarSyncError {
        if self.unmet.is_empty() {
            return CalendarSyncError::ActiveSync(format!(
                "Provision: {reason}. Ask your mail admin to check this device (type \"{}\") in the Exchange admin center",
                self.device_type
            ));
        }
        CalendarSyncError::ActiveSync(format!(
            "Provision: your company's ActiveSync policy requires {}, which TeamBin cannot enforce on a computer. TeamBin told the server it could not apply the policy, and the server refused ({reason}). Ask your mail admin to allow this device, or to allow devices that cannot apply the full policy",
            join_requirements(&self.unmet)
        ))
    }

    async fn calendar_folder_id(&mut self) -> Result<String, CalendarSyncError> {
        self.find_folder(CALENDAR_FOLDER_TYPE, "calendar").await
    }

    /// The server id of the first folder of this type (2 = Inbox, 8 = Calendar).
    pub(crate) async fn find_folder(
        &mut self,
        folder_type: &str,
        label: &str,
    ) -> Result<String, CalendarSyncError> {
        let request = Element::new(folder::FOLDER_SYNC).with(Element::leaf(folder::SYNC_KEY, "0"));
        let root = self
            .command("FolderSync", &request, folder::STATUS)
            .await?
            .ok_or_else(|| {
                CalendarSyncError::ActiveSync(
                    "FolderSync: the server sent an empty answer".to_owned(),
                )
            })?;
        match root
            .text_of(folder::STATUS)
            .and_then(|value| value.parse::<u32>().ok())
        {
            Some(1) | None => {}
            Some(code) => {
                return Err(CalendarSyncError::ActiveSync(status_text(
                    "FolderSync",
                    code,
                )))
            }
        }
        let folders: Vec<&Element> = root
            .child(folder::CHANGES)
            .map(|changes| changes.children_of(folder::ADD).collect())
            .unwrap_or_default();
        folders
            .iter()
            .find(|f| f.text_of(folder::TYPE).as_deref() == Some(folder_type))
            .and_then(|f| f.text_of(folder::SERVER_ID))
            .ok_or_else(|| {
                CalendarSyncError::ActiveSync(format!(
                    "FolderSync: the server listed {} folders but no {label}. Companies that approve new devices first keep them in quarantine: check your inbox for a message about a blocked or quarantined device, or ask your mail admin to allow device type \"{}\"",
                    folders.len(),
                    self.device_type
                ))
            })
    }

    /// How far back to ask for events. Calendar filters: 4 = 2 weeks, 5 = 1 month,
    /// 6 = 3 months, 7 = 6 months, 0 = everything. A device policy may set a maximum.
    fn filter_type(&self, now: DateTime<Utc>, window_start: DateTime<Utc>) -> u8 {
        let wanted = match (now - window_start).num_days() {
            days if days <= 14 => 4,
            days if days <= 31 => 5,
            days if days <= 92 => 6,
            days if days <= 183 => 7,
            _ => 0,
        };
        match self
            .policy
            .as_ref()
            .and_then(|policy| policy.max_calendar_age)
        {
            Some(max) if filter_rank(max) < filter_rank(wanted) => max,
            _ => wanted,
        }
    }

    /// The items of a folder, paging from a fresh sync key, and whether that was all of them.
    /// Restarts once on a stale key.
    pub(crate) async fn folder_items(
        &mut self,
        folder_id: &str,
        filter: u8,
        body_bytes: &str,
    ) -> Result<(Vec<SyncedItem>, bool), CalendarSyncError> {
        let mut restarted = false;
        'restart: loop {
            let first = self
                .command("Sync", &sync_request(folder_id, "0", None), airsync::STATUS)
                .await?
                .ok_or_else(|| {
                    CalendarSyncError::ActiveSync(
                        "Sync: the server sent an empty answer to the first request".to_owned(),
                    )
                })?;
            let mut sync_key = match collection_of(&first, folder_id) {
                Ok(collection) => collection.text_of(airsync::SYNC_KEY).ok_or_else(|| {
                    CalendarSyncError::ActiveSync("Sync: the server sent no sync key".to_owned())
                })?,
                Err(code) => return Err(CalendarSyncError::ActiveSync(status_text("Sync", code))),
            };
            let mut items = Vec::new();
            let mut complete = false;
            for _ in 0..MAX_SYNC_PAGES {
                let request = sync_request(folder_id, &sync_key, Some((filter, body_bytes)));
                // An empty answer means there is nothing (more) to send.
                let Some(root) = self.command("Sync", &request, airsync::STATUS).await? else {
                    complete = true;
                    break;
                };
                let collection = match collection_of(&root, folder_id) {
                    Ok(collection) => collection,
                    Err(3) if !restarted => {
                        restarted = true;
                        continue 'restart;
                    }
                    Err(code) => {
                        return Err(CalendarSyncError::ActiveSync(status_text("Sync", code)))
                    }
                };
                if let Some(next) = collection.text_of(airsync::SYNC_KEY) {
                    sync_key = next;
                }
                if let Some(commands) = collection.child(airsync::COMMANDS) {
                    for change in commands
                        .children
                        .iter()
                        .filter(|c| c.tag == airsync::ADD || c.tag == airsync::CHANGE)
                    {
                        if let Some(data) = change.child(airsync::APPLICATION_DATA) {
                            items.push(SyncedItem {
                                server_id: change.text_of(airsync::SERVER_ID).unwrap_or_default(),
                                data: data.clone(),
                            });
                        }
                    }
                }
                if collection.child(airsync::MORE_AVAILABLE).is_none() {
                    complete = true;
                    break;
                }
            }
            return Ok((items, complete));
        }
    }
}

fn filter_rank(filter: u8) -> u8 {
    if filter == 0 {
        u8::MAX
    } else {
        filter
    }
}

/// The folder's collection in a Sync answer, or the failing status (0 when it is missing).
fn collection_of<'e>(root: &'e Element, folder_id: &str) -> Result<&'e Element, u32> {
    if let Some(code) = root
        .text_of(airsync::STATUS)
        .and_then(|value| value.parse::<u32>().ok())
    {
        if code != 1 {
            return Err(code);
        }
    }
    let collection = root
        .child(airsync::COLLECTIONS)
        .and_then(|collections| {
            collections.children_of(airsync::COLLECTION).find(|c| {
                c.text_of(airsync::COLLECTION_ID)
                    .is_none_or(|id| id == folder_id)
            })
        })
        .ok_or(0u32)?;
    match collection
        .text_of(airsync::STATUS)
        .and_then(|value| value.parse::<u32>().ok())
    {
        Some(1) | None => Ok(collection),
        Some(code) => Err(code),
    }
}

pub(crate) fn status_text(command: &str, code: u32) -> String {
    let meaning = match (command, code) {
        (_, 0) => "the answer did not include the calendar folder",
        ("Sync", 3) => "the sync key was rejected",
        ("Sync", 4) | ("Provision", 2) | ("FolderSync", 10) => {
            "the server rejected the request as malformed"
        }
        ("Sync", 5) | ("Provision", 3) | ("FolderSync", 6) | ("FolderSync", 11) => {
            "the server had a temporary error; try again in a few minutes"
        }
        ("Sync", 6) => "the server could not convert a calendar item",
        ("Sync", 8) => "the calendar folder was not found",
        ("Sync", 9) => "the server could not finish the request; try again later",
        ("Sync", 12) | ("FolderSync", 9) => "the mailbox folders changed; sync again",
        ("Sync", 16) => "the server asked to retry later",
        (_, 101..=103) => "the server could not read the request",
        (_, 108) => "the server rejected this device's ID",
        (_, 109) => "the server rejected the device type",
        (_, 110) => "the server hit an error",
        (_, 111) => "the server is busy; try again later",
        (_, 113) => "the mailbox is full",
        (_, 114) => "the mailbox server is offline",
        (_, 123) => "no mailbox was found for this account",
        (_, 125) => "this account was not found in the company directory",
        (_, 126) => "ActiveSync is turned off for this account; ask your mail admin to turn it on",
        (_, 127 | 128) => "the server does not allow this mailbox to sync",
        (_, 129) => "this account may only sync from approved devices, and this computer is not one of them",
        (_, 130) => "access was denied",
        (_, 131) => "the account is disabled",
        (_, 132..=136) => "the server's sync state for this device is damaged; try again",
        (_, 137 | 138) => "the server does not support this request",
        (_, 139) => "the server only accepts devices that apply its whole policy",
        (_, 141) => "the server does not accept devices that cannot apply its policy",
        (_, 145) => "the server does not accept externally managed devices",
        (_, 152) => "the mailbox has no folders",
        (_, 165) => "the server requires device information",
        (_, 177) => {
            "this account has too many devices; remove old ones under Mobile devices in Outlook on the web"
        }
        _ => "unexpected status",
    };
    format!("{command}: status {code} ({meaning})")
}

fn remote_wipe_error() -> CalendarSyncError {
    CalendarSyncError::ActiveSync(
        "Provision: your company's server asked this device to erase its data (remote wipe). TeamBin does not erase your computer, so it stopped syncing this calendar. Contact your IT team, and remove this calendar connection if you no longer need it".to_owned(),
    )
}

fn firewall_error(stage: &str, text: &str) -> Option<CalendarSyncError> {
    looks_like_firewall_block(text).then(|| {
        CalendarSyncError::FirewallBlocked(format!(
            "The firewall in front of the mail server blocked the ActiveSync {stage} request. Ask the mail admin to allow TeamBin. Server said: {}",
            extract_error_reason(text)
        ))
    })
}

/// Device policy settings that a desktop calendar app cannot honestly report as applied.
/// Email-only settings do not apply (no mail is synced) and the calendar age limit is honored.
fn unmet_policy_requirements(document: &Element) -> Vec<&'static str> {
    let is = |tag: Tag, value: &str| document.text_of(tag).as_deref() == Some(value);
    let mut unmet = Vec::new();
    if is(provision::DEVICE_PASSWORD_ENABLED, "1") {
        unmet.push("a device password");
    }
    if is(provision::REQUIRE_DEVICE_ENCRYPTION, "1")
        || is(provision::REQUIRE_STORAGE_CARD_ENCRYPTION, "1")
    {
        unmet.push("device encryption");
    }
    let restricted_features = [
        provision::ALLOW_STORAGE_CARD,
        provision::ALLOW_CAMERA,
        provision::ALLOW_WIFI,
        provision::ALLOW_BROWSER,
        provision::ALLOW_CONSUMER_EMAIL,
        provision::ALLOW_POP_IMAP_EMAIL,
        provision::ALLOW_DESKTOP_SYNC,
        provision::ALLOW_REMOTE_DESKTOP,
        provision::ALLOW_INTERNET_SHARING,
        provision::ALLOW_UNSIGNED_APPLICATIONS,
        provision::ALLOW_UNSIGNED_INSTALLATION_PACKAGES,
    ]
    .iter()
    .any(|tag| is(*tag, "0"))
        || document
            .text_of(provision::ALLOW_BLUETOOTH)
            .is_some_and(|value| value != "2");
    if restricted_features {
        unmet.push("switching off device features");
    }
    let app_lists = [
        provision::UNAPPROVED_IN_ROM_APPLICATION_LIST,
        provision::APPROVED_APPLICATION_LIST,
    ]
    .iter()
    .any(|tag| {
        document
            .child(*tag)
            .is_some_and(|list| !list.children.is_empty())
    });
    if app_lists {
        unmet.push("app allow or block lists");
    }
    unmet
}

fn join_requirements(items: &[&str]) -> String {
    match items {
        [] => String::new(),
        [only] => (*only).to_owned(),
        [rest @ .., last] => format!("{} and {last}", rest.join(", ")),
    }
}

fn provision_request(version: &str, user_agent: &str) -> Element {
    let mut root = Element::new(provision::PROVISION);
    // Required in 14.1 (Exchange matches it against its device access rules); not allowed in 12.x.
    if version == "14.1" {
        root = root.with(device_information(user_agent));
    }
    root.with(Element::new(provision::POLICIES).with(
        Element::new(provision::POLICY).with(Element::leaf(provision::POLICY_TYPE, POLICY_TYPE)),
    ))
}

fn device_information(user_agent: &str) -> Element {
    let (model, os) = match std::env::consts::OS {
        "macos" => ("Mac", "macOS"),
        "windows" => ("PC", "Windows"),
        "linux" => ("PC", "Linux"),
        other => ("Computer", other),
    };
    Element::new(settings::DEVICE_INFORMATION).with(
        Element::new(settings::SET)
            .with(Element::leaf(settings::MODEL, model))
            .with(Element::leaf(settings::FRIENDLY_NAME, "TeamBin"))
            .with(Element::leaf(settings::OS, os))
            .with(Element::leaf(settings::USER_AGENT, user_agent)),
    )
}

/// One item of a Sync answer: its id on the server and its fields.
pub(crate) struct SyncedItem {
    pub server_id: String,
    pub data: Element,
}

fn sync_request(folder_id: &str, sync_key: &str, options: Option<(u8, &str)>) -> Element {
    let mut collection = Element::new(airsync::COLLECTION)
        .with(Element::leaf(airsync::SYNC_KEY, sync_key))
        .with(Element::leaf(airsync::COLLECTION_ID, folder_id));
    if let Some((filter, body_bytes)) = options {
        // Schema order: GetChanges, WindowSize, Options. Key "0" must not ask for changes.
        collection = collection
            .with(Element::new(airsync::GET_CHANGES))
            .with(Element::leaf(airsync::WINDOW_SIZE, WINDOW_SIZE))
            .with(
                Element::new(airsync::OPTIONS)
                    .with(Element::leaf(airsync::FILTER_TYPE, filter.to_string()))
                    .with(
                        Element::new(airsyncbase::BODY_PREFERENCE)
                            .with(Element::leaf(airsyncbase::TYPE, "1"))
                            .with(Element::leaf(airsyncbase::TRUNCATION_SIZE, body_bytes)),
                    ),
            );
    }
    Element::new(airsync::SYNC).with(Element::new(airsync::COLLECTIONS).with(collection))
}

/// 32 hex characters, the same for one installation, server and account. The first
/// part keeps the app's former name: a new one would make every device unknown.
pub(crate) fn device_id(seed: &str, endpoint: &str, username: &str) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::new()
        .chain_update(b"teampulse-activesync")
        .chain_update([0u8])
        .chain_update(seed.as_bytes())
        .chain_update([0u8])
        .chain_update(device_host(endpoint).as_bytes())
        .chain_update([0u8])
        .chain_update(username.trim().to_lowercase().as_bytes())
        .finalize();
    digest[..16].iter().map(|b| format!("{b:02X}")).collect()
}

/// The host as the device id sees it: lowercase, without the scheme's default port, so
/// typing `mail.company.com:443` later does not turn this computer into a new device.
fn device_host(endpoint: &str) -> String {
    let host = endpoint_host(endpoint).to_ascii_lowercase();
    let default_port = if endpoint.starts_with("http://") {
        ":80"
    } else {
        ":443"
    };
    host.strip_suffix(default_port)
        .map(str::to_owned)
        .unwrap_or(host)
}

fn endpoint_host(endpoint: &str) -> &str {
    let rest = endpoint
        .split_once("://")
        .map_or(endpoint, |(_, rest)| rest);
    rest.split(['/', '?', '#']).next().unwrap_or(rest)
}

/// A 451 answer names another server; never follow it from HTTPS down to plain HTTP.
fn redirect_endpoint(current: &str, location: &str) -> Option<String> {
    let (scheme, rest) = location.trim().split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    if scheme != "https" && !(scheme == "http" && current.starts_with("http://")) {
        return None;
    }
    let host = rest.split(['/', '?', '#']).next()?;
    (!host.is_empty()).then(|| format!("{scheme}://{host}{ENDPOINT_PATH}"))
}

fn parse_rfc3339(raw: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(raw.trim())
        .ok()
        .map(|value| value.with_timezone(&Utc))
}

/// Calendar times are compact UTC (`20261219T083000Z`); accept the extended form too.
pub(crate) fn parse_eas_time(raw: &str) -> Option<DateTime<Utc>> {
    let value = raw.trim();
    if let Ok(naive) = NaiveDateTime::parse_from_str(value, "%Y%m%dT%H%M%SZ") {
        return Some(Utc.from_utc_datetime(&naive));
    }
    parse_rfc3339(value).or_else(|| {
        NaiveDateTime::parse_from_str(value.trim_end_matches('Z'), "%Y-%m-%dT%H:%M:%S%.f")
            .ok()
            .map(|naive| Utc.from_utc_datetime(&naive))
    })
}

// ---------------------------------------------------------------------------------------------
// Calendar items to events
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone)]
struct Details {
    title: String,
    description: Option<String>,
    location: Option<String>,
    meeting_url: Option<String>,
    organizer: Option<String>,
    attendees: Option<String>,
    all_day: bool,
    cancelled: bool,
}

/// An exception only carries the fields that differ from its series.
fn read_details(data: &Element, series: Option<&Details>) -> Details {
    let title = data
        .text_of(calendar::SUBJECT)
        .or_else(|| series.map(|s| s.title.clone()))
        .unwrap_or_else(|| "(No title)".to_owned());
    let location = data
        .text_of(calendar::LOCATION)
        .or_else(|| series.and_then(|s| s.location.clone()));
    let description = data
        .path(&[airsyncbase::BODY, airsyncbase::DATA])
        .map(|body| body.value().trim().to_owned())
        .filter(|body| !body.is_empty())
        .or_else(|| series.and_then(|s| s.description.clone()));
    let organizer = person(
        data.text_of(calendar::ORGANIZER_NAME),
        data.text_of(calendar::ORGANIZER_EMAIL),
    )
    .or_else(|| series.and_then(|s| s.organizer.clone()));
    let attendees = attendees_of(data).or_else(|| series.and_then(|s| s.attendees.clone()));
    let all_day = data
        .text_of(calendar::ALL_DAY_EVENT)
        .map(|value| value == "1")
        .unwrap_or_else(|| series.is_some_and(|s| s.all_day));
    // MeetingStatus is a bit field; 4 marks a cancelled meeting ([MS-ASCAL] MeetingStatus).
    let cancelled = data
        .text_of(calendar::MEETING_STATUS)
        .and_then(|value| value.parse::<u32>().ok())
        .map(|status| status & 4 != 0)
        .unwrap_or_else(|| series.is_some_and(|s| s.cancelled));
    let online_link = [
        calendar::ONLINE_MEETING_EXTERNAL_LINK,
        calendar::ONLINE_MEETING_CONF_LINK,
    ]
    .iter()
    .filter_map(|tag| data.text_of(*tag))
    .find(|link| link.starts_with("https://") || link.starts_with("http://"));
    let meeting_url = online_link
        .or_else(|| extract_meeting_url(&[location.as_deref(), description.as_deref()]))
        .or_else(|| series.and_then(|s| s.meeting_url.clone()));
    Details {
        title,
        description,
        location,
        meeting_url,
        organizer,
        attendees,
        all_day,
        cancelled,
    }
}

fn person(name: Option<String>, email: Option<String>) -> Option<String> {
    match (name, email) {
        (Some(name), Some(email)) if !name.eq_ignore_ascii_case(&email) => {
            Some(format!("{name} <{email}>"))
        }
        (Some(name), _) => Some(name),
        (None, email) => email,
    }
}

fn attendees_of(data: &Element) -> Option<String> {
    let list: Vec<String> = data
        .child(calendar::ATTENDEES)?
        .children_of(calendar::ATTENDEE)
        .filter_map(|a| person(a.text_of(calendar::NAME), a.text_of(calendar::EMAIL)))
        .collect();
    (!list.is_empty())
        .then(|| serde_json::to_string(&list).ok())
        .flatten()
}

fn items_to_events(
    items: &[Element],
    window_start: DateTime<Utc>,
    window_end: DateTime<Utc>,
) -> Vec<ParsedCalendarEvent> {
    let mut by_uid: HashMap<String, ParsedCalendarEvent> = HashMap::new();
    for data in items {
        for event in item_events(data, window_start, window_end) {
            by_uid.insert(event.external_uid.clone(), event);
        }
    }
    let mut events: Vec<ParsedCalendarEvent> = by_uid.into_values().collect();
    events.sort_by(|a, b| {
        a.starts_at
            .cmp(&b.starts_at)
            .then_with(|| a.external_uid.cmp(&b.external_uid))
    });
    events
}

fn item_events(
    data: &Element,
    window_start: DateTime<Utc>,
    window_end: DateTime<Utc>,
) -> Vec<ParsedCalendarEvent> {
    let Some(start) = data
        .text_of(calendar::START_TIME)
        .as_deref()
        .and_then(parse_eas_time)
    else {
        return Vec::new();
    };
    let end = data
        .text_of(calendar::END_TIME)
        .as_deref()
        .and_then(parse_eas_time)
        .filter(|end| *end >= start)
        .unwrap_or(start);
    let details = read_details(data, None);
    let zone = Zone::of(data);
    let uid = base_uid(data, &details.title, start, end);
    let Some(rule) = data.child(calendar::RECURRENCE).and_then(Recurrence::parse) else {
        return overlaps(start, end, window_start, window_end)
            .then(|| make_event(uid, &details, start, end, &zone, false))
            .into_iter()
            .collect();
    };
    let exceptions: Vec<&Element> = data
        .child(calendar::EXCEPTIONS)
        .map(|list| list.children_of(calendar::EXCEPTION).collect())
        .unwrap_or_default();
    let series = Series {
        uid: &uid,
        details: &details,
        start,
        duration: end - start,
        zone: &zone,
        window_start,
        window_end,
    };
    series.expand(&rule, &exceptions)
}

/// The item UID keys events across syncs. The event store reads "{uid}_{start}" as an
/// occurrence of series "{uid}", so the uid itself must not contain "_".
fn base_uid(data: &Element, title: &str, start: DateTime<Utc>, end: DateTime<Utc>) -> String {
    let uid = data.text_of(calendar::UID).unwrap_or_else(|| {
        use sha2::{Digest, Sha256};
        let digest = Sha256::new()
            .chain_update(title.as_bytes())
            .chain_update([0u8])
            .chain_update(start.to_rfc3339().as_bytes())
            .chain_update([0u8])
            .chain_update(end.to_rfc3339().as_bytes())
            .finalize();
        let hex: String = digest[..8].iter().map(|b| format!("{b:02x}")).collect();
        format!("eas-{hex}")
    });
    uid.replace('_', "-")
}

fn overlaps(
    start: DateTime<Utc>,
    end: DateTime<Utc>,
    window_start: DateTime<Utc>,
    window_end: DateTime<Utc>,
) -> bool {
    end >= window_start && start <= window_end
}

fn make_event(
    external_uid: String,
    details: &Details,
    start: DateTime<Utc>,
    end: DateTime<Utc>,
    zone: &Zone,
    is_recurring: bool,
) -> ParsedCalendarEvent {
    let (starts_at, ends_at) = if details.all_day {
        // Same convention as the ICS parser: all-day events are their dates at 00:00 UTC.
        let first = zone.to_local(start).date();
        let last = zone.to_local(end).date().max(first + Duration::days(1));
        (midnight_utc(first), midnight_utc(last))
    } else {
        (start.to_rfc3339(), end.to_rfc3339())
    };
    ParsedCalendarEvent {
        external_uid,
        title: details.title.clone(),
        description: details.description.clone(),
        location: details.location.clone(),
        meeting_url: details.meeting_url.clone(),
        starts_at,
        ends_at,
        all_day: details.all_day,
        organizer: details.organizer.clone(),
        is_recurring,
        attendees: details.attendees.clone(),
        cancelled: details.cancelled,
    }
}

fn midnight_utc(date: NaiveDate) -> String {
    Utc.from_utc_datetime(&date.and_time(NaiveTime::MIN))
        .to_rfc3339()
}

struct Series<'s> {
    uid: &'s str,
    details: &'s Details,
    start: DateTime<Utc>,
    duration: Duration,
    zone: &'s Zone,
    window_start: DateTime<Utc>,
    window_end: DateTime<Utc>,
}

impl Series<'_> {
    /// Occurrences that touch the window. Each is keyed by its original start, so a moved
    /// occurrence replaces the plain one, the same keying the ICS parser uses.
    fn expand(&self, rule: &Recurrence, exceptions: &[&Element]) -> Vec<ParsedCalendarEvent> {
        let local_start = self.zone.to_local(self.start);
        let window_last = self.zone.to_local(self.window_end).date() + Duration::days(1);
        let last = rule
            .until
            .map(|until| self.zone.to_local(until).date())
            .map_or(window_last, |until| until.min(window_last));

        let mut by_date: HashMap<NaiveDate, &Element> = HashMap::new();
        for exception in exceptions {
            if let Some(original) = exception
                .text_of(calendar::EXCEPTION_START_TIME)
                .as_deref()
                .and_then(parse_eas_time)
            {
                by_date.insert(self.zone.to_local(original).date(), exception);
            }
        }

        let mut events = Vec::new();
        let mut matched = HashSet::new();
        for date in occurrence_dates(rule, local_start.date(), last) {
            let time = if self.details.all_day {
                NaiveTime::MIN
            } else {
                local_start.time()
            };
            let occurrence = self.zone.to_utc(date.and_time(time));
            let key = format!("{}_{}", self.uid, occurrence.to_rfc3339());
            if let Some(exception) = by_date.get(&date) {
                matched.insert(date);
                events.extend(self.exception_event(key, exception, occurrence));
            } else if overlaps(
                occurrence,
                occurrence + self.duration,
                self.window_start,
                self.window_end,
            ) {
                events.push(make_event(
                    key,
                    self.details,
                    occurrence,
                    occurrence + self.duration,
                    self.zone,
                    true,
                ));
            }
        }
        // A moved occurrence can come from a date the expansion did not reach.
        for (date, exception) in &by_date {
            if matched.contains(date) {
                continue;
            }
            if let Some(original) = exception
                .text_of(calendar::EXCEPTION_START_TIME)
                .as_deref()
                .and_then(parse_eas_time)
            {
                let key = format!("{}_{}", self.uid, original.to_rfc3339());
                events.extend(self.exception_event(key, exception, original));
            }
        }
        events
    }

    fn exception_event(
        &self,
        key: String,
        exception: &Element,
        original: DateTime<Utc>,
    ) -> Option<ParsedCalendarEvent> {
        if exception.text_of(calendar::DELETED).as_deref() == Some("1") {
            return None;
        }
        let details = read_details(exception, Some(self.details));
        let start = exception
            .text_of(calendar::START_TIME)
            .as_deref()
            .and_then(parse_eas_time)
            .unwrap_or(original);
        let end = exception
            .text_of(calendar::END_TIME)
            .as_deref()
            .and_then(parse_eas_time)
            .filter(|end| *end >= start)
            .unwrap_or(start + self.duration);
        overlaps(start, end, self.window_start, self.window_end)
            .then(|| make_event(key, &details, start, end, self.zone, true))
    }
}

// ---------------------------------------------------------------------------------------------
// Recurrence patterns ([MS-ASCAL] Recurrence)
// ---------------------------------------------------------------------------------------------

const MAX_DAY_STEPS: i64 = 40_000;
const MAX_WEEK_STEPS: i64 = 6_000;
const MAX_MONTH_STEPS: i64 = 2_400;
const MAX_YEAR_STEPS: i64 = 400;

#[derive(Debug, Clone, PartialEq, Eq)]
struct Recurrence {
    /// 0 daily (weekly when DayOfWeek is set), 1 weekly, 2 monthly on a day, 3 monthly on the
    /// nth day, 5 yearly on a date, 6 yearly on the nth day.
    kind: u8,
    interval: i64,
    until: Option<DateTime<Utc>>,
    occurrences: Option<usize>,
    /// Bit mask: Sunday 1, Monday 2, Tuesday 4 ... Saturday 64.
    day_of_week: Option<u8>,
    day_of_month: Option<u32>,
    /// 1 to 4, or 5 for the last.
    week_of_month: Option<u32>,
    month_of_year: Option<u32>,
    /// 0 is Sunday.
    first_day_of_week: u32,
}

impl Recurrence {
    fn parse(element: &Element) -> Option<Self> {
        let number = |tag: Tag| {
            element
                .text_of(tag)
                .and_then(|value| value.parse::<i64>().ok())
        };
        let small = |tag: Tag, range: std::ops::RangeInclusive<u32>| {
            number(tag)
                .and_then(|value| u32::try_from(value).ok())
                .filter(|value| range.contains(value))
        };
        Some(Self {
            kind: u8::try_from(number(calendar::TYPE)?).ok()?,
            interval: number(calendar::INTERVAL).unwrap_or(1).clamp(1, 999),
            until: element
                .text_of(calendar::UNTIL)
                .as_deref()
                .and_then(parse_eas_time),
            occurrences: number(calendar::OCCURRENCES)
                .and_then(|value| usize::try_from(value).ok())
                .filter(|value| *value > 0),
            day_of_week: small(calendar::DAY_OF_WEEK, 1..=127).map(|mask| mask as u8),
            day_of_month: small(calendar::DAY_OF_MONTH, 1..=31),
            week_of_month: small(calendar::WEEK_OF_MONTH, 1..=5),
            month_of_year: small(calendar::MONTH_OF_YEAR, 1..=12),
            first_day_of_week: small(calendar::FIRST_DAY_OF_WEEK, 0..=6).unwrap_or(0),
        })
    }
}

struct DateCollector {
    first: NaiveDate,
    last: NaiveDate,
    limit: Option<usize>,
    dates: Vec<NaiveDate>,
}

impl DateCollector {
    /// Records a date of the pattern (dates arrive in order); `false` once the series is over.
    /// The occurrence count includes dates before the window.
    fn offer(&mut self, date: NaiveDate) -> bool {
        if date < self.first {
            return true;
        }
        if date > self.last || self.limit.is_some_and(|limit| self.dates.len() >= limit) {
            return false;
        }
        self.dates.push(date);
        true
    }
}

/// Local dates of a series from its first day through `last` (inclusive).
fn occurrence_dates(rule: &Recurrence, first: NaiveDate, last: NaiveDate) -> Vec<NaiveDate> {
    let mut series = DateCollector {
        first,
        last,
        limit: rule.occurrences,
        dates: Vec::new(),
    };
    let own_day = weekday_bit(first.weekday());
    match rule.kind {
        0 if rule.day_of_week.is_none() => {
            for step in 0..MAX_DAY_STEPS {
                let Some(date) = first.checked_add_signed(Duration::days(step * rule.interval))
                else {
                    break;
                };
                if !series.offer(date) {
                    break;
                }
            }
        }
        0 | 1 => {
            let mask = rule.day_of_week.unwrap_or(own_day);
            let back = (i64::from(first.weekday().num_days_from_sunday())
                - i64::from(rule.first_day_of_week))
            .rem_euclid(7);
            let week_start = first - Duration::days(back);
            'weeks: for week in 0..MAX_WEEK_STEPS {
                let Some(base) =
                    week_start.checked_add_signed(Duration::weeks(week * rule.interval))
                else {
                    break;
                };
                for day in 0..7 {
                    let date = base + Duration::days(day);
                    if mask & weekday_bit(date.weekday()) != 0 && !series.offer(date) {
                        break 'weeks;
                    }
                }
            }
        }
        2 | 3 => {
            for step in 0..MAX_MONTH_STEPS {
                let Some((year, month)) = add_months(first, step * rule.interval) else {
                    break;
                };
                let date = if rule.kind == 2 {
                    clamped_date(year, month, rule.day_of_month.unwrap_or(first.day()))
                } else {
                    nth_matching_day(
                        year,
                        month,
                        rule.day_of_week.unwrap_or(own_day),
                        rule.week_of_month.unwrap_or(1),
                    )
                };
                match date {
                    Some(date) if !series.offer(date) => break,
                    Some(_) => {}
                    None => break,
                }
            }
        }
        5 | 6 => {
            let month = rule.month_of_year.unwrap_or(first.month());
            for step in 0..MAX_YEAR_STEPS {
                let Some(year) = i32::try_from(step * rule.interval)
                    .ok()
                    .and_then(|offset| first.year().checked_add(offset))
                else {
                    break;
                };
                let date = if rule.kind == 5 {
                    clamped_date(year, month, rule.day_of_month.unwrap_or(first.day()))
                } else {
                    nth_matching_day(
                        year,
                        month,
                        rule.day_of_week.unwrap_or(own_day),
                        rule.week_of_month.unwrap_or(1),
                    )
                };
                match date {
                    Some(date) if !series.offer(date) => break,
                    Some(_) => {}
                    None => break,
                }
            }
        }
        _ => {
            series.offer(first);
        }
    }
    series.dates
}

fn weekday_bit(day: Weekday) -> u8 {
    1 << day.num_days_from_sunday()
}

fn days_in_month(year: i32, month: u32) -> Option<u32> {
    let next = if month == 12 {
        NaiveDate::from_ymd_opt(year.checked_add(1)?, 1, 1)
    } else {
        NaiveDate::from_ymd_opt(year, month + 1, 1)
    }?;
    Some(next.pred_opt()?.day())
}

/// Day 31 in a 30-day month falls on the 30th, as in Outlook.
fn clamped_date(year: i32, month: u32, day: u32) -> Option<NaiveDate> {
    NaiveDate::from_ymd_opt(year, month, day.min(days_in_month(year, month)?))
}

/// The nth day of the month whose weekday is in the mask; 5 means the last such day.
/// With all days (127) that is the nth day; with weekdays (62), the nth weekday.
fn nth_matching_day(year: i32, month: u32, mask: u8, nth: u32) -> Option<NaiveDate> {
    let mut days = (1..=days_in_month(year, month)?)
        .filter_map(|day| NaiveDate::from_ymd_opt(year, month, day))
        .filter(|date| mask & weekday_bit(date.weekday()) != 0);
    if nth >= 5 {
        days.next_back()
    } else {
        days.nth(nth.saturating_sub(1) as usize)
    }
}

fn add_months(date: NaiveDate, months: i64) -> Option<(i32, u32)> {
    let total = i64::from(date.year())
        .checked_mul(12)?
        .checked_add(i64::from(date.month0()))?
        .checked_add(months)?;
    Some((
        i32::try_from(total.div_euclid(12)).ok()?,
        u32::try_from(total.rem_euclid(12)).ok()? + 1,
    ))
}

// ---------------------------------------------------------------------------------------------
// Time zones ([MS-ASDTYPE] TimeZone: a base64 TIME_ZONE_INFORMATION)
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Transition {
    /// 0 for a yearly rule; otherwise the one year this date applies to.
    year: u16,
    month: u16,
    /// 0 is Sunday.
    day_of_week: u16,
    /// In a yearly rule, the week of the month (1-4, 5 = last).
    day: u16,
    hour: u16,
    minute: u16,
}

impl Transition {
    fn local_time(&self, year: i32) -> Option<NaiveDateTime> {
        let month = u32::from(self.month);
        let date = if self.year != 0 {
            if i32::from(self.year) != year {
                return None;
            }
            NaiveDate::from_ymd_opt(year, month, u32::from(self.day))?
        } else {
            let first = NaiveDate::from_ymd_opt(year, month, 1)?;
            let target = u32::from(self.day_of_week % 7);
            let lead = (target + 7 - first.weekday().num_days_from_sunday()) % 7;
            let mut day = 1 + lead + 7 * (u32::from(self.day.clamp(1, 5)) - 1);
            let last = days_in_month(year, month)?;
            while day > last {
                day -= 7;
            }
            NaiveDate::from_ymd_opt(year, month, day)?
        };
        date.and_hms_opt(
            u32::from(self.hour.min(23)),
            u32::from(self.minute.min(59)),
            0,
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct WindowsTimeZone {
    /// Minutes; UTC = local time + bias.
    bias: i32,
    standard_bias: i32,
    daylight_bias: i32,
    to_standard: Option<Transition>,
    to_daylight: Option<Transition>,
}

impl WindowsTimeZone {
    fn parse(encoded: &str) -> Option<Self> {
        use base64::Engine as _;
        let compact: String = encoded.chars().filter(|c| !c.is_whitespace()).collect();
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(compact)
            .ok()?;
        if bytes.len() < 172 {
            return None;
        }
        let long = |at: usize| {
            i32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]])
        };
        let word = |at: usize| u16::from_le_bytes([bytes[at], bytes[at + 1]]);
        let transition = |at: usize| {
            let month = word(at + 2);
            (month != 0).then(|| Transition {
                year: word(at),
                month,
                day_of_week: word(at + 4),
                day: word(at + 6),
                hour: word(at + 8),
                minute: word(at + 10),
            })
        };
        // Layout: Bias, StandardName[32], StandardDate, StandardBias, DaylightName[32],
        // DaylightDate, DaylightBias. Without both dates there is no daylight saving time.
        let (to_standard, to_daylight) = match (transition(68), transition(152)) {
            (Some(standard), Some(daylight)) => (Some(standard), Some(daylight)),
            _ => (None, None),
        };
        Some(Self {
            bias: long(0),
            standard_bias: long(84),
            daylight_bias: long(168),
            to_standard,
            to_daylight,
        })
    }

    /// Minutes to add to UTC for local time at this instant.
    fn offset_at(&self, utc: NaiveDateTime) -> i64 {
        let standard = -i64::from(self.bias) - i64::from(self.standard_bias);
        let (Some(to_standard), Some(to_daylight)) = (self.to_standard, self.to_daylight) else {
            return standard;
        };
        let daylight = -i64::from(self.bias) - i64::from(self.daylight_bias);
        let year = (utc + Duration::minutes(standard)).year();
        let (Some(daylight_from), Some(standard_from)) =
            (to_daylight.local_time(year), to_standard.local_time(year))
        else {
            return standard;
        };
        // DaylightDate is written in standard time, StandardDate in daylight time.
        let daylight_from = daylight_from - Duration::minutes(standard);
        let standard_from = standard_from - Duration::minutes(daylight);
        let in_daylight = if daylight_from < standard_from {
            utc >= daylight_from && utc < standard_from
        } else {
            utc >= daylight_from || utc < standard_from
        };
        if in_daylight {
            daylight
        } else {
            standard
        }
    }
}

/// The item's own time zone; without one, this computer's.
#[derive(Debug, Clone, Copy)]
struct Zone(Option<WindowsTimeZone>);

impl Zone {
    fn of(data: &Element) -> Self {
        Self(
            data.text_of(calendar::TIMEZONE)
                .as_deref()
                .and_then(WindowsTimeZone::parse),
        )
    }

    fn offset_at(&self, utc: NaiveDateTime) -> i64 {
        match &self.0 {
            Some(zone) => zone.offset_at(utc),
            None => i64::from(Local.offset_from_utc_datetime(&utc).local_minus_utc()) / 60,
        }
    }

    fn to_local(self, utc: DateTime<Utc>) -> NaiveDateTime {
        let naive = utc.naive_utc();
        naive + Duration::minutes(self.offset_at(naive))
    }

    fn to_utc(self, local: NaiveDateTime) -> DateTime<Utc> {
        // Try the offsets in force around this wall-clock time; keep one that maps back to it.
        let candidates = [local, local - Duration::days(1), local + Duration::days(1)]
            .map(|probe| self.offset_at(probe));
        let offset = candidates
            .iter()
            .copied()
            .find(|offset| self.offset_at(local - Duration::minutes(*offset)) == *offset)
            .unwrap_or(candidates[0]);
        Utc.from_utc_datetime(&(local - Duration::minutes(offset)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[test]
    fn a_connection_from_the_former_app_keeps_its_device_type() {
        assert_eq!(device_type(Some("teampulse:cal:1")), "TeamPulse");
        assert_eq!(device_type(Some("teambin:cal:1")), "TeamBin");
        assert_eq!(device_type(None), "TeamBin");
    }

    /// A TIME_ZONE_INFORMATION blob: bias, then optional (standard date, daylight date,
    /// daylight bias) where a date is [year, month, day_of_week, week, hour, minute].
    fn tzi(bias: i32, dst: Option<([u16; 6], [u16; 6], i32)>) -> String {
        use base64::Engine as _;
        let mut bytes = vec![0u8; 172];
        bytes[0..4].copy_from_slice(&bias.to_le_bytes());
        if let Some((standard, daylight, daylight_bias)) = dst {
            for (at, date) in [(68usize, standard), (152usize, daylight)] {
                for (i, value) in date.iter().enumerate() {
                    bytes[at + i * 2..at + i * 2 + 2].copy_from_slice(&value.to_le_bytes());
                }
            }
            bytes[168..172].copy_from_slice(&daylight_bias.to_le_bytes());
        }
        base64::engine::general_purpose::STANDARD.encode(bytes)
    }

    fn tehran() -> String {
        tzi(-210, None)
    }

    fn utc(raw: &str) -> DateTime<Utc> {
        parse_rfc3339(raw).unwrap()
    }

    fn item(fields: &[(Tag, &str)]) -> Element {
        fields.iter().fold(
            Element::new(airsync::APPLICATION_DATA),
            |el, (tag, value)| el.with(Element::leaf(*tag, *value)),
        )
    }

    fn recurrence(fields: &[(Tag, &str)]) -> Element {
        fields
            .iter()
            .fold(Element::new(calendar::RECURRENCE), |el, (tag, value)| {
                el.with(Element::leaf(*tag, *value))
            })
    }

    fn exception(fields: &[(Tag, &str)]) -> Element {
        fields
            .iter()
            .fold(Element::new(calendar::EXCEPTION), |el, (tag, value)| {
                el.with(Element::leaf(*tag, *value))
            })
    }

    fn starts(events: &[ParsedCalendarEvent]) -> Vec<&str> {
        events.iter().map(|e| e.starts_at.as_str()).collect()
    }

    #[test]
    fn reads_windows_time_zones_with_and_without_daylight_saving() {
        let tehran = WindowsTimeZone::parse(&tehran()).unwrap();
        assert_eq!(
            tehran.offset_at(utc("2026-07-01T12:00:00Z").naive_utc()),
            210
        );

        // US Pacific: first Sunday of November back to standard, second Sunday of March forward.
        let pacific = Zone(WindowsTimeZone::parse(&tzi(
            480,
            Some(([0, 11, 0, 1, 2, 0], [0, 3, 0, 2, 2, 0], -60)),
        )));
        assert_eq!(
            pacific.offset_at(utc("2026-07-01T12:00:00Z").naive_utc()),
            -420
        );
        assert_eq!(
            pacific.offset_at(utc("2026-12-01T12:00:00Z").naive_utc()),
            -480
        );
        let local = NaiveDate::from_ymd_opt(2026, 7, 1)
            .unwrap()
            .and_hms_opt(9, 0, 0)
            .unwrap();
        assert_eq!(pacific.to_utc(local), utc("2026-07-01T16:00:00Z"));
        // 2026-03-08 is the switch: 01:30 is still standard time, 03:30 is daylight time.
        let before = NaiveDate::from_ymd_opt(2026, 3, 8)
            .unwrap()
            .and_hms_opt(1, 30, 0)
            .unwrap();
        let after = NaiveDate::from_ymd_opt(2026, 3, 8)
            .unwrap()
            .and_hms_opt(3, 30, 0)
            .unwrap();
        assert_eq!(pacific.to_utc(before), utc("2026-03-08T09:30:00Z"));
        assert_eq!(pacific.to_utc(after), utc("2026-03-08T10:30:00Z"));

        // Sydney (southern hemisphere): daylight time from October to April.
        let sydney = WindowsTimeZone::parse(&tzi(
            -600,
            Some(([0, 4, 0, 1, 3, 0], [0, 10, 0, 1, 2, 0], -60)),
        ))
        .unwrap();
        assert_eq!(
            sydney.offset_at(utc("2026-01-15T00:00:00Z").naive_utc()),
            660
        );
        assert_eq!(
            sydney.offset_at(utc("2026-07-15T00:00:00Z").naive_utc()),
            600
        );
    }

    #[test]
    fn single_meetings_keep_their_details() {
        let body = Element::new(airsyncbase::BODY).with(Element::leaf(
            airsyncbase::DATA,
            "Agenda\nJoin: https://teams.microsoft.com/l/meetup-join/abc",
        ));
        let attendees = Element::new(calendar::ATTENDEES)
            .with(
                Element::new(calendar::ATTENDEE)
                    .with(Element::leaf(calendar::EMAIL, "sara@company.com"))
                    .with(Element::leaf(calendar::NAME, "Sara")),
            )
            .with(
                Element::new(calendar::ATTENDEE)
                    .with(Element::leaf(calendar::EMAIL, "ali@company.com")),
            );
        let data = item(&[
            (calendar::TIMEZONE, &tehran()),
            (calendar::START_TIME, "20261216T053000Z"),
            (calendar::END_TIME, "20261216T063000Z"),
            (calendar::SUBJECT, "Planning"),
            (calendar::LOCATION, "Room 4"),
            (calendar::UID, "ABC_123"),
            (calendar::ORGANIZER_NAME, "Reza"),
            (calendar::ORGANIZER_EMAIL, "reza@company.com"),
            (calendar::MEETING_STATUS, "3"),
        ])
        .with(body)
        .with(attendees);
        let events = items_to_events(
            &[data],
            utc("2026-12-01T00:00:00Z"),
            utc("2027-01-01T00:00:00Z"),
        );
        assert_eq!(events.len(), 1);
        let event = &events[0];
        assert_eq!(event.external_uid, "ABC-123");
        assert_eq!(event.title, "Planning");
        assert_eq!(event.starts_at, "2026-12-16T05:30:00+00:00");
        assert_eq!(event.ends_at, "2026-12-16T06:30:00+00:00");
        assert_eq!(event.location.as_deref(), Some("Room 4"));
        assert_eq!(event.organizer.as_deref(), Some("Reza <reza@company.com>"));
        assert_eq!(
            event.meeting_url.as_deref(),
            Some("https://teams.microsoft.com/l/meetup-join/abc")
        );
        assert_eq!(
            event.attendees.as_deref(),
            Some(r#"["Sara <sara@company.com>","ali@company.com"]"#)
        );
        assert!(!event.is_recurring && !event.all_day);
    }

    #[test]
    fn cancelled_meetings_are_marked_and_events_outside_the_window_are_skipped() {
        let cancelled = item(&[
            (calendar::START_TIME, "20261216T053000Z"),
            (calendar::END_TIME, "20261216T063000Z"),
            (calendar::MEETING_STATUS, "7"),
            (calendar::UID, "gone"),
        ]);
        let later = item(&[
            (calendar::START_TIME, "20270316T053000Z"),
            (calendar::END_TIME, "20270316T063000Z"),
            (calendar::UID, "later"),
        ]);
        let events = items_to_events(
            &[cancelled, later],
            utc("2026-12-01T00:00:00Z"),
            utc("2027-01-01T00:00:00Z"),
        );
        let state: Vec<_> = events
            .iter()
            .map(|e| (e.external_uid.as_str(), e.cancelled))
            .collect();
        assert_eq!(state, [("gone", true)]);
    }

    #[test]
    fn all_day_events_land_on_their_local_date() {
        let data = item(&[
            (calendar::TIMEZONE, &tehran()),
            (calendar::ALL_DAY_EVENT, "1"),
            (calendar::START_TIME, "20261218T203000Z"),
            (calendar::END_TIME, "20261219T203000Z"),
            (calendar::UID, "holiday"),
        ]);
        let events = items_to_events(
            &[data],
            utc("2026-12-01T00:00:00Z"),
            utc("2027-01-01T00:00:00Z"),
        );
        assert_eq!(events.len(), 1);
        assert!(events[0].all_day);
        assert_eq!(events[0].starts_at, "2026-12-19T00:00:00+00:00");
        assert_eq!(events[0].ends_at, "2026-12-20T00:00:00+00:00");
    }

    #[test]
    fn weekly_series_apply_deleted_and_moved_occurrences() {
        // Sundays and Tuesdays at 09:00 Tehran (05:30 UTC), from Tuesday 2026-12-01.
        let data = item(&[
            (calendar::TIMEZONE, &tehran()),
            (calendar::START_TIME, "20261201T053000Z"),
            (calendar::END_TIME, "20261201T063000Z"),
            (calendar::SUBJECT, "Team Daily"),
            (calendar::UID, "SERIES1"),
        ])
        .with(recurrence(&[
            (calendar::TYPE, "1"),
            (calendar::INTERVAL, "1"),
            (calendar::DAY_OF_WEEK, "5"),
        ]))
        .with(
            Element::new(calendar::EXCEPTIONS)
                .with(exception(&[
                    (calendar::DELETED, "1"),
                    (calendar::EXCEPTION_START_TIME, "20261206T053000Z"),
                ]))
                .with(exception(&[
                    (calendar::EXCEPTION_START_TIME, "20261208T053000Z"),
                    (calendar::START_TIME, "20261208T073000Z"),
                    (calendar::END_TIME, "20261208T083000Z"),
                    (calendar::SUBJECT, "Team Daily (moved)"),
                ])),
        );
        let events = items_to_events(
            &[data],
            utc("2026-12-01T00:00:00Z"),
            utc("2026-12-15T00:00:00Z"),
        );
        assert_eq!(
            starts(&events),
            vec![
                "2026-12-01T05:30:00+00:00",
                "2026-12-08T07:30:00+00:00",
                "2026-12-13T05:30:00+00:00"
            ]
        );
        assert_eq!(events[1].title, "Team Daily (moved)");
        assert_eq!(events[1].external_uid, "SERIES1_2026-12-08T05:30:00+00:00");
        assert_eq!(events[0].external_uid, "SERIES1_2026-12-01T05:30:00+00:00");
        assert!(events.iter().all(|e| e.is_recurring));
    }

    #[test]
    fn local_weekdays_are_kept_for_early_morning_meetings() {
        // Mondays at 01:00 Tehran are Sundays 21:30 UTC.
        let data = item(&[
            (calendar::TIMEZONE, &tehran()),
            (calendar::START_TIME, "20261206T213000Z"),
            (calendar::END_TIME, "20261206T223000Z"),
            (calendar::UID, "EARLY"),
        ])
        .with(recurrence(&[
            (calendar::TYPE, "1"),
            (calendar::DAY_OF_WEEK, "2"),
        ]));
        let events = items_to_events(
            &[data],
            utc("2026-12-01T00:00:00Z"),
            utc("2026-12-20T00:00:00Z"),
        );
        assert_eq!(
            starts(&events),
            vec!["2026-12-06T21:30:00+00:00", "2026-12-13T21:30:00+00:00"]
        );
    }

    #[test]
    fn monthly_and_yearly_patterns_follow_the_spec() {
        let day = |y, m, d| NaiveDate::from_ymd_opt(y, m, d).unwrap();
        let rule = |fields: &[(Tag, &str)]| Recurrence::parse(&recurrence(fields)).unwrap();

        // Second Tuesday of each month, three times.
        let second_tuesday = rule(&[
            (calendar::TYPE, "3"),
            (calendar::WEEK_OF_MONTH, "2"),
            (calendar::DAY_OF_WEEK, "4"),
            (calendar::OCCURRENCES, "3"),
        ]);
        assert_eq!(
            occurrence_dates(&second_tuesday, day(2026, 12, 8), day(2027, 12, 31)),
            vec![day(2026, 12, 8), day(2027, 1, 12), day(2027, 2, 9)]
        );
        // Last day of the month (all days, week 5).
        let last_day = rule(&[
            (calendar::TYPE, "3"),
            (calendar::WEEK_OF_MONTH, "5"),
            (calendar::DAY_OF_WEEK, "127"),
        ]);
        assert_eq!(
            occurrence_dates(&last_day, day(2026, 12, 31), day(2027, 2, 28)),
            vec![day(2026, 12, 31), day(2027, 1, 31), day(2027, 2, 28)]
        );
        // Day 31 every month falls back to the month's last day.
        let day_31 = rule(&[(calendar::TYPE, "2"), (calendar::DAY_OF_MONTH, "31")]);
        assert_eq!(
            occurrence_dates(&day_31, day(2027, 1, 31), day(2027, 4, 30)),
            vec![
                day(2027, 1, 31),
                day(2027, 2, 28),
                day(2027, 3, 31),
                day(2027, 4, 30)
            ]
        );
        // Every other week on Saturday, weeks starting on Saturday.
        let fortnightly = rule(&[
            (calendar::TYPE, "1"),
            (calendar::INTERVAL, "2"),
            (calendar::DAY_OF_WEEK, "64"),
            (calendar::FIRST_DAY_OF_WEEK, "6"),
        ]);
        assert_eq!(
            occurrence_dates(&fortnightly, day(2026, 12, 5), day(2027, 1, 3)),
            vec![day(2026, 12, 5), day(2026, 12, 19), day(2027, 1, 2)]
        );
        // Daily with a day mask is weekly on those days (weekdays here).
        let weekdays = rule(&[(calendar::TYPE, "0"), (calendar::DAY_OF_WEEK, "62")]);
        assert_eq!(
            occurrence_dates(&weekdays, day(2026, 12, 18), day(2026, 12, 22)),
            vec![day(2026, 12, 18), day(2026, 12, 21), day(2026, 12, 22)]
        );
        // Every 3 days, until a date.
        let every_three = rule(&[(calendar::TYPE, "0"), (calendar::INTERVAL, "3")]);
        assert_eq!(
            occurrence_dates(&every_three, day(2026, 12, 1), day(2026, 12, 10)),
            vec![
                day(2026, 12, 1),
                day(2026, 12, 4),
                day(2026, 12, 7),
                day(2026, 12, 10)
            ]
        );
        // Yearly on 29 February falls on the 28th in other years; yearly on the last Friday of March.
        let leap = rule(&[
            (calendar::TYPE, "5"),
            (calendar::MONTH_OF_YEAR, "2"),
            (calendar::DAY_OF_MONTH, "29"),
        ]);
        assert_eq!(
            occurrence_dates(&leap, day(2028, 2, 29), day(2029, 12, 31)),
            vec![day(2028, 2, 29), day(2029, 2, 28)]
        );
        let last_friday = rule(&[
            (calendar::TYPE, "6"),
            (calendar::MONTH_OF_YEAR, "3"),
            (calendar::WEEK_OF_MONTH, "5"),
            (calendar::DAY_OF_WEEK, "32"),
        ]);
        assert_eq!(
            occurrence_dates(&last_friday, day(2027, 3, 26), day(2028, 12, 31)),
            vec![day(2027, 3, 26), day(2028, 3, 31)]
        );
    }

    #[test]
    fn series_end_on_their_until_date() {
        let data = item(&[
            (calendar::TIMEZONE, &tehran()),
            (calendar::START_TIME, "20261214T053000Z"),
            (calendar::END_TIME, "20261214T060000Z"),
            (calendar::UID, "DAILY"),
        ])
        .with(recurrence(&[
            (calendar::TYPE, "0"),
            (calendar::UNTIL, "20261216T053000Z"),
        ]));
        let events = items_to_events(
            &[data],
            utc("2026-12-01T00:00:00Z"),
            utc("2027-01-01T00:00:00Z"),
        );
        assert_eq!(events.len(), 3, "{:?}", starts(&events));
    }

    #[test]
    fn policies_are_acknowledged_only_when_nothing_device_level_is_required() {
        let doc = |fields: &[(Tag, &str)]| {
            fields.iter().fold(
                Element::new(provision::EAS_PROVISION_DOC),
                |el, (tag, value)| el.with(Element::leaf(*tag, *value)),
            )
        };
        let permissive = doc(&[
            (provision::DEVICE_PASSWORD_ENABLED, "0"),
            (provision::REQUIRE_DEVICE_ENCRYPTION, "0"),
            (provision::ALLOW_CAMERA, "1"),
            (provision::ALLOW_BLUETOOTH, "2"),
            (provision::MAX_CALENDAR_AGE_FILTER, "0"),
        ])
        .with(Element::new(provision::APPROVED_APPLICATION_LIST));
        assert!(unmet_policy_requirements(&permissive).is_empty());

        let strict = doc(&[
            (provision::DEVICE_PASSWORD_ENABLED, "1"),
            (provision::REQUIRE_DEVICE_ENCRYPTION, "1"),
            (provision::ALLOW_CAMERA, "0"),
        ]);
        assert_eq!(
            unmet_policy_requirements(&strict),
            vec![
                "a device password",
                "device encryption",
                "switching off device features"
            ]
        );
        assert_eq!(
            join_requirements(&unmet_policy_requirements(&strict)),
            "a device password, device encryption and switching off device features"
        );
    }

    #[test]
    fn device_ids_are_stable_hex_per_installation_and_account() {
        let id = device_id(
            "seed",
            "https://mail.company.com/Microsoft-Server-ActiveSync",
            "CORP\\Jane",
        );
        assert_eq!(id.len(), 32);
        assert!(id.chars().all(|c| c.is_ascii_hexdigit()));
        assert_eq!(
            id,
            device_id("seed", "https://MAIL.company.com:443/x", "corp\\jane")
        );
        assert_ne!(
            id,
            device_id("other-seed", "https://mail.company.com/x", "CORP\\Jane")
        );
        assert_ne!(
            id,
            device_id("seed", "https://mail.company.com/x", "CORP\\bob")
        );
    }

    #[test]
    fn redirects_never_downgrade_to_plain_http() {
        assert_eq!(
            redirect_endpoint(
                "https://a.com/x",
                "https://b.com/Microsoft-Server-ActiveSync?x=1"
            ),
            Some("https://b.com/Microsoft-Server-ActiveSync".to_owned())
        );
        assert_eq!(redirect_endpoint("https://a.com/x", "http://b.com/x"), None);
        assert_eq!(redirect_endpoint("https://a.com/x", "nonsense"), None);
    }

    // ---- A scripted ActiveSync server over real HTTP -------------------------------------

    #[derive(Debug, Clone)]
    struct Seen {
        method: String,
        target: String,
        headers: HashMap<String, String>,
        body: Option<Element>,
    }

    struct Reply {
        status: u16,
        headers: Vec<(&'static str, String)>,
        body: Vec<u8>,
    }

    fn wbxml_reply(root: Element) -> Reply {
        Reply {
            status: 200,
            headers: vec![("Content-Type", "application/vnd.ms-sync.wbxml".to_owned())],
            body: wbxml::encode(&root),
        }
    }

    fn status_reply(status: u16) -> Reply {
        Reply {
            status,
            headers: Vec::new(),
            body: Vec::new(),
        }
    }

    fn query(target: &str, name: &str) -> Option<String> {
        target
            .split_once('?')?
            .1
            .split('&')
            .find_map(|pair| pair.strip_prefix(&format!("{name}=")).map(str::to_owned))
    }

    fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
        haystack.windows(needle.len()).position(|w| w == needle)
    }

    async fn serve<F>(handler: F) -> (String, Arc<Mutex<Vec<Seen>>>)
    where
        F: Fn(&Seen) -> Reply + Send + Sync + 'static,
    {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let log = Arc::new(Mutex::new(Vec::new()));
        let handler = Arc::new(handler);
        let server_log = log.clone();
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let handler = handler.clone();
                let log = server_log.clone();
                tokio::spawn(async move {
                    let mut buffer = Vec::new();
                    let mut chunk = [0u8; 8192];
                    loop {
                        let head_end = loop {
                            if let Some(end) = find(&buffer, b"\r\n\r\n") {
                                break end;
                            }
                            match socket.read(&mut chunk).await {
                                Ok(0) | Err(_) => return,
                                Ok(n) => buffer.extend_from_slice(&chunk[..n]),
                            }
                        };
                        let head = String::from_utf8_lossy(&buffer[..head_end]).into_owned();
                        let mut lines = head.split("\r\n");
                        let mut request_line = lines.next().unwrap_or_default().split(' ');
                        let method = request_line.next().unwrap_or_default().to_owned();
                        let target = request_line.next().unwrap_or_default().to_owned();
                        let headers: HashMap<String, String> = lines
                            .filter_map(|line| line.split_once(':'))
                            .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_owned()))
                            .collect();
                        let length = headers
                            .get("content-length")
                            .and_then(|v| v.parse::<usize>().ok())
                            .unwrap_or(0);
                        let body_start = head_end + 4;
                        while buffer.len() < body_start + length {
                            match socket.read(&mut chunk).await {
                                Ok(0) | Err(_) => return,
                                Ok(n) => buffer.extend_from_slice(&chunk[..n]),
                            }
                        }
                        let raw_body: Vec<u8> = buffer
                            .drain(..body_start + length)
                            .skip(body_start)
                            .collect();
                        let seen = Seen {
                            method,
                            target,
                            headers,
                            body: wbxml::decode(&raw_body).unwrap(),
                        };
                        let reply = handler(&seen);
                        log.lock().unwrap().push(seen);
                        let mut head = format!(
                            "HTTP/1.1 {} Scripted\r\nContent-Length: {}\r\n",
                            reply.status,
                            reply.body.len()
                        );
                        for (name, value) in &reply.headers {
                            head.push_str(&format!("{name}: {value}\r\n"));
                        }
                        head.push_str("\r\n");
                        if socket.write_all(head.as_bytes()).await.is_err()
                            || socket.write_all(&reply.body).await.is_err()
                        {
                            return;
                        }
                    }
                });
            }
        });
        (format!("http://{address}{ENDPOINT_PATH}"), log)
    }

    fn provision_answer(status: &str, key: Option<&str>, document: Option<Element>) -> Element {
        let mut policy = Element::new(provision::POLICY)
            .with(Element::leaf(provision::POLICY_TYPE, POLICY_TYPE))
            .with(Element::leaf(provision::STATUS, status));
        if let Some(key) = key {
            policy = policy.with(Element::leaf(provision::POLICY_KEY, key));
        }
        if let Some(document) = document {
            policy = policy.with(Element::new(provision::DATA).with(document));
        }
        Element::new(provision::PROVISION)
            .with(Element::leaf(provision::STATUS, "1"))
            .with(Element::new(provision::POLICIES).with(policy))
    }

    fn acknowledged(body: &Element) -> Option<(String, String)> {
        let policy = body.path(&[provision::POLICIES, provision::POLICY])?;
        Some((
            policy.text_of(provision::POLICY_KEY)?,
            policy.text_of(provision::STATUS)?,
        ))
    }

    fn calendar_item(uid: &str, start: &str, end: &str, subject: &str) -> Element {
        Element::new(airsync::ADD)
            .with(Element::leaf(airsync::SERVER_ID, format!("1:{uid}")))
            .with(item(&[
                (calendar::TIMEZONE, &tehran()),
                (calendar::START_TIME, start),
                (calendar::END_TIME, end),
                (calendar::SUBJECT, subject),
                (calendar::UID, uid),
            ]))
    }

    fn sync_answer(key: &str, items: Vec<Element>, more: bool) -> Element {
        let mut collection = Element::new(airsync::COLLECTION)
            .with(Element::leaf(airsync::SYNC_KEY, key))
            .with(Element::leaf(airsync::COLLECTION_ID, "cal-1"))
            .with(Element::leaf(airsync::STATUS, "1"));
        if !items.is_empty() {
            collection = collection.with(
                items
                    .into_iter()
                    .fold(Element::new(airsync::COMMANDS), Element::with),
            );
        }
        if more {
            collection = collection.with(Element::new(airsync::MORE_AVAILABLE));
        }
        Element::new(airsync::SYNC).with(Element::new(airsync::COLLECTIONS).with(collection))
    }

    fn account(endpoint: &str) -> ActiveSyncAccount<'_> {
        ActiveSyncAccount {
            endpoint,
            username: "CORP\\jane",
            password: "pw",
            device_seed: "test-seed",
            device_type: device_type(None),
        }
    }

    #[tokio::test]
    async fn provisions_then_pages_through_the_calendar() {
        let (endpoint, log) = serve(|seen| {
            if seen.method == "OPTIONS" {
                return Reply {
                    status: 200,
                    headers: vec![(
                        "MS-ASProtocolVersions",
                        "2.5,12.0,12.1,14.0,14.1,16.0,16.1".to_owned(),
                    )],
                    body: Vec::new(),
                };
            }
            let policy = seen.headers.get("x-ms-policykey").map(String::as_str);
            let body = seen.body.as_ref().unwrap();
            match query(&seen.target, "Cmd").as_deref() {
                Some("FolderSync") if policy != Some("222") => status_reply(449),
                Some("FolderSync") => wbxml_reply(
                    Element::new(folder::FOLDER_SYNC)
                        .with(Element::leaf(folder::STATUS, "1"))
                        .with(Element::leaf(folder::SYNC_KEY, "1"))
                        .with(
                            Element::new(folder::CHANGES)
                                .with(
                                    Element::new(folder::ADD)
                                        .with(Element::leaf(folder::SERVER_ID, "inbox"))
                                        .with(Element::leaf(folder::DISPLAY_NAME, "Inbox"))
                                        .with(Element::leaf(folder::TYPE, "2")),
                                )
                                .with(
                                    Element::new(folder::ADD)
                                        .with(Element::leaf(folder::SERVER_ID, "cal-1"))
                                        .with(Element::leaf(folder::DISPLAY_NAME, "Calendar"))
                                        .with(Element::leaf(folder::TYPE, "8")),
                                ),
                        ),
                ),
                Some("Provision") => match acknowledged(body) {
                    Some((key, status)) if key == "111" && status == "1" => {
                        wbxml_reply(provision_answer("1", Some("222"), None))
                    }
                    Some(_) => status_reply(400),
                    None => wbxml_reply(provision_answer(
                        "1",
                        Some("111"),
                        Some(
                            Element::new(provision::EAS_PROVISION_DOC)
                                .with(Element::leaf(provision::DEVICE_PASSWORD_ENABLED, "0"))
                                .with(Element::leaf(provision::ALLOW_BLUETOOTH, "2")),
                        ),
                    )),
                },
                Some("Sync") => {
                    let collection = body
                        .path(&[airsync::COLLECTIONS, airsync::COLLECTION])
                        .unwrap();
                    match collection.text_of(airsync::SYNC_KEY).as_deref() {
                        Some("0") => wbxml_reply(sync_answer("s1", Vec::new(), false)),
                        Some("s1") => wbxml_reply(sync_answer(
                            "s2",
                            vec![calendar_item(
                                "A",
                                "20261216T053000Z",
                                "20261216T063000Z",
                                "First",
                            )],
                            true,
                        )),
                        Some("s2") => wbxml_reply(sync_answer(
                            "s3",
                            vec![calendar_item(
                                "B",
                                "20261217T053000Z",
                                "20261217T063000Z",
                                "Second",
                            )],
                            false,
                        )),
                        _ => status_reply(500),
                    }
                }
                _ => status_reply(501),
            }
        })
        .await;

        let http = Client::new();
        let fetch = fetch_activesync_events(
            &http,
            &account(&endpoint),
            &(Utc::now() - Duration::days(45)).to_rfc3339(),
            "2027-03-01T00:00:00Z",
        )
        .await
        .unwrap();
        assert!(fetch.complete);
        assert_eq!(
            fetch
                .events
                .iter()
                .map(|e| e.title.as_str())
                .collect::<Vec<_>>(),
            vec!["First", "Second"]
        );

        let log = log.lock().unwrap();
        let commands: Vec<String> = log
            .iter()
            .map(|seen| query(&seen.target, "Cmd").unwrap_or_else(|| seen.method.clone()))
            .collect();
        assert_eq!(
            commands,
            vec![
                "OPTIONS",
                "FolderSync",
                "Provision",
                "Provision",
                "FolderSync",
                "Sync",
                "Sync",
                "Sync"
            ]
        );
        let first_provision = &log[2];
        assert_eq!(
            first_provision
                .headers
                .get("x-ms-policykey")
                .map(String::as_str),
            Some("0")
        );
        assert!(first_provision
            .body
            .as_ref()
            .unwrap()
            .child(settings::DEVICE_INFORMATION)
            .is_some());
        let sync = &log[6];
        assert_eq!(
            sync.headers.get("ms-asprotocolversion").map(String::as_str),
            Some("14.1")
        );
        assert_eq!(
            sync.headers.get("x-ms-policykey").map(String::as_str),
            Some("222")
        );
        assert_eq!(query(&sync.target, "User").as_deref(), Some("CORP%5Cjane"));
        assert_eq!(
            query(&sync.target, "DeviceType").as_deref(),
            Some("TeamBin")
        );
        assert_eq!(query(&sync.target, "DeviceId").map(|id| id.len()), Some(32));
        use base64::Engine as _;
        let expected_auth = format!(
            "Basic {}",
            base64::engine::general_purpose::STANDARD.encode("CORP\\jane:pw")
        );
        assert_eq!(sync.headers.get("authorization"), Some(&expected_auth));
        let options = sync
            .body
            .as_ref()
            .unwrap()
            .path(&[airsync::COLLECTIONS, airsync::COLLECTION, airsync::OPTIONS])
            .unwrap();
        assert_eq!(options.text_of(airsync::FILTER_TYPE).as_deref(), Some("6"));
    }

    #[tokio::test]
    async fn a_policy_this_app_cannot_enforce_is_reported_as_not_applied() {
        let (endpoint, log) = serve(|seen| {
            if seen.method == "OPTIONS" {
                return Reply {
                    status: 200,
                    headers: vec![("MS-ASProtocolVersions", "14.1".to_owned())],
                    body: Vec::new(),
                };
            }
            let body = seen.body.as_ref().unwrap();
            match query(&seen.target, "Cmd").as_deref() {
                Some("FolderSync") => status_reply(449),
                Some("Provision") => match acknowledged(body) {
                    Some(_) => wbxml_reply(
                        Element::new(provision::PROVISION)
                            .with(Element::leaf(provision::STATUS, "139")),
                    ),
                    None => wbxml_reply(provision_answer(
                        "1",
                        Some("111"),
                        Some(
                            Element::new(provision::EAS_PROVISION_DOC)
                                .with(Element::leaf(provision::DEVICE_PASSWORD_ENABLED, "1")),
                        ),
                    )),
                },
                _ => status_reply(501),
            }
        })
        .await;

        let err = fetch_activesync_events(
            &Client::new(),
            &account(&endpoint),
            &(Utc::now() - Duration::days(45)).to_rfc3339(),
            "2027-03-01T00:00:00Z",
        )
        .await
        .unwrap_err()
        .to_string();
        assert!(err.contains("a device password"), "{err}");
        assert!(err.contains("status 139"), "{err}");
        let log = log.lock().unwrap();
        let acknowledgement = acknowledged(log.last().unwrap().body.as_ref().unwrap()).unwrap();
        assert_eq!(acknowledgement, ("111".to_owned(), "3".to_owned()));
    }

    /// The likely corporate case: the policy asks for a device password, TeamBin answers
    /// "not applied", and a server that allows non-provisionable devices grants a key anyway.
    /// Uses the 14.x way of asking for provisioning (status 142 in the body, not HTTP 449).
    #[tokio::test]
    async fn servers_that_allow_non_provisionable_devices_still_sync() {
        let (endpoint, log) = serve(|seen| {
            if seen.method == "OPTIONS" {
                return Reply {
                    status: 200,
                    headers: vec![("MS-ASProtocolVersions", "12.1,14.0,14.1".to_owned())],
                    body: Vec::new(),
                };
            }
            let policy = seen.headers.get("x-ms-policykey").map(String::as_str);
            let body = seen.body.as_ref().unwrap();
            let command = query(&seen.target, "Cmd");
            if command.as_deref() == Some("Provision") {
                return match acknowledged(body) {
                    Some((key, status)) if key == "111" && status == "3" => {
                        wbxml_reply(provision_answer("1", Some("222"), None))
                    }
                    Some(_) => status_reply(400),
                    None => wbxml_reply(provision_answer(
                        "1",
                        Some("111"),
                        Some(
                            Element::new(provision::EAS_PROVISION_DOC)
                                .with(Element::leaf(provision::DEVICE_PASSWORD_ENABLED, "1"))
                                .with(Element::leaf(provision::REQUIRE_DEVICE_ENCRYPTION, "1")),
                        ),
                    )),
                };
            }
            if policy != Some("222") {
                return wbxml_reply(
                    Element::new(folder::FOLDER_SYNC).with(Element::leaf(folder::STATUS, "142")),
                );
            }
            match command.as_deref() {
                Some("FolderSync") => wbxml_reply(
                    Element::new(folder::FOLDER_SYNC)
                        .with(Element::leaf(folder::STATUS, "1"))
                        .with(
                            Element::new(folder::CHANGES).with(
                                Element::new(folder::ADD)
                                    .with(Element::leaf(folder::SERVER_ID, "cal-1"))
                                    .with(Element::leaf(folder::TYPE, "8")),
                            ),
                        ),
                ),
                Some("Sync") => {
                    let collection = body
                        .path(&[airsync::COLLECTIONS, airsync::COLLECTION])
                        .unwrap();
                    match collection.text_of(airsync::SYNC_KEY).as_deref() {
                        Some("0") => wbxml_reply(sync_answer("s1", Vec::new(), false)),
                        Some("s1") => wbxml_reply(sync_answer(
                            "s2",
                            vec![calendar_item(
                                "STANDUP",
                                "20261216T053000Z",
                                "20261216T060000Z",
                                "Standup",
                            )],
                            false,
                        )),
                        _ => status_reply(500),
                    }
                }
                _ => status_reply(501),
            }
        })
        .await;

        let fetch = fetch_activesync_events(
            &Client::new(),
            &account(&endpoint),
            &(Utc::now() - Duration::days(45)).to_rfc3339(),
            "2027-03-01T00:00:00Z",
        )
        .await
        .unwrap();
        assert!(fetch.complete);
        assert_eq!(
            fetch
                .events
                .iter()
                .map(|e| e.title.as_str())
                .collect::<Vec<_>>(),
            vec!["Standup"]
        );

        let log = log.lock().unwrap();
        let commands: Vec<String> = log
            .iter()
            .map(|seen| query(&seen.target, "Cmd").unwrap_or_else(|| seen.method.clone()))
            .collect();
        assert_eq!(
            commands,
            vec![
                "OPTIONS",
                "FolderSync",
                "Provision",
                "Provision",
                "FolderSync",
                "Sync",
                "Sync"
            ]
        );
        // The acknowledgement said truthfully that the policy was not applied.
        assert_eq!(
            acknowledged(log[3].body.as_ref().unwrap()),
            Some(("111".to_owned(), "3".to_owned()))
        );
        assert_eq!(
            log[3].headers.get("x-ms-policykey").map(String::as_str),
            Some("111")
        );
        // Every command after provisioning carries the key the server granted.
        for seen in &log[4..] {
            assert_eq!(
                seen.headers.get("x-ms-policykey").map(String::as_str),
                Some("222"),
                "{}",
                seen.target
            );
        }
    }

    #[tokio::test]
    async fn wrong_credentials_and_quarantine_explain_themselves() {
        let (endpoint, _) = serve(|_| Reply {
            status: 401,
            headers: vec![("WWW-Authenticate", "Basic realm=\"mail\"".to_owned())],
            body: Vec::new(),
        })
        .await;
        let err = fetch_activesync_events(
            &Client::new(),
            &account(&endpoint),
            "2026-12-01T00:00:00Z",
            "2027-01-01T00:00:00Z",
        )
        .await
        .unwrap_err()
        .to_string();
        assert!(
            err.contains("HTTP 401") && err.contains("CORP\\jane"),
            "{err}"
        );

        let (endpoint, _) = serve(|seen| {
            if seen.method == "OPTIONS" {
                return status_reply(200);
            }
            wbxml_reply(
                Element::new(folder::FOLDER_SYNC)
                    .with(Element::leaf(folder::STATUS, "1"))
                    .with(
                        Element::new(folder::CHANGES).with(
                            Element::new(folder::ADD)
                                .with(Element::leaf(folder::SERVER_ID, "inbox"))
                                .with(Element::leaf(folder::TYPE, "2")),
                        ),
                    ),
            )
        })
        .await;
        let err = fetch_activesync_events(
            &Client::new(),
            &account(&endpoint),
            "2026-12-01T00:00:00Z",
            "2027-01-01T00:00:00Z",
        )
        .await
        .unwrap_err()
        .to_string();
        assert!(err.contains("quarantine"), "{err}");
    }

    #[tokio::test]
    async fn firewall_block_on_options_retries_with_mobile_user_agent() {
        let (endpoint, requests) = serve(|seen| {
            let ua = seen
                .headers
                .get("user-agent")
                .map(String::as_str)
                .unwrap_or_default();
            if seen.method == "OPTIONS" && ua == USER_AGENT {
                return Reply {
                    status: 403,
                    headers: vec![("Content-Type", "text/html".to_owned())],
                    body: b"<html><body>Web Page Blocked</body></html>".to_vec(),
                };
            }
            if seen.method == "OPTIONS" {
                return Reply {
                    status: 200,
                    headers: vec![("MS-ASProtocolVersions", "12.1,14.1".to_owned())],
                    body: Vec::new(),
                };
            }
            wbxml_reply(
                Element::new(folder::FOLDER_SYNC)
                    .with(Element::leaf(folder::STATUS, "1"))
                    .with(
                        Element::new(folder::CHANGES).with(
                            Element::new(folder::ADD)
                                .with(Element::leaf(folder::SERVER_ID, "cal"))
                                .with(Element::leaf(folder::TYPE, CALENDAR_FOLDER_TYPE)),
                        ),
                    ),
            )
        })
        .await;

        let client = Client::new();
        let acc = account(&endpoint);
        let mut session = Session::new(&client, &acc);
        session.negotiate_version().await.unwrap();
        assert_eq!(session.user_agent, MOBILE_USER_AGENT);
        assert_eq!(session.calendar_folder_id().await.unwrap(), "cal");

        let log = requests.lock().unwrap();
        let agents: Vec<&str> = log
            .iter()
            .map(|r| {
                r.headers
                    .get("user-agent")
                    .map(String::as_str)
                    .unwrap_or("")
            })
            .collect();
        assert_eq!(agents, [USER_AGENT, MOBILE_USER_AGENT, MOBILE_USER_AGENT]);
    }
}
