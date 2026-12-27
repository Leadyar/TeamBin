import { describe, expect, it } from "vitest";
import { getTranslator } from "../../lib/i18n";
import type { WeeklyFlow, WeeklyReport, WeeklyRisk, WeeklyTask, WeeklyTeamRow } from "../../lib/tauri";
import {
  groupByLabel,
  groupByTeam,
  weeklyFormatters,
  weeklyReportMarkdown,
  type WeeklyFormatContext,
} from "./weeklyReportMarkdown";
import en from "../../locales/en.json";

const t = getTranslator("en");
const context: WeeklyFormatContext = {
  t,
  locale: "en",
  workspaceTimezone: "UTC",
  calendarSystem: "gregorian",
};

const w = en.analytics.weeklyReport;

function makeTask(overrides: Partial<WeeklyTask> = {}): WeeklyTask {
  return {
    taskId: "task-1",
    name: "Ship login page",
    status: "completed" as WeeklyTask["status"],
    importance: "high" as WeeklyTask["importance"],
    outcomeVisibility: "observable" as WeeklyTask["outcomeVisibility"],
    labels: [],
    assigneeNames: ["Ada Lovelace"],
    jiraKeys: [],
    jiraParentKey: null,
    commitmentAt: null,
    dueAt: null,
    startedAt: null,
    completedAt: "2026-12-08T10:00:00Z",
    statusSince: null,
    onTime: true,
    slipMinutes: null,
    overdue: false,
    postponementCount: 0,
    postponementReasons: [],
    cycleMinutes: null,
    latestReviewOutcome: null,
    averageRating: null,
    openFlag: false,
    evidenceCount: 0,
    ...overrides,
  };
}

function makeRisk(overrides: Partial<WeeklyRisk> = {}): WeeklyRisk {
  return {
    kind: "stalled_in_progress",
    severity: "high",
    sourceId: "source-1",
    taskId: "task-9",
    title: "Payment webhook",
    detail: null,
    since: "2026-12-01T08:00:00Z",
    ageMinutes: 6000,
    reasons: [],
    personNames: ["Grace Hopper"],
    ...overrides,
  };
}

function makeFlow(overrides: Partial<WeeklyFlow> = {}): WeeklyFlow {
  const complete = {
    start: "2026-03-07T00:00:00Z",
    end: "2026-03-08T00:00:00Z",
    complete: true,
    created: 1,
    createdPoints: 3,
    followUpsOpened: 1,
    problemsRaised: 1,
    delivered: 2,
    deliveredPoints: 5,
    cancelled: 0,
    followUpsClosed: 1,
    problemsResolved: 0,
    reviews: 2,
    openAtEnd: 2,
  };
  const ongoing = {
    start: "2026-03-08T00:00:00Z",
    end: "2026-03-09T00:00:00Z",
    complete: false,
    created: 1,
    createdPoints: 2,
    followUpsOpened: 0,
    problemsRaised: 0,
    delivered: 2,
    deliveredPoints: 4,
    cancelled: 1,
    followUpsClosed: 1,
    problemsResolved: 0,
    reviews: 1,
    openAtEnd: 1,
  };
  return {
    granularity: "day",
    openAtStart: 3,
    totals: {
      start: "2026-03-07T00:00:00Z",
      end: "2026-03-09T00:00:00Z",
      complete: false,
      created: 2,
      createdPoints: 5,
      followUpsOpened: 1,
      problemsRaised: 1,
      delivered: 4,
      deliveredPoints: 9,
      cancelled: 1,
      followUpsClosed: 2,
      problemsResolved: 0,
      reviews: 3,
      openAtEnd: 1,
    },
    buckets: [complete, ongoing],
    ...overrides,
  };
}

function makeReport(overrides: Partial<WeeklyReport> = {}): WeeklyReport {
  return {
    schemaVersion: 2,
    reportName: "Weekly team report",
    periodStart: "2026-12-06T00:00:00Z",
    periodEnd: "2026-12-13T00:00:00Z",
    asOf: "2026-12-11T09:00:00Z",
    locale: "en",
    teamId: "team-1",
    teamName: "Core",
    minImportance: "medium" as WeeklyReport["minImportance"],
    includeNonObservable: false,
    excludedCount: 0,
    summary: {
      deliveredCount: 0,
      deliveredPoints: 0,
      onTimeCount: 0,
      onTimeSample: 0,
      createdCount: 0,
      cancelledCount: 0,
      carriedOverCount: 0,
      pendingCount: 0,
      inProgressCount: 0,
      readyForDeployCount: 0,
      overdueCount: 0,
      postponedTaskCount: 0,
      postponementCount: 0,
      blockerCount: 0,
      highBlockerCount: 0,
      reviewCount: 0,
      firstPassCount: 0,
      firstPassSample: 0,
      averageRating: null,
      openFlagCount: 0,
      followUpsOpen: 0,
      followUpsOverdue: 0,
      followUpsClosed: 0,
      problemsNew: 0,
      problemsOpen: 0,
      problemsResolved: 0,
      recognitionCount: 0,
      cycleTimeMedianMinutes: null,
      cycleTimeP85Minutes: null,
    },
    delivered: [],
    deliveredByLabel: [],
    deliveredByEpic: [],
    currentWork: [],
    currentByStatus: [],
    currentByPerson: [],
    slipped: [],
    nextWeek: [],
    reviews: [],
    followUps: [],
    risks: [],
    problems: [],
    recognitions: [],
    team: [],
    kpis: [],
    methodology: [],
    source: "test",
    ...overrides,
  };
}

