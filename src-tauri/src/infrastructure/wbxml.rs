//! WBXML, the binary XML that Exchange ActiveSync sends over HTTP ([MS-ASWBXML]).
//!
//! Only the tags the calendar sync reads or writes are named below; their tokens are copied
//! from the MS-ASWBXML code page tables. Any other tag still decodes (by page and token), so
//! an element this app does not know never fails a sync.

use std::borrow::Cow;

/// A tag is its code page plus its token within that page.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Tag {
    pub page: u8,
    pub token: u8,
}

const fn tag(page: u8, token: u8) -> Tag {
    Tag { page, token }
}

/// Code page 0.
pub mod airsync {
    use super::{tag, Tag};
    pub const SYNC: Tag = tag(0, 0x05);
    pub const ADD: Tag = tag(0, 0x07);
    pub const CHANGE: Tag = tag(0, 0x08);
    pub const SYNC_KEY: Tag = tag(0, 0x0B);
    pub const SERVER_ID: Tag = tag(0, 0x0D);
    pub const STATUS: Tag = tag(0, 0x0E);
    pub const COLLECTION: Tag = tag(0, 0x0F);
    pub const COLLECTION_ID: Tag = tag(0, 0x12);
    pub const GET_CHANGES: Tag = tag(0, 0x13);
    pub const MORE_AVAILABLE: Tag = tag(0, 0x14);
    pub const WINDOW_SIZE: Tag = tag(0, 0x15);
    pub const COMMANDS: Tag = tag(0, 0x16);
    pub const OPTIONS: Tag = tag(0, 0x17);
    pub const FILTER_TYPE: Tag = tag(0, 0x18);
    pub const COLLECTIONS: Tag = tag(0, 0x1C);
    pub const APPLICATION_DATA: Tag = tag(0, 0x1D);
}

/// Code page 4.
pub mod calendar {
    use super::{tag, Tag};
    pub const TIMEZONE: Tag = tag(4, 0x05);
    pub const ALL_DAY_EVENT: Tag = tag(4, 0x06);
    pub const ATTENDEES: Tag = tag(4, 0x07);
    pub const ATTENDEE: Tag = tag(4, 0x08);
    pub const EMAIL: Tag = tag(4, 0x09);
    pub const NAME: Tag = tag(4, 0x0A);
    pub const END_TIME: Tag = tag(4, 0x12);
    pub const EXCEPTION: Tag = tag(4, 0x13);
    pub const EXCEPTIONS: Tag = tag(4, 0x14);
    pub const DELETED: Tag = tag(4, 0x15);
    pub const EXCEPTION_START_TIME: Tag = tag(4, 0x16);
    pub const LOCATION: Tag = tag(4, 0x17);
    pub const MEETING_STATUS: Tag = tag(4, 0x18);
    pub const ORGANIZER_EMAIL: Tag = tag(4, 0x19);
    pub const ORGANIZER_NAME: Tag = tag(4, 0x1A);
    pub const RECURRENCE: Tag = tag(4, 0x1B);
    pub const TYPE: Tag = tag(4, 0x1C);
    pub const UNTIL: Tag = tag(4, 0x1D);
    pub const OCCURRENCES: Tag = tag(4, 0x1E);
    pub const INTERVAL: Tag = tag(4, 0x1F);
    pub const DAY_OF_WEEK: Tag = tag(4, 0x20);
    pub const DAY_OF_MONTH: Tag = tag(4, 0x21);
    pub const WEEK_OF_MONTH: Tag = tag(4, 0x22);
    pub const MONTH_OF_YEAR: Tag = tag(4, 0x23);
    pub const SUBJECT: Tag = tag(4, 0x26);
    pub const START_TIME: Tag = tag(4, 0x27);
    pub const UID: Tag = tag(4, 0x28);
    pub const FIRST_DAY_OF_WEEK: Tag = tag(4, 0x39);
    pub const ONLINE_MEETING_CONF_LINK: Tag = tag(4, 0x3A);
    pub const ONLINE_MEETING_EXTERNAL_LINK: Tag = tag(4, 0x3B);
}

/// Code page 7.
pub mod folder {
    use super::{tag, Tag};
    // Only the scripted test server sends this one.
    #[cfg_attr(not(test), allow(dead_code))]
    pub const DISPLAY_NAME: Tag = tag(7, 0x07);
    pub const SERVER_ID: Tag = tag(7, 0x08);
    pub const TYPE: Tag = tag(7, 0x0A);
    pub const STATUS: Tag = tag(7, 0x0C);
    pub const CHANGES: Tag = tag(7, 0x0E);
    pub const ADD: Tag = tag(7, 0x0F);
    pub const SYNC_KEY: Tag = tag(7, 0x12);
    pub const FOLDER_SYNC: Tag = tag(7, 0x16);
}

