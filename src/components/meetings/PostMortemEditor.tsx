import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { createFollowUpAction, setFollowUpActionStatus, openExternalUrl, type FollowUpAction, type Person, type TaskInstance, type Team } from "../../lib/tauri";
import { deleteMeetingNote, listMeetingActionItems, type MeetingActionItem } from "../../lib/tauri/meetings";
import { savePostMortem, type PostMortem, type PostMortemSeverity, type PostMortemStatus } from "../../lib/tauri/postMortems";
import { searchDocuments, type DocumentItem } from "../../lib/tauri/documents";
import { dateKeyInTimezone, dateKeyToDueIso, formatCommandError, localDateTimeToIso, toLocalDateTimeInput } from "../../lib/format";
import { formatList, useI18n, type Translate } from "../../lib/i18n";
import { followUpPriorityToImportance } from "../../lib/followups";
import { durationText } from "../../lib/oneOnOneTiming";
import {
  draftFrom,
  incidentWindow,
  missingCore,
  newDraft,
  orderedTimeline,
  toSave,
  type PostMortemDraft,
  type TextSectionKey,
} from "../../lib/postMortems";
import { AssigneePicker } from "../shared/AssigneePicker";
import { DatePicker } from "../shared/DatePicker";
import { AlertCircleIcon, FileTextIcon, LinkIcon, PlusIcon, SearchIcon, TrashIcon, XIcon } from "../shared/Icons";
import { MeetingActionItems } from "./MeetingActionItems";
import { MeetingTranscript } from "./MeetingTranscript";
import { stopRecording, useMeetingRecording } from "./meetingRecorder";
import { PostMortemScreenshots } from "./PostMortemScreenshots";
import { PdfPreview } from "./PdfPreview";
import { getPersonDisplayName } from "../../lib/people";

const TABS = ["overview", "happened", "analysis", "review", "follow", "transcript"] as const;
type Tab = (typeof TABS)[number];
const STATUSES: PostMortemStatus[] = ["draft", "in_review", "final"];
const SEVERITIES: PostMortemSeverity[] = ["critical", "high", "medium", "low"];

type Props = {
  workspaceId: string;
  timezone: string;
  people: Person[];
  teams: Team[];
  /** The post-mortem to edit, or null to start one. */
  record: PostMortem | null;
  /** Opens at the transcript. */
  focusTranscript?: boolean;
  onClose: () => void;
  onSaved: () => void;
  onDeleted: () => void;
  /** Saves the PDF of a saved post-mortem; absent hides the button. */
  onSavePdf?: (record: PostMortem, items: MeetingActionItem[]) => Promise<void>;
  /** Renders the PDF's pages (base64 PNG) for the preview. */
  onPreviewPdf?: (record: PostMortem, items: MeetingActionItem[]) => Promise<string[]>;
  /** The workspace's tasks; a change reloads the actions that became tasks. */
  tasks: TaskInstance[];
  /** An action became a task. */
  onTaskCreated: () => void;
  onOpenTask: (taskId: string) => void;
};

const toLocal = (iso: string | null) => (iso ? toLocalDateTimeInput(new Date(iso)) : "");
const fromLocal = (value: string | null) => (value ? localDateTimeToIso(value) : null);

export function sectionLabel(t: Translate, key: TextSectionKey) {
  return t(($) => $.meetingsPage.postMortem.sections[key].label);
}

/**
 * The post-mortem template: topic and people, the incident window, what
 * happened, the analysis, the review, documentation and action items.
 */
