import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Person, TaskInstance, Team, Workspace } from "../../lib/tauri";
import type { CalendarEvent } from "../../lib/tauri/calendars";
import {
  getMeetingNote,
  listMeetingNotes,
  oneOnOneOverview,
  setOneOnOneCadence,
  type MeetingNote,
  type OneOnOneStatus,
} from "../../lib/tauri/meetings";
import { formatCommandError, formatDateInWorkspaceTimezone, formatInWorkspaceTimezone } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { PersonAvatar } from "../shared/PersonAvatar";
import { AlertCircleIcon, AlertIcon, CalendarIcon, MessageSquareIcon, MicIcon, PlusIcon, SearchIcon, UsersIcon, XIcon } from "../shared/Icons";
import { MeetingNoteEditor, type MeetingNoteDraft } from "./MeetingNoteEditor";
import { getAvailabilityOverview, type TimeOff } from "../../lib/tauri/availability";
import { formatDateKeyShort } from "../../lib/jalali";
import { useTeamChoice } from "../../lib/myTeam";
import { CADENCE_OPTIONS, daysUntil, matchesTeamFilter, sortForOneOnOnes } from "./meetingRules";
import { PageHeader } from "../shared/PageHeader";
import { getPostMortem, listPostMortems, type PostMortem, type PostMortemStatus, type PostMortemSummary } from "../../lib/tauri/postMortems";
import { incidentWindow } from "../../lib/postMortems";
import { durationText } from "../../lib/oneOnOneTiming";
import { PostMortemEditor } from "./PostMortemEditor";
import { previewPostMortemReport, savePostMortemReport } from "./postMortemReport";
import { getPersonDisplayName, nameOf } from "../../lib/people";

/** Opens the screen on a note, a person's next 1:1, or a calendar event's notes. */
export type MeetingsRequest =
  | { kind: "note"; noteId: string; transcript?: boolean }
  | { kind: "person"; personId: string }
  | { kind: "event"; event: CalendarEvent; transcript?: boolean };

type Props = {
  workspace: Workspace;
  timezone: string;
  people: Person[];
  teams: Team[];
  /** My team; undefined while it loads. */
  myTeamId?: string | null;
  calendarEvents: CalendarEvent[];
  taskNames: Record<string, string>;
  tasks: TaskInstance[];
  request: MeetingsRequest | null;
  onRequestHandled: () => void;
  onOpenProfile?: (personId: string) => void;
  /** Opens Settings › AI assistant (consent for 1:1 analysis). */
  onOpenAiSettings?: () => void;
  onOpenCompetencySettings?: () => void;
  /** Opens a task in the task drawer (from the AI analysis or a post-mortem action). */
  onInspectTask: (taskId: string) => void;
  /** A post-mortem action became a task. */
  onTaskCreated: () => void;
};

type TabId = "one_on_ones" | "notes" | "post_mortems";
type Editing = { note: MeetingNote | null; draft: MeetingNoteDraft; focusTranscript?: boolean };

const DAY = 86_400_000;

