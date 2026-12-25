//! Backend access to the UI translation catalogs.
//!
//! The Rust side renders a few strings the frontend cannot (OS notifications and
//! alarms that fire while the WebView is closed). It reads the same catalogs as
//! the frontend (`src/locales/{en,fa}.json`), compiled into the binary, so there
//! is a single source of truth for every user-visible string.
//!
//! Supported message syntax (a subset of i18next): `{{name}}`,
//! `{{name, number(...)}}` (digits localized for Persian), and `_one` / `_other`
//! plural keys selected by a `count` parameter.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{OnceLock, RwLock};

use serde_json::Value;

pub const DEFAULT_LOCALE: &str = "en";
pub const SUPPORTED_LOCALES: &[&str] = &["en", "fa"];

static CATALOGS: OnceLock<HashMap<&'static str, Value>> = OnceLock::new();
static CURRENT_LOCALE: RwLock<Option<String>> = RwLock::new(None);

fn catalogs() -> &'static HashMap<&'static str, Value> {
    CATALOGS.get_or_init(|| {
        let mut map = HashMap::new();
        map.insert(
            "en",
            serde_json::from_str(include_str!("../../../src/locales/en.json"))
                .expect("src/locales/en.json is valid JSON"),
        );
        map.insert(
            "fa",
            serde_json::from_str(include_str!("../../../src/locales/fa.json"))
                .expect("src/locales/fa.json is valid JSON"),
        );
        map
    })
}

/// Normalizes a locale tag to a supported locale (`fa-IR` -> `fa`, unknown -> `en`).
pub fn normalize_locale(locale: &str) -> &'static str {
    let lang = locale
        .split(['-', '_'])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    SUPPORTED_LOCALES
        .iter()
        .copied()
        .find(|l| *l == lang)
        .unwrap_or(DEFAULT_LOCALE)
}

/// The device's UI locale as last reported by the frontend.
pub fn current_locale() -> &'static str {
    let guard = CURRENT_LOCALE.read().unwrap_or_else(|e| e.into_inner());
    normalize_locale(guard.as_deref().unwrap_or(DEFAULT_LOCALE))
}

pub fn set_current_locale(locale: &str) {
    let mut guard = CURRENT_LOCALE.write().unwrap_or_else(|e| e.into_inner());
    *guard = Some(normalize_locale(locale).to_owned());
}

fn settings_path(data_dir: &Path) -> PathBuf {
    data_dir.join("ui-settings.json")
}

/// Loads the persisted device locale (a device preference: not synced, not backed up).
pub fn load_persisted_locale(data_dir: &Path) {
    let locale = std::fs::read_to_string(settings_path(data_dir))
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|v| v.get("locale").and_then(Value::as_str).map(str::to_owned));
    if let Some(locale) = locale {
        set_current_locale(&locale);
    }
}

pub fn persist_locale(data_dir: &Path, locale: &str) -> std::io::Result<()> {
    let body = serde_json::json!({ "locale": normalize_locale(locale) }).to_string();
    std::fs::write(settings_path(data_dir), body)
}

fn lookup<'a>(catalog: &'a Value, key: &str) -> Option<&'a Value> {
    key.split('.')
        .try_fold(catalog, |node, part| node.get(part))
}

/// CLDR plural category ("one" or "other") for English and Persian.
fn plural_category(locale: &str, count: f64) -> &'static str {
    let one = match locale {
        // Persian: one for i = 0 or n = 1.
        "fa" => count.trunc() == 0.0 || count == 1.0,
        _ => count == 1.0,
    };
    if one {
        "one"
    } else {
        "other"
    }
}

fn localize_digits(locale: &str, text: &str) -> String {
    if locale != "fa" {
        return text.to_owned();
    }
    text.chars()
        .map(|c| match c.to_digit(10) {
            Some(d) => char::from_u32(0x06F0 + d).unwrap_or(c),
            None => c,
        })
        .collect()
}

fn interpolate(locale: &str, template: &str, params: &[(&str, String)]) -> String {
    let mut out = String::with_capacity(template.len());
    let mut rest = template;
    while let Some(start) = rest.find("{{") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 2..];
        let Some(end) = after.find("}}") else {
            out.push_str(&rest[start..]);
            return out;
        };
        let inner = &after[..end];
        let (name, format) = match inner.split_once(',') {
            Some((n, f)) => (n.trim(), Some(f.trim())),
            None => (inner.trim(), None),
        };
        match params.iter().find(|(k, _)| *k == name) {
            Some((_, value)) if format.is_some_and(|f| f.starts_with("number")) => {
                out.push_str(&localize_digits(locale, value))
            }
            Some((_, value)) => out.push_str(value),
            None => out.push_str(&rest[start..start + 2 + end + 2]),
        }
        rest = &after[end + 2..];
    }
    out.push_str(rest);
    out
}

/// Translates `key` for `locale`, falling back to English and then to the key itself.
pub fn translate(locale: &str, key: &str, params: &[(&str, String)]) -> String {
    let locale = normalize_locale(locale);
    let count = params
        .iter()
        .find(|(k, _)| *k == "count")
        .and_then(|(_, v)| v.parse::<f64>().ok());
    for candidate in [locale, DEFAULT_LOCALE] {
        let Some(catalog) = catalogs().get(candidate) else {
            continue;
        };
        let value = count
            .and_then(|n| lookup(catalog, &format!("{key}_{}", plural_category(candidate, n))))
            .or_else(|| count.and_then(|_| lookup(catalog, &format!("{key}_other"))))
            .or_else(|| lookup(catalog, key));
        if let Some(Value::String(template)) = value {
            return interpolate(candidate, template, params);
        }
    }
    key.to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn translates_with_params_digits_plurals_and_fallbacks() {
        assert_eq!(
            translate(
                "en",
                "notifications.messages.meetingStartsIn",
                &[("minutes", "10".into())]
            ),
            "Starts in 10 min"
        );
        let fa = translate(
            "fa-IR",
            "notifications.messages.meetingStartsIn",
            &[("minutes", "10".into())],
        );
        assert!(fa.starts_with("۱۰ "), "{fa}");
        assert_eq!(
            translate("en", "today.meetingsCount", &[("count", "1".into())]),
            "1 meeting"
        );
        assert_eq!(
            translate("en", "today.meetingsCount", &[("count", "3".into())]),
            "3 meetings"
        );
        assert_eq!(
            translate("de", "badges.execution.completed", &[]),
            translate("en", "badges.execution.completed", &[])
        );
        assert_eq!(translate("en", "no.such.key", &[]), "no.such.key");
    }

    #[test]
    fn normalizes_locale_tags() {
        assert_eq!(normalize_locale("fa-IR"), "fa");
        assert_eq!(normalize_locale("EN_us"), "en");
        assert_eq!(normalize_locale("xx"), "en");
    }
}
