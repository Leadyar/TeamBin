import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import {
  byFolderTitle,
  documentRef,
  factLine,
  folderAncestry,
  folderPathLabel,
  folderSubtreeIds,
  hasFilters,
  matchFolders,
  NO_FILTERS,
  subtreeCounts,
  wrappableName,
  type LibraryFilters,
  type LibraryLocation,
  isMarkdownFile,
} from "../../lib/documents";
import { DROP_TARGET_ATTR, dropTargetKey, importDestination, parseDropTarget, type DragPayload, type DropTarget } from "../../lib/documentsDrag";
import { formatBytes, formatCommandError, isMacPlatform } from "../../lib/format";
import { intlLocale, useI18n } from "../../lib/i18n";
import {
  copyArchive,
  copyFolder,
  copyItems,
  getDocumentFacets,
  listArchive,
  listDocumentTags,
  listFolderLinks,
  moveItems,
  openDocumentFile,
  openLibraryFolder,
  saveFolder,
  searchDocuments,
  type ArchiveEntry,
  type DocumentCategory,
  type DocumentFacets,
  type DocumentFolder,
  type DocumentItem,
  type DocumentKind,
  type DocumentLink,
  type DocumentSearchInput,
  type FolderSection,
} from "../../lib/tauri/documents";
import {
  ChevronRightIcon,
  CopyIcon,
  EditIcon,
  ExternalLinkIcon,
  EyeIcon,
  FolderIcon,
  FolderPlusIcon,
  LayoutGridIcon,
  ListIcon,
  Maximize2Icon,
  TrashIcon,
  XIcon,
} from "../shared/Icons";
import { ARCHIVE_SOURCES, ArchivePane, archiveItemShape, archiveSourceLabel } from "./ArchivePreview";
import { DocumentArt, FolderArt } from "./DocumentArt";
import { DocumentsMenu, type MenuEntry, type MenuState } from "./DocumentsMenu";
import { DocumentUsage, type OpenableTarget } from "./DocumentUsage";
import { QuickLook, type QuickLookTarget } from "./QuickLook";
import { categoryLabel, FileTypeIcon, kindLabel } from "./documentLabels";
import { DocumentPreviewPane } from "./DocumentPreviewPane";
import { DocumentRow } from "./DocumentRow";
import { DocumentsTree, type TreeCounts } from "./DocumentsTree";
import { FolderModal, type FolderModalTarget } from "./FolderModal";
import { LibraryPicker } from "./LibraryPicker";
import { LibrarySearch, type FilterGroup } from "./LibrarySearch";
import { OrganizeFields } from "./OrganizeFields";
import { useDocumentDrag, useFileDrop } from "./useDocumentDrag";

const PAGE_SIZE = 50;
const VIEW_KEY = "teambin.documents.layout";
/** Folders and app files shown above and below document results. */
const SIDE_RESULTS = 8;

type ViewMode = "list" | "grid";

type DocumentsLibraryTabProps = {
  workspaceId: string;
  workspaceTimezone: string;
  categories: DocumentCategory[];
  folders: DocumentFolder[];
  totalCount: number;
  revision: number;
  /** Folder and placement changes are paused while the AI assistant runs. */
  locked: boolean;
  location: LibraryLocation;
  /** Category filter to start with, when opened from the category list. */
  initialCategoryId?: string;
  onLocationChange: (location: LibraryLocation) => void;
  onOpen: (id: string) => void;
  onEditMarkdown: (id: string) => void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
  /** Opens a task, meeting, or person a document is linked to. */
  onOpenTarget?: (type: OpenableTarget, id: string) => void;
  /** Folders changed; `relocationFailures` library copies could not be moved yet. */
  onFoldersChanged: (folders: DocumentFolder[] | null, relocationFailures: number) => void;
  /** Files or folders dropped from the computer, to copy into the library. */
  onImport: (paths: string[], destination: { folderId: string | null; section: FolderSection | null }) => void;
  /** Categories or tags changed. */
  onChanged: () => void;
};

