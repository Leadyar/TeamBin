import { useCallback, useEffect, useState, type FormEvent } from "react";
import { createFollowUpAction, setFollowUpActionStatus, type FollowUpAction, type Person } from "../../lib/tauri";
import {
  deleteMeetingNote,
  listMeetingActionItems,
  saveMeetingNote,
  type MeetingNote,
  type MeetingNoteKind,
} from "../../lib/tauri/meetings";
import {
  dateKeyInTimezone,
  dateKeyToDueIso,
  formatCommandError,
  localDateTimeToIso,
  toLocalDateTimeInput,
} from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { DatePicker } from "../shared/DatePicker";
import { AlertCircleIcon, CalendarIcon, FileTextIcon, SparklesIcon, StarIcon, TrashIcon } from "../shared/Icons";
import { appendAgenda, removeFromAgenda } from "./meetingRules";
import { MeetingActionItems } from "./MeetingActionItems";
import { LinkedDocuments } from "../documents/LinkedDocuments";
import { MeetingTranscript } from "./MeetingTranscript";
import { stopRecording, useMeetingRecording } from "./meetingRecorder";
import { OneOnOneBrief } from "./OneOnOneBrief";
import { OneOnOneAiPanel } from "./OneOnOneAiPanel";
import { OneOnOneScoresPanel } from "./OneOnOneScoresPanel";
import { OneOnOneReportModal } from "./OneOnOneReportModal";
import { timingEvidence, type OneOnOneTiming } from "../../lib/oneOnOneTiming";
import { getPersonDisplayName, nameOf } from "../../lib/people";

const SIDE_TABS = ["brief", "scores", "ai"] as const;
type SideTab = (typeof SIDE_TABS)[number];

export type MeetingNoteDraft = {
  kind: MeetingNoteKind;
  personId: string | null;
  calendarEventId: string | null;
  /** Shown under the title when the note belongs to a calendar event. */
  eventLabel?: string | null;
  title: string;
  heldAt: string;
};

type Props = {
  workspaceId: string;
  timezone: string;
  people: Person[];
  taskNames: Record<string, string>;
  /** The note to edit, or null to create one from `draft`. */
  note: MeetingNote | null;
  draft: MeetingNoteDraft;
  /** When the latest 1:1 with a person before a time was held (start of the brief). */
  previousOneOnOne: (personId: string, before: string, excludeId?: string) => string | null;
  /** Opens at the transcript. */
  focusTranscript?: boolean;
  onClose: () => void;
  onSaved: (note: MeetingNote) => void;
  onDeleted: (id: string) => void;
  onOpenAiSettings?: () => void;
  onOpenCompetencySettings?: () => void;
  onInspectTask?: (taskId: string) => void;
};

/**
 * Agenda, notes, and action items of one meeting or 1:1. Action items are
 * follow-ups, so they also appear (and are finished) in Follow-ups.
 */
