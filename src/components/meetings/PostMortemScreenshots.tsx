import { useCallback, useEffect, useId, useRef, useState, type DragEvent } from "react";
import {
  addMeetingAttachment,
  deleteMeetingAttachment,
  listMeetingAttachments,
  readMeetingAttachment,
  updateMeetingAttachment,
  type MeetingAttachment,
} from "../../lib/tauri/meetingAttachments";
import { formatCommandError } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { ImageOffIcon, PlusIcon, TrashIcon, XIcon } from "../shared/Icons";

type Props = {
  workspaceId: string;
  /** The saved post-mortem; null until it is first saved. */
  noteId: string | null;
  /** Saves the post-mortem if needed and returns its id. */
  ensureSaved: () => Promise<string>;
  disabled?: boolean;
  onError: (message: string) => void;
};

const imagesOf = (files: Iterable<File>) => Array.from(files).filter((file) => file.type.startsWith("image/"));

/**
 * Incident screenshots: paste, drop or choose images, give each a caption,
 * view them larger. They are stored locally and go into the PDF.
 */
export function PostMortemScreenshots({ workspaceId, noteId, ensureSaved, disabled, onError }: Props) {
  const { t } = useI18n();
  const s = ($: Parameters<Parameters<typeof t>[0]>[0]) => $.meetingsPage.postMortem.screenshots;
  const headingId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<MeetingAttachment[]>([]);
  const [sources, setSources] = useState<Record<string, string | null>>({});
  const [captions, setCaptions] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [viewing, setViewing] = useState<MeetingAttachment | null>(null);

  const load = useCallback(
    async (id: string) => {
      try {
        const list = await listMeetingAttachments(workspaceId, id);
        setItems(list);
        setCaptions(Object.fromEntries(list.map((item) => [item.id, item.caption])));
      } catch (reason) {
        onError(formatCommandError(reason));
      }
    },
    [workspaceId, onError],
  );

  useEffect(() => {
    if (noteId) void load(noteId);
  }, [noteId, load]);

  // Reads each image once; a missing file shows a placeholder.
  useEffect(() => {
    let cancelled = false;
    for (const item of items) {
      if (item.id in sources) continue;
      readMeetingAttachment(workspaceId, item.id)
        .then((content) => {
          if (!cancelled) setSources((current) => ({ ...current, [item.id]: `data:${content.mimeType};base64,${content.contentBase64}` }));
        })
        .catch(() => {
          if (!cancelled) setSources((current) => ({ ...current, [item.id]: null }));
        });
    }
    return () => {
      cancelled = true;
    };
  }, [items, sources, workspaceId]);

  async function add(files: File[]) {
    if (files.length === 0 || disabled) return;
    setAdding(true);
    try {
      const id = await ensureSaved();
      for (const file of files) await addMeetingAttachment(workspaceId, id, file);
      await load(id);
    } catch (reason) {
      onError(formatCommandError(reason));
    } finally {
      setAdding(false);
    }
  }

  async function saveCaption(item: MeetingAttachment) {
    const caption = (captions[item.id] ?? "").trim();
    if (caption === item.caption) return;
    try {
      const saved = await updateMeetingAttachment(workspaceId, item.id, caption);
      setItems((current) => current.map((row) => (row.id === saved.id ? saved : row)));
    } catch (reason) {
      onError(formatCommandError(reason));
    }
  }

  async function remove(item: MeetingAttachment) {
    try {
      await deleteMeetingAttachment(workspaceId, item.id);
      setItems((current) => current.filter((row) => row.id !== item.id));
    } catch (reason) {
      onError(formatCommandError(reason));
    }
  }

  // A pasted image goes in from anywhere in the open editor; pasted text is
  // left alone for the field being edited.
  const addRef = useRef(add);
  addRef.current = add;
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const files = imagesOf(event.clipboardData?.files ?? []);
      if (files.length === 0) return;
      event.preventDefault();
      void addRef.current(files);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    void add(imagesOf(event.dataTransfer.files));
  };

  return (
    <section
      className={`pm-list pm-shots ${dragging ? "is-dragging" : ""}`}
      aria-labelledby={headingId}
      onDragOver={(event) => {
        if (!Array.from(event.dataTransfer.types).includes("Files")) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={onDrop}
    >
      <div className="lb-section-head">
        <div>
          <h4 id={headingId}>{t(($) => s($).title)}</h4>
          <p>{t(($) => s($).desc)}</p>
        </div>
        <button type="button" className="sx-btn is-sm" disabled={disabled || adding} onClick={() => inputRef.current?.click()}>
          <PlusIcon size={14} />
          <span>{adding ? t(($) => s($).adding) : t(($) => s($).add)}</span>
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(event) => {
            void add(imagesOf(event.target.files ?? []));
            event.target.value = "";
          }}
        />
      </div>

      {dragging && <p className="pm-shots-drop">{t(($) => s($).drop)}</p>}
      {!dragging && items.length === 0 && (
        <button type="button" className="pm-shots-empty" disabled={disabled || adding} onClick={() => inputRef.current?.click()}>
          {t(($) => s($).empty)}
        </button>
      )}

      {items.length > 0 && (
        <ul className="pm-shots-grid">
          {items.map((item) => {
            const src = sources[item.id];
            return (
              <li key={item.id} className="pm-shot">
                <button
                  type="button"
                  className="pm-shot-image"
                  onClick={() => src && setViewing(item)}
                  disabled={!src}
                  aria-label={`${t(($) => s($).open)}: ${item.caption || item.originalName}`}
                  title={src === null ? t(($) => s($).missing) : t(($) => s($).open)}
                >
                  {src ? (
                    <img src={src} alt={item.caption || item.originalName} />
                  ) : src === null ? (
                    <ImageOffIcon size={20} />
                  ) : null}
                </button>
                <div className="pm-shot-foot">
                  <input
                    className="sx-input"
                    dir="auto"
                    value={captions[item.id] ?? ""}
                    placeholder={t(($) => s($).captionPlaceholder)}
                    aria-label={t(($) => s($).caption)}
                    onChange={(event) => setCaptions((current) => ({ ...current, [item.id]: event.target.value }))}
                    onBlur={() => void saveCaption(item)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        (event.target as HTMLInputElement).blur();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="tm-icon-btn is-danger"
                    aria-label={t(($) => s($).remove)}
                    title={t(($) => s($).remove)}
                    onClick={() => void remove(item)}
                  >
                    <TrashIcon size={14} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {viewing && sources[viewing.id] && (
        <div className="modal-backdrop pm-viewer" role="presentation" onMouseDown={() => setViewing(null)}>
          <figure
            className="pm-viewer-card"
            role="dialog"
            aria-modal="true"
            aria-label={viewing.caption || viewing.originalName}
            onMouseDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.key === "Escape" && setViewing(null)}
          >
            <button type="button" className="modal-close-btn" autoFocus onClick={() => setViewing(null)} aria-label={t(($) => s($).close)}>
              <XIcon size={16} />
            </button>
            <img src={sources[viewing.id]!} alt={viewing.caption || viewing.originalName} />
            {viewing.caption && <figcaption dir="auto">{viewing.caption}</figcaption>}
          </figure>
        </div>
      )}
    </section>
  );
}
