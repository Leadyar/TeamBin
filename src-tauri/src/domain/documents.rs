//! Document collector rules: item kinds, built-in categories, library naming,
//! folder invariants, and the keyword scoring used by the rule categorizer.

use std::path::{Component, Path, PathBuf};

use crate::error::AppError;

pub const KINDS: &[&str] = &["file", "link", "note", "decision"];
pub const DECISION_STATUSES: &[&str] = &[
    "proposed",
    "accepted",
    "rejected",
    "superseded",
    "deprecated",
];
pub const LINK_TARGETS: &[&str] = &["task", "person", "team", "jira_issue", "meeting"];

/// Sections a root document folder belongs to (ADR 0012).
pub const FOLDER_SECTION_SUBJECT: &str = "subject";
pub const FOLDER_SECTION_THIRD_PARTY: &str = "third_party";
pub const FOLDER_SECTIONS: &[&str] = &[FOLDER_SECTION_SUBJECT, FOLDER_SECTION_THIRD_PARTY];
/// Library folder that holds each section's folders.
pub const SUBJECTS_ROOT: &str = "Subjects";
pub const THIRD_PARTY_ROOT: &str = "Third-Party Services";

/// Longest extracted text kept per item (characters).
pub const MAX_EXTRACTED_CHARS: usize = 300_000;
/// Files above this size are indexed by name only.
pub const MAX_EXTRACT_BYTES: u64 = 64 * 1024 * 1024;
/// Text the categorizer reads from the start of a document.
pub const CATEGORIZE_TEXT_CHARS: usize = 4_000;

pub struct DefaultCategory {
    pub slug: &'static str,
    pub folder_name: &'static str,
    pub keywords: &'static str,
    pub extensions: &'static str,
    pub is_fallback: bool,
}

/// Categories every workspace starts with. Keywords cover English and Persian.
pub const DEFAULT_CATEGORIES: &[DefaultCategory] = &[
    DefaultCategory {
        slug: "architecture",
        folder_name: "01-Architecture-and-Decisions",
        keywords: "architecture, adr, decision, decisions, rfc, system design, design doc, diagram, infrastructure, infra, tech stack, معماری, تصمیم, تصمیمات, طراحی سیستم, زیرساخت",
        extensions: "drawio, puml, mmd",
        is_fallback: false,
    },
    DefaultCategory {
        slug: "specs",
        folder_name: "02-Specs-and-Requirements",
        keywords: "spec, specs, specification, requirement, requirements, prd, brd, user story, stories, feature, scope, api, contract, نیازمندی, نیازمندی‌ها, مشخصات, سند, داکیومنت",
        extensions: "",
        is_fallback: false,
    },
    DefaultCategory {
        slug: "processes",
        folder_name: "03-Processes-and-Runbooks",
        keywords: "process, runbook, playbook, guide, how to, howto, procedure, checklist, deploy, deployment, release, incident, postmortem, sop, فرآیند, فرایند, راهنما, دستورالعمل, روال, استقرار",
        extensions: "",
        is_fallback: false,
    },
    DefaultCategory {
        slug: "meetings",
        folder_name: "04-Meetings-and-Notes",
        keywords: "meeting, meetings, minutes, notes, retro, retrospective, standup, agenda, 1on1, one on one, planning, جلسه, صورتجلسه, یادداشت, رترو",
        extensions: "",
        is_fallback: false,
    },
    DefaultCategory {
        slug: "reports",
        folder_name: "05-Reports-and-Data",
        keywords: "report, reports, kpi, metrics, analysis, dashboard, sprint, budget, estimate, estimation, statistics, گزارش, تحلیل, آمار, بودجه, تخمین",
        extensions: "xls, xlsx, xlsm, ods, csv, tsv",
        is_fallback: false,
    },
    DefaultCategory {
        slug: "team",
        folder_name: "06-Team-and-People",
        keywords: "team, hiring, interview, onboarding, performance, okr, people, resume, cv, career, feedback, تیم, استخدام, مصاحبه, ارزیابی, آنبوردینگ, رزومه",
        extensions: "",
        is_fallback: false,
    },
    DefaultCategory {
        slug: "media",
        folder_name: "07-Design-and-Media",
        keywords: "ui, ux, mockup, wireframe, figma, screenshot, logo, image, design system, تصویر, طرح, لوگو",
        extensions: "jpg, jpeg, png, gif, webp, svg, heic, bmp, tif, tiff, mp4, mov, webm, fig, sketch, psd",
        is_fallback: false,
    },
    DefaultCategory {
        slug: "links",
        folder_name: "08-Links",
        keywords: "",
        extensions: "url, webloc",
        is_fallback: false,
    },
    DefaultCategory {
        slug: "unsorted",
        folder_name: "99-Unsorted",
        keywords: "",
        extensions: "",
        is_fallback: true,
    },
];

