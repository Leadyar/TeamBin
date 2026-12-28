//! Blockers derived from the data. A task marked as blocked is one of them; the
//! others are found without anyone marking them.
//!
//! Each blocker is measured at one as-of instant (the period end, or now when
//! that is earlier) and names the record it comes from, so the report can
//! link straight to it.

use std::collections::HashSet;

use chrono::{DateTime, Utc};

use super::dataset::{AnalyticsDataset, FollowUpRecord, ObservationRecord, TaskRecord};
use super::metrics::{effective_due_at, flag_resolved_at, WorkingSchedule};
use super::timeline::{BLOCKED, IN_PROGRESS, READY_FOR_DEPLOY, READY_FOR_QA};
use crate::domain::types::{PersonalBlocker, PersonalReportThresholds};

pub(super) const TASK_BLOCKED: &str = "task_blocked";
pub(super) const STALLED_IN_PROGRESS: &str = "stalled_in_progress";
pub(super) const WAITING_QA: &str = "waiting_qa";
pub(super) const WAITING_DEPLOY: &str = "waiting_deploy";
pub(super) const OVERDUE: &str = "overdue";
pub(super) const REPEAT_POSTPONEMENT: &str = "repeat_postponement";
pub(super) const OPEN_PROBLEM: &str = "open_problem";
pub(super) const OPEN_REVIEW_FLAG: &str = "open_review_flag";
pub(super) const OVERDUE_FOLLOW_UP: &str = "overdue_follow_up";

pub(super) struct BlockerContext<'a> {
    pub data: &'a AnalyticsDataset,
    pub schedule: &'a WorkingSchedule,
    /// Whose report this is: ages count that person's working days. `None`
    /// (unowned blockers) counts the workspace's days.
    pub person_id: Option<&'a str>,
    pub thresholds: &'a PersonalReportThresholds,
    pub as_of: DateTime<Utc>,
}

impl BlockerContext<'_> {
    fn age(&self, since: DateTime<Utc>) -> i64 {
        if since >= self.as_of {
            return 0;
        }
        let people: Vec<String> = self.person_id.map(str::to_owned).into_iter().collect();
        self.schedule
            .minutes_between_for(since, self.as_of, &people)
            .unwrap_or_else(|| (self.as_of - since).num_minutes())
    }
}

fn non_empty(text: &str) -> Option<String> {
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_owned())
}

fn importance_severity(level: &str) -> &'static str {
    match level {
        "critical" | "high" | "urgent" => "high",
        "low" => "low",
        _ => "medium",
    }
}

fn severity_rank(severity: &str) -> u8 {
    match severity {
        "high" => 0,
        "medium" => 1,
        _ => 2,
    }
}

/// Whether a follow-up was still open at `at`.
pub(super) fn follow_up_open_at(follow_up: &FollowUpRecord, at: DateTime<Utc>) -> bool {
    if follow_up.created_at >= at {
        return false;
    }
    follow_up.is_open()
        || (follow_up.status == "completed" && follow_up.completed_at.is_some_and(|c| c > at))
}

#[allow(clippy::too_many_arguments)]
fn blocker(
    ctx: &BlockerContext<'_>,
    kind: &str,
    severity: &str,
    source_id: &str,
    task_id: Option<&str>,
    title: &str,
    detail: Option<String>,
    since: DateTime<Utc>,
) -> PersonalBlocker {
    PersonalBlocker {
        kind: kind.to_owned(),
        severity: severity.to_owned(),
        source_id: source_id.to_owned(),
        task_id: task_id.map(str::to_owned),
        title: title.to_owned(),
        detail,
        since: since.to_rfc3339(),
        age_minutes: ctx.age(since),
        reasons: Vec::new(),
    }
}

