import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  getFollowUpsOverview,
  getPersonalKpiAnalysis,
  listObservations,
  type FollowUpActionItem,
  type Observation,
  type Person,
  type PersonalKpiPersonSummary,
  type PersonalKpiTaskDetail,
  type Team,
} from "../../lib/tauri";
import { listMeetingNotes, oneOnOneOverview, type MeetingNote, type OneOnOneStatus } from "../../lib/tauri/meetings";
import { formatCommandError, formatDateInWorkspaceTimezone } from "../../lib/format";
import { translateValue, useI18n } from "../../lib/i18n";
import { PersonalBlockersPanel, PersonalImprovementsPanel, PersonalScorecardPanel } from "../analytics/PersonalInsights";
import { percentage } from "../analytics/personalReportFormat";
import { PersonAvatar } from "../shared/PersonAvatar";
import { AlertCircleIcon, ChevronLeftIcon, MessageSquareIcon, UsersIcon } from "../shared/Icons";
import { getAvailabilityOverview, type AvailabilityOverview } from "../../lib/tauri/availability";
import { formatDateKeyShort } from "../../lib/jalali";
import { PersonAvailabilityPanel } from "../availability/PersonAvailabilityPanel";
import { describeWorkingDays, weekdayOptions } from "../availability/availabilityRules";
import { AvailabilityLine } from "../availability/AvailabilityLine";
import { profilePeriodStart, PROFILE_PERIODS, splitProfileTasks, type ProfilePeriod } from "./personProfile";
import { PageHeader } from "../shared/PageHeader";
import { getPersonDisplayName } from "../../lib/people";

type TabId = "overview" | "work" | "feedback" | "followups" | "one_on_ones" | "availability";

type Props = {
  workspaceId: string;
  timezone: string;
  person: Person;
  teams: Team[];
  onBack: () => void;
  onOpenTask: (taskId: string) => void;
  onStartOneOnOne: (personId: string) => void;
  onOpenMeetingNote: (noteId: string) => void;
};

/**
 * Everything recorded about one person in one place: the personal report for
 * a period (scorecard, blockers, focus), their work, feedback, follow-ups, and
 * 1:1 history. Every number comes from the same report definitions.
 */
