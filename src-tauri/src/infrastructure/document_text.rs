//! Plain-text extraction for the document index.
//!
//! Supported: PDF text layers, Word/PowerPoint/OpenDocument (zip + XML),
//! spreadsheets (calamine), and text-like files. Everything else (legacy
//! `.doc`/`.ppt`, images, video) is indexed by name only; OCR or an AI
//! categorizer can add text later.

use std::io::{Read, Seek};
use std::path::Path;

use calamine::Reader as _;
use quick_xml::events::Event;

use crate::domain::documents::{MAX_EXTRACTED_CHARS, MAX_EXTRACT_BYTES};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExtractionStatus {
    /// Text was found.
    Extracted,
    /// The format is supported but held no text (for example a scanned PDF).
    Empty,
    /// The format has no text extractor.
    Unsupported,
    /// The file could not be read or parsed.
    Failed,
}

impl ExtractionStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Extracted => "extracted",
            Self::Empty => "empty",
            Self::Unsupported => "unsupported",
            Self::Failed => "failed",
        }
    }
}

#[derive(Debug, Clone)]
pub struct Extraction {
    pub status: ExtractionStatus,
    pub text: String,
}

impl Extraction {
    fn of(status: ExtractionStatus) -> Self {
        Self {
            status,
            text: String::new(),
        }
    }

    fn from_text(text: String) -> Self {
        let text = normalize_whitespace(&text);
        if text.is_empty() {
            Self::of(ExtractionStatus::Empty)
        } else {
            Self {
                status: ExtractionStatus::Extracted,
                text: truncate_chars(text, MAX_EXTRACTED_CHARS),
            }
        }
    }
}

const TEXT_EXTENSIONS: &[&str] = &[
    "txt",
    "md",
    "markdown",
    "csv",
    "tsv",
    "json",
    "yaml",
    "yml",
    "xml",
    "log",
    "sql",
    "ini",
    "toml",
    "conf",
    "puml",
    "mmd",
    "drawio",
    "rst",
    "adoc",
    "tex",
    "env",
    "properties",
    "sh",
];

/// Extracts text from `path` based on its lower-case extension. Never panics on
/// malformed input it can detect; errors become [`ExtractionStatus::Failed`].
pub fn extract_text(path: &Path, extension: &str) -> Extraction {
    let size = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    let supported = is_supported(extension);
    if !supported {
        return Extraction::of(ExtractionStatus::Unsupported);
    }
    if size > MAX_EXTRACT_BYTES {
        return Extraction::of(ExtractionStatus::Unsupported);
    }
    let result = match extension {
        "pdf" => extract_pdf(path),
        "docx" | "docm" | "dotx" => extract_zip_xml(
            path,
            |name| name == "word/document.xml",
            &["p", "br", "tab"],
        ),
        "pptx" | "ppsx" => extract_zip_xml(
            path,
            |name| name.starts_with("ppt/slides/slide") && name.ends_with(".xml"),
            &["p", "br"],
        ),
        "odt" | "odp" => extract_zip_xml(
            path,
            |name| name == "content.xml",
            &["p", "h", "line-break", "tab"],
        ),
        "xls" | "xlsx" | "xlsm" | "xlsb" | "ods" => extract_spreadsheet(path),
        "html" | "htm" => read_text_file(path).map(|html| strip_html(&html)),
        _ => read_text_file(path),
    };
    match result {
        Ok(text) => Extraction::from_text(text),
        Err(_) => Extraction::of(ExtractionStatus::Failed),
    }
}

pub fn is_supported(extension: &str) -> bool {
    TEXT_EXTENSIONS.contains(&extension)
        || matches!(
            extension,
            "pdf"
                | "docx"
                | "docm"
                | "dotx"
                | "pptx"
                | "ppsx"
                | "odt"
                | "odp"
                | "xls"
                | "xlsx"
                | "xlsm"
                | "xlsb"
                | "ods"
                | "html"
                | "htm"
        )
}

