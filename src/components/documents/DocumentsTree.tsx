import { useEffect, useMemo, useState, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { buildFolderTree, folderAncestry, type FolderNode, type LibraryLocation } from "../../lib/documents";
import type { DragPayload, DropTarget } from "../../lib/documentsDrag";
import { intlLocale, useI18n } from "../../lib/i18n";
import type { DocumentFolder, FolderSection } from "../../lib/tauri/documents";
import { ArchiveIcon, ChevronDownIcon, ChevronRightIcon, FolderIcon, InboxIcon, LayoutGridIcon, MoreVerticalIcon, PlusIcon } from "../shared/Icons";

/** Documents under each part of the tree: all of them, or what the search matches. */
export type TreeCounts = { total: number; unfiled: number; folders: Map<string, number> };

type DocumentsTreeProps = {
  folders: DocumentFolder[];
  counts: TreeCounts;
  /** A search is on: branches with matches open and the rest is dimmed. */
  narrowed: boolean;
  location: LibraryLocation;
  /** Folder changes are paused while the AI assistant is placing documents. */
  locked: boolean;
  onNavigate: (location: LibraryLocation) => void;
  onCreateFolder: (parentId: string | null, section: FolderSection) => void;
  onFolderMenu: (event: MouseEvent, folder: DocumentFolder) => void;
  /** Makes a folder row draggable. */
  dragSource: (getPayload: () => DragPayload | null) => { onPointerDown: (event: PointerEvent) => void };
  /** Attributes that make an element a drop target. */
  dropProps: (target: DropTarget) => Record<string, string | undefined>;
  isDragged: (id: string) => boolean;
};

const SECTIONS: FolderSection[] = ["subject", "third_party"];
const COLLAPSED_KEY = "teambin.documents.collapsedSections";

function readCollapsed(): Set<string> {
  try {
    return new Set(JSON.parse(window.localStorage.getItem(COLLAPSED_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

function toggled(set: Set<string>, id: string): Set<string> {
  const next = new Set(set);
  if (!next.delete(id)) next.add(id);
  return next;
}

/** The library's one navigation: every document is under a folder, "Not in a folder", or "App files". */
export function DocumentsTree({ folders, counts, narrowed, location, locked, onNavigate, onCreateFolder, onFolderMenu, dragSource, dropProps, isDragged }: DocumentsTreeProps) {
  const { locale, t } = useI18n();
  const numFmt = useMemo(() => new Intl.NumberFormat(intlLocale(locale)), [locale]);
  const tree = useMemo(() => buildFolderTree(folders), [folders]);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  // Open branches while a search is on, so clearing it brings back the user's own.
  const [searchExpanded, setSearchExpanded] = useState<Set<string> | null>(null);
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(readCollapsed);

  const currentFolderId = location.type === "folder" ? location.folderId : null;
  const open = searchExpanded ?? expanded;

  // Keep the open folder visible: expand its ancestors and its section.
  useEffect(() => {
    if (!currentFolderId) return;
    const chain = folderAncestry(currentFolderId, folders);
    if (chain.length === 0) return;
    setExpanded((previous) => {
      const next = new Set(previous);
      for (const folder of chain.slice(0, -1)) next.add(folder.id);
      return next.size === previous.size ? previous : next;
    });
    setCollapsedSections((previous) => (previous.has(chain[0].section) ? toggled(previous, chain[0].section) : previous));
  }, [currentFolderId, folders]);

  useEffect(() => {
    if (!narrowed) {
      setSearchExpanded(null);
      return;
    }
    // A folder has matches below it when a child has some.
    const branches = new Set(currentFolderId ? folderAncestry(currentFolderId, folders).slice(0, -1).map((folder) => folder.id) : []);
    for (const folder of folders) if (folder.parentId && counts.folders.get(folder.id)) branches.add(folder.parentId);
    setSearchExpanded(branches);
  }, [narrowed, counts, folders, currentFolderId]);

  useEffect(() => {
    try {
      window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...collapsedSections]));
    } catch {
      // Storage can be unavailable; collapsing still works for this session.
    }
  }, [collapsedSections]);

  const dim = (count: number) => (narrowed && count === 0 ? "is-empty" : "");

  function renderFolder(node: FolderNode) {
    const { folder } = node;
    const isOpen = open.has(folder.id);
    const hasChildren = node.children.length > 0;
    const active = currentFolderId === folder.id;
    const count = counts.folders.get(folder.id) ?? 0;
    return (
      <li key={folder.id} role="treeitem" aria-expanded={hasChildren ? isOpen : undefined} aria-selected={active}>
        <div
          className={`docs-tree-row ${active ? "is-active" : ""} ${isDragged(folder.id) ? "is-dragging" : ""} ${dim(count)}`}
          style={{ paddingInlineStart: `${node.depth * 0.85}rem` }}
          {...dropProps({ kind: "folder", id: folder.id })}
        >
          {hasChildren ? (
            <button
              type="button"
              className="docs-tree-toggle"
              aria-label={isOpen ? t(($) => $.documents.folders.collapse) : t(($) => $.documents.folders.expand)}
              onClick={() => (searchExpanded ? setSearchExpanded(toggled(searchExpanded, folder.id)) : setExpanded(toggled(expanded, folder.id)))}
            >
              {isOpen ? <ChevronDownIcon size={13} /> : <ChevronRightIcon size={13} className="docs-flip-rtl" />}
            </button>
          ) : (
            <span className="docs-tree-toggle is-spacer" aria-hidden="true" />
          )}
          <button
            type="button"
            className="docs-tree-link"
            title={folder.description || folder.title}
            onClick={() => onNavigate({ type: "folder", folderId: folder.id })}
            onContextMenu={(event) => onFolderMenu(event, folder)}
            {...dragSource(() => ({ kind: "folder", id: folder.id }))}
          >
            <FolderIcon size={14} className={`docs-tree-folder-icon tone-${folder.section}`} />
            <span className="tm-filter-label" dir="auto">
              {folder.title}
            </span>
            <span className="tm-filter-count">{numFmt.format(count)}</span>
          </button>
          <button
            type="button"
            className="docs-tree-action"
            aria-label={t(($) => $.documents.folders.actions, { name: folder.title })}
            aria-haspopup="menu"
            onClick={(event) => onFolderMenu(event, folder)}
          >
            <MoreVerticalIcon size={13} />
          </button>
        </div>
        {hasChildren && isOpen && (
          <ul role="group" className="docs-tree-list">
            {node.children.map(renderFolder)}
          </ul>
        )}
      </li>
    );
  }

  function place(to: LibraryLocation, icon: ReactNode, label: string, count: number | null) {
    return (
      <button type="button" className={`tm-filter-item ${location.type === to.type ? "is-active" : ""} ${count === null ? "" : dim(count)}`} onClick={() => onNavigate(to)}>
        {icon}
        <span className="tm-filter-label">{label}</span>
        {count !== null && <span className="tm-filter-count">{numFmt.format(count)}</span>}
      </button>
    );
  }

  return (
    <nav className="docs-tree" aria-label={t(($) => $.documents.folders.navLabel)}>
      <div className="docs-tree-top">{place({ type: "all" }, <LayoutGridIcon size={14} />, t(($) => $.documents.allDocuments), counts.total)}</div>

      {SECTIONS.map((section) => {
        const roots = tree[section];
        const label = section === "subject" ? t(($) => $.documents.folders.sectionSubjects) : t(($) => $.documents.folders.sectionThirdParty);
        const collapsed = collapsedSections.has(section);
        const newLabel = t(($) => $.documents.folders.newRoot, { section: label });
        return (
          <div key={section} className="docs-tree-section">
            <div className={`docs-tree-section-head ${location.type === "section" && location.section === section ? "is-active" : ""}`} {...dropProps({ kind: "section", section })}>
              <button
                type="button"
                className="docs-tree-toggle"
                aria-expanded={!collapsed}
                aria-label={collapsed ? t(($) => $.documents.folders.expand) : t(($) => $.documents.folders.collapse)}
                onClick={() => setCollapsedSections(toggled(collapsedSections, section))}
              >
                {collapsed ? <ChevronRightIcon size={12} className="docs-flip-rtl" /> : <ChevronDownIcon size={12} />}
              </button>
              <button type="button" className="docs-tree-section-label" onClick={() => onNavigate({ type: "section", section })}>
                {label}
              </button>
              {!locked && (
                <button type="button" className="docs-tree-action is-visible" aria-label={newLabel} title={newLabel} onClick={() => onCreateFolder(null, section)}>
                  <PlusIcon size={13} />
                </button>
              )}
            </div>
            {!collapsed &&
              (roots.length === 0 ? (
                <p className="docs-tree-empty muted">{t(($) => $.documents.folders.emptySection)}</p>
              ) : (
                <ul role="tree" aria-label={label} className="docs-tree-list">
                  {roots.map(renderFolder)}
                </ul>
              ))}
          </div>
        );
      })}

      <div className="docs-tree-top docs-tree-end">
        {place({ type: "unfiled" }, <InboxIcon size={14} />, t(($) => $.documents.folders.unfiled), counts.unfiled)}
        {place({ type: "archive" }, <ArchiveIcon size={14} />, t(($) => $.documents.archive.title), null)}
      </div>
    </nav>
  );
}
