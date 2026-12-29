import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  getPersonalKpiAnalysis,
  savedReportSave,
  savedReportList,
  savedReportGet,
  savedReportDelete,
  printWebview,
  readEvidence,
  type PersonalKpiAnalysis,
  type PersonalKpiPersonSummary,
  type PersonalKpiTaskDetail,
  type PersonalKpiTaskEvidence,
  type SavedReportHeader,
  type Person,
  type Team,
} from "../../lib/tauri";
import {
  formatBytes,
  formatCommandError,
  formatDateInWorkspaceTimezone,
  formatInWorkspaceTimezone,
  toLocalDateTimeInput,
  dateKeyInTimezone,
} from "../../lib/format";
import { validatePeriodRange } from "../../lib/validation";
import { translateValue, useI18n, type CalendarSystem, type Translate } from "../../lib/i18n";
import { gregorianToJalali, jalaliMonthName, jalaliToGregorian } from "../../lib/jalali";
import { getPersonDisplayName } from "../../lib/people";
import {
  getWorkingHoursConfig,
  isWorkingDay,
  workingDayMinutes,
  WORKING_HOURS_CHANGED_EVENT,
  type WorkingHoursConfig,
} from "../../lib/workingHours";
import { AssigneePicker } from "../shared/AssigneePicker";
import { useConfirm } from "../shared/useConfirm";
import { DatePicker } from "../shared/DatePicker";
import {
  PersonalBlockersPanel,
  PersonalImprovementsPanel,
  PersonalScorecardPanel,
} from "./PersonalInsights";
import {
  busyShare,
  dayActivity,
  labelRows,
  personHeadline,
  personNarrative,
  taskStageTimes,
} from "../../lib/personalReport";
import { workDurationText } from "../../lib/oneOnOneTiming";
import { PersonHeadline } from "./PersonHeadline";
import { PersonOneOnOnePanel } from "./PersonOneOnOnePanel";
import { PersonWorkPattern, type WorkPatternPoint } from "./PersonWorkPattern";
import { getAvailabilityOverview, listTimeOff, type DayCounts } from "../../lib/tauri/availability";
import { existingTeam, useTeamChoice } from "../../lib/myTeam";
import { dateKeysBetween } from "../availability/availabilityRules";
import { AvailabilityLine } from "../availability/AvailabilityLine";
import {
  AlertIcon,
  BarChartIcon,
  CalendarIcon,
  CheckCircleIcon,
  ClockIcon,
  SparklesIcon,
  DownloadIcon,
  FolderIcon,
  PrinterIcon,
  TrashIcon,
  XIcon,
  LinkIcon,
  PaperclipIcon,
  FileTextIcon,
  MessageSquareIcon,
  StarIcon,
  UsersIcon,
  FilterIcon,
  RotateCcwIcon,
} from "../shared/Icons";
import { PageHeader } from "../shared/PageHeader";

type PersonalKpiViewProps = {
  workspaceId: string;
  workspaceTimezone: string;
  people: Person[];
  teams: Team[];
  /** My team; undefined while it loads. The report opens on it. */
  myTeamId?: string | null;
};

function defaultRange(calendarSystem: "gregorian" | "jalali") {
  const end = new Date();
  const start = new Date(end);
  if (calendarSystem === "jalali") {
    const j = gregorianToJalali(end.getFullYear(), end.getMonth() + 1, end.getDate());
    const g = jalaliToGregorian(j.jy, j.jm, 1);
    start.setFullYear(g.gy, g.gm - 1, g.gd);
    start.setHours(0, 0, 0, 0);
  } else {
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
  }
  return { start: toLocalDateTimeInput(start), end: toLocalDateTimeInput(end) };
}

/** Whole numbers, ratios and shares in the UI's digits. */
function numberFormatters(t: Translate) {
  const num = (value: number, grouping = true) =>
    grouping ? t(($) => $.analytics.personalReport.headline.number, { value }) : t(($) => $.analytics.personalReport.headline.year, { value });
  const pct = (share: number) => t(($) => $.analytics.personalReport.headline.percent, { value: Math.round(share * 100) });
  const ratio = (part: number, whole: number) => `${num(part)}/${num(whole)}`;
  return { num, pct, ratio };
}

/**
 * The days of the period for the work pattern chart, with each day's
 * counts of tasks in each stage and completed.
 * Non-working days appear only when something was completed on them.
 */
function computeDailySeries(
  tasks: PersonalKpiTaskDetail[],
  periodStart: string,
  periodEnd: string,
  workspaceTimezone: string,
  calendarSystem: CalendarSystem,
  workingConfig: WorkingHoursConfig,
  t: Translate,
  locale: string,
  /** The person's own working days, holidays, and time off, when known. */
  days?: { workingDays: number[] | null; offDates: Set<string> },
): WorkPatternPoint[] {
  const config = days?.workingDays ? { ...workingConfig, workingDays: days.workingDays } : workingConfig;
  const weekdayNames = t(($) => $.analytics.chartWeekdays, { returnObjects: true });
  const { num } = numberFormatters(t);
  const toKey = (iso: string) => dateKeyInTimezone(iso, workspaceTimezone);
  const endIso = new Date(Math.min(Date.parse(periodEnd), Date.now())).toISOString();
  const activity = dayActivity(tasks, toKey, endIso);

  const [sY, sM, sD] = toKey(periodStart).split("-").map(Number);
  const [eY, eM, eD] = toKey(periodEnd).split("-").map(Number);
  const curr = new Date(Date.UTC(sY || 1970, (sM || 1) - 1, sD || 1, 12, 0, 0));
  const endDateObj = new Date(Date.UTC(eY || 1970, (eM || 1) - 1, eD || 1, 12, 0, 0));

  const points: WorkPatternPoint[] = [];
  let guard = 0;
  while (curr <= endDateObj && guard < 180) {
    guard++;
    const gy = curr.getUTCFullYear();
    const gm = curr.getUTCMonth() + 1;
    const gd = curr.getUTCDate();
    const dateKey = `${gy}-${String(gm).padStart(2, "0")}-${String(gd).padStart(2, "0")}`;
    const day = activity(dateKey);
    const isWorkDay =
      isWorkingDay(curr, workspaceTimezone, config) && (!workingConfig.enabled || !days?.offDates.has(dateKey));
    if (!isWorkDay && day.completed === 0) {
      curr.setUTCDate(curr.getUTCDate() + 1);
      continue;
    }

    const dayName = weekdayNames[curr.getUTCDay()];
    let label: string;
    let fullLabel: string;
    if (calendarSystem === "jalali") {
      const { jy, jm, jd } = gregorianToJalali(gy, gm, gd);
      label = `${dayName} ${num(jd)}`;
      fullLabel = `${dayName} ${num(jd)} ${jalaliMonthName(locale, jm)} ${num(jy, false)}`;
    } else {
      label = `${dayName} ${num(gd)}`;
      fullLabel = `${dayName}, ${curr.toLocaleDateString(locale, { month: "short", day: "numeric", timeZone: "UTC" })}`;
    }
    if (!isWorkDay) {
      label += ` (${t(($) => $.analytics.chartOffDayShort)})`;
      fullLabel += ` (${t(($) => $.analytics.chartNonWorkingDay)})`;
    }

    points.push({ dateKey, label, fullLabel, ...day, isOffDay: !isWorkDay });
    curr.setUTCDate(curr.getUTCDate() + 1);
  }
  return points;
}

