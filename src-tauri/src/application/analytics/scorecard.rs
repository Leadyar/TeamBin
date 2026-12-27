//! The personal scorecard and improvement rules.
//!
//! Every number here is a plain ratio of counted events, so the report can
//! show exactly what each score is made of. Nothing is imputed: a dimension
//! with no measured input has no score.

use crate::domain::types::{
    PersonalImprovement, PersonalReportThresholds, PersonalScoreDimension, PersonalScoreInput,
    PersonalScorecard, StageTimeSummary,
};

/// The stages a person is scored on, with the score input and the improvement
/// rule of each. Waiting is not one of them: when work starts depends on how it
/// is planned, not on the person who does it.
const SCORED_STAGES: [(&str, &str, &str); 3] = [
    ("development", "development_within", "slow_development"),
    ("testing", "testing_within", "slow_testing"),
    ("release", "deploy_wait_within", "slow_deploy_handoff"),
];

/// `hit` out of `total` counted items.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(super) struct Ratio {
    pub hit: i64,
    pub total: i64,
}

impl Ratio {
    pub fn add(&mut self, hit: bool) {
        self.total += 1;
        if hit {
            self.hit += 1;
        }
    }

    pub fn value(self) -> Option<f64> {
        (self.total > 0).then(|| self.hit as f64 / self.total as f64)
    }
}

/// The counted signals for one person, gathered by the personal report.
#[derive(Debug, Clone, Default)]
pub(super) struct PersonSignals {
    /// Tasks whose commitment fell in the period, completed by its end.
    pub committed_delivered: Ratio,
    /// Completed in the period, out of completed plus carried over.
    pub throughput: Ratio,
    /// Completed tasks with a commitment, finished by it.
    pub on_time: Ratio,
    /// Completed or carried-over tasks not postponed during the period.
    pub plan_stability: Ratio,
    /// Rated reviews in the period: (sum of ratings, count).
    pub rating_sum: i64,
    pub rating_count: i64,
    /// Tasks first reviewed in the period whose first review was a clean approval.
    pub first_pass: Ratio,
    /// Tasks in progress at the as-of instant, not stalled.
    pub not_stalled: Ratio,
    /// Time in each stage of the tasks completed in the period.
    pub stages: Vec<StageTimeSummary>,
    /// Completed tasks with at least one piece of evidence.
    pub evidence_coverage: Ratio,
    /// The person's follow-ups due in the period, closed by their due date.
    pub follow_up_reliability: Ratio,
    /// Review flags raised in the period, resolved by the as-of instant.
    pub flag_response: Ratio,
    /// Completed tasks with a known start, so their duration is measurable.
    pub time_tracking: Ratio,
    pub wip_count: i64,
    pub unresolved_problem_count: i64,
    pub overdue_follow_up_count: i64,
    pub late_task_ids: Vec<String>,
    pub postponed_task_ids: Vec<String>,
    pub failed_first_pass_task_ids: Vec<String>,
    pub stalled_task_ids: Vec<String>,
    pub wip_task_ids: Vec<String>,
    pub undocumented_task_ids: Vec<String>,
    pub untracked_task_ids: Vec<String>,
    pub reopened_task_ids: Vec<String>,
}

impl PersonSignals {
    fn rating_input(&self) -> Option<(f64, i64)> {
        // A 1–5 rating maps onto 0–1, so 1 is the floor and 5 the ceiling.
        (self.rating_count > 0).then(|| {
            let average = self.rating_sum as f64 / self.rating_count as f64;
            ((average - 1.0) / 4.0, self.rating_count)
        })
    }

    /// The stages a person is scored on, with their input key and rule code.
    fn scored_stages(
        &self,
    ) -> impl Iterator<Item = (&'static str, &'static str, &StageTimeSummary)> {
        SCORED_STAGES.iter().filter_map(|(stage, input, rule)| {
            let summary = self.stages.iter().find(|s| s.stage == *stage)?;
            Some((*input, *rule, summary))
        })
    }

