import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  byFolderTitle,
  documentRef,
  factLine,
  buildFolderTree,
  folderAncestry,
  folderPathLabel,
  folderSubtreeIds,
  matchFolders,
  wrappableName,
  type FolderNode,
} from "../../lib/documents";
import { formatBytes, formatCommandError } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import {
  listFolders,
  saveFolder,
  searchDocuments,
  type DocumentFolder,
  type DocumentItem,
  type DocumentSearchInput,
  type DocumentSearchResult,
  type FolderSection,
} from "../../lib/tauri/documents";
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, ClockIcon, FolderIcon, InboxIcon, LayoutGridIcon, PaperclipIcon, PlusIcon, SearchIcon, XIcon } from "../shared/Icons";
import { DocumentArt, FolderArt } from "./DocumentArt";

/** Tiles drawn at first and added by "Show more", so a heavy folder opens fast. */
const PAGE = 60;
/** The most documents one search returns. */
const MAX_ITEMS = 500;
const SECTIONS: FolderSection[] = ["subject", "third_party"];

export type DocumentPick = { type: "item"; item: DocumentItem } | { type: "folder"; folder: DocumentFolder };
/** Where documents or folders can be put: a folder, a section's top, or no folder. */
export type FolderPlace = { type: "folder"; folderId: string } | { type: "section"; section: FolderSection } | { type: "unfiled" };
type Place = { type: "recent" } | FolderPlace;

type DocumentsProps = {
  /** Several documents and folders. */
  select: "documents";
  /** Documents and folders already attached; shown but not selectable. */
  excludeItemIds?: string[];
  excludeFolderIds?: string[];
  /** Attaches the selection. The caller closes the picker. */
  onAttach: (picks: DocumentPick[]) => void;
};

type FolderProps = {
  /** One folder: the one that is open. */
  select: "folder";
  title: string;
  hint?: string;
  confirmLabel: string;
  /** Opened at first, and not selectable again. */
  current?: FolderPlace | null;
  /** Offers "no folder" under this name. */
  noFolderLabel?: string;
  /** The top of a section can be selected, too. */
  topLevel?: boolean;
  /** A folder that is left out with everything in it. */
  without?: string;
  busy?: boolean;
  error?: string | null;
  onPick: (place: FolderPlace) => void;
};

type LibraryPickerProps = {
  workspaceId: string;
  /** All folders after one was added here, for a page that shows them. */
  onFoldersChanged?: (folders: DocumentFolder[]) => void;
  onClose: () => void;
} & (DocumentsProps | FolderProps);

const TOP = { type: "section", section: "subject" } as const;

function withoutBranch(folders: DocumentFolder[], id: string | undefined): DocumentFolder[] {
  if (!id) return folders;
  const hidden = folderSubtreeIds(id, folders);
  return folders.filter((folder) => !hidden.has(folder.id));
}

function samePlace(a: Place, b: Place): boolean {
  if (a.type === "folder" && b.type === "folder") return a.folderId === b.folderId;
  if (a.type === "section" && b.type === "section") return a.section === b.section;
  return a.type === b.type;
}

const pickKey = (pick: DocumentPick) => (pick.type === "item" ? `item-${pick.item.id}` : `folder-${pick.folder.id}`);

function searchInput(place: Place, query: string, shown: number): DocumentSearchInput {
  const limit = Math.min(shown, MAX_ITEMS);
  // A search always covers the whole library.
  if (query) return { query, limit };
  if (place.type === "folder") return { folderId: place.folderId, directOnly: true, limit };
  return place.type === "unfiled" ? { unfiled: true, limit } : { limit };
}

/**
 * The one window for selecting from the document library: browse folders or
 * search, then attach several documents and folders, or choose one folder.
 */