/// Code page 14.
pub mod provision {
    use super::{tag, Tag};
    pub const PROVISION: Tag = tag(14, 0x05);
    pub const POLICIES: Tag = tag(14, 0x06);
    pub const POLICY: Tag = tag(14, 0x07);
    pub const POLICY_TYPE: Tag = tag(14, 0x08);
    pub const POLICY_KEY: Tag = tag(14, 0x09);
    pub const DATA: Tag = tag(14, 0x0A);
    pub const STATUS: Tag = tag(14, 0x0B);
    pub const REMOTE_WIPE: Tag = tag(14, 0x0C);
    pub const EAS_PROVISION_DOC: Tag = tag(14, 0x0D);
    pub const DEVICE_PASSWORD_ENABLED: Tag = tag(14, 0x0E);
    pub const REQUIRE_STORAGE_CARD_ENCRYPTION: Tag = tag(14, 0x10);
    pub const ALLOW_STORAGE_CARD: Tag = tag(14, 0x1B);
    pub const ALLOW_CAMERA: Tag = tag(14, 0x1C);
    pub const REQUIRE_DEVICE_ENCRYPTION: Tag = tag(14, 0x1D);
    pub const ALLOW_UNSIGNED_APPLICATIONS: Tag = tag(14, 0x1E);
    pub const ALLOW_UNSIGNED_INSTALLATION_PACKAGES: Tag = tag(14, 0x1F);
    pub const ALLOW_WIFI: Tag = tag(14, 0x21);
    pub const ALLOW_POP_IMAP_EMAIL: Tag = tag(14, 0x23);
    pub const ALLOW_BLUETOOTH: Tag = tag(14, 0x24);
    pub const ALLOW_DESKTOP_SYNC: Tag = tag(14, 0x27);
    pub const MAX_CALENDAR_AGE_FILTER: Tag = tag(14, 0x28);
    pub const ALLOW_BROWSER: Tag = tag(14, 0x33);
    pub const ALLOW_CONSUMER_EMAIL: Tag = tag(14, 0x34);
    pub const ALLOW_REMOTE_DESKTOP: Tag = tag(14, 0x35);
    pub const ALLOW_INTERNET_SHARING: Tag = tag(14, 0x36);
    pub const UNAPPROVED_IN_ROM_APPLICATION_LIST: Tag = tag(14, 0x37);
    pub const APPROVED_APPLICATION_LIST: Tag = tag(14, 0x39);
}

/// Code page 17.
pub mod airsyncbase {
    use super::{tag, Tag};
    pub const BODY_PREFERENCE: Tag = tag(17, 0x05);
    pub const TYPE: Tag = tag(17, 0x06);
    pub const TRUNCATION_SIZE: Tag = tag(17, 0x07);
    pub const BODY: Tag = tag(17, 0x0A);
    pub const DATA: Tag = tag(17, 0x0B);
    pub const ESTIMATED_DATA_SIZE: Tag = tag(17, 0x0C);
    pub const TRUNCATED: Tag = tag(17, 0x0D);
    pub const ATTACHMENTS: Tag = tag(17, 0x0E);
    pub const ATTACHMENT: Tag = tag(17, 0x0F);
    pub const DISPLAY_NAME: Tag = tag(17, 0x10);
    pub const FILE_REFERENCE: Tag = tag(17, 0x11);
    pub const CONTENT_ID: Tag = tag(17, 0x13);
    pub const IS_INLINE: Tag = tag(17, 0x15);
    pub const CONTENT_TYPE: Tag = tag(17, 0x17);
}

/// Code page 2.
pub mod email {
    use super::{tag, Tag};
    pub const DATE_RECEIVED: Tag = tag(2, 0x0F);
    pub const DISPLAY_TO: Tag = tag(2, 0x11);
    pub const IMPORTANCE: Tag = tag(2, 0x12);
    pub const MESSAGE_CLASS: Tag = tag(2, 0x13);
    pub const SUBJECT: Tag = tag(2, 0x14);
    pub const READ: Tag = tag(2, 0x15);
    pub const TO: Tag = tag(2, 0x16);
    pub const CC: Tag = tag(2, 0x17);
    pub const FROM: Tag = tag(2, 0x18);
    pub const MEETING_REQUEST: Tag = tag(2, 0x22);
    pub const CONTENT_CLASS: Tag = tag(2, 0x3C);
}

