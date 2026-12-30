use crate::state::AppState;
use tauri::{AppHandle, Emitter};

pub(super) fn notify_changed(app: &AppHandle, state: &AppState, workspace_id: &str) {
    let _ = app.emit("teambin://data-changed", workspace_id);
    state.sync_notify.notify_one();
}

pub(super) fn notify_sync(state: &AppState) {
    state.sync_notify.notify_one();
}

pub(super) fn notify_notifications(state: &AppState) {
    state.notification_notify.notify_one();
}

pub(crate) mod analytics;
pub(crate) mod availability;
pub(crate) mod backup;
pub(crate) mod calendars;
pub(crate) mod competencies;
pub(crate) mod desktop;
pub(crate) mod documents;
pub(crate) mod jira;
pub(crate) mod mail;
pub(crate) mod meetings;
pub(crate) mod notifications;
pub(crate) mod operations;
pub(crate) mod preferences;
pub(crate) mod quality;
pub(crate) mod sync;
pub(crate) mod system;
pub(crate) mod updates;
pub(crate) mod workspace;
