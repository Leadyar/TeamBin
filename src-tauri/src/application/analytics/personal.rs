//! The personal report: each person's delivery, flow, quality, blockers, and
//! improvement signals over a period.
//!
//! Scope is every task assigned to the person and active at some point in
//! the period (open, completed, or cancelled), loaded once through
//! [`AnalyticsDataset`]. Definitions come from [`super::metrics`] so the
//! weekly report measures the same things the same way.

use chrono::{DateTime, Datelike, Duration, Months, Utc};
use sqlx::SqlitePool;
use std::collections::{HashMap, HashSet};

use super::blockers::{
    detect_blockers, follow_up_open_at, BlockerContext, STALLED_IN_PROGRESS, WAITING_DEPLOY,
};
use super::dataset::{AnalyticsDataset, AnalyticsScope, ReviewRecord, TaskRecord};
use super::metrics::{
    commitment_at, currently_due_at, delivered_on_time, effective_commitment_at, effective_due_at,
    is_overdue, median, moved, percentile, slip_minutes, PeriodActivity, StageMinutes,
    WorkingSchedule,
};
use super::scorecard::{build_scorecard, improvement_rules, PersonSignals, Ratio};
use super::team::count_importance;
use super::timeline::{
    is_active_status, TaskTimeline, IN_PROGRESS, PENDING, READY_FOR_DEPLOY, READY_FOR_QA,
};
use crate::domain::importance_rank;
use crate::domain::types::{
    PersonalFlowMetrics, PersonalKpiAnalysis, PersonalKpiAnalysisInput, PersonalKpiCoverage,
    PersonalKpiLabelSummary, PersonalKpiPersonSummary, PersonalKpiTaskDetail,
    PersonalKpiTaskEvidence, PersonalKpiTaskReview, PersonalKpiTrendBucket,
    PersonalReportThresholds, StageTimeSummary, TaskStageSpan,
};
use crate::error::AppError;

/// Methodology keys, translated by the frontend (`analytics.methodologyItems`).
const METHODOLOGY: [&str; 7] = [
    "task_scope",
    "on_time_definition",
    "duration_coverage",
    "feedback_attribution",
    "evidence_attribution",
    "blocker_rules",
    "scorecard_formula",
];

/// Everything derived about one task, computed once and shared by the person
/// summaries, the label breakdowns, and the report-wide totals.
pub(super) struct TaskFacts<'a> {
    pub(super) task: &'a TaskRecord,
    pub(super) timeline: &'a TaskTimeline,
    pub(super) activity: PeriodActivity,
    /// Status at the as-of instant and when it began.
    pub(super) status: Option<(&'a str, DateTime<Utc>)>,
    pub(super) on_time: Option<bool>,
    pub(super) overdue: bool,
    pub(super) stages: StageMinutes,
    /// Start to completion; set only for a completed task.
    pub(super) total_minutes: Option<i64>,
    pub(super) off_day: bool,
    pub(super) off_hours: bool,
    pub(super) postponements_in_period: usize,
}

impl TaskFacts<'_> {
    pub(super) fn status_is(&self, status: &str) -> bool {
        self.status.is_some_and(|(current, _)| current == status)
    }

    /// Whether work on the task was under way at the as-of instant.
    pub(super) fn is_active(&self) -> bool {
        self.status
            .is_some_and(|(status, _)| is_active_status(status))
    }
}

pub(super) struct Report<'a> {
    pub(super) data: &'a AnalyticsDataset,
    pub(super) schedule: WorkingSchedule,
    pub(super) thresholds: PersonalReportThresholds,
    pub(super) start: DateTime<Utc>,
    pub(super) end: DateTime<Utc>,
    pub(super) as_of: DateTime<Utc>,
}

pub(super) fn in_period(at: DateTime<Utc>, start: DateTime<Utc>, end: DateTime<Utc>) -> bool {
    at >= start && at < end
}

fn ratio(numerator: i64, denominator: i64) -> f64 {
    if denominator > 0 {
        numerator as f64 / denominator as f64
    } else {
        0.0
    }
}

fn average(values: &[i64]) -> Option<f64> {
    (!values.is_empty()).then(|| values.iter().sum::<i64>() as f64 / values.len() as f64)
}

fn rfc(at: Option<DateTime<Utc>>) -> Option<String> {
    at.map(|at| at.to_rfc3339())
}