function readView(): ViewMode {
  try {
    return window.localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
}

/** Files, or records of the app archive, waiting for a target folder. */
type Placing = { mode: "move" | "copy"; ids: string[]; entries: ArchiveEntry[]; from: string | null };

/** Selection key of an archive record; document ids never contain a colon. */
const entryKey = (entry: { source: string; id: string }) => `${entry.source}:${entry.id}`;

/** The library as a file manager: folder tree, browsing and search, and a preview pane. */
export function DocumentsLibraryTab({
  workspaceId,
  workspaceTimezone,
  categories,
  folders,
  totalCount,
  revision,
  locked,
  location,
  initialCategoryId = "",
  onLocationChange,
  onOpen,
  onEditMarkdown,
  onError,
  onNotice,
  onOpenTarget,
  onFoldersChanged,
  onImport,
  onChanged,
}: DocumentsLibraryTabProps) {
  const { locale, t } = useI18n();
  const numFmt = useMemo(() => new Intl.NumberFormat(intlLocale(locale)), [locale]);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [filters, setFilters] = useState<LibraryFilters>(() => ({ ...NO_FILTERS, categoryId: initialCategoryId }));
  const [facets, setFacets] = useState<DocumentFacets | null>(null);
  // The same without the typed text: a category's name finds the category even
  // when no document contains that word.
  const [untypedFacets, setUntypedFacets] = useState<DocumentFacets | null>(null);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [items, setItems] = useState<DocumentItem[]>([]);
  const [total, setTotal] = useState(0);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState<ViewMode>(readView);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const [folderModal, setFolderModal] = useState<FolderModalTarget | null>(null);
  const [placing, setPlacing] = useState<Placing | null>(null);
  const [moveBusy, setMoveBusy] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [archive, setArchive] = useState<ArchiveEntry[]>([]);
  const [folderLinks, setFolderLinks] = useState<{ folderId: string; links: DocumentLink[] } | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [quickKey, setQuickKey] = useState<string | null>(null);
  const lastPicked = useRef<string | null>(null);

  const byCategory = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);
  const currentFolder = location.type === "folder" ? (folderById.get(location.folderId) ?? null) : null;
  const filtered = hasFilters(filters);
  const searching = debouncedQuery.trim() !== "" || filtered;
  const inArchive = location.type === "archive";
  // Filters describe library documents only, so they hide app files.
  const withArchive = inArchive || (location.type === "all" && searching && !filtered);
  // Direct contents of a folder when browsing; its whole subtree when searching.
  const browsingFolder = currentFolder !== null && !searching;

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), 180);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    setLimit(PAGE_SIZE);
    setChecked(new Set());
  }, [debouncedQuery, filters, location]);

  useEffect(() => {
    try {
      window.localStorage.setItem(VIEW_KEY, view);
    } catch {
      // The choice still applies for this session.
    }
  }, [view]);

  // A folder that disappeared (deleted elsewhere) sends the view back home.
  useEffect(() => {
    if (location.type === "folder" && folders.length > 0 && !folderById.has(location.folderId)) onLocationChange({ type: "all" });
  }, [location, folders, folderById, onLocationChange]);

  /** Filters and place, without the typed text. */
  const untyped = useMemo<DocumentSearchInput>(
    () => ({
      categoryId: filters.categoryId || undefined,
      kind: filters.kind,
      extension: filters.extension || undefined,
      tags: filters.tags,
      needsReview: filters.needsReview || undefined,
      folderId: location.type === "folder" ? location.folderId : undefined,
      section: location.type === "section" ? location.section : undefined,
      unfiled: location.type === "unfiled",
    }),
    [filters, location],
  );
  /** The search as the backend takes it; the tree and the filter list count the same one. */
  const search = useMemo<DocumentSearchInput>(() => ({ ...untyped, query: debouncedQuery.trim() }), [untyped, debouncedQuery]);

  useEffect(() => {
    if (inArchive || (location.type === "section" && !searching)) {
      setItems([]);
      setTotal(0);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    searchDocuments(workspaceId, { ...search, limit, directOnly: browsingFolder })
      .then((result) => {
        if (cancelled) return;
        setItems(result.items);
        setTotal(result.total);
      })
      .catch((reason) => !cancelled && onError(formatCommandError(reason)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, search, limit, revision, location, inArchive, browsingFolder, searching, onError]);

  useEffect(() => {
    let cancelled = false;
    getDocumentFacets(workspaceId, search)
      .then((next) => !cancelled && setFacets(next))
      .catch((reason) => !cancelled && onError(formatCommandError(reason)));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, search, revision, onError]);

  useEffect(() => {
    let cancelled = false;
    getDocumentFacets(workspaceId, untyped)
      .then((next) => !cancelled && setUntypedFacets(next))
      .catch((reason) => !cancelled && onError(formatCommandError(reason)));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, untyped, revision, onError]);

  useEffect(() => {
    if (!withArchive) {
      setArchive([]);
      return;
    }
    let cancelled = false;
    listArchive(workspaceId, debouncedQuery.trim())
      .then((entries) => !cancelled && setArchive(entries))
      .catch((reason) => !cancelled && onError(formatCommandError(reason)));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, debouncedQuery, withArchive, revision, onError]);

  const currentFolderId = currentFolder?.id ?? null;
  useEffect(() => {
    if (!currentFolderId) return;
    let cancelled = false;
    listFolderLinks(workspaceId, currentFolderId)
      .then((links) => !cancelled && setFolderLinks({ folderId: currentFolderId, links }))
      .catch((reason) => !cancelled && onError(formatCommandError(reason)));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, currentFolderId, revision, onError]);

  useEffect(() => {
    listDocumentTags(workspaceId)
      .then((tags) => setAllTags(tags.map((entry) => entry.tag)))
      .catch(() => setAllTags([]));
  }, [workspaceId, revision]);

  const subfolders = useMemo(() => {
    if (searching) {
      if (filtered || location.type === "unfiled" || inArchive) return [];
      const inside = location.type === "folder" ? folderSubtreeIds(location.folderId, folders) : null;
      return matchFolders(debouncedQuery, folders)
        .filter((f) => (location.type === "section" ? f.section === location.section : !inside || (inside.has(f.id) && f.id !== currentFolderId)))
        .slice(0, SIDE_RESULTS);
    }
    const roots = (section: FolderSection) => folders.filter((f) => f.parentId === null && f.section === section).sort(byFolderTitle);
    if (location.type === "all") return [...roots("subject"), ...roots("third_party")];
    if (location.type === "section") return roots(location.section);
    if (location.type === "folder") return folders.filter((f) => f.parentId === location.folderId).sort(byFolderTitle);
    return [];
  }, [folders, location, searching, debouncedQuery, filtered, inArchive, currentFolderId]);

  const entries = useMemo(() => {
    if (location.type === "archive") return location.source ? archive.filter((entry) => entry.source === location.source) : archive;
    return searching ? archive.slice(0, SIDE_RESULTS) : [];
  }, [archive, location, searching]);

  /** Everything that can be selected, in the order it is shown. */
  const order = useMemo(() => [...items.map((item) => item.id), ...entries.map(entryKey)], [items, entries]);

  /** The search stays on when another part of the tree is opened, so it can be narrowed there. */
  const navigate = useCallback(
    (next: LibraryLocation) => {
      setSelectedId(null);
      if (next.type === "archive") setFilters(NO_FILTERS);
      onLocationChange(next);
    },
    [onLocationChange],
  );

  function clearSearch() {
    setQuery("");
    setDebouncedQuery("");
    setFilters(NO_FILTERS);
  }

  function pickFilter(id: string) {
    const [group, ...parts] = id.split(":");
    const value = parts.join(":");
    if (group === "source") onLocationChange({ type: "archive", source: value as ArchiveEntry["source"] });
    else if (group === "category") setFilters((now) => ({ ...now, categoryId: value }));
    else if (group === "tag") setFilters((now) => ({ ...now, tags: [...now.tags.filter((tag) => tag !== value), value] }));
    else if (group === "kind") setFilters((now) => ({ ...now, kind: value as DocumentKind }));
    else if (group === "ext") setFilters((now) => ({ ...now, extension: value }));
    else setFilters((now) => ({ ...now, needsReview: true }));
  }

  function removeFilter(id: string) {
    const [group, ...parts] = id.split(":");
    const value = parts.join(":");
    if (group === "source") onLocationChange({ type: "archive" });
    else if (group === "category") setFilters((now) => ({ ...now, categoryId: "" }));
    else if (group === "tag") setFilters((now) => ({ ...now, tags: now.tags.filter((tag) => tag !== value) }));
    else if (group === "kind") setFilters((now) => ({ ...now, kind: "" }));
    else if (group === "ext") setFilters((now) => ({ ...now, extension: "" }));
    else setFilters((now) => ({ ...now, needsReview: false }));
  }

  const nameOfCategory = (id: string) => {
    const category = byCategory.get(id);
    return category ? categoryLabel(t, category) : "";
  };
  const tokens: { id: string; label: string }[] = [];
  if (location.type === "archive" && location.source) tokens.push({ id: `source:${location.source}`, label: archiveSourceLabel(t, location.source) });
  if (filters.categoryId) tokens.push({ id: `category:${filters.categoryId}`, label: nameOfCategory(filters.categoryId) });
  for (const tag of filters.tags) tokens.push({ id: `tag:${tag}`, label: `#${tag}` });
  if (filters.kind) tokens.push({ id: `kind:${filters.kind}`, label: kindLabel(t, filters.kind) });
  if (filters.extension) tokens.push({ id: `ext:${filters.extension}`, label: filters.extension.toUpperCase() });
  if (filters.needsReview) tokens.push({ id: "review", label: t(($) => $.documents.needsReview) });

  function filterGroups(from: DocumentFacets | null): FilterGroup[] {
    if (location.type === "archive") {
      const options = ARCHIVE_SOURCES.map((source) => ({ id: `source:${source}`, label: archiveSourceLabel(t, source), count: archive.filter((entry) => entry.source === source).length }));
      return [{ id: "source", label: t(($) => $.documents.search.source), options: location.source ? [] : options.filter((option) => option.count > 0) }];
    }
    if (!from) return [];
    // A document has one category and one type, so a chosen one leaves nothing to add.
    return [
      {
        id: "category",
        label: t(($) => $.documents.detail.category),
        options: filters.categoryId ? [] : from.categories.map(({ id, count }) => ({ id: `category:${id}`, label: nameOfCategory(id), count })),
      },
      {
        id: "tag",
        label: t(($) => $.documents.detail.tags),
        options: from.tags.filter(({ id }) => !filters.tags.includes(id)).map(({ id, count }) => ({ id: `tag:${id}`, label: `#${id}`, count })),
      },
      {
        id: "type",
        label: t(($) => $.documents.detail.type),
        options: [
          ...(filters.kind || filters.extension ? [] : from.kinds.map(({ id, count }) => ({ id: `kind:${id}`, label: kindLabel(t, id), count }))),
          ...(filters.extension ? [] : from.extensions.map(({ id, count }) => ({ id: `ext:${id}`, label: id.toUpperCase(), count }))),
        ],
      },
      {
        id: "status",
        label: t(($) => $.documents.detail.status),
        options: filters.needsReview || from.needsReview === 0 ? [] : [{ id: "review", label: t(($) => $.documents.needsReview), count: from.needsReview }],
      },
    ];
  }

  const treeCounts = useMemo<TreeCounts>(
    () => ({
      total: facets?.total ?? totalCount,
      unfiled: facets?.unfiled ?? 0,
      folders: subtreeCounts(facets?.folders ?? [], folders),
    }),
    [facets, folders, totalCount],
  );

  const sectionLabel = (section: FolderSection) =>
    section === "subject" ? t(($) => $.documents.folders.sectionSubjects) : t(($) => $.documents.folders.sectionThirdParty);

  // Breadcrumb: All documents › Section › Vendor › Service.
  const crumbs: { label: string; to: LibraryLocation | null }[] = [{ label: t(($) => $.documents.allDocuments), to: location.type === "all" ? null : { type: "all" } }];
  if (location.type === "section") crumbs.push({ label: sectionLabel(location.section), to: null });
  if (location.type === "unfiled") crumbs.push({ label: t(($) => $.documents.folders.unfiled), to: null });
  if (location.type === "archive") crumbs.push({ label: t(($) => $.documents.archive.title), to: null });
  if (location.type === "folder") {
    const chain = folderAncestry(location.folderId, folders);
    if (chain[0]) crumbs.push({ label: sectionLabel(chain[0].section), to: { type: "section", section: chain[0].section } });
    chain.forEach((folder, index) => crumbs.push({ label: folder.title, to: index === chain.length - 1 ? null : { type: "folder", folderId: folder.id } }));
  }

  const scopeName = location.type === "all" ? null : crumbs[crumbs.length - 1].label;
  const placeholder = scopeName ? t(($) => $.documents.folders.searchIn, { name: scopeName }) : t(($) => $.documents.searchPlaceholder);

  /** Plain click selects one; Cmd/Ctrl adds or removes; Shift extends from the last one. */
  function select(key: string, event?: MouseEvent) {
    if (event?.shiftKey && lastPicked.current && order.includes(lastPicked.current)) {
      const [from, to] = [order.indexOf(lastPicked.current), order.indexOf(key)].sort((a, b) => a - b);
      setChecked((previous) => new Set([...previous, ...order.slice(from, to + 1)]));
      return;
    }
    const last = lastPicked.current;
    lastPicked.current = key;
    if (event && (event.metaKey || event.ctrlKey)) {
      setChecked((previous) => {
        const next = new Set(previous);
        // The document already open in the pane joins the selection.
        if (next.size === 0 && last && last === selectedId && last !== key) next.add(last);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
      return;
    }
    setChecked(new Set());
    setSelectedId(key);
  }

  /** The checked selection when `key` is part of it, otherwise just `key`. */
  const groupOf = (key: string) => (checked.has(key) ? order.filter((entry) => checked.has(entry)) : [key]);
  const idsIn = (keys: string[]) => keys.filter((key) => !key.includes(":"));
  const entriesIn = (keys: string[]) => {
    const wanted = new Set(keys);
    return entries.filter((entry) => wanted.has(entryKey(entry)));
  };

  function reportCopy(result: { copied: number; existing?: number; failed: number }) {
    const parts: string[] = [t(($) => $.documents.copyResult.copied, { count: result.copied })];
    if (result.existing) parts.push(t(($) => $.documents.importResult.duplicates, { count: result.existing }));
    if (result.failed) parts.push(t(($) => $.documents.importResult.failed, { count: result.failed }));
    onNotice(parts.join(" · "));
  }

  /** Moves or copies documents and app files into a folder (null: the category layout). */
  async function place(mode: "move" | "copy", ids: string[], records: { source: ArchiveEntry["source"]; id: string }[], folderId: string | null) {
    let failures = 0;
    const counts = { copied: 0, existing: 0, failed: 0 };
    if (ids.length > 0 && mode === "move") {
      failures = (await moveItems(workspaceId, ids, folderId)).relocationFailures;
      onNotice(t(($) => $.documents.copyResult.moved, { count: ids.length }));
    } else if (ids.length > 0) {
      const result = await copyItems(workspaceId, ids, folderId);
      counts.copied += result.copied;
      counts.failed += result.failed;
    }
    if (records.length > 0) {
      const result = await copyArchive(workspaceId, records, folderId);
      counts.copied += result.copied;
      counts.existing += result.existing;
      counts.failed += result.failed;
    }
    if (mode === "copy" || records.length > 0) reportCopy(counts);
    setChecked(new Set());
    onFoldersChanged(null, failures);
  }

  async function placeIn(folderId: string | null) {
    if (!placing) return;
    setMoveBusy(true);
    setMoveError(null);
    try {
      await place(placing.mode, placing.ids, placing.entries, folderId);
      setPlacing(null);
    } catch (reason) {
      setMoveError(formatCommandError(reason));
    } finally {
      setMoveBusy(false);
    }
  }

  async function copyFolderTo(id: string, destination: { parentId: string } | { section: FolderSection }) {
    try {
      const result = await copyFolder(workspaceId, id, destination);
      reportCopy(result);
      onFoldersChanged(null, 0);
    } catch (reason) {
      onError(formatCommandError(reason));
    }
  }

  async function dropInside(payload: DragPayload, target: DropTarget, copy: boolean) {
    try {
      if (payload.kind !== "folder") {
        if (target.kind !== "folder") return;
        if (payload.kind === "archive") await place("copy", [], payload.entries, target.id);
        else await place(copy ? "copy" : "move", payload.ids, [], target.id);
        return;
      }
      const folder = folderById.get(payload.id);
      if (!folder) return;
      if (copy) {
        await copyFolderTo(folder.id, target.kind === "folder" ? { parentId: target.id } : { section: target.section });
        return;
      }
      const result = await saveFolder(
        workspaceId,
        target.kind === "folder" ? { id: folder.id, title: folder.title, parentId: target.id } : { id: folder.id, title: folder.title, section: target.section },
      );
      onFoldersChanged(result.folders, result.relocationFailures);
    } catch (reason) {
      onError(formatCommandError(reason));
    }
  }

  const drag = useDocumentDrag({
    enabled: !locked,
    folders,
    label: (payload, copy) => {
      if (payload.kind === "folder") {
        const name = folderById.get(payload.id)?.title ?? t(($) => $.documents.drag.folder);
        return copy ? t(($) => $.documents.drag.copyFolder, { name }) : name;
      }
      const count = payload.kind === "items" ? payload.ids.length : payload.entries.length;
      return copy ? t(($) => $.documents.drag.copyDocuments, { count }) : t(($) => $.documents.drag.documents, { count });
    },
    onDrop: (payload, target, copy) => void dropInside(payload, target, copy),
  });

  const rootRef = useRef<HTMLElement>(null);
  const fileDrop = useFileDrop({
    enabled: true,
    containerRef: rootRef,
    onDrop: (paths, target) => onImport(paths, importDestination(target, location)),
  });

  /** Highlighted drop target: of an in-app drag, or of files dragged in from the computer. */
  const dropKey = drag.overKey ?? fileDrop.overKey;
  const dropProps = (target: DropTarget) => {
    const key = dropTargetKey(target);
    return { [DROP_TARGET_ATTR]: key, "data-drop-active": dropKey === key ? "true" : undefined };
  };

  function itemsPayload(item: DocumentItem): DragPayload {
    const ids = idsIn(groupOf(item.id));
    const folderOf = new Map(items.map((entry) => [entry.id, entry.folderId]));
    return { kind: "items", ids, folderIds: ids.map((id) => folderOf.get(id) ?? null) };
  }

  function archivePayload(entry: ArchiveEntry): DragPayload {
    return { kind: "archive", entries: entriesIn(groupOf(entryKey(entry))).map(({ source, id }) => ({ source, id })) };
  }

  function isDragged(key: string): boolean {
    const payload = drag.dragging;
    if (!payload) return false;
    if (payload.kind === "folder") return payload.id === key;
    return payload.kind === "items" ? payload.ids.includes(key) : payload.entries.some((entry) => entryKey(entry) === key);
  }

  function openMenu(event: MouseEvent, label: string, list: MenuEntry[]) {
    event.preventDefault();
    // Opened from the keyboard, the event has no pointer position.
    const box = event.currentTarget.getBoundingClientRect();
    const fromPointer = event.clientX !== 0 || event.clientY !== 0;
    setMenu({ x: fromPointer ? event.clientX : box.left + 24, y: fromPointer ? event.clientY : box.top + 24, label, entries: list });
  }
  const closeMenu = useCallback(() => setMenu(null), []);

  function documentMenu(event: MouseEvent, item: DocumentItem) {
    const keys = groupOf(item.id);
    const start = (mode: Placing["mode"]) => setPlacing({ mode, ids: idsIn(keys), entries: mode === "copy" ? entriesIn(keys) : [], from: keys.length === 1 ? item.folderId : null });
    openMenu(event, item.title, [
      { id: "look", label: t(($) => $.documents.quickLook.open), icon: <EyeIcon size={14} />, hint: t(($) => $.documents.quickLook.key), onSelect: () => setQuickKey(item.id) },
      { id: "details", label: t(($) => $.documents.folders.details), icon: <Maximize2Icon size={14} />, hint: "↵", onSelect: () => onOpen(item.id) },
      ...(isMarkdownFile(item) && item.libraryPath
        ? [{ id: "edit", label: t(($) => $.common.edit), icon: <EditIcon size={14} />, onSelect: () => onEditMarkdown(item.id) }]
        : []),
      {
        id: "reference",
        label: t(($) => $.documents.reference.copyNamed, { reference: documentRef(item.refNo) }),
        icon: <CopyIcon size={14} />,
        onSelect: () => void navigator.clipboard.writeText(documentRef(item.refNo)).catch((reason) => onError(formatCommandError(reason))),
      },
      "separator",
      { id: "move", label: t(($) => $.documents.folders.move), icon: <FolderIcon size={14} />, disabled: locked, onSelect: () => start("move") },
      { id: "copy", label: t(($) => $.documents.folders.copyTo), icon: <CopyIcon size={14} />, disabled: locked, onSelect: () => start("copy") },
      ...(item.libraryPath
        ? [
            {
              id: "reveal",
              label: t(($) => $.documents.detail.reveal),
              icon: <ExternalLinkIcon size={14} />,
              onSelect: () => void openDocumentFile(workspaceId, item.id, true).catch((reason) => onError(formatCommandError(reason))),
            },
          ]
        : []),
    ]);
  }

  function entryMenu(event: MouseEvent, entry: ArchiveEntry) {
    const key = entryKey(entry);
    const { itemId } = entry;
    openMenu(event, entry.title, [
      { id: "look", label: t(($) => $.documents.quickLook.open), icon: <EyeIcon size={14} />, hint: t(($) => $.documents.quickLook.key), onSelect: () => setQuickKey(key) },
      ...(itemId ? [{ id: "details", label: t(($) => $.documents.archive.openCopy), icon: <Maximize2Icon size={14} />, onSelect: () => onOpen(itemId) }] : []),
      { id: "copy", label: t(($) => $.documents.archive.copy), icon: <CopyIcon size={14} />, disabled: locked, onSelect: () => setPlacing({ mode: "copy", ids: [], entries: entriesIn(groupOf(key)), from: null }) },
    ]);
  }

  function openOnComputer(place: { folderId: string | null; section: FolderSection | null }): MenuEntry {
    return {
      id: "computer",
      label: isMacPlatform() ? t(($) => $.documents.folders.openInFinder) : t(($) => $.documents.folders.openInFileManager),
      icon: <ExternalLinkIcon size={14} />,
      onSelect: () => void openLibraryFolder(workspaceId, place).catch((reason) => onError(formatCommandError(reason))),
    };
  }

  /** Menu of the empty space: acts on the open location. Rows and controls keep their own menu. */
  function spaceMenu(event: MouseEvent) {
    const target = event.target as Element;
    if (event.defaultPrevented || !event.currentTarget.contains(target) || target.closest("button, a, input, textarea, select, li")) return;
    const toggleView: MenuEntry = {
      id: "view",
      label: view === "grid" ? t(($) => $.documents.folders.viewList) : t(($) => $.documents.folders.viewGrid),
      icon: view === "grid" ? <ListIcon size={14} /> : <LayoutGridIcon size={14} />,
      onSelect: () => setView(view === "grid" ? "list" : "grid"),
    };
    const section = currentFolder?.section ?? (location.type === "section" ? location.section : "subject");
    openMenu(event, currentFolder?.title ?? t(($) => $.documents.tabLibrary), inArchive ? [toggleView] : [
      {
        id: "new",
        label: t(($) => $.documents.folders.newFolder),
        icon: <FolderPlusIcon size={14} />,
        disabled: locked,
        onSelect: () => setFolderModal({ mode: "create", parentId: currentFolder?.id ?? null, section }),
      },
      "separator",
      openOnComputer(importDestination(null, location)),
      toggleView,
    ]);
  }

  function folderMenu(event: MouseEvent, folder: DocumentFolder) {
    openMenu(event, folder.title, [
      { id: "open", label: t(($) => $.documents.folders.open), icon: <FolderIcon size={14} />, onSelect: () => navigate({ type: "folder", folderId: folder.id }) },
      openOnComputer({ folderId: folder.id, section: null }),
      { id: "new", label: t(($) => $.documents.folders.newSubfolder), icon: <FolderPlusIcon size={14} />, disabled: locked, onSelect: () => setFolderModal({ mode: "create", parentId: folder.id, section: folder.section }) },
      { id: "edit", label: t(($) => $.documents.folders.edit), icon: <EditIcon size={14} />, disabled: locked, onSelect: () => setFolderModal({ mode: "edit", folder }) },
      {
        id: "duplicate",
        label: t(($) => $.documents.folders.duplicate),
        icon: <CopyIcon size={14} />,
        disabled: locked,
        onSelect: () => void copyFolderTo(folder.id, folder.parentId ? { parentId: folder.parentId } : { section: folder.section }),
      },
      "separator",
      { id: "delete", label: t(($) => $.documents.folders.delete), icon: <TrashIcon size={14} />, danger: true, disabled: locked, onSelect: () => setFolderModal({ mode: "edit", folder, confirmDelete: true }) },
    ]);
  }

  /** Space previews, Enter opens. Enter and Space would otherwise both click the tile. */
  function tileKeys(event: KeyboardEvent, key: string, activate: () => void) {
    if (event.key === " ") setQuickKey(key);
    else if (event.key === "Enter") activate();
    else return;
    event.preventDefault();
  }

  /** Text of the overlay while files are dragged in from the computer. */
  function importLabel(): string {
    const destination = importDestination(parseDropTarget(fileDrop.overKey), location);
    const name = destination.folderId
      ? (folderById.get(destination.folderId)?.title ?? null)
      : destination.section
        ? sectionLabel(destination.section)
        : null;
    return name ? t(($) => $.documents.drag.dropInto, { name }) : t(($) => $.documents.drag.dropLibrary);
  }

  function locationOf(item: DocumentItem): string | undefined {
    if (!item.folderId) return undefined;
    if (browsingFolder) return undefined;
    return folderPathLabel(item.folderId, folders) || undefined;
  }

  const folderMeta = (folder: DocumentFolder) => {
    if (searching && folder.parentId) return factLine([folderPathLabel(folder.parentId, folders)]);
    const children = folders.filter((f) => f.parentId === folder.id).length;
    const parts: string[] = [t(($) => $.documents.folders.itemCount, { count: folder.totalCount })];
    if (children > 0) parts.push(t(($) => $.documents.folders.subfolderCount, { count: children }));
    return factLine(parts);
  };

  function renderFolders() {
    if (location.type !== "all" || searching) return renderFolderList(subfolders, t(($) => $.documents.folders.foldersLabel));
    return (["subject", "third_party"] as const).map((section) => {
      const roots = subfolders.filter((folder) => folder.section === section);
      return (
        roots.length > 0 && (
          <Fragment key={section}>
            <h3 className="docs-fm-heading">{sectionLabel(section)}</h3>
            {renderFolderList(roots, sectionLabel(section))}
          </Fragment>
        )
      );
    });
  }

  function renderFolderList(list: DocumentFolder[], label: string) {
    if (list.length === 0) return null;
    if (view === "grid") {
      return (
        <ul className="docs-grid" aria-label={label}>
          {list.map((folder) => (
            <li key={folder.id}>
              <button
                type="button"
                className={`docs-tile is-folder ${isDragged(folder.id) ? "is-dragging" : ""}`}
                onClick={() => navigate({ type: "folder", folderId: folder.id })}
                title={folder.description || folder.title}
                onContextMenu={(event) => folderMenu(event, folder)}
                {...drag.dragSource(() => ({ kind: "folder", id: folder.id }))}
                {...dropProps({ kind: "folder", id: folder.id })}
              >
                <FolderArt tone={folder.section} filled={folder.totalCount > 0} />
                <span className="docs-tile-title" dir="auto">
                  {wrappableName(folder.title)}
                </span>
                <span className="docs-tile-meta">{folderMeta(folder)}</span>
              </button>
            </li>
          ))}
        </ul>
      );
    }
    return (
      <ul className="sx-card docs-list docs-folder-list" aria-label={label}>
        {list.map((folder) => (
          <li key={folder.id} className={`docs-row ${isDragged(folder.id) ? "is-dragging" : ""}`}>
            <button
              type="button"
              className="docs-row-main"
              onClick={() => navigate({ type: "folder", folderId: folder.id })}
              onContextMenu={(event) => folderMenu(event, folder)}
              {...drag.dragSource(() => ({ kind: "folder", id: folder.id }))}
              {...dropProps({ kind: "folder", id: folder.id })}
            >
              <span className={`docs-type-icon docs-row-icon docs-folder-glyph tone-${folder.section}`} aria-hidden="true">
                <FolderIcon size={16} />
              </span>
              <span className="docs-row-copy">
                <span className="docs-row-title">
                  <span dir="auto">{folder.title}</span>
                </span>
                <span className="docs-row-meta">{folder.description ? `${folderMeta(folder)} · ${factLine([folder.description])}` : folderMeta(folder)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    );
  }

  function renderItems(list: DocumentItem[]) {
    if (view === "grid") {
      return (
        <ul className="docs-grid" aria-busy={loading}>
          {list.map((item) => {
            const meta = factLine([documentRef(item.refNo), item.sizeBytes != null && item.kind === "file" && formatBytes(item.sizeBytes)]);
            const active = selectedId === item.id;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  className={`docs-tile ${active ? "is-selected" : ""} ${checked.has(item.id) ? "is-checked" : ""} ${isDragged(item.id) ? "is-dragging" : ""}`}
                  {...drag.dragSource(() => itemsPayload(item))}
                  aria-pressed={active}
                  onClick={(event) => select(item.id, event)}
                  onContextMenu={(event) => documentMenu(event, item)}
                  onDoubleClick={() => onOpen(item.id)}
                  onKeyDown={(event) => tileKeys(event, item.id, () => onOpen(item.id))}
                  title={item.fileName ?? item.title}
                >
                  <DocumentArt item={item} />
                  <span className="docs-tile-title" dir="auto">
                    {wrappableName(item.title)}
                  </span>
                  <span className="docs-tile-meta">{meta}</span>
                </button>
              </li>
            );
          })}
        </ul>
      );
    }
    return (
      <ul className="sx-card docs-list" aria-busy={loading}>
        {list.map((item) => (
          <DocumentRow
            key={item.id}
            item={item}
            category={item.categoryId ? byCategory.get(item.categoryId) : undefined}
            query={debouncedQuery}
            location={locationOf(item)}
            selected={selectedId === item.id || checked.has(item.id)}
            onOpen={(clicked, event) => select(clicked.id, event)}
            onContextMenu={(event) => documentMenu(event, item)}
            onQuickLook={() => setQuickKey(item.id)}
            onActivate={(activated) => onOpen(activated.id)}
            dragging={isDragged(item.id)}
            dragSource={drag.dragSource(() => itemsPayload(item))}
          />
        ))}
      </ul>
    );
  }

  function renderEntries(list: ArchiveEntry[]) {
    return (
      <ul className={view === "grid" ? "docs-grid" : "sx-card docs-list"} aria-label={t(($) => $.documents.archive.title)}>
        {list.map((entry) => {
          const key = entryKey(entry);
          const active = selectedId === key;
          const shape = archiveItemShape(entry);
          const place = entry.context ?? archiveSourceLabel(t, entry.source);
          const state = `${active ? "is-selected" : ""} ${checked.has(key) ? "is-checked" : ""} ${isDragged(key) ? "is-dragging" : ""}`;
          const saved = entry.itemRefNo !== null && <span className="docs-saved-badge">{documentRef(entry.itemRefNo)}</span>;
          return (
            <li key={key} className={view === "list" ? `docs-row ${active || checked.has(key) ? "is-selected" : ""} ${isDragged(key) ? "is-dragging" : ""}` : undefined}>
              <button
                type="button"
                className={view === "grid" ? `docs-tile ${state}` : "docs-row-main"}
                aria-pressed={active || checked.has(key)}
                onClick={(event) => select(key, event)}
                onDoubleClick={() => setQuickKey(key)}
                onContextMenu={(event) => entryMenu(event, entry)}
                onKeyDown={(event) => tileKeys(event, key, () => setQuickKey(key))}
                title={entry.fileName ?? entry.title}
                {...drag.dragSource(() => archivePayload(entry))}
              >
                {view === "grid" ? (
                  <>
                    <DocumentArt item={shape} />
                    <span className="docs-tile-title" dir="auto">
                      {wrappableName(entry.title)}
                    </span>
                    <span className="docs-tile-meta" dir="auto">
                      {place}
                    </span>
                    {saved}
                  </>
                ) : (
                  <>
                    <FileTypeIcon item={shape} size={16} className="docs-row-icon" />
                    <span className="docs-row-copy">
                      <span className="docs-row-title">
                        <span dir="auto">{entry.title}</span>
                      </span>
                      <span className="docs-row-meta">{factLine([archiveSourceLabel(t, entry.source), entry.context])}</span>
                    </span>
                    {saved}
                  </>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    );
  }

  const selectedEntry = entries.find((entry) => entryKey(entry) === selectedId) ?? null;
  const selectedDocumentId = selectedId && !selectedId.includes(":") ? selectedId : null;
  const quickIndex = quickKey === null ? -1 : order.indexOf(quickKey);
  const quickEntry = entries.find((entry) => entryKey(entry) === quickKey);
  const quickTarget: QuickLookTarget | null = quickIndex < 0 ? null : quickEntry ? { type: "archive", entry: quickEntry } : { type: "document", id: order[quickIndex] };
  const stepTo = (index: number) => {
    setQuickKey(order[index]);
    setSelectedId(order[index]);
  };
  const checkedKeys = order.filter((key) => checked.has(key));
  const checkedItems = items.filter((item) => checked.has(item.id));
  const paneOpen = Boolean(checkedKeys.length > 0 || selectedEntry || selectedDocumentId);
  // Little room, as beside the preview pane: the upper folders fold into one step that opens the nearest of them.
  const folded = crumbs.length > (paneOpen ? 3 : 6) ? crumbs.slice(0, -2) : [];
  const nearestFolded = folded[folded.length - 1];
  const shownCrumbs = nearestFolded ? [{ label: "\u2026", to: nearestFolded.to, name: nearestFolded.label }, ...crumbs.slice(-2)] : crumbs;
  const organize = {
    categories,
    allTags,
    locked,
    onChanged,
    onError,
    onFilterTag: (tag: string) => {
      if (inArchive) onLocationChange({ type: "all" });
      pickFilter(`tag:${tag}`);
    },
  };
  const description = inArchive ? t(($) => $.documents.archive.hint) : searching ? null : currentFolder?.description;
  // An open folder counts what is below it too, like its row in the tree.
  const shownCount = inArchive
    ? t(($) => $.documents.archive.count, { count: entries.length })
    : currentFolder && !searching
      ? folderMeta(currentFolder)
      : t(($) => $.documents.folders.itemCount, { count: total });

  return (
    <section
      ref={rootRef}
      className={`docs-fm ${paneOpen ? "has-pane" : ""} ${fileDrop.active ? "is-file-drop" : ""} ${drag.dragging ? "is-moving" : ""}`}
      onDragStart={(event) => event.preventDefault()}
    >
      <div className="docs-fm-top">
        <LibrarySearch query={query} placeholder={placeholder} tokens={tokens} groups={filterGroups(facets)} typingGroups={filterGroups(untypedFacets)} onQuery={setQuery} onPick={pickFilter} onRemove={removeFilter} />
        <button
          type="button"
          className="tm-icon-btn"
          onClick={() => setView(view === "grid" ? "list" : "grid")}
          aria-label={view === "grid" ? t(($) => $.documents.folders.viewList) : t(($) => $.documents.folders.viewGrid)}
          title={view === "grid" ? t(($) => $.documents.folders.viewList) : t(($) => $.documents.folders.viewGrid)}
        >
          {view === "grid" ? <ListIcon size={16} /> : <LayoutGridIcon size={16} />}
        </button>
      </div>

      <DocumentsTree
        folders={folders}
        counts={treeCounts}
        narrowed={searching && !inArchive && facets !== null}
        location={location}
        locked={locked}
        onNavigate={navigate}
        onCreateFolder={(parentId, section) => setFolderModal({ mode: "create", parentId, section })}
        onFolderMenu={folderMenu}
        dragSource={drag.dragSource}
        dropProps={dropProps}
        isDragged={isDragged}
      />

      <div className="docs-fm-main" onContextMenu={spaceMenu}>
        {(location.type !== "all" || searching) && (
          <div className="docs-fm-bar">
            <nav className="docs-crumbs" aria-label={t(($) => $.documents.folders.breadcrumb)}>
              <ol>
                {shownCrumbs.map((crumb, index) => (
                  <li key={`${index}-${crumb.label}`}>
                    {index > 0 && <ChevronRightIcon size={12} className="docs-crumb-sep docs-flip-rtl" aria-hidden="true" />}
                    {crumb.to ? (
                      <button
                        type="button"
                        onClick={() => navigate(crumb.to!)}
                        dir="auto"
                        title={"name" in crumb ? crumb.name : crumb.label}
                        aria-label={"name" in crumb ? crumb.name : undefined}
                        {...(crumb.to.type === "folder"
                          ? dropProps({ kind: "folder", id: crumb.to.folderId })
                          : crumb.to.type === "section"
                            ? dropProps({ kind: "section", section: crumb.to.section })
                            : {})}
                      >
                        <span>{crumb.label}</span>
                      </button>
                    ) : (
                      <span aria-current="page" dir="auto" title={crumb.label}>
                        {crumb.label}
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            </nav>
            {(location.type !== "section" || searching) && (
              <span className="docs-fm-count muted" role="status">
                {shownCount}
              </span>
            )}
          </div>
        )}
        {description && (
          <p className="docs-folder-desc muted" dir="auto">
            {description}
          </p>
        )}

        {renderFolders()}

        {location.type === "section" && !searching ? (
          subfolders.length === 0 && (
            <div className="sx-empty docs-list-empty">
              <p>{t(($) => $.documents.folders.emptySectionLong)}</p>
              {!locked && (
                <button type="button" className="sx-btn is-sm" onClick={() => setFolderModal({ mode: "create", parentId: null, section: location.section })}>
                  {t(($) => $.documents.folders.newFolder)}
                </button>
              )}
            </div>
          )
        ) : items.length === 0 ? (
          subfolders.length === 0 &&
          entries.length === 0 && (
            <div className="sx-empty docs-list-empty">
              <p>{loading ? t(($) => $.documents.loading) : searching ? t(($) => $.documents.noResults) : inArchive ? t(($) => $.documents.archive.empty) : t(($) => $.documents.folders.emptyFolder)}</p>
              {searching && !loading && !inArchive && (
                <div className="docs-empty-actions">
                  {location.type !== "all" && facets !== null && facets.total > 0 && (
                    <button type="button" className="sx-btn is-sm is-primary" onClick={() => navigate({ type: "all" })}>
                      {t(($) => $.documents.search.elsewhere, { count: facets.total })}
                    </button>
                  )}
                  <button type="button" className="sx-btn is-sm" onClick={clearSearch}>
                    {t(($) => $.documents.search.clear)}
                  </button>
                </div>
              )}
            </div>
          )
        ) : (
          <>
            {subfolders.length > 0 && (
              <h3 className="docs-fm-heading">
                {location.type === "all" && !searching ? t(($) => $.documents.folders.recent) : t(($) => $.documents.folders.documentsHeading)}
              </h3>
            )}
            {renderItems(items)}
            {items.length < total && (
              <div className="docs-list-footer">
                <span className="muted">{t(($) => $.documents.shownOf, { shown: numFmt.format(items.length), total: numFmt.format(total) })}</span>
                <button type="button" className="sx-btn is-sm" onClick={() => setLimit((value) => value + PAGE_SIZE)}>
                  {t(($) => $.documents.loadMore)}
                </button>
              </div>
            )}
          </>
        )}

        {entries.length > 0 && (
          <>
            {!inArchive && <h3 className="docs-fm-heading">{t(($) => $.documents.archive.title)}</h3>}
            {renderEntries(entries)}
          </>
        )}

        {currentFolder && !searching && folderLinks?.folderId === currentFolder.id && (
          <DocumentUsage
            workspaceId={workspaceId}
            owner={{ folderId: currentFolder.id }}
            links={folderLinks.links}
            onLinksChanged={(links) => setFolderLinks({ folderId: currentFolder.id, links })}
            onOpenTarget={onOpenTarget}
          />
        )}
      </div>

      {drag.dragging && (
        <div className={`docs-drag-hint ${drag.copying ? "is-copy" : ""}`} role="status">
          {drag.dragging.kind === "archive"
            ? t(($) => $.documents.drag.hintArchive)
            : drag.copying
              ? t(($) => $.documents.drag.hintCopy)
              : t(($) => $.documents.drag.hintMove, { key: isMacPlatform() ? "⌥ Option" : "Ctrl" })}
        </div>
      )}

      {fileDrop.active && (
        <div className={`docs-file-drop ${fileDrop.overKey ? "has-target" : ""}`} aria-live="polite">
          <span className="docs-file-drop-label">
            <strong dir="auto">{importLabel()}</strong>
            <span className="muted">{t(($) => $.documents.drag.dropHint)}</span>
          </span>
        </div>
      )}

      {checkedKeys.length > 0 && (
        <aside className="docs-pane" aria-label={t(($) => $.documents.folders.selected, { count: checkedKeys.length })}>
          <div className="docs-pane-head">
            <div className="docs-pane-heading">
              <h3 role="status">{t(($) => $.documents.folders.selected, { count: checkedKeys.length })}</h3>
            </div>
            <button type="button" className="tm-icon-btn" onClick={() => setChecked(new Set())} aria-label={t(($) => $.documents.folders.clearSelection)} title={t(($) => $.documents.folders.clearSelection)}>
              <XIcon size={15} />
            </button>
          </div>
          <div className="docs-pane-actions">
            {checkedItems.length > 0 && (
              <button
                type="button"
                className="sx-btn is-sm is-primary"
                disabled={locked}
                onClick={() => setPlacing({ mode: "move", ids: idsIn(checkedKeys), entries: [], from: currentFolderId })}
              >
                <FolderIcon size={13} />
                <span>{t(($) => $.documents.folders.move)}</span>
              </button>
            )}
            <button
              type="button"
              className="sx-btn is-sm"
              disabled={locked}
              onClick={() => setPlacing({ mode: "copy", ids: idsIn(checkedKeys), entries: entriesIn(checkedKeys), from: null })}
            >
              <CopyIcon size={13} />
              <span>{t(($) => $.documents.folders.copyTo)}</span>
            </button>
          </div>
          {checkedItems.length > 0 && (
            <OrganizeFields key={checkedItems.map((item) => item.id).join()} workspaceId={workspaceId} items={checkedItems} {...organize} />
          )}
        </aside>
      )}

      {checkedKeys.length === 0 && selectedEntry && (
        <ArchivePane
          workspaceId={workspaceId}
          workspaceTimezone={workspaceTimezone}
          entry={selectedEntry}
          locked={locked}
          onCopy={() => setPlacing({ mode: "copy", ids: [], entries: [selectedEntry], from: null })}
          onOpenDocument={onOpen}
          onOpenTarget={onOpenTarget}
          onClose={() => setSelectedId(null)}
        />
      )}

      {checkedKeys.length === 0 && selectedDocumentId && (
        <DocumentPreviewPane
          workspaceId={workspaceId}
          workspaceTimezone={workspaceTimezone}
          documentId={selectedDocumentId}
          folders={folders}
          revision={revision}
          organize={organize}
          onNavigate={navigate}
          onOpenDetails={onOpen}
          onEditMarkdown={onEditMarkdown}
          onMenu={documentMenu}
          onOpenTarget={onOpenTarget}
          onClose={() => setSelectedId(null)}
        />
      )}

      {folderModal && (
        <FolderModal
          onFoldersChanged={(next) => onFoldersChanged(next, 0)}
          workspaceId={workspaceId}
          folders={folders}
          target={folderModal}
          onClose={() => setFolderModal(null)}
          onSaved={(next, saved, failures) => {
            const target = folderModal;
            setFolderModal(null);
            onFoldersChanged(next, failures);
            if (target.mode === "create" && saved) {
              // A new folder is empty: a search left on would only hide it.
              clearSearch();
              navigate({ type: "folder", folderId: saved.id });
            }
            if (target.mode === "edit" && !saved && location.type === "folder" && location.folderId === target.folder.id) {
              navigate(target.folder.parentId ? { type: "folder", folderId: target.folder.parentId } : { type: "section", section: target.folder.section });
            }
          }}
        />
      )}

      {placing && (
        <LibraryPicker
          select="folder"
          workspaceId={workspaceId}
          current={placing.mode === "move" && placing.ids.length === 1 ? (placing.from ? { type: "folder", folderId: placing.from } : { type: "unfiled" }) : null}
          noFolderLabel={t(($) => $.documents.folders.noFolder)}
          hint={placing.mode === "copy" ? t(($) => $.documents.folders.copyHint) : t(($) => $.documents.folders.moveHint)}
          confirmLabel={placing.mode === "copy" ? t(($) => $.documents.folders.copyHere) : t(($) => $.documents.folders.moveHere)}
          onFoldersChanged={(next) => onFoldersChanged(next, 0)}
          title={
            placing.mode === "move"
              ? t(($) => $.documents.folders.moveTitle, { count: placing.ids.length })
              : t(($) => $.documents.folders.copyTitle, { count: placing.ids.length + placing.entries.length })
          }
          busy={moveBusy}
          error={moveError}
          onClose={() => {
            setPlacing(null);
            setMoveError(null);
          }}
          onPick={(target) => void placeIn(target.type === "folder" ? target.folderId : null)}
        />
      )}

      {menu && <DocumentsMenu menu={menu} onClose={closeMenu} />}

      {quickTarget && (
        <QuickLook
          workspaceId={workspaceId}
          target={quickTarget}
          position={t(($) => $.documents.shownOf, { shown: numFmt.format(quickIndex + 1), total: numFmt.format(order.length) })}
          onPrevious={quickIndex > 0 ? () => stepTo(quickIndex - 1) : undefined}
          onNext={quickIndex < order.length - 1 ? () => stepTo(quickIndex + 1) : undefined}
          onOpenDetails={(id) => {
            setQuickKey(null);
            onOpen(id);
          }}
          onClose={() => setQuickKey(null)}
        />
      )}
    </section>
  );
}
