/**
 * Renders a weekly report snapshot (schema version 2) as Markdown in the UI
 * language, for pasting into chat or email. Pure: the same report and
 * translator always produce the same text.
 */
import type { StageTimeSummary, WeeklyReport, WeeklyRisk, WeeklyTask, WeeklyTeamRow } from "../../lib/tauri";
import { formatDateInWorkspaceTimezone, formatInWorkspaceTimezone } from "../../lib/format";
import { formatList, translateValue, type CalendarSystem, type Translate } from "../../lib/i18n";
import { formatMinutes } from "./personalReportFormat";

export type WeeklyFormatContext = {
  t: Translate;
  locale: string;
  workspaceTimezone: string;
  calendarSystem: CalendarSystem;
};

/** Formatting helpers shared by the Markdown export and the on-screen view. */
/** Tasks under their first label: largest group first, unlabelled last. */
export function groupByLabel<T extends { labels: string[] }>(tasks: T[]): { label: string; tasks: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const task of tasks) {
    const label = task.labels[0] ?? "";
    groups.set(label, [...(groups.get(label) ?? []), task]);
  }
  return [...groups.entries()]
    .map(([label, grouped]) => ({ label, tasks: grouped }))
    .sort(
      (a, b) =>
        Number(a.label === "") - Number(b.label === "") ||
        b.tasks.length - a.tasks.length ||
        a.label.localeCompare(b.label),
    );
}