type ExtractResult = Result<String, String>;

fn read_text_file(path: &Path) -> ExtractResult {
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .and_then(|file| file.take(8 * 1024 * 1024).read_to_end(&mut bytes))
        .map_err(|e| e.to_string())?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

fn extract_pdf(path: &Path) -> ExtractResult {
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let document = lopdf::Document::load_mem(&bytes).map_err(|e| e.to_string())?;
    let pages: Vec<u32> = document.get_pages().keys().copied().collect();
    let mut text = String::new();
    // A page that fails to decode is skipped; the rest of the document still counts.
    for chunk in document.extract_text_chunks(&pages).into_iter().flatten() {
        text.push_str(&chunk);
        text.push('\n');
        if text.len() > MAX_EXTRACTED_CHARS * 4 {
            break;
        }
    }
    Ok(text)
}

/// Reads the XML parts of an Office Open XML or OpenDocument file selected by
/// `wanted`, in archive order, and returns their text. Elements whose local
/// name is in `breaks` end a line.
fn extract_zip_xml(path: &Path, wanted: impl Fn(&str) -> bool, breaks: &[&str]) -> ExtractResult {
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    extract_zip_xml_from(file, wanted, breaks)
}

fn extract_zip_xml_from<R: Read + Seek>(
    reader: R,
    wanted: impl Fn(&str) -> bool,
    breaks: &[&str],
) -> ExtractResult {
    let mut archive = zip::ZipArchive::new(reader).map_err(|e| e.to_string())?;
    let mut names: Vec<String> = archive
        .file_names()
        .filter_map(|name| name.ok().map(|n| n.into_owned()))
        .filter(|name| wanted(name))
        .collect();
    // slide2.xml before slide10.xml
    names.sort_by_key(|name| {
        let digits: String = name.chars().filter(char::is_ascii_digit).collect();
        (digits.len(), digits, name.clone())
    });
    let mut text = String::new();
    for name in names {
        let mut xml = String::new();
        archive
            .by_name(&name)
            .map_err(|e| e.to_string())?
            // Bounded: a crafted archive cannot inflate without limit.
            .take(64 * 1024 * 1024)
            .read_to_string(&mut xml)
            .map_err(|e| e.to_string())?;
        xml_text(&xml, breaks, &mut text)?;
        text.push('\n');
    }
    Ok(text)
}

fn xml_text(xml: &str, breaks: &[&str], out: &mut String) -> Result<(), String> {
    let mut reader = quick_xml::Reader::from_str(xml);
    loop {
        match reader.read_event().map_err(|e| e.to_string())? {
            // Whitespace between elements is layout, not content.
            Event::Text(text) => {
                let content = text.xml10_content();
                if !(content.trim().is_empty() && content.contains('\n')) {
                    out.push_str(&content);
                }
            }
            Event::CData(data) => out.push_str(&data.xml10_content()),
            Event::GeneralRef(entity) => {
                if let Ok(Some(c)) = entity.resolve_char_ref() {
                    out.push(c);
                } else {
                    match entity.as_ref() {
                        "amp" => out.push('&'),
                        "lt" => out.push('<'),
                        "gt" => out.push('>'),
                        "quot" => out.push('"'),
                        "apos" => out.push('\''),
                        _ => {}
                    }
                }
            }
            Event::End(end) if breaks.contains(&end.local_name().as_ref()) => out.push('\n'),
            Event::Empty(empty) if breaks.contains(&empty.local_name().as_ref()) => out.push('\n'),
            Event::Eof => break,
            _ => {}
        }
        if out.len() > MAX_EXTRACTED_CHARS * 4 {
            break;
        }
    }
    Ok(())
}

fn extract_spreadsheet(path: &Path) -> ExtractResult {
    let mut workbook = calamine::open_workbook_auto(path).map_err(|e| e.to_string())?;
    let mut text = String::new();
    for (sheet, range) in workbook.worksheets() {
        text.push_str(&sheet);
        text.push('\n');
        for row in range.rows() {
            let cells: Vec<String> = row
                .iter()
                .map(|cell| cell.to_string())
                .filter(|cell| !cell.trim().is_empty())
                .collect();
            if !cells.is_empty() {
                text.push_str(&cells.join("\t"));
                text.push('\n');
            }
            if text.len() > MAX_EXTRACTED_CHARS * 4 {
                return Ok(text);
            }
        }
    }
    Ok(text)
}

/// Rows, columns, and characters per cell a sheet preview returns at most.
pub const SHEET_PREVIEW_ROWS: usize = 200;
pub const SHEET_PREVIEW_COLS: usize = 40;
pub const SHEET_PREVIEW_CELL_CHARS: usize = 200;
/// Bytes of a CSV or TSV file read for a preview.
const SHEET_PREVIEW_TEXT_BYTES: u64 = 8 * 1024 * 1024;

/// The first rows of one sheet of a spreadsheet, CSV, or TSV file.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetPreview {
    /// Every sheet in the workbook (one unnamed sheet for CSV and TSV).
    pub sheets: Vec<String>,
    /// The sheet shown.
    pub sheet: String,
    pub rows: Vec<Vec<String>>,
    /// More rows or columns exist than were returned, or a cell was shortened.
    pub truncated: bool,
}