export function MeetingNoteEditor({ workspaceId, timezone, people, taskNames, note, draft, previousOneOnOne, focusTranscript, onClose, onSaved, onDeleted, onOpenAiSettings, onOpenCompetencySettings, onInspectTask }: Props) {
  const { t } = useI18n();
  const [saved, setSaved] = useState<MeetingNote | null>(note);
  const [title, setTitle] = useState(note?.title ?? draft.title);
  const [heldLocal, setHeldLocal] = useState(toLocalDateTimeInput(new Date(note?.heldAt ?? draft.heldAt)));
  const [personId, setPersonId] = useState(note?.personId ?? draft.personId ?? "");
  const [agenda, setAgenda] = useState(note?.agenda ?? "");
  const [notes, setNotes] = useState(note?.notes ?? "");
  const [items, setItems] = useState<FollowUpAction[]>([]);
  const [itemTitle, setItemTitle] = useState("");
  const [itemOwner, setItemOwner] = useState<string>(draft.kind === "one_on_one" ? draft.personId ?? "" : "");
  const [itemDue, setItemDue] = useState(() => dateKeyInTimezone(new Date(Date.now() + 7 * 86_400_000).toISOString(), timezone));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Preparation beside the notes: the brief, or the AI analysis.
  const [sideTab, setSideTab] = useState<SideTab>("brief");
  const [sideOpen, setSideOpen] = useState(true);
  const [timing, setTiming] = useState<OneOnOneTiming | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const { noteId: recordedNoteId } = useMeetingRecording();

  const kind = note?.kind ?? draft.kind;
  const isOneOnOne = kind === "one_on_one";
  const hasSide = isOneOnOne && Boolean(personId);
  const heldAtIso = heldLocal ? localDateTimeToIso(heldLocal) : draft.heldAt;
  // Looked up here, because the notes can load later and the person can change.
  const previousHeldAt = isOneOnOne && personId ? previousOneOnOne(personId, heldAtIso, saved?.id) : null;

  const loadItems = useCallback(
    async (id: string) => {
      try {
        setItems(await listMeetingActionItems(workspaceId, id));
      } catch (reason) {
        setError(formatCommandError(reason));
      }
    },
    [workspaceId],
  );

  useEffect(() => {
    if (saved) void loadItems(saved.id);
  }, [saved, loadItems]);

  const touch = <T,>(setter: (value: T) => void) => (value: T) => {
    setter(value);
    setDirty(true);
  };

  async function persist(): Promise<MeetingNote> {
    const result = await saveMeetingNote({
      workspaceId,
      id: saved?.id ?? null,
      kind,
      personId: personId || null,
      calendarEventId: saved?.calendarEventId ?? draft.calendarEventId,
      title: title.trim() || null,
      heldAt: heldAtIso,
      agenda,
      notes,
    });
    setSaved(result);
    setTitle(result.title);
    setDirty(false);
    onSaved(result);
    return result;
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setBusy(false);
    }
  }

  const save = (event?: FormEvent) => {
    event?.preventDefault();
    void run(async () => {
      await persist();
    });
  };

  const addItem = () => addActionItem(itemTitle, () => setItemTitle(""));

  const addActionItem = (rawTitle: string, onAdded?: () => void) => {
    const title = rawTitle.trim();
    if (!title) return;
    void run(async () => {
      // Action items need a saved note to point to.
      const current = saved && !dirty ? saved : await persist();
      await createFollowUpAction({
        workspaceId,
        title,
        description: t(($) => $.meetingsPage.editor.itemSource, { title: current.title }),
        ownerType: itemOwner ? "person" : "self",
        assigneePersonId: itemOwner || null,
        dueAt: dateKeyToDueIso(itemDue, 17, 0),
        meetingNoteId: current.id,
      });
      onAdded?.();
      await loadItems(current.id);
      onSaved({ ...current, actionItemCount: current.actionItemCount + 1, openActionItemCount: current.openActionItemCount + 1 });
    });
  };

  const toggleItem = (item: FollowUpAction) =>
    run(async () => {
      const done = item.status === "completed";
      await setFollowUpActionStatus(workspaceId, item.id, done ? "open" : "completed");
      if (saved) await loadItems(saved.id);
    });

  // Opening a linked document leaves this screen, so typed notes are saved first.
  const saveBeforeLeaving = async (): Promise<boolean> => {
    if (!dirty) return true;
    try {
      await persist();
      return true;
    } catch (reason) {
      setError(formatCommandError(reason));
      return false;
    }
  };

  // Closing never drops typed notes: unsaved changes are saved first.
  const requestClose = () => {
    if (!dirty) {
      onClose();
      return;
    }
    void run(async () => {
      await persist();
      onClose();
    });
  };

  const remove = () =>
    run(async () => {
      if (!saved) return;
      if (recordedNoteId === saved.id) await stopRecording();
      await deleteMeetingNote(workspaceId, saved.id);
      onDeleted(saved.id);
      onClose();
    });

  const personName = (id: string | null) => nameOf(people.find((person) => person.id === id)) ?? t(($) => $.meetingsPage.me);

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={requestClose}>
      <form
        className={`modal-card mt-editor is-sheet ${hasSide && sideOpen ? "has-brief" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="meeting-editor-title"
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={save}
      >
        <header className="mt-sheet-head">
          <button type="button" className="sx-btn mt-sheet-btn" disabled={busy} onClick={requestClose}>
            {t(($) => $.common.close)}
          </button>
          <div className="mt-sheet-title">
            <h3 id="meeting-editor-title" dir="auto">
              {title || (isOneOnOne && personId ? `1:1 · ${personName(personId)}` : t(($) => $.meetingsPage.editor.untitled))}
            </h3>
            {draft.eventLabel && (
              <p className="modal-subtitle">
                <CalendarIcon size={13} /> {draft.eventLabel}
              </p>
            )}
          </div>
          <div className="mt-sheet-actions">
            {hasSide && (
              <button
                type="button"
                className="sx-btn mt-sheet-btn"
                aria-expanded={sideOpen}
                aria-controls="meeting-side"
                onClick={() => setSideOpen((open) => !open)}
              >
                {t(($) => $.meetingsPage.editor.prepare)}
              </button>
            )}
            <button type="submit" className="sx-btn is-primary mt-sheet-btn" disabled={busy || (!dirty && Boolean(saved))}>
              {t(($) => $.meetingsPage.editor.save)}
            </button>
          </div>
        </header>

        {error && (
          <p className="sx-msg is-error mt-editor-error" role="alert">
            <AlertCircleIcon size={15} />
            <span>{error}</span>
          </p>
        )}

        <div className="mt-editor-body">
          <div className="mt-editor-main">
            <div className="mt-group">
              <label className="sx-field">
                <span className="sx-field-label">{t(($) => $.meetingsPage.editor.titleField)}</span>
                <input
                  className="sx-input"
                  value={title}
                  onChange={(event) => touch(setTitle)(event.target.value)}
                  placeholder={isOneOnOne && personId ? `1:1 · ${personName(personId)}` : ""}
                />
              </label>
              <div className="sx-field">
                <span className="sx-field-label">{t(($) => $.meetingsPage.editor.heldAt)}</span>
                <DatePicker mode="datetime" value={heldLocal} onChange={touch(setHeldLocal)} ariaLabel={t(($) => $.meetingsPage.editor.heldAt)} />
              </div>
              {isOneOnOne && !saved && (
                <label className="sx-field">
                  <span className="sx-field-label">{t(($) => $.meetingsPage.editor.person)}</span>
                  <select className="quiet-select" value={personId} onChange={(event) => touch(setPersonId)(event.target.value)}>
                    {people.map((person) => (
                      <option key={person.id} value={person.id}>
                        {getPersonDisplayName(person)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            <label className="sx-field">
              <span className="sx-field-label">{t(($) => $.meetingsPage.editor.agenda)}</span>
              <textarea
                className="sx-input mt-agenda"
                dir="auto"
                rows={5}
                value={agenda}
                onChange={(event) => touch(setAgenda)(event.target.value)}
                placeholder={t(($) => $.meetingsPage.editor.agendaPlaceholder)}
              />
            </label>
            <label className="sx-field">
              <span className="sx-field-label">{t(($) => $.meetingsPage.editor.notes)}</span>
              <textarea
                className="sx-input mt-notes"
                dir="auto"
                rows={7}
                value={notes}
                onChange={(event) => touch(setNotes)(event.target.value)}
                placeholder={t(($) => $.meetingsPage.editor.notesPlaceholder)}
              />
            </label>

            <MeetingTranscript
              workspaceId={workspaceId}
              noteId={saved?.id ?? null}
              ensureSaved={async () => saved ?? (await persist())}
              onMinimize={requestClose}
              focusOnOpen={focusTranscript}
            />

            <MeetingActionItems
              items={items}
              people={people}
              timezone={timezone}
              busy={busy}
              title={itemTitle}
              owner={itemOwner}
              due={itemDue}
              onTitleChange={setItemTitle}
              onOwnerChange={setItemOwner}
              onDueChange={setItemDue}
              onAdd={addItem}
              onToggle={(item) => void toggleItem(item)}
            />

            {saved ? (
              <LinkedDocuments workspaceId={workspaceId} targetType="meeting" targetId={saved.id} beforeNavigate={saveBeforeLeaving} />
            ) : (
              <section className="docs-linked">
                <div className="docs-linked-head">
                  <h4>{t(($) => $.documents.linked.title)}</h4>
                </div>
                <p className="docs-linked-empty muted">{t(($) => $.documents.linked.saveFirst)}</p>
              </section>
            )}
          </div>

          {hasSide && (
            <aside id="meeting-side" className="mt-side" hidden={!sideOpen} aria-label={t(($) => $.meetingsPage.editor.prepare)}>
              <div className="segmented-control mt-side-tabs" role="tablist" aria-label={t(($) => $.meetingsPage.editor.prepare)}>
                {SIDE_TABS.map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    id={`meeting-side-tab-${tab}`}
                    aria-selected={sideTab === tab}
                    aria-controls="meeting-side-panel"
                    tabIndex={sideTab === tab ? 0 : -1}
                    className={sideTab === tab ? "active" : ""}
                    onClick={() => setSideTab(tab)}
                    onKeyDown={(event) => {
                      if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
                        event.preventDefault();
                        const at = SIDE_TABS.indexOf(tab);
                        const step = event.key === "Home" ? -at : event.key === "End" ? SIDE_TABS.length - 1 - at : (event.key === "ArrowRight") === (document.documentElement.dir === "rtl") ? -1 : 1;
                        const next = SIDE_TABS[(at + step + SIDE_TABS.length) % SIDE_TABS.length];
                        setSideTab(next);
                        document.getElementById(`meeting-side-tab-${next}`)?.focus();
                      }
                    }}
                  >
                    {tab === "brief" ? <FileTextIcon size={14} /> : tab === "scores" ? <StarIcon size={14} /> : <SparklesIcon size={14} />}
                    <span>
                      {tab === "brief"
                        ? t(($) => $.meetingsPage.editor.briefTab)
                        : tab === "scores"
                          ? t(($) => $.meetingsPage.editor.scoresTab)
                          : t(($) => $.meetingsPage.editor.aiTab)}
                    </span>
                  </button>
                ))}
              </div>
              {/* Both stay mounted, so switching tabs keeps a running analysis and loaded data. */}
              <div
                className="mt-side-panel"
                role="tabpanel"
                id="meeting-side-panel"
                aria-labelledby={`meeting-side-tab-${sideTab}`}
              >
                <div hidden={sideTab !== "brief"}>
                  <OneOnOneBrief
                    workspaceId={workspaceId}
                    personId={personId}
                    timezone={timezone}
                    since={previousHeldAt}
                    until={heldAtIso}
                    currentNoteId={saved?.id ?? null}
                    taskNames={taskNames}
                    onAddToAgenda={(lines) => {
                      setAgenda((current) => appendAgenda(current, lines));
                      setDirty(true);
                    }}
                    onTiming={setTiming}
                  />
                </div>
                <div hidden={sideTab !== "scores"}>
                  <OneOnOneScoresPanel
                    workspaceId={workspaceId}
                    timezone={timezone}
                    noteId={saved?.id ?? null}
                    personName={personName(personId)}
                    heldAt={heldAtIso}
                    ensureSaved={async () => (saved && !dirty ? saved : await persist()).id}
                    evidence={timing ? timingEvidence(t, timing) : undefined}
                    onOpenSettings={onOpenCompetencySettings}
                  />
                </div>
                <div hidden={sideTab !== "ai"}>
                  <OneOnOneAiPanel
                    workspaceId={workspaceId}
                    timezone={timezone}
                    noteId={saved?.id ?? null}
                    personName={personName(personId)}
                    previousHeldAt={previousHeldAt}
                    heldAt={heldAtIso}
                    taskNames={taskNames}
                    ensureSaved={async () => (saved && !dirty ? saved : await persist()).id}
                    onAddToAgenda={(lines) => {
                      setAgenda((current) => appendAgenda(current, lines));
                      setDirty(true);
                    }}
                    onRemoveFromAgenda={(line) => touch(setAgenda)(removeFromAgenda(agenda, line))}
                    agenda={agenda}
                    onAddActionItem={(title) => addActionItem(title)}
                    onOpenAiSettings={onOpenAiSettings}
                    onInspectTask={onInspectTask}
                  />
                </div>
              </div>
            </aside>
          )}
        </div>

        {(saved || dirty) && (
          <div className="calendar-modal-footer mt-editor-footer">
            {saved &&
              (confirmDelete ? (
                <span className="lb-confirm" role="group" aria-label={t(($) => $.meetingsPage.editor.deleteConfirm)}>
                  <span>{t(($) => $.meetingsPage.editor.deleteConfirm)}</span>
                  <button type="button" className="sx-btn is-sm is-danger" disabled={busy} onClick={() => void remove()}>
                    {t(($) => $.common.delete)}
                  </button>
                  <button type="button" className="sx-btn is-sm" onClick={() => setConfirmDelete(false)}>
                    {t(($) => $.common.cancel)}
                  </button>
                </span>
              ) : (
                <button type="button" className="tm-icon-btn is-danger" onClick={() => setConfirmDelete(true)} aria-label={t(($) => $.common.delete)} title={t(($) => $.common.delete)}>
                  <TrashIcon size={15} />
                </button>
              ))}
            {isOneOnOne && personId && saved && (
              <button type="button" className="sx-btn is-ghost" disabled={busy} onClick={() => setReportOpen(true)}>
                <FileTextIcon size={14} />
                <span>{t(($) => $.meetingsPage.report.button)}</span>
              </button>
            )}
            <span className="mt-editor-status muted">
              {dirty ? t(($) => $.meetingsPage.editor.unsaved) : saved ? t(($) => $.meetingsPage.editor.saved) : ""}
            </span>
          </div>
        )}
      </form>
      {reportOpen && saved && personId && (
        // Keeps clicks in the report from reaching the editor's backdrop, which closes it.
        <div onMouseDown={(event) => event.stopPropagation()}>
          <OneOnOneReportModal
            workspaceId={workspaceId}
            timezone={timezone}
            noteId={saved.id}
            personId={personId}
            personName={personName(personId)}
            people={people}
            heldAt={heldAtIso}
            since={previousHeldAt}
            onClose={() => setReportOpen(false)}
          />
        </div>
      )}
    </div>
  );
}