/// Code page 20.
pub mod itemoperations {
    use super::{tag, Tag};
    pub const ITEM_OPERATIONS: Tag = tag(20, 0x05);
    pub const FETCH: Tag = tag(20, 0x06);
    pub const STORE: Tag = tag(20, 0x07);
    pub const OPTIONS: Tag = tag(20, 0x08);
    pub const PROPERTIES: Tag = tag(20, 0x0B);
    pub const DATA: Tag = tag(20, 0x0C);
    pub const STATUS: Tag = tag(20, 0x0D);
    pub const RESPONSE: Tag = tag(20, 0x0E);
}

/// Code page 18.
pub mod settings {
    use super::{tag, Tag};
    pub const DEVICE_INFORMATION: Tag = tag(18, 0x16);
    pub const SET: Tag = tag(18, 0x08);
    pub const MODEL: Tag = tag(18, 0x17);
    pub const FRIENDLY_NAME: Tag = tag(18, 0x19);
    pub const OS: Tag = tag(18, 0x1A);
    pub const USER_AGENT: Tag = tag(18, 0x20);
}

// Global tokens (WBXML 1.3).
const SWITCH_PAGE: u8 = 0x00;
const END: u8 = 0x01;
const ENTITY: u8 = 0x02;
const STR_I: u8 = 0x03;
const LITERAL: u8 = 0x04;
const EXT_I_0: u8 = 0x40;
const EXT_I_2: u8 = 0x42;
const PI: u8 = 0x43;
const LITERAL_C: u8 = 0x44;
const EXT_T_0: u8 = 0x80;
const EXT_T_2: u8 = 0x82;
const STR_T: u8 = 0x83;
const LITERAL_A: u8 = 0x84;
const EXT_0: u8 = 0xC0;
const EXT_2: u8 = 0xC2;
const OPAQUE: u8 = 0xC3;
const LITERAL_AC: u8 = 0xC4;

const HAS_CONTENT: u8 = 0x40;
const HAS_ATTRIBUTES: u8 = 0x80;
const MAX_DEPTH: usize = 64;

/// WBXML 1.3, unknown public id, UTF-8, empty string table.
const HEADER: [u8; 4] = [0x03, 0x01, 0x6A, 0x00];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Element {
    pub tag: Tag,
    pub children: Vec<Element>,
    pub text: String,
    pub opaque: Vec<u8>,
}

impl Element {
    pub fn new(tag: Tag) -> Self {
        Self {
            tag,
            children: Vec::new(),
            text: String::new(),
            opaque: Vec::new(),
        }
    }

    pub fn leaf(tag: Tag, text: impl Into<String>) -> Self {
        let mut element = Self::new(tag);
        element.text = text.into();
        element
    }

    pub fn with(mut self, child: Element) -> Self {
        self.children.push(child);
        self
    }

    pub fn child(&self, tag: Tag) -> Option<&Element> {
        self.children.iter().find(|c| c.tag == tag)
    }

    pub fn children_of(&self, tag: Tag) -> impl Iterator<Item = &Element> {
        self.children.iter().filter(move |c| c.tag == tag)
    }

    /// Follows a chain of first matching children.
    pub fn path(&self, tags: &[Tag]) -> Option<&Element> {
        tags.iter().try_fold(self, |node, tag| node.child(*tag))
    }

