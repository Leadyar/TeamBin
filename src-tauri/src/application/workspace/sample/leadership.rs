//! The lead's side of the sample workspace: 1:1s, follow-ups, and a
//! post-mortem. Goes through the normal use cases, so the sample cannot hold
//! anything the app itself would refuse.

use chrono::{DateTime, Duration, Utc};
use sqlx::SqlitePool;

use crate::application::competencies::{
    competency_list, one_on_one_score_save, CompetencyScoreSaveInput,
};
use crate::application::followups::{
    follow_up_action_create, follow_up_action_set_status, follow_up_add_update,
};
use crate::application::meetings::{
    meeting_note_save, one_on_one_cadence_set, MeetingNoteSaveInput, OneOnOneCadenceInput,
};
use crate::application::post_mortems::{
    post_mortem_save, PostMortemSaveInput, PostMortemSections, TimelineEntry,
};
use crate::domain::types::{
    AddFollowUpUpdateInput, CreateFollowUpActionInput, SetFollowUpActionStatusInput,
    WorkspaceIdInput,
};
use crate::error::AppError;

pub(super) struct SamplePeople<'a> {
    pub sara: &'a str,
    pub ali: &'a str,
    pub mina: &'a str,
}

struct Seeder<'a> {
    pool: &'a SqlitePool,
    workspace_id: &'a str,
    now: DateTime<Utc>,
}

struct FollowUp<'a> {
    title: &'a str,
    description: &'a str,
    /// `None` is the lead.
    owner: Option<&'a str>,
    due_in_days: i64,
    priority: &'a str,
    note_id: Option<&'a str>,
}

impl Seeder<'_> {
    fn day(&self, offset: i64) -> String {
        (self.now + Duration::days(offset)).to_rfc3339()
    }

    async fn cadence(&self, person_id: &str, days: i64) -> Result<(), AppError> {
        one_on_one_cadence_set(
            self.pool,
            OneOnOneCadenceInput {
                workspace_id: self.workspace_id.to_owned(),
                person_id: person_id.to_owned(),
                cadence_days: Some(days),
            },
        )
        .await
    }

    async fn one_on_one(
        &self,
        person_id: &str,
        day: i64,
        agenda: &str,
        notes: &str,
    ) -> Result<String, AppError> {
        let note = meeting_note_save(
            self.pool,
            MeetingNoteSaveInput {
                workspace_id: self.workspace_id.to_owned(),
                id: None,
                kind: "one_on_one".to_owned(),
                person_id: Some(person_id.to_owned()),
                calendar_event_id: None,
                title: None,
                held_at: Some(self.day(day)),
                agenda: agenda.to_owned(),
                notes: notes.to_owned(),
            },
        )
        .await?;
        Ok(note.id)
    }

    /// `scores` are (built-in competency, self, lead).
    async fn scores(&self, note_id: &str, scores: &[(&str, i64, i64)]) -> Result<(), AppError> {
        for (key, self_score, lead_score) in scores {
            one_on_one_score_save(
                self.pool,
                CompetencyScoreSaveInput {
                    workspace_id: self.workspace_id.to_owned(),
                    meeting_note_id: note_id.to_owned(),
                    competency_id: format!("{}:{key}", self.workspace_id),
                    self_score: Some(*self_score),
                    lead_score: Some(*lead_score),
                    note: String::new(),
                },
            )
            .await?;
        }
        Ok(())
    }

    async fn follow_up(&self, item: FollowUp<'_>) -> Result<String, AppError> {
        let action = follow_up_action_create(
            self.pool,
            CreateFollowUpActionInput {
                workspace_id: self.workspace_id.to_owned(),
                task_instance_id: None,
                title: item.title.to_owned(),
                description: item.description.to_owned(),
                owner_type: if item.owner.is_some() {
                    "person"
                } else {
                    "self"
                }
                .to_owned(),
                assignee_person_id: item.owner.map(str::to_owned),
                due_at: self.day(item.due_in_days),
                priority: Some(item.priority.to_owned()),
                meeting_note_id: item.note_id.map(str::to_owned),
            },
        )
        .await?;
        Ok(action.id)
    }

    async fn set_status(
        &self,
        id: String,
        status: &str,
        resolution: Option<&str>,
    ) -> Result<(), AppError> {
        follow_up_action_set_status(
            self.pool,
            SetFollowUpActionStatusInput {
                workspace_id: self.workspace_id.to_owned(),
                id,
                status: status.to_owned(),
                resolution_notes: resolution.map(str::to_owned),
                create_task: None,
            },
        )
        .await?;
        Ok(())
    }
}