impl<'a> Report<'a> {
    /// Facts for every task in the dataset.
    pub(super) fn all_facts(&self) -> Vec<TaskFacts<'a>> {
        self.data
            .tasks
            .iter()
            .filter_map(|task| self.task_facts(task))
            .collect()
    }

    /// One summary per person in scope, in the dataset's name order.
    pub(super) fn people_summaries(
        &self,
        facts: &[TaskFacts<'_>],
    ) -> Vec<PersonalKpiPersonSummary> {
        self.data
            .people
            .iter()
            .map(|person| {
                let person_facts: Vec<&TaskFacts<'_>> = facts
                    .iter()
                    .filter(|f| f.task.assignee_ids.contains(&person.id))
                    .collect();
                self.person_summary(person, &person_facts)
            })
            .collect()
    }

    pub(super) fn task_facts(&self, task: &'a TaskRecord) -> Option<TaskFacts<'a>> {
        let timeline = self.data.timeline(&task.id)?;

        // Working time counts days any assignee works (holidays, time off,
        // and part-time days excluded).
        let people = &task.assignee_ids;
        let stages = StageMinutes::of(&self.schedule, timeline, people, self.as_of);
        let total_minutes = timeline.completed_at.and_then(|_| stages.active());
        let (off_day, off_hours) = timeline
            .completed_at
            .or(timeline.ready_at)
            .or(timeline.qa_at)
            .or(timeline.started_at)
            .map_or((false, false), |at| {
                self.schedule.off_schedule_for(at, people)
            });

        Some(TaskFacts {
            task,
            timeline,
            activity: PeriodActivity::of(timeline, self.start, self.end),
            status: timeline.status_since(self.as_of),
            on_time: delivered_on_time(&self.schedule, task, timeline),
            overdue: is_overdue(&self.schedule, task, timeline, self.as_of),
            stages,
            total_minutes,
            off_day,
            off_hours,
            postponements_in_period: self
                .data
                .postponements(&task.id)
                .iter()
                .filter(|event| in_period(event.occurred_at, self.start, self.end))
                .count(),
        })
    }

    /// Reviews of a task created in the period, oldest first.
    pub(super) fn period_reviews(
        &self,
        task_id: &str,
    ) -> impl Iterator<Item = &'a ReviewRecord> + '_ {
        self.data
            .reviews(task_id)
            .iter()
            .filter(move |review| in_period(review.created_at, self.start, self.end))
    }

    /// The time in each stage over the completed tasks that measured it, in the
    /// order of the work, and how many of them kept to the stage's limit.
    pub(super) fn stage_summaries(&self, completed: &[&TaskFacts<'_>]) -> Vec<StageTimeSummary> {
        type Pick = fn(&StageMinutes) -> Option<i64>;
        let limits = &self.thresholds;
        let stages: [(&str, Pick, f64); 4] = [
            ("waiting", |s| s.waiting, limits.waiting_working_days),
            (
                "development",
                |s| s.development,
                limits.development_working_days,
            ),
            ("testing", |s| s.testing, limits.testing_working_days),
            ("release", |s| s.release, limits.waiting_deploy_working_days),
        ];
        stages
            .into_iter()
            .map(|(stage, pick, days)| {
                let limit = self.schedule.working_days_minutes(days);
                let minutes: Vec<i64> = completed.iter().filter_map(|f| pick(&f.stages)).collect();
                StageTimeSummary {
                    stage: stage.to_owned(),
                    median_minutes: median(&minutes),
                    sample_size: minutes.len() as i64,
                    limit_minutes: limit,
                    within_limit_count: minutes.iter().filter(|m| **m <= limit).count() as i64,
                }
            })
            .collect()
    }

    /// When the task was in each working stage, every round included.
    fn stage_spans(&self, timeline: &TaskTimeline) -> Vec<TaskStageSpan> {
        timeline
            .segments(self.as_of)
            .into_iter()
            .filter_map(|segment| {
                let stage = match segment.status.as_str() {
                    IN_PROGRESS => "development",
                    READY_FOR_QA => "testing",
                    READY_FOR_DEPLOY => "release",
                    _ => return None,
                };
                Some(TaskStageSpan {
                    stage: stage.to_owned(),
                    start_at: segment.start.to_rfc3339(),
                    end_at: segment.end.to_rfc3339(),
                })
            })
            .collect()
    }

    fn task_detail(&self, facts: &TaskFacts<'_>) -> PersonalKpiTaskDetail {
        let task = facts.task;
        let timeline = facts.timeline;
        let reviews = self.data.reviews(&task.id);
        let all_reviews: Vec<&ReviewRecord> = reviews.iter().collect();
        let review_details = reviews
            .iter()
            .filter(|review| review.created_at < self.as_of)
            .map(|review| PersonalKpiTaskReview {
                id: review.id.clone(),
                outcome: review.outcome.clone(),
                notes: review.notes.clone(),
                quality_score: review.quality_score,
                issue_flag: review.issue_flag,
                reviewer_name: review.reviewer_name.clone(),
                created_at: review.created_at.to_rfc3339(),
                resolved_at: review
                    .is_flag()
                    .then(|| super::metrics::flag_resolved_at(review, &all_reviews))
                    .flatten()
                    .map(|at| at.to_rfc3339()),
            })
            .collect();
        let evidence = self
            .data
            .evidence
            .iter()
            .filter(|item| item.task_id.as_deref() == Some(task.id.as_str()))
            .filter(|item| item.created_at < self.as_of)
            .map(|item| PersonalKpiTaskEvidence {
                id: item.id.clone(),
                evidence_kind: item.evidence_kind.clone(),
                title: item.title.clone(),
                original_name: item.original_name.clone(),
                mime_type: item.mime_type.clone(),
                size_bytes: item.size_bytes,
                relative_path: item.relative_path.clone(),
                url: item.url.clone(),
                text_content: item.text_content.clone(),
                created_at: item.created_at.to_rfc3339(),
            })
            .collect();
        let jira_issue_keys: Vec<String> = self
            .data
            .jira_links(&task.id)
            .iter()
            .map(|link| link.issue_key.clone())
            .collect();
        let postponements = self.data.postponements(&task.id);
        let work_schedule_status = match (facts.off_day, facts.off_hours) {
            (true, true) => "off_day_and_hours",
            (true, false) => "off_day",
            (false, true) => "off_hours",
            (false, false) => "standard",
        };
        PersonalKpiTaskDetail {
            task_id: task.id.clone(),
            template_name: task.name.clone(),
            description: task.description.clone(),
            importance: task.importance.clone(),
            execution_status: task.execution_status.clone(),
            verification_status: task.verification_status.clone(),
            labels: task.labels.clone(),
            assignee_names: task
                .assignee_ids
                .iter()
                .filter_map(|id| self.data.people_by_id.get(id))
                .map(|person| person.display_name.clone())
                .collect(),
            start_at: rfc(timeline.started_at),
            ready_for_qa_at: rfc(timeline.qa_at),
            ready_for_deploy_at: rfc(timeline.ready_at),
            completed_at: rfc(timeline.completed_at),
            due_at: rfc(task.due_at).unwrap_or_default(),
            deadline_at: rfc(task.deadline_at),
            commitment_at: rfc(commitment_at(task)),
            effective_commitment_at: moved(
                commitment_at(task),
                effective_commitment_at(&self.schedule, task),
            ),
            effective_due_at: moved(
                currently_due_at(task),
                effective_due_at(&self.schedule, task),
            ),
            is_on_time: facts.on_time,
            slip_minutes: slip_minutes(&self.schedule, task, timeline),
            is_overdue: facts.overdue,
            completed_in_period: facts.activity.completed,
            carried_over: facts.activity.carried_over,
            status_since: facts.status.map(|(_, since)| since.to_rfc3339()),
            reopen_count: i64::from(timeline.reopen_count),
            postponement_count: postponements.len() as i64,
            postponement_reasons: postponements
                .iter()
                .filter_map(|event| event.reason.as_deref())
                .map(str::trim)
                .filter(|reason| !reason.is_empty())
                .map(str::to_owned)
                .collect(),
            stage_spans: self.stage_spans(timeline),
            waiting_time_minutes: facts.stages.waiting,
            dev_time_minutes: facts.stages.development,
            qa_time_minutes: facts.stages.testing,
            deploy_time_minutes: facts.stages.release,
            total_time_minutes: facts.total_minutes,
            reviews: review_details,
            evidence,
            is_jira_linked: !jira_issue_keys.is_empty(),
            jira_issue_keys,
            is_off_day: facts.off_day,
            is_off_hours: facts.off_hours,
            work_schedule_status: Some(work_schedule_status.to_owned()),
        }
    }

    /// Working minutes in the period during which the person had at least
    /// one task in development. Intervals are clipped to the period and merged, so parallel
    /// tasks count once.
    fn busy_minutes(&self, person_id: &str, facts: &[&TaskFacts<'_>]) -> Option<i64> {
        let until = self.end.min(self.as_of);
        let mut spans: Vec<(DateTime<Utc>, DateTime<Utc>)> = facts
            .iter()
            .flat_map(|f| f.timeline.segments(until))
            .filter(|segment| segment.status == IN_PROGRESS)
            .map(|segment| (segment.start.max(self.start), segment.end))
            .filter(|(from, to)| from < to)
            .collect();
        if spans.is_empty() {
            return None;
        }
        spans.sort();
        let mut merged: Vec<(DateTime<Utc>, DateTime<Utc>)> = Vec::new();
        for (from, to) in spans {
            match merged.last_mut() {
                Some(last) if from <= last.1 => last.1 = last.1.max(to),
                _ => merged.push((from, to)),
            }
        }
        let people = [person_id.to_owned()];
        Some(
            merged
                .iter()
                .filter_map(|(from, to)| self.schedule.minutes_between_for(*from, *to, &people))
                .sum(),
        )
    }

    pub(super) fn person_summary(
        &self,
        person: &crate::domain::types::Person,
        facts: &[&TaskFacts<'_>],
    ) -> PersonalKpiPersonSummary {
        let (start, end, as_of) = (self.start, self.end, self.as_of);
        let person_id = person.id.as_str();
        let completed: Vec<&TaskFacts<'_>> = facts
            .iter()
            .copied()
            .filter(|f| f.activity.completed)
            .collect();
        let carried_over = facts.iter().filter(|f| f.activity.carried_over).count() as i64;
        let completed_count = completed.len() as i64;

        let mut signals = PersonSignals::default();

        // Delivery and predictability.
        for f in facts {
            if commitment_at(f.task).is_some_and(|at| in_period(at, start, end))
                && !f.activity.cancelled
            {
                signals
                    .committed_delivered
                    .add(f.timeline.completed_at.is_some_and(|at| at < end));
            }
            if f.activity.completed || f.activity.carried_over {
                let postponed = f.postponements_in_period > 0;
                signals.plan_stability.add(!postponed);
                if postponed {
                    signals.postponed_task_ids.push(f.task.id.clone());
                }
            }
        }
        signals.throughput = Ratio {
            hit: completed_count,
            total: completed_count + carried_over,
        };
        for f in &completed {
            if let Some(on_time) = f.on_time {
                signals.on_time.add(on_time);
                if !on_time {
                    signals.late_task_ids.push(f.task.id.clone());
                }
            }
            signals.time_tracking.add(f.total_minutes.is_some());
            if f.total_minutes.is_none() {
                signals.untracked_task_ids.push(f.task.id.clone());
            }
            if f.timeline.reopen_count > 0 {
                signals.reopened_task_ids.push(f.task.id.clone());
            }
        }

        // Reviews in the period.
        let mut reviews: Vec<&ReviewRecord> = Vec::new();
        for f in facts {
            reviews.extend(self.period_reviews(&f.task.id));
            if let Some(first) = self.data.reviews(&f.task.id).first() {
                if in_period(first.created_at, start, end) {
                    let clean = first.outcome == "approved" && !first.issue_flag;
                    signals.first_pass.add(clean);
                    if !clean {
                        signals.failed_first_pass_task_ids.push(f.task.id.clone());
                    }
                }
            }
            let all_reviews: Vec<&ReviewRecord> = self.data.reviews(&f.task.id).iter().collect();
            for flag in self.period_reviews(&f.task.id).filter(|r| r.is_flag()) {
                let resolved = super::metrics::flag_resolved_at(flag, &all_reviews)
                    .is_some_and(|at| at <= as_of);
                signals.flag_response.add(resolved);
            }
        }
        let ratings: Vec<i64> = reviews.iter().filter_map(|r| r.quality_score).collect();
        signals.rating_sum = ratings.iter().sum();
        signals.rating_count = ratings.len() as i64;

        // Observations about the person.
        let observations: Vec<_> = self
            .data
            .observations
            .iter()
            .filter(|o| self.data.observation_people(o).contains(&person_id))
            .collect();
        let created_in_period: Vec<_> = observations
            .iter()
            .filter(|o| in_period(o.created_at, start, end))
            .collect();
        let count_kind = |kind: &str| {
            created_in_period
                .iter()
                .filter(|o| o.entry_kind == kind)
                .count() as i64
        };
        let unresolved_problem_count = observations
            .iter()
            .filter(|o| o.entry_kind == "problem" && o.created_at < as_of)
            .filter(|o| o.resolved_at.is_none_or(|at| at > as_of))
            .count() as i64;
        signals.unresolved_problem_count = unresolved_problem_count;

        // Evidence on the person's tasks and observations.
        let task_ids: HashSet<&str> = facts.iter().map(|f| f.task.id.as_str()).collect();
        let observation_ids: HashSet<&str> = observations.iter().map(|o| o.id.as_str()).collect();
        let evidence: Vec<_> = self
            .data
            .evidence
            .iter()
            .filter(|e| e.created_at < as_of)
            .filter(|e| {
                e.task_id.as_deref().is_some_and(|id| task_ids.contains(id))
                    || e.observation_id
                        .as_deref()
                        .is_some_and(|id| observation_ids.contains(id))
            })
            .collect();
        let evidenced_tasks: HashSet<&str> = evidence
            .iter()
            .filter_map(|e| e.task_id.as_deref())
            .collect();
        for f in &completed {
            let documented = evidenced_tasks.contains(f.task.id.as_str());
            signals.evidence_coverage.add(documented);
            if !documented {
                signals.undocumented_task_ids.push(f.task.id.clone());
            }
        }
        let evidence_of_kind =
            |kind: &str| evidence.iter().filter(|e| e.evidence_kind == kind).count() as i64;

        // Follow-ups assigned to the person.
        for follow_up in self
            .data
            .follow_ups
            .iter()
            .filter(|f| f.assignee_id.as_deref() == Some(person_id))
        {
            if let Some(due) = follow_up.due_at.filter(|due| in_period(*due, start, end)) {
                let closed_in_time = follow_up.status == "completed"
                    && follow_up.completed_at.is_some_and(|at| at <= due);
                signals.follow_up_reliability.add(closed_in_time);
            }
            if follow_up_open_at(follow_up, as_of) && follow_up.due_at.is_some_and(|d| d < as_of) {
                signals.overdue_follow_up_count += 1;
            }
        }

        // Blockers and flow.
        let blocker_ctx = BlockerContext {
            data: self.data,
            schedule: &self.schedule,
            person_id: Some(person_id),
            thresholds: &self.thresholds,
            as_of,
        };
        let tasks: Vec<&TaskRecord> = facts.iter().map(|f| f.task).collect();
        let blockers = detect_blockers(&blocker_ctx, person_id, &tasks);
        let stalled: HashSet<&str> = blockers
            .iter()
            .filter(|b| b.kind == STALLED_IN_PROGRESS)
            .filter_map(|b| b.task_id.as_deref())
            .collect();
        for f in facts {
            if f.status_is(IN_PROGRESS) {
                let is_stalled = stalled.contains(f.task.id.as_str());
                signals.not_stalled.add(!is_stalled);
                if is_stalled {
                    signals.stalled_task_ids.push(f.task.id.clone());
                }
                signals.wip_count += 1;
                signals.wip_task_ids.push(f.task.id.clone());
            }
        }
        signals.stages = self.stage_summaries(&completed);
        let stage = |name: &str| signals.stages.iter().find(|s| s.stage == name);
        let stage_median = |name: &str| stage(name).and_then(|s| s.median_minutes);

        let cycle_times: Vec<i64> = completed.iter().filter_map(|f| f.total_minutes).collect();
        let lead_times: Vec<i64> = completed.iter().filter_map(|f| f.stages.lead).collect();
        let flow = PersonalFlowMetrics {
            created_count: facts.iter().filter(|f| f.activity.created).count() as i64,
            carried_over_count: carried_over,
            overdue_open_count: facts.iter().filter(|f| f.overdue).count() as i64,
            wip_count: signals.wip_count,
            stalled_count: stalled.len() as i64,
            waiting_deploy_count: blockers.iter().filter(|b| b.kind == WAITING_DEPLOY).count()
                as i64,
            reopened_count: facts.iter().filter(|f| f.timeline.reopen_count > 0).count() as i64,
            cycle_time_median_minutes: median(&cycle_times),
            cycle_time_p85_minutes: percentile(&cycle_times, 85.0),
            lead_time_median_minutes: median(&lead_times),
            deploy_wait_median_minutes: stage_median("release"),
            dev_time_median_minutes: stage_median("development"),
            stages: signals.stages.clone(),
            deploy_wait_over_limit_count: stage("release")
                .map_or(0, |s| s.sample_size - s.within_limit_count),
            busy_minutes: self.busy_minutes(person_id, facts),
            available_minutes: self.schedule.minutes_between_for(
                start,
                end.min(as_of),
                &[person_id.to_owned()],
            ),
        };

        let scorecard = build_scorecard(&signals, self.thresholds.min_sample);
        let improvements = improvement_rules(&signals, &self.thresholds);

        // Task list: open work first (soonest due), then completed (latest
        // first), then cancelled.
        let mut ordered: Vec<&TaskFacts<'_>> = facts.to_vec();
        ordered.sort_by_key(|f| {
            let group = if f.timeline.is_open_at(as_of) {
                0
            } else if f.timeline.completed_at.is_some() {
                1
            } else {
                2
            };
            let key = match group {
                0 => currently_due_at(f.task).map_or(i64::MAX, |at| at.timestamp()),
                1 => -f.timeline.completed_at.map_or(0, |at| at.timestamp()),
                _ => 0,
            };
            (group, key)
        });
        let task_details: Vec<PersonalKpiTaskDetail> =
            ordered.iter().map(|f| self.task_detail(f)).collect();

        let dev_durations: Vec<i64> = completed
            .iter()
            .filter_map(|f| f.stages.development)
            .collect();
        let deploy_durations: Vec<i64> =
            completed.iter().filter_map(|f| f.stages.release).collect();
        let on_time_count = signals.on_time.hit;
        let jira_linked = facts
            .iter()
            .filter(|f| !self.data.jira_links(&f.task.id).is_empty())
            .count() as i64;

        PersonalKpiPersonSummary {
            person_id: person.id.clone(),
            display_name: person.display_name.clone(),
            assigned_count: facts.len() as i64,
            started_count: facts.iter().filter(|f| f.activity.started).count() as i64,
            completed_count,
            open_count: facts.iter().filter(|f| f.status_is(PENDING)).count() as i64,
            in_progress_count: facts.iter().filter(|f| f.is_active()).count() as i64,
            cancelled_count: facts.iter().filter(|f| f.activity.cancelled).count() as i64,
            completion_rate: ratio(completed_count, completed_count + carried_over),
            on_time_count,
            on_time_rate: ratio(on_time_count, signals.on_time.total),
            on_time_sample: signals.on_time.total,
            postponed_count: signals.postponed_task_ids.len() as i64,
            postponed_occurrence_total: facts
                .iter()
                .map(|f| f.postponements_in_period as i64)
                .sum(),
            off_day_task_count: completed.iter().filter(|f| f.off_day).count() as i64,
            off_hours_task_count: completed.iter().filter(|f| f.off_hours).count() as i64,
            observable_completed_count: completed
                .iter()
                .filter(|f| f.task.outcome_visibility == "observable")
                .count() as i64,
            non_observable_completed_count: completed
                .iter()
                .filter(|f| f.task.outcome_visibility == "non_observable")
                .count() as i64,
            approved_count: reviews.iter().filter(|r| r.outcome == "approved").count() as i64,
            rejected_or_followup_count: reviews
                .iter()
                .filter(|r| r.outcome == "rejected" || r.outcome == "needs_follow_up")
                .count() as i64,
            review_count: reviews.len() as i64,
            rated_review_count: signals.rating_count,
            issue_flag_count: reviews.iter().filter(|r| r.issue_flag).count() as i64,
            average_quality_score: average(&ratings),
            note_count: count_kind("note"),
            problem_count: count_kind("problem"),
            unresolved_problem_count,
            recognition_count: count_kind("recognition"),
            evidence_count: evidence.len() as i64,
            file_evidence_count: evidence_of_kind("file"),
            link_evidence_count: evidence_of_kind("link"),
            text_evidence_count: evidence_of_kind("text"),
            total_time_minutes: cycle_times.iter().sum(),
            average_time_minutes: average(&cycle_times),
            dev_time_minutes: dev_durations.iter().sum(),
            deploy_time_minutes: deploy_durations.iter().sum(),
            average_dev_time_minutes: average(&dev_durations),
            average_deploy_time_minutes: average(&deploy_durations),
            unlinked_jira_task_count: facts.len() as i64 - jira_linked,
            linked_jira_task_count: jira_linked,
            tasks_with_duration_count: cycle_times.len() as i64,
            missing_duration_count: completed_count - cycle_times.len() as i64,
            completed_by_importance: count_importance(
                completed.iter().map(|f| f.task.importance.as_str()),
            ),
            weighted_delivery_points: completed
                .iter()
                .map(|f| importance_rank(&f.task.importance))
                .sum(),
            scorecard,
            flow,
            blockers,
            improvements,
            labels_breakdown: labels_breakdown(&task_details),
            tasks: task_details,
            source_task_ids: facts.iter().map(|f| f.task.id.clone()).collect(),
            source_observation_ids: observations.iter().map(|o| o.id.clone()).collect(),
            source_evidence_ids: evidence.iter().map(|e| e.id.clone()).collect(),
        }
    }

    fn trend(&self, facts: &[TaskFacts<'_>], granularity: &str) -> Vec<PersonalKpiTrendBucket> {
        trend_buckets(self.start, self.end, granularity)
            .into_iter()
            .map(|(bucket_start, bucket_end)| {
                let mut bucket = PersonalKpiTrendBucket {
                    period_start: bucket_start.to_rfc3339(),
                    period_end: bucket_end.to_rfc3339(),
                    label: bucket_start.format("%Y-%m-%d").to_string(),
                    assigned_count: 0,
                    completed_count: 0,
                    weighted_delivery_points: 0,
                    completion_rate: 0.0,
                    on_time_count: 0,
                    carried_over_count: 0,
                };
                for f in facts {
                    let activity = PeriodActivity::of(f.timeline, bucket_start, bucket_end);
                    let active = f.timeline.created_at < bucket_end
                        && (f.timeline.created_at >= bucket_start
                            || f.timeline.is_open_at(bucket_start)
                            || activity.completed
                            || activity.cancelled);
                    if !active {
                        continue;
                    }
                    bucket.assigned_count += 1;
                    if activity.completed {
                        bucket.completed_count += 1;
                        bucket.weighted_delivery_points += importance_rank(&f.task.importance);
                        if f.on_time == Some(true) {
                            bucket.on_time_count += 1;
                        }
                    }
                    if activity.carried_over {
                        bucket.carried_over_count += 1;
                    }
                }
                bucket.completion_rate = ratio(
                    bucket.completed_count,
                    bucket.completed_count + bucket.carried_over_count,
                );
                bucket
            })
            .collect()
    }
}

/// Weekly buckets are seven days from the period start; monthly buckets end
/// at calendar month starts (UTC). A custom period is one bucket.
fn trend_buckets(
    start: DateTime<Utc>,
    end: DateTime<Utc>,
    granularity: &str,
) -> Vec<(DateTime<Utc>, DateTime<Utc>)> {
    if granularity == "custom" {
        return vec![(start, end)];
    }
    let mut current = start;
    let mut buckets = Vec::new();
    while current < end {
        let candidate = if granularity == "weekly" {
            current + Duration::days(7)
        } else {
            current
                .with_day(1)
                .and_then(|day| day.checked_add_months(Months::new(1)))
                .unwrap_or(current + Duration::days(30))
        };
        let next = candidate.min(end);
        if next <= current {
            break;
        }
        buckets.push((current, next));
        current = next;
    }
    buckets
}

fn labels_breakdown(tasks: &[PersonalKpiTaskDetail]) -> Vec<PersonalKpiLabelSummary> {
    let mut by_label: HashMap<String, PersonalKpiLabelSummary> = HashMap::new();
    for task in tasks {
        // An empty label is the "unlabeled" sentinel; the frontend translates it.
        let labels = if task.labels.is_empty() {
            vec![String::new()]
        } else {
            task.labels.clone()
        };
        for label in labels {
            let entry = by_label
                .entry(label.clone())
                .or_insert_with(|| PersonalKpiLabelSummary {
                    label,
                    task_count: 0,
                    completed_count: 0,
                    total_time_minutes: 0,
                    dev_time_minutes: 0,
                    dev_task_count: 0,
                    qa_time_minutes: 0,
                    qa_task_count: 0,
                    deploy_time_minutes: 0,
                    deploy_task_count: 0,
                    on_time_count: 0,
                    weighted_delivery_points: 0,
                });
            entry.task_count += 1;
            if task.completed_in_period {
                entry.completed_count += 1;
                entry.weighted_delivery_points += importance_rank(&task.importance);
                if task.is_on_time == Some(true) {
                    entry.on_time_count += 1;
                }
                entry.total_time_minutes += task.total_time_minutes.unwrap_or(0);
                for (minutes, total, count) in [
                    (
                        task.dev_time_minutes,
                        &mut entry.dev_time_minutes,
                        &mut entry.dev_task_count,
                    ),
                    (
                        task.qa_time_minutes,
                        &mut entry.qa_time_minutes,
                        &mut entry.qa_task_count,
                    ),
                    (
                        task.deploy_time_minutes,
                        &mut entry.deploy_time_minutes,
                        &mut entry.deploy_task_count,
                    ),
                ] {
                    if let Some(minutes) = minutes {
                        *total += minutes;
                        *count += 1;
                    }
                }
            }
        }
    }
    let mut labels: Vec<PersonalKpiLabelSummary> = by_label.into_values().collect();
    labels.sort_by(|a, b| b.task_count.cmp(&a.task_count).then(a.label.cmp(&b.label)));
    labels
}

fn target_person_ids(input: &PersonalKpiAnalysisInput) -> Option<Vec<String>> {
    let listed: Vec<String> = input
        .person_ids
        .iter()
        .flatten()
        .map(|id| id.trim())
        .filter(|id| !id.is_empty())
        .map(str::to_owned)
        .collect();
    if !listed.is_empty() {
        return Some(listed);
    }
    input
        .person_id
        .as_deref()
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .map(|id| vec![id.to_owned()])
}

pub async fn personal_kpi_analysis(
    pool: &SqlitePool,
    input: PersonalKpiAnalysisInput,
) -> Result<PersonalKpiAnalysis, AppError> {
    if !matches!(input.granularity.as_str(), "weekly" | "monthly" | "custom") {
        return Err(AppError::InvalidInput(
            "granularity must be weekly, monthly, or custom".to_owned(),
        ));
    }
    crate::domain::validate_period(&input.period_start, &input.period_end)?;
    let start = crate::domain::parse_due_at(&input.period_start)?;
    let end = crate::domain::parse_due_at(&input.period_end)?;
    let person_ids = target_person_ids(&input);
    let data = AnalyticsDataset::load(
        pool,
        AnalyticsScope {
            workspace_id: input.workspace_id.clone(),
            period_start: start,
            period_end: end,
            team_id: input.team_id.clone(),
            person_ids: person_ids.clone(),
        },
    )
    .await?;

    let stored = super::settings::load(pool, &input.workspace_id).await?;
    let thresholds = super::settings::resolve_thresholds(input.thresholds.clone(), stored.as_ref());
    let report = Report {
        schedule: super::settings::resolve_schedule(
            data.timezone.clone(),
            super::settings::ScheduleOverrides {
                working_days: input.working_days.clone(),
                start_hour: input.working_start_hour.as_deref(),
                end_hour: input.working_end_hour.as_deref(),
                enabled: input.working_hours_enabled,
            },
            stored.as_ref(),
        )
        .with_availability(&data.availability),
        data: &data,
        thresholds,
        start,
        end,
        as_of: end.min(Utc::now()),
    };

    let facts = report.all_facts();
    let people = report.people_summaries(&facts);

    let total_tasks: Vec<PersonalKpiTaskDetail> =
        facts.iter().map(|f| report.task_detail(f)).collect();
    let completed: Vec<&TaskFacts<'_>> = facts.iter().filter(|f| f.activity.completed).collect();
    let with_duration = completed
        .iter()
        .filter(|f| f.total_minutes.is_some())
        .count() as i64;
    let linked = total_tasks.iter().filter(|t| t.is_jira_linked).count() as i64;
    let coverage = PersonalKpiCoverage {
        task_count: facts.len() as i64,
        task_count_with_duration: with_duration,
        task_count_missing_duration: completed.len() as i64 - with_duration,
        observation_count: data.observations.len() as i64,
        review_count: facts
            .iter()
            .map(|f| report.period_reviews(&f.task.id).count() as i64)
            .sum(),
        evidence_count: data
            .evidence
            .iter()
            .filter(|e| e.created_at < report.as_of)
            .count() as i64,
        people_count: people.len() as i64,
        multi_assignee_task_count: facts
            .iter()
            .filter(|f| f.task.assignee_ids.len() > 1)
            .count() as i64,
        task_count_unlinked_jira: facts.len() as i64 - linked,
        task_count_linked_jira: linked,
    };

    Ok(PersonalKpiAnalysis {
        period_start: input.period_start,
        period_end: input.period_end,
        as_of: report.as_of.to_rfc3339(),
        granularity: input.granularity.clone(),
        person_id: input.person_id,
        person_ids: input.person_ids,
        team_id: input.team_id,
        trend: report.trend(&facts, &input.granularity),
        coverage,
        methodology: METHODOLOGY.iter().map(|key| (*key).to_owned()).collect(),
        thresholds: report.thresholds.clone(),
        global_labels_breakdown: labels_breakdown(&total_tasks),
        total_unlinked_jira_count: facts.len() as i64 - linked,
        total_linked_jira_count: linked,
        total_dev_time_minutes: completed.iter().filter_map(|f| f.stages.development).sum(),
        total_deploy_time_minutes: completed.iter().filter_map(|f| f.stages.release).sum(),
        people,
        total_tasks,
    })
}
