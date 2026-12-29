import { PlusIcon } from "../shared/Icons";
import { useState, type FormEvent } from "react";
import {
  generateReportSnapshot,
  type ImportanceLevel,
  type KpiDefinition,
  type KpiSnapshot,
  type Person,
  type ReportSnapshot,
  type TaskInstance,
  type TaskTemplate,
  type Team,
  type WeeklyReport,
} from "../../lib/tauri";
import {
  dateKeyInTimezone,
  formatCommandError,
  formatDateInWorkspaceTimezone,
  toLocalDateTimeInput,
} from "../../lib/format";
import { validatePeriodRange } from "../../lib/validation";
import { useI18n } from "../../lib/i18n";
import { DatePicker } from "../shared/DatePicker";
import { OperationalFlowReport } from "./OperationalFlowReport";
import { PersonalKpiView } from "./PersonalKpiView";
import { useTeamChoice } from "../../lib/myTeam";
import { ReportViewer, type ParsedReport } from "./ReportViewer";
import { WeeklyReportView } from "./WeeklyReportView";
import { calendarWeekRange } from "./reportPeriods";
import { getWorkingHoursConfig } from "../../lib/workingHours";
import { PageHeader } from "../shared/PageHeader";

type AnalyticsReportsViewProps = {
  mode: "analytics" | "reports";
  workspaceId: string;
  workspaceTimezone: string;
  kpiDefinitions: KpiDefinition[];
  kpiSnapshots: KpiSnapshot[];
  reports: ReportSnapshot[];
  tasks?: TaskInstance[];
  taskTemplates?: TaskTemplate[];
  people?: Person[];
  teams?: Team[];
  /** My team; undefined while it loads. Reports open on it. */
  myTeamId?: string | null;
  todayKey?: string;
  onKpiCreated: (def: KpiDefinition) => void;
  onKpiSnapshotCreated: (snap: KpiSnapshot) => void;
  onReportCreated: (report: ReportSnapshot) => void;
  onSetExecutionStatus?: (task: TaskInstance, status: TaskInstance["executionStatus"]) => Promise<void>;
  onPostpone?: (task: TaskInstance, newDueAtIso: string, reason: string) => Promise<void>;
  onInspectTask?: (task: TaskInstance) => void;
};

