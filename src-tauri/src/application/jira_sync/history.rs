//! Jira's status history, mapped to TeamBin statuses and stored as task events.
//!
//! Every stored event has an id made from the issue, the Jira history entry,
//! and the task. Importing twice, or on two synced devices, therefore gives
//! the same rows, and a changed status mapping replaces the old ones.

use chrono::{DateTime, Utc};
use sqlx::{Sqlite, Transaction};

use super::parse_jira_iso_to_utc;
use super::status_mapping::map_jira_status_with_mappings;
use crate::application::operations::stage_rank;
use crate::domain::parse_due_at;
use crate::domain::types::JiraStatusMapping;
use crate::error::AppError;

const PENDING: &str = "pending";
const IN_PROGRESS: &str = "in_progress";
const BLOCKED: &str = "blocked";
const COMPLETED: &str = "completed";
const CANCELLED: &str = "cancelled";

/// Forms edit times to the minute, so two times closer than this are the same.
const SAME_TIME_SECONDS: i64 = 60;

pub(super) fn same_time(a: DateTime<Utc>, b: DateTime<Utc>) -> bool {
    (a - b).num_seconds().abs() < SAME_TIME_SECONDS
}

pub(super) fn parse(raw: Option<&str>) -> Option<DateTime<Utc>> {
    raw.and_then(|value| parse_due_at(value).ok())
}

/// One move between two different TeamBin statuses.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct StatusMove {
    entry_id: String,
    pub(super) from: String,
    pub(super) to: String,
    pub(super) at: DateTime<Utc>,
}

/// A status change recorded in TeamBin.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct LocalMove {
    pub(super) id: String,
    pub(super) from: Option<String>,
    pub(super) to: String,
    pub(super) at: DateTime<Utc>,
}

/// The Jira moves to add to a task's own history.
pub(super) struct FittingMoves<'a> {
    pub(super) moves: Vec<&'a StatusMove>,
    /// Jira has a handoff that contradicts a time recorded in TeamBin.
    pub(super) has_conflict: bool,
}

/// The mapped status history of one Jira issue, oldest move first.
#[derive(Debug, Clone)]
pub(super) struct IssueHistory {
    created_at: Option<DateTime<Utc>>,
    moves: Vec<StatusMove>,
}

impl IssueHistory {
    /// `current_status` is the issue's mapped status now; an issue that never
    /// changed status has had it since it was created.
    pub(super) fn parse(
        changelog: &serde_json::Value,
        created_at: Option<&str>,
        current_status: &str,
        mappings: &[JiraStatusMapping],
    ) -> Self {
        let created_at = parse(created_at);
        let text = |item: &serde_json::Value, key: &str| {
            item.get(key)
                .and_then(|value| value.as_str())
                .map(str::to_owned)
        };
        let mapped = |item: &serde_json::Value, name: &str, id: &str| {
            map_jira_status_with_mappings(
                &text(item, name).unwrap_or_default(),
                text(item, id).as_deref(),
                mappings,
            )
        };

        let mut changes = Vec::new();
        let entries = changelog
            .get("histories")
            .or_else(|| changelog.get("values"))
            .and_then(|value| value.as_array());
        for entry in entries.into_iter().flatten() {
            let Some(at) = parse(
                text(entry, "created")
                    .and_then(|raw| parse_jira_iso_to_utc(&raw))
                    .as_deref(),
            ) else {
                continue;
            };
            let entry_id = text(entry, "id").unwrap_or_else(|| at.timestamp_millis().to_string());
            let items = entry.get("items").and_then(|value| value.as_array());
            for (index, item) in items.into_iter().flatten().enumerate() {
                if !text(item, "field").is_some_and(|field| field.eq_ignore_ascii_case("status")) {
                    continue;
                }
                changes.push(StatusMove {
                    entry_id: format!("{entry_id}.{index}"),
                    from: mapped(item, "fromString", "from"),
                    to: mapped(item, "toString", "to"),
                    at,
                });
            }
        }
        changes.sort_by_key(|change| change.at);

        let initial = changes
            .first()
            .map_or(current_status, |change| change.from.as_str())
            .to_owned();
        let mut status = PENDING.to_owned();
        let mut moves = Vec::new();
        if let Some(at) = created_at.filter(|_| initial != PENDING) {
            moves.push(StatusMove {
                entry_id: "created".to_owned(),
                from: status,
                to: initial.clone(),
                at,
            });
            status = initial;
        }
        for change in changes {
            // Several Jira statuses can map to one TeamBin status.
            if change.to != status {
                moves.push(StatusMove {
                    from: status,
                    ..change.clone()
                });
                status = change.to;
            }
        }
        Self { created_at, moves }
    }

