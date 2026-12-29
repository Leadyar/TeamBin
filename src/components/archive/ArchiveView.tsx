import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type {
  Evidence,
  Observation,
  Person,
  TaskInstance,
  TaskLabel,
  TaskTemplate,
  Team,
} from "../../lib/tauri";
import type { TaskJiraLink } from "../../lib/tauri/jira";
import {
  EMPTY_ARCHIVE_FILTERS,
  adjacentMonth,
  buildArchiveIndex,
  countByStage,
  filterArchive,
  groupByDay,
  hasArchiveFilters,
  matchesStage,
  type ArchiveFilters,
  type ArchiveStage,
} from "../../lib/archive";
import { formatDayHeading } from "../../lib/format";
import { dateKeyToJalali, gregorianMonthName, jalaliMonthName } from "../../lib/jalali";
import { intlLocale, useI18n } from "../../lib/i18n";
import { AssigneePicker } from "../shared/AssigneePicker";
import { ChevronLeftIcon, ChevronRightIcon, FilterIcon, SearchIcon, XIcon } from "../shared/Icons";
import { ImportanceSelect } from "../shared/ImportanceSelect";
import { TaskRow } from "../tasks/TaskRow";

export interface ArchiveViewProps {
  workspaceName: string;
  workspaceTimezone: string;
  todayKey: string;
  tasks: TaskInstance[];
  taskTemplates: TaskTemplate[];
  people: Person[];
  teams?: Team[];
  observations: Observation[];
  evidence: Evidence[];
  jiraLinks?: TaskJiraLink[];
  taskLabels?: TaskLabel[];
  onInspectTask: (task: TaskInstance, tab?: "overview" | "quality" | "evidence" | "history") => void;
  onSetExecutionStatus: (
    task: TaskInstance,
    status: TaskInstance["executionStatus"],
    completedAt?: string | null,
  ) => Promise<void>;
  onApproveVerification: (task: TaskInstance) => Promise<void>;
  onPostpone: (task: TaskInstance, newDueAtIso: string, reason: string) => Promise<void>;
  onEvidenceCreated?: (evidence: Evidence) => void;
  onTaskUpdated?: (updated: TaskInstance) => void;
}

const PAGE = 50;
const STAGES: ArchiveStage[] = ["completed", "cancelled", "all"];

/**
 * Archive of done and cancelled tasks, filed by the day they closed and
 * browsed one month at a time. Same header, card, rail and rows as Home.
 */