function safeParseJson<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function AnalyticsReportsView({
  mode,
  workspaceId,
  workspaceTimezone,
  reports,
  tasks,
  taskTemplates = [],
  people = [],
  teams = [],
  myTeamId,
  todayKey,
  onReportCreated,
  onSetExecutionStatus,
  onPostpone,
  onInspectTask,
}: AnalyticsReportsViewProps) {
  const { locale, calendarSystem, t } = useI18n();
  const [error, setError] = useState<string | null>(null);

  const [periodStart, setPeriodStart] = useState(() =>
    toLocalDateTimeInput(calendarWeekRange(new Date(), calendarSystem).start),
  );
  const [periodEnd, setPeriodEnd] = useState(() =>
    toLocalDateTimeInput(calendarWeekRange(new Date(), calendarSystem).end),
  );
  const { value: teamId, choose: setTeamId } = useTeamChoice(myTeamId, teams, "", (id) => id ?? "", workspaceId);
  const [reportName, setReportName] = useState<string>(t(($) => $.analytics.reportName));
  const [minImportance, setMinImportance] = useState<ImportanceLevel>("medium");
  const [includeNonObservable, setIncludeNonObservable] = useState(true);
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  // The live board walks every task in the workspace; build it only once
  // someone opens it, not while it sits collapsed under the report.
  const [liveBoardOpen, setLiveBoardOpen] = useState(false);

  async function handleGenerateReport(event: FormEvent) {
    event.preventDefault();
    const startIso = new Date(periodStart).toISOString();
    const endIso = new Date(periodEnd).toISOString();
    const rangeErr = validatePeriodRange(startIso, endIso);
    if (rangeErr) {
      setError(t(($) => $.validation[rangeErr]));
      return;
    }
    setError(null);
    try {
      const workingConfig = getWorkingHoursConfig();
      const report = await generateReportSnapshot(workspaceId, reportName, startIso, endIso, {
        minImportance,
        includeNonObservable,
        teamId: teamId || null,
        locale,
        workingDays: workingConfig.workingDays,
        workingStartHour: workingConfig.startHour,
        workingEndHour: workingConfig.endHour,
        workingHoursEnabled: workingConfig.enabled,
      });
      onReportCreated(report);
      setSelectedReportId(report.id);
      setFormOpen(false);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  function applyWeekPreset(offsetWeeks: number) {
    const range = calendarWeekRange(new Date(), calendarSystem, offsetWeeks);
    setPeriodStart(toLocalDateTimeInput(range.start));
    setPeriodEnd(toLocalDateTimeInput(range.end));
  }

  async function copyReportMarkdown(reportData: ParsedReport) {
    const markdown =
      reportData.markdownSummary ||
      `# ${reportData.reportName}\n\nPeriod: ${reportData.periodStart} – ${reportData.periodEnd}\n`;
    await copyText(markdown);
  }

  async function copyText(markdown: string) {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopiedNotice(t(($) => $.analytics.copiedMarkdown));
      setTimeout(() => setCopiedNotice(null), 2500);
    } catch {
      setCopiedNotice(t(($) => $.analytics.clipboardUnavailable));
    }
  }

  function downloadReportJson(report: ReportSnapshot) {
    const blob = new Blob([report.snapshotJson], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${report.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const activeReport = reports.find((r) => r.id === selectedReportId) ?? reports[0] ?? null;
  const activeReportData = activeReport ? safeParseJson<ParsedReport>(activeReport.snapshotJson) : null;
  const activeWeekly =
    activeReport && activeReport.schemaVersion >= 2 && activeReportData
      ? (activeReportData as unknown as WeeklyReport)
      : null;
  const teamNames = new Map(teams.map((team) => [team.id, team.name]));

  if (mode === "analytics") {
    return (
      <PersonalKpiView
        workspaceId={workspaceId}
        workspaceTimezone={workspaceTimezone}
        people={people}
        teams={teams}
        myTeamId={myTeamId}
      />
    );
  }

  const showForm = formOpen || reports.length === 0;

  return (
    <section className="panel-card app-page weekly-page" aria-labelledby="analytics-reports-title">
      <PageHeader
        className="no-print"
        titleId="analytics-reports-title"
        title={t(($) => $.analytics.titleReports)}
        actions={
          <div className="weekly-page-toolbar">
            {reports.length > 0 && (
              <label className="weekly-page-picker">
                <span>{t(($) => $.analytics.weeklyReport.page.report)}</span>
                <select
                  value={activeReport?.id ?? ""}
                  onChange={(event) => setSelectedReportId(event.target.value)}
                >
                  {reports.map((report) => (
                    <option key={report.id} value={report.id}>
                      {report.name} ·{" "}
                      {formatDateInWorkspaceTimezone(report.periodStart, workspaceTimezone, locale, calendarSystem)} –{" "}
                      {formatDateInWorkspaceTimezone(
                        new Date(new Date(report.periodEnd).getTime() - 1).toISOString(),
                        workspaceTimezone,
                        locale,
                        calendarSystem,
                      )}
                      {report.teamId && teamNames.has(report.teamId) ? ` · ${teamNames.get(report.teamId)}` : ""}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {reports.length > 0 && (
              <button
                type="button"
                className={formOpen ? "sx-btn" : "btn-cta"}
                aria-expanded={formOpen}
                aria-controls="weekly-report-form"
                onClick={() => setFormOpen((open) => !open)}
              >
                {!formOpen && (
                  <span className="btn-cta-icon" aria-hidden="true">
                    <PlusIcon size={16} />
                  </span>
                )}
                <span>
                  {formOpen ? t(($) => $.analytics.weeklyReport.page.closeForm) : t(($) => $.analytics.weeklyReport.page.newReport)}
                </span>
              </button>
            )}
          </div>
        }
      />
      {error && <p className="error">{error}</p>}

      {showForm && (
        <form id="weekly-report-form" className="subcard stack-form no-print weekly-page-form" onSubmit={handleGenerateReport}>
          <div>
            <h3>{t(($) => $.analytics.reportGenTitle)}</h3>
            <p className="muted">{t(($) => $.analytics.reportGenDesc)}</p>
          </div>
          <input
            aria-label={t(($) => $.analytics.reportName)}
            value={reportName}
            onChange={(e) => setReportName(e.target.value)}
            required
          />
          <div className="weekly-form-row">
            <button type="button" className="btn-ghost" onClick={() => applyWeekPreset(0)}>
              {t(($) => $.analytics.weeklyReport.form.thisWeek)}
            </button>
            <button type="button" className="btn-ghost" onClick={() => applyWeekPreset(-1)}>
              {t(($) => $.analytics.weeklyReport.form.lastWeek)}
            </button>
          </div>
          <div className="weekly-form-grid">
            <DatePicker
              ariaLabel={t(($) => $.analytics.periodStart)}
              mode="datetime"
              value={periodStart}
              onChange={(next) => setPeriodStart(next)}
            />
            <DatePicker
              ariaLabel={t(($) => $.analytics.periodEnd)}
              mode="datetime"
              value={periodEnd}
              onChange={(next) => setPeriodEnd(next)}
            />
          </div>
          <div className="weekly-form-grid">
            {teams.length > 0 && (
              <label className="small-field">
                {t(($) => $.analytics.weeklyReport.form.team)}
                <select
                  aria-label={t(($) => $.analytics.weeklyReport.form.team)}
                  value={teamId}
                  onChange={(e) => setTeamId(e.target.value)}
                >
                  <option value="">{t(($) => $.analytics.allTeams)}</option>
                  {teams.map((team) => (
                    <option key={team.id} value={team.id}>
                      {team.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="small-field">
              {t(($) => $.analytics.minImportanceLabel)}
              <select
                aria-label={t(($) => $.analytics.minImportanceLabel)}
                value={minImportance}
                onChange={(e) => setMinImportance(e.target.value as ImportanceLevel)}
              >
                <option value="low">{t(($) => $.analytics.impLow)}</option>
                <option value="medium">{t(($) => $.analytics.impMedium)}</option>
                <option value="high">{t(($) => $.analytics.impHigh)}</option>
                <option value="critical">{t(($) => $.analytics.impCritical)}</option>
              </select>
            </label>
          </div>
          <label className="checkbox-inline">
            <input
              type="checkbox"
              checked={includeNonObservable}
              onChange={(e) => setIncludeNonObservable(e.target.checked)}
            />
            <span>{t(($) => $.analytics.includeNonObsLabel)}</span>
          </label>
          <button type="submit">{t(($) => $.analytics.finalizeBriefBtn)}</button>
        </form>
      )}

      {activeReport && activeWeekly ? (
        <WeeklyReportView
          snapshot={activeReport}
          report={activeWeekly}
          workspaceTimezone={workspaceTimezone}
          locale={locale}
          calendarSystem={calendarSystem}
          copiedNotice={copiedNotice}
          onCopyMarkdown={(markdown) => void copyText(markdown)}
          onDownloadJson={downloadReportJson}
        />
      ) : activeReport && activeReportData ? (
        <div className="stack-gap">
          <p className="notice no-print">{t(($) => $.analytics.weeklyReport.legacyNotice)}</p>
          <ReportViewer
            activeReport={activeReport}
            activeReportData={activeReportData}
            workspaceTimezone={workspaceTimezone}
            locale={locale}
            calendarSystem={calendarSystem}
            copiedNotice={copiedNotice}
            onCopyMarkdown={copyReportMarkdown}
            onDownloadJson={downloadReportJson}
          />
        </div>
      ) : (
        <p className="muted weekly-empty">{t(($) => $.analytics.weeklyReport.page.empty)}</p>
      )}

      {tasks && tasks.length > 0 && onSetExecutionStatus && (
        <details
          className="weekly-live-board no-print"
          onToggle={(event) => setLiveBoardOpen(event.currentTarget.open)}
        >
          <summary>
            <span>{t(($) => $.analytics.weeklyReport.page.liveBoard)}</span>
            <small className="muted">{t(($) => $.analytics.weeklyReport.page.liveBoardHint)}</small>
          </summary>
          {liveBoardOpen && (
            <OperationalFlowReport
              tasks={tasks}
              taskTemplates={taskTemplates}
              people={people}
              workspaceTimezone={workspaceTimezone}
              todayKey={todayKey ?? dateKeyInTimezone(new Date().toISOString(), workspaceTimezone)}
              onSetExecutionStatus={onSetExecutionStatus}
              onPostpone={onPostpone}
              onInspectTask={onInspectTask}
            />
          )}
        </details>
      )}
    </section>
  );
}