pub fn is_sheet_extension(extension: &str) -> bool {
    matches!(
        extension,
        "xls" | "xlsx" | "xlsm" | "xlsb" | "ods" | "csv" | "tsv"
    )
}

/// Reads a capped table preview. `sheet` picks a workbook sheet (the first
/// when None or unknown).
pub fn sheet_preview(
    path: &Path,
    extension: &str,
    sheet: Option<&str>,
) -> Result<SheetPreview, String> {
    match extension {
        "csv" | "tsv" => {
            let mut bytes = Vec::new();
            std::fs::File::open(path)
                .and_then(|file| file.take(SHEET_PREVIEW_TEXT_BYTES).read_to_end(&mut bytes))
                .map_err(|e| e.to_string())?;
            let text = String::from_utf8_lossy(&bytes);
            let delimiter = if extension == "tsv" {
                '\t'
            } else {
                guess_delimiter(&text)
            };
            let (rows, truncated) = parse_delimited(&text, delimiter);
            Ok(SheetPreview {
                sheets: vec![String::new()],
                sheet: String::new(),
                rows,
                truncated,
            })
        }
        "xls" | "xlsx" | "xlsm" | "xlsb" | "ods" => {
            let mut workbook = calamine::open_workbook_auto(path).map_err(|e| e.to_string())?;
            let sheets = workbook.sheet_names();
            let name = sheet
                .filter(|wanted| sheets.iter().any(|s| s == wanted))
                .map(str::to_owned)
                .or_else(|| sheets.first().cloned())
                .ok_or_else(|| "workbook has no sheets".to_owned())?;
            let range = workbook.worksheet_range(&name).map_err(|e| e.to_string())?;
            let mut table = Table::default();
            for row in range.rows() {
                if !table.push_row(row.iter().map(|cell| cell.to_string()).collect()) {
                    break;
                }
            }
            Ok(SheetPreview {
                sheets,
                sheet: name,
                truncated: table.truncated,
                rows: table.rows,
            })
        }
        other => Err(format!("no sheet preview for .{other} files")),
    }
}

#[derive(Default)]
struct Table {
    rows: Vec<Vec<String>>,
    truncated: bool,
}