pub fn validate_kind(kind: &str) -> Result<(), AppError> {
    if KINDS.contains(&kind) {
        Ok(())
    } else {
        Err(AppError::InvalidInput(format!(
            "unsupported document kind: {kind}"
        )))
    }
}

pub fn validate_decision_status(status: Option<String>) -> Result<String, AppError> {
    let status = status
        .map(|value| value.trim().to_lowercase())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "proposed".to_owned());
    if DECISION_STATUSES.contains(&status.as_str()) {
        Ok(status)
    } else {
        Err(AppError::InvalidInput(format!(
            "unsupported decision status: {status}"
        )))
    }
}

pub fn validate_link_target(target_type: &str) -> Result<(), AppError> {
    if LINK_TARGETS.contains(&target_type) {
        Ok(())
    } else {
        Err(AppError::InvalidInput(format!(
            "unsupported link target: {target_type}"
        )))
    }
}

/// Lower-cased, trimmed, de-duplicated tags (at most 40 characters each).
pub fn normalize_tags(tags: Vec<String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for tag in tags {
        let tag: String = tag
            .trim()
            .trim_start_matches('#')
            .to_lowercase()
            .chars()
            .take(40)
            .collect();
        let tag = tag.trim().to_owned();
        if !tag.is_empty() && !out.contains(&tag) {
            out.push(tag);
        }
    }
    out
}

/// Lower-case extension without the dot, or None.
pub fn extension_of(name: &str) -> Option<String> {
    Path::new(name)
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_lowercase())
        .filter(|ext| !ext.is_empty())
}

pub fn mime_for_extension(ext: &str) -> &'static str {
    match ext {
        "pdf" => "application/pdf",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xls" => "application/vnd.ms-excel",
        "xlsx" | "xlsm" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "ppt" => "application/vnd.ms-powerpoint",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "odt" => "application/vnd.oasis.opendocument.text",
        "ods" => "application/vnd.oasis.opendocument.spreadsheet",
        "odp" => "application/vnd.oasis.opendocument.presentation",
        "csv" => "text/csv",
        "tsv" => "text/tab-separated-values",
        "txt" | "log" => "text/plain",
        "md" | "markdown" => "text/markdown",
        "json" => "application/json",
        "xml" => "application/xml",
        "yaml" | "yml" => "application/yaml",
        "html" | "htm" => "text/html",
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "heic" => "image/heic",
        "tif" | "tiff" => "image/tiff",
        "mp4" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "zip" => "application/zip",
        _ => "application/octet-stream",
    }
}

/// Characters not allowed in file names on Windows, macOS, or Linux.
fn is_forbidden_name_char(c: char) -> bool {
    matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control()
}

/// A file or folder name that is safe on every desktop platform.
pub fn sanitize_name(raw: &str, fallback: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| if is_forbidden_name_char(c) { '-' } else { c })
        .collect();
    let cleaned = cleaned.trim().trim_matches('.').trim().to_owned();
    let mut cleaned: String = cleaned.chars().take(120).collect();
    let reserved = ["con", "prn", "aux", "nul", "com1", "lpt1"];
    if cleaned.is_empty() || reserved.contains(&cleaned.to_lowercase().as_str()) {
        cleaned = fallback.to_owned();
    }
    cleaned
}

/// Normalizes a user subfolder like `Payments / v2` into `Payments/v2`,
/// sanitizing each segment and dropping `.` and `..`.
pub fn sanitize_subfolder(raw: &str) -> String {
    raw.split(['/', '\\'])
        .map(str::trim)
        .filter(|segment| !segment.is_empty() && *segment != "." && *segment != "..")
        .map(|segment| sanitize_name(segment, "folder"))
        .take(8)
        .collect::<Vec<_>>()
        .join("/")
}

/// Library-relative path for an item: `<category folder>/<subfolder>/<file name>`.
pub fn library_relative_path(category_folder: &str, subfolder: &str, file_name: &str) -> String {
    let mut parts = vec![category_folder.to_owned()];
    let subfolder = sanitize_subfolder(subfolder);
    if !subfolder.is_empty() {
        parts.push(subfolder);
    }
    parts.push(file_name.to_owned());
    parts.join("/")
}

