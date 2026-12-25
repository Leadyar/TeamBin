//! Categorizer interface for the document collector.
//!
//! [`RuleCategorizer`] is the built-in implementation (keywords, folder names,
//! extensions). An AI categorizer implements the same trait later; until then
//! an external agent can categorize through the manifest export and import in
//! [`super::export`].

use futures::future::BoxFuture;

use crate::domain::documents::{best_category, CategorizeSubject, CategoryRule, CONFIDENT_SCORE};

/// Where a category assignment came from (stored in `category_source`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CategorySource {
    Rule,
    Manual,
    Ai,
}

impl CategorySource {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Rule => "rule",
            Self::Manual => "manual",
            Self::Ai => "ai",
        }
    }
}

#[derive(Debug, Clone)]
pub struct CategorySuggestion {
    pub category_id: String,
    /// The suggestion is uncertain and belongs in the review queue.
    pub needs_review: bool,
    pub source: CategorySource,
}

pub trait DocumentCategorizer: Send + Sync {
    /// Suggests a category for `subject` among `categories`, or None to leave
    /// the item uncategorized.
    fn suggest<'a>(
        &'a self,
        subject: &'a CategorizeSubject,
        categories: &'a [CategoryRule],
    ) -> BoxFuture<'a, Option<CategorySuggestion>>;
}

/// Keyword and file-type rules stored on each category.
pub struct RuleCategorizer;

impl DocumentCategorizer for RuleCategorizer {
    fn suggest<'a>(
        &'a self,
        subject: &'a CategorizeSubject,
        categories: &'a [CategoryRule],
    ) -> BoxFuture<'a, Option<CategorySuggestion>> {
        Box::pin(async move {
            best_category(categories, subject).map(|(rule, score)| CategorySuggestion {
                category_id: rule.id.clone(),
                needs_review: rule.is_fallback || score < CONFIDENT_SCORE,
                source: CategorySource::Rule,
            })
        })
    }
}