impl Table {
    /// Adds a row within the caps; false once the row limit is reached.
    fn push_row(&mut self, cells: Vec<String>) -> bool {
        if self.rows.len() >= SHEET_PREVIEW_ROWS {
            self.truncated = true;
            return false;
        }
        if cells.len() > SHEET_PREVIEW_COLS {
            self.truncated = true;
        }
        let row = cells
            .into_iter()
            .take(SHEET_PREVIEW_COLS)
            .map(|cell| {
                if cell.chars().count() > SHEET_PREVIEW_CELL_CHARS {
                    self.truncated = true;
                    cell.chars().take(SHEET_PREVIEW_CELL_CHARS).collect()
                } else {
                    cell
                }
            })
            .collect();
        self.rows.push(row);
        true
    }
}

/// Comma, unless the first line has more semicolons (common in European exports).
fn guess_delimiter(text: &str) -> char {
    let first = text.lines().next().unwrap_or_default();
    let count = |c: char| first.chars().filter(|x| *x == c).count();
    if count(';') > count(',') {
        ';'
    } else {
        ','
    }
}

/// Splits CSV/TSV text into rows, honoring quoted cells (with `""` escapes
/// and line breaks inside quotes). Stops at the preview caps.
fn parse_delimited(text: &str, delimiter: char) -> (Vec<Vec<String>>, bool) {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut table = Table::default();
    let mut row: Vec<String> = Vec::new();
    let mut cell = String::new();
    let mut in_quotes = false;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if in_quotes {
            match c {
                '"' if chars.peek() == Some(&'"') => {
                    chars.next();
                    cell.push('"');
                }
                '"' => in_quotes = false,
                other => cell.push(other),
            }
            continue;
        }
        match c {
            '"' if cell.is_empty() => in_quotes = true,
            '\r' => {}
            '\n' => {
                row.push(std::mem::take(&mut cell));
                if !table.push_row(std::mem::take(&mut row)) {
                    return (table.rows, true);
                }
            }
            c if c == delimiter => row.push(std::mem::take(&mut cell)),
            other => cell.push(other),
        }
    }
    if !cell.is_empty() || !row.is_empty() {
        row.push(cell);
        table.push_row(row);
    }
    (table.rows, table.truncated)
}

/// Rough HTML-to-text: drops tags, scripts, and styles; decodes common entities.
fn strip_html(html: &str) -> String {
    let mut out = String::with_capacity(html.len() / 2);
    // ASCII lower-casing keeps byte offsets identical to `html`.
    let lower = html.to_ascii_lowercase();
    let mut i = 0;
    let bytes = html.as_bytes();
    while i < bytes.len() {
        if bytes[i] == b'<' {
            for skipped in ["script", "style"] {
                if lower[i..].starts_with(&format!("<{skipped}")) {
                    if let Some(end) = lower[i..].find(&format!("</{skipped}>")) {
                        i += end;
                    }
                }
            }
            match html[i..].find('>') {
                Some(end) => {
                    out.push(' ');
                    i += end + 1;
                }
                None => break,
            }
        } else {
            let next = html[i..].find('<').map_or(html.len(), |n| i + n);
            out.push_str(&html[i..next]);
            i = next;
        }
    }
    out.replace("&nbsp;", " ")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&amp;", "&")
}

/// Collapses runs of spaces and blank lines.
fn normalize_whitespace(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut blank_lines = 0;
    for line in text.lines() {
        let line = line.split_whitespace().collect::<Vec<_>>().join(" ");
        if line.is_empty() {
            blank_lines += 1;
            if blank_lines > 1 {
                continue;
            }
        } else {
            blank_lines = 0;
        }
        out.push_str(&line);
        out.push('\n');
    }
    out.trim().to_owned()
}