export function MeetingsView({ workspace, timezone, people, teams, myTeamId, calendarEvents, taskNames, tasks, request, onRequestHandled, onOpenProfile, onOpenAiSettings, onOpenCompetencySettings, onInspectTask, onTaskCreated }: Props) {
  const { t, locale, calendarSystem } = useI18n();
  const [tab, setTab] = useState<TabId>("one_on_ones");
  const [notes, setNotes] = useState<MeetingNote[]>([]);
  const [status, setStatus] = useState<Map<string, OneOnOneStatus>>(new Map());
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const [notesFilter, setNotesFilter] = useState<"all" | "one_on_one" | "meeting">("all");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Editing | null>(null);
  const [postMortems, setPostMortems] = useState<PostMortemSummary[]>([]);
  // The post-mortem open in its editor; `null` record starts a new one.
  const [editingPostMortem, setEditingPostMortem] = useState<{ record: PostMortem | null; focusTranscript?: boolean } | null>(null);
  const [pmFilter, setPmFilter] = useState<"all" | PostMortemStatus>("all");
  const [error, setError] = useState<string | null>(null);
  // Time off covering today, by person: shown next to the 1:1 due date, which it does not change.
  const [away, setAway] = useState<Map<string, TimeOff>>(new Map());
  const tabRefs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});

  const refresh = useCallback(async () => {
    try {
      const nowIso = new Date().toISOString();
      const [list, overview, availability, reviews] = await Promise.all([
        listMeetingNotes(workspace.id),
        oneOnOneOverview(workspace.id),
        getAvailabilityOverview(workspace.id, nowIso, nowIso).catch(() => null),
        listPostMortems(workspace.id),
      ]);
      setNotes(list);
      setPostMortems(reviews);
      setStatus(new Map(overview.map((row) => [row.personId, row])));
      setAway(new Map((availability?.people ?? []).flatMap((row) => (row.awayNow ? [[row.personId, row.awayNow] as const] : []))));
      setError(null);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }, [workspace.id]);

  // Also when tasks change: a post-mortem's open count follows the tasks its actions became.
  useEffect(() => {
    void refresh();
  }, [refresh, tasks]);

  const formatDay = (iso: string) => formatDateInWorkspaceTimezone(iso, timezone, locale, calendarSystem);
  const formatWhen = (iso: string) => formatInWorkspaceTimezone(iso, timezone, locale, calendarSystem);

  // Which team's people the 1:1 list shows: "all", "none" (no team), or a team id.
  // Opens on "My team" from Settings until the user picks another.
  const { value: teamFilter, choose: chooseTeam } = useTeamChoice(myTeamId, teams, "all", (id) => id ?? "all", workspace.id);
  const teamPeople = useMemo(
    () => people.filter((person) => matchesTeamFilter(person.teamId, teamFilter)),
    [people, teamFilter],
  );

  const orderedPeople = useMemo(
    () => sortForOneOnOnes(teamPeople.map((person) => ({ personId: person.id, name: getPersonDisplayName(person), person })), status),
    [teamPeople, status],
  );
  const selected = teamPeople.find((person) => person.id === selectedPersonId) ?? orderedPeople[0]?.person ?? null;
  const selectedStatus = selected ? status.get(selected.id) : undefined;
  const personNotes = selected ? notes.filter((note) => note.kind === "one_on_one" && note.personId === selected.id) : [];
  const personName = useCallback((id: string | null) => nameOf(people.find((person) => person.id === id)) ?? "", [people]);

  /** The latest 1:1 with this person held before `before` (start of the brief). */
  const previousOneOnOne = useCallback(
    (personId: string, before: string, excludeId?: string) =>
      notes.find((note) => note.kind === "one_on_one" && note.personId === personId && note.id !== excludeId && note.heldAt < before)
        ?.heldAt ?? null,
    [notes],
  );

  const startOneOnOne = useCallback(
    (person: Person) => {
      const heldAt = new Date().toISOString();
      setEditing({
        note: null,
        draft: { kind: "one_on_one", personId: person.id, calendarEventId: null, title: "", heldAt },
      });
    },
    [],
  );

  const openPostMortem = useCallback(
    async (id: string, focusTranscript = false) => {
      try {
        setEditingPostMortem({ record: await getPostMortem(workspace.id, id), focusTranscript });
      } catch (reason) {
        setError(formatCommandError(reason));
      }
    },
    [workspace.id],
  );

  const openNote = useCallback(
    (note: MeetingNote, focusTranscript = false) =>
      note.isPostMortem
        ? void openPostMortem(note.id, focusTranscript)
        : setEditing({
        note,
        focusTranscript,
        draft: { kind: note.kind, personId: note.personId, calendarEventId: note.calendarEventId, title: note.title, heldAt: note.heldAt },
      }),
    [openPostMortem],
  );

  const openEvent = useCallback(
    async (event: CalendarEvent, focusTranscript = false) => {
      const existing = await listMeetingNotes(workspace.id, { calendarEventId: event.id, limit: 1 });
      const eventLabel = `${event.title} · ${formatInWorkspaceTimezone(event.startsAt, timezone, locale, calendarSystem)}`;
      if (existing[0]) {
        setEditing({
          note: existing[0],
          draft: { kind: existing[0].kind, personId: existing[0].personId, calendarEventId: event.id, eventLabel, title: existing[0].title, heldAt: existing[0].heldAt },
          focusTranscript,
        });
        return;
      }
      setEditing({
        note: null,
        draft: { kind: "meeting", personId: null, calendarEventId: event.id, eventLabel, title: event.title, heldAt: event.startsAt },
        focusTranscript,
      });
    },
    [workspace.id, timezone, locale, calendarSystem],
  );

  // Requests from other screens (calendar drawer, person profile, search).
  useEffect(() => {
    if (!request) return;
    const handle = async () => {
      try {
        if (request.kind === "note") {
          const note = await getMeetingNote(workspace.id, request.noteId);
          setTab(note.isPostMortem ? "post_mortems" : "notes");
          openNote(note, request.transcript);
        } else if (request.kind === "person") {
          setTab("one_on_ones");
          setSelectedPersonId(request.personId);
          const person = people.find((item) => item.id === request.personId);
          if (person && !matchesTeamFilter(person.teamId, teamFilter)) chooseTeam(person.teamId ?? "none");
          if (person) startOneOnOne(person);
        } else {
          setTab("notes");
          await openEvent(request.event, request.transcript);
        }
      } catch (reason) {
        setError(formatCommandError(reason));
      } finally {
        onRequestHandled();
      }
    };
    void handle();
    // teamFilter is read once per request; re-running on its change would repeat the request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request, workspace.id, people, openNote, startOneOnOne, openEvent, onRequestHandled]);

  const changeCadence = async (person: Person, value: string) => {
    try {
      await setOneOnOneCadence(workspace.id, person.id, value ? Number(value) : null);
      await refresh();
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  };

  const awayText = (personId: string) => {
    const entry = away.get(personId);
    return entry ? t(($) => $.availability.awayUntil, { date: formatDateKeyShort(entry.endDate, locale, calendarSystem) }) : null;
  };
  const dueText = (row: OneOnOneStatus | undefined) => {
    if (!row?.cadenceDays || !row.nextDueAt) return t(($) => $.meetingsPage.noCadence);
    const days = daysUntil(row.nextDueAt);
    if (row.overdue) return t(($) => $.meetingsPage.overdueBy, { count: Math.max(1, -days) });
    if (days === 0) return t(($) => $.meetingsPage.dueToday);
    return t(($) => $.meetingsPage.dueIn, { count: days });
  };

  // Meetings from the last week and the next one that have no notes yet.
  const notedEvents = new Set(notes.map((note) => note.calendarEventId).filter(Boolean));
  const now = Date.now();
  const recentEvents = calendarEvents
    .filter((event) => !event.allDay && event.controlStatus !== "skipped" && !notedEvents.has(event.id))
    .filter((event) => {
      const start = new Date(event.startsAt).getTime();
      return start > now - 7 * DAY && start < now + 2 * DAY;
    })
    .sort((a, b) => b.startsAt.localeCompare(a.startsAt))
    .slice(0, 6);

  const needle = search.trim().toLocaleLowerCase();
  // Post-mortems have their own tab.
  const plainNotes = notes.filter((note) => !note.isPostMortem);
  const visibleNotes = plainNotes.filter((note) => {
    if (notesFilter !== "all" && note.kind !== notesFilter) return false;
    if (!needle) return true;
    return `${note.title} ${note.agenda} ${note.notes} ${personName(note.personId)}`.toLocaleLowerCase().includes(needle);
  });

  const tabs: Array<{ id: TabId; label: string }> = [
    { id: "one_on_ones", label: t(($) => $.meetingsPage.tabs.oneOnOnes) },
    { id: "notes", label: t(($) => $.meetingsPage.tabs.notes) },
    { id: "post_mortems", label: t(($) => $.meetingsPage.tabs.postMortems) },
  ];
  const visiblePostMortems = postMortems.filter((row) => {
    if (pmFilter !== "all" && row.status !== pmFilter) return false;
    return !needle || `${row.title} ${row.affected}`.toLocaleLowerCase().includes(needle);
  });
  const handleTabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const rtl = document.documentElement.dir === "rtl";
    const step = event.key === (rtl ? "ArrowLeft" : "ArrowRight") ? 1 : event.key === (rtl ? "ArrowRight" : "ArrowLeft") ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = tabs[(index + step + tabs.length) % tabs.length].id;
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  const overdueCount = teamPeople.filter((person) => status.get(person.id)?.overdue).length;
  const peopleWithoutTeam = people.filter((person) => !person.teamId).length;
  const excerpt = (note: MeetingNote) => (note.notes || note.agenda).split("\n").find((line) => line.trim())?.trim() ?? "";

  const noteRow = (note: MeetingNote, showPerson: boolean) => (
    <li key={note.id}>
      <button type="button" className="lb-task mt-note-row" onClick={() => openNote(note)}>
        <span className="mt-note-icon" aria-hidden="true">
          {note.kind === "one_on_one" ? <UsersIcon size={14} /> : <MessageSquareIcon size={14} />}
        </span>
        <span className="tp-row-copy">
          <span className="lb-task-title" dir="auto">
            {note.title}
          </span>
          <small className="tp-row-meta" dir="auto">
            {[formatDay(note.heldAt), showPerson && note.personId ? personName(note.personId) : null, excerpt(note) || null]
              .filter(Boolean)
              .join(" · ")}
          </small>
        </span>
        {note.hasTranscript && (
          <span className="mt-note-icon" role="img" aria-label={t(($) => $.meetingsPage.transcript.has)} title={t(($) => $.meetingsPage.transcript.has)}>
            <MicIcon size={14} />
          </span>
        )}
        {note.actionItemCount > 0 && (
          <span className={`mt-note-items ${note.openActionItemCount > 0 ? "is-open" : ""}`}>
            {t(($) => $.meetingsPage.itemsCount, { open: note.openActionItemCount, count: note.actionItemCount })}
          </span>
        )}
      </button>
    </li>
  );

  return (
    <section className="panel-card app-page sx-page tm-page lb-page tp-page mt-page" aria-labelledby="meetings-page-title">
      <PageHeader
        titleId="meetings-page-title"
        title={t(($) => $.meetingsPage.title)}
        subtitle={overdueCount > 0 ? t(($) => $.meetingsPage.overdueSummary, { count: overdueCount }) : t(($) => $.meetingsPage.subtitle)}
        actions={
          <>
            <button
              type="button"
              className="btn-cta"
              onClick={() => {
                if (tab === "one_on_ones" && selected) startOneOnOne(selected);
                else if (tab === "post_mortems") setEditingPostMortem({ record: null });
                else
                  setEditing({
                    note: null,
                    draft: { kind: "meeting", personId: null, calendarEventId: null, title: "", heldAt: new Date().toISOString() },
                  });
              }}
              disabled={tab === "one_on_ones" && !selected}
            >
              <span className="btn-cta-icon" aria-hidden="true"><PlusIcon size={16} /></span>
              <span>
                {tab === "one_on_ones"
                  ? t(($) => $.meetingsPage.startOneOnOne)
                  : tab === "post_mortems"
                    ? t(($) => $.meetingsPage.postMortem.new)
                    : t(($) => $.meetingsPage.newNote)}
              </span>
            </button>
          </>
        }
      />

      <div className="sx-tabs" role="tablist" aria-label={t(($) => $.meetingsPage.title)}>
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
          </button>
        ))}
      </div>

      {error && (
        <div className="sx-msg is-error tm-error" role="alert">
          <AlertCircleIcon size={15} />
          <span>{error}</span>
          <button type="button" className="tm-icon-btn" aria-label={t(($) => $.common.close)} onClick={() => setError(null)}>
            <XIcon size={14} />
          </button>
        </div>
      )}

      {tab === "one_on_ones" &&
        (people.length === 0 ? (
          <div className="sx-empty">
            <UsersIcon size={32} className="muted" />
            <p className="tm-empty-title">{t(($) => $.meetingsPage.noPeopleTitle)}</p>
            <p>{t(($) => $.meetingsPage.noPeopleDesc)}</p>
          </div>
        ) : (
          <section className="sx-group tm-people lb-body">
            <div className="sx-group-info">
              <div className="sx-group-title">
                <h3 id="one-on-one-people">{t(($) => $.meetingsPage.peopleTitle)}</h3>
              </div>
              <p>{t(($) => $.meetingsPage.peopleDesc)}</p>
              {(teams.length > 0 || peopleWithoutTeam > 0) && (
                <label className="mt-team-filter">
                  <span className="sx-field-label">{t(($) => $.meetingsPage.teamFilter)}</span>
                  <select className="quiet-select" value={teamFilter} onChange={(event) => chooseTeam(event.target.value)}>
                    <option value="all">{t(($) => $.meetingsPage.allTeams, { count: people.length })}</option>
                    {teams.map((team) => (
                      <option key={team.id} value={team.id}>
                        {t(($) => $.meetingsPage.teamOption, {
                          name: team.name,
                          count: people.filter((person) => person.teamId === team.id).length,
                        })}
                      </option>
                    ))}
                    {peopleWithoutTeam > 0 && (
                      <option value="none">{t(($) => $.meetingsPage.noTeamOption, { count: peopleWithoutTeam })}</option>
                    )}
                  </select>
                </label>
              )}
              {teamPeople.length === 0 && <p className="sx-hint">{t(($) => $.meetingsPage.noPeopleInTeam)}</p>}
              <div className="tm-filter" role="group" aria-labelledby="one-on-one-people">
                {orderedPeople.map(({ person }) => {
                  const row = status.get(person.id);
                  const active = selected?.id === person.id;
                  return (
                    <button
                      type="button"
                      key={person.id}
                      aria-pressed={active}
                      className={`tm-filter-item mt-person ${active ? "is-active" : ""}`}
                      onClick={() => setSelectedPersonId(person.id)}
                    >
                      <span className={`mt-due-dot ${row?.overdue ? "is-overdue" : row?.cadenceDays ? "is-tracked" : ""}`} aria-hidden="true" />
                      <span className="tm-filter-label">
                        {getPersonDisplayName(person)}
                        <small>{[dueText(row), awayText(person.id)].filter(Boolean).join(" · ")}</small>
                      </span>
                      <span className="tm-filter-count">{row?.oneOnOneCount ?? 0}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="sx-group-body">
              {selected && (
                <>
                  <div className="sx-card mt-person-head">
                    <PersonAvatar person={selected} size={40} />
                    <div className="mt-person-copy">
                      {onOpenProfile ? (
                        <button type="button" className="lb-name tm-person-link" onClick={() => onOpenProfile(selected.id)}>
                          {getPersonDisplayName(selected)}
                        </button>
                      ) : (
                        <h3 className="lb-name">{getPersonDisplayName(selected)}</h3>
                      )}
                      <span className="lb-count">
                        {[
                          selected.role,
                          selectedStatus?.lastHeldAt
                            ? t(($) => $.meetingsPage.lastOneOnOne, { date: formatDay(selectedStatus.lastHeldAt) })
                            : t(($) => $.meetingsPage.neverMet),
                          selectedStatus?.openActionItems
                            ? t(($) => $.meetingsPage.openItems, { count: selectedStatus.openActionItems })
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </div>
                    <label className="mt-cadence">
                      <span className="sx-field-label">{t(($) => $.meetingsPage.cadence)}</span>
                      <select
                        className="quiet-select"
                        value={selectedStatus?.cadenceDays ?? ""}
                        onChange={(event) => void changeCadence(selected, event.target.value)}
                      >
                        {CADENCE_OPTIONS.map((days) => (
                          <option key={days ?? "none"} value={days ?? ""}>
                            {days ? t(($) => $.meetingsPage.cadenceEvery, { count: days }) : t(($) => $.meetingsPage.cadenceNone)}
                          </option>
                        ))}
                      </select>
                      <small className={selectedStatus?.overdue ? "mt-due is-overdue" : "mt-due"}>{dueText(selectedStatus)}</small>
                      {awayText(selected.id) && <span className="tm-away-chip">{awayText(selected.id)}</span>}
                    </label>
                  </div>

                  <div className="lb-section-head">
                    <div>
                      <h4>{t(($) => $.meetingsPage.historyTitle)}</h4>
                      <p>{t(($) => $.meetingsPage.historyDesc)}</p>
                    </div>
                    <button type="button" className="sx-btn" onClick={() => startOneOnOne(selected)}>
                      <PlusIcon size={14} />
                      <span>{t(($) => $.meetingsPage.startOneOnOne)}</span>
                    </button>
                  </div>
                  {personNotes.length === 0 ? (
                    <div className="sx-empty lb-empty">
                      <p>{t(($) => $.meetingsPage.noHistory)}</p>
                    </div>
                  ) : (
                    <ul className="sx-card lb-tasks mt-note-list">{personNotes.map((note) => noteRow(note, false))}</ul>
                  )}
                </>
              )}
            </div>
          </section>
        ))}

      {tab === "notes" && (
        <section className="sx-group tm-people lb-body">
          <div className="sx-group-info">
            <div className="sx-group-title">
              <h3 id="meeting-notes-filter">{t(($) => $.meetingsPage.notesTitle)}</h3>
            </div>
            <p>{t(($) => $.meetingsPage.notesDesc)}</p>
            <div className="tm-filter" role="group" aria-labelledby="meeting-notes-filter">
              {(["all", "one_on_one", "meeting"] as const).map((value) => (
                <button
                  type="button"
                  key={value}
                  aria-pressed={notesFilter === value}
                  className={`tm-filter-item ${notesFilter === value ? "is-active" : ""}`}
                  onClick={() => setNotesFilter(value)}
                >
                  <span className="tm-filter-label">
                    {value === "all"
                      ? t(($) => $.common.all)
                      : value === "one_on_one"
                        ? t(($) => $.meetingsPage.kindPlural.oneOnOne)
                        : t(($) => $.meetingsPage.kindPlural.meeting)}
                  </span>
                  <span className="tm-filter-count">{value === "all" ? plainNotes.length : plainNotes.filter((note) => note.kind === value).length}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="sx-group-body">
            {recentEvents.length > 0 && (
              <>
                <div className="lb-section-head">
                  <div>
                    <h4>{t(($) => $.meetingsPage.recentMeetings)}</h4>
                    <p>{t(($) => $.meetingsPage.recentMeetingsDesc)}</p>
                  </div>
                </div>
                <ul className="sx-card lb-tasks">
                  {recentEvents.map((event) => (
                    <li key={event.id} className="lb-task">
                      <CalendarIcon size={14} className="muted" />
                      <span className="tp-row-copy">
                        <span className="lb-task-title" dir="auto">
                          {event.title}
                        </span>
                        <small className="tp-row-meta">{formatWhen(event.startsAt)}</small>
                      </span>
                      <button type="button" className="sx-btn is-sm" onClick={() => void openEvent(event)}>
                        {t(($) => $.meetingsPage.takeNotes)}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}

            <div className="tm-search">
              <SearchIcon size={15} />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t(($) => $.meetingsPage.searchPlaceholder)}
                aria-label={t(($) => $.meetingsPage.searchPlaceholder)}
              />
            </div>
            {visibleNotes.length === 0 ? (
              <div className="sx-empty lb-empty">
                <p>{plainNotes.length === 0 ? t(($) => $.meetingsPage.noNotes) : t(($) => $.meetingsPage.noMatches)}</p>
              </div>
            ) : (
              <ul className="sx-card lb-tasks mt-note-list">{visibleNotes.map((note) => noteRow(note, true))}</ul>
            )}
          </div>
        </section>
      )}

      {tab === "post_mortems" && (
        <section className="sx-group tm-people lb-body">
          <div className="sx-group-info">
            <div className="sx-group-title">
              <h3 id="post-mortem-filter">{t(($) => $.meetingsPage.postMortem.listTitle)}</h3>
            </div>
            <p>{t(($) => $.meetingsPage.postMortem.listDesc)}</p>
            <div className="tm-filter" role="group" aria-labelledby="post-mortem-filter">
              {(["all", "draft", "in_review", "final"] as const).map((value) => (
                <button
                  type="button"
                  key={value}
                  aria-pressed={pmFilter === value}
                  className={`tm-filter-item ${pmFilter === value ? "is-active" : ""}`}
                  onClick={() => setPmFilter(value)}
                >
                  <span className="tm-filter-label">
                    {value === "all" ? t(($) => $.common.all) : t(($) => $.meetingsPage.postMortem.status[value])}
                  </span>
                  <span className="tm-filter-count">
                    {value === "all" ? postMortems.length : postMortems.filter((row) => row.status === value).length}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="sx-group-body">
            <div className="tm-search">
              <SearchIcon size={15} />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t(($) => $.meetingsPage.postMortem.searchPlaceholder)}
                aria-label={t(($) => $.meetingsPage.postMortem.searchPlaceholder)}
              />
            </div>
            {visiblePostMortems.length === 0 ? (
              <div className="sx-empty lb-empty">
                <p>{postMortems.length === 0 ? t(($) => $.meetingsPage.postMortem.empty) : t(($) => $.meetingsPage.noMatches)}</p>
              </div>
            ) : (
              <ul className="sx-card lb-tasks mt-note-list">
                {visiblePostMortems.map((row) => {
                  const lasted = incidentWindow({ startedAt: row.startedAt, detectedAt: null, resolvedAt: row.resolvedAt }).duration;
                  return (
                    <li key={row.id}>
                      <button type="button" className="lb-task mt-note-row" onClick={() => void openPostMortem(row.id)}>
                        <span className={`mt-note-icon pm-severity is-${row.severity ?? "none"}`} aria-hidden="true">
                          <AlertIcon size={14} />
                        </span>
                        <span className="tp-row-copy">
                          <span className="lb-task-title" dir="auto">
                            {row.title}
                          </span>
                          <small className="tp-row-meta" dir="auto">
                            {[
                              formatDay(row.heldAt),
                              row.severity ? t(($) => $.meetingsPage.postMortem.severity[row.severity!]) : null,
                              lasted !== null ? t(($) => $.meetingsPage.postMortem.lasted, { duration: durationText(t, lasted) }) : null,
                              row.affected || null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </small>
                        </span>
                        <span className={`pm-status is-${row.status}`}>{t(($) => $.meetingsPage.postMortem.status[row.status])}</span>
                        {row.actionItemCount > 0 && (
                          <span className={`mt-note-items ${row.openActionItemCount > 0 ? "is-open" : ""}`}>
                            {t(($) => $.meetingsPage.itemsCount, { open: row.openActionItemCount, count: row.actionItemCount })}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      )}

      {editingPostMortem && (
        <PostMortemEditor
          key={editingPostMortem.record?.note.id ?? "new"}
          workspaceId={workspace.id}
          timezone={timezone}
          people={people}
          teams={teams}
          record={editingPostMortem.record}
          focusTranscript={editingPostMortem.focusTranscript}
          onClose={() => setEditingPostMortem(null)}
          onSaved={() => void refresh()}
          onDeleted={() => void refresh()}
          onPreviewPdf={(record, items) =>
            previewPostMortemReport({ t, locale, calendarSystem, timezone, people, record, items })
          }
          onSavePdf={(record, items) =>
            savePostMortemReport({ t, locale, calendarSystem, timezone, people, record, items }).then(() => undefined)
          }
          tasks={tasks}
          onTaskCreated={onTaskCreated}
          onOpenTask={onInspectTask}
        />
      )}

      {editing && (
        <MeetingNoteEditor
          key={editing.note?.id ?? `new-${editing.draft.calendarEventId ?? editing.draft.personId ?? "meeting"}`}
          workspaceId={workspace.id}
          timezone={timezone}
          people={people}
          taskNames={taskNames}
          note={editing.note}
          draft={editing.draft}
          focusTranscript={editing.focusTranscript}
          previousOneOnOne={previousOneOnOne}
          onClose={() => setEditing(null)}
          onSaved={() => void refresh()}
          onDeleted={() => void refresh()}
          onOpenAiSettings={onOpenAiSettings}
          onOpenCompetencySettings={onOpenCompetencySettings}
          onInspectTask={onInspectTask}
        />
      )}
    </section>
  );
}