pub(super) async fn seed(
    pool: &SqlitePool,
    workspace_id: &str,
    people: SamplePeople<'_>,
    is_fa: bool,
    now: DateTime<Utc>,
) -> Result<(), AppError> {
    let t = |en: &'static str, fa: &'static str| if is_fa { fa } else { en };
    let seeder = Seeder {
        pool,
        workspace_id,
        now,
    };
    // Listing creates the built-in competencies that the scores refer to.
    competency_list(
        pool,
        WorkspaceIdInput {
            workspace_id: workspace_id.to_owned(),
        },
    )
    .await?;

    // Sara: on schedule, with two scored 1:1s to compare.
    seeder.cadence(people.sara, 14).await?;
    let earlier = seeder
        .one_on_one(
            people.sara,
            -19,
            t("Release plan, workload", "برنامهٔ انتشار، حجم کار"),
            t(
                "Two projects at once is too much. We agreed to move the design system work to next month.",
                "دو پروژهٔ هم‌زمان زیاد است. قرار شد کار دیزاین‌سیستم به ماه بعد برود.",
            ),
        )
        .await?;
    seeder
        .scores(
            &earlier,
            &[
                ("ownership", 7, 7),
                ("reliability", 7, 8),
                ("estimation", 6, 5),
                ("communication", 7, 6),
            ],
        )
        .await?;
    let latest = seeder
        .one_on_one(
            people.sara,
            -5,
            t(
                "Metrics access, estimates, mentoring",
                "دسترسی به متریک‌ها، تخمین‌ها، منتورینگ",
            ),
            t(
                "Estimates are better since tasks are split earlier. Sara would like to mentor the next new colleague. I promised to sort out the metrics access.",
                "از وقتی کارها زودتر شکسته می‌شوند، تخمین‌ها بهتر شده است. سارا دوست دارد منتور همکار جدید بعدی باشد. قول دادم دسترسی به متریک‌ها را پیگیری کنم.",
            ),
        )
        .await?;
    seeder
        .scores(
            &latest,
            &[
                ("ownership", 8, 8),
                ("reliability", 8, 8),
                ("estimation", 7, 7),
                ("communication", 7, 7),
            ],
        )
        .await?;

    // Ali: the next 1:1 is overdue.
    seeder.cadence(people.ali, 14).await?;
    let ali_note = seeder
        .one_on_one(
            people.ali,
            -23,
            t("Architecture walkthrough", "جلسهٔ مرور معماری"),
            t(
                "Ali wants to present the new page structure to both teams.",
                "علی می‌خواهد ساختار جدید صفحه‌ها را برای هر دو تیم ارائه کند.",
            ),
        )
        .await?;

    seeder
        .follow_up(FollowUp {
            title: t(
                "Ask the platform team for read access to the metrics",
                "گرفتن دسترسی خواندن متریک‌ها از تیم پلتفرم",
            ),
            description: t(
                "Promised to Sara in the last 1:1.",
                "در آخرین یک‌به‌یک به سارا قول داده شد.",
            ),
            owner: None,
            due_in_days: -2,
            priority: "high",
            note_id: Some(&latest),
        })
        .await?;
    let walkthrough = seeder
        .follow_up(FollowUp {
            title: t(
                "Agree on a date for the architecture walkthrough",
                "تعیین تاریخ جلسهٔ مرور معماری",
            ),
            description: t(
                "Both teams should be able to join.",
                "هر دو تیم باید بتوانند شرکت کنند.",
            ),
            owner: Some(people.ali),
            due_in_days: 2,
            priority: "medium",
            note_id: Some(&ali_note),
        })
        .await?;
    follow_up_add_update(
        pool,
        AddFollowUpUpdateInput {
            workspace_id: workspace_id.to_owned(),
            follow_up_action_id: walkthrough.clone(),
            author_person_id: Some(people.ali.to_owned()),
            notes: t(
                "Two dates proposed, waiting for the operations team.",
                "دو تاریخ پیشنهاد شد؛ منتظر پاسخ تیم عملیات.",
            )
            .to_owned(),
        },
    )
    .await?;
    seeder.set_status(walkthrough, "in_progress", None).await?;
    seeder
        .follow_up(FollowUp {
            title: t(
                "Collect feedback on the onboarding guide",
                "جمع‌آوری بازخورد دربارهٔ راهنمای همکاران جدید",
            ),
            description: t(
                "Ask the last two people who joined.",
                "از دو نفری که تازه پیوسته‌اند بپرس.",
            ),
            owner: Some(people.mina),
            due_in_days: 4,
            priority: "low",
            note_id: None,
        })
        .await?;
    let vendor = seeder
        .follow_up(FollowUp {
            title: t(
                "Confirm the maintenance window with support",
                "هماهنگی بازهٔ نگهداری با پشتیبانی",
            ),
            description: "",
            owner: None,
            due_in_days: -1,
            priority: "medium",
            note_id: None,
        })
        .await?;
    seeder
        .set_status(
            vendor,
            "completed",
            Some(t(
                "Confirmed for Sunday morning.",
                "برای صبح یکشنبه تأیید شد.",
            )),
        )
        .await?;

    // A finished post-mortem with one action still open.
    let started = now - Duration::days(6);
    let at = |minutes: i64| Some((started + Duration::minutes(minutes)).to_rfc3339());
    let entry = |minutes: i64, en, fa| TimelineEntry {
        at: at(minutes),
        text: t(en, fa).to_owned(),
    };
    let post_mortem = post_mortem_save(
        pool,
        PostMortemSaveInput {
            workspace_id: workspace_id.to_owned(),
            id: None,
            title: Some(
                t(
                    "Checkout was slow for 40 minutes after a release",
                    "کندی ۴۰ دقیقه‌ای پرداخت پس از انتشار",
                )
                .to_owned(),
            ),
            held_at: Some(seeder.day(-4)),
            calendar_event_id: None,
            notes: String::new(),
            sections: PostMortemSections {
                status: "final".to_owned(),
                severity: Some("high".to_owned()),
                facilitator_person_id: Some(people.sara.to_owned()),
                participant_ids: vec![people.sara.to_owned(), people.ali.to_owned()],
                affected: t("Checkout, web and mobile", "پرداخت، وب و موبایل").to_owned(),
                started_at: at(0),
                detected_at: at(12),
                resolved_at: at(40),
                summary: t(
                    "A release added a query without an index. Checkout pages took up to nine seconds until we rolled back.",
                    "در یک انتشار، کوئری بدون ایندکس اضافه شد. تا زمان بازگردانی، صفحه‌های پرداخت تا نُه ثانیه طول می‌کشید.",
                )
                .to_owned(),
                impact: t(
                    "Some customers gave up during payment. No data was lost.",
                    "برخی مشتری‌ها پرداخت را رها کردند. داده‌ای از دست نرفت.",
                )
                .to_owned(),
                timeline: vec![
                    entry(0, "Release finished", "انتشار تمام شد"),
                    entry(12, "Support reported slow payments", "پشتیبانی کندی پرداخت را گزارش کرد"),
                    entry(25, "Slow query found", "کوئری کند پیدا شد"),
                    entry(40, "Rolled back, times normal again", "بازگردانی شد و زمان‌ها عادی شد"),
                ],
                root_causes: t(
                    "The query was tested only with a small database.",
                    "کوئری فقط با پایگاه‌دادهٔ کوچک آزمایش شده بود.",
                )
                .to_owned(),
                went_well: t(
                    "The rollback took two minutes.",
                    "بازگردانی دو دقیقه طول کشید.",
                )
                .to_owned(),
                went_wrong: t(
                    "Support noticed it before our monitoring did.",
                    "پشتیبانی زودتر از مانیتورینگ ما متوجه شد.",
                )
                .to_owned(),
                lessons: t(
                    "Check new queries against realistic data before a release.",
                    "کوئری‌های جدید را پیش از انتشار با دادهٔ واقع‌نما بررسی کنیم.",
                )
                .to_owned(),
                ..PostMortemSections::default()
            },
        },
    )
    .await?;
    seeder
        .follow_up(FollowUp {
            title: t(
                "Add an alert for slow checkout responses",
                "افزودن هشدار برای کندی پاسخ پرداخت",
            ),
            description: "",
            owner: Some(people.sara),
            due_in_days: 3,
            priority: "high",
            note_id: Some(&post_mortem.note.id),
        })
        .await?;
    Ok(())
}