pub fn truncate_chars(text: String, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((index, _)) => text[..index].to_owned(),
        None => text,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Cursor, Write};

    fn zip_with(files: &[(&str, &str)]) -> Vec<u8> {
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, content) in files {
            writer
                .start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            writer.write_all(content.as_bytes()).unwrap();
        }
        writer.finish().unwrap().into_inner()
    }

    #[test]
    fn docx_paragraphs_become_lines_and_entities_decode() {
        let doc = r#"<?xml version="1.0"?><w:document xmlns:w="w"><w:body>
            <w:p><w:r><w:t>Payment &amp; checkout</w:t></w:r></w:p>
            <w:p><w:r><w:t>تصمیم&#x200c;ها</w:t></w:r></w:p></w:body></w:document>"#;
        let bytes = zip_with(&[
            ("word/document.xml", doc),
            ("word/styles.xml", "<x>ignored</x>"),
        ]);
        let text =
            extract_zip_xml_from(Cursor::new(bytes), |n| n == "word/document.xml", &["p"]).unwrap();
        let extraction = Extraction::from_text(text);
        assert_eq!(extraction.status, ExtractionStatus::Extracted);
        assert_eq!(extraction.text, "Payment & checkout\nتصمیم\u{200c}ها");
    }

    #[test]
    fn pptx_slides_are_read_in_numeric_order() {
        let slide = |t: &str| {
            format!(r#"<p:sld xmlns:a="a" xmlns:p="p"><a:p><a:t>{t}</a:t></a:p></p:sld>"#)
        };
        let bytes = zip_with(&[
            ("ppt/slides/slide10.xml", &slide("ten")),
            ("ppt/slides/slide2.xml", &slide("two")),
        ]);
        let text = extract_zip_xml_from(
            Cursor::new(bytes),
            |n| n.starts_with("ppt/slides/slide") && n.ends_with(".xml"),
            &["p"],
        )
        .unwrap();
        assert_eq!(normalize_whitespace(&text), "two\n\nten");
    }

    #[test]
    fn text_files_html_and_unknown_formats() {
        let dir = std::env::temp_dir().join(format!("tp-doc-text-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let csv = dir.join("a.csv");
        std::fs::write(&csv, "name,score\nAli,  9\n").unwrap();
        let html = dir.join("a.html");
        std::fs::write(&html, "<html><style>x{}</style><body><p>Hello&nbsp;<b>team</b></p><script>bad()</script></body></html>").unwrap();
        let image = dir.join("a.webp");
        std::fs::write(&image, [0u8, 1, 2]).unwrap();
        let broken = dir.join("a.pdf");
        std::fs::write(&broken, b"not a pdf").unwrap();

        assert_eq!(extract_text(&csv, "csv").text, "name,score\nAli, 9");
        assert_eq!(extract_text(&html, "html").text, "Hello team");
        assert_eq!(
            extract_text(&image, "webp").status,
            ExtractionStatus::Unsupported
        );
        assert_eq!(
            extract_text(&broken, "pdf").status,
            ExtractionStatus::Failed
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn truncation_respects_char_boundaries() {
        assert_eq!(truncate_chars("سلام".to_owned(), 2), "سل");
        assert_eq!(truncate_chars("ab".to_owned(), 5), "ab");
    }

    #[test]
    fn delimited_text_honors_quotes_and_caps() {
        let (rows, truncated) = parse_delimited(
            "\u{feff}name,note\r\n\"Acme, Inc\",\"said \"\"hi\"\"\nthen left\"\r\nدرگاه,۲\n",
            ',',
        );
        assert!(!truncated);
        assert_eq!(
            rows,
            vec![
                vec!["name".to_owned(), "note".to_owned()],
                vec!["Acme, Inc".to_owned(), "said \"hi\"\nthen left".to_owned()],
                vec!["درگاه".to_owned(), "۲".to_owned()],
            ]
        );
        let many: String = (0..250).map(|n| format!("{n}\n")).collect();
        let (rows, truncated) = parse_delimited(&many, ',');
        assert_eq!((rows.len(), truncated), (SHEET_PREVIEW_ROWS, true));
        let long = format!("{}\n", "ب".repeat(300));
        let (rows, truncated) = parse_delimited(&long, ',');
        assert_eq!(rows[0][0].chars().count(), SHEET_PREVIEW_CELL_CHARS);
        assert!(truncated);
        assert_eq!(guess_delimiter("a;b;c\n1;2;3"), ';');
    }
}
