use serde::Serialize;
use thiserror::Error;
use uuid::Uuid;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("database error: {0}")]
    Database(#[from] sqlx::Error),
    #[error("database migration error: {0}")]
    Migration(String),
    #[error("application path error: {0}")]
    Path(String),
    #[error("invalid input: {0}")]
    InvalidInput(String),
    #[error("invalid task transition: {0}")]
    InvalidTransition(String),
    #[error("Jira integration error: {0}")]
    Integration(String),
    #[error("credential store error")]
    Credential,
    #[allow(dead_code)]
    #[error("service unavailable: {0}")]
    Unavailable(String),
    /// User-facing error carrying a catalog key (`errors.*` in src/locales)
    /// so the frontend can show it in the UI language.
    #[error("{}", .0.english())]
    Localized(LocalizedError),
}

#[derive(Debug)]
pub struct LocalizedError {
    pub code: &'static str,
    pub key: &'static str,
    pub params: Vec<(&'static str, String)>,
}

impl LocalizedError {
    /// English rendering for logs and for callers that need plain text.
    pub fn english(&self) -> String {
        self.render(crate::infrastructure::i18n::DEFAULT_LOCALE)
    }

    /// Renders the message in `locale`, translating `entity` / `field` labels and
    /// appending a record `id` so logs stay traceable.
    pub fn render(&self, locale: &str) -> String {
        use crate::infrastructure::i18n::translate;
        let params: Vec<(&str, String)> = self
            .params
            .iter()
            .map(|(name, value)| match *name {
                "entity" => (
                    *name,
                    translate(locale, &format!("errors.entities.{value}"), &[]),
                ),
                "field" => (
                    *name,
                    translate(locale, &format!("errors.fields.{value}"), &[]),
                ),
                _ => (*name, value.clone()),
            })
            .collect();
        let message = translate(locale, self.key, &params);
        match self.params.iter().find(|(name, _)| *name == "id") {
            Some((_, id)) => format!("{message} [{id}]"),
            None => message,
        }
    }
}

/// Catalog-key form of a human field or entity label ("Jira connection name" -> "jiraConnectionName").
fn label_key(label: &str) -> String {
    let mut out = String::new();
    for (i, word) in label
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| !w.is_empty())
        .enumerate()
    {
        let lower = word.to_ascii_lowercase();
        if i == 0 {
            out.push_str(&lower);
        } else {
            let mut chars = lower.chars();
            if let Some(first) = chars.next() {
                out.push(first.to_ascii_uppercase());
                out.push_str(chars.as_str());
            }
        }
    }
    out
}

impl AppError {
    /// A record the user referred to no longer exists. `entity` is a catalog key
    /// under `errors.entities` (for example "task"); `id` is kept for logs.
    pub fn not_found(entity: &str, id: impl std::fmt::Display) -> Self {
        Self::Localized(LocalizedError {
            code: "not_found",
            key: "errors.notFound",
            params: vec![("entity", label_key(entity)), ("id", id.to_string())],
        })
    }

    /// A required field was empty. `field` is a human label mapped to `errors.fields`.
    pub fn required(field: &str) -> Self {
        Self::Localized(LocalizedError {
            code: "validation",
            key: "errors.required",
            params: vec![("field", label_key(field))],
        })
    }

    /// A validation failure with its own message under `errors.invalid`.
    pub fn invalid(key: &'static str) -> Self {
        Self::Localized(LocalizedError {
            code: "validation",
            key,
            params: Vec::new(),
        })
    }
}

impl From<sqlx::migrate::MigrateError> for AppError {
    fn from(error: sqlx::migrate::MigrateError) -> Self {
        Self::Migration(error.to_string())
    }
}

impl AppError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Database(_) => "database",
            Self::Migration(_) => "migration",
            Self::Path(_) => "path",
            Self::InvalidInput(_) => "validation",
            Self::InvalidTransition(_) => "conflict",
            Self::Integration(_) => "integration",
            Self::Credential => "credential",
            Self::Unavailable(_) => "unavailable",
            Self::Localized(e) => e.code,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SerializedAppError {
    code: &'static str,
    /// English text for logs and as a fallback.
    message: String,
    /// Catalog key for the UI (`errors.*`), when the error is user-facing.
    #[serde(skip_serializing_if = "Option::is_none")]
    message_key: Option<&'static str>,
    #[serde(skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    params: std::collections::BTreeMap<&'static str, String>,
    correlation_id: String,
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        let correlation_id = Uuid::new_v4().to_string();
        eprintln!(
            "[AppError] correlation_id={} code={} message={}",
            correlation_id,
            self.code(),
            self
        );
        let (message_key, params) = match self {
            Self::Localized(e) => (Some(e.key), e.params.iter().cloned().collect()),
            _ => (None, Default::default()),
        };
        let payload = SerializedAppError {
            code: self.code(),
            message: self.to_string(),
            message_key,
            params,
            correlation_id,
        };
        payload.serialize(serializer)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn localized_errors_render_from_catalog_and_serialize_their_key() {
        let err = AppError::not_found("Jira connection", "c-1");
        assert_eq!(
            err.to_string(),
            "This Jira connection no longer exists. It may have been deleted. [c-1]"
        );
        let AppError::Localized(inner) = &err else {
            panic!("expected a localized error")
        };
        assert!(inner.render("fa").contains("اتصال Jira"));
        let json = serde_json::to_value(&err).unwrap();
        assert_eq!(json["code"], "not_found");
        assert_eq!(json["messageKey"], "errors.notFound");
        assert_eq!(json["params"]["entity"], "jiraConnection");

        assert_eq!(
            AppError::required("team name").to_string(),
            "Team name is required."
        );
        let plain = serde_json::to_value(AppError::Unavailable("boom".into())).unwrap();
        assert!(plain.get("messageKey").is_none());
    }

    /// Every key Rust can emit must exist in both catalogs.
    #[test]
    fn every_backend_error_key_exists_in_all_catalogs() {
        let mut keys: Vec<String> = Vec::new();
        fn walk(dir: &std::path::Path, out: &mut Vec<String>) {
            for entry in std::fs::read_dir(dir).unwrap().flatten() {
                let path = entry.path();
                if path.is_dir() {
                    walk(&path, out);
                } else if path.extension().is_some_and(|e| e == "rs")
                    && path.file_name().is_some_and(|n| n != "error.rs")
                {
                    out.push(std::fs::read_to_string(path).unwrap());
                }
            }
        }
        let mut sources = Vec::new();
        walk(
            std::path::Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/src")),
            &mut sources,
        );
        let all = sources.join("\n");
        for cap in all.split("\"errors.").skip(1) {
            let key: String = cap
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric() || *c == '.')
                .collect();
            if !key.is_empty() && !key.ends_with('.') {
                keys.push(format!("errors.{key}"));
            }
        }
        for cap in all.split("not_found(\"").skip(1) {
            let label: String = cap.chars().take_while(|c| *c != '"').collect();
            keys.push(format!("errors.entities.{}", label_key(&label)));
        }
        for cap in all.split("required(").skip(1) {
            if let Some(rest) = cap.strip_prefix('"') {
                let label: String = rest.chars().take_while(|c| *c != '"').collect();
                keys.push(format!("errors.fields.{}", label_key(&label)));
            }
        }
        keys.sort();
        keys.dedup();
        assert!(keys.len() > 40, "scanner found {} keys", keys.len());
        for locale in ["en", "fa"] {
            for key in &keys {
                let rendered = crate::infrastructure::i18n::translate(locale, key, &[]);
                assert_ne!(&rendered, key, "{locale} catalog is missing {key}");
            }
        }
    }
}