describe("weeklyReportMarkdown", () => {
  it("starts with the report name and the team scope", () => {
    const md = weeklyReportMarkdown(makeReport(), context);
    expect(md.startsWith("# Weekly team report\n")).toBe(true);
    expect(md).toContain(`- ${en.analytics.weeklyReport.markdown.scope.replace("{{scope}}", "Team: Core")}`);
    expect(md).toContain("Scope: Team: Core");
    expect(md).not.toContain(w.workspaceScope);
  });

  it("shows the whole-workspace scope when there is no team", () => {
    const md = weeklyReportMarkdown(makeReport({ teamId: null, teamName: null }), context);
    expect(md).toContain(w.workspaceScope);
    expect(md).not.toContain("Team: Core");
  });

  it("shows the filter note only when items were excluded", () => {
    const hidden = weeklyReportMarkdown(makeReport({ excludedCount: 2 }), context);
    expect(hidden).toContain("2 items are hidden");

    const shown = weeklyReportMarkdown(makeReport({ excludedCount: 0 }), context);
    expect(shown).not.toContain("are hidden");
    expect(shown).not.toContain("is hidden");
  });

  it("renders a delivered task with its name, assignee, notes and Jira key", () => {
    const task = makeTask({
      onTime: false,
      postponementCount: 2,
      jiraKeys: ["TP-42"],
    });
    const md = weeklyReportMarkdown(makeReport({ delivered: [task] }), context);
    const line = md.split("\n").find((l) => l.includes("Ship login page"));
    expect(line).toBeDefined();
    expect(line).toContain("Ada Lovelace");
    expect(line).toContain(w.badges.late);
    expect(line).toContain("Postponed 2 times");
    expect(line).toContain("TP-42");
  });

  it("shows how each stage did against its limit, and says when it was not measured", () => {
    const base = makeReport({});
    const stages = [
      { stage: "development" as const, medianMinutes: 600, sampleSize: 10, limitMinutes: 1620, withinLimitCount: 8 },
      { stage: "testing" as const, medianMinutes: null, sampleSize: 0, limitMinutes: 1080, withinLimitCount: 0 },
    ];
    const md = weeklyReportMarkdown({ ...base, summary: { ...base.summary, stages } }, context);
    expect(md).toContain("**Development time:** 10h (8 of 10 tasks within 27h)");
    expect(md).toContain("**Testing time:** Not measured");
    // Reports saved before stage times say nothing about them.
    expect(weeklyReportMarkdown(base, context)).not.toContain("Testing time");
  });

  it("renders 'Nothing to report.' for empty sections", () => {
    const md = weeklyReportMarkdown(makeReport({ risks: [] }), context);
    expect(md).toContain(`## ${w.sections.risks}`);
    expect(md).toContain(`- ${w.empty}`);
  });

  it("renders a risk with its translated blocker kind and person name", () => {
    const md = weeklyReportMarkdown(makeReport({ risks: [makeRisk()] }), context);
    expect(md).toContain(en.analytics.personalReport.blockerKinds.stalled_in_progress);
    expect(md).toContain("Grace Hopper");
    expect(md).toContain("Payment webhook");
  });

  it("labels risks nobody in scope owns", () => {
    const md = weeklyReportMarkdown(
      makeReport({
        risks: [
          makeRisk({ sourceId: "t-1", title: "Orphan task", personNames: [], ownerKind: "unassigned" }),
          makeRisk({ sourceId: "f-1", title: "Approve budget", personNames: [], ownerKind: "self" }),
        ],
      }),
      context,
    );
    const line = (title: string) => md.split("\n").find((l) => l.includes(title)) ?? "";
    expect(line("Orphan task")).toContain(en.analytics.weeklyReport.unassigned);
    expect(line("Approve budget")).toContain(en.analytics.weeklyReport.selfOwner);
    expect(line("Approve budget")).not.toContain(en.analytics.weeklyReport.unassigned);
  });

  it("renders the team table with a header, separator and escaped pipes", () => {
    const row = {
      personId: "p-1",
      name: "Ann | Ops",
      assigned: 3,
      completed: 2,
      onTime: 1,
      onTimeSample: 2,
      carriedOver: 0,
      wip: 1,
      overdue: 0,
      blockers: 0,
      highBlockers: 0,
      reviews: 0,
      averageRating: null,
      overallScore: 80.4,
      overallConfidence: "high" as WeeklyReport["team"][number]["overallConfidence"],
    };
    const md = weeklyReportMarkdown(makeReport({ team: [row] }), context);
    const lines = md.split("\n");
    const header = lines.find((l) => l.includes(w.columns.person) && l.includes(w.columns.score));
    expect(header).toBeDefined();
    expect(md).toContain("| --- |");
    expect(md).toContain("Ann \\| Ops");
    const dataRow = lines.find((l) => l.includes("Ann \\| Ops"));
    expect(dataRow).toContain("1/2");
    expect(dataRow).toContain("| 80 |");
  });

  it("renders translated methodology sentences", () => {
    const md = weeklyReportMarkdown(makeReport({ methodology: ["on_time"] }), context);
    expect(md).toContain(w.methodology.on_time);
  });

  it("is deterministic across calls", () => {
    const report = makeReport({
      delivered: [makeTask({ jiraKeys: ["TP-1", "TP-2"] })],
      risks: [makeRisk()],
      methodology: ["on_time", "blockers"],
    });
    expect(weeklyReportMarkdown(report, context)).toBe(weeklyReportMarkdown(report, context));
  });

  it("renders the inputs and outputs section when the snapshot has a flow", () => {
    const md = weeklyReportMarkdown(makeReport({ schemaVersion: 3, flow: makeFlow() }), context);
    const o = en.analytics.weeklyReport.overview;
    expect(md).toContain(`## ${o.flow}`);
    expect(md).toContain(`- **${o.openTasks}:** 3 → 1`);
    expect(md).toContain(`(${o.granularity.day})`);
    expect(md).toContain("Daily");
    expect(md).toContain(`### ${en.analytics.weeklyReport.markdown.flowTable} (Daily)`);
  });

  it("renders one table row per flow bucket and marks only the incomplete one as in progress", () => {
    const md = weeklyReportMarkdown(makeReport({ schemaVersion: 3, flow: makeFlow() }), context);
    const ongoing = en.analytics.weeklyReport.overview.rangeOngoing;
    const lines = md.split("\n");
    const completeRow = lines.find((l) => l.startsWith("| Mar 7 |"));
    const ongoingRow = lines.find((l) => l.startsWith("| Mar 8 "));
    expect(completeRow).toBe("| Mar 7 | 1 | 2 | 0 | 2 |");
    expect(ongoingRow).toBe(`| Mar 8 (${ongoing}) | 1 | 2 | 1 | 1 |`);
    expect(completeRow).not.toContain(ongoing);
    // The summary has its own "In progress" stat, so count only table rows.
    expect(lines.filter((l) => l.startsWith("|") && l.includes(ongoing))).toHaveLength(1);
  });

  it("omits the inputs and outputs section for a version 2 snapshot without a flow", () => {
    const md = weeklyReportMarkdown(makeReport(), context);
    expect(md).not.toContain(`## ${en.analytics.weeklyReport.overview.flow}`);
    expect(md).not.toContain(en.analytics.weeklyReport.overview.openTasks);
    expect(md).not.toContain(en.analytics.weeklyReport.markdown.flowTable);
  });

  it("formats a bucket range as one day when it spans a single day", () => {
    const { range } = weeklyFormatters(context);
    expect(range({ start: "2026-03-07T00:00:00Z", end: "2026-03-08T00:00:00Z" })).toBe("Mar 7");
  });

  it("formats a week range with an exclusive end", () => {
    const { range } = weeklyFormatters(context);
    expect(range({ start: "2026-03-07T00:00:00Z", end: "2026-03-14T00:00:00Z" })).toBe("Mar 7 – Mar 13");
  });
});

describe("report grouping", () => {
  it("groups tasks under their first label, largest first and unlabelled last", () => {
    const tasks = [
      { id: "a", labels: [] },
      { id: "b", labels: ["web", "api"] },
      { id: "c", labels: ["api"] },
      { id: "d", labels: ["web"] },
    ];
    const groups = groupByLabel(tasks);
    expect(groups.map((group) => group.label)).toEqual(["web", "api", ""]);
    expect(groups[0].tasks.map((task) => task.id)).toEqual(["b", "d"]);
  });

  it("groups rows by team in the report's team order, no team last", () => {
    const rows = [
      { id: "1", teamId: null, teamName: null },
      { id: "2", teamId: "web", teamName: "Web" },
      { id: "3", teamId: "core", teamName: "Core" },
      { id: "4", teamId: "web", teamName: "Web" },
    ];
    const teams = [{ teamId: "web" }, { teamId: "core" }, { teamId: null }] as WeeklyTeamRow[];
    const groups = groupByTeam(rows, teams);
    expect(groups.map((group) => group.teamId)).toEqual(["web", "core", null]);
    expect(groups[0].rows.map((row) => row.id)).toEqual(["2", "4"]);
  });
});