    /// The element's character data: inline strings, or opaque bytes read as UTF-8.
    pub fn value(&self) -> Cow<'_, str> {
        if self.text.is_empty() && !self.opaque.is_empty() {
            String::from_utf8_lossy(&self.opaque)
        } else {
            Cow::Borrowed(self.text.as_str())
        }
    }

    /// Trimmed value of the first child with this tag, if it has one.
    pub fn text_of(&self, tag: Tag) -> Option<String> {
        let child = self.child(tag)?;
        let value = child.value();
        let trimmed = value.trim();
        (!trimmed.is_empty()).then(|| trimmed.to_owned())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WbxmlError(pub String);

impl std::fmt::Display for WbxmlError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

pub fn encode(root: &Element) -> Vec<u8> {
    let mut out = HEADER.to_vec();
    let mut page = 0u8;
    encode_element(root, &mut out, &mut page);
    out
}

fn encode_element(element: &Element, out: &mut Vec<u8>, page: &mut u8) {
    if element.tag.page != *page {
        out.push(SWITCH_PAGE);
        out.push(element.tag.page);
        *page = element.tag.page;
    }
    let has_content =
        !element.text.is_empty() || !element.opaque.is_empty() || !element.children.is_empty();
    out.push(element.tag.token | if has_content { HAS_CONTENT } else { 0 });
    if !has_content {
        return;
    }
    if !element.text.is_empty() {
        out.push(STR_I);
        out.extend_from_slice(element.text.as_bytes());
        out.push(0);
    }
    if !element.opaque.is_empty() {
        out.push(OPAQUE);
        write_mb_u32(out, element.opaque.len() as u32);
        out.extend_from_slice(&element.opaque);
    }
    for child in &element.children {
        encode_element(child, out, page);
    }
    out.push(END);
}

fn write_mb_u32(out: &mut Vec<u8>, mut value: u32) {
    let mut bytes = vec![(value & 0x7F) as u8];
    value >>= 7;
    while value > 0 {
        bytes.push((value & 0x7F) as u8 | 0x80);
        value >>= 7;
    }
    bytes.reverse();
    out.extend_from_slice(&bytes);
}

struct Reader<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn byte(&mut self) -> Result<u8, WbxmlError> {
        let value = *self
            .bytes
            .get(self.pos)
            .ok_or_else(|| WbxmlError("unexpected end of WBXML data".to_owned()))?;
        self.pos += 1;
        Ok(value)
    }

    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }

    fn mb_u32(&mut self) -> Result<u32, WbxmlError> {
        let mut value: u32 = 0;
        for _ in 0..5 {
            let b = self.byte()?;
            value = (value << 7) | u32::from(b & 0x7F);
            if b & 0x80 == 0 {
                return Ok(value);
            }
        }
        Err(WbxmlError("invalid multi-byte integer".to_owned()))
    }

    fn take(&mut self, len: usize) -> Result<&'a [u8], WbxmlError> {
        let end = self
            .pos
            .checked_add(len)
            .filter(|end| *end <= self.bytes.len())
            .ok_or_else(|| WbxmlError("WBXML length runs past the end of the data".to_owned()))?;
        let slice = &self.bytes[self.pos..end];
        self.pos = end;
        Ok(slice)
    }

    fn c_string(&mut self) -> Result<&'a [u8], WbxmlError> {
        let rest = &self.bytes[self.pos..];
        let len = rest
            .iter()
            .position(|b| *b == 0)
            .ok_or_else(|| WbxmlError("unterminated WBXML string".to_owned()))?;
        let slice = &rest[..len];
        self.pos += len + 1;
        Ok(slice)
    }
}