function ReportEvidenceCard({
  ev,
  workspaceId,
  workspaceTimezone,
  locale,
  calendarSystem,
}: {
  ev: PersonalKpiTaskEvidence;
  workspaceId: string;
  workspaceTimezone: string;
  locale: string;
  calendarSystem: CalendarSystem;
}) {
  const [imgData, setImgData] = useState<string | null>(null);
  const isImage =
    ev.mimeType.startsWith("image/") ||
    /\.(png|jpe?g|webp|gif|svg)$/i.test(ev.originalName);

  useEffect(() => {
    if (isImage && ev.evidenceKind === "file") {
      let active = true;
      readEvidence(workspaceId, ev.id)
        .then((content) => {
          if (active && content.contentBase64) {
            setImgData(`data:${content.mimeType || "image/png"};base64,${content.contentBase64}`);
          }
        })
        .catch(() => {});
      return () => {
        active = false;
      };
    }
  }, [workspaceId, ev.id, isImage, ev.evidenceKind]);

  return (
    <div className={`task-evidence-card report-evidence-card ${isImage ? "is-image-card" : ""}`} key={ev.id}>
      {isImage && imgData ? (
        <div className="evidence-image-preview-wrapper">
          <img
            src={imgData}
            alt={ev.title || ev.originalName}
            className="report-evidence-img"
          />
        </div>
      ) : (
        <div className="evidence-icon-wrap">
          {ev.url ? (
            <LinkIcon size={16} />
          ) : ev.textContent ? (
            <FileTextIcon size={16} />
          ) : (
            <PaperclipIcon size={16} />
          )}
        </div>
      )}
      <div className="evidence-info">
        {ev.url ? (
          <a href={ev.url} target="_blank" rel="noopener noreferrer" className="evidence-title">
            {ev.title || ev.originalName}
          </a>
        ) : (
          <strong className="evidence-title" title={ev.originalName}>
            {ev.title || ev.originalName}
          </strong>
        )}
        {ev.textContent && (
          <p className="evidence-text-preview">{ev.textContent}</p>
        )}
        <div className="evidence-subtext">
          {ev.sizeBytes > 0 && (
            <span>
              {[formatBytes(ev.sizeBytes), ev.mimeType].filter(Boolean).join(" · ")}
            </span>
          )}
          <span>
            {formatInWorkspaceTimezone(ev.createdAt, workspaceTimezone, locale, calendarSystem)}
          </span>
        </div>
      </div>
    </div>
  );
}

