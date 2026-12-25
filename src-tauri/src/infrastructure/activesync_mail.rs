//! Inbox mail over Exchange ActiveSync, read-only.
//!
//! Uses the same session as the calendar sync (same device, policy and sign-in): FolderSync
//! finds the Inbox, Sync lists recent messages with a short text preview, and ItemOperations
//! fetches one message's full text when it is opened. Meeting mail (invitations, updates,
//! cancellations and replies) is left out: those already show up on the calendar.

use serde::Serialize;

use super::activesync_calendar::{parse_eas_time, status_text, ActiveSyncAccount, Session};
use super::calendars::CalendarSyncError;
use super::wbxml::{airsync, airsyncbase, email, itemoperations, Element};

const INBOX_FOLDER_TYPE: &str = "2";
/// Enough plain text for a preview line; the full body is fetched on open.
const PREVIEW_BODY_BYTES: &str = "1024";
const PREVIEW_CHARS: usize = 220;
/// Upper bound for one opened message, so a huge mail cannot stall the app.
const FULL_BODY_BYTES: &str = "1048576";
/// Attachments larger than this are not downloaded through the app.
pub const MAX_ATTACHMENT_BYTES: usize = 40 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MailMessage {
    pub server_id: String,
    pub subject: String,
    pub from_name: Option<String>,
    pub from_email: Option<String>,
    pub to: Option<String>,
    pub cc: Option<String>,
    /// RFC 3339, UTC.
    pub received_at: Option<String>,
    pub is_read: bool,
    /// 0 low, 1 normal, 2 high.
    pub importance: u8,
    pub preview: String,
    pub has_attachments: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MailInbox {
    pub folder_id: String,
    pub messages: Vec<MailMessage>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MailBody {
    /// Plain text, when the server has no HTML version.
    pub text: String,
    /// The HTML version as sent; the app sanitizes it before showing it.
    pub html: Option<String>,
    pub truncated: bool,
    pub attachments: Vec<MailAttachment>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MailAttachment {
    /// Server handle used to download the file.
    pub file_reference: String,
    pub name: String,
    pub size: Option<u64>,
    pub content_type: Option<String>,
    /// Referenced from the HTML as `cid:...` when the attachment is an inline image.
    pub content_id: Option<String>,
    pub is_inline: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MailAttachmentData {
    pub content_type: Option<String>,
    pub data_base64: String,
}

/// Inbox messages from the last `days` days (rounded up to an ActiveSync filter), newest first.
pub async fn fetch_inbox(
    http: &reqwest::Client,
    account: &ActiveSyncAccount<'_>,
    days: u32,
) -> Result<MailInbox, CalendarSyncError> {
    let mut session = Session::new(http, account);
    session.negotiate_version().await?;
    let folder_id = session.find_folder(INBOX_FOLDER_TYPE, "inbox").await?;
    let (items, _) = session
        .folder_items(&folder_id, email_filter(days), PREVIEW_BODY_BYTES)
        .await?;
    let mut messages: Vec<MailMessage> = items
        .iter()
        .filter(|item| !is_meeting_mail(&item.data))
        .map(|item| to_message(&item.server_id, &item.data))
        .collect();
    messages.sort_by(|a, b| b.received_at.cmp(&a.received_at));
    Ok(MailInbox {
        folder_id,
        messages,
    })
}

/// The full body of one message (HTML when available) and its attachments.
pub async fn fetch_body(
    http: &reqwest::Client,
    account: &ActiveSyncAccount<'_>,
    folder_id: &str,
    server_id: &str,
) -> Result<MailBody, CalendarSyncError> {
    let mut session = Session::new(http, account);
    session.negotiate_version().await?;
    let root = session
        .command(
            "ItemOperations",
            &fetch_request(folder_id, server_id),
            itemoperations::STATUS,
        )
        .await?
        .ok_or_else(|| {
            CalendarSyncError::ActiveSync("ItemOperations: the server sent an empty answer".into())
        })?;
    parse_fetch_response(&root)
}

/// One attachment's content, base64 encoded.
pub async fn fetch_attachment(
    http: &reqwest::Client,
    account: &ActiveSyncAccount<'_>,
    file_reference: &str,
) -> Result<MailAttachmentData, CalendarSyncError> {
    let mut session = Session::new(http, account);
    session.negotiate_version().await?;
    let request = Element::new(itemoperations::ITEM_OPERATIONS).with(
        Element::new(itemoperations::FETCH)
            .with(Element::leaf(itemoperations::STORE, "Mailbox"))
            .with(Element::leaf(airsyncbase::FILE_REFERENCE, file_reference)),
    );
    let root = session
        .command("ItemOperations", &request, itemoperations::STATUS)
        .await?
        .ok_or_else(|| {
            CalendarSyncError::ActiveSync("ItemOperations: the server sent an empty answer".into())
        })?;
    parse_attachment_response(&root)
}

/// Email filters: 1 = 1 day, 2 = 3 days, 3 = 1 week, 4 = 2 weeks, 5 = 1 month.
fn email_filter(days: u32) -> u8 {
    match days {
        0..=1 => 1,
        2..=3 => 2,
        4..=7 => 3,
        8..=14 => 4,
        _ => 5,
    }
}

/// Invitations, updates, cancellations and replies, which the calendar already covers.
fn is_meeting_mail(data: &Element) -> bool {
    let class = data
        .text_of(email::MESSAGE_CLASS)
        .unwrap_or_default()
        .to_ascii_lowercase();
    class.starts_with("ipm.schedule.meeting")
        || class.starts_with("ipm.notification.meeting")
        || data.child(email::MEETING_REQUEST).is_some()
        || data
            .text_of(email::CONTENT_CLASS)
            .is_some_and(|value| value.eq_ignore_ascii_case("urn:content-classes:calendarmessage"))
}

/// `"Jane Doe" <jane@company.com>` into its name and address.
fn split_address(raw: &str) -> (Option<String>, Option<String>) {
    let first = raw.split(',').next().unwrap_or(raw).trim();
    let clean = |s: &str| {
        let s = s.trim().trim_matches('"').trim();
        (!s.is_empty()).then(|| s.to_owned())
    };
    match (first.rfind('<'), first.rfind('>')) {
        (Some(open), Some(close)) if open < close => {
            (clean(&first[..open]), clean(&first[open + 1..close]))
        }
        _ if first.contains('@') => (None, clean(first)),
        _ => (clean(first), None),
    }
}

fn preview_of(text: &str) -> String {
    let collapsed = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut preview: String = collapsed.chars().take(PREVIEW_CHARS).collect();
    if collapsed.chars().count() > PREVIEW_CHARS {
        preview.push('…');
    }
    preview
}

fn to_message(server_id: &str, data: &Element) -> MailMessage {
    let (from_name, from_email) = data
        .text_of(email::FROM)
        .map(|from| split_address(&from))
        .unwrap_or((None, None));
    let body = data
        .path(&[airsyncbase::BODY, airsyncbase::DATA])
        .map(|data| data.value().into_owned())
        .unwrap_or_default();
    MailMessage {
        server_id: server_id.to_owned(),
        subject: data.text_of(email::SUBJECT).unwrap_or_default(),
        from_name,
        from_email,
        to: data
            .text_of(email::DISPLAY_TO)
            .or_else(|| data.text_of(email::TO)),
        cc: data.text_of(email::CC),
        received_at: data
            .text_of(email::DATE_RECEIVED)
            .as_deref()
            .and_then(parse_eas_time)
            .map(|time| time.to_rfc3339()),
        is_read: data.text_of(email::READ).as_deref() == Some("1"),
        importance: data
            .text_of(email::IMPORTANCE)
            .and_then(|value| value.parse::<u8>().ok())
            .map_or(1, |value| value.min(2)),
        preview: preview_of(&body),
        has_attachments: data
            .child(airsyncbase::ATTACHMENTS)
            // Inline images (signature logos and the like) are part of the body, not files.
            .is_some_and(|list| {
                list.children_of(airsyncbase::ATTACHMENT)
                    .any(|a| a.text_of(airsyncbase::IS_INLINE).as_deref() != Some("1"))
            }),
    }
}

fn fetch_request(folder_id: &str, server_id: &str) -> Element {
    Element::new(itemoperations::ITEM_OPERATIONS).with(
        Element::new(itemoperations::FETCH)
            .with(Element::leaf(itemoperations::STORE, "Mailbox"))
            .with(Element::leaf(airsync::COLLECTION_ID, folder_id))
            .with(Element::leaf(airsync::SERVER_ID, server_id))
            .with(
                Element::new(itemoperations::OPTIONS).with(
                    // Type 2 is HTML; servers send plain text instead when that is all they have.
                    Element::new(airsyncbase::BODY_PREFERENCE)
                        .with(Element::leaf(airsyncbase::TYPE, "2"))
                        .with(Element::leaf(airsyncbase::TRUNCATION_SIZE, FULL_BODY_BYTES)),
                ),
            ),
    )
}

/// The Fetch element of an ItemOperations answer, or why the fetch failed.
fn fetched(root: &Element) -> Result<&Element, CalendarSyncError> {
    let failed = |code: Option<String>| {
        let code = code.and_then(|c| c.parse::<u32>().ok()).unwrap_or(0);
        CalendarSyncError::ActiveSync(match code {
            6 => "ItemOperations: the message no longer exists on the server; refresh the inbox"
                .to_owned(),
            _ => status_text("ItemOperations", code),
        })
    };
    match root.text_of(itemoperations::STATUS).as_deref() {
        Some("1") | None => {}
        other => return Err(failed(other.map(str::to_owned))),
    }
    let fetch = root
        .path(&[itemoperations::RESPONSE, itemoperations::FETCH])
        .ok_or_else(|| failed(None))?;
    match fetch.text_of(itemoperations::STATUS).as_deref() {
        Some("1") | None => {}
        other => return Err(failed(other.map(str::to_owned))),
    }
    Ok(fetch)
}

fn parse_fetch_response(root: &Element) -> Result<MailBody, CalendarSyncError> {
    let properties = fetched(root)?.child(itemoperations::PROPERTIES);
    let body = properties.and_then(|p| p.child(airsyncbase::BODY));
    let content = body
        .and_then(|b| b.child(airsyncbase::DATA))
        .map(|data| data.value().trim().to_owned())
        .unwrap_or_default();
    let is_html = body.and_then(|b| b.text_of(airsyncbase::TYPE)).as_deref() == Some("2");
    Ok(MailBody {
        text: if is_html {
            String::new()
        } else {
            content.clone()
        },
        html: (is_html && !content.is_empty()).then_some(content),
        truncated: body
            .and_then(|b| b.text_of(airsyncbase::TRUNCATED))
            .as_deref()
            == Some("1"),
        attachments: properties
            .and_then(|p| p.child(airsyncbase::ATTACHMENTS))
            .map(|list| {
                list.children_of(airsyncbase::ATTACHMENT)
                    .filter_map(to_attachment)
                    .collect()
            })
            .unwrap_or_default(),
    })
}

fn to_attachment(element: &Element) -> Option<MailAttachment> {
    let file_reference = element.text_of(airsyncbase::FILE_REFERENCE)?;
    Some(MailAttachment {
        name: element
            .text_of(airsyncbase::DISPLAY_NAME)
            .unwrap_or_else(|| "attachment".to_owned()),
        size: element
            .text_of(airsyncbase::ESTIMATED_DATA_SIZE)
            .and_then(|value| value.parse().ok()),
        content_type: element.text_of(airsyncbase::CONTENT_TYPE),
        content_id: element
            .text_of(airsyncbase::CONTENT_ID)
            .map(|id| id.trim_matches(|c| c == '<' || c == '>').to_owned())
            .filter(|id| !id.is_empty()),
        is_inline: element.text_of(airsyncbase::IS_INLINE).as_deref() == Some("1"),
        file_reference,
    })
}

/// Attachment content as base64. Servers send it as base64 text, inline or opaque;
/// raw opaque bytes (not base64) are encoded here so both shapes work.
fn attachment_base64(data: &Element) -> Result<String, CalendarSyncError> {
    use base64::Engine as _;
    let engine = &base64::engine::general_purpose::STANDARD;
    let as_text = |bytes: &[u8]| -> Option<String> {
        let text: String = std::str::from_utf8(bytes)
            .ok()?
            .chars()
            .filter(|c| !c.is_whitespace())
            .collect();
        engine.decode(&text).is_ok().then_some(text)
    };
    if data.text.is_empty() && !data.opaque.is_empty() {
        return Ok(as_text(&data.opaque).unwrap_or_else(|| engine.encode(&data.opaque)));
    }
    as_text(data.text.as_bytes())
        .ok_or_else(|| CalendarSyncError::Parse("attachment data is not valid base64".into()))
}

fn parse_attachment_response(root: &Element) -> Result<MailAttachmentData, CalendarSyncError> {
    let properties = fetched(root)?
        .child(itemoperations::PROPERTIES)
        .ok_or_else(|| {
            CalendarSyncError::ActiveSync(
                "ItemOperations: the server sent no attachment data".into(),
            )
        })?;
    let data = properties
        .child(itemoperations::DATA)
        .map(attachment_base64)
        .transpose()?
        .unwrap_or_default();
    // Base64 is 4/3 of the file size.
    if data.len() / 4 * 3 > MAX_ATTACHMENT_BYTES {
        return Err(CalendarSyncError::ActiveSync(
            "ItemOperations: this attachment is too large to open in TeamBin; open it in Outlook"
                .into(),
        ));
    }
    Ok(MailAttachmentData {
        content_type: properties.text_of(airsyncbase::CONTENT_TYPE),
        data_base64: data,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::infrastructure::wbxml::{decode, encode, Tag};

    fn mail(fields: &[(Tag, &str)]) -> Element {
        fields.iter().fold(
            Element::new(airsync::APPLICATION_DATA),
            |el, (tag, value)| el.with(Element::leaf(*tag, *value)),
        )
    }

    #[test]
    fn meeting_mail_is_left_out() {
        let meeting = |class: &str| mail(&[(email::MESSAGE_CLASS, class)]);
        assert!(is_meeting_mail(&meeting("IPM.Schedule.Meeting.Request")));
        assert!(is_meeting_mail(&meeting("IPM.Schedule.Meeting.Canceled")));
        assert!(is_meeting_mail(&meeting("IPM.Schedule.Meeting.Resp.Pos")));
        assert!(is_meeting_mail(
            &mail(&[(email::MESSAGE_CLASS, "IPM.Note")]).with(Element::new(email::MEETING_REQUEST))
        ));
        assert!(is_meeting_mail(&mail(&[(
            email::CONTENT_CLASS,
            "urn:content-classes:calendarmessage"
        )])));
        assert!(!is_meeting_mail(&meeting("IPM.Note")));
        assert!(!is_meeting_mail(&meeting("IPM.Note.SMIME")));
    }

    #[test]
    fn messages_keep_sender_flags_and_a_short_preview() {
        let data = mail(&[
            (email::SUBJECT, "Release notes"),
            (email::FROM, "\"Sara Ahmadi\" <sara@company.com>"),
            (email::DISPLAY_TO, "Team"),
            (email::DATE_RECEIVED, "2026-12-18T09:15:00.000Z"),
            (email::READ, "0"),
            (email::IMPORTANCE, "2"),
        ])
        .with(Element::new(airsyncbase::BODY).with(Element::leaf(
            airsyncbase::DATA,
            "Hello team,\r\n\r\n  The build is out.",
        )))
        .with(
            Element::new(airsyncbase::ATTACHMENTS).with(
                Element::new(airsyncbase::ATTACHMENT)
                    .with(Element::leaf(airsyncbase::DISPLAY_NAME, "notes.pdf")),
            ),
        );
        let message = to_message("5:12", &data);
        assert_eq!(message.server_id, "5:12");
        assert_eq!(message.subject, "Release notes");
        assert_eq!(message.from_name.as_deref(), Some("Sara Ahmadi"));
        assert_eq!(message.from_email.as_deref(), Some("sara@company.com"));
        assert_eq!(message.to.as_deref(), Some("Team"));
        assert_eq!(
            message.received_at.as_deref(),
            Some("2026-12-18T09:15:00+00:00")
        );
        assert!(!message.is_read);
        assert_eq!(message.importance, 2);
        assert_eq!(message.preview, "Hello team, The build is out.");
        assert!(message.has_attachments);

        let bare = to_message("1", &mail(&[(email::FROM, "noreply@company.com")]));
        assert_eq!(bare.from_name, None);
        assert_eq!(bare.from_email.as_deref(), Some("noreply@company.com"));
        assert_eq!(bare.importance, 1);
        assert_eq!(bare.preview, "");
    }

    #[test]
    fn email_filters_round_up_to_the_next_supported_range() {
        assert_eq!([1, 3, 7, 14, 30, 90].map(email_filter), [1, 2, 3, 4, 5, 5]);
    }

    #[test]
    fn full_bodies_come_from_item_operations() {
        // The request survives an encode/decode round trip with its ids in place.
        let request = decode(&encode(&fetch_request("inbox-1", "5:12")))
            .unwrap()
            .unwrap();
        let fetch = request.child(itemoperations::FETCH).unwrap();
        assert_eq!(
            fetch.text_of(itemoperations::STORE).as_deref(),
            Some("Mailbox")
        );
        assert_eq!(fetch.text_of(airsync::SERVER_ID).as_deref(), Some("5:12"));

        let attachment = Element::new(airsyncbase::ATTACHMENT)
            .with(Element::leaf(airsyncbase::DISPLAY_NAME, "a.png"))
            .with(Element::leaf(airsyncbase::FILE_REFERENCE, "5%3a12%3a0"))
            .with(Element::leaf(airsyncbase::ESTIMATED_DATA_SIZE, "2048"))
            .with(Element::leaf(airsyncbase::CONTENT_ID, "<logo@mail>"))
            .with(Element::leaf(airsyncbase::IS_INLINE, "1"));
        // No file reference: nothing to download, so it is left out.
        let ghost = Element::new(airsyncbase::ATTACHMENT)
            .with(Element::leaf(airsyncbase::DISPLAY_NAME, "ghost.txt"));
        let response = fetch_answer(
            "1",
            Element::new(itemoperations::PROPERTIES)
                .with(
                    Element::new(airsyncbase::BODY)
                        .with(Element::leaf(airsyncbase::TYPE, "2"))
                        .with(Element::leaf(
                            airsyncbase::DATA,
                            "<p>Full <b>text</b></p>\n",
                        ))
                        .with(Element::leaf(airsyncbase::TRUNCATED, "0")),
                )
                .with(
                    Element::new(airsyncbase::ATTACHMENTS)
                        .with(attachment)
                        .with(ghost),
                ),
        );
        let body = parse_fetch_response(&response).unwrap();
        assert_eq!(body.html.as_deref(), Some("<p>Full <b>text</b></p>"));
        assert_eq!(body.text, "");
        assert!(!body.truncated);
        assert_eq!(body.attachments.len(), 1);
        let attachment = &body.attachments[0];
        assert_eq!(attachment.name, "a.png");
        assert_eq!(attachment.file_reference, "5%3a12%3a0");
        assert_eq!(attachment.size, Some(2048));
        assert_eq!(attachment.content_id.as_deref(), Some("logo@mail"));
        assert!(attachment.is_inline);

        // A plain-text body stays text.
        let plain = fetch_answer(
            "1",
            Element::new(itemoperations::PROPERTIES).with(
                Element::new(airsyncbase::BODY)
                    .with(Element::leaf(airsyncbase::TYPE, "1"))
                    .with(Element::leaf(airsyncbase::DATA, "Hello")),
            ),
        );
        let body = parse_fetch_response(&plain).unwrap();
        assert_eq!((body.text.as_str(), body.html), ("Hello", None));

        let missing = Element::new(itemoperations::ITEM_OPERATIONS)
            .with(Element::leaf(itemoperations::STATUS, "1"))
            .with(
                Element::new(itemoperations::RESPONSE).with(
                    Element::new(itemoperations::FETCH)
                        .with(Element::leaf(itemoperations::STATUS, "6")),
                ),
            );
        let err = parse_fetch_response(&missing).unwrap_err().to_string();
        assert!(err.contains("no longer exists"), "{err}");
    }

    fn fetch_answer(status: &str, properties: Element) -> Element {
        Element::new(itemoperations::ITEM_OPERATIONS)
            .with(Element::leaf(itemoperations::STATUS, "1"))
            .with(
                Element::new(itemoperations::RESPONSE).with(
                    Element::new(itemoperations::FETCH)
                        .with(Element::leaf(itemoperations::STATUS, status))
                        .with(properties),
                ),
            )
    }

    #[test]
    fn attachment_content_arrives_as_checked_base64() {
        let answer = |data: &str| {
            fetch_answer(
                "1",
                Element::new(itemoperations::PROPERTIES)
                    .with(Element::leaf(airsyncbase::CONTENT_TYPE, "image/png"))
                    .with(Element::leaf(itemoperations::DATA, data)),
            )
        };
        let data = parse_attachment_response(&answer("aGVs\nbG8=")).unwrap();
        assert_eq!(data.content_type.as_deref(), Some("image/png"));
        assert_eq!(data.data_base64, "aGVsbG8=");
        assert!(parse_attachment_response(&answer("not base64!")).is_err());

        // Raw bytes sent as opaque data are encoded here.
        let mut raw = Element::new(itemoperations::DATA);
        raw.opaque = vec![0x89, b'P', b'N', b'G', 0xFF, 0x00];
        let opaque = fetch_answer("1", Element::new(itemoperations::PROPERTIES).with(raw));
        assert_eq!(
            parse_attachment_response(&opaque).unwrap().data_base64,
            "iVBOR/8A"
        );
    }
}