pub fn validate_folder_section(section: &str) -> Result<(), AppError> {
    if FOLDER_SECTIONS.contains(&section) {
        Ok(())
    } else {
        Err(AppError::InvalidInput(format!(
            "unknown document folder section: {section}"
        )))
    }
}

/// Library folder of a section: `Subjects` or `Third-Party Services`.
pub fn section_root(section: &str) -> &'static str {
    if section == FOLDER_SECTION_THIRD_PARTY {
        THIRD_PARTY_ROOT
    } else {
        SUBJECTS_ROOT
    }
}

/// Library-relative folder of an item inside a document folder:
/// `<section root>/<folder names from the root down>/<subfolder>`.
/// `chain` holds on-disk folder names, which are sanitized again here.
pub fn folder_relative_dir(section: &str, chain: &[&str], subfolder: &str) -> String {
    let mut parts = vec![section_root(section).to_owned()];
    parts.extend(chain.iter().map(|name| sanitize_name(name, "folder")));
    let subfolder = sanitize_subfolder(subfolder);
    if !subfolder.is_empty() {
        parts.push(subfolder);
    }
    parts.join("/")
}

/// On-disk name for a folder titled `title`, numbered `name (2)`, `name (3)`,
/// ... when a sibling already uses it. `taken` holds the siblings' names.
pub fn unique_folder_name(title: &str, taken: &[&str]) -> String {
    let base = sanitize_name(title, "folder");
    let free = |candidate: &str| !taken.iter().any(|t| t.eq_ignore_ascii_case(candidate));
    if free(&base) {
        return base;
    }
    (2..)
        .map(|n| format!("{base} ({n})"))
        .find(|candidate| free(candidate))
        .unwrap_or(base)
}

/// Joins a library-relative path onto the library root, refusing anything that
/// would leave the library.
pub fn resolve_in_library(root: &Path, relative: &str) -> Result<PathBuf, AppError> {
    let relative_path = Path::new(relative);
    if relative.is_empty()
        || relative_path
            .components()
            .any(|component| !matches!(component, Component::Normal(_)))
    {
        return Err(AppError::Path(format!("unsafe library path: {relative}")));
    }
    Ok(root.join(relative_path))
}

/// `name.ext`, `name (2).ext`, `name (3).ext`, ...
pub fn numbered_file_name(file_name: &str, n: u32) -> String {
    if n <= 1 {
        return file_name.to_owned();
    }
    let path = Path::new(file_name);
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(file_name);
    match path.extension().and_then(|e| e.to_str()) {
        Some(ext) if !stem.is_empty() => format!("{stem} ({n}).{ext}"),
        _ => format!("{file_name} ({n})"),
    }
}

/// File name of the Markdown copy for a link, note, or decision.
pub fn markdown_file_name(kind: &str, title: &str, decision_number: Option<i64>) -> String {
    let base = sanitize_name(title, kind);
    match (kind, decision_number) {
        ("decision", Some(n)) => format!("ADR-{n:04} {base}.md"),
        _ => format!("{base}.md"),
    }
}

/// A library inside a source, or a source inside the library, would make scans
/// read their own output.
pub fn folders_overlap(a: &Path, b: &Path) -> bool {
    a.starts_with(b) || b.starts_with(a)
}

pub fn validate_absolute_folder(raw: &str) -> Result<PathBuf, AppError> {
    let trimmed = raw.trim();
    let path = PathBuf::from(trimmed);
    if trimmed.is_empty() || !path.is_absolute() {
        return Err(AppError::invalid("errors.invalid.documentFolder"));
    }
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(AppError::invalid("errors.invalid.documentFolder"));
    }
    Ok(path)
}

// ---------------------------------------------------------------------------
// Keyword scoring
// ---------------------------------------------------------------------------