export function LibraryPicker(props: LibraryPickerProps) {
  const { workspaceId } = props;
  const choosing = props.select === "folder" ? props : null;
  const attaching = props.select === "documents" ? props : null;
  const excludeItemIds = attaching?.excludeItemIds ?? [];
  const excludeFolderIds = attaching?.excludeFolderIds ?? [];
  const without = choosing?.without;
  /** The title of a new folder while it is typed. */
  const [newTitle, setNewTitle] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const busy = adding || (choosing?.busy ?? false);
  const onClose = () => {
    if (!busy) props.onClose();
  };
  const onEscapeRef = useRef(onClose);
  onEscapeRef.current = newTitle === null ? onClose : () => setNewTitle(null);
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [place, setPlace] = useState<Place>(() => (choosing ? (choosing.current?.type === "folder" ? choosing.current : TOP) : { type: "recent" }));
  const startFolder = useRef(place.type === "folder" ? place.folderId : null);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [loadedFolders, setFolders] = useState<DocumentFolder[] | null>(null);
  const folders = useMemo(() => loadedFolders ?? [], [loadedFolders]);
  const [result, setResult] = useState<DocumentSearchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Branches start closed: a big library would fill the sidebar.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [picks, setPicks] = useState<Map<string, DocumentPick>>(() => new Map());

  // The browser keeps focus inside a modal dialog and gives it back on close.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    searchRef.current?.focus();
    return () => dialog?.close();
  }, []);

  // Escape closes only this window, not the task or meeting below it.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onEscapeRef.current();
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  useEffect(() => {
    if (query.trim() === debounced) return;
    const timer = window.setTimeout(() => {
      setDebounced(query.trim());
      setLimit(PAGE);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [query, debounced]);

  useEffect(() => {
    let cancelled = false;
    listFolders(workspaceId)
      .then((list) => {
        if (cancelled) return;
        const shown = withoutBranch(list, without);
        setFolders(shown);
        // Show where the current folder is; it may be gone by now.
        const chain = folderAncestry(startFolder.current, shown);
        if (chain.length > 0) setExpanded(new Set(chain.map((folder) => folder.id)));
        else if (startFolder.current) setPlace(TOP);
      })
      .catch((reason) => {
        if (cancelled) return;
        setFolders([]);
        setError(formatCommandError(reason));
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, without]);

  const foldersOnly = choosing !== null || (place.type === "section" && !debounced);
  useEffect(() => {
    if (foldersOnly) {
      setResult({ items: [], total: 0 });
      return;
    }
    let cancelled = false;
    searchDocuments(workspaceId, searchInput(place, debounced, limit))
      .then((found) => {
        if (cancelled) return;
        setResult(found);
        setError(null);
      })
      .catch((reason) => {
        if (cancelled) return;
        setResult({ items: [], total: 0 });
        setError(formatCommandError(reason));
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, place, debounced, limit, foldersOnly]);

  const tree = useMemo(() => buildFolderTree(folders), [folders]);
  const shownFolders = useMemo(() => {
    if (debounced) return matchFolders(debounced, folders);
    if (place.type === "section") return tree[place.section].map((node) => node.folder);
    if (place.type !== "folder") return [];
    return folders.filter((folder) => folder.parentId === place.folderId).sort(byFolderTitle);
  }, [folders, tree, debounced, place]);

  const items = useMemo(() => result?.items ?? [], [result]);
  const paths = useMemo(() => {
    const byFolder = new Map<string, string>();
    for (const { folderId } of items) if (folderId && !byFolder.has(folderId)) byFolder.set(folderId, folderPathLabel(folderId, folders));
    return byFolder;
  }, [items, folders]);

  function go(next: Place) {
    // Show the opened folder and its subfolders in the sidebar.
    if (next.type === "folder") {
      setExpanded((previous) => new Set([...previous, ...folderAncestry(next.folderId, folders).map((folder) => folder.id)]));
    }
    setPlace(next);
    setResult(null);
    setLimit(PAGE);
    setQuery("");
    setDebounced("");
  }

  // A new folder goes into the open one; "Recent" and "no folder" are not folders.
  const parent = place.type === "folder" || place.type === "section" ? place : TOP;

  async function addFolder(event: FormEvent) {
    event.preventDefault();
    // The form of a modal around this window is not submitted.
    event.stopPropagation();
    const title = newTitle?.trim();
    if (!title || busy) return;
    setAdding(true);
    setError(null);
    try {
      const saved = await saveFolder(workspaceId, {
        title,
        description: "",
        ...(parent.type === "folder" ? { parentId: parent.folderId } : { section: parent.section }),
      });
      setFolders(withoutBranch(saved.folders, without));
      props.onFoldersChanged?.(saved.folders);
      setNewTitle(null);
      if (attaching) {
        // Shown where it was added, and selected.
        go(parent);
        setPicks((previous) => new Map(previous).set(`folder-${saved.folder.id}`, { type: "folder", folder: saved.folder }));
      } else {
        go({ type: "folder", folderId: saved.folder.id });
      }
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setAdding(false);
    }
  }

  function toggle(pick: DocumentPick) {
    setPicks((previous) => {
      const next = new Map(previous);
      if (!next.delete(pickKey(pick))) next.set(pickKey(pick), pick);
      return next;
    });
  }

  function toggleBranch(folderId: string) {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (!next.delete(folderId)) next.add(folderId);
      return next;
    });
  }

  function renderBranch({ folder, children, depth }: FolderNode): ReactNode {
    const isOpen = expanded.has(folder.id);
    return (
      <li key={folder.id}>
        <div className="docs-finder-branch" style={{ paddingInlineStart: `${depth * 0.85}rem` }}>
          {children.length > 0 ? (
            <button
              type="button"
              className="docs-tree-toggle"
              aria-expanded={isOpen}
              aria-label={`${isOpen ? t(($) => $.documents.folders.collapse) : t(($) => $.documents.folders.expand)}: ${folder.title}`}
              onClick={() => toggleBranch(folder.id)}
            >
              {isOpen ? <ChevronDownIcon size={13} /> : <ChevronRightIcon size={13} className="docs-flip-rtl" />}
            </button>
          ) : (
            <span className="docs-tree-toggle is-spacer" aria-hidden="true" />
          )}
          {placeButton(
            { type: "folder", folderId: folder.id },
            <FolderIcon size={14} className={`docs-tree-folder-icon tone-${folder.section}`} />,
            folder.title,
          )}
        </div>
        {isOpen && children.length > 0 && <ul>{children.map(renderBranch)}</ul>}
      </li>
    );
  }

  function placeButton(target: Place, icon: ReactNode, label: string) {
    const active = !debounced && samePlace(place, target);
    return (
      <button
        type="button"
        className="docs-finder-place"
        aria-current={active ? "true" : undefined}
        title={label}
        onClick={() => go(target)}
      >
        {icon}
        <span dir="auto">{label}</span>
      </button>
    );
  }

  const sectionLabel = (section: FolderSection) =>
    section === "subject" ? t(($) => $.documents.folders.sectionSubjects) : t(($) => $.documents.folders.sectionThirdParty);
  const title = choosing ? choosing.title : t(($) => $.documents.picker.title);
  const placeholder = choosing ? t(($) => $.documents.picker.folderPlaceholder) : t(($) => $.documents.picker.placeholder);
  const attached = t(($) => $.documents.picker.attached);
  const chain = place.type === "folder" ? folderAncestry(place.folderId, folders) : [];
  const loading = foldersOnly ? loadedFolders === null : result === null;
  const shownError = choosing?.error ?? error;
  const empty = !loading && !shownError && items.length === 0 && shownFolders.length === 0;
  const emptyText = debounced
    ? t(($) => $.documents.noResults)
    : place.type === "folder"
      ? choosing
        ? t(($) => $.documents.picker.noSubfolders)
        : t(($) => $.documents.folders.emptyFolder)
      : place.type === "section"
        ? t(($) => $.documents.folders.noFolders)
        : ((place.type === "unfiled" && choosing?.noFolderLabel) || t(($) => $.documents.noResults));

  // While searching, the open folder is out of sight, so nothing is chosen.
  let chosen: { place: FolderPlace; label: string } | null = null;
  if (choosing && !debounced && !loading) {
    if (place.type === "folder" && chain.length > 0) chosen = { place, label: folderPathLabel(place.folderId, folders) };
    else if (place.type === "section" && choosing.topLevel) {
      chosen = { place, label: t(($) => $.documents.folders.topLevel, { section: sectionLabel(place.section) }) };
    } else if (place.type === "unfiled") chosen = { place, label: choosing.noFolderLabel ?? "" };
  }
  const isCurrent = Boolean(chosen && choosing?.current && samePlace(chosen.place, choosing.current));

  return createPortal(
    <dialog
      ref={dialogRef}
      className="docs-finder"
      // Said again for the app's own check for an open window.
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="docs-finder-window">
        <nav className="docs-finder-sidebar" aria-label={t(($) => $.documents.folders.navLabel)}>
          {!choosing && placeButton({ type: "recent" }, <ClockIcon size={14} />, t(($) => $.documents.folders.recent))}
          {(!choosing || choosing.noFolderLabel) &&
            placeButton({ type: "unfiled" }, <InboxIcon size={14} />, choosing?.noFolderLabel ?? t(($) => $.documents.folders.unfiled))}
          {SECTIONS.map((section) => {
            return (
              <div key={section} className="docs-finder-section">
                {placeButton({ type: "section", section }, <LayoutGridIcon size={14} />, sectionLabel(section))}
                <ul>{tree[section].map(renderBranch)}</ul>
              </div>
            );
          })}
        </nav>

        <div className="docs-finder-main">
          <header className="docs-finder-head">
            <h3>{title}</h3>
            <label className="docs-finder-search">
              <SearchIcon size={14} />
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={placeholder}
                aria-label={placeholder}
              />
            </label>
            <button type="button" className="docs-finder-add" aria-expanded={newTitle !== null} disabled={loadedFolders === null || busy} onClick={() => setNewTitle(newTitle === null ? "" : null)}>
              <PlusIcon size={14} />
              <span>{t(($) => $.documents.folders.newFolder)}</span>
            </button>
            <button type="button" className="docs-finder-close" onClick={onClose} aria-label={t(($) => $.common.closeDialog)}>
              <XIcon size={14} />
            </button>
          </header>

          {choosing?.hint && <p className="docs-finder-hint">{choosing.hint}</p>}

          {!debounced && chain.length > 0 && (
            <nav className="docs-finder-path" aria-label={t(($) => $.documents.folders.breadcrumb)}>
              {chain.map((folder, index) => (
                <span key={folder.id}>
                  {index > 0 && <ChevronRightIcon size={11} className="docs-flip-rtl" />}
                  <button
                    type="button"
                    dir="auto"
                    aria-current={index === chain.length - 1 ? "location" : undefined}
                    onClick={() => go({ type: "folder", folderId: folder.id })}
                  >
                    {folder.title}
                  </button>
                </span>
              ))}
            </nav>
          )}

          {newTitle !== null && (
            <form className="docs-finder-new" onSubmit={(event) => void addFolder(event)}>
              <FolderIcon size={15} />
              <input
                autoFocus
                dir="auto"
                value={newTitle}
                onChange={(event) => setNewTitle(event.target.value)}
                placeholder={t(($) => $.documents.folders.titleHint)}
                aria-label={t(($) => $.documents.folders.newFolder)}
              />
              <small dir="auto">
                {t(($) => $.documents.folders.createIn, {
                  place: parent.type === "folder" ? folderPathLabel(parent.folderId, folders) : sectionLabel(parent.section),
                })}
              </small>
              <button type="submit" className="sx-btn is-sm is-primary" disabled={!newTitle.trim() || busy}>
                {t(($) => $.documents.picker.addFolder)}
              </button>
            </form>
          )}

          <div className="docs-finder-body">
            {shownError && (
              <p className="docs-linked-error" role="alert">
                {shownError}
              </p>
            )}
            {loading && <p className="docs-finder-note">{t(($) => $.documents.loading)}</p>}
            {empty && (
              <p className="docs-finder-note">{emptyText}</p>
            )}
            <ul className="docs-grid" aria-label={title} aria-busy={loading}>
              {shownFolders.slice(0, limit).map((folder) => {
                const disabled = excludeFolderIds.includes(folder.id);
                const selected = picks.has(`folder-${folder.id}`);
                const selectLabel = t(($) => $.documents.picker.selectFolder, { name: folder.title });
                return (
                  <li key={`folder-${folder.id}`} className="docs-finder-cell">
                    <button
                      type="button"
                      className={`docs-tile is-folder ${selected ? "is-checked" : ""}`}
                      title={folder.description || folder.title}
                      onClick={() => go({ type: "folder", folderId: folder.id })}
                    >
                      <FolderArt tone={folder.section} filled={folder.totalCount > 0} />
                      <span className="docs-tile-title" dir="auto">
                        {wrappableName(folder.title)}
                      </span>
                      <span className="docs-tile-meta">
                        {disabled ? attached : t(($) => $.documents.folders.itemCount, { count: folder.totalCount })}
                      </span>
                    </button>
                    {attaching && (<button
                      type="button"
                      className="docs-finder-check"
                      aria-pressed={selected}
                      aria-label={selectLabel}
                      title={selectLabel}
                      disabled={disabled}
                      onClick={() => toggle({ type: "folder", folder })}
                    >
                      <CheckIcon size={12} />
                    </button>)}
                  </li>
                );
              })}
              {items.map((item) => {
                const disabled = excludeItemIds.includes(item.id);
                const selected = picks.has(`item-${item.id}`);
                const where = place.type === "recent" || debounced ? paths.get(item.folderId ?? "") : "";
                const meta = where || factLine([documentRef(item.refNo), item.sizeBytes != null && item.kind === "file" && formatBytes(item.sizeBytes)]);
                return (
                  <li key={item.id} className="docs-finder-cell">
                    <button
                      type="button"
                      className={`docs-tile ${selected ? "is-checked" : ""}`}
                      title={item.fileName ?? item.title}
                      aria-pressed={selected}
                      disabled={disabled}
                      onClick={() => toggle({ type: "item", item })}
                    >
                      <DocumentArt item={item} />
                      <span className="docs-tile-title" dir="auto">
                        {wrappableName(item.title)}
                      </span>
                      <span className="docs-tile-meta" dir="auto">
                        {disabled ? attached : meta}
                      </span>
                      <span className="docs-finder-check" aria-hidden="true">
                        <CheckIcon size={12} />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {!loading && (shownFolders.length > limit || (result !== null && result.total > items.length && items.length < MAX_ITEMS)) && (
              <button type="button" className="sx-btn is-sm docs-finder-more" onClick={() => setLimit(limit + PAGE)}>
                {t(($) => $.documents.picker.more)}
              </button>
            )}
          </div>

          {choosing && (
            <footer className="docs-finder-foot">
              <span aria-live="polite" dir="auto">
                {chosen ? chosen.label : t(($) => $.documents.picker.folderHint)}
                {isCurrent && ` (${t(($) => $.documents.folders.current)})`}
              </span>
              <button
                type="button"
                className="sx-btn is-primary"
                disabled={busy || !chosen || isCurrent}
                onClick={() => chosen && choosing.onPick(chosen.place)}
              >
                <FolderIcon size={13} />
                <span>{busy ? t(($) => $.common.saving) : choosing.confirmLabel}</span>
              </button>
            </footer>
          )}
          {attaching && <footer className="docs-finder-foot">
            <span aria-live="polite">{picks.size > 0 ? t(($) => $.documents.folders.selected, { count: picks.size }) : t(($) => $.documents.picker.hint)}</span>
            {picks.size > 0 && (
              <button type="button" className="sx-btn is-sm is-ghost" onClick={() => setPicks(new Map())}>
                {t(($) => $.documents.folders.clearSelection)}
              </button>
            )}
            <button type="button" className="sx-btn is-primary" disabled={picks.size === 0} onClick={() => attaching.onAttach([...picks.values()])}>
              <PaperclipIcon size={13} />
              <span>{t(($) => $.documents.picker.attach)}</span>
            </button>
          </footer>}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
