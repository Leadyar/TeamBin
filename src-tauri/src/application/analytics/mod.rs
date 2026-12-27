//! Explainable analytics: KPIs, the personal report, team effectiveness, and
//! report snapshots. Every metric must trace back to its source records.

// Shared foundation for the personal and weekly reports: one scoped data load,
// task lifecycles from status history, and canonical metric definitions.
// Both reports use them. The dataset rows mirror whole tables, so some
// columns and helpers (`ReviewSummary`, `tasks_for_person`) are not read yet.
#[allow(dead_code)]
pub mod dataset;
#[allow(dead_code)]
pub mod metrics;
#[allow(dead_code)]
pub mod timeline;

mod blockers;
mod breakdown;
mod flow;
mod kpi;
mod personal;
mod report;
mod saved;
mod scorecard;
mod settings;
mod team;
mod weekly;
mod working_time;

pub use kpi::{
    kpi_definition_create, kpi_definition_list, kpi_snapshot_generate, kpi_snapshot_list,
};
pub use personal::personal_kpi_analysis;
pub use report::{report_snapshot_generate, report_snapshot_list};
pub use saved::{saved_report_delete, saved_report_get, saved_report_list, saved_report_save};
pub use settings::{analytics_settings_get, analytics_settings_save, workspace_schedule};
pub use team::team_effectiveness_breakdown;