    /// When work first started.
    pub(super) fn started_at(&self) -> Option<DateTime<Utc>> {
        self.moves
            .iter()
            .find(|change| ![PENDING, BLOCKED, COMPLETED, CANCELLED].contains(&change.to.as_str()))
            .map(|change| change.at)
    }

    /// When the issue first reached `status`.
    pub(super) fn first_reached(&self, status: &str) -> Option<DateTime<Utc>> {
        self.moves
            .iter()
            .find(|change| change.to == status)
            .map(|change| change.at)
    }

    /// When the issue was last completed.
    pub(super) fn completed_at(&self) -> Option<DateTime<Utc>> {
        self.moves
            .iter()
            .rev()
            .find(|change| change.to == COMPLETED)
            .map(|change| change.at)
    }

    /// Whether a move of the issue happened at `at`.
    pub(super) fn has_move_at(&self, at: DateTime<Utc>) -> bool {
        self.moves.iter().any(|change| same_time(change.at, at))
    }

    /// The task's status after the last move, `pending` without moves.
    pub(super) fn last_status(&self) -> &str {
        self.moves.last().map_or(PENDING, |change| &change.to)
    }

    /// The moves that fit into what TeamBin recorded for a task that started
    /// at `start` and was completed at `done`. A recorded time always wins:
    /// Jira cannot have the task in a later stage before it, nor send the task
    /// back afterwards unless Jira itself had come that far. A block only pauses
    /// a stage, so it says nothing about how far the task has come.
    pub(super) fn fitting(
        &self,
        recorded: &[LocalMove],
        start: Option<DateTime<Utc>>,
        done: Option<DateTime<Utc>>,
    ) -> FittingMoves<'_> {
        const CLOSED: usize = 4;
        let rank = |status: &str| match status {
            BLOCKED => 0,
            _ => stage_rank(status).unwrap_or(CLOSED),
        };
        let is_active = |status: &str| (1..CLOSED).contains(&rank(status));
        let in_range =
            |at: DateTime<Utc>| done.is_none_or(|done| at <= done || same_time(at, done));

        let mut fixed: Vec<(&str, DateTime<Utc>)> = recorded
            .iter()
            .filter(|local| local.to != BLOCKED && in_range(local.at))
            .filter(|local| !is_active(&local.to) || start.is_none_or(|start| local.at >= start))
            .map(|local| (local.to.as_str(), local.at))
            .chain(start.map(|at| (IN_PROGRESS, at)))
            .chain(done.map(|at| (COMPLETED, at)))
            .collect();
        fixed.sort_by_key(|(_, at)| *at);