export function PostMortemEditor({ workspaceId, timezone, people, teams, record, focusTranscript, onClose, onSaved, onDeleted, onSavePdf, onPreviewPdf, tasks, onTaskCreated, onOpenTask }: Props) {
  const { t, locale } = useI18n();
  const p = ($: Parameters<Parameters<Translate>[0]>[0]) => $.meetingsPage.postMortem;
  const [saved, setSaved] = useState<PostMortem | null>(record);
  const [draft, setDraft] = useState<PostMortemDraft>(() => (record ? draftFrom(record) : newDraft(new Date().toISOString())));
  const [tab, setTab] = useState<Tab>(focusTranscript ? "transcript" : "overview");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const recording = useMeetingRecording();
  const transcribing = recording.phase !== "idle" && recording.noteId === saved?.note.id;
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [items, setItems] = useState<MeetingActionItem[]>([]);
  const [itemTitle, setItemTitle] = useState("");
  const [itemAsTask, setItemAsTask] = useState(false);
  const [itemOwner, setItemOwner] = useState("");
  const [itemDue, setItemDue] = useState(() => dateKeyInTimezone(new Date(Date.now() + 7 * 86_400_000).toISOString(), timezone));
  const [libraryQuery, setLibraryQuery] = useState("");
  const [libraryResults, setLibraryResults] = useState<DocumentItem[] | null>(null);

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
    if (saved) void loadItems(saved.note.id);
  }, [saved, loadItems, tasks]);

  // Searches the Documents library while the user types.
  useEffect(() => {
    const query = libraryQuery.trim();
    if (!query) {
      setLibraryResults(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      searchDocuments(workspaceId, { query, limit: 6 })
        .then((result) => !cancelled && setLibraryResults(result.items))
        .catch(() => !cancelled && setLibraryResults([]));
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [libraryQuery, workspaceId]);

  const set = <K extends keyof PostMortemDraft>(key: K, value: PostMortemDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setDirty(true);
  };

  async function persist(): Promise<PostMortem> {
    const result = await savePostMortem(toSave(workspaceId, { ...draft, id: saved?.note.id ?? null }));
    setSaved(result);
    setDraft(draftFrom(result));
    setDirty(false);
    onSaved();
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

  const requestClose = () => {
    if (!dirty || !draft.title.trim()) {
      onClose();
      return;
    }
    void run(async () => {
      await persist();
      onClose();
    });
  };

  // Screenshots and action items hang off the saved note, so save first.
  const ensureSaved = async () => (saved && !dirty ? saved : await persist()).note.id;

  /** Closes the action's follow-up and gives the work to a new task. */
  const handToTask = async (item: FollowUpAction) => {
    await setFollowUpActionStatus(workspaceId, item.id, "completed", null, {
      title: item.title,
      description: item.description || undefined,
      importance: followUpPriorityToImportance(item.priority),
      dueAt: item.dueAt,
      assigneePersonId: item.assigneePersonId ?? undefined,
    });
    onTaskCreated();
  };

  const makeTask = (item: FollowUpAction) =>
    void run(async () => {
      await handToTask(item);
      if (saved) await loadItems(saved.note.id);
      onSaved();
    });

  const addItem = () => {
    const title = itemTitle.trim();
    if (!title) return;
    void run(async () => {
      const current = saved && !dirty ? saved : await persist();
      const created = await createFollowUpAction({
        workspaceId,
        title,
        description: t(($) => $.meetingsPage.editor.itemSource, { title: current.note.title }),
        ownerType: itemOwner ? "person" : "self",
        assigneePersonId: itemOwner || null,
        dueAt: dateKeyToDueIso(itemDue, 17, 0),
        meetingNoteId: current.note.id,
      });
      setItemTitle("");
      try {
        if (itemAsTask) await handToTask(created);
      } finally {
        // Without its task, the action is still there as a follow-up.
        await loadItems(current.note.id);
        onSaved();
      }
    });
  };

  const toggleItem = (item: FollowUpAction) =>
    void run(async () => {
      await setFollowUpActionStatus(workspaceId, item.id, item.status === "completed" ? "open" : "completed");
      if (saved) await loadItems(saved.note.id);
      onSaved();
    });

  const remove = () =>
    run(async () => {
      if (!saved) return;
      if (transcribing) await stopRecording();
      await deleteMeetingNote(workspaceId, saved.note.id);
      onDeleted();
      onClose();
    });

  // The preview shows the exact PDF pages; Save and Print start from it.
  const [preview, setPreview] = useState<{ record: PostMortem; pages: string[] | null; error: string | null } | null>(null);
  const [savingPdf, setSavingPdf] = useState(false);

  const openPreview = () =>
    run(async () => {
      if (!onPreviewPdf) return;
      const current = saved && !dirty ? saved : await persist();
      setPreview({ record: current, pages: null, error: null });
      try {
        const pages = await onPreviewPdf(current, items);
        setPreview((open) => (open ? { ...open, pages } : open));
      } catch (reason) {
        setPreview((open) => (open ? { ...open, error: formatCommandError(reason) } : open));
      }
    });

  const savePdf = async () => {
    if (!onSavePdf || !preview) return;
    setSavingPdf(true);
    try {
      await onSavePdf(preview.record, items);
    } catch (reason) {
      setPreview((open) => (open ? { ...open, error: formatCommandError(reason) } : open));
    } finally {
      setSavingPdf(false);
    }
  };

  const window_ = incidentWindow(draft);
  const missing = missingCore(draft);
  const canSave = draft.title.trim() !== "";

  const textSection = (key: TextSectionKey, rows = 4) => (
    <label className="sx-field" key={key}>
      <span className="sx-field-label">{sectionLabel(t, key)}</span>
      <span className="sx-hint">{t(($) => p($).sections[key].hint)}</span>
      <textarea className="sx-input pm-text" dir="auto" rows={rows} value={draft[key]} onChange={(event) => set(key, event.target.value)} />
    </label>
  );

  const timeField = (key: "startedAt" | "detectedAt" | "resolvedAt") => (
    <div className="sx-field" key={key}>
      <span className="sx-field-label">{t(($) => p($).fields[key])}</span>
      <DatePicker
        mode="datetime"
        clearable
        value={toLocal(draft[key])}
        onChange={(value) => set(key, fromLocal(value))}
        ariaLabel={t(($) => p($).fields[key])}
      />
    </div>
  );

  const stat = (label: string, minutes: number | null) => (
    <div>
      <dt>{label}</dt>
      <dd>{minutes === null ? "—" : durationText(t, minutes)}</dd>
    </div>
  );

  const panels: Record<Exclude<Tab, "transcript">, ReactNode> = {
    overview: (
      <>
        <p className="sx-msg pm-blameless">{t(($) => p($).blameless)}</p>
        <div className="sx-field-grid">
          <label className="sx-field">
            <span className="sx-field-label">{t(($) => p($).fields.topic)}</span>
            <input
              className="sx-input"
              dir="auto"
              required
              value={draft.title}
              placeholder={t(($) => p($).fields.topicPlaceholder)}
              onChange={(event) => set("title", event.target.value)}
            />
          </label>
          <div className="sx-field">
            <span className="sx-field-label">{t(($) => p($).fields.heldAt)}</span>
            <DatePicker
              mode="datetime"
              value={toLocal(draft.heldAt)}
              onChange={(value) => set("heldAt", fromLocal(value))}
              ariaLabel={t(($) => p($).fields.heldAt)}
            />
          </div>
          <label className="sx-field">
            <span className="sx-field-label">{t(($) => p($).fields.status)}</span>
            <select className="quiet-select" value={draft.status} onChange={(event) => set("status", event.target.value as PostMortemStatus)}>
              {STATUSES.map((status) => (
                <option key={status} value={status}>
                  {t(($) => p($).status[status])}
                </option>
              ))}
            </select>
          </label>
          <label className="sx-field">
            <span className="sx-field-label">{t(($) => p($).fields.severity)}</span>
            <select
              className="quiet-select"
              value={draft.severity ?? ""}
              onChange={(event) => set("severity", (event.target.value || null) as PostMortemSeverity | null)}
            >
              <option value="">{t(($) => p($).severity.none)}</option>
              {SEVERITIES.map((severity) => (
                <option key={severity} value={severity}>
                  {t(($) => p($).severity[severity])}
                </option>
              ))}
            </select>
          </label>
          <label className="sx-field">
            <span className="sx-field-label">{t(($) => p($).fields.facilitator)}</span>
            <select
              className="quiet-select"
              value={draft.facilitatorPersonId ?? ""}
              onChange={(event) => set("facilitatorPersonId", event.target.value || null)}
            >
              <option value="">{t(($) => p($).fields.noFacilitator)}</option>
              {people.map((person) => (
                <option key={person.id} value={person.id}>
                  {getPersonDisplayName(person)}
                </option>
              ))}
            </select>
          </label>
          <div className="sx-field pm-wide">
            <span className="sx-field-label">{t(($) => p($).fields.participants)}</span>
            <AssigneePicker
              people={people}
              teams={teams}
              value={draft.participantIds}
              onChange={(ids) => set("participantIds", ids)}
              label={t(($) => p($).fields.participants)}
            />
          </div>
        </div>
        <label className="sx-field">
          <span className="sx-field-label">{t(($) => p($).fields.guests)}</span>
          <span className="sx-hint">{t(($) => p($).fields.guestsHint)}</span>
          <input className="sx-input" dir="auto" value={draft.guests} onChange={(event) => set("guests", event.target.value)} />
        </label>
        <label className="sx-field">
          <span className="sx-field-label">{t(($) => p($).fields.affected)}</span>
          <span className="sx-hint">{t(($) => p($).fields.affectedHint)}</span>
          <input className="sx-input" dir="auto" value={draft.affected} onChange={(event) => set("affected", event.target.value)} />
        </label>
        <section className="pm-window" aria-labelledby="pm-window-title">
          <h4 id="pm-window-title">{t(($) => p($).fields.window)}</h4>
          <div className="sx-field-grid pm-window-times">
            {timeField("startedAt")}
            {timeField("detectedAt")}
            {timeField("resolvedAt")}
          </div>
          {window_.outOfOrder ? (
            <p className="sx-msg is-error" role="alert">
              <AlertCircleIcon size={15} />
              <span>{t(($) => p($).fields.outOfOrder)}</span>
            </p>
          ) : (
            <dl className="pm-window-stats">
              {stat(t(($) => p($).fields.toDetect), window_.toDetect)}
              {stat(t(($) => p($).fields.toResolve), window_.toResolve)}
              {stat(t(($) => p($).fields.duration), window_.duration)}
            </dl>
          )}
        </section>
      </>
    ),
    happened: (
      <>
        {textSection("summary", 3)}
        {textSection("impact")}
        {textSection("issues")}
        <section className="pm-list" aria-labelledby="pm-timeline-title">
          <div className="lb-section-head">
            <div>
              <h4 id="pm-timeline-title">{t(($) => p($).timeline.title)}</h4>
              <p>{t(($) => p($).timeline.desc)}</p>
            </div>
            {draft.timeline.length > 1 && (
              <button type="button" className="sx-btn is-sm" onClick={() => set("timeline", orderedTimeline(draft.timeline))}>
                {t(($) => p($).timeline.sort)}
              </button>
            )}
          </div>
          {draft.timeline.length === 0 && <p className="muted">{t(($) => p($).timeline.empty)}</p>}
          <ol className="pm-rows">
            {draft.timeline.map((entry, index) => (
              <li key={index} className="pm-row pm-timeline-row">
                <DatePicker
                  mode="datetime"
                  compact
                  clearable
                  value={toLocal(entry.at)}
                  onChange={(value) =>
                    set("timeline", draft.timeline.map((row, at) => (at === index ? { ...row, at: fromLocal(value) } : row)))
                  }
                  ariaLabel={t(($) => p($).timeline.at)}
                />
                <input
                  className="sx-input"
                  dir="auto"
                  value={entry.text}
                  placeholder={t(($) => p($).timeline.textPlaceholder)}
                  aria-label={t(($) => p($).timeline.text)}
                  onChange={(event) =>
                    set("timeline", draft.timeline.map((row, at) => (at === index ? { ...row, text: event.target.value } : row)))
                  }
                />
                <button
                  type="button"
                  className="tm-icon-btn"
                  aria-label={t(($) => p($).timeline.remove)}
                  title={t(($) => p($).timeline.remove)}
                  onClick={() => set("timeline", draft.timeline.filter((_, at) => at !== index))}
                >
                  <XIcon size={14} />
                </button>
              </li>
            ))}
          </ol>
          <button type="button" className="sx-btn is-sm pm-add" onClick={() => set("timeline", [...draft.timeline, { at: null, text: "" }])}>
            <PlusIcon size={14} />
            <span>{t(($) => p($).timeline.add)}</span>
          </button>
        </section>
        <PostMortemScreenshots
          workspaceId={workspaceId}
          noteId={saved?.note.id ?? null}
          ensureSaved={ensureSaved}
          disabled={!canSave}
          onError={setError}
        />
      </>
    ),
    analysis: (
      <>
        {textSection("detection")}
        {textSection("response")}
        {textSection("rootCauses", 6)}
        {textSection("contributingFactors")}
      </>
    ),
    review: (
      <>
        {textSection("wentWell")}
        {textSection("wentWrong")}
        {textSection("lucky", 3)}
        {textSection("lessons", 5)}
      </>
    ),
    follow: (
      <>
        <section className="pm-list" aria-labelledby="pm-docs-title">
          <div className="lb-section-head">
            <div>
              <h4 id="pm-docs-title">{t(($) => p($).documents.title)}</h4>
              <p>{t(($) => p($).documents.desc)}</p>
            </div>
          </div>
          {draft.documents.length === 0 && <p className="muted">{t(($) => p($).documents.empty)}</p>}
          <ul className="pm-rows">
            {draft.documents.map((doc, index) => (
              <li key={index} className="pm-row pm-doc-row">
                <input
                  className="sx-input"
                  dir="auto"
                  value={doc.title}
                  placeholder={t(($) => p($).documents.name)}
                  aria-label={t(($) => p($).documents.name)}
                  onChange={(event) =>
                    set("documents", draft.documents.map((row, at) => (at === index ? { ...row, title: event.target.value } : row)))
                  }
                />
                <input
                  className="sx-input"
                  dir="ltr"
                  value={doc.url ?? ""}
                  placeholder={doc.documentId ? t(($) => p($).documents.libraryItem) : "https://"}
                  aria-label={t(($) => p($).documents.url)}
                  onChange={(event) =>
                    set("documents", draft.documents.map((row, at) => (at === index ? { ...row, url: event.target.value || null } : row)))
                  }
                />
                <button
                  type="button"
                  className="tm-icon-btn"
                  disabled={!doc.url}
                  aria-label={t(($) => p($).documents.open)}
                  title={t(($) => p($).documents.open)}
                  onClick={() => doc.url && void openExternalUrl(doc.url).catch((reason) => setError(formatCommandError(reason)))}
                >
                  <LinkIcon size={14} />
                </button>
                <button
                  type="button"
                  className="tm-icon-btn"
                  aria-label={t(($) => p($).documents.remove)}
                  title={t(($) => p($).documents.remove)}
                  onClick={() => set("documents", draft.documents.filter((_, at) => at !== index))}
                >
                  <XIcon size={14} />
                </button>
              </li>
            ))}
          </ul>
          <div className="pm-doc-actions">
            <button
              type="button"
              className="sx-btn is-sm"
              onClick={() => set("documents", [...draft.documents, { title: "", url: null, documentId: null }])}
            >
              <PlusIcon size={14} />
              <span>{t(($) => p($).documents.add)}</span>
            </button>
            <div className="tm-search pm-library">
              <SearchIcon size={15} />
              <input
                type="search"
                value={libraryQuery}
                onChange={(event) => setLibraryQuery(event.target.value)}
                placeholder={t(($) => p($).documents.librarySearch)}
                aria-label={t(($) => p($).documents.fromLibrary)}
              />
            </div>
          </div>
          {libraryResults && (
            <ul className="sx-card lb-tasks pm-library-results">
              {libraryResults.length === 0 && <li className="lb-task muted">{t(($) => p($).documents.libraryEmpty)}</li>}
              {libraryResults.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="lb-task"
                    disabled={draft.documents.some((doc) => doc.documentId === item.id)}
                    onClick={() => {
                      set("documents", [...draft.documents, { title: item.title, url: item.url, documentId: item.id }]);
                      setLibraryQuery("");
                    }}
                  >
                    <FileTextIcon size={14} className="muted" />
                    <span className="lb-task-title" dir="auto">
                      {item.title}
                    </span>
                    <PlusIcon size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <MeetingActionItems
          items={items}
          people={people}
          timezone={timezone}
          busy={busy || !canSave}
          title={itemTitle}
          owner={itemOwner}
          due={itemDue}
          onTitleChange={setItemTitle}
          onOwnerChange={setItemOwner}
          onDueChange={setItemDue}
          onAdd={addItem}
          onToggle={toggleItem}
          description={t(($) => p($).actionsDesc)}
          tasks={{ addAsTask: itemAsTask, onAddAsTaskChange: setItemAsTask, onMakeTask: makeTask, onOpenTask }}
        />
        <label className="sx-field">
          <span className="sx-field-label">{t(($) => p($).otherNotes)}</span>
          <span className="sx-hint">{t(($) => p($).otherNotesHint)}</span>
          <textarea className="sx-input pm-text" dir="auto" rows={4} value={draft.notes} onChange={(event) => set("notes", event.target.value)} />
        </label>
      </>
    ),
  };

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={requestClose}>
      <form
        className="modal-card mt-editor pm-editor"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pm-editor-title"
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={save}
      >
        <div className="modal-header">
          <div>
            <p className="eyebrow">{t(($) => p($).kind)}</p>
            <h3 id="pm-editor-title" dir="auto">
              {draft.title || t(($) => p($).untitled)}
            </h3>
          </div>
          <button type="button" className="modal-close-btn" onClick={requestClose} aria-label={t(($) => $.common.close)}>
            <XIcon size={16} />
          </button>
        </div>

        <div className="sx-tabs pm-tabs" role="tablist" aria-label={t(($) => p($).kind)}>
          {TABS.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              id={`pm-tab-${item}`}
              aria-selected={tab === item}
              aria-controls="pm-panel"
              tabIndex={tab === item ? 0 : -1}
              className={`sx-tab ${tab === item ? "is-active" : ""}`}
              onClick={() => setTab(item)}
              onKeyDown={(event) => {
                if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
                event.preventDefault();
                const rtl = document.documentElement.dir === "rtl";
                const step = (event.key === "ArrowRight") !== rtl ? 1 : -1;
                const next = TABS[(TABS.indexOf(item) + step + TABS.length) % TABS.length];
                setTab(next);
                document.getElementById(`pm-tab-${next}`)?.focus();
              }}
            >
              {t(($) => p($).tabs[item])}
              {item === "transcript" && transcribing && (
                <span className="mt-recording-dot" role="img" aria-label={t(($) => $.meetingsPage.transcript.recording)} />
              )}
            </button>
          ))}
        </div>

        {error && (
          <p className="sx-msg is-error mt-editor-error" role="alert">
            <AlertCircleIcon size={15} />
            <span>{error}</span>
          </p>
        )}

        <div className="mt-editor-body pm-body" role="tabpanel" id="pm-panel" aria-labelledby={`pm-tab-${tab}`}>
          {tab !== "transcript" && panels[tab]}
          {/* Stays mounted, so a recording goes on while the other tabs are filled in. */}
          <div hidden={tab !== "transcript"}>
            <MeetingTranscript
              workspaceId={workspaceId}
              noteId={saved?.note.id ?? null}
              ensureSaved={async () => (saved && !dirty ? saved : await persist()).note}
              onMinimize={requestClose}
              visible={tab === "transcript"}
              disabled={!canSave}
            />
            {!canSave && <p className="sx-hint">{t(($) => $.meetingsPage.transcript.topicFirst)}</p>}
          </div>
        </div>

        {draft.status === "final" && missing.length > 0 && (
          <p className="sx-msg pm-missing" role="status">
            <AlertCircleIcon size={15} />
            <span>
              {t(($) => p($).missing, {
                sections: formatList(locale, missing.map((key) => sectionLabel(t, key)), "conjunction"),
              })}
            </span>
          </p>
        )}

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
              <button
                type="button"
                className="tm-icon-btn is-danger"
                onClick={() => setConfirmDelete(true)}
                aria-label={t(($) => $.common.delete)}
                title={t(($) => $.common.delete)}
              >
                <TrashIcon size={15} />
              </button>
            ))}
          {onPreviewPdf && (
            <button type="button" className="sx-btn is-ghost" disabled={busy || !canSave} onClick={() => void openPreview()}>
              <FileTextIcon size={14} />
              <span>{t(($) => p($).preview.open)}</span>
            </button>
          )}
          <span className="mt-editor-status muted">
            {dirty ? t(($) => $.meetingsPage.editor.unsaved) : saved ? t(($) => $.meetingsPage.editor.saved) : ""}
          </span>
          <button type="button" className="sx-btn" disabled={busy} onClick={requestClose}>
            {t(($) => $.common.close)}
          </button>
          <button type="submit" className="sx-btn is-primary" disabled={busy || !canSave || (!dirty && Boolean(saved))}>
            {t(($) => $.meetingsPage.editor.save)}
          </button>
        </div>
      </form>
      {preview && (
        <PdfPreview
          title={preview.record.note.title}
          pages={preview.pages}
          error={preview.error}
          saving={savingPdf}
          onSave={() => void savePdf()}
          onClose={() => setPreview(null)}
        />
      )}
    </div>
  );
}