export function PersonProfileView({ workspaceId, timezone, person, teams, onBack, onOpenTask, onStartOneOnOne, onOpenMeetingNote }: Props) {
  const { t, locale, calendarSystem } = useI18n();
  const [tab, setTab] = useState<TabId>("overview");
  const [period, setPeriod] = useState<ProfilePeriod>(30);
  const [summary, setSummary] = useState<PersonalKpiPersonSummary | null>(null);
  const [observations, setObservations] = useState<Observation[]>([]);
  const [followUps, setFollowUps] = useState<FollowUpActionItem[]>([]);
  const [notes, setNotes] = useState<MeetingNote[]>([]);
  const [oneOnOne, setOneOnOne] = useState<OneOnOneStatus | null>(null);
  const [availability, setAvailability] = useState<AvailabilityOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const tabRefs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});

  const until = useMemo(() => new Date().toISOString(), []);
  const since = profilePeriodStart(period, new Date(until));

  // Days available in the period; the report's working time skips the same days.
  const loadAvailability = useCallback(async () => {
    try {
      setAvailability(await getAvailabilityOverview(workspaceId, since, until));
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }, [workspaceId, since, until]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [analysis, allObservations, overview, personNotes, status] = await Promise.all([
        getPersonalKpiAnalysis(workspaceId, since, until, "custom", person.id),
        listObservations(workspaceId),
        getFollowUpsOverview(workspaceId),
        listMeetingNotes(workspaceId, { personId: person.id, kind: "one_on_one" }),
        oneOnOneOverview(workspaceId),
      ]);
      setSummary(analysis.people.find((row) => row.personId === person.id) ?? null);
      setObservations(allObservations.filter((item) => item.subjectPersonId === person.id && item.createdAt >= since));
      setFollowUps(overview.followUpActions.filter((item) => item.assigneePersonId === person.id));
      setNotes(personNotes);
      setOneOnOne(status.find((row) => row.personId === person.id) ?? null);
      setError(null);
      await loadAvailability();
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setLoading(false);
    }
  }, [workspaceId, person.id, since, until, loadAvailability]);

  useEffect(() => {
    void load();
  }, [load]);

  const formatDay = (iso: string | null | undefined) => (iso ? formatDateInWorkspaceTimezone(iso, timezone, locale, calendarSystem) : "—");
  const team = teams.find((item) => item.id === person.teamId) ?? null;
  const { open: openTasks, done: doneTasks } = splitProfileTasks(summary?.tasks ?? []);
  const reviews = (summary?.tasks ?? [])
    .flatMap((task) => task.reviews.map((review) => ({ review, task })))
    .sort((a, b) => b.review.createdAt.localeCompare(a.review.createdAt));
  const openFollowUps = followUps.filter((item) => item.status === "open" || item.status === "in_progress");

  const tabs: Array<{ id: TabId; label: string; count?: number }> = [
    { id: "overview", label: t(($) => $.profile.tabs.overview) },
    { id: "work", label: t(($) => $.profile.tabs.work), count: openTasks.length },
    { id: "feedback", label: t(($) => $.profile.tabs.feedback), count: observations.length + reviews.length },
    { id: "followups", label: t(($) => $.profile.tabs.followups), count: openFollowUps.length },
    { id: "one_on_ones", label: t(($) => $.profile.tabs.oneOnOnes), count: notes.length },
    { id: "availability", label: t(($) => $.profile.tabs.availability) },
  ];
  const mine = availability?.people.find((row) => row.personId === person.id) ?? null;
  const away = mine?.awayNow ?? null;
  const handleTabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const rtl = document.documentElement.dir === "rtl";
    const step = event.key === (rtl ? "ArrowLeft" : "ArrowRight") ? 1 : event.key === (rtl ? "ArrowRight" : "ArrowLeft") ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = tabs[(index + step + tabs.length) % tabs.length].id;
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  const statusLabel = (status: string) => translateValue(t, "badges.execution", status);
  const taskRow = (task: PersonalKpiTaskDetail) => (
    <li key={task.taskId}>
      <button type="button" className="lb-task mt-note-row" onClick={() => onOpenTask(task.taskId)}>
        <span className="tp-row-copy">
          <span className="lb-task-title" dir="auto">
            {task.templateName}
          </span>
          <small className="tp-row-meta">
            {[
              task.commitmentAt ? t(($) => $.profile.commitment, { date: formatDay(task.commitmentAt) }) : null,
              task.effectiveCommitmentAt ? t(($) => $.availability.movedTo, { date: formatDay(task.effectiveCommitmentAt) }) : null,
              task.completedAt ? t(($) => $.profile.completedOn, { date: formatDay(task.completedAt) }) : null,
              task.postponementCount ? t(($) => $.analytics.personalReport.postponedTimes, { count: task.postponementCount }) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </small>
        </span>
        {task.isOverdue && <span className="badge danger">{t(($) => $.analytics.personalReport.overdueBadge)}</span>}
        {task.isOnTime === true && <span className="badge success">{t(($) => $.analytics.personalReport.onTimeBadge)}</span>}
        {task.isOnTime === false && <span className="badge warning">{t(($) => $.analytics.personalReport.lateBadge)}</span>}
        <span className={`lb-status is-${task.executionStatus}`}>{statusLabel(task.executionStatus)}</span>
      </button>
    </li>
  );

  return (
    <section className="panel-card app-page sx-page tm-page lb-page tp-page mt-page pp-page" aria-labelledby="person-profile-title">
      <button type="button" className="sx-btn is-ghost is-sm pp-back" onClick={onBack}>
        <ChevronLeftIcon size={14} className="rtl-flip" />
        <span>{t(($) => $.profile.back)}</span>
      </button>
      <PageHeader
        titleId="person-profile-title"
        title={getPersonDisplayName(person)}
        subtitle={
          <>
            {[
                person.role,
                oneOnOne?.lastHeldAt ? t(($) => $.meetingsPage.lastOneOnOne, { date: formatDay(oneOnOne.lastHeldAt) }) : t(($) => $.meetingsPage.neverMet),
                oneOnOne?.overdue ? t(($) => $.profile.oneOnOneOverdue) : null,
                mine?.workingDays ? t(($) => $.availability.worksOn, { days: describeWorkingDays(mine.workingDays, weekdayOptions(t, calendarSystem)) }) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
              {mine?.locationToday && (
                <>
                  {" "}
                  <span className={`av-badge is-${mine.locationToday}`}>
                    {mine.locationToday === "remote" ? t(($) => $.availability.location.remoteToday) : t(($) => $.availability.location.onSiteToday)}
                  </span>
                </>
              )}
              {away && (
                <>
                  {" "}
                  <span className="tm-away-chip">
                    {t(($) => $.availability.awayUntil, { date: formatDateKeyShort(away.endDate, locale, calendarSystem) })}
                  </span>
                </>
              )}
          </>
        }
        eyebrow={<span>{team?.name ?? t(($) => $.common.noTeam)}</span>}
        leading={<PersonAvatar person={person} team={team} size={56} showTooltip={false} />}
        actions={
          <>
            <select
              className="quiet-select"
              value={period}
              onChange={(event) => setPeriod(Number(event.target.value) as ProfilePeriod)}
              aria-label={t(($) => $.profile.period)}
            >
              {PROFILE_PERIODS.map((days) => (
                <option key={days} value={days}>
                  {t(($) => $.profile.lastDays, { count: days })}
                </option>
              ))}
            </select>
            <button type="button" className="btn-cta" onClick={() => onStartOneOnOne(person.id)}>
              <span className="btn-cta-icon" aria-hidden="true"><UsersIcon size={16} /></span>
              <span>{t(($) => $.meetingsPage.startOneOnOne)}</span>
            </button>
          </>
        }
      />

      <div className="sx-tabs" role="tablist" aria-label={getPersonDisplayName(person)}>
        {tabs.map((item, index) => (
          <button
            key={item.id}
            ref={(node) => {
              tabRefs.current[item.id] = node;
            }}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            tabIndex={tab === item.id ? 0 : -1}
            className={`sx-tab ${tab === item.id ? "is-active" : ""}`}
            onClick={() => setTab(item.id)}
            onKeyDown={(event) => handleTabKey(event, index)}
          >
            <span>{item.label}</span>
            {item.count ? <span className="sx-count">{item.count}</span> : null}
          </button>
        ))}
      </div>

      {error && (
        <p className="sx-msg is-error" role="alert">
          <AlertCircleIcon size={15} />
          <span>{error}</span>
        </p>
      )}
      {loading && !summary && <p className="muted">{t(($) => $.profile.loading)}</p>}

      {tab === "overview" && !loading && (
        <div className="pp-overview">
          {summary ? (
            <>
              <dl className="mt-brief-stats pp-stats">
                <div>
                  <dt>{t(($) => $.meetingsPage.brief.completed)}</dt>
                  <dd>{summary.completedCount}</dd>
                </div>
                <div>
                  <dt>{t(($) => $.profile.onTime)}</dt>
                  <dd>{summary.onTimeSample ? percentage(summary.onTimeRate) : "—"}</dd>
                </div>
                <div>
                  <dt>{t(($) => $.profile.quality)}</dt>
                  <dd>{summary.averageQualityScore !== null ? summary.averageQualityScore.toFixed(1) : "—"}</dd>
                </div>
                <div>
                  <dt>{t(($) => $.meetingsPage.brief.open)}</dt>
                  <dd>{summary.openCount}</dd>
                </div>
                <div>
                  <dt>{t(($) => $.analytics.personalReport.blockersTitle)}</dt>
                  <dd>{summary.blockers.length}</dd>
                </div>
              </dl>
              {mine && <AvailabilityLine days={mine.days} t={t} />}
              <PersonalScorecardPanel scorecard={summary.scorecard} t={t} />
              <PersonalBlockersPanel blockers={summary.blockers} t={t} locale={locale} workspaceTimezone={timezone} calendarSystem={calendarSystem} />
              <PersonalImprovementsPanel
                improvements={summary.improvements}
                taskNames={Object.fromEntries(summary.tasks.map((task) => [task.taskId, task.templateName]))}
                t={t}
                locale={locale}
              />
            </>
          ) : (
            <div className="sx-empty">
              <p>{t(($) => $.profile.noActivity)}</p>
            </div>
          )}
        </div>
      )}

      {tab === "work" && !loading && (
        <div className="pp-section">
          <div className="lb-section-head">
            <div>
              <h4>{t(($) => $.profile.openWork, { count: openTasks.length })}</h4>
              <p>{t(($) => $.profile.openWorkDesc)}</p>
            </div>
          </div>
          {openTasks.length === 0 ? (
            <div className="sx-empty lb-empty">
              <p>{t(($) => $.profile.noOpenWork)}</p>
            </div>
          ) : (
            <ul className="sx-card lb-tasks mt-note-list">{openTasks.map(taskRow)}</ul>
          )}
          <div className="lb-section-head">
            <div>
              <h4>{t(($) => $.profile.doneWork, { count: doneTasks.length })}</h4>
            </div>
          </div>
          {doneTasks.length === 0 ? (
            <div className="sx-empty lb-empty">
              <p>{t(($) => $.profile.noDoneWork)}</p>
            </div>
          ) : (
            <ul className="sx-card lb-tasks mt-note-list">{doneTasks.map(taskRow)}</ul>
          )}
        </div>
      )}

      {tab === "feedback" && !loading && (
        <div className="pp-section">
          <div className="lb-section-head">
            <div>
              <h4>{t(($) => $.profile.observations, { count: observations.length })}</h4>
              <p>{t(($) => $.profile.observationsDesc)}</p>
            </div>
          </div>
          {observations.length === 0 ? (
            <div className="sx-empty lb-empty">
              <p>{t(($) => $.profile.noObservations)}</p>
            </div>
          ) : (
            <ul className="sx-card lb-tasks">
              {observations.map((item) => (
                <li key={item.id} className={`lb-task pp-observation is-${item.entryKind}`}>
                  <span className="tp-row-copy">
                    <span className="lb-task-title" dir="auto">
                      {item.title}
                    </span>
                    <small className="tp-row-meta" dir="auto">
                      {[formatDay(item.createdAt), item.detail].filter(Boolean).join(" · ")}
                    </small>
                  </span>
                  <span className={`badge ${item.entryKind === "problem" ? (item.resolvedAt ? "muted" : "danger") : item.entryKind === "recognition" ? "success" : "muted"}`}>
                    {translateValue(t, "badges.entryKind", item.entryKind)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="lb-section-head">
            <div>
              <h4>{t(($) => $.profile.reviews, { count: reviews.length })}</h4>
            </div>
          </div>
          {reviews.length === 0 ? (
            <div className="sx-empty lb-empty">
              <p>{t(($) => $.profile.noReviews)}</p>
            </div>
          ) : (
            <ul className="sx-card lb-tasks mt-note-list">
              {reviews.map(({ review, task }) => (
                <li key={review.id}>
                  <button type="button" className="lb-task mt-note-row" onClick={() => onOpenTask(task.taskId)}>
                    <span className="tp-row-copy">
                      <span className="lb-task-title" dir="auto">
                        {task.templateName}
                      </span>
                      <small className="tp-row-meta" dir="auto">
                        {[formatDay(review.createdAt), review.reviewerName, review.notes].filter(Boolean).join(" · ")}
                      </small>
                    </span>
                    {review.issueFlag && <span className="badge warning">{t(($) => $.profile.flagged)}</span>}
                    {review.qualityScore !== null && <span className="pp-score">{review.qualityScore}/5</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {tab === "followups" && !loading && (
        <div className="pp-section">
          {followUps.length === 0 ? (
            <div className="sx-empty lb-empty">
              <p>{t(($) => $.profile.noFollowUps)}</p>
            </div>
          ) : (
            <ul className="sx-card lb-tasks">
              {followUps.map((item) => (
                <li key={item.id} className={`lb-task mt-item is-${item.status}`}>
                  <span className="tp-row-copy">
                    <span className="lb-task-title" dir="auto">
                      {item.title}
                    </span>
                    <small className="tp-row-meta">
                      {[t(($) => $.profile.dueOn, { date: formatDay(item.dueAt) }), item.taskTitle].filter(Boolean).join(" · ")}
                    </small>
                  </span>
                  {item.meetingNoteId && (
                    <button type="button" className="tm-icon-btn" title={t(($) => $.profile.fromMeeting)} aria-label={t(($) => $.profile.fromMeeting)} onClick={() => onOpenMeetingNote(item.meetingNoteId!)}>
                      <MessageSquareIcon size={14} />
                    </button>
                  )}
                  <span className={`lb-status is-${item.status === "completed" ? "completed" : item.status === "cancelled" ? "cancelled" : "pending"}`}>
                    {translateValue(t, "analytics.weeklyReport.followUpStatus", item.status)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {tab === "availability" && availability && (
        <PersonAvailabilityPanel
          workspaceId={workspaceId}
          personId={person.id}
          availability={mine}
          workspaceWorkingDays={availability.workspaceWorkingDays}
          today={availability.today}
          onChanged={() => void loadAvailability()}
        />
      )}

      {tab === "one_on_ones" && !loading && (
        <div className="pp-section">
          {notes.length === 0 ? (
            <div className="sx-empty lb-empty">
              <p>{t(($) => $.meetingsPage.noHistory)}</p>
            </div>
          ) : (
            <ul className="sx-card lb-tasks mt-note-list">
              {notes.map((note) => (
                <li key={note.id}>
                  <button type="button" className="lb-task mt-note-row" onClick={() => onOpenMeetingNote(note.id)}>
                    <span className="tp-row-copy">
                      <span className="lb-task-title" dir="auto">
                        {note.title}
                      </span>
                      <small className="tp-row-meta" dir="auto">
                        {[formatDay(note.heldAt), (note.notes || note.agenda).split("\n").find((line) => line.trim())].filter(Boolean).join(" · ")}
                      </small>
                    </span>
                    {note.actionItemCount > 0 && (
                      <span className={`mt-note-items ${note.openActionItemCount > 0 ? "is-open" : ""}`}>
                        {t(($) => $.meetingsPage.itemsCount, { open: note.openActionItemCount, count: note.actionItemCount })}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