        let mut has_conflict = false;
        let mut moves = Vec::new();
        for (index, change) in self.moves.iter().enumerate() {
            let is_recorded = recorded
                .iter()
                .any(|local| local.to == change.to && same_time(local.at, change.at));
            if is_recorded || !in_range(change.at) {
                continue;
            }
            let until_now = |at: DateTime<Utc>| at <= change.at || same_time(at, change.at);
            let before = fixed.iter().rev().find(|(_, at)| until_now(*at));
            let after = fixed.iter().find(|(_, at)| !until_now(*at));
            let had_come_that_far = |to: &str| {
                self.moves[..=index]
                    .iter()
                    .any(|earlier| rank(&earlier.to) >= rank(to))
            };
            let reopened_before = |at: DateTime<Utc>| {
                self.moves
                    .get(index + 1)
                    .is_some_and(|next| rank(&change.to) == CLOSED && next.at < at)
            };
            let fits = before.is_none_or(|(to, _)| had_come_that_far(to))
                && after.is_none_or(|(to, at)| {
                    *to == PENDING || rank(&change.to) < rank(to) || reopened_before(*at)
                });
            if fits {
                moves.push(change);
            } else {
                has_conflict |= is_active(&change.to) && change.to != IN_PROGRESS;
            }
        }
        FittingMoves {
            moves,
            has_conflict,
        }
    }

    /// The start time a linked task should have. A start that is neither the
    /// issue's creation nor one of its moves was entered in TeamBin and stays.
    pub(super) fn resolve_start(&self, current: Option<&str>) -> Option<String> {
        let from_jira = parse(current).is_none_or(|at| {
            self.created_at
                .is_some_and(|created| same_time(created, at))
                || self.moves.iter().any(|change| same_time(change.at, at))
        });
        if from_jira {
            if let Some(started) = self.started_at() {
                return Some(started.to_rfc3339());
            }
        }
        current.map(str::to_owned)
    }

    /// Whether a completed task still has the times Jira reports. When it does
    /// not, a person corrected them and the task keeps its own history.
    pub(super) fn agrees_with(&self, start_at: Option<&str>, completed_at: Option<&str>) -> bool {
        let same = |a: Option<DateTime<Utc>>, b: Option<DateTime<Utc>>| match (a, b) {
            (Some(a), Some(b)) => same_time(a, b),
            _ => false,
        };
        same(parse(start_at), self.started_at()) && same(parse(completed_at), self.completed_at())
    }

    /// Makes the task's imported events match the moves of this history that
    /// fit the task. Events recorded in TeamBin are never touched.
    pub(super) async fn store(
        &self,
        tx: &mut Transaction<'_, Sqlite>,
        workspace_id: &str,
        task_id: &str,
        issue_id: &str,
        start: Option<DateTime<Utc>>,
        done: Option<DateTime<Utc>>,
    ) -> Result<(), AppError> {
        let prefix = format!("jira-{issue_id}-");
        let stored = sqlx::query_as::<_, (String, Option<String>, Option<String>, String)>(
            "SELECT id, from_execution_status, to_execution_status, occurred_at
             FROM task_events
             WHERE workspace_id = ? AND task_instance_id = ?
               AND event_type = 'execution_status_changed'",
        )
        .bind(workspace_id)
        .bind(task_id)
        .fetch_all(&mut **tx)
        .await?;
        let (imported, local): (Vec<_>, Vec<_>) = stored
            .into_iter()
            .partition(|(id, ..)| id.starts_with(&prefix));

        let recorded: Vec<LocalMove> = local
            .into_iter()
            .filter_map(|(id, from, to, at)| {
                Some(LocalMove {
                    id,
                    from,
                    to: to?,
                    at: parse(Some(&at))?,
                })
            })
            .collect();
        let wanted: Vec<(String, &StatusMove)> = self
            .fitting(&recorded, start, done)
            .moves
            .into_iter()
            .map(|change| (format!("{prefix}{}-{task_id}", change.entry_id), change))
            .collect();
        let is_current = |(id, from, to, at): &(String, Option<String>, Option<String>, String)| {
            wanted.iter().any(|(wanted_id, change)| {
                wanted_id == id
                    && from.as_deref() == Some(change.from.as_str())
                    && to.as_deref() == Some(change.to.as_str())
                    && parse(Some(at)) == Some(change.at)
            })
        };

        // Events are append-only, so a changed one is replaced.
        for event in imported.iter().filter(|event| !is_current(event)) {
            sqlx::query("DELETE FROM task_events WHERE id = ?")
                .bind(&event.0)
                .execute(&mut **tx)
                .await?;
        }
        for (id, change) in &wanted {
            if imported
                .iter()
                .any(|event| &event.0 == id && is_current(event))
            {
                continue;
            }
            sqlx::query(
                "INSERT INTO task_events (
                    id, workspace_id, task_instance_id, event_type,
                    from_execution_status, to_execution_status, metadata_json, occurred_at
                 ) VALUES (?, ?, ?, 'execution_status_changed', ?, ?, '{\"source\":\"jira\"}', ?)",
            )
            .bind(id)
            .bind(workspace_id)
            .bind(task_id)
            .bind(&change.from)
            .bind(&change.to)
            .bind(change.at.to_rfc3339())
            .execute(&mut **tx)
            .await?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mapping(id: &str, name: &str, execution_status: &str) -> JiraStatusMapping {
        JiraStatusMapping {
            id: format!("mapping-{id}"),
            connection_id: "connection".to_owned(),
            jira_status_id: id.to_owned(),
            jira_status_name: name.to_owned(),
            execution_status: execution_status.to_owned(),
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    fn mappings() -> Vec<JiraStatusMapping> {
        vec![
            mapping("1", "In Progress", "in_progress"),
            mapping("2", "Code Review", "in_progress"),
            mapping("3", "Ready To Release", "ready_for_deploy"),
            mapping("4", "Done", "completed"),
            mapping("5", "Closed", "completed"),
            mapping("6", "Blocked", "blocked"),
        ]
    }

    fn entry(id: &str, at: &str, from: &str, to: &str) -> serde_json::Value {
        serde_json::json!({
            "id": id,
            "created": at,
            "items": [
                { "field": "assignee", "toString": "Somebody" },
                { "field": "status", "fromString": from, "toString": to },
            ],
        })
    }

    fn history(entries: Vec<serde_json::Value>, current: &str) -> IssueHistory {
        IssueHistory::parse(
            &serde_json::json!({ "histories": entries }),
            Some("2026-11-09T08:00:00+00:00"),
            current,
            &mappings(),
        )
    }

    fn at(raw: &str) -> Option<DateTime<Utc>> {
        Some(parse_due_at(raw).unwrap())
    }

    #[test]
    fn moves_are_dated_in_utc_and_same_status_steps_collapse() {
        let history = history(
            vec![
                entry("9", "2026-11-14T15:30:00.000+0330", "Done", "Closed"),
                entry("1", "2026-11-10T10:00:00.000+0330", "To Do", "In Progress"),
                entry(
                    "2",
                    "2026-11-11T10:00:00.000+0330",
                    "In Progress",
                    "Code Review",
                ),
                entry("3", "2026-11-12T15:30:00.000+0330", "Code Review", "Done"),
            ],
            "completed",
        );
        assert_eq!(history.started_at(), at("2026-11-10T06:30:00Z"));
        assert_eq!(history.completed_at(), at("2026-11-12T12:00:00Z"));
        assert_eq!(history.first_reached("ready_for_deploy"), None);
        assert_eq!(history.moves.len(), 2);
    }

    fn local(to: &str, raw: &str) -> LocalMove {
        LocalMove {
            id: format!("local-{raw}"),
            from: None,
            to: to.to_owned(),
            at: parse_due_at(raw).unwrap(),
        }
    }

    /// In progress on the 10th, released on the 12th, sent back and released
    /// again on the 13th, done on the 14th.
    fn reworked() -> IssueHistory {
        history(
            vec![
                entry("1", "2026-11-10T08:00:00Z", "To Do", "In Progress"),
                entry(
                    "2",
                    "2026-11-12T08:00:00Z",
                    "In Progress",
                    "Ready To Release",
                ),
                entry(
                    "3",
                    "2026-11-13T08:00:00Z",
                    "Ready To Release",
                    "In Progress",
                ),
                entry(
                    "4",
                    "2026-11-13T18:00:00Z",
                    "In Progress",
                    "Ready To Release",
                ),
                entry("5", "2026-11-14T08:00:00Z", "Ready To Release", "Done"),
            ],
            "completed",
        )
    }

    fn fitting_days(
        history: &IssueHistory,
        recorded: &[LocalMove],
        start: &str,
        done: &str,
    ) -> (Vec<String>, bool) {
        let fitting = history.fitting(recorded, at(start), at(done));
        let days = fitting
            .moves
            .iter()
            .map(|change| format!("{} {}", change.at.format("%d"), change.to))
            .collect();
        (days, fitting.has_conflict)
    }

    #[test]
    fn every_round_fits_a_task_without_times_of_its_own() {
        let (days, has_conflict) = fitting_days(
            &reworked(),
            &[],
            "2026-11-10T08:00:00Z",
            "2026-11-14T08:00:00Z",
        );
        assert_eq!(
            days,
            [
                "10 in_progress",
                "12 ready_for_deploy",
                "13 in_progress",
                "13 ready_for_deploy",
                "14 completed"
            ]
        );
        assert!(!has_conflict);
    }

    #[test]
    fn a_block_pauses_the_work_without_changing_how_far_it_came() {
        let blocked = history(
            vec![
                entry("1", "2026-11-09T20:00:00Z", "To Do", "Blocked"),
                entry("2", "2026-11-10T08:00:00Z", "Blocked", "In Progress"),
                entry("3", "2026-11-11T08:00:00Z", "In Progress", "Blocked"),
                entry("4", "2026-11-12T08:00:00Z", "Blocked", "Ready To Release"),
                entry("5", "2026-11-14T08:00:00Z", "Ready To Release", "Done"),
            ],
            "completed",
        );
        // Being blocked before any work is not the start.
        assert_eq!(blocked.started_at(), at("2026-11-10T08:00:00Z"));
        // Neither Jira's blocks nor one recorded in TeamBin push out the moves
        // around them.
        let (days, has_conflict) = fitting_days(
            &blocked,
            &[
                local("blocked", "2026-11-11T12:00:00Z"),
                local("completed", "2026-11-14T08:00:00Z"),
            ],
            "2026-11-10T08:00:00Z",
            "2026-11-14T08:00:00Z",
        );
        assert_eq!(
            days,
            [
                "09 blocked",
                "10 in_progress",
                "11 blocked",
                "12 ready_for_deploy"
            ]
        );
        assert!(!has_conflict);
    }

    #[test]
    fn a_recorded_time_wins_over_jira() {
        // The start was corrected to after Jira's first release handoff.
        let (days, has_conflict) = fitting_days(
            &reworked(),
            &[local("in_progress", "2026-11-12T12:00:00Z")],
            "2026-11-12T12:00:00Z",
            "2026-11-14T08:00:00Z",
        );
        assert_eq!(
            days,
            ["13 in_progress", "13 ready_for_deploy", "14 completed"]
        );
        assert!(has_conflict);

        // The handoff was recorded before Jira's: no round is made up from
        // Jira catching up with it.
        let once = history(
            vec![
                entry("1", "2026-11-11T08:00:00Z", "To Do", "In Progress"),
                entry("2", "2026-11-14T08:00:00Z", "In Progress", "Done"),
            ],
            "completed",
        );
        let (days, _) = fitting_days(
            &once,
            &[local("ready_for_deploy", "2026-11-10T20:00:00Z")],
            "2026-11-10T08:00:00Z",
            "2026-11-14T08:00:00Z",
        );
        assert_eq!(days, ["14 completed"]);
    }

    #[test]
    fn nothing_is_added_after_a_corrected_completion() {
        let (days, _) = fitting_days(
            &reworked(),
            &[local("completed", "2026-11-12T20:00:00Z")],
            "2026-11-10T08:00:00Z",
            "2026-11-12T20:00:00Z",
        );
        assert_eq!(days, ["10 in_progress", "12 ready_for_deploy"]);
    }

    #[test]
    fn rework_keeps_the_first_start_and_the_last_completion() {
        let history = history(
            vec![
                entry("1", "2026-11-10T08:00:00Z", "To Do", "In Progress"),
                entry(
                    "2",
                    "2026-11-11T08:00:00Z",
                    "In Progress",
                    "Ready To Release",
                ),
                entry(
                    "3",
                    "2026-11-12T08:00:00Z",
                    "Ready To Release",
                    "In Progress",
                ),
                entry(
                    "4",
                    "2026-11-13T08:00:00Z",
                    "In Progress",
                    "Ready To Release",
                ),
                entry("5", "2026-11-14T08:00:00Z", "Ready To Release", "Done"),
            ],
            "completed",
        );
        assert_eq!(history.moves.len(), 5);
        assert_eq!(history.started_at(), at("2026-11-10T08:00:00Z"));
        assert_eq!(
            history.first_reached("ready_for_deploy"),
            at("2026-11-11T08:00:00Z")
        );
        assert_eq!(history.completed_at(), at("2026-11-14T08:00:00Z"));
    }

    #[test]
    fn an_issue_created_in_an_active_status_starts_when_it_is_created() {
        assert_eq!(
            history(vec![], "in_progress").started_at(),
            at("2026-11-09T08:00:00Z")
        );
        assert_eq!(history(vec![], "pending").started_at(), None);
        // The first change says what the issue was before it.
        let moved = history(
            vec![entry("1", "2026-11-10T08:00:00Z", "In Progress", "Done")],
            "completed",
        );
        assert_eq!(moved.started_at(), at("2026-11-09T08:00:00Z"));
    }

    #[test]
    fn only_a_start_that_came_from_jira_is_replaced() {
        let history = history(
            vec![
                entry("1", "2026-11-10T08:00:20Z", "To Do", "In Progress"),
                entry("2", "2026-11-12T08:00:00Z", "In Progress", "Done"),
            ],
            "completed",
        );
        let started = Some("2026-11-10T08:00:20+00:00".to_owned());
        assert_eq!(history.resolve_start(None), started);
        // The old fallback: the creation time of the issue.
        assert_eq!(
            history.resolve_start(Some("2026-11-09T08:00:00+00:00")),
            started
        );
        // The same start, saved through a form that drops the seconds.
        assert_eq!(
            history.resolve_start(Some("2026-11-10T08:00:00+00:00")),
            started
        );
        let corrected = "2026-11-10T07:15:00+00:00";
        assert_eq!(
            history.resolve_start(Some(corrected)).as_deref(),
            Some(corrected)
        );
        assert!(history.agrees_with(
            Some("2026-11-10T08:00:00+00:00"),
            Some("2026-11-12T08:00:00+00:00")
        ));
        assert!(!history.agrees_with(Some(corrected), Some("2026-11-12T08:00:00+00:00")));
    }
}
