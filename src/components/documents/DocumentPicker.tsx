import { useEffect, useMemo, useState } from "react";
import { folderPathLabel } from "../../lib/documents";
import { formatCommandError } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { listFolders, searchDocuments, type DocumentFolder, type DocumentItem } from "../../lib/tauri/documents";
import { FolderIcon, SearchIcon } from "../shared/Icons";
import { FileTypeIcon } from "./documentLabels";

const RESULT_LIMIT = 8;
const FOLDER_LIMIT = 4;

export type DocumentPick = { type: "item"; item: DocumentItem } | { type: "folder"; folder: DocumentFolder };

type DocumentPickerProps = {
  workspaceId: string;
  onPick: (pick: DocumentPick) => void;
  /** Documents and folders already chosen; shown but not selectable. */
  excludeItemIds?: string[];
  excludeFolderIds?: string[];
  /** Offer folders as well as documents (default true). */
  allowFolders?: boolean;
  autoFocus?: boolean;
};

/**
 * Search field over the document library with a compact result list: matching
 * folders first (by title), then documents. Picking does not close anything;
 * the caller decides.
 */
export function DocumentPicker({
  workspaceId,
  onPick,
  excludeItemIds = [],
  excludeFolderIds = [],
  allowFolders = true,
  autoFocus = false,
}: DocumentPickerProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [folders, setFolders] = useState<DocumentFolder[]>([]);
  const [items, setItems] = useState<DocumentItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 180);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!allowFolders) return;
    let cancelled = false;
    listFolders(workspaceId)
      .then((list) => !cancelled && setFolders(list))
      .catch(() => !cancelled && setFolders([]));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, allowFolders]);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    // An empty query lists the most recently updated documents.
    searchDocuments(workspaceId, { query: debounced, limit: RESULT_LIMIT })
      .then((result) => !cancelled && setItems(result.items))
      .catch((reason) => {
        if (cancelled) return;
        setItems([]);
        setError(formatCommandError(reason));
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, debounced]);

  const folderMatches = useMemo(() => {
    const needle = debounced.toLowerCase();
    if (!allowFolders || !needle) return [];
    return folders.filter((folder) => folder.title.toLowerCase().includes(needle)).slice(0, FOLDER_LIMIT);
  }, [folders, debounced, allowFolders]);

  const placeholder = allowFolders ? t(($) => $.documents.picker.placeholder) : t(($) => $.documents.picker.placeholderItems);
  const nothing = items !== null && items.length === 0 && folderMatches.length === 0;

  return (
    <div className="docs-picker-inline">
      <label className="tm-search">
        <SearchIcon size={15} />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          autoFocus={autoFocus}
        />
      </label>
      {error && <p className="docs-linked-error">{error}</p>}
      <ul className="docs-linked-list docs-picker-results" aria-busy={items === null}>
        {nothing && <li className="docs-linked-empty muted">{t(($) => $.documents.noResults)}</li>}
        {folderMatches.map((folder) => (
          <li key={`folder-${folder.id}`}>
            <button
              type="button"
              className="docs-linked-row"
              disabled={excludeFolderIds.includes(folder.id)}
              onClick={() => onPick({ type: "folder", folder })}
            >
              <span className="docs-type-icon docs-linked-icon docs-folder-glyph" aria-hidden="true">
                <FolderIcon size={14} />
              </span>
              <span className="docs-linked-copy">
                <span className="docs-linked-title" dir="auto">
                  {folder.title}
                </span>
                <span className="docs-linked-meta" dir="auto">
                  {folderPathLabel(folder.id, folders)}
                </span>
              </span>
            </button>
          </li>
        ))}
        {(items ?? []).map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className="docs-linked-row"
              disabled={excludeItemIds.includes(item.id)}
              onClick={() => onPick({ type: "item", item })}
            >
              <FileTypeIcon item={item} size={14} className="docs-linked-icon" />
              <span className="docs-linked-copy">
                <span className="docs-linked-title" dir="auto">
                  {item.title}
                </span>
                {(item.folderId || item.fileName) && (
                  <span className="docs-linked-meta" dir="auto">
                    {item.folderId && folders.length > 0 ? folderPathLabel(item.folderId, folders) : item.fileName}
                  </span>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