export function ArchiveView({
  workspaceName,
  workspaceTimezone,
  todayKey,
  tasks,
  taskTemplates,
  people,
  teams = [],
  observations,
  evidence,
  jiraLinks = [],
  taskLabels = [],
  onInspectTask,
  onSetExecutionStatus,
  onApproveVerification,
  onPostpone,
  onEvidenceCreated,
  onTaskUpdated,
}: ArchiveViewProps) {
  const { t, locale, calendarSystem, dir } = useI18n();
  const [stage, setStage] = useState<ArchiveStage>("completed");
  const [monthKey, setMonthKey] = useState<string | null>(null);
  const [filters, setFilters] = useState<ArchiveFilters>(EMPTY_ARCHIVE_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const tabRefs = useRef<Partial<Record<ArchiveStage, HTMLButtonElement | null>>>({});

  const numFmt = useMemo(() => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }), [locale]);
  const templateMap = useMemo(() => new Map(taskTemplates.map((tpl) => [tpl.id, tpl])), [taskTemplates]);
  const index = useMemo(
    () => buildArchiveIndex(tasks, workspaceTimezone, calendarSystem),
    [tasks, workspaceTimezone, calendarSystem],
  );

  const activeMonth = monthKey && index.byMonth.has(monthKey) ? monthKey : (index.months[0] ?? null);
  const searching = filters.query.trim() !== "";
  const filtered = useMemo(() => {
    const scope = searching ? index.all : activeMonth ? (index.byMonth.get(activeMonth) ?? []) : [];
    return filterArchive(scope, filters, templateMap);
  }, [index, searching, activeMonth, filters, templateMap]);
  const counts = useMemo(() => countByStage(filtered), [filtered]);
  const visible = useMemo(() => filtered.filter((entry) => matchesStage(entry, stage)), [filtered, stage]);
  const groups = useMemo(() => groupByDay(visible.slice(0, limit)), [visible, limit]);
  const filtersActive = hasArchiveFilters(filters);

  // A new view starts with the first page of rows again.
  useEffect(() => setLimit(PAGE), [stage, activeMonth, filters]);

  const patchFilters = (patch: Partial<ArchiveFilters>) => setFilters((prev) => ({ ...prev, ...patch }));

  const monthLabel = (key: string) => {
    const [y, m] = key.split("-").map(Number);
    if (calendarSystem === "jalali") {
      const { jy, jm } = dateKeyToJalali(key);
      return `${jalaliMonthName(locale, jm)} ${numFmt.format(jy)}`;
    }
    return `${gregorianMonthName(locale, m)} ${numFmt.format(y)}`;
  };

  const olderMonth = activeMonth ? adjacentMonth(index.months, activeMonth, true) : null;
  const newerMonth = activeMonth ? adjacentMonth(index.months, activeMonth, false) : null;
  const OlderIcon = dir === "rtl" ? ChevronRightIcon : ChevronLeftIcon;
  const NewerIcon = dir === "rtl" ? ChevronLeftIcon : ChevronRightIcon;

  const stageLabel = (id: ArchiveStage) =>
    id === "completed"
      ? t(($) => $.archive.stageDone)
      : id === "cancelled"
        ? t(($) => $.archive.stageCancelled)
        : t(($) => $.archive.stageAll);

  function handleStageKey(event: KeyboardEvent<HTMLButtonElement>, id: ArchiveStage) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const step = (event.key === "ArrowRight") === (dir !== "rtl") ? 1 : -1;
    const next = STAGES[(STAGES.indexOf(id) + step + STAGES.length) % STAGES.length];
    setStage(next);
    tabRefs.current[next]?.focus();
  }

  const summary = t(($) => $.archive.summary, {
    done: numFmt.format(index.totals.completed),
    cancelled: numFmt.format(index.totals.cancelled),
  });

  return (
    <section className="daily-stage task-board-stage archive-stage" aria-labelledby="archive-heading">
      <header className="task-board-header">
        <div className="task-board-heading">
          <div className="task-board-eyebrow">
            <span className="task-board-workspace-dot" aria-hidden="true" />
            <span>{t(($) => $.nav.workspaceEyebrow)}</span>
            <span className="task-board-eyebrow-separator" aria-hidden="true">
              ·
            </span>
            <span className="task-board-workspace-name">{workspaceName}</span>
          </div>
          <div className="task-board-title-row">
            <h1 id="archive-heading">{t(($) => $.archive.title)}</h1>
          </div>
          <p className="task-board-subtitle">{summary}</p>
        </div>
      </header>

      <div className="today-board-card has-notch">
        <div className="task-board-toolbar">
          <div className="task-board-rail" role="tablist" aria-label={t(($) => $.archive.railAria)}>
            {STAGES.map((id) => (
              <button
                key={id}
                ref={(el) => {
                  tabRefs.current[id] = el;
                }}
                id={`archive-stage-${id}`}
                type="button"
                role="tab"
                aria-selected={stage === id}
                aria-controls="archive-list"
                tabIndex={stage === id ? 0 : -1}
                className={`task-board-stage-tab ${stage === id ? "active" : ""}`}
                onClick={() => setStage(id)}
                onKeyDown={(event) => handleStageKey(event, id)}
              >
                {id !== "all" && (
                  <span className={`task-board-stage-dot task-board-dot-${id}`} aria-hidden="true" />
                )}
                <span className="task-board-stage-label">{stageLabel(id)}</span>
                <span className="task-board-stage-count">{numFmt.format(counts[id])}</span>
              </button>
            ))}
          </div>

          <div className="task-board-list-actions">
            {activeMonth && (
              <div className={`archive-month ${searching ? "is-disabled" : ""}`}>
                <button
                  type="button"
                  className="task-board-icon-btn"
                  disabled={searching || !olderMonth}
                  aria-label={t(($) => $.archive.olderMonth)}
                  title={t(($) => $.archive.olderMonth)}
                  onClick={() => olderMonth && setMonthKey(olderMonth)}
                >
                  <OlderIcon size={16} />
                </button>
                <span className="archive-month-label" aria-live="polite">
                  {searching ? t(($) => $.archive.allMonths) : monthLabel(activeMonth)}
                </span>
                <button
                  type="button"
                  className="task-board-icon-btn"
                  disabled={searching || !newerMonth}
                  aria-label={t(($) => $.archive.newerMonth)}
                  title={t(($) => $.archive.newerMonth)}
                  onClick={() => newerMonth && setMonthKey(newerMonth)}
                >
                  <NewerIcon size={16} />
                </button>
              </div>
            )}
            <button
              type="button"
              className={`task-board-icon-btn ${filtersOpen || filtersActive ? "active" : ""}`}
              aria-expanded={filtersOpen || filtersActive}
              aria-label={t(($) => $.today.filterBtn)}
              title={t(($) => $.today.filterBtn)}
              onClick={() => setFiltersOpen((open) => !open)}
            >
              <FilterIcon size={16} />
              {filtersActive && <span className="filter-dot" aria-hidden="true" />}
            </button>
          </div>
        </div>

        {(filtersOpen || filtersActive) && (
          <div className="task-board-filter-drawer archive-filters">
            <label className="archive-search">
              <SearchIcon size={14} />
              <input
                type="search"
                value={filters.query}
                placeholder={t(($) => $.archive.searchPlaceholder)}
                aria-label={t(($) => $.archive.searchPlaceholder)}
                onChange={(e) => patchFilters({ query: e.target.value })}
              />
            </label>
            {people.length > 0 && (
              <AssigneePicker
                people={people}
                teams={teams}
                value={filters.personIds}
                onChange={(ids) => patchFilters({ personIds: ids })}
                label={t(($) => $.common.allPeople)}
                compact
                multiple
                className="task-board-people-filter"
              />
            )}
            <ImportanceSelect
              className="quiet-select"
              mode="filter"
              value={filters.minImportance}
              onChange={(level) => patchFilters({ minImportance: level })}
            />
            {filtersActive && (
              <button type="button" className="chip-btn" onClick={() => setFilters(EMPTY_ARCHIVE_FILTERS)}>
                <XIcon size={12} />
                <span>{t(($) => $.archive.clearFilters)}</span>
              </button>
            )}
          </div>
        )}

        <section
          id="archive-list"
          className="task-board-list-section"
          role="tabpanel"
          aria-labelledby={`archive-stage-${stage}`}
        >
          {groups.length === 0 ? (
            <div className="task-board-empty empty-calm">
              {index.totals.all === 0 ? (
                <>
                  <p>{t(($) => $.archive.emptyTitle)}</p>
                  <p className="muted">{t(($) => $.archive.emptyHint)}</p>
                </>
              ) : (
                <>
                  <p>{filtersActive ? t(($) => $.archive.emptyFiltered) : t(($) => $.archive.emptyStage)}</p>
                  {filtersActive && (
                    <button type="button" className="chip-btn" onClick={() => setFilters(EMPTY_ARCHIVE_FILTERS)}>
                      <span>{t(($) => $.archive.clearFilters)}</span>
                    </button>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="checklist-cards task-board-cards">
              {groups.map((group) => (
                <div key={group.dayKey} className="archive-day">
                  <h2 className="archive-day-head">
                    <span>
                      {group.dayKey === todayKey
                        ? t(($) => $.common.today)
                        : formatDayHeading(group.dayKey, locale, calendarSystem)}
                    </span>
                    <span className="archive-day-count">
                      {t(($) => $.archive.dayCount, { count: group.entries.length })}
                    </span>
                  </h2>
                  <ul className="lead-task-list">
                    {group.entries.map(({ task }) => (
                      <TaskRow
                        key={task.id}
                        task={task}
                        template={templateMap.get(task.templateId)}
                        people={people}
                        teams={teams}
                        workspaceTimezone={workspaceTimezone}
                        todayKey={todayKey}
                        observations={observations}
                        evidence={evidence}
                        jiraLinks={jiraLinks}
                        labelDefinitions={taskLabels}
                        onInspect={onInspectTask}
                        onSetExecutionStatus={onSetExecutionStatus}
                        onApproveVerification={onApproveVerification}
                        onPostpone={onPostpone}
                        onEvidenceCreated={onEvidenceCreated}
                        onTaskUpdated={onTaskUpdated}
                      />
                    ))}
                  </ul>
                </div>
              ))}
              {visible.length > limit && (
                <div className="archive-more">
                  <button type="button" className="chip-btn" onClick={() => setLimit((n) => n + PAGE)}>
                    {t(($) => $.archive.showMore, { n: numFmt.format(visible.length - limit) })}
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </section>
  );
}
