import type { ReactNode } from "react";
import { fileBadge, fileFamily } from "../../lib/documents";
import type { DocumentItem } from "../../lib/tauri/documents";
import { FileTypeIcon } from "./documentLabels";

export type FolderTone = "subject" | "third_party" | "archive";

/** Folder drawing for tiles. A folder with documents shows paper inside. */
export function FolderArt({ tone, filled, children }: { tone: FolderTone; filled: boolean; children?: ReactNode }) {
  return (
    <span className={`docs-folder-art tone-${tone}`} aria-hidden="true">
      <svg viewBox="0 0 88 68" focusable="false">
        <path className="back" d="M4 14a8 8 0 0 1 8-8h19a8 8 0 0 1 6 2.700l4.600 5.300H76a8 8 0 0 1 8 8v34a8 8 0 0 1-8 8H12a8 8 0 0 1-8-8Z" />
        {filled && (
          <>
            <rect className="paper is-rear" x="16" y="15" width="56" height="34" rx="3" />
            <rect className="paper" x="12" y="20" width="64" height="34" rx="3" />
          </>
        )}
        <path className="front" d="M4 32a7 7 0 0 1 7-7h66a7 7 0 0 1 7 7v24a8 8 0 0 1-8 8H12a8 8 0 0 1-8-8Z" />
      </svg>
      {children && <span className="docs-folder-art-mark">{children}</span>}
    </span>
  );
}

/** Sheet of paper with a folded corner, coloured by file family. */
export function DocumentArt({ item }: { item: Pick<DocumentItem, "kind" | "extension" | "mimeType"> }) {
  const badge = fileBadge(item);
  return (
    <span className={`docs-file-art family-${fileFamily(item)}`} aria-hidden="true">
      <svg viewBox="0 0 56 68" focusable="false">
        <path className="sheet" d="M10 2h24l18 18v40a6 6 0 0 1-6 6H10a6 6 0 0 1-6-6V8a6 6 0 0 1 6-6Z" />
        <path className="fold" d="M34 2v12a6 6 0 0 0 6 6h12Z" />
      </svg>
      <FileTypeIcon item={item} size={16} />
      {badge && <span className="docs-file-art-badge">{badge}</span>}
    </span>
  );
}