    fn postponement_rate(&self) -> Ratio {
        Ratio {
            hit: self.plan_stability.total - self.plan_stability.hit,
            total: self.plan_stability.total,
        }
    }
}

fn round1(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

pub(super) fn confidence(sample_size: i64) -> &'static str {
    match sample_size {
        i64::MIN..=0 => "none",
        1..=2 => "low",
        3..=5 => "medium",
        _ => "high",
    }
}

fn confidence_rank(confidence: &str) -> u8 {
    match confidence {
        "high" => 3,
        "medium" => 2,
        "low" => 1,
        _ => 0,
    }
}

fn ratio_input(key: &str, ratio: Ratio) -> Option<PersonalScoreInput> {
    ratio.value().map(|value| PersonalScoreInput {
        key: key.to_owned(),
        value,
        sample_size: ratio.total,
    })
}

/// A dimension scores only the inputs measured on at least `min_sample`
/// items; smaller inputs are still listed but leave the score empty ("not
/// enough data") instead of swinging it to 0 or 100 on one task.
fn dimension(
    key: &str,
    inputs: Vec<Option<PersonalScoreInput>>,
    min_sample: i64,
) -> PersonalScoreDimension {
    let inputs: Vec<PersonalScoreInput> = inputs.into_iter().flatten().collect();
    let counted: Vec<&PersonalScoreInput> = inputs
        .iter()
        .filter(|input| input.sample_size >= min_sample)
        .collect();
    let sample_size = counted
        .iter()
        .map(|input| input.sample_size)
        .max()
        .unwrap_or(0);
    let score = (!counted.is_empty()).then(|| {
        round1(counted.iter().map(|input| input.value).sum::<f64>() / counted.len() as f64 * 100.0)
    });
    PersonalScoreDimension {
        key: key.to_owned(),
        score,
        sample_size,
        confidence: confidence(sample_size).to_owned(),
        inputs,
    }
}

/// Five dimensions, each the mean of its inputs measured on at least
/// `min_sample` items. The overall score is the mean of the scored
/// dimensions and needs at least three of them; its confidence is that of
/// the weakest scored dimension.
pub(super) fn build_scorecard(signals: &PersonSignals, min_sample: i64) -> PersonalScorecard {
    let min_sample = min_sample.max(1);
    let dimensions = vec![
        dimension(
            "delivery",
            vec![
                ratio_input("committed_delivered", signals.committed_delivered),
                ratio_input("throughput", signals.throughput),
            ],
            min_sample,
        ),
        dimension(
            "predictability",
            vec![
                ratio_input("on_time", signals.on_time),
                ratio_input("plan_stability", signals.plan_stability),
            ],
            min_sample,
        ),
        dimension(
            "quality",
            vec![
                signals
                    .rating_input()
                    .map(|(value, sample_size)| PersonalScoreInput {
                        key: "rating".to_owned(),
                        value,
                        sample_size,
                    }),
                ratio_input("first_pass", signals.first_pass),
            ],
            min_sample,
        ),
        dimension(
            "flow",
            std::iter::once(ratio_input("not_stalled", signals.not_stalled))
                .chain(signals.scored_stages().map(|(input, _, stage)| {
                    let within = Ratio {
                        hit: stage.within_limit_count,
                        total: stage.sample_size,
                    };
                    ratio_input(input, within)
                }))
                .collect(),
            min_sample,
        ),
        dimension(
            "collaboration",
            vec![
                ratio_input("evidence_coverage", signals.evidence_coverage),
                ratio_input("follow_up_reliability", signals.follow_up_reliability),
                ratio_input("flag_response", signals.flag_response),
            ],
            min_sample,
        ),
    ];
    let scored: Vec<&PersonalScoreDimension> =
        dimensions.iter().filter(|d| d.score.is_some()).collect();
    let (overall, overall_confidence) = if scored.len() >= 3 {
        let mean = scored.iter().filter_map(|d| d.score).sum::<f64>() / scored.len() as f64;
        let weakest = scored
            .iter()
            .map(|d| d.confidence.as_str())
            .min_by_key(|c| confidence_rank(c))
            .unwrap_or("none");
        (Some(round1(mean)), weakest.to_owned())
    } else {
        (None, "none".to_owned())
    };
    PersonalScorecard {
        overall,
        overall_confidence,
        dimensions,
    }
}