/// Blockers on one task at the as-of instant.
fn task_blockers(ctx: &BlockerContext<'_>, task: &TaskRecord, out: &mut Vec<PersonalBlocker>) {
    let Some(timeline) = ctx.data.timeline(&task.id) else {
        return;
    };
    let as_of = ctx.as_of;
    let open = timeline.is_open_at(as_of);

    if let Some((status, since)) = timeline.status_since(as_of) {
        if status == BLOCKED {
            out.push(blocker(
                ctx,
                TASK_BLOCKED,
                importance_severity(&task.importance),
                &task.id,
                Some(&task.id),
                &task.name,
                None,
                since,
            ));
        }
        let limits = ctx.thresholds;
        let stuck = match status {
            IN_PROGRESS => Some((STALLED_IN_PROGRESS, limits.stalled_working_days)),
            READY_FOR_QA => Some((WAITING_QA, limits.testing_working_days)),
            READY_FOR_DEPLOY => Some((WAITING_DEPLOY, limits.waiting_deploy_working_days)),
            _ => None,
        };
        if let Some((kind, days)) = stuck {
            let limit = ctx.schedule.working_days_minutes(days);
            let age = ctx.age(since);
            if age >= limit.max(1) {
                let severity = if age >= limit.saturating_mul(2) {
                    "high"
                } else {
                    "medium"
                };
                out.push(blocker(
                    ctx,
                    kind,
                    severity,
                    &task.id,
                    Some(&task.id),
                    &task.name,
                    None,
                    since,
                ));
            }
        }
    }

    if open {
        if let Some(due) = effective_due_at(ctx.schedule, task).filter(|due| *due < as_of) {
            let severity = importance_severity(&task.importance);
            out.push(blocker(
                ctx,
                OVERDUE,
                severity,
                &task.id,
                Some(&task.id),
                &task.name,
                None,
                due,
            ));
        }

        let postponements: Vec<_> = ctx
            .data
            .postponements(&task.id)
            .iter()
            .filter(|event| event.occurred_at < as_of)
            .collect();
        let limit = ctx.thresholds.repeat_postponement_count.max(1);
        if postponements.len() as i64 >= limit {
            let severity = if postponements.len() as i64 > limit {
                "high"
            } else {
                "medium"
            };
            let mut entry = blocker(
                ctx,
                REPEAT_POSTPONEMENT,
                severity,
                &task.id,
                Some(&task.id),
                &task.name,
                None,
                postponements[0].occurred_at,
            );
            entry.reasons = postponements
                .iter()
                .filter_map(|event| event.reason.as_deref().and_then(non_empty))
                .collect();
            out.push(entry);
        }
    }

    let reviews = ctx.data.reviews(&task.id);
    let task_reviews: Vec<_> = reviews.iter().filter(|r| r.created_at < as_of).collect();
    for review in task_reviews.iter().filter(|r| r.is_flag()) {
        let open_flag = flag_resolved_at(review, &task_reviews).is_none_or(|at| at > as_of);
        if open_flag {
            let severity = if review.issue_flag { "high" } else { "medium" };
            out.push(blocker(
                ctx,
                OPEN_REVIEW_FLAG,
                severity,
                &review.id,
                Some(&task.id),
                &task.name,
                non_empty(&review.notes),
                review.created_at,
            ));
        }
    }
}

/// An unresolved problem at the as-of instant.
fn problem_blocker(
    ctx: &BlockerContext<'_>,
    observation: &ObservationRecord,
) -> Option<PersonalBlocker> {
    let unresolved = observation.entry_kind == "problem"
        && observation.created_at < ctx.as_of
        && observation.resolved_at.is_none_or(|at| at > ctx.as_of);
    unresolved.then(|| {
        blocker(
            ctx,
            OPEN_PROBLEM,
            importance_severity(&observation.importance),
            &observation.id,
            observation.task_id.as_deref(),
            &observation.title,
            non_empty(&observation.detail),
            observation.created_at,
        )
    })
}

/// An open follow-up past its due date at the as-of instant.
fn follow_up_blocker(
    ctx: &BlockerContext<'_>,
    follow_up: &FollowUpRecord,
) -> Option<PersonalBlocker> {
    if !follow_up_open_at(follow_up, ctx.as_of) {
        return None;
    }
    let due = follow_up.due_at.filter(|due| *due < ctx.as_of)?;
    Some(blocker(
        ctx,
        OVERDUE_FOLLOW_UP,
        importance_severity(&follow_up.priority),
        &follow_up.id,
        follow_up.task_id.as_deref(),
        &follow_up.title,
        non_empty(&follow_up.description),
        due,
    ))
}