/// Decodes a WBXML document into its root element. An empty body yields `None`:
/// Exchange answers a Sync that has nothing new with an empty 200 response.
pub fn decode(bytes: &[u8]) -> Result<Option<Element>, WbxmlError> {
    if bytes.is_empty() {
        return Ok(None);
    }
    let mut reader = Reader { bytes, pos: 0 };
    let _version = reader.byte()?;
    let public_id = reader.mb_u32()?;
    if public_id == 0 {
        let _string_table_index = reader.mb_u32()?;
    }
    let _charset = reader.mb_u32()?;
    let table_len = reader.mb_u32()? as usize;
    let string_table = reader.take(table_len)?;

    let mut page = 0u8;
    let mut stack: Vec<Element> = Vec::new();
    let mut root: Option<Element> = None;

    while let Some(token) = reader.peek() {
        reader.pos += 1;
        match token {
            SWITCH_PAGE => page = reader.byte()?,
            END => {
                let finished = stack
                    .pop()
                    .ok_or_else(|| WbxmlError("unbalanced END token".to_owned()))?;
                match stack.last_mut() {
                    Some(parent) => parent.children.push(finished),
                    None => {
                        root = Some(finished);
                        break;
                    }
                }
            }
            ENTITY => {
                let code = reader.mb_u32()?;
                if let (Some(current), Some(ch)) = (stack.last_mut(), char::from_u32(code)) {
                    current.text.push(ch);
                }
            }
            STR_I => {
                let raw = reader.c_string()?;
                if let Some(current) = stack.last_mut() {
                    current.text.push_str(&String::from_utf8_lossy(raw));
                }
            }
            STR_T => {
                let offset = reader.mb_u32()? as usize;
                let rest = string_table.get(offset..).unwrap_or_default();
                let end = rest.iter().position(|b| *b == 0).unwrap_or(rest.len());
                if let Some(current) = stack.last_mut() {
                    current
                        .text
                        .push_str(&String::from_utf8_lossy(&rest[..end]));
                }
            }
            OPAQUE => {
                let len = reader.mb_u32()? as usize;
                let data = reader.take(len)?;
                if let Some(current) = stack.last_mut() {
                    current.opaque.extend_from_slice(data);
                }
            }
            EXT_I_0..=EXT_I_2 => {
                reader.c_string()?;
            }
            EXT_T_0..=EXT_T_2 => {
                reader.mb_u32()?;
            }
            EXT_0..=EXT_2 => {}
            LITERAL | LITERAL_C | LITERAL_A | LITERAL_AC | PI => {
                return Err(WbxmlError(format!(
                    "unsupported WBXML token 0x{token:02X} (literal tags and processing instructions)"
                )));
            }
            _ => {
                if token & HAS_ATTRIBUTES != 0 {
                    return Err(WbxmlError(format!(
                        "WBXML attributes are not used by ActiveSync (token 0x{token:02X})"
                    )));
                }
                let element = Element::new(Tag {
                    page,
                    token: token & 0x3F,
                });
                if token & HAS_CONTENT != 0 {
                    if stack.len() >= MAX_DEPTH {
                        return Err(WbxmlError("WBXML nesting is too deep".to_owned()));
                    }
                    stack.push(element);
                } else {
                    match stack.last_mut() {
                        Some(parent) => parent.children.push(element),
                        None => {
                            root = Some(element);
                            break;
                        }
                    }
                }
            }
        }
    }

    if !stack.is_empty() {
        return Err(WbxmlError(
            "WBXML document ended before its last element closed".to_owned(),
        ));
    }
    root.map(Some)
        .ok_or_else(|| WbxmlError("WBXML document has no root element".to_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folder_sync_request_matches_the_documented_bytes() {
        let request = Element::new(folder::FOLDER_SYNC).with(Element::leaf(folder::SYNC_KEY, "0"));
        assert_eq!(
            encode(&request),
            vec![0x03, 0x01, 0x6A, 0x00, 0x00, 0x07, 0x56, 0x52, 0x03, 0x30, 0x00, 0x01, 0x01]
        );
    }

    #[test]
    fn round_trips_pages_text_empty_tags_and_opaque_data() {
        let mut opaque = Element::new(airsyncbase::DATA);
        opaque.opaque = "Plan — سلام".as_bytes().to_vec();
        let request = Element::new(airsync::SYNC).with(
            Element::new(airsync::COLLECTIONS).with(
                Element::new(airsync::COLLECTION)
                    .with(Element::leaf(airsync::SYNC_KEY, "42"))
                    .with(Element::new(airsync::GET_CHANGES))
                    .with(
                        Element::new(airsync::OPTIONS)
                            .with(Element::leaf(airsync::FILTER_TYPE, "6"))
                            .with(
                                Element::new(airsyncbase::BODY_PREFERENCE)
                                    .with(Element::leaf(airsyncbase::TYPE, "1")),
                            ),
                    )
                    .with(opaque),
            ),
        );
        let decoded = decode(&encode(&request)).unwrap().unwrap();
        assert_eq!(decoded, request);
        let collection = decoded
            .path(&[airsync::COLLECTIONS, airsync::COLLECTION])
            .unwrap();
        assert_eq!(collection.text_of(airsync::SYNC_KEY).as_deref(), Some("42"));
        assert!(collection.child(airsync::GET_CHANGES).is_some());
        assert_eq!(
            collection.child(airsyncbase::DATA).unwrap().value(),
            "Plan — سلام"
        );
    }

    #[test]
    fn multi_byte_lengths_and_empty_bodies() {
        let mut big = Element::new(airsyncbase::DATA);
        big.opaque = vec![b'x'; 300];
        let decoded = decode(&encode(&big)).unwrap().unwrap();
        assert_eq!(decoded.opaque.len(), 300);
        assert_eq!(decode(&[]).unwrap(), None);
    }

    #[test]
    fn rejects_truncated_documents() {
        let bytes =
            encode(&Element::new(folder::FOLDER_SYNC).with(Element::leaf(folder::SYNC_KEY, "0")));
        assert!(decode(&bytes[..bytes.len() - 1]).is_err());
        assert!(decode(&bytes[..9]).is_err());
    }
}