#[allow(clippy::too_many_arguments)]
fn item(
    code: &str,
    kind: &str,
    severity: &str,
    unit: &str,
    value: f64,
    threshold: f64,
    sample_size: i64,
    task_ids: &[String],
) -> PersonalImprovement {
    PersonalImprovement {
        code: code.to_owned(),
        kind: kind.to_owned(),
        severity: severity.to_owned(),
        unit: unit.to_owned(),
        value,
        threshold,
        sample_size,
        task_ids: task_ids.to_vec(),
    }
}

/// Strength level shared by the "keep doing this" rules.
const STRENGTH_LEVEL: f64 = 0.9;

/// Rate and median rules fire only with at least `min_sample` items, so one
/// late task cannot define a person. Count rules fire on any occurrence.
pub(super) fn improvement_rules(
    signals: &PersonSignals,
    thresholds: &PersonalReportThresholds,
) -> Vec<PersonalImprovement> {
    let mut items = Vec::new();
    let enough = |ratio: Ratio| ratio.total >= thresholds.min_sample.max(1);
    let gap_severity = |value: f64, target: f64| {
        if value < target - 0.2 {
            "high"
        } else {
            "medium"
        }
    };

    if let (true, Some(value)) = (enough(signals.on_time), signals.on_time.value()) {
        let target = thresholds.on_time_target;
        if value < target {
            let severity = gap_severity(value, target);
            items.push(item(
                "low_on_time",
                "improvement",
                severity,
                "ratio",
                value,
                target,
                signals.on_time.total,
                &signals.late_task_ids,
            ));
        } else if value >= STRENGTH_LEVEL {
            items.push(item(
                "reliable_delivery",
                "strength",
                "low",
                "ratio",
                value,
                STRENGTH_LEVEL,
                signals.on_time.total,
                &[],
            ));
        }
    }

    let postponement = signals.postponement_rate();
    if let (true, Some(value)) = (enough(postponement), postponement.value()) {
        if value > thresholds.postponement_rate_limit {
            items.push(item(
                "frequent_postponement",
                "improvement",
                "medium",
                "ratio",
                value,
                thresholds.postponement_rate_limit,
                postponement.total,
                &signals.postponed_task_ids,
            ));
        }
    }

    if let (true, Some(value)) = (enough(signals.first_pass), signals.first_pass.value()) {
        let target = thresholds.first_pass_target;
        if value < target {
            let severity = gap_severity(value, target);
            items.push(item(
                "low_first_pass",
                "improvement",
                severity,
                "ratio",
                value,
                target,
                signals.first_pass.total,
                &signals.failed_first_pass_task_ids,
            ));
        } else if value >= STRENGTH_LEVEL {
            items.push(item(
                "clean_first_pass",
                "strength",
                "low",
                "ratio",
                value,
                STRENGTH_LEVEL,
                signals.first_pass.total,
                &[],
            ));
        }
    }

    if !signals.stalled_task_ids.is_empty() {
        let count = signals.stalled_task_ids.len() as i64;
        let severity = if count >= 2 { "high" } else { "medium" };
        items.push(item(
            "stalled_work",
            "improvement",
            severity,
            "count",
            count as f64,
            0.0,
            signals.not_stalled.total,
            &signals.stalled_task_ids,
        ));
    }

    if signals.wip_count > thresholds.wip_limit {
        items.push(item(
            "high_wip",
            "improvement",
            "medium",
            "count",
            signals.wip_count as f64,
            thresholds.wip_limit as f64,
            signals.wip_count,
            &signals.wip_task_ids,
        ));
    }

    for (_, rule, stage) in signals.scored_stages() {
        let limit = stage.limit_minutes as f64;
        let measured = stage.sample_size >= thresholds.min_sample.max(1);
        if let Some(median) = stage
            .median_minutes
            .filter(|median| measured && *median > limit)
        {
            items.push(item(
                rule,
                "improvement",
                "low",
                "minutes",
                median,
                limit,
                stage.sample_size,
                &[],
            ));
        }
    }

    if !signals.reopened_task_ids.is_empty() {
        let count = signals.reopened_task_ids.len() as f64;
        items.push(item(
            "reopened_work",
            "improvement",
            "medium",
            "count",
            count,
            0.0,
            signals.throughput.hit,
            &signals.reopened_task_ids,
        ));
    }

    if signals.overdue_follow_up_count > 0 {
        items.push(item(
            "overdue_follow_ups",
            "improvement",
            "medium",
            "count",
            signals.overdue_follow_up_count as f64,
            0.0,
            signals.follow_up_reliability.total,
            &[],
        ));
    }

    if signals.unresolved_problem_count >= 2 {
        items.push(item(
            "recurring_problems",
            "improvement",
            "medium",
            "count",
            signals.unresolved_problem_count as f64,
            1.0,
            signals.unresolved_problem_count,
            &[],
        ));
    }

    if let (true, Some(value)) = (
        enough(signals.evidence_coverage),
        signals.evidence_coverage.value(),
    ) {
        let target = thresholds.evidence_coverage_target;
        if value < target {
            items.push(item(
                "missing_evidence",
                "improvement",
                "low",
                "ratio",
                value,
                target,
                signals.evidence_coverage.total,
                &signals.undocumented_task_ids,
            ));
        } else if value >= STRENGTH_LEVEL {
            items.push(item(
                "well_documented",
                "strength",
                "low",
                "ratio",
                value,
                STRENGTH_LEVEL,
                signals.evidence_coverage.total,
                &[],
            ));
        }
    }

    if let (true, Some(value)) = (enough(signals.time_tracking), signals.time_tracking.value()) {
        if value < thresholds.time_tracking_target {
            items.push(item(
                "missing_time_tracking",
                "improvement",
                "low",
                "ratio",
                value,
                thresholds.time_tracking_target,
                signals.time_tracking.total,
                &signals.untracked_task_ids,
            ));
        }
    }

    if let (true, Some(value)) = (enough(signals.flag_response), signals.flag_response.value()) {
        if value >= STRENGTH_LEVEL {
            items.push(item(
                "responsive_to_feedback",
                "strength",
                "low",
                "ratio",
                value,
                STRENGTH_LEVEL,
                signals.flag_response.total,
                &[],
            ));
        }
    }

    let rank = |entry: &PersonalImprovement| {
        let kind = u8::from(entry.kind == "strength");
        let severity = match entry.severity.as_str() {
            "high" => 0,
            "medium" => 1,
            _ => 2,
        };
        (kind, severity)
    };
    items.sort_by_key(rank);
    items
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ratio(hit: i64, total: i64) -> Ratio {
        Ratio { hit, total }
    }

    #[test]
    fn scorecard_scores_only_measured_inputs_and_needs_three_dimensions() {
        let signals = PersonSignals {
            on_time: ratio(3, 4),
            rating_sum: 8,
            rating_count: 2,
            ..PersonSignals::default()
        };
        let card = build_scorecard(&signals, 1);
        let predictability = &card.dimensions[1];
        assert_eq!(predictability.score, Some(75.0));
        assert_eq!(predictability.inputs.len(), 1);
        assert_eq!(predictability.confidence, "medium");
        // Average rating 4/5 maps to 75.
        assert_eq!(card.dimensions[2].score, Some(75.0));
        assert_eq!(card.dimensions[2].confidence, "low");
        assert_eq!(card.dimensions[0].score, None);
        assert_eq!(card.dimensions[0].confidence, "none");
        assert_eq!(card.overall, None);

        let signals = PersonSignals {
            throughput: ratio(6, 6),
            evidence_coverage: ratio(1, 2),
            ..signals
        };
        let card = build_scorecard(&signals, 1);
        // (100 + 75 + 75 + 50) / 4
        assert_eq!(card.overall, Some(75.0));
        assert_eq!(card.overall_confidence, "low");

        // With the default minimum of 3 items, the 2-rating quality and the
        // 2-task collaboration inputs no longer score: they show as "not
        // enough data", and two scored dimensions are too few for an overall.
        let card = build_scorecard(&signals, 3);
        assert_eq!(card.dimensions[2].score, None);
        assert_eq!(card.dimensions[2].inputs.len(), 1);
        assert_eq!(card.dimensions[4].score, None);
        assert_eq!(card.dimensions[1].score, Some(75.0));
        assert_eq!(card.overall, None);
    }

    fn stage(stage: &str, median: f64, within: i64, sample: i64) -> StageTimeSummary {
        StageTimeSummary {
            stage: stage.to_owned(),
            median_minutes: (sample > 0).then_some(median),
            sample_size: sample,
            limit_minutes: 540,
            within_limit_count: within,
        }
    }

    #[test]
    fn flow_scores_the_share_of_tasks_within_each_stage_limit() {
        let signals = PersonSignals {
            not_stalled: ratio(4, 4),
            stages: vec![
                // Waiting is shown to the team but never scored.
                stage("waiting", 9000.0, 0, 10),
                stage("development", 300.0, 8, 10),
                stage("testing", 900.0, 1, 5),
                // Two tasks are too few to score.
                stage("release", 900.0, 0, 2),
            ],
            ..PersonSignals::default()
        };
        let flow = &build_scorecard(&signals, 3).dimensions[3];
        let inputs: Vec<(&str, i64)> = flow
            .inputs
            .iter()
            .map(|input| (input.key.as_str(), input.sample_size))
            .collect();
        assert_eq!(
            inputs,
            [
                ("not_stalled", 4),
                ("development_within", 10),
                ("testing_within", 5),
                ("deploy_wait_within", 2)
            ]
        );
        // (100 + 80 + 20) / 3
        assert_eq!(flow.score, Some(66.7));

        let rules = improvement_rules(&signals, &PersonalReportThresholds::default());
        let codes: Vec<&str> = rules.iter().map(|rule| rule.code.as_str()).collect();
        assert_eq!(codes, ["slow_testing"]);
        assert_eq!((rules[0].value, rules[0].threshold), (900.0, 540.0));
    }

    #[test]
    fn a_stage_nobody_measured_has_no_score() {
        let signals = PersonSignals {
            stages: vec![
                stage("development", 300.0, 3, 3),
                stage("testing", 0.0, 0, 0),
            ],
            ..PersonSignals::default()
        };
        let flow = &build_scorecard(&signals, 3).dimensions[3];
        assert_eq!(flow.inputs.len(), 1);
        assert_eq!(flow.score, Some(100.0));
    }

    #[test]
    fn rules_wait_for_a_sample_and_report_strengths_last() {
        let thresholds = PersonalReportThresholds::default();
        let small = PersonSignals {
            on_time: ratio(0, 2),
            ..PersonSignals::default()
        };
        assert!(improvement_rules(&small, &thresholds).is_empty());

        let signals = PersonSignals {
            on_time: ratio(1, 4),
            late_task_ids: vec!["a".into(), "b".into(), "c".into()],
            first_pass: ratio(5, 5),
            stalled_task_ids: vec!["s".into()],
            not_stalled: ratio(1, 2),
            wip_count: 4,
            wip_task_ids: vec!["w".into()],
            ..PersonSignals::default()
        };
        let items = improvement_rules(&signals, &thresholds);
        let codes: Vec<&str> = items.iter().map(|i| i.code.as_str()).collect();
        assert_eq!(
            codes,
            [
                "low_on_time",
                "stalled_work",
                "high_wip",
                "clean_first_pass"
            ]
        );
        assert_eq!(items[0].severity, "high");
        assert_eq!(items[0].task_ids.len(), 3);
        assert_eq!(items[3].kind, "strength");
    }
}