/** Rows under their team, in the report's team order; no team last. */
export function groupByTeam<T extends { teamId?: string | null; teamName?: string | null }>(
  rows: T[],
  teams: WeeklyTeamRow[] = [],
): { teamId: string | null; name: string; rows: T[] }[] {
  const order = new Map(teams.map((team, index) => [team.teamId ?? "", index]));
  const groups = new Map<string, { teamId: string | null; name: string; rows: T[] }>();
  for (const row of rows) {
    const key = row.teamId ?? "";
    const group = groups.get(key) ?? { teamId: row.teamId ?? null, name: row.teamName ?? "", rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  const rank = (key: string) => (key === "" ? Infinity : (order.get(key) ?? teams.length));
  return [...groups.entries()]
    .sort(([a, ga], [b, gb]) => rank(a) - rank(b) || ga.name.localeCompare(gb.name))
    .map(([, group]) => group);
}

export function weeklyFormatters({ t, locale, workspaceTimezone, calendarSystem }: WeeklyFormatContext) {
  const date = (iso: string | null | undefined) =>
    iso ? formatInWorkspaceTimezone(iso, workspaceTimezone, locale, calendarSystem) : "—";
  const minutes = (value: number | null | undefined) =>
    value === null || value === undefined
      ? "—"
      : formatMinutes(value, t(($) => $.analytics.hourShort), t(($) => $.analytics.minuteShort));
  /** "8 of 10 tasks within 27h": how a stage did against its time limit. */
  const withinLimit = (stage: StageTimeSummary) =>
    t(($) => $.analytics.stageWithinLimit, {
      count: stage.sampleSize,
      within: stage.withinLimitCount,
      limit: minutes(stage.limitMinutes),
    });
  const owners = (names: string[]) =>
    names.length > 0 ? formatList(locale, names, "conjunction") : t(($) => $.analytics.weeklyReport.unassigned);
  const ratio = (hit: number, total: number) =>
    total > 0 ? `${t(($) => $.analytics.weeklyReport.ratioOf, { hit, total })} (${Math.round((hit / total) * 100)}%)` : "—";
  /** The lead for their own follow-ups, else the named people, else "Unassigned". */
  const riskOwner = (risk: WeeklyRisk) =>
    risk.ownerKind === "self" ? t(($) => $.analytics.weeklyReport.selfOwner) : owners(risk.personNames);
  const day = (iso: string) => formatDateInWorkspaceTimezone(iso, workspaceTimezone, locale, calendarSystem);
  /** A date range's first and last day (its end is exclusive). */
  const range = (bucket: { start: string; end: string }) => {
    const first = day(bucket.start);
    const last = day(new Date(new Date(bucket.end).getTime() - 1).toISOString());
    return first === last ? first : `${first} – ${last}`;
  };
  /** First and last day of a report period, the last with its year. */
  const period = (start: string, end: string) => {
    const lastInstant = new Date(new Date(end).getTime() - 1).toISOString();
    return {
      start: day(start),
      end: formatDateInWorkspaceTimezone(lastInstant, workspaceTimezone, locale, calendarSystem, true),
    };
  };
  const status = (value: string) => translateValue(t, "badges.execution", value);
  const importance = (value: string) => translateValue(t, "badges.importance", value);
  const outcome = (value: string) => translateValue(t, "analytics.weeklyReport.outcomes", value);
  /** Short status notes for a task: on time or late, overdue, postponements. */
  const taskNotes = (task: WeeklyTask) => {
    const notes: string[] = [];
    if (task.onTime === true) notes.push(t(($) => $.analytics.weeklyReport.badges.onTime));
    if (task.onTime === false) notes.push(t(($) => $.analytics.weeklyReport.badges.late));
    if (task.overdue) notes.push(t(($) => $.analytics.weeklyReport.badges.overdue));
    if (task.postponementCount > 0) {
      notes.push(t(($) => $.analytics.weeklyReport.badges.postponedTimes, { count: task.postponementCount }));
    }
    if (task.openFlag) notes.push(t(($) => $.analytics.weeklyReport.badges.openFlag));
    return notes;
  };
  /** A label group's heading; empty is tasks without a label. */
  const label = (key: string) => (key ? `#${key}` : t(($) => $.analytics.weeklyReport.noLabel));
  /** A team's name; empty is people and work outside any team. */
  const team = (name: string | null | undefined) => name || t(($) => $.analytics.weeklyReport.overview.noTeam);
  const percent = (hit: number, total: number) => (total > 0 ? `${Math.round((hit / total) * 100)}%` : "—");
  return {
    date,
    day,
    range,
    period,
    minutes,
    withinLimit,
    owners,
    riskOwner,
    ratio,
    percent,
    status,
    importance,
    outcome,
    taskNotes,
    label,
    team,
  };
}

function cell(value: string | number) {
  return String(value).replace(/\|/g, "\\|").replace(/\n+/g, " ");
}

function table(headers: string[], rows: Array<Array<string | number>>) {
  const line = (cells: Array<string | number>) => `| ${cells.map(cell).join(" | ")} |`;
  return [line(headers), line(headers.map(() => "---")), ...rows.map(line)].join("\n");
}

export function weeklyReportMarkdown(report: WeeklyReport, context: WeeklyFormatContext): string {
  const { t, locale } = context;
  const f = weeklyFormatters(context);
  const s = report.summary;
  const w = ($: Parameters<Parameters<Translate>[0]>[0]) => $.analytics.weeklyReport;
  const section = (title: string) => `\n## ${title}\n`;
  const empty = `- ${t(($) => w($).empty)}`;
  const out: string[] = [];

  const taskLine = (task: WeeklyTask, extra: string[] = []) => {
    const parts = [
      `**[${f.importance(task.importance)}]** ${task.name}`,
      f.owners(task.assigneeNames),
      ...extra,
      ...f.taskNotes(task),
    ];
    if (task.jiraKeys.length > 0) parts.push(task.jiraKeys.join(", "));
    // The first label is the group heading; the rest are listed here.
    if (task.labels.length > 1) parts.push(task.labels.slice(1).map((label) => `#${label}`).join(" "));
    return `- ${parts.join(" · ")}`;
  };
  /** A task list under a heading per first label. */
  const labelled = (tasks: WeeklyTask[], line: (task: WeeklyTask) => string) => {
    for (const group of groupByLabel(tasks)) {
      out.push(`\n### ${f.label(group.label)} (${group.tasks.length})\n`);
      for (const task of group.tasks) out.push(line(task));
    }
  };
  const teamOrdered = <T extends { teamId?: string | null; teamName?: string | null }>(rows: T[]) =>
    report.teams === undefined ? rows : groupByTeam(rows, report.teams).flatMap((group) => group.rows);
  const teamCell = (row: { teamName?: string | null }) => f.team(row.teamName);

  out.push(`# ${report.reportName}`, "");
  out.push(`- ${t(($) => w($).markdown.period, f.period(report.periodStart, report.periodEnd))}`);
  out.push(
    `- ${t(($) => w($).markdown.scope, {
      scope: report.teamName ? t(($) => w($).teamScope, { team: report.teamName }) : t(($) => w($).workspaceScope),
    })}`,
  );
  out.push(`- ${t(($) => w($).markdown.generatedAt, { date: f.date(report.asOf) })}`);
  if (report.excludedCount > 0) {
    out.push(
      `- ${t(($) => w($).filterNote, { count: report.excludedCount, importance: f.importance(report.minImportance) })}`,
    );
  }

  out.push(section(t(($) => w($).sections.summary)));
  const stat = (label: string, value: string | number) => out.push(`- **${label}:** ${value}`);
  stat(
    t(($) => w($).stats.delivered),
    `${s.deliveredCount} (${t(($) => w($).stats.points, { count: s.deliveredPoints })})`,
  );
  stat(t(($) => w($).stats.onTime), f.ratio(s.onTimeCount, s.onTimeSample));
  stat(t(($) => w($).stats.carriedOver), s.carriedOverCount);
  stat(
    t(($) => w($).stats.inProgress),
    `${s.inProgressCount} · ${t(($) => w($).stats.readyForQa)}: ${s.readyForQaCount ?? 0} · ${t(($) => w($).stats.readyForDeploy)}: ${s.readyForDeployCount} · ${t(($) => w($).stats.blocked)}: ${s.blockedCount ?? 0} · ${t(($) => w($).stats.pending)}: ${s.pendingCount}`,
  );
  stat(t(($) => w($).stats.overdue), s.overdueCount);
  stat(
    t(($) => w($).stats.blockers),
    `${s.blockerCount} (${t(($) => w($).stats.highBlockers, { count: s.highBlockerCount })})`,
  );
  stat(t(($) => w($).stats.reviews), s.reviewCount);
  stat(t(($) => w($).stats.firstPass), f.ratio(s.firstPassCount, s.firstPassSample));
  stat(t(($) => w($).stats.averageRating), s.averageRating === null ? "—" : `${s.averageRating.toFixed(1)}/5`);
  stat(t(($) => w($).stats.openFlags), s.openFlagCount);
  stat(
    t(($) => w($).stats.followUpsOpen),
    `${s.followUpsOpen} · ${t(($) => w($).stats.followUpsOverdue)}: ${s.followUpsOverdue} · ${t(($) => w($).stats.followUpsClosed)}: ${s.followUpsClosed}`,
  );
  stat(
    t(($) => w($).stats.problemsOpen),
    `${s.problemsOpen} · ${t(($) => w($).stats.problemsNew)}: ${s.problemsNew} · ${t(($) => w($).stats.problemsResolved)}: ${s.problemsResolved}`,
  );
  stat(t(($) => w($).stats.cycleMedian), f.minutes(s.cycleTimeMedianMinutes));
  for (const stage of s.stages ?? []) {
    stat(
      t(($) => $.analytics.stages[stage.stage]),
      stage.medianMinutes === null
        ? t(($) => $.analytics.stageNotMeasured)
        : `${f.minutes(stage.medianMinutes)} (${f.withinLimit(stage)})`,
    );
  }

  const flow = report.flow;
  if (flow) {
    const o = ($: Parameters<Parameters<Translate>[0]>[0]) => w($).overview;
    const totals = flow.totals;
    out.push(section(t(($) => o($).flow)));
    out.push(
      `- **${t(($) => o($).inputs)}:** ${t(($) => o($).newTasks)} ${totals.created} · ${t(($) => o($).followUpsOpened)} ${totals.followUpsOpened} · ${t(($) => o($).problemsRaised)} ${totals.problemsRaised}`,
    );
    out.push(
      `- **${t(($) => o($).outputs)}:** ${t(($) => o($).delivered)} ${totals.delivered} · ${t(($) => o($).cancelled)} ${totals.cancelled} · ${t(($) => o($).followUpsClosed)} ${totals.followUpsClosed} · ${t(($) => o($).problemsResolved)} ${totals.problemsResolved} · ${t(($) => o($).reviewsWritten)} ${totals.reviews}`,
    );
    out.push(
      `- **${t(($) => o($).openTasks)}:** ${t(($) => o($).openChange, { start: flow.openAtStart, end: totals.openAtEnd })}`,
    );
    out.push(
      `\n### ${t(($) => w($).markdown.flowTable)} (${translateValue(t, "analytics.weeklyReport.overview.granularity", flow.granularity)})\n`,
    );
    out.push(
      table(
        [
          t(($) => w($).markdown.dates),
          t(($) => o($).newTasks),
          t(($) => o($).delivered),
          t(($) => o($).cancelled),
          t(($) => o($).openTasks),
        ],
        flow.buckets.map((bucket) => [
          f.range(bucket) + (bucket.complete ? "" : ` (${t(($) => o($).rangeOngoing)})`),
          bucket.created,
          bucket.delivered,
          bucket.cancelled,
          bucket.openAtEnd,
        ]),
      ),
    );
  }

  if (report.teams && report.teams.length > 0) {
    const o = ($: Parameters<Parameters<Translate>[0]>[0]) => w($).overview;
    out.push(section(t(($) => o($).byTeam)));
    out.push(
      table(
        [
          t(($) => o($).teamColumn),
          t(($) => o($).peopleColumn),
          t(($) => w($).columns.completed),
          t(($) => w($).columns.onTime),
          t(($) => o($).inFlightColumn),
          t(($) => w($).columns.overdue),
          t(($) => w($).columns.blockers),
        ],
        report.teams.map((team) => [
          f.team(team.name),
          team.people,
          team.delivered,
          f.percent(team.onTime, team.onTimeSample),
          team.inFlight,
          team.overdue,
          team.blockers,
        ]),
      ),
    );
  }

  if (report.labels && report.labels.length > 0) {
    const o = ($: Parameters<Parameters<Translate>[0]>[0]) => w($).overview;
    out.push(section(t(($) => o($).byLabel)));
    out.push(
      table(
        [
          t(($) => o($).labelColumn),
          t(($) => o($).newTasks),
          t(($) => w($).columns.completed),
          t(($) => o($).cancelled),
          t(($) => o($).inFlightColumn),
          t(($) => w($).columns.overdue),
        ],
        report.labels.map((row) => [
          f.label(row.label),
          row.created,
          row.delivered,
          row.cancelled,
          row.inFlight,
          row.overdue,
        ]),
      ),
    );
  }

  out.push(section(t(($) => w($).sections.risks)));
  if (report.risks.length === 0) out.push(empty);
  for (const risk of report.risks) {
    const parts = [
      `**[${translateValue(t, "analytics.personalReport.severity", risk.severity)}] ${translateValue(t, "analytics.personalReport.blockerKinds", risk.kind)}**`,
      risk.title,
      f.riskOwner(risk),
      t(($) => w($).since, { date: f.date(risk.since) }),
    ];
    if (risk.detail) parts.push(risk.detail);
    if (risk.reasons.length > 0) {
      parts.push(t(($) => w($).reasons, { reasons: formatList(locale, risk.reasons, "conjunction") }));
    }
    out.push(`- ${parts.join(" · ")}`);
  }

  out.push(section(`${t(($) => w($).sections.delivered)} (${report.delivered.length})`));
  if (report.delivered.length === 0) out.push(empty);
  labelled(report.delivered, (task) => taskLine(task, [f.date(task.completedAt)]));
  if (report.deliveredByEpic.some((group) => group.key)) {
    out.push(`\n### ${t(($) => w($).sections.byEpic)}\n`);
    for (const group of report.deliveredByEpic) {
      out.push(`- ${group.key || t(($) => w($).noEpic)}: ${group.count} (${t(($) => w($).stats.points, { count: group.points })})`);
    }
  }

  out.push(section(`${t(($) => w($).sections.current)} (${report.currentWork.length})`));
  if (report.currentWork.length === 0) out.push(empty);
  labelled(report.currentWork, (task) =>
    taskLine(task, [f.status(task.status), `${t(($) => w($).columns.due)}: ${f.date(task.dueAt)}`]),
  );
  if (report.currentByPerson.length > 0) {
    out.push(`\n### ${t(($) => w($).sections.byPerson)}\n`);
    out.push(
      table(
        [
          ...(report.teams ? [t(($) => w($).overview.teamColumn)] : []),
          t(($) => w($).columns.person),
          t(($) => w($).stats.pending),
          t(($) => w($).stats.inProgress),
          t(($) => w($).stats.readyForQa),
          t(($) => w($).stats.readyForDeploy),
          t(($) => w($).stats.blocked),
          t(($) => w($).columns.overdue),
        ],
        teamOrdered(report.currentByPerson).map((p) => [
          ...(report.teams ? [teamCell(p)] : []),
          p.name,
          p.pending,
          p.inProgress,
          p.readyForQa ?? 0,
          p.readyForDeploy,
          p.blocked ?? 0,
          p.overdue,
        ]),
      ),
    );
  }

  out.push(section(`${t(($) => w($).sections.slipped)} (${report.slipped.length})`));
  if (report.slipped.length === 0) out.push(empty);
  labelled(report.slipped, (task) => {
    const extra = [`${t(($) => w($).columns.commitment)}: ${f.date(task.commitmentAt)}`];
    if (task.effectiveCommitmentAt) {
      extra.push(t(($) => $.availability.movedTo, { date: f.date(task.effectiveCommitmentAt) }));
    }
    if (task.slipMinutes !== null && task.slipMinutes > 0) {
      extra.push(`${t(($) => w($).columns.slip)}: ${f.minutes(task.slipMinutes)}`);
    }
    if (task.postponementReasons.length > 0) {
      extra.push(t(($) => w($).reasons, { reasons: formatList(locale, task.postponementReasons, "conjunction") }));
    }
    return taskLine(task, extra);
  });

  out.push(section(`${t(($) => w($).sections.nextWeek)} (${report.nextWeek.length})`));
  if (report.nextWeek.length === 0) out.push(empty);
  labelled(report.nextWeek, (task) =>
    taskLine(task, [`${t(($) => w($).columns.due)}: ${f.date(task.dueAt)}`, f.status(task.status)]),
  );

  out.push(section(`${t(($) => w($).sections.reviews)} (${report.reviews.length})`));
  if (report.reviews.length === 0) out.push(empty);
  for (const review of report.reviews) {
    const parts = [review.taskName, f.outcome(review.outcome)];
    if (review.rating !== null) parts.push(`${review.rating}/5`);
    if (review.reviewerName) parts.push(`${t(($) => w($).columns.reviewer)}: ${review.reviewerName}`);
    if (review.issueFlag || review.outcome === "needs_follow_up") {
      parts.push(
        review.resolvedAt ? t(($) => w($).badges.resolved) : t(($) => w($).badges.openFlag),
      );
    }
    if (review.notes.trim()) parts.push(review.notes.trim());
    out.push(`- ${parts.join(" · ")}`);
  }

  out.push(section(`${t(($) => w($).sections.followUps)} (${report.followUps.length})`));
  if (report.followUps.length === 0) out.push(empty);
  for (const item of report.followUps) {
    const parts = [
      item.title,
      item.assigneeName ?? t(($) => w($).selfOwner),
      `${t(($) => w($).columns.due)}: ${f.date(item.dueAt)}`,
      translateValue(t, "analytics.weeklyReport.followUpStatus", item.status),
    ];
    if (item.overdue) parts.push(t(($) => w($).badges.overdue));
    if (item.closedInPeriod) parts.push(t(($) => w($).badges.closedInPeriod));
    if (item.latestUpdate) parts.push(`${t(($) => w($).columns.latestUpdate)}: ${item.latestUpdate}`);
    out.push(`- ${parts.join(" · ")}`);
  }

  if (report.problems.length > 0) {
    out.push(section(`${t(($) => w($).sections.problems)} (${report.problems.length})`));
    for (const problem of report.problems) {
      const state = problem.resolved ? t(($) => w($).badges.resolved) : t(($) => w($).badges.open);
      out.push(`- **[${f.importance(problem.importance)} · ${state}]** ${problem.title} · ${f.owners(problem.subjectNames)}`);
    }
  }
  if (report.recognitions.length > 0) {
    out.push(section(`${t(($) => w($).sections.recognitions)} (${report.recognitions.length})`));
    for (const item of report.recognitions) out.push(`- ${item.title} · ${f.owners(item.subjectNames)}`);
  }

  out.push(section(t(($) => w($).sections.team)));
  if (report.team.length === 0) {
    out.push(empty);
  } else {
    out.push(
      table(
        [
          ...(report.teams ? [t(($) => w($).overview.teamColumn)] : []),
          t(($) => w($).columns.person),
          t(($) => w($).columns.assigned),
          t(($) => w($).columns.completed),
          t(($) => w($).columns.onTime),
          t(($) => w($).columns.carriedOver),
          t(($) => w($).columns.wip),
          t(($) => w($).columns.overdue),
          t(($) => w($).columns.blockers),
          t(($) => w($).columns.score),
        ],
        teamOrdered(report.team).map((row) => [
          ...(report.teams ? [teamCell(row)] : []),
          row.name,
          row.assigned,
          row.completed,
          row.onTimeSample > 0 ? `${row.onTime}/${row.onTimeSample}` : "—",
          row.carriedOver,
          row.wip,
          row.overdue,
          row.blockers,
          row.overallScore === null ? "—" : Math.round(row.overallScore),
        ]),
      ),
    );
  }

  out.push(section(t(($) => w($).sections.methodology)));
  for (const key of report.methodology) {
    out.push(`- ${translateValue(t, "analytics.weeklyReport.methodology", key)}`);
  }
  return `${out.join("\n").trim()}\n`;
}