/// Lower-case word tokens. Persian text is normalized (Arabic yeh/kaf to the
/// Persian forms, zero-width non-joiners removed) so `صورت‌جلسه` matches
/// `صورتجلسه`. Camel case and separators split words: `SprintReport_v2` gives
/// `sprint report v2`.
pub fn tokenize(text: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut prev_lower = false;
    for c in text.chars() {
        let c = match c {
            'ي' => 'ی',
            'ك' => 'ک',
            '\u{200c}' | '\u{200d}' => continue,
            other => other,
        };
        if c.is_alphanumeric() {
            if c.is_uppercase() && prev_lower && !current.is_empty() {
                tokens.push(std::mem::take(&mut current));
            }
            prev_lower = c.is_lowercase();
            current.extend(c.to_lowercase());
        } else {
            prev_lower = false;
            if !current.is_empty() {
                tokens.push(std::mem::take(&mut current));
            }
        }
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    tokens
}

pub fn split_list(raw: &str) -> Vec<String> {
    raw.split([',', '،', '\n'])
        .map(|item| item.trim().trim_start_matches('.').to_lowercase())
        .filter(|item| !item.is_empty())
        .collect()
}

fn contains_sequence(haystack: &[String], needle: &[String]) -> bool {
    !needle.is_empty()
        && haystack.len() >= needle.len()
        && haystack
            .windows(needle.len())
            .any(|window| window == needle)
}

/// What the rule categorizer knows about one category.
#[derive(Debug, Clone)]
pub struct CategoryRule {
    pub id: String,
    pub slug: String,
    pub keywords: Vec<String>,
    pub extensions: Vec<String>,
    pub is_fallback: bool,
}

/// What the categorizer sees about one item.
#[derive(Debug, Clone, Default)]
pub struct CategorizeSubject {
    pub kind: String,
    pub title: String,
    /// Path of the file inside its source folder (folder names carry meaning).
    pub relative_path: Option<String>,
    pub extension: Option<String>,
    /// Beginning of the extracted text or body.
    pub text_head: String,
}

/// Score of a match in the path or title. A score of at least
/// [`CONFIDENT_SCORE`] is placed without review.
pub const CONFIDENT_SCORE: u32 = 3;

/// Points a category earns for `subject`: folder and file names weigh most,
/// then the extension, then words in the text.
pub fn score_category(rule: &CategoryRule, subject: &CategorizeSubject) -> u32 {
    let mut name_tokens = tokenize(&subject.title);
    if let Some(path) = &subject.relative_path {
        name_tokens.extend(tokenize(path));
    }
    let text_tokens = tokenize(&subject.text_head);
    let mut score = 0;
    let mut text_hits = 0;
    for keyword in &rule.keywords {
        let needle = tokenize(keyword);
        if contains_sequence(&name_tokens, &needle) {
            score += 3;
        } else if text_hits < 3 && contains_sequence(&text_tokens, &needle) {
            text_hits += 1;
            score += 1;
        }
    }
    if let Some(ext) = &subject.extension {
        if rule.extensions.iter().any(|e| e == ext) {
            score += 2;
        }
    }
    score
}

/// The best category for `subject` and its score; links default to the
/// `links` category, everything unplaced goes to the fallback.
pub fn best_category<'a>(
    rules: &'a [CategoryRule],
    subject: &CategorizeSubject,
) -> Option<(&'a CategoryRule, u32)> {
    let mut best: Option<(&CategoryRule, u32)> = None;
    for rule in rules.iter().filter(|rule| !rule.is_fallback) {
        let mut score = score_category(rule, subject);
        if subject.kind == "link" && rule.slug == "links" {
            score += 2;
        }
        if subject.kind == "decision" && rule.slug == "architecture" {
            score += 3;
        }
        if score > 0 && best.is_none_or(|(_, s)| score > s) {
            best = Some((rule, score));
        }
    }
    if best.is_some_and(|(_, score)| score >= 2) {
        return best;
    }
    rules
        .iter()
        .find(|rule| rule.is_fallback)
        .map(|rule| (rule, 0))
        .or(best)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rules() -> Vec<CategoryRule> {
        DEFAULT_CATEGORIES
            .iter()
            .map(|c| CategoryRule {
                id: c.slug.to_owned(),
                slug: c.slug.to_owned(),
                keywords: split_list(c.keywords),
                extensions: split_list(c.extensions),
                is_fallback: c.is_fallback,
            })
            .collect()
    }

    fn subject(title: &str, path: &str, ext: &str, text: &str) -> CategorizeSubject {
        CategorizeSubject {
            kind: "file".into(),
            title: title.into(),
            relative_path: Some(path.into()),
            extension: Some(ext.into()),
            text_head: text.into(),
        }
    }

    #[test]
    fn tokenize_splits_camel_case_and_normalizes_persian() {
        assert_eq!(
            tokenize("SprintReport_v2.xlsx"),
            ["sprint", "report", "v2", "xlsx"]
        );
        assert_eq!(tokenize("صورت\u{200c}جلسه"), ["صورتجلسه"]);
        assert_eq!(tokenize("تصميم"), ["تصمیم"]);
    }

    #[test]
    fn keywords_match_whole_words_only() {
        let rules = rules();
        // "ui" must not match inside "build".
        let s = subject("build notes", "misc/build notes.txt", "txt", "");
        let (rule, _) = best_category(&rules, &s).unwrap();
        assert_eq!(rule.slug, "meetings");
    }

    #[test]
    fn folder_names_extensions_and_text_choose_categories() {
        let rules = rules();
        let cases = [
            (subject("q3", "Reports/q3.xlsx", "xlsx", ""), "reports"),
            (subject("photo", "misc/photo.webp", "webp", ""), "media"),
            (
                subject("payment", "ADR/payment.md", "md", ""),
                "architecture",
            ),
            (
                subject("x", "x.docx", "docx", "Meeting minutes and agenda"),
                "meetings",
            ),
            (
                subject("قرارداد", "سند نیازمندی/قرارداد.pdf", "pdf", ""),
                "specs",
            ),
            (subject("random", "random.bin", "bin", ""), "unsorted"),
        ];
        for (s, expected) in cases {
            let (rule, _) = best_category(&rules, &s).unwrap();
            assert_eq!(rule.slug, expected, "{:?}", s.relative_path);
        }
    }

    #[test]
    fn decisions_and_links_get_their_default_categories() {
        let rules = rules();
        let decision = CategorizeSubject {
            kind: "decision".into(),
            title: "Use Postgres".into(),
            ..Default::default()
        };
        assert_eq!(
            best_category(&rules, &decision).unwrap().0.slug,
            "architecture"
        );
        let link = CategorizeSubject {
            kind: "link".into(),
            title: "Grafana".into(),
            ..Default::default()
        };
        assert_eq!(best_category(&rules, &link).unwrap().0.slug, "links");
    }

    #[test]
    fn names_and_paths_are_sanitized_and_stay_inside_the_library() {
        assert_eq!(sanitize_name("a/b:c?.pdf", "file"), "a-b-c-.pdf");
        assert_eq!(sanitize_name("  ..  ", "file"), "file");
        assert_eq!(sanitize_name("CON", "file"), "file");
        assert_eq!(sanitize_subfolder(" Payments / ../v2/ "), "Payments/v2");
        assert_eq!(
            library_relative_path("05-Reports", "", "a.csv"),
            "05-Reports/a.csv"
        );
        assert_eq!(numbered_file_name("spec.pdf", 2), "spec (2).pdf");
        assert_eq!(numbered_file_name("README", 3), "README (3)");
        assert_eq!(
            markdown_file_name("decision", "Use: SQLite", Some(7)),
            "ADR-0007 Use- SQLite.md"
        );
        let root = Path::new("/lib");
        assert!(resolve_in_library(root, "a/b.pdf").is_ok());
        assert!(resolve_in_library(root, "../b.pdf").is_err());
        assert!(resolve_in_library(root, "/etc/passwd").is_err());
    }

    #[test]
    fn overlapping_folders_are_detected() {
        assert!(folders_overlap(
            Path::new("/a/docs"),
            Path::new("/a/docs/library")
        ));
        assert!(folders_overlap(
            Path::new("/a/docs/library"),
            Path::new("/a/docs")
        ));
        assert!(!folders_overlap(
            Path::new("/a/docs"),
            Path::new("/a/docs-library")
        ));
    }

    #[test]
    fn tags_are_normalized() {
        assert_eq!(
            normalize_tags(vec![
                " #API ".into(),
                "api".into(),
                "".into(),
                "Infra".into()
            ]),
            ["api", "infra"]
        );
    }

    #[test]
    fn folder_dirs_keep_persian_titles_and_drop_forbidden_characters() {
        assert_eq!(
            folder_relative_dir("subject", &["پرداخت آنلاین", "نسخه ۲"], ""),
            "Subjects/پرداخت آنلاین/نسخه ۲"
        );
        assert_eq!(
            folder_relative_dir("third_party", &["Acme: Inc?", "Payments/API"], "v1 / docs"),
            "Third-Party Services/Acme- Inc-/Payments-API/v1/docs"
        );
        assert_eq!(
            folder_relative_dir("subject", &[".."], ""),
            "Subjects/folder"
        );
    }

    #[test]
    fn folder_names_are_numbered_among_siblings() {
        assert_eq!(unique_folder_name("درگاه بانک", &[]), "درگاه بانک");
        assert_eq!(unique_folder_name("Vendor", &["vendor"]), "Vendor (2)");
        assert_eq!(
            unique_folder_name("Vendor", &["Vendor", "Vendor (2)"]),
            "Vendor (3)"
        );
        assert_eq!(unique_folder_name("a|b", &[]), "a-b");
        assert!(validate_folder_section("third_party").is_ok());
        assert!(validate_folder_section("other").is_err());
        assert!(LINK_TARGETS.contains(&"meeting"));
    }
}