function PersonReportDossier({
  personSummary,
  person,
  teamName,
  analysisPeriodStart,
  analysisPeriodEnd,
  workspaceId,
  workspaceTimezone,
  locale,
  calendarSystem,
  t,
  showAllPeriodTasks,
  setShowAllPeriodTasks,
  workingConfig,
}: {
  personSummary: PersonalKpiPersonSummary;
  person?: Person;
  teamName: string;
  analysisPeriodStart: string;
  analysisPeriodEnd: string;
  workspaceId: string;
  workspaceTimezone: string;
  locale: string;
  calendarSystem: CalendarSystem;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  t: Translate;
  showAllPeriodTasks: boolean;
  setShowAllPeriodTasks?: (updater: (prev: boolean) => boolean) => void;
  workingConfig: WorkingHoursConfig;
}) {
  const displayName = person ? getPersonDisplayName(person) : personSummary.displayName;
  // Working days left after holidays and time off; the report skips the same days.
  const [availableDays, setAvailableDays] = useState<DayCounts | null>(null);
  const [dayRule, setDayRule] = useState<{ workingDays: number[] | null; offDates: Set<string> } | undefined>();
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      getAvailabilityOverview(workspaceId, analysisPeriodStart, analysisPeriodEnd),
      listTimeOff(workspaceId, personSummary.personId),
    ])
      .then(([overview, timeOff]) => {
        if (cancelled) return;
        const row = overview.people.find((item) => item.personId === personSummary.personId);
        setAvailableDays(row?.days ?? null);
        const offDates = new Set(overview.holidays.map((holiday) => holiday.date));
        for (const entry of timeOff) {
          if (entry.endDate < overview.startDate || entry.startDate > overview.endDate) continue;
          for (const key of dateKeysBetween(entry.startDate, entry.endDate)) offDates.add(key);
        }
        setDayRule({ workingDays: row?.workingDays ?? null, offDates });
      })
      .catch(() => {
        if (cancelled) return;
        setAvailableDays(null);
        setDayRule(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, analysisPeriodStart, analysisPeriodEnd, personSummary.personId]);
  const taskNames = useMemo(
    () => Object.fromEntries(personSummary.tasks.map((task) => [task.taskId, task.templateName])),
    [personSummary.tasks],
  );
  const scorecard = personSummary.scorecard;
  // Reports saved before blockers and the scorecard existed carry none of them.
  const hasInsights = (scorecard?.dimensions.length ?? 0) > 0;
  const [scheduleFilter, setScheduleFilter] = useState<"all" | "standard" | "off_schedule">("all");
  const dayMinutes = workingDayMinutes(workingConfig);
  const { num, ratio } = numberFormatters(t);
  const labels = useMemo(() => labelRows(personSummary.labelsBreakdown ?? []), [personSummary.labelsBreakdown]);

  const dailySeries = useMemo(() => {
    return computeDailySeries(
      personSummary.tasks,
      analysisPeriodStart,
      analysisPeriodEnd,
      workspaceTimezone,
      calendarSystem,
      workingConfig,
      t,
      locale,
      dayRule,
    );
  }, [personSummary.tasks, analysisPeriodStart, analysisPeriodEnd, workspaceTimezone, calendarSystem, workingConfig, t, locale, dayRule]);

  const personTasks = useMemo(() => {
    return personSummary.tasks.filter((task) => {
      if (!showAllPeriodTasks) {
        const hasComments = task.reviews.length > 0;
        const hasEvidence = task.evidence.length > 0;
        if (!hasComments && !hasEvidence) return false;
      }
      if (scheduleFilter === "standard") {
        if (task.isOffDay || task.isOffHours) return false;
      } else if (scheduleFilter === "off_schedule") {
        if (!task.isOffDay && !task.isOffHours) return false;
      }
      return true;
    });
  }, [personSummary.tasks, showAllPeriodTasks, scheduleFilter]);

  const initials = displayName
    .split(" ")
    .map((part) => part[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <div className="person-report-dossier" id={`dossier-${personSummary.personId}`}>
      {/* 1. Dossier Header */}
      <div className="person-dossier-header">
        <div className="person-dossier-info">
          <div className="person-dossier-avatar" title={displayName}>
            {person?.avatarUrl ? (
              <img src={person.avatarUrl} alt={displayName} />
            ) : (
              <span>{initials || "U"}</span>
            )}
          </div>
          <div>
            <div className="person-dossier-name-row">
              <h3 className="person-dossier-name">{displayName}</h3>
              <span className="badge muted">{teamName}</span>
              {person?.role && <span className="badge">{person.role}</span>}
            </div>
            <p className="person-dossier-subtitle">
              {t(($) => $.analytics.personReportSubtitle)} · {t(($) => $.analytics.analysisPeriodLabel)}:{" "}
              {formatInWorkspaceTimezone(analysisPeriodStart, workspaceTimezone, locale, calendarSystem)} →{" "}
              {formatInWorkspaceTimezone(analysisPeriodEnd, workspaceTimezone, locale, calendarSystem)}
            </p>
          </div>
        </div>

        {/* Overall score: shown only when enough tasks were measured. */}
        <div className="person-dossier-score-pills">
          <div className="dossier-score-card">
            <span className="dossier-score-title">{t(($) => $.analytics.personalReport.overall)}</span>
            <span className="dossier-score-val">
              {scorecard?.overall == null ? "—" : num(Math.round(scorecard.overall))}
            </span>
            {scorecard && (
              <span className="dossier-score-title">
                {scorecard.overall == null
                  ? t(($) => $.analytics.personalReport.notMeasured)
                  : translateValue(t, "analytics.personalReport.confidence", scorecard.overallConfidence)}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* 2. What happened, in one paragraph built from the same figures as the tiles. */}
      <div className="person-narrative-card">
        <div className="narrative-badge">
          <SparklesIcon size={14} />
          <span>{t(($) => $.analytics.personNarrativeSummary)}</span>
        </div>
        <p className="narrative-text">{personNarrative(t, locale, displayName, personSummary, dayMinutes)}</p>
      </div>

      {/* 3. Headline figures: delivery, on time, speed, load, quality. */}
      <PersonHeadline tiles={personHeadline(t, personSummary, dayMinutes)} t={t} />

      {/* 4. Blockers and improvement focus: what to act on. */}
      {hasInsights && (
        <div className="personal-insight-grid">
          <PersonalBlockersPanel
            blockers={personSummary.blockers ?? []}
            t={t}
            locale={locale}
            workspaceTimezone={workspaceTimezone}
            calendarSystem={calendarSystem}
          />
          <PersonalImprovementsPanel
            improvements={personSummary.improvements ?? []}
            taskNames={taskNames}
            t={t}
            locale={locale}
          />
        </div>
      )}
      {availableDays && <AvailabilityLine days={availableDays} t={t} />}

      {/* 5. 1:1s: cadence, open agreed actions and latest competency scores (live). */}
      <PersonOneOnOnePanel
        workspaceId={workspaceId}
        personId={personSummary.personId}
        periodStart={analysisPeriodStart}
        periodEnd={analysisPeriodEnd}
        timezone={workspaceTimezone}
      />

      {/* 6. Scorecard: dimensions with confidence; unmeasured ones say so. */}
      {hasInsights && <PersonalScorecardPanel scorecard={scorecard} t={t} />}

      {/* 7. Daily work pattern: counts of tasks by stage, not hours. */}
      <PersonWorkPattern points={dailySeries} t={t} />

      {/* 8. Label breakdown with per-task averages. */}
      {labels.length > 0 && (
        <div className="subcard labels-breakdown-card">
          <div className="operations-heading">
            <div>
              <h3>{t(($) => $.analytics.labelsBreakdown)}</h3>
              <p className="muted">{t(($) => $.analytics.personalReport.labels.desc)}</p>
            </div>
          </div>
          <div className="table-scroll">
            <table className="labels-breakdown-table">
              <thead>
                <tr>
                  <th>{t(($) => $.analytics.labelName)}</th>
                  <th>{t(($) => $.analytics.taskCount)}</th>
                  <th>{t(($) => $.analytics.personalCompleted)}</th>
                  <th>{t(($) => $.analytics.onTimeColumn)}</th>
                  <th>{t(($) => $.analytics.personalReport.labels.devPerTask)}</th>
                  <th>{t(($) => $.analytics.personalReport.labels.qaPerTask)}</th>
                  <th>{t(($) => $.analytics.personalReport.labels.deployPerTask)}</th>
                  <th>{t(($) => $.analytics.weightedPointsShort)}</th>
                </tr>
              </thead>
              <tbody>
                {labels.map((item) => (
                  <tr key={item.label}>
                    <td data-label={t(($) => $.analytics.labelName)}>
                      <strong>{item.label || t(($) => $.analytics.unlabeledTask)}</strong>
                    </td>
                    <td data-label={t(($) => $.analytics.taskCount)}>{num(item.taskCount)}</td>
                    <td data-label={t(($) => $.analytics.personalCompleted)}>{num(item.completedCount)}</td>
                    <td data-label={t(($) => $.analytics.onTimeColumn)}>
                      {item.completedCount > 0 ? ratio(item.onTimeCount, item.completedCount) : "—"}
                    </td>
                    <td data-label={t(($) => $.analytics.personalReport.labels.devPerTask)}>
                      {item.devPerTask === null ? "—" : workDurationText(t, item.devPerTask, dayMinutes)}
                    </td>
                    <td data-label={t(($) => $.analytics.personalReport.labels.qaPerTask)}>
                      {item.qaPerTask === null ? "—" : workDurationText(t, item.qaPerTask, dayMinutes)}
                    </td>
                    <td data-label={t(($) => $.analytics.personalReport.labels.deployPerTask)}>
                      {item.deployPerTask === null ? "—" : workDurationText(t, item.deployPerTask, dayMinutes)}
                    </td>
                    <td data-label={t(($) => $.analytics.weightedPointsShort)}>
                      <strong>{num(item.points)}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 9. Task evidence: reviews, comments and attachments. */}
      <div className="subcard">
        <div className="operations-heading">
          <div>
            <h3>
              {t(($) => $.analytics.tasksListTitle)} ({personTasks.length})
            </h3>
            <p className="muted">
              {displayName} · {personTasks.length} {t(($) => $.analytics.taskCount)}
            </p>
          </div>
          <div className="operations-actions hide-on-print task-schedule-toolbar">
            <div
              className="segmented-control task-schedule-tabs"
              role="group"
              aria-label={t(($) => $.analytics.scheduleFilterLabel)}
            >
              <button
                type="button"
                aria-pressed={scheduleFilter === "all"}
                className={`small task-schedule-btn ${scheduleFilter === "all" ? "primary" : "ghost"}`}
                onClick={() => setScheduleFilter("all")}
              >
                {t(($) => $.analytics.scheduleFilterAll)}
              </button>
              <button
                type="button"
                aria-pressed={scheduleFilter === "standard"}
                className={`small task-schedule-btn ${scheduleFilter === "standard" ? "primary" : "ghost"}`}
                onClick={() => setScheduleFilter("standard")}
              >
                {t(($) => $.analytics.scheduleFilterStandard)}
              </button>
              <button
                type="button"
                aria-pressed={scheduleFilter === "off_schedule"}
                className={`small task-schedule-btn ${scheduleFilter === "off_schedule" ? "primary" : "ghost"}`}
                onClick={() => setScheduleFilter("off_schedule")}
              >
                {t(($) => $.analytics.scheduleFilterOffSchedule)}
                {((personSummary.offDayTaskCount ?? 0) > 0 || (personSummary.offHoursTaskCount ?? 0) > 0) && (
                  <span className="task-schedule-count">
                    ({(personSummary.offDayTaskCount ?? 0) + (personSummary.offHoursTaskCount ?? 0)})
                  </span>
                )}
              </button>
            </div>

            {setShowAllPeriodTasks && (
              <button
                type="button"
                aria-pressed={showAllPeriodTasks}
                className="secondary small"
                onClick={() => setShowAllPeriodTasks((curr) => !curr)}
              >
                {showAllPeriodTasks ? t(($) => $.analytics.showDocumentedOnly) : t(($) => $.analytics.showAllPeriodTasks)}
              </button>
            )}
          </div>
        </div>

        {personTasks.length === 0 ? (
          <p className="muted kpi-empty-inline">
            {t(($) => $.analytics.noScoredTasksFound)}
          </p>
        ) : (
          <div className="task-activity-list">
            {personTasks.map((task, idx) => (
              <div className="task-activity-card report-task-card" key={task.taskId}>
                {/* Top Header Strip */}
                <div className="task-activity-header">
                  <div className="task-activity-title">
                    <span className="task-index-badge">{idx + 1}</span>
                    <span className="task-template-heading" dir="auto">{task.templateName}</span>
                    <span className={`badge ${task.executionStatus === "completed" ? "success" : "muted"}`}>
                      {translateValue(t, "badges.execution", task.executionStatus)}
                    </span>
                    <span className="badge muted">{translateValue(t, "badges.importance", task.importance)}</span>
                    {task.isOnTime === true && (
                      <span className="badge success">{t(($) => $.analytics.personalReport.onTimeBadge)}</span>
                    )}
                    {task.isOnTime === false && (
                      <span className="badge warning">{t(($) => $.analytics.personalReport.lateBadge)}</span>
                    )}
                    {task.isOverdue && (
                      <span className="badge danger">{t(($) => $.analytics.personalReport.overdueBadge)}</span>
                    )}
                    {task.carriedOver && !task.isOverdue && (
                      <span className="badge muted">{t(($) => $.analytics.personalReport.carriedOverBadge)}</span>
                    )}
                    {(task.postponementCount ?? 0) > 0 && (
                      <span
                        className="badge warning"
                        title={(task.postponementReasons ?? []).join(" · ") || undefined}
                      >
                        {t(($) => $.analytics.personalReport.postponedTimes, { count: task.postponementCount ?? 0 })}
                      </span>
                    )}
                    {task.isOffDay && (
                      <span className="badge warning badge-with-icon" title={t(($) => $.analytics.completedOnOffDay)}>
                        <CalendarIcon size={11} />
                        {t(($) => $.analytics.offDayBadge)}
                      </span>
                    )}
                    {task.isOffHours && (
                      <span className="badge warning badge-with-icon" title={t(($) => $.analytics.completedOnOffHours)}>
                        <ClockIcon size={11} />
                        {t(($) => $.analytics.offHoursBadge)}
                      </span>
                    )}
                    {task.isJiraLinked ? (
                      <span className="jira-badge is-linked" title={t(($) => $.analytics.linkedJira)}>
                        <LinkIcon size={12} />
                        {task.jiraIssueKeys.join(", ") || t(($) => $.analytics.linkedJira)}
                      </span>
                    ) : (
                      <span className="jira-badge is-unlinked" title={t(($) => $.analytics.notLinkedToJira)}>
                        <AlertIcon size={12} />
                        {t(($) => $.analytics.notLinkedToJira)}
                      </span>
                    )}
                  </div>

                  {/* Executive Score & Timing Badges */}
                  <div className="task-activity-meta">
                    {taskStageTimes(task).map(({ stage, minutes }) => (
                      <span
                        key={stage}
                        className={`stage-time-pill stage-${stage}`}
                        title={t(($) => $.analytics.stageHelp[stage])}
                      >
                        {t(($) => $.analytics.stages[stage])}: {workDurationText(t, minutes, dayMinutes)}
                      </span>
                    ))}
                    {task.totalTimeMinutes !== null && task.totalTimeMinutes > 0 && (
                      <span className="stage-time-pill" title={t(($) => $.analytics.timeColumn)}>
                        <ClockIcon size={12} />
                        {workDurationText(t, task.totalTimeMinutes, dayMinutes)}
                      </span>
                    )}
                  </div>
                </div>

                {/* Meta Sub-bar */}
                <div className="task-activity-meta task-activity-subbar">
                  {task.assigneeNames.length > 0 && (
                    <span className="muted">
                      <strong>{t(($) => $.analytics.personColumn)}:</strong> {task.assigneeNames.join(", ")}
                    </span>
                  )}
                  {task.commitmentAt && (
                    <span className="muted kpi-meta-inline">
                      <CalendarIcon size={12} />
                      <strong>{t(($) => $.analytics.personalReport.commitment)}:</strong>{" "}
                      {formatInWorkspaceTimezone(task.commitmentAt, workspaceTimezone, locale, calendarSystem)}
                      {task.effectiveCommitmentAt &&
                        ` · ${t(($) => $.availability.movedTo, {
                          date: formatInWorkspaceTimezone(task.effectiveCommitmentAt, workspaceTimezone, locale, calendarSystem),
                        })}`}
                    </span>
                  )}
                  {task.completedAt && (
                    <span className="muted kpi-meta-inline">
                      <CheckCircleIcon size={12} />
                      <strong>{t(($) => $.analytics.completionDate)}:</strong>{" "}
                      {formatInWorkspaceTimezone(task.completedAt, workspaceTimezone, locale, calendarSystem)}
                    </span>
                  )}
                  {task.labels.length > 0 && (
                    <div className="kpi-tags-inline">
                      {task.labels.map((lbl) => (
                        <span key={lbl} className="tag-chip kpi-tag-chip">
                          #{lbl}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Description */}
                {task.description && (
                  <div className="task-activity-desc">{task.description}</div>
                )}

                {/* Details container (always visibly listed, no toggle button needed) */}
                <div className="report-task-details">
                  {/* Reviews & Comments */}
                  {task.reviews.length > 0 && (
                    <div className="task-reviews-box report-box">
                      <span className="task-sub-heading">
                        <MessageSquareIcon size={13} />
                        {t(($) => $.analytics.allCommentsTitle)} ({task.reviews.length})
                      </span>
                      <div className="task-reviews-list">
                        {task.reviews.map((rev) => (
                          <div className="task-review-item report-review-card" key={rev.id}>
                            {rev.qualityScore !== null ? (
                              <div className="review-rating-badge">
                                <StarIcon size={14} />
                                <span>{rev.qualityScore}/5</span>
                              </div>
                            ) : (
                              <div className="review-rating-badge is-unrated" title={t(($) => $.analytics.commentWithoutScore)}>
                                <MessageSquareIcon size={14} />
                                <span>{t(($) => $.analytics.commentWithoutScore)}</span>
                              </div>
                            )}
                            <div className="review-content">
                              <p className="review-notes">{rev.notes || rev.outcome}</p>
                              <div className="review-meta">
                                {rev.reviewerName && (
                                  <span className="muted">
                                    {t(($) => $.analytics.reviewerPrefix)}: <strong>{rev.reviewerName}</strong>
                                  </span>
                                )}
                                <span className="muted">
                                  {formatInWorkspaceTimezone(rev.createdAt, workspaceTimezone, locale, calendarSystem)}
                                </span>
                                {rev.issueFlag && (
                                  <span className="badge danger">
                                    {t(($) => $.analytics.issueShort)}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Evidence & Media */}
                  {task.evidence.length > 0 && (
                    <div className="task-evidence-box report-box">
                      <span className="task-sub-heading">
                        <PaperclipIcon size={13} />
                        {t(($) => $.analytics.evidenceDossierTitle)} ({task.evidence.length})
                      </span>
                      <div className="task-evidence-grid">
                        {task.evidence.map((ev) => (
                          <ReportEvidenceCard
                            key={ev.id}
                            ev={ev}
                            workspaceId={workspaceId}
                            workspaceTimezone={workspaceTimezone}
                            locale={locale}
                            calendarSystem={calendarSystem}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function PersonalKpiView({
  workspaceId,
  workspaceTimezone,
  people,
  teams,
  myTeamId,
}: PersonalKpiViewProps) {
  const { locale, dir, calendarSystem, t } = useI18n();
  const { confirm, confirmDialog } = useConfirm();
  const initialRange = useMemo(() => defaultRange(calendarSystem), [calendarSystem]);
  const [granularity, setGranularity] = useState<"weekly" | "monthly" | "custom">("monthly");
  const [periodStart, setPeriodStart] = useState(initialRange.start);
  const [periodEnd, setPeriodEnd] = useState(initialRange.end);
  const [selectedPersonIds, setSelectedPersonIds] = useState<string[]>([]);
  const {
    value: teamId,
    choose: setTeamId,
    ready: myTeamReady,
    touched: teamTouched,
  } = useTeamChoice<string | null>(myTeamId, teams, null, (id) => id, workspaceId);
  const [analysis, setAnalysis] = useState<PersonalKpiAnalysis | null>(null);
  const [activePersonTab, setActivePersonTab] = useState<string>("all");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [showAllPeriodTasks, setShowAllPeriodTasks] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [workingConfig, setWorkingConfig] = useState<WorkingHoursConfig>(getWorkingHoursConfig());
  const personTabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    const handleWorkingHoursChange = () => {
      setWorkingConfig(getWorkingHoursConfig());
    };
    window.addEventListener(WORKING_HOURS_CHANGED_EVENT, handleWorkingHoursChange);
    return () => window.removeEventListener(WORKING_HOURS_CHANGED_EVENT, handleWorkingHoursChange);
  }, []);

  // Saved reports state
  const [savedReportsOpen, setSavedReportsOpen] = useState(false);
  const [savedReports, setSavedReports] = useState<SavedReportHeader[]>([]);
  const [activeReportName, setActiveReportName] = useState<string | null>(null);
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [reportTitleInput, setReportTitleInput] = useState("");
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!saveModalOpen && !savedReportsOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setSaveModalOpen(false);
        setSavedReportsOpen(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [saveModalOpen, savedReportsOpen]);

  const activeFiltersCount =
    (teamId ? 1 : 0) + (selectedPersonIds.length > 0 ? 1 : 0) + (granularity === "custom" ? 1 : 0);

  function handleResetFilters() {
    setTeamId(existingTeam(myTeamId, teams));
    setSelectedPersonIds([]);
    setPreset("monthly");
  }

  const selectedTeam = teams.find((team) => team.id === teamId);
  const peopleForPicker = teamId ? people.filter((person) => person.teamId === teamId) : people;

  function setPreset(next: "weekly" | "monthly") {
    const end = new Date();
    const start = new Date(end);

    if (next === "weekly") {
      if (calendarSystem === "jalali") {
        const day = end.getDay();
        const diffToSaturday = (day + 1) % 7;
        start.setDate(start.getDate() - diffToSaturday);
      } else {
        start.setDate(start.getDate() - 6);
      }
      start.setHours(0, 0, 0, 0);
    } else {
      if (calendarSystem === "jalali") {
        const j = gregorianToJalali(end.getFullYear(), end.getMonth() + 1, end.getDate());
        const g = jalaliToGregorian(j.jy, j.jm, 1);
        start.setFullYear(g.gy, g.gm - 1, g.gd);
      } else {
        start.setDate(1);
      }
      start.setHours(0, 0, 0, 0);
    }

    setGranularity(next);
    setPeriodStart(toLocalDateTimeInput(start));
    setPeriodEnd(toLocalDateTimeInput(end));
    setActiveReportName(null);
  }

  /** `teamOverride` lets the first run use My team before its state update lands. */
  async function runAnalysis(event?: FormEvent, teamOverride?: string | null) {
    event?.preventDefault();
    const scopeTeamId = teamOverride === undefined ? teamId : teamOverride;
    const startIso = new Date(periodStart).toISOString();
    const endIso = new Date(periodEnd).toISOString();
    const rangeError = validatePeriodRange(startIso, endIso);
    if (rangeError) {
      setError(t(($) => $.validation[rangeError]));
      return;
    }
    setError(null);
    setLoading(true);
    setActiveReportName(null);
    try {
      const next = await getPersonalKpiAnalysis(
        workspaceId,
        startIso,
        endIso,
        granularity,
        null,
        scopeTeamId,
        selectedPersonIds.length > 0 ? selectedPersonIds : undefined,
        {
          workingDays: workingConfig.workingDays,
          workingStartHour: workingConfig.startHour,
          workingEndHour: workingConfig.endHour,
          workingHoursEnabled: workingConfig.enabled,
        },
      );
      setAnalysis(next);
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setLoading(false);
    }
  }

  // First run waits for My team so the report opens on it.
  useEffect(() => {
    if (!myTeamReady) return;
    void runAnalysis(undefined, teamTouched() ? teamId : existingTeam(myTeamId, teams));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, myTeamReady]);

  async function loadSavedReportsList() {
    try {
      const list = await savedReportList(workspaceId);
      setSavedReports(list);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  function handleOpenSavedReports() {
    void loadSavedReportsList();
    setSavedReportsOpen(true);
  }

  async function handleLoadReport(reportId: string) {
    try {
      setLoading(true);
      const detail = await savedReportGet(reportId);
      setAnalysis(detail.reportData);
      setActiveReportName(detail.header.name);
      setPeriodStart(toLocalDateTimeInput(new Date(detail.header.periodStart)));
      setPeriodEnd(toLocalDateTimeInput(new Date(detail.header.periodEnd)));
      setSavedReportsOpen(false);
      setActivePersonTab("all");
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setLoading(false);
    }
  }

  async function handleDeleteReport(reportId: string) {
    if (!(await confirm(t(($) => $.analytics.deleteReportConfirm), t(($) => $.common.delete)))) return;
    try {
      await savedReportDelete(reportId);
      await loadSavedReportsList();
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  async function handleExportReport(reportId: string) {
    try {
      const detail = await savedReportGet(reportId);
      const blob = new Blob([JSON.stringify(detail, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `personal-report-${detail.header.periodStart.slice(0, 10)}-${detail.header.id.slice(0, 8)}.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  function defaultReportName() {
    const today = formatDateInWorkspaceTimezone(
      new Date().toISOString(),
      workspaceTimezone,
      locale,
      calendarSystem,
      true,
    );
    return `${t(($) => $.analytics.workReportTitle)} - ${today}`;
  }

  async function handleSaveCurrentReport(e: FormEvent) {
    e.preventDefault();
    if (!analysis) return;
    const name = reportTitleInput.trim() || defaultReportName();
    const targetNames =
      selectedPersonIds.length > 0
        ? people
            .filter((p) => selectedPersonIds.includes(p.id))
            .map((p) => getPersonDisplayName(p))
        : [t(($) => $.common.allPeople)];

    try {
      setLoading(true);
      const header = await savedReportSave({
        workspaceId,
        name,
        periodStart: analysis.periodStart,
        periodEnd: analysis.periodEnd,
        granularity: analysis.granularity,
        targetNames,
        locale,
        reportData: analysis,
      });
      setActiveReportName(header.name);
      setSaveModalOpen(false);
      setReportTitleInput("");
      setActionSuccess(t(($) => $.analytics.reportSavedSuccess));
      setTimeout(() => setActionSuccess(null), 4000);
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setLoading(false);
    }
  }

  const rows = analysis?.people ?? [];

  // Ensure activePersonTab is valid
  const effectiveActiveTab = useMemo(() => {
    if (activePersonTab === "all") return "all";
    if (rows.some((r) => r.personId === activePersonTab)) return activePersonTab;
    return "all";
  }, [activePersonTab, rows]);

  function handlePersonTabKeyDown(
    event: ReactKeyboardEvent<HTMLButtonElement>,
    tabOrder: string[],
    currentIndex: number,
  ) {
    // In right-to-left layouts "forward" points left.
    const forwardKey = dir === "rtl" ? "ArrowLeft" : "ArrowRight";
    const backwardKey = dir === "rtl" ? "ArrowRight" : "ArrowLeft";
    let nextIndex: number | null = null;

    if (event.key === forwardKey) {
      nextIndex = (currentIndex + 1) % tabOrder.length;
    } else if (event.key === backwardKey) {
      nextIndex = (currentIndex - 1 + tabOrder.length) % tabOrder.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = tabOrder.length - 1;
    }

    if (nextIndex === null) return;
    event.preventDefault();
    const targetId = tabOrder[nextIndex];
    setActivePersonTab(targetId);
    personTabRefs.current[targetId]?.focus();
  }

  return (
    <section className="panel-card app-page personal-kpi-shell" aria-labelledby="personal-kpi-title">
      <PageHeader
        className="personal-kpi-header hide-on-print"
        titleId="personal-kpi-title"
        title={activeReportName ? `${activeReportName} (${t(($) => $.analytics.savedReports)})` : t(($) => $.nav.analytics)}
        actions={
          <>
            <button
              type="button"
              className="sx-btn"
              onClick={() => setSaveModalOpen(true)}
              disabled={!analysis || loading}
              title={t(($) => $.analytics.saveReport)}
            >
              <DownloadIcon size={15} />
              <span>{t(($) => $.analytics.saveReport)}</span>
            </button>
            <button
              type="button"
              className="sx-btn"
              onClick={handleOpenSavedReports}
              title={t(($) => $.analytics.savedReports)}
            >
              <FolderIcon size={15} />
              <span>{t(($) => $.analytics.savedReports)}</span>
            </button>
            <button
              type="button"
              className="btn-cta"
              onClick={() => void printWebview()}
              disabled={!analysis}
              title={t(($) => $.analytics.printReport)}
            >
              <span className="btn-cta-icon" aria-hidden="true">
                <PrinterIcon size={16} />
              </span>
              <span>{t(($) => $.analytics.printReport)}</span>
            </button>
          </>
        }
      />

      {actionSuccess && (
        <div className="banner success" role="status">
          <CheckCircleIcon size={16} />
          <span>{actionSuccess}</span>
        </div>
      )}

      {/* Compact Control Bar + Progressive Filter Drawer */}
      <form className="subcard personal-kpi-controls hide-on-print" onSubmit={(event) => void runAnalysis(event)}>
        <div className="personal-kpi-control-heading">
          <div className="personal-kpi-presets" role="group" aria-label={t(($) => $.analytics.periodPresetLabel)}>
            <button
              type="button"
              aria-pressed={granularity === "weekly"}
              className={granularity === "weekly" ? "active" : ""}
              onClick={() => setPreset("weekly")}
            >
              {t(($) => $.analytics.currentWeek)}
            </button>
            <button
              type="button"
              aria-pressed={granularity === "monthly"}
              className={granularity === "monthly" ? "active" : ""}
              onClick={() => setPreset("monthly")}
            >
              {t(($) => $.analytics.currentMonth)}
            </button>
            <button
              type="button"
              aria-pressed={granularity === "custom"}
              className={granularity === "custom" ? "active" : ""}
              onClick={() => {
                setGranularity("custom");
                setFiltersOpen(true);
              }}
            >
              {t(($) => $.analytics.customPreset)}
            </button>
          </div>

          <div className="personal-kpi-bar-actions">
            <button
              type="button"
              className={`secondary personal-kpi-filter-toggle ${filtersOpen || activeFiltersCount > 0 ? "is-active" : ""}`}
              aria-expanded={filtersOpen}
              aria-controls="personal-kpi-filters-panel"
              onClick={() => setFiltersOpen((prev) => !prev)}
            >
              <FilterIcon size={14} />
              <span>{t(($) => $.common.filters)}</span>
              {activeFiltersCount > 0 && (
                <span className="personal-kpi-filter-badge">{activeFiltersCount}</span>
              )}
            </button>

            <button type="submit" disabled={loading} className="primary personal-kpi-run-btn">
              {loading ? t(($) => $.analytics.analyzing) : t(($) => $.analytics.runAnalysis)}
            </button>
          </div>
        </div>

        {filtersOpen && (
          <div
            id="personal-kpi-filters-panel"
            className="personal-kpi-filters-panel"
            aria-label={t(($) => $.analytics.filtersPanelTitle)}
          >
            <div className="personal-kpi-control-grid">
              {/* 1. Team Filter */}
              <div className="small-field">
                <span>{t(($) => $.analytics.teamFilter)}</span>
                <select
                  aria-label={t(($) => $.analytics.teamFilter)}
                  value={teamId ?? ""}
                  onChange={(event) => {
                    const nextTeamId = event.target.value || null;
                    setTeamId(nextTeamId);
                    if (selectedPersonIds.length > 0 && nextTeamId) {
                      const validIds = selectedPersonIds.filter((id) =>
                        people.some((p) => p.id === id && p.teamId === nextTeamId),
                      );
                      setSelectedPersonIds(validIds);
                    }
                  }}
                >
                  <option value="">{t(($) => $.analytics.allTeams)}</option>
                  {teams.map((team) => (
                    <option key={team.id} value={team.id}>
                      {team.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* 2. Person Filter (Multi-select) */}
              <div className="small-field personal-kpi-person-filter">
                <span>{t(($) => $.analytics.multiPersonFilter)}</span>
                <AssigneePicker
                  people={peopleForPicker}
                  value={selectedPersonIds}
                  onChange={(ids) => setSelectedPersonIds(ids)}
                  label={selectedPersonIds.length === 0 ? t(($) => $.common.allPeople) : `${selectedPersonIds.length} ${t(($) => $.analytics.personColumn)}`}
                  compact
                  multiple={true}
                />
              </div>

              {/* 3. Period Start */}
              <div className="small-field">
                <span>{t(($) => $.analytics.periodStart)}</span>
                <DatePicker
                  ariaLabel={t(($) => $.analytics.periodStart)}
                  mode="datetime"
                  value={periodStart}
                  onChange={(val) => {
                    setPeriodStart(val);
                    setGranularity("custom");
                  }}
                />
              </div>

              {/* 4. Period End */}
              <div className="small-field">
                <span>{t(($) => $.analytics.periodEnd)}</span>
                <DatePicker
                  ariaLabel={t(($) => $.analytics.periodEnd)}
                  mode="datetime"
                  value={periodEnd}
                  onChange={(val) => {
                    setPeriodEnd(val);
                    setGranularity("custom");
                  }}
                />
              </div>
            </div>

            {activeFiltersCount > 0 && (
              <div className="personal-kpi-filters-footer">
                <button
                  type="button"
                  className="btn-sm btn-ghost personal-kpi-reset-btn"
                  onClick={handleResetFilters}
                >
                  <RotateCcwIcon size={13} />
                  <span>{t(($) => $.analytics.clearFilters)}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </form>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {!analysis && !loading && !error && (
        <div className="subcard personal-kpi-empty">
          <BarChartIcon size={24} />
          <strong>{t(($) => $.analytics.analysisReadyTitle)}</strong>
          <span className="muted">{t(($) => $.analytics.analysisReadyDesc)}</span>
        </div>
      )}

      {analysis && (
        <>
          {/* Period Header Note */}
          <div className="personal-kpi-period-note hide-on-print">
            <span>{t(($) => $.analytics.analysisPeriodLabel)}</span>
            <strong>
              {formatInWorkspaceTimezone(analysis.periodStart, workspaceTimezone, locale, calendarSystem)} →{" "}
              {formatInWorkspaceTimezone(analysis.periodEnd, workspaceTimezone, locale, calendarSystem)}
            </strong>
            {analysis.asOf && (
              <span className="muted">
                {t(($) => $.analytics.personalReport.measuredAt, {
                  date: formatInWorkspaceTimezone(analysis.asOf, workspaceTimezone, locale, calendarSystem),
                })}
              </span>
            )}
          </div>

          {/* People Summary Comparison Table */}
          <div className="subcard personal-kpi-table-card hide-on-print">
            <div className="operations-heading">
              <div>
                <h2>{t(($) => $.analytics.peopleTableTitle)}</h2>
                <p className="muted">{t(($) => $.analytics.peopleTableDesc)}</p>
              </div>
            </div>
            {rows.length === 0 ? (
              <p className="muted">{t(($) => $.analytics.noPeopleActivity)}</p>
            ) : (
              <div className="table-scroll">
                <table className="personal-kpi-table">
                  <thead>
                    <tr>
                      <th>{t(($) => $.analytics.personColumn)}</th>
                      <th>{t(($) => $.analytics.teamColumn)}</th>
                      <th>{t(($) => $.analytics.scoreColumn)}</th>
                      <th>{t(($) => $.analytics.personalReport.blockersTitle)}</th>
                      <th>{t(($) => $.analytics.personalReport.headline.delivery)}</th>
                      <th>{t(($) => $.analytics.onTimeColumn)}</th>
                      <th>{t(($) => $.analytics.personalReport.headline.speed)}</th>
                      <th>{t(($) => $.analytics.personalReport.headline.load)}</th>
                      <th>{t(($) => $.analytics.qualityColumn)}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => {
                      const person = people.find((candidate) => candidate.id === row.personId);
                      const { num, pct, ratio } = numberFormatters(t);
                      const isActive = effectiveActiveTab === row.personId;
                      const overall = row.scorecard?.overall ?? null;
                      const blockers = row.blockers ?? [];
                      const highBlockers = blockers.filter((blocker) => blocker.severity === "high").length;
                      const displayName = person ? getPersonDisplayName(person) : row.displayName;
                      const teamTitle = teams.find((team) => team.id === person?.teamId)?.name ?? t(($) => $.common.noTeam);
                      const committed = row.onTimeSample ?? row.completedCount;
                      const cycle = row.flow?.cycleTimeMedianMinutes ?? null;
                      const share = busyShare(row);

                      return (
                        <tr key={row.personId} className={isActive ? "is-expanded" : ""}>
                          <td data-label={t(($) => $.analytics.personColumn)}>
                            <button
                              type="button"
                              aria-pressed={isActive}
                              className="personal-kpi-person-button"
                              onClick={() => {
                                setActivePersonTab(row.personId);
                                window.setTimeout(() => {
                                  document.getElementById(`dossier-${row.personId}`)?.scrollIntoView({ behavior: "smooth" });
                                }, 50);
                              }}
                            >
                              <strong>{displayName}</strong>
                              <small>{t(($) => $.analytics.viewPersonReport)}</small>
                            </button>
                          </td>
                          <td data-label={t(($) => $.analytics.teamColumn)}>{teamTitle}</td>
                          <td data-label={t(($) => $.analytics.scoreColumn)}>
                            <div className="kpi-score-cell">
                              <strong className="personal-kpi-score">{overall === null ? "—" : num(Math.round(overall))}</strong>
                              {row.scorecard && (
                                <small className="table-subvalue">
                                  {overall === null
                                    ? t(($) => $.analytics.personalReport.notMeasured)
                                    : translateValue(t, "analytics.personalReport.confidence", row.scorecard.overallConfidence)}
                                </small>
                              )}
                            </div>
                          </td>
                          <td data-label={t(($) => $.analytics.personalReport.blockersTitle)}>
                            <div className="kpi-cell-stack">
                              <strong>{num(blockers.length)}</strong>
                              {highBlockers > 0 && (
                                <small className="table-subvalue">
                                  {num(highBlockers)} {translateValue(t, "analytics.personalReport.severity", "high")}
                                </small>
                              )}
                            </div>
                          </td>
                          <td data-label={t(($) => $.analytics.personalReport.headline.delivery)}>
                            <div className="kpi-cell-stack">
                              <strong>
                                {t(($) => $.analytics.personalReport.headline.deliveryValue, {
                                  completed: row.completedCount,
                                  assigned: row.assignedCount,
                                })}
                              </strong>
                              <small className="table-subvalue">{pct(row.completionRate)}</small>
                            </div>
                          </td>
                          <td data-label={t(($) => $.analytics.onTimeColumn)}>
                            <div className="kpi-cell-stack">
                              <span>{committed > 0 ? pct(row.onTimeCount / committed) : "—"}</span>
                              <small className="table-subvalue">{ratio(row.onTimeCount, committed)}</small>
                            </div>
                          </td>
                          <td data-label={t(($) => $.analytics.personalReport.headline.speed)}>
                            {cycle === null ? "—" : workDurationText(t, cycle, workingDayMinutes(workingConfig))}
                          </td>
                          <td data-label={t(($) => $.analytics.personalReport.headline.load)}>
                            <div className="kpi-cell-stack">
                              <span>{share === null ? "—" : pct(share)}</span>
                              <small className="table-subvalue">
                                {t(($) => $.analytics.personalReport.headline.inProgressNow, {
                                  count: row.flow?.wipCount ?? row.inProgressCount,
                                })}
                              </small>
                            </div>
                          </td>
                          <td data-label={t(($) => $.analytics.qualityColumn)}>
                            <div className="kpi-cell-stack">
                              <span>{row.averageQualityScore === null ? "—" : ratio(Math.round(row.averageQualityScore * 10) / 10, 5)}</span>
                              <small className="table-subvalue">
                                {num(row.ratedReviewCount)} {t(($) => $.analytics.ratedShort)}
                              </small>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Person Switcher Tabs (For navigating separate individual reports) */}
          {rows.length > 1 && (
            <div className="person-switcher-container hide-on-print">
              <span className="person-switcher-label">
                <UsersIcon size={16} />
                <span>{t(($) => $.analytics.individualReportsCount)} ({rows.length}):</span>
              </span>
              <div
                className="person-switcher-tabs"
                role="tablist"
                aria-label={t(($) => $.analytics.personReportsTabsLabel)}
              >
                {(() => {
                  const tabOrder = ["all", ...rows.map((r) => r.personId)];
                  return (
                    <>
                      <button
                        ref={(el) => {
                          personTabRefs.current["all"] = el;
                        }}
                        id="kpi-person-tab-all"
                        type="button"
                        role="tab"
                        aria-selected={effectiveActiveTab === "all"}
                        aria-controls="kpi-dossiers-panel"
                        tabIndex={effectiveActiveTab === "all" ? 0 : -1}
                        className={`person-switcher-tab ${effectiveActiveTab === "all" ? "is-active" : ""}`}
                        onClick={() => setActivePersonTab("all")}
                        onKeyDown={(e) => handlePersonTabKeyDown(e, tabOrder, 0)}
                      >
                        {t(($) => $.analytics.viewAllPeopleReports)}
                      </button>
                      {rows.map((row, idx) => {
                        const person = people.find((p) => p.id === row.personId);
                        const name = person ? getPersonDisplayName(person) : row.displayName;
                        const isActive = effectiveActiveTab === row.personId;
                        return (
                          <button
                            key={row.personId}
                            ref={(el) => {
                              personTabRefs.current[row.personId] = el;
                            }}
                            id={`kpi-person-tab-${row.personId}`}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            aria-controls="kpi-dossiers-panel"
                            tabIndex={isActive ? 0 : -1}
                            className={`person-switcher-tab ${isActive ? "is-active" : ""}`}
                            onClick={() => setActivePersonTab(row.personId)}
                            onKeyDown={(e) => handlePersonTabKeyDown(e, tabOrder, idx + 1)}
                          >
                            {name}
                          </button>
                        );
                      })}
                    </>
                  );
                })()}
              </div>
            </div>
          )}

          {/* Separate Independent Dossiers per Person */}
          <div
            id="kpi-dossiers-panel"
            className="personal-dossiers-wrapper"
            role={rows.length > 1 ? "tabpanel" : undefined}
            aria-labelledby={rows.length > 1 ? `kpi-person-tab-${effectiveActiveTab}` : undefined}
          >
            {rows
              .filter((row) => effectiveActiveTab === "all" || effectiveActiveTab === row.personId)
              .map((row) => {
                const person = people.find((p) => p.id === row.personId);
                const team = teams.find((tm) => tm.id === person?.teamId);
                return (
                  <PersonReportDossier
                    key={row.personId}
                    personSummary={row}
                    person={person}
                    teamName={team?.name ?? t(($) => $.common.noTeam)}
                    analysisPeriodStart={analysis.periodStart}
                    analysisPeriodEnd={analysis.periodEnd}
                    workspaceId={workspaceId}
                    workspaceTimezone={workspaceTimezone}
                    locale={locale}
                    calendarSystem={calendarSystem}
                    t={t}
                    showAllPeriodTasks={showAllPeriodTasks}
                    setShowAllPeriodTasks={setShowAllPeriodTasks}
                    workingConfig={workingConfig}
                  />
                );
              })}
          </div>

          {/* Bottom Coverage & Methodology */}
          <div className="two-col-grid personal-kpi-bottom-grid hide-on-print">
            <div className="subcard">
              <h3>{t(($) => $.analytics.coverageTitle)}</h3>
              <p className="muted">{t(($) => $.analytics.coverageDesc)}</p>
              <div className="personal-kpi-coverage-list">
                <span>
                  {t(($) => $.analytics.coverageTasks)}: <strong>{analysis.coverage.taskCount}</strong>
                </span>
                <span>
                  {t(($) => $.analytics.coverageDuration)}:{" "}
                  <strong>
                    {analysis.coverage.taskCountWithDuration}/{analysis.coverage.taskCount}
                  </strong>
                </span>
                <span>
                  {t(($) => $.analytics.unlinkedJira)}:{" "}
                  <strong>
                    {analysis.coverage.taskCountUnlinkedJira}/{analysis.coverage.taskCount}
                  </strong>
                </span>
                <span>
                  {t(($) => $.analytics.coverageObservations)}: <strong>{analysis.coverage.observationCount}</strong>
                </span>
                <span>
                  {t(($) => $.analytics.coverageReviews)}: <strong>{analysis.coverage.reviewCount}</strong>
                </span>
                <span>
                  {t(($) => $.analytics.coverageEvidence)}: <strong>{analysis.coverage.evidenceCount}</strong>
                </span>
              </div>
            </div>
            <div className="subcard">
              <h3>{t(($) => $.analytics.methodologyTitle)}</h3>
              <ul className="personal-kpi-methodology">
                {analysis.methodology.map((item) => (
                  <li key={item}>{translateValue(t, "analytics.methodologyItems", item)}</li>
                ))}
              </ul>
            </div>
          </div>
        </>
      )}

      {/* Save Report Modal */}
      {saveModalOpen && (
        <div
          className="saved-reports-modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSaveModalOpen(false);
          }}
        >
          <div
            className="saved-reports-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="save-report-modal-title"
          >
            <div className="saved-reports-header">
              <h3 id="save-report-modal-title">{t(($) => $.analytics.saveReport)}</h3>
              <button
                type="button"
                className="ghost-button icon-button"
                onClick={() => setSaveModalOpen(false)}
                aria-label={t(($) => $.analytics.closeDialog)}
              >
                <XIcon size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveCurrentReport} className="saved-reports-body">
              <label className="field-group">
                <span>{t(($) => $.analytics.reportNamePlaceholder)}</span>
                <input
                  type="text"
                  value={reportTitleInput}
                  onChange={(e) => setReportTitleInput(e.target.value)}
                  placeholder={defaultReportName()}
                  autoFocus
                />
              </label>
              <div className="saved-reports-modal-footer">
                <button type="button" className="secondary" onClick={() => setSaveModalOpen(false)}>
                  {t(($) => $.common.cancel)}
                </button>
                <button type="submit" className="primary" disabled={loading}>
                  {t(($) => $.analytics.saveReport)}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Saved Reports Drawer / Modal */}
      {savedReportsOpen && (
        <div
          className="saved-reports-modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSavedReportsOpen(false);
          }}
        >
          <div
            className="saved-reports-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="saved-reports-modal-title"
          >
            <div className="saved-reports-header">
              <h3 id="saved-reports-modal-title">{t(($) => $.analytics.savedReports)}</h3>
              <div className="saved-reports-header-actions">
                <button
                  type="button"
                  className="ghost-button icon-button"
                  onClick={() => setSavedReportsOpen(false)}
                  aria-label={t(($) => $.analytics.closeDialog)}
                >
                  <XIcon size={16} />
                </button>
              </div>
            </div>

            <div className="saved-reports-body">
              {savedReports.length === 0 ? (
                <p className="muted">{t(($) => $.analytics.noSnapshots)}</p>
              ) : (
                savedReports.map((header) => (
                  <div className="saved-report-item" key={header.id}>
                    <div className="saved-report-info">
                      <strong>{header.name}</strong>
                      <small>
                        {[
                          header.targetNames.join(", "),
                          formatBytes(header.sizeBytes),
                          formatInWorkspaceTimezone(header.createdAt, workspaceTimezone, locale, calendarSystem),
                        ].join(" · ")}
                      </small>
                    </div>
                    <div className="saved-report-actions">
                      <button
                        type="button"
                        className="secondary small"
                        onClick={() => handleLoadReport(header.id)}
                      >
                        {t(($) => $.analytics.loadSavedReport)}
                      </button>
                      <button
                        type="button"
                        className="ghost-button small"
                        onClick={() => void handleExportReport(header.id)}
                      >
                        {t(($) => $.analytics.exportJson)}
                      </button>
                      <button
                        type="button"
                        className="ghost-button icon-button"
                        onClick={() => handleDeleteReport(header.id)}
                        title={t(($) => $.analytics.deleteReport)}
                        aria-label={t(($) => $.analytics.deleteReport)}
                      >
                        <TrashIcon size={14} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
      {confirmDialog}
    </section>
  );
}
