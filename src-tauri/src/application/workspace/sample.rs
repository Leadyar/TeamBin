mod leadership;

use chrono::Utc;
use sqlx::SqlitePool;
use uuid::Uuid;

use super::DEFAULT_WORKSPACE_COLOR;
use crate::application::analytics::{kpi_snapshot_generate, report_snapshot_generate};
use crate::domain::timezone::validate_timezone;
use crate::domain::types::{
    KpiPeriodInput, ReportGenerateInput, SeedSampleWorkspaceInput, Workspace,
};
use crate::domain::{normalize_optional, parse_due_at};
use crate::error::AppError;

pub async fn seed_sample_workspace(
    pool: &SqlitePool,
    input: SeedSampleWorkspaceInput,
) -> Result<Workspace, AppError> {
    let is_fa = input
        .locale
        .as_deref()
        .map(|loc| {
            let l = loc.trim().to_ascii_lowercase();
            l.starts_with("fa") || l.contains("persian") || l.contains("farsi")
        })
        .unwrap_or(false);

    let default_ws_name = if is_fa {
        "تمرکز و تحویل روزانه"
    } else {
        "Daily Focus"
    };
    let ws_name = normalize_optional(input.name).unwrap_or_else(|| default_ws_name.to_owned());
    let default_tz = if is_fa { "Asia/Tehran" } else { "UTC" };
    let tz = normalize_optional(input.timezone).unwrap_or_else(|| default_tz.to_owned());
    validate_timezone(&tz)?;

    let mut tx = pool.begin().await?;
    let ws_id = Uuid::new_v4().to_string();
    let now = Utc::now();
    let now_str = now.to_rfc3339();
    let three_days_ago = (now - chrono::Duration::days(3)).to_rfc3339();
    let two_days_ago = (now - chrono::Duration::days(2)).to_rfc3339();
    let yesterday = (now - chrono::Duration::days(1)).to_rfc3339();
    let tomorrow = (now + chrono::Duration::days(1)).to_rfc3339();
    let in_two_days = (now + chrono::Duration::days(2)).to_rfc3339();
    let in_four_days = (now + chrono::Duration::days(4)).to_rfc3339();
    let in_seven_days = (now + chrono::Duration::days(7)).to_rfc3339();

    let workspace_color = DEFAULT_WORKSPACE_COLOR;
    sqlx::query(
        "INSERT INTO workspaces (id, name, timezone, color, created_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(&ws_id)
    .bind(&ws_name)
    .bind(&tz)
    .bind(workspace_color)
    .bind(&now_str)
    .execute(&mut *tx)
    .await?;

    let team_ops = Uuid::new_v4().to_string();
    let team_product = Uuid::new_v4().to_string();
    let (team_ops_name, team_prod_name) = if is_fa {
        ("زیرساخت و عملیات", "محصول و رابط کاربری")
    } else {
        ("Operations & Delivery", "Core Product")
    };
    for (tid, tname, tcolor) in [
        (&team_ops, team_ops_name, "#0d9488"),
        (&team_product, team_prod_name, "#3b82f6"),
    ] {
        sqlx::query(
            "INSERT INTO teams (id, workspace_id, name, color, created_at) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(tid)
        .bind(&ws_id)
        .bind(tname)
        .bind(tcolor)
        .bind(&now_str)
        .execute(&mut *tx)
        .await?;
    }

    let sara_id = Uuid::new_v4().to_string();
    let ali_id = Uuid::new_v4().to_string();
    let mina_id = Uuid::new_v4().to_string();

    struct SeedPersonSpec<'a> {
        id: &'a str,
        team_id: &'a str,
        first: &'a str,
        last: &'a str,
        display: &'a str,
        email: &'a str,
        role: &'a str,
    }

    let people_seed = if is_fa {
        vec![
            SeedPersonSpec {
                id: &sara_id,
                team_id: &team_product,
                first: "سارا",
                last: "نوری",
                display: "سارا نوری",
                email: "sara@example.org",
                role: "مدیر فنی و راهبر نرم‌افزار",
            },
            SeedPersonSpec {
                id: &ali_id,
                team_id: &team_ops,
                first: "علی",
                last: "رضایی",
                display: "علی رضایی",
                email: "ali@example.org",
                role: "توسعه‌دهنده ارشد فرانت‌اند",
            },
            SeedPersonSpec {
                id: &mina_id,
                team_id: &team_product,
                first: "مینا",
                last: "کریمی",
                display: "مینا کریمی",
                email: "mina@example.org",
                role: "طراح محصول و تجربه کاربری",
            },
        ]
    } else {
        vec![
            SeedPersonSpec {
                id: &sara_id,
                team_id: &team_product,
                first: "Sara",
                last: "Nouri",
                display: "Sara Nouri",
                email: "sara@example.org",
                role: "Tech Lead & Architect",
            },
            SeedPersonSpec {
                id: &ali_id,
                team_id: &team_ops,
                first: "Ali",
                last: "Rezaei",
                display: "Ali Rezaei",
                email: "ali@example.org",
                role: "Senior Frontend Engineer",
            },
            SeedPersonSpec {
                id: &mina_id,
                team_id: &team_product,
                first: "Mina",
                last: "Karimi",
                display: "Mina Karimi",
                email: "mina@example.org",
                role: "Product Designer",
            },
        ]
    };

    for p in people_seed {
        sqlx::query(
            "INSERT INTO people (id, workspace_id, team_id, first_name, last_name, display_name, avatar_url, email, role, created_at)
             VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)",
        )
        .bind(p.id)
        .bind(&ws_id)
        .bind(p.team_id)
        .bind(p.first)
        .bind(p.last)
        .bind(p.display)
        .bind(p.email)
        .bind(p.role)
        .bind(&now_str)
        .execute(&mut *tx)
        .await?;
    }

    let daily_checklist_id = Uuid::new_v4().to_string();
    let weekly_checklist_id = Uuid::new_v4().to_string();
    let (daily_chk_name, weekly_chk_name) = if is_fa {
        ("چک‌لیست تمرکز روزانه", "مرور و جمع‌بندی هفتگی")
    } else {
        ("Daily Focus Checklist", "Weekly Wrap-up")
    };
    for (cid, cname, rec) in [
        (&daily_checklist_id, daily_chk_name, "daily"),
        (&weekly_checklist_id, weekly_chk_name, "weekly"),
    ] {
        sqlx::query(
            "INSERT INTO checklist_templates (id, workspace_id, name, recurrence_type, active, created_at)
             VALUES (?, ?, ?, ?, 1, ?)",
        )
        .bind(cid)
        .bind(&ws_id)
        .bind(cname)
        .bind(rec)
        .bind(&now_str)
        .execute(&mut *tx)
        .await?;
    }

    let daily_chk_inst_id = Uuid::new_v4().to_string();
    let weekly_chk_inst_id = Uuid::new_v4().to_string();
    for (iid, tpl_ref, p_start, p_end) in [
        (&daily_chk_inst_id, &daily_checklist_id, &now_str, &tomorrow),
        (
            &weekly_chk_inst_id,
            &weekly_checklist_id,
            &three_days_ago,
            &in_four_days,
        ),
    ] {
        sqlx::query(
            "INSERT INTO checklist_instances (id, workspace_id, template_id, period_start, period_end, created_at)
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(iid)
        .bind(&ws_id)
        .bind(tpl_ref)
        .bind(p_start)
        .bind(p_end)
        .bind(&now_str)
        .execute(&mut *tx)
        .await?;
    }

    struct SeedTaskSpec<'a> {
        title: &'a str,
        desc: Option<&'a str>,
        assignee: Option<String>,
        imp: &'a str,
        vis: &'a str,
        orig_due: String,
        due: String,
        deadline: Option<String>,
        start_at: Option<String>,
        completed_at: Option<String>,
        exec: &'a str,
        ver: &'a str,
        chk_tpl: Option<String>,
        chk_inst: Option<String>,
    }

    let tasks_seed = if is_fa {
        vec![
            SeedTaskSpec {
                title: "بررسی آمادگی استقرار و هشدارهای تأخیر سیستم",
                desc: Some(
                    "بررسی زمان پاسخگویی چارک ۹۵ (p95) و بودجه خطای سرویس‌ها قبل از تحویل نسخه.",
                ),
                assignee: Some(sara_id.clone()),
                imp: "critical",
                vis: "observable",
                orig_due: now_str.clone(),
                due: now_str.clone(),
                deadline: Some(now_str.clone()),
                start_at: Some(two_days_ago.clone()),
                completed_at: None,
                exec: "in_progress",
                ver: "unverified",
                chk_tpl: Some(daily_checklist_id.clone()),
                chk_inst: Some(daily_chk_inst_id.clone()),
            },
            SeedTaskSpec {
                title: "تکمیل مستندات راهنمای همکاران جدید و بازبینی نکات",
                desc: Some("به‌روزرسانی راهنمای راه‌اندازی سریع، اسکرین‌شات‌ها و لینک‌های چک‌لیست."),
                assignee: Some(ali_id.clone()),
                imp: "high",
                vis: "observable",
                orig_due: yesterday.clone(),
                due: now_str.clone(),
                deadline: Some(tomorrow.clone()),
                start_at: Some(yesterday.clone()),
                completed_at: None,
                exec: "in_progress",
                ver: "unverified",
                chk_tpl: None,
                chk_inst: None,
            },
            SeedTaskSpec {
                title: "جلسه ۱:۱ همگام‌سازی و اولویت‌بندی اهداف اسپرینت",
                desc: Some("بررسی ظرفیت کاری، تعهدات پیش‌رو و رفع موانع موجود."),
                assignee: Some(mina_id.clone()),
                imp: "medium",
                vis: "non_observable",
                orig_due: now_str.clone(),
                due: now_str.clone(),
                deadline: None,
                start_at: Some(now_str.clone()),
                completed_at: Some(now_str.clone()),
                exec: "completed",
                ver: "approved",
                chk_tpl: None,
                chk_inst: None,
            },
            SeedTaskSpec {
                title: "برنامه‌ریزی و اولویت‌بندی اهداف یادگیری فصل جاری",
                desc: Some("تنظیم اهداف شخصی و مهارت‌های مورد نیاز برای فصل آینده."),
                assignee: None,
                imp: "medium",
                vis: "non_observable",
                orig_due: now_str.clone(),
                due: now_str.clone(),
                deadline: None,
                start_at: None,
                completed_at: None,
                exec: "pending",
                ver: "unverified",
                chk_tpl: None,
                chk_inst: None,
            },
            SeedTaskSpec {
                title: "آرشیو پوشه‌ها و مستندات هفتگی انجام‌شده",
                desc: Some("پاک‌سازی دوره‌ای و مرتب‌سازی فضای کاری تیم."),
                assignee: Some(ali_id.clone()),
                imp: "low",
                vis: "observable",
                orig_due: yesterday.clone(),
                due: yesterday.clone(),
                deadline: None,
                start_at: Some(two_days_ago.clone()),
                completed_at: Some(yesterday.clone()),
                exec: "completed",
                ver: "approved",
                chk_tpl: Some(daily_checklist_id.clone()),
                chk_inst: Some(daily_chk_inst_id.clone()),
            },
            SeedTaskSpec {
                title: "بررسی فرآیند بازیابی بکاپ‌های خودکار دیتابیس",
                desc: Some("تأیید یکپارچگی داده‌ها و تست سناریوی بازگردانی پشتیبان دیشب."),
                assignee: Some(sara_id.clone()),
                imp: "high",
                vis: "observable",
                orig_due: yesterday.clone(),
                due: yesterday.clone(),
                deadline: Some(yesterday.clone()),
                start_at: Some(two_days_ago.clone()),
                completed_at: None,
                exec: "in_progress",
                ver: "unverified",
                chk_tpl: None,
                chk_inst: None,
            },
            SeedTaskSpec {
                title: "اعمال مایگریشن اسکیما و اجرای تست‌های دود (Smoke Tests)",
                desc: Some(
                    "مایگریشن تغییرات دیتابیس با موفقیت و بدون قطعی در پنجره استقرار انجام شد.",
                ),
                assignee: Some(sara_id.clone()),
                imp: "high",
                vis: "observable",
                orig_due: three_days_ago.clone(),
                due: two_days_ago.clone(),
                deadline: None,
                start_at: Some(three_days_ago.clone()),
                completed_at: Some(two_days_ago.clone()),
                exec: "completed",
                ver: "approved",
                chk_tpl: Some(weekly_checklist_id.clone()),
                chk_inst: Some(weekly_chk_inst_id.clone()),
            },
            SeedTaskSpec {
                title: "آماده‌سازی راهنمای تحویل و سناریوی بازگشت (Rollback)",
                desc: Some("مستندسازی گام‌های بازگشت نسخه قبل از انتشار نهایی فردا."),
                assignee: Some(sara_id.clone()),
                imp: "high",
                vis: "observable",
                orig_due: tomorrow.clone(),
                due: tomorrow.clone(),
                deadline: Some(in_two_days.clone()),
                start_at: None,
                completed_at: None,
                exec: "pending",
                ver: "unverified",
                chk_tpl: None,
                chk_inst: None,
            },
            SeedTaskSpec {
                title: "انتشار تغییرات و یادداشت نسخه هفتگی (Changelog)",
                desc: Some("اشتراک‌گذاری ویژگی‌های جدید و ارتقای وابستگی‌ها با تیم."),
                assignee: Some(ali_id.clone()),
                imp: "medium",
                vis: "observable",
                orig_due: in_two_days.clone(),
                due: in_two_days.clone(),
                deadline: None,
                start_at: None,
                completed_at: None,
                exec: "pending",
                ver: "unverified",
                chk_tpl: Some(weekly_checklist_id.clone()),
                chk_inst: Some(weekly_chk_inst_id.clone()),
            },
            SeedTaskSpec {
                title: "پاک‌سازی برنچ‌ها و فیچرفلگ‌های منسوخ‌شده",
                desc: Some("خلوت کردن بورد و کدهای قدیمی پیش از جمع‌بندی پایان هفته."),
                assignee: Some(mina_id.clone()),
                imp: "medium",
                vis: "non_observable",
                orig_due: in_four_days.clone(),
                due: in_four_days.clone(),
                deadline: None,
                start_at: None,
                completed_at: None,
                exec: "pending",
                ver: "unverified",
                chk_tpl: None,
                chk_inst: None,
            },
            SeedTaskSpec {
                title: "آماده‌سازی پیش‌نویس جلسه معماری نرم‌افزار",
                desc: Some("تنظیم گزارش تصمیمات معماری (ADR) و مقایسه راهکارهای فنی."),
                assignee: Some(sara_id.clone()),
                imp: "high",
                vis: "observable",
                orig_due: in_seven_days.clone(),
                due: in_seven_days.clone(),
                deadline: None,
                start_at: None,
                completed_at: None,
                exec: "pending",
                ver: "unverified",
                chk_tpl: None,
                chk_inst: None,
            },
        ]
    } else {
        vec![
            SeedTaskSpec {
                title: "Verify release readiness & latency alerts",
                desc: Some("Confirm API p95 response times and error budgets before handoff."),
                assignee: Some(sara_id.clone()),
                imp: "critical",
                vis: "observable",
                orig_due: now_str.clone(),
                due: now_str.clone(),
                deadline: Some(now_str.clone()),
                start_at: Some(two_days_ago.clone()),
                completed_at: None,
                exec: "in_progress",
                ver: "unverified",
                chk_tpl: Some(daily_checklist_id.clone()),
                chk_inst: Some(daily_chk_inst_id.clone()),
            },
            SeedTaskSpec {
                title: "Finalize onboarding guide & review notes",
                desc: Some("Polish quick-start steps, screenshots, and checklist references."),
                assignee: Some(ali_id.clone()),
                imp: "high",
                vis: "observable",
                orig_due: yesterday.clone(),
                due: now_str.clone(),
                deadline: Some(tomorrow.clone()),
                start_at: Some(yesterday.clone()),
                completed_at: None,
                exec: "in_progress",
                ver: "unverified",
                chk_tpl: None,
                chk_inst: None,
            },
            SeedTaskSpec {
                title: "1:1 sync & sprint priority alignment",
                desc: Some("Review upcoming commitments, blockers, and capacity."),
                assignee: Some(mina_id.clone()),
                imp: "medium",
                vis: "non_observable",
                orig_due: now_str.clone(),
                due: now_str.clone(),
                deadline: None,
                start_at: Some(now_str.clone()),
                completed_at: Some(now_str.clone()),
                exec: "completed",
                ver: "approved",
                chk_tpl: None,
                chk_inst: None,
            },
            SeedTaskSpec {
                title: "Draft personal Q4 reading & focus priorities",
                desc: Some("Unassigned personal planning item for today."),
                assignee: None,
                imp: "medium",
                vis: "non_observable",
                orig_due: now_str.clone(),
                due: now_str.clone(),
                deadline: None,
                start_at: None,
                completed_at: None,
                exec: "pending",
                ver: "unverified",
                chk_tpl: None,
                chk_inst: None,
            },
            SeedTaskSpec {
                title: "Archive completed weekly folders",
                desc: Some("Routine workspace hygiene check."),
                assignee: Some(ali_id.clone()),
                imp: "low",
                vis: "observable",
                orig_due: yesterday.clone(),
                due: yesterday.clone(),
                deadline: None,
                start_at: Some(two_days_ago.clone()),
                completed_at: Some(yesterday.clone()),
                exec: "completed",
                ver: "approved",
                chk_tpl: Some(daily_checklist_id.clone()),
                chk_inst: Some(daily_chk_inst_id.clone()),
            },
            SeedTaskSpec {
                title: "Audit nightly SQLite backup restore drill",
                desc: Some("Carried over from yesterday to confirm checksum integrity."),
                assignee: Some(sara_id.clone()),
                imp: "high",
                vis: "observable",
                orig_due: yesterday.clone(),
                due: yesterday.clone(),
                deadline: Some(yesterday.clone()),
                start_at: Some(two_days_ago.clone()),
                completed_at: None,
                exec: "in_progress",
                ver: "unverified",
                chk_tpl: None,
                chk_inst: None,
            },
            SeedTaskSpec {
                title: "Ship schema migration & integration smoke suite",
                desc: Some("Completed cleanly after Tuesday deployment window."),
                assignee: Some(sara_id.clone()),
                imp: "high",
                vis: "observable",
                orig_due: three_days_ago.clone(),
                due: two_days_ago.clone(),
                deadline: None,
                start_at: Some(three_days_ago.clone()),
                completed_at: Some(two_days_ago.clone()),
                exec: "completed",
                ver: "approved",
                chk_tpl: Some(weekly_checklist_id.clone()),
                chk_inst: Some(weekly_chk_inst_id.clone()),
            },
            SeedTaskSpec {
                title: "Prepare handoff & contingency notes",
                desc: Some("Document rollback steps before tomorrow's release."),
                assignee: Some(sara_id.clone()),
                imp: "high",
                vis: "observable",
                orig_due: tomorrow.clone(),
                due: tomorrow.clone(),
                deadline: Some(in_two_days.clone()),
                start_at: None,
                completed_at: None,
                exec: "pending",
                ver: "unverified",
                chk_tpl: None,
                chk_inst: None,
            },
            SeedTaskSpec {
                title: "Publish weekly release changelog",
                desc: Some("Share highlights and dependency upgrades with collaborators."),
                assignee: Some(ali_id.clone()),
                imp: "medium",
                vis: "observable",
                orig_due: in_two_days.clone(),
                due: in_two_days.clone(),
                deadline: None,
                start_at: None,
                completed_at: None,
                exec: "pending",
                ver: "unverified",
                chk_tpl: Some(weekly_checklist_id.clone()),
                chk_inst: Some(weekly_chk_inst_id.clone()),
            },
            SeedTaskSpec {
                title: "Clean up stale feature flags & branches",
                desc: Some("Keep next sprint board focused before Friday wrap-up."),
                assignee: Some(mina_id.clone()),
                imp: "medium",
                vis: "non_observable",
                orig_due: in_four_days.clone(),
                due: in_four_days.clone(),
                deadline: None,
                start_at: None,
                completed_at: None,
                exec: "pending",
                ver: "unverified",
                chk_tpl: None,
                chk_inst: None,
            },
            SeedTaskSpec {
                title: "Architecture walkthrough prep",
                desc: Some("Outline ADR tradeoffs for next week's design session."),
                assignee: Some(sara_id.clone()),
                imp: "high",
                vis: "observable",
                orig_due: in_seven_days.clone(),
                due: in_seven_days.clone(),
                deadline: None,
                start_at: None,
                completed_at: None,
                exec: "pending",
                ver: "unverified",
                chk_tpl: None,
                chk_inst: None,
            },
        ]
    };

    let mut task_ids: Vec<String> = Vec::with_capacity(tasks_seed.len());
    for (idx, spec) in tasks_seed.into_iter().enumerate() {
        let tpl_id = Uuid::new_v4().to_string();
        let task_id = Uuid::new_v4().to_string();
        task_ids.push(task_id.clone());
        // A day before the work started, so that reports and 1:1 briefs count it.
        let created_at = match &spec.start_at {
            Some(start) => (parse_due_at(start)? - chrono::Duration::days(1)).to_rfc3339(),
            None => two_days_ago.clone(),
        };

        let default_assignee_ids = spec
            .assignee
            .as_ref()
            .map(|a| format!("[\"{}\"]", a))
            .unwrap_or_else(|| "[]".to_owned());

        sqlx::query(
            "INSERT INTO task_templates
             (id, workspace_id, checklist_template_id, name, description, default_assignee_id, default_assignee_ids,
              recurrence_type, importance, outcome_visibility, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&tpl_id)
        .bind(&ws_id)
        .bind(&spec.chk_tpl)
        .bind(spec.title)
        .bind(spec.desc)
        .bind(&spec.assignee)
        .bind(&default_assignee_ids)
        .bind(if spec.chk_tpl.is_some() { "daily" } else { "one_time" })
        .bind(spec.imp)
        .bind(spec.vis)
        .bind(&created_at)
        .execute(&mut *tx)
        .await?;

        let assignee_ids = spec
            .assignee
            .as_ref()
            .map(|a| format!("[\"{}\"]", a))
            .unwrap_or_else(|| "[]".to_owned());

        sqlx::query(
            "INSERT INTO task_instances
             (id, workspace_id, template_id, checklist_instance_id, assignee_id, assignee_ids,
              original_due_at, due_at, deadline_at, start_at, completed_at, sort_order,
              execution_status, verification_status, importance, outcome_visibility, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&task_id)
        .bind(&ws_id)
        .bind(&tpl_id)
        .bind(&spec.chk_inst)
        .bind(&spec.assignee)
        .bind(&assignee_ids)
        .bind(&spec.orig_due)
        .bind(&spec.due)
        .bind(&spec.deadline)
        .bind(&spec.start_at)
        .bind(&spec.completed_at)
        .bind(idx as i64)
        .bind(spec.exec)
        .bind(spec.ver)
        .bind(spec.imp)
        .bind(spec.vis)
        .bind(&created_at)
        .execute(&mut *tx)
        .await?;

        sqlx::query(
            "INSERT INTO task_events
             (id, workspace_id, task_instance_id, event_type, to_execution_status, to_verification_status, to_due_at, occurred_at)
             VALUES (?, ?, ?, 'created', ?, ?, ?, ?)",
        )
        .bind(Uuid::new_v4().to_string())
        .bind(&ws_id)
        .bind(&task_id)
        .bind(spec.exec)
        .bind(spec.ver)
        .bind(&spec.due)
        .bind(&created_at)
        .execute(&mut *tx)
        .await?;
    }

    let first_task_id = task_ids[0].clone();
    let second_task_id = task_ids[1].clone();
    let third_task_id = task_ids[2].clone();
    let seventh_task_id = task_ids[6].clone();

    let (postpone_reason_1, postpone_reason_2) = if is_fa {
        (
            "در انتظار دریافت تأییدیه مستندات خارجی",
            "هماهنگ‌شده با پنجره استقرار سرور تست در روز سه‌شنبه",
        )
    } else {
        (
            "Waiting on external documentation confirmation",
            "Aligned with Tuesday staging deploy window",
        )
    };

    for (tid, prev_due, new_due, reason) in [
        (&second_task_id, &yesterday, &now_str, postpone_reason_1),
        (
            &seventh_task_id,
            &three_days_ago,
            &two_days_ago,
            postpone_reason_2,
        ),
    ] {
        sqlx::query(
            "INSERT INTO postponement_events
             (id, workspace_id, task_instance_id, previous_due_at, new_due_at, reason, occurred_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(Uuid::new_v4().to_string())
        .bind(&ws_id)
        .bind(tid)
        .bind(prev_due)
        .bind(new_due)
        .bind(reason)
        .bind(&now_str)
        .execute(&mut *tx)
        .await?;
    }

    let (review_note_1, review_note_2, review_note_3) = if is_fa {
        (
            "اولویت‌بندی شفاف و هماهنگی سازنده در اسپرینت.",
            "مایگریشن با موفقیت و بدون هیچ‌گونه خطا یا قطعی اعمال شد.",
            "در انتظار به‌روزرسانی نهایی اسکرین‌شات‌ها قبل از بستن تسک.",
        )
    } else {
        (
            "Clear prioritization and constructive sprint alignment.",
            "Migration rolled out smoothly with zero regressions.",
            "Waiting on final screenshot update before wrapping up.",
        )
    };

    for (tid, outcome, score, issue_flag, notes, created_at) in [
        (&third_task_id, "approved", 5, 0, review_note_1, &now_str),
        (
            &seventh_task_id,
            "approved",
            4,
            0,
            review_note_2,
            &two_days_ago,
        ),
        (
            &second_task_id,
            "needs_follow_up",
            4,
            1,
            review_note_3,
            &now_str,
        ),
    ] {
        sqlx::query(
            "INSERT INTO reviews
             (id, workspace_id, task_instance_id, outcome, quality_score, issue_flag, notes, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(Uuid::new_v4().to_string())
        .bind(&ws_id)
        .bind(tid)
        .bind(outcome)
        .bind(score)
        .bind(issue_flag)
        .bind(notes)
        .bind(created_at)
        .execute(&mut *tx)
        .await?;
    }

    let problem_obs_id = Uuid::new_v4().to_string();
    let rec_obs_id = Uuid::new_v4().to_string();
    let note_obs_id = Uuid::new_v4().to_string();

    let obs_seed = if is_fa {
        vec![
            (
                &problem_obs_id,
                Some(&second_task_id),
                Some(&ali_id),
                "problem",
                "high",
                "عدم تایید تست دود محیط آزمایشی قبل از تحویل",
                "در چک‌لیست اولیه، تست سلامت URL محیط تست پس از مرج فراموش شده بود که در جلسه هماهنگی مطرح شد.",
                "workflow",
                &now_str,
            ),
            (
                &rec_obs_id,
                Some(&seventh_task_id),
                Some(&sara_id),
                "recognition",
                "high",
                "مایگریشن دیتابیس بدون قطعی و بررسی سریع رول‌بک",
                "مراحل بررسی مایگریشن به شکلی شفاف مستندسازی شد تا اعضای تیم به راحتی دنبال کنند.",
                "delivery",
                &yesterday,
            ),
            (
                &note_obs_id,
                None,
                Some(&mina_id),
                "note",
                "medium",
                "به‌روزرسانی کلیدهای میانبر در راهنمای کاربری",
                "راهنمای کلیدهای میانبر (N، Cmd+K) اضافه شد تا فرآیند تریاژ روزانه سریع‌تر انجام گیرد.",
                "docs",
                &two_days_ago,
            ),
        ]
    } else {
        vec![
            (
                &problem_obs_id,
                Some(&second_task_id),
                Some(&ali_id),
                "problem",
                "high",
                "Missing staging smoke confirmation before handoff",
                "Initial checklist missed verifying staging smoke URL after merge; flagged during sync.",
                "workflow",
                &now_str,
            ),
            (
                &rec_obs_id,
                Some(&seventh_task_id),
                Some(&sara_id),
                "recognition",
                "high",
                "Zero-downtime SQLite migration & fast rollback check",
                "Documented migration verification steps clearly so everyone could follow along.",
                "delivery",
                &yesterday,
            ),
            (
                &note_obs_id,
                None,
                Some(&mina_id),
                "note",
                "medium",
                "Updated onboarding checklist shortcuts reference",
                "Added keyboard shortcut hints (N, Cmd+K) so daily triage stays fast.",
                "docs",
                &two_days_ago,
            ),
        ]
    };

    for (oid, task_ref, subj_ref, kind, imp, title, detail, cat, ts) in obs_seed {
        sqlx::query(
            "INSERT INTO observations
             (id, workspace_id, task_instance_id, subject_person_id, entry_kind, importance,
              title, detail, category, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(oid)
        .bind(&ws_id)
        .bind(task_ref)
        .bind(subj_ref)
        .bind(kind)
        .bind(imp)
        .bind(title)
        .bind(detail)
        .bind(cat)
        .bind(ts)
        .execute(&mut *tx)
        .await?;
    }

    // Text & link attachments across tasks and notes (no external files so checksum verification stays deterministic)
    let evidence_seed = if is_fa {
        vec![
            (
                None,
                Some(&problem_obs_id),
                "text",
                "یادداشت تست محیط آزمایشی",
                None,
                Some("آیتم شماره ۳ چک‌لیست: تایید پاسخ ۲۰۰ از اندپوینت سلامت قبل از بستن."),
            ),
            (
                Some(&first_task_id),
                None,
                "link",
                "مستندات کنترل زمان پاسخگویی سیستم",
                Some("https://docs.example.org/runbooks/latency-alerts"),
                None,
            ),
            (
                Some(&second_task_id),
                None,
                "link",
                "پیش‌نمایش راهنمای کاربری همکاران جدید",
                Some("https://docs.example.org/guides/onboarding"),
                None,
            ),
            (
                Some(&seventh_task_id),
                None,
                "text",
                "خلاصه تست‌های دود مایگریشن دیتابیس",
                None,
                Some("تعداد ۱۶/۱۶ تست بک‌اند به شکل آفلاین اجرا شد و یکپارچگی داده‌ها تایید گردید."),
            ),
        ]
    } else {
        vec![
            (
                None,
                Some(&problem_obs_id),
                "text",
                "Staging check note",
                None,
                Some("Checklist item #3: confirm staging health endpoint returns 200 before close."),
            ),
            (
                Some(&first_task_id),
                None,
                "link",
                "Production Latency Runbook",
                Some("https://docs.example.org/runbooks/latency-alerts"),
                None,
            ),
            (
                Some(&second_task_id),
                None,
                "link",
                "Onboarding Docs Preview",
                Some("https://docs.example.org/guides/onboarding"),
                None,
            ),
            (
                Some(&seventh_task_id),
                None,
                "text",
                "Migration smoke summary",
                None,
                Some("Ran 16/16 offline backend checks and verified backup snapshot integrity cleanly."),
            ),
        ]
    };

    for (task_ref, obs_ref, kind, title, external_url, text_content) in evidence_seed {
        let size_bytes = text_content
            .map(|s| s.len() as i64)
            .or_else(|| external_url.map(|u| u.len() as i64))
            .unwrap_or(0);
        let mime_type = if kind == "text" {
            "text/plain"
        } else {
            "text/uri-list"
        };
        sqlx::query(
            "INSERT INTO evidence
             (id, workspace_id, task_instance_id, observation_id, evidence_kind, title,
              url, text_content, original_name, mime_type, size_bytes, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(Uuid::new_v4().to_string())
        .bind(&ws_id)
        .bind(task_ref)
        .bind(obs_ref)
        .bind(kind)
        .bind(title)
        .bind(external_url)
        .bind(text_content)
        .bind(title)
        .bind(mime_type)
        .bind(size_bytes)
        .bind(&now_str)
        .execute(&mut *tx)
        .await?;
    }

    // Safe offline demo Jira connection + cached issues + task links + inactive Jira user fixture
    let jira_conn_name = if is_fa {
        "سرور آزمایشی جیرا"
    } else {
        "Demo Jira Server"
    };
    let jira_proj_name = if is_fa {
        "عملیات و پلتفرم"
    } else {
        "Operations & Platform"
    };
    let jira_conn_id = Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO jira_connections (id, workspace_id, name, base_url, credential_ref, auth_type, api_version, enabled, created_at, selected_project_key)
         VALUES (?, ?, ?, 'https://jira.example.local', ?, 'pat', '2', 1, ?, 'OPS')",
    )
    .bind(&jira_conn_id)
    .bind(&ws_id)
    .bind(jira_conn_name)
    .bind(format!("fixture-{}", ws_id))
    .bind(&now_str)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO jira_projects (id, connection_id, jira_project_id, project_key, name, created_at)
         VALUES (?, ?, '10001', 'OPS', ?, ?)",
    )
    .bind(Uuid::new_v4().to_string())
    .bind(&jira_conn_id)
    .bind(jira_proj_name)
    .bind(&now_str)
    .execute(&mut *tx)
    .await?;

    let jira_sara_id = Uuid::new_v4().to_string();
    let jira_ali_id = Uuid::new_v4().to_string();
    let jira_inactive_id = Uuid::new_v4().to_string();

    let jira_users_seed = if is_fa {
        vec![
            (&jira_sara_id, "sara.n", "سارا نوری", Some(&sara_id), 1i64),
            (&jira_ali_id, "ali.r", "علی رضایی", Some(&ali_id), 1i64),
            (
                &jira_inactive_id,
                "reza.m",
                "رضا مرادی (غیرفعال)",
                None,
                0i64,
            ),
        ]
    } else {
        vec![
            (&jira_sara_id, "sara.n", "Sara Nouri", Some(&sara_id), 1i64),
            (&jira_ali_id, "ali.r", "Ali Rezaei", Some(&ali_id), 1i64),
            (
                &jira_inactive_id,
                "reza.m",
                "Reza Moradi (inactive)",
                None,
                0i64,
            ),
        ]
    };

    for (juid, uname, dname, p_ref, active) in jira_users_seed {
        sqlx::query(
            "INSERT INTO jira_users (id, connection_id, jira_username, display_name, person_id, active, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(juid)
        .bind(&jira_conn_id)
        .bind(uname)
        .bind(dname)
        .bind(p_ref)
        .bind(active)
        .bind(&now_str)
        .execute(&mut *tx)
        .await?;
    }

    let jira_issue_1 = Uuid::new_v4().to_string();
    let jira_issue_2 = Uuid::new_v4().to_string();
    let jira_issue_3 = Uuid::new_v4().to_string();

    let jira_issues_seed = if is_fa {
        vec![
            (
                &jira_issue_1,
                "10401",
                "OPS-104",
                "بررسی آستانه هشدارهای p95 قبل از پنجره انتشار",
                "In Progress",
                "Task",
                Some(&jira_sara_id),
            ),
            (
                &jira_issue_2,
                "10402",
                "OPS-108",
                "به‌روزرسانی لینک‌ها و راهنمای راه‌اندازی سریع",
                "In Review",
                "Story",
                Some(&jira_ali_id),
            ),
            (
                &jira_issue_3,
                "10403",
                "OPS-112",
                "خودکارسازی بررسی پشتیبان هفتگی رمزنگاری‌شده",
                "Done",
                "Task",
                Some(&jira_sara_id),
            ),
        ]
    } else {
        vec![
            (
                &jira_issue_1,
                "10401",
                "OPS-104",
                "Review p95 alert thresholds before release window",
                "In Progress",
                "Task",
                Some(&jira_sara_id),
            ),
            (
                &jira_issue_2,
                "10402",
                "OPS-108",
                "Refresh onboarding quick-start runbook links",
                "In Review",
                "Story",
                Some(&jira_ali_id),
            ),
            (
                &jira_issue_3,
                "10403",
                "OPS-112",
                "Automate weekly encrypted backup check",
                "Done",
                "Task",
                Some(&jira_sara_id),
            ),
        ]
    };

    for (jid, ext_id, key, summary, status, itype, juser) in jira_issues_seed {
        sqlx::query(
            "INSERT INTO jira_issues
             (id, connection_id, jira_issue_id, issue_key, project_key, summary, status, issue_type, assignee_jira_user_id, jira_updated_at, created_at)
             VALUES (?, ?, ?, ?, 'OPS', ?, ?, ?, ?, ?, ?)",
        )
        .bind(jid)
        .bind(&jira_conn_id)
        .bind(ext_id)
        .bind(key)
        .bind(summary)
        .bind(status)
        .bind(itype)
        .bind(juser)
        .bind(&now_str)
        .bind(&now_str)
        .execute(&mut *tx)
        .await?;
    }

    sqlx::query(
        "INSERT INTO jira_sync_runs (id, connection_id, started_at, finished_at, status, cursor, imported_count, updated_count)
         VALUES (?, ?, ?, ?, 'succeeded', ?, 3, 0)",
    )
    .bind(Uuid::new_v4().to_string())
    .bind(&jira_conn_id)
    .bind(&now_str)
    .bind(&now_str)
    .bind(&now_str)
    .execute(&mut *tx)
    .await?;

    let (jira_link_note_1, jira_link_note_2) = if is_fa {
        (
            "تیکت پیگیری آمادگی استقرار نسخه",
            "ارجاع به چک‌لیست مستندات همکاران",
        )
    } else {
        (
            "Release readiness tracking ticket",
            "Documentation checklist reference",
        )
    };

    for (tid, jid, note) in [
        (&first_task_id, &jira_issue_1, jira_link_note_1),
        (&second_task_id, &jira_issue_2, jira_link_note_2),
    ] {
        sqlx::query(
            "INSERT INTO task_jira_links (id, workspace_id, task_instance_id, jira_issue_id, note, created_at)
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(Uuid::new_v4().to_string())
        .bind(&ws_id)
        .bind(tid)
        .bind(jid)
        .bind(note)
        .bind(&now_str)
        .execute(&mut *tx)
        .await?;
    }

    // Calendar connection & event fixtures for the schedule / meetings view
    let cal_conn_id = Uuid::new_v4().to_string();
    let cal_conn_name = if is_fa {
        "تقویم کاری تیم"
    } else {
        "Team Work Calendar"
    };
    sqlx::query(
        "INSERT INTO calendar_connections
         (id, workspace_id, name, provider, calendar_url, credential_ref, color, is_active, last_synced_at, created_at, updated_at)
         VALUES (?, ?, ?, 'ics', 'https://calendar.example.local/team.ics', NULL, '#0d9488', 1, ?, ?, ?)",
    )
    .bind(&cal_conn_id)
    .bind(&ws_id)
    .bind(cal_conn_name)
    .bind(&now_str)
    .bind(&now_str)
    .bind(&now_str)
    .execute(&mut *tx)
    .await?;

    let (ev1_title, ev1_desc, ev1_loc, ev1_note) = if is_fa {
        (
            "جلسه روزانه همگام‌سازی تیم فنی",
            "بررسی اولویت‌های روز و موانع استقرار نسخه جدید",
            "گوگل میت",
            "بررسی لاگ‌های سرور قبل از جلسه",
        )
    } else {
        (
            "Daily Engineering Sync",
            "Review daily priorities and release blockers",
            "Google Meet",
            "Review server logs before standup",
        )
    };

    let (ev2_title, ev2_desc, ev2_loc) = if is_fa {
        (
            "مرور هفتگی محصول و معماری",
            "ارزیابی دموهای اسپرینت و بازخورد ویژگی‌های جدید",
            "اتاق جلسات اصلی",
        )
    } else {
        (
            "Weekly Product & Architecture Review",
            "Sprint demo review and feature feedback",
            "Main Conference Room",
        )
    };

    let ev1_start = now_str.clone();
    let ev1_end = (now + chrono::Duration::minutes(30)).to_rfc3339();
    let ev2_start = in_two_days.clone();
    let ev2_end = (now + chrono::Duration::days(2) + chrono::Duration::hours(1)).to_rfc3339();

    let ev1_attendees = if is_fa {
        r#"["سارا نوری", "علی محمدی", "رضا حسینی"]"#
    } else {
        r#"["Sara Nouri", "Ali Mohammadi", "Reza Hosseini"]"#
    };
    let ev2_attendees = if is_fa {
        r#"["مینا کاظمی", "سارا نوری"]"#
    } else {
        r#"["Mina Kazemi", "Sara Nouri"]"#
    };

    sqlx::query(
        "INSERT INTO calendar_events
         (id, workspace_id, connection_id, external_uid, title, description, location, meeting_url,
          starts_at, ends_at, all_day, organizer, control_status, linked_task_id, notes, is_recurring, attendees, created_at, updated_at)
         VALUES (?, ?, ?, 'sample-event-daily-standup', ?, ?, ?, 'https://meet.google.com/sample-standup',
                 ?, ?, 0, 'sara@example.org', 'attending', ?, ?, 1, ?, ?, ?)",
    )
    .bind(Uuid::new_v4().to_string())
    .bind(&ws_id)
    .bind(&cal_conn_id)
    .bind(ev1_title)
    .bind(ev1_desc)
    .bind(ev1_loc)
    .bind(&ev1_start)
    .bind(&ev1_end)
    .bind(&first_task_id)
    .bind(ev1_note)
    .bind(ev1_attendees)
    .bind(&now_str)
    .bind(&now_str)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO calendar_events
         (id, workspace_id, connection_id, external_uid, title, description, location, meeting_url,
          starts_at, ends_at, all_day, organizer, control_status, linked_task_id, notes, is_recurring, attendees, created_at, updated_at)
         VALUES (?, ?, ?, 'sample-event-product-review', ?, ?, ?, NULL,
                 ?, ?, 0, 'mina@example.org', 'planned', ?, NULL, 0, ?, ?, ?)",
    )
    .bind(Uuid::new_v4().to_string())
    .bind(&ws_id)
    .bind(&cal_conn_id)
    .bind(ev2_title)
    .bind(ev2_desc)
    .bind(ev2_loc)
    .bind(&ev2_start)
    .bind(&ev2_end)
    .bind(&third_task_id)
    .bind(ev2_attendees)
    .bind(&now_str)
    .bind(&now_str)
    .execute(&mut *tx)
    .await?;

    let kpi_specs = if is_fa {
        vec![
            (
                "completion_rate",
                "نرخ تکمیل تسک‌های چک‌لیست",
                "نسبت تسک‌های انجام‌شده به کل تسک‌های موعد رسیده در بازه زمانی",
                "completion_rate",
            ),
            (
                "completed_count",
                "تعداد تسک‌های انجام‌شده",
                "مجموع تسک‌های نهایی‌شده در بازه زمانی انتخاب‌شده",
                "completed_task_count",
            ),
            (
                "verified_count",
                "تحویل‌های بازبینی و تاییدشده",
                "تسک‌های بررسی‌شده و تایید کیفیت شده در دوره",
                "verified_task_count",
            ),
            (
                "observations_count",
                "یادداشت‌ها و موانع ثبت‌شده",
                "مجموع یادداشت‌ها، بازخوردها و موانع کاری ثبت‌شده",
                "observation_count",
            ),
        ]
    } else {
        vec![
            (
                "completion_rate",
                "Checklist Completion Rate",
                "Completed tasks divided by total due tasks in period",
                "completion_rate",
            ),
            (
                "completed_count",
                "Completed Tasks",
                "Total tasks finished in the selected window",
                "completed_task_count",
            ),
            (
                "verified_count",
                "Reviewed Deliveries",
                "Tasks reviewed and approved in period",
                "verified_task_count",
            ),
            (
                "observations_count",
                "Logged Notes & Blockers",
                "Total notes, highlights, and blockers recorded",
                "observation_count",
            ),
        ]
    };

    let mut kpi_def_ids: Vec<(String, &str)> = Vec::new();
    for (key, name, desc, metric_type) in kpi_specs {
        let kid = Uuid::new_v4().to_string();
        kpi_def_ids.push((kid.clone(), key));
        sqlx::query(
            "INSERT INTO kpi_definitions (id, workspace_id, key, name, description, metric_type, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&kid)
        .bind(&ws_id)
        .bind(key)
        .bind(name)
        .bind(desc)
        .bind(metric_type)
        .bind(&now_str)
        .bind(&now_str)
        .execute(&mut *tx)
        .await?;
    }

    tx.commit().await?;

    leadership::seed(
        pool,
        &ws_id,
        leadership::SamplePeople {
            sara: &sara_id,
            ali: &ali_id,
            mina: &mina_id,
        },
        is_fa,
        now,
    )
    .await?;

    // Populate KPI snapshots & Weekly Summaries via service functions so calculations & watermarks match live app records
    let window_start = (now - chrono::Duration::days(7)).to_rfc3339();
    let window_end = (now + chrono::Duration::days(8)).to_rfc3339();
    for (kid, _) in &kpi_def_ids {
        let _ = kpi_snapshot_generate(
            pool,
            KpiPeriodInput {
                workspace_id: ws_id.clone(),
                kpi_definition_id: kid.clone(),
                period_start: window_start.clone(),
                period_end: window_end.clone(),
            },
        )
        .await?;
    }

    // The last seven days. The minute covers what was just created above.
    let report_start = (now - chrono::Duration::days(7)).to_rfc3339();
    let report_end = (now + chrono::Duration::minutes(1)).to_rfc3339();
    let (rep_name_1, rep_name_2) = if is_fa {
        ("خلاصه هفتگی — اولویت‌های کلیدی", "گزارش جامع فعالیت‌های هفتگی")
    } else {
        (
            "Weekly Summary — Key Priorities",
            "Full Weekly Activity Digest",
        )
    };

    let _ = report_snapshot_generate(
        pool,
        ReportGenerateInput {
            workspace_id: ws_id.clone(),
            name: rep_name_1.to_owned(),
            period_start: report_start.clone(),
            period_end: report_end.clone(),
            min_importance: Some("medium".to_owned()),
            include_non_observable: Some(true),
            locale: Some(if is_fa { "fa" } else { "en" }.to_owned()),
            ..ReportGenerateInput::default()
        },
    )
    .await?;

    let _ = report_snapshot_generate(
        pool,
        ReportGenerateInput {
            workspace_id: ws_id.clone(),
            name: rep_name_2.to_owned(),
            period_start: report_start,
            period_end: report_end,
            min_importance: Some("low".to_owned()),
            include_non_observable: Some(true),
            locale: Some(if is_fa { "fa" } else { "en" }.to_owned()),
            ..ReportGenerateInput::default()
        },
    )
    .await?;

    Ok(Workspace {
        id: ws_id,
        name: ws_name,
        timezone: tz,
        color: workspace_color.to_owned(),
        created_at: now_str,
        connected_jira: Some("OPS".to_owned()),
    })
}
