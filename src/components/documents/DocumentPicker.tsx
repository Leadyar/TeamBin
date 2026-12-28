import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  byFolderTitle,
  documentRef,
  factLine,
  buildFolderTree,
  folderAncestry,
  folderPathLabel,
  matchFolders,
  wrappableName,
  type FolderNode,
} from "../../lib/documents";
import { formatBytes, formatCommandError } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import {
  listFolders,
  searchDocuments,
  type DocumentFolder,
  type DocumentItem,
  type DocumentSearchInput,
  type DocumentSearchResult,
  type FolderSection,
} from "../../lib/tauri/documents";
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, ClockIcon, FolderIcon, InboxIcon, PaperclipIcon, SearchIcon, XIcon } from "../shared/Icons";
import { DocumentArt, FolderArt } from "./DocumentArt";

/** Tiles drawn at first and added by "Show more", so a heavy folder opens fast. */
const PAGE = 60;
/** The most documents one search returns. */
const MAX_ITEMS = 500;
const SECTIONS: FolderSection[] = ["subject", "third_party"];

export type DocumentPick = { type: "item"; item: DocumentItem } | { type: "folder"; folder: DocumentFolder };
type Place = { type: "recent" } | { type: "unfiled" } | { type: "folder"; folderId: string };

type DocumentPickerProps = {
  workspaceId: string;
  /** Documents and folders already attached; shown but not selectable. */
  excludeItemIds?: string[];
  excludeFolderIds?: string[];
  /** Attaches the selection. The caller closes the picker. */
  onAttach: (picks: DocumentPick[]) => void;
  onClose: () => void;
};

const pickKey = (pick: DocumentPick) => (pick.type === "item" ? `item-${pick.item.id}` : `folder-${pick.folder.id}`);

function searchInput(place: Place, query: string, shown: number): DocumentSearchInput {
  const limit = Math.min(shown, MAX_ITEMS);
  // A search always covers the whole library.
  if (query) return { query, limit };
  if (place.type === "folder") return { folderId: place.folderId, directOnly: true, limit };
  return place.type === "unfiled" ? { unfiled: true, limit } : { limit };
}

/** A window over the document library: browse folders or search, select several, attach once. */
export function DocumentPicker({ workspaceId, excludeItemIds = [], excludeFolderIds = [], onAttach, onClose }: DocumentPickerProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [place, setPlace] = useState<Place>({ type: "recent" });
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [folders, setFolders] = useState<DocumentFolder[]>([]);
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
      onClose();
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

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
      .then((list) => !cancelled && setFolders(list))
      .catch((reason) => !cancelled && setError(formatCommandError(reason)));
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  useEffect(() => {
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
  }, [workspaceId, place, debounced, limit]);

  const tree = useMemo(() => buildFolderTree(folders), [folders]);
  const shownFolders = useMemo(() => {
    if (debounced) return matchFolders(debounced, folders);
    if (place.type !== "folder") return [];
    return folders.filter((folder) => folder.parentId === place.folderId).sort(byFolderTitle);
  }, [folders, debounced, place]);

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
    const active =
      !debounced && place.type === target.type && (place.type !== "folder" || (target.type === "folder" && place.folderId === target.folderId));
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

  const title = t(($) => $.documents.picker.title);
  const placeholder = t(($) => $.documents.picker.placeholder);
  const attached = t(($) => $.documents.picker.attached);
  const chain = place.type === "folder" ? folderAncestry(place.folderId, folders) : [];
  const empty = result !== null && !error && items.length === 0 && shownFolders.length === 0;

  return createPortal(
    <dialog
      ref={dialogRef}
      className="docs-finder"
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
          {placeButton({ type: "recent" }, <ClockIcon size={14} />, t(($) => $.documents.folders.recent))}
          {placeButton({ type: "unfiled" }, <InboxIcon size={14} />, t(($) => $.documents.folders.unfiled))}
          {SECTIONS.map((section) => {
            if (tree[section].length === 0) return null;
            return (
              <div key={section} className="docs-finder-section">
                <h4>{section === "subject" ? t(($) => $.documents.folders.sectionSubjects) : t(($) => $.documents.folders.sectionThirdParty)}</h4>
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
            <button type="button" className="docs-finder-close" onClick={onClose} aria-label={t(($) => $.common.closeDialog)}>
              <XIcon size={14} />
            </button>
          </header>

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

          <div className="docs-finder-body">
            {error && (
              <p className="docs-linked-error" role="alert">
                {error}
              </p>
            )}
            {result === null && <p className="docs-finder-note">{t(($) => $.documents.loading)}</p>}
            {empty && (
              <p className="docs-finder-note">
                {place.type === "folder" && !debounced ? t(($) => $.documents.folders.emptyFolder) : t(($) => $.documents.noResults)}
              </p>
            )}
            <ul className="docs-grid" aria-label={title} aria-busy={result === null}>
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
                    <button
                      type="button"
                      className="docs-finder-check"
                      aria-pressed={selected}
                      aria-label={selectLabel}
                      title={selectLabel}
                      disabled={disabled}
                      onClick={() => toggle({ type: "folder", folder })}
                    >
                      <CheckIcon size={12} />
                    </button>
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
            {result && (shownFolders.length > limit || (result.total > items.length && items.length < MAX_ITEMS)) && (
              <button type="button" className="sx-btn is-sm docs-finder-more" onClick={() => setLimit(limit + PAGE)}>
                {t(($) => $.documents.picker.more)}
              </button>
            )}
          </div>

          <footer className="docs-finder-foot">
            <span aria-live="polite">{picks.size > 0 ? t(($) => $.documents.folders.selected, { count: picks.size }) : t(($) => $.documents.picker.hint)}</span>
            {picks.size > 0 && (
              <button type="button" className="sx-btn is-sm is-ghost" onClick={() => setPicks(new Map())}>
                {t(($) => $.documents.folders.clearSelection)}
              </button>
            )}
            <button type="button" className="sx-btn is-primary" disabled={picks.size === 0} onClick={() => onAttach([...picks.values()])}>
              <PaperclipIcon size={13} />
              <span>{t(($) => $.documents.picker.attach)}</span>
            </button>
          </footer>
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