/// Most severe first, then oldest first.
fn sort_blockers(blockers: &mut [PersonalBlocker]) {
    blockers.sort_by(|a, b| {
        severity_rank(&a.severity)
            .cmp(&severity_rank(&b.severity))
            .then(b.age_minutes.cmp(&a.age_minutes))
    });
}

/// Every blocker on a person's work at the as-of instant, most severe and
/// oldest first.
pub(super) fn detect_blockers(
    ctx: &BlockerContext<'_>,
    person_id: &str,
    tasks: &[&TaskRecord],
) -> Vec<PersonalBlocker> {
    let mut out = Vec::new();
    for task in tasks {
        task_blockers(ctx, task, &mut out);
    }
    for observation in &ctx.data.observations {
        if ctx
            .data
            .observation_people(observation)
            .contains(&person_id)
        {
            out.extend(problem_blocker(ctx, observation));
        }
    }
    for follow_up in &ctx.data.follow_ups {
        if follow_up.assignee_id.as_deref() == Some(person_id) {
            out.extend(follow_up_blocker(ctx, follow_up));
        }
    }
    sort_blockers(&mut out);
    out
}

/// Who answers for a blocker that no person in the report owns.
#[derive(Debug, Clone, PartialEq)]
pub(super) enum UnownedBy {
    /// Nobody: an unassigned task, a problem naming no one, or an unassigned
    /// follow-up of a person.
    Nobody,
    /// The workspace owner's own follow-up (`owner_type = 'self'`).
    Lead,
    /// People outside the report's scope, such as a follow-up on a team task
    /// assigned to someone in another team.
    Others(Vec<String>),
}

pub(super) struct UnownedBlocker {
    pub blocker: PersonalBlocker,
    pub owner: UnownedBy,
}

fn unowned_by(ids: Vec<String>) -> UnownedBy {
    if ids.is_empty() {
        UnownedBy::Nobody
    } else {
        UnownedBy::Others(ids)
    }
}

/// Blockers on loaded records that none of `people` owns, so a team report
/// does not lose them: tasks with none of them assigned (in a workspace-wide
/// report, the unassigned tasks), unresolved problems about none of them, and
/// overdue follow-ups assigned to none of them, including the lead's own.
/// Most severe and oldest first.
pub(super) fn detect_unowned_blockers(
    ctx: &BlockerContext<'_>,
    people: &HashSet<&str>,
) -> Vec<UnownedBlocker> {
    let mut out: Vec<UnownedBlocker> = Vec::new();
    for task in &ctx.data.tasks {
        if task
            .assignee_ids
            .iter()
            .any(|id| people.contains(id.as_str()))
        {
            continue;
        }
        let mut found = Vec::new();
        task_blockers(ctx, task, &mut found);
        out.extend(found.into_iter().map(|blocker| UnownedBlocker {
            blocker,
            owner: unowned_by(task.assignee_ids.clone()),
        }));
    }
    for observation in &ctx.data.observations {
        let about = ctx.data.observation_people(observation);
        if about.iter().any(|id| people.contains(id)) {
            continue;
        }
        if let Some(blocker) = problem_blocker(ctx, observation) {
            out.push(UnownedBlocker {
                blocker,
                owner: unowned_by(about.into_iter().map(str::to_owned).collect()),
            });
        }
    }
    for follow_up in &ctx.data.follow_ups {
        if follow_up
            .assignee_id
            .as_deref()
            .is_some_and(|id| people.contains(id))
        {
            continue;
        }
        if let Some(blocker) = follow_up_blocker(ctx, follow_up) {
            let owner = match (&follow_up.assignee_id, follow_up.owner_type.as_str()) {
                (Some(id), _) => UnownedBy::Others(vec![id.clone()]),
                (None, "self") => UnownedBy::Lead,
                (None, _) => UnownedBy::Nobody,
            };
            out.push(UnownedBlocker { blocker, owner });
        }
    }
    out.sort_by(|a, b| {
        severity_rank(&a.blocker.severity)
            .cmp(&severity_rank(&b.blocker.severity))
            .then(b.blocker.age_minutes.cmp(&a.blocker.age_minutes))
    });
    out
}
