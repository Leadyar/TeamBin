import type { MouseEvent, PointerEvent, ReactNode } from "react";
import { documentRef, factLine, fileBadge } from "../../lib/documents";
import { formatBytes } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { highlightSegments } from "../../lib/search";
import type { DocumentCategory, DocumentItem } from "../../lib/tauri/documents";
import { categoryLabel, FileTypeIcon } from "./documentLabels";

type DocumentRowProps = {
  item: DocumentItem;
  category: DocumentCategory | undefined;
  query: string;
  onOpen: (item: DocumentItem, event?: MouseEvent) => void;
  /** Controls at the end of the row (review actions). */
  actions?: ReactNode;
  /** Folder path shown first in the meta line (search results across folders). */
  location?: string;
  /** Highlighted as the item shown in the preview pane. */
  selected?: boolean;
  /** Double click or Enter: open the full detail view. */
  onActivate?: (item: DocumentItem) => void;
  /** Space: large preview over the list. */
  onQuickLook?: () => void;
  onContextMenu?: (event: MouseEvent) => void;
  /** Makes the row draggable onto library folders. */
  dragSource?: { onPointerDown: (event: PointerEvent) => void };
  /** Shown faded while it is being dragged. */
  dragging?: boolean;
};

function Highlighted({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlightSegments(text, query).map((part, index) =>
        part.match ? <mark key={index}>{part.text}</mark> : <span key={index}>{part.text}</span>,
      )}
    </>
  );
}

/** One document in a list: kind, title, where it lives, and a matching excerpt. */
export function DocumentRow({ item, category, query, onOpen, actions, location, selected, onActivate, onQuickLook, onContextMenu, dragSource, dragging }: DocumentRowProps) {
  const { t } = useI18n();
  const badge = fileBadge(item);
  const meta: string[] = [documentRef(item.refNo)];
  if (location) meta.push(location);
  if (category) meta.push(categoryLabel(t, category));
  if (item.subfolder) meta.push(item.subfolder);
  if (item.decisionNumber != null) meta.push(t(($) => $.documents.decisionNumber, { number: String(item.decisionNumber).padStart(4, "0") }));
  if (item.decisionStatus) meta.push(t(($) => $.documents.decisionStatuses[item.decisionStatus!]));
  if (item.sizeBytes != null && item.kind === "file") meta.push(formatBytes(item.sizeBytes));
  if (item.kind === "link" && item.url) meta.push(item.url);

  return (
    <li className={`docs-row ${item.needsReview ? "needs-review" : ""} ${selected ? "is-selected" : ""} ${dragging ? "is-dragging" : ""}`}>
      <button
        type="button"
        className="docs-row-main"
        onContextMenu={onContextMenu}
        onPointerDown={dragSource?.onPointerDown}
        aria-pressed={onActivate ? Boolean(selected) : undefined}
        onClick={(event) => onOpen(item, event)}
        onDoubleClick={onActivate ? () => onActivate(item) : undefined}
        onKeyDown={
          onActivate
            ? (event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  onActivate(item);
                } else if (event.key === " " && onQuickLook) {
                  event.preventDefault();
                  onQuickLook();
                }
              }
            : undefined
        }
      >
        <FileTypeIcon item={item} size={16} className="docs-row-icon" />
        <span className="docs-row-copy">
          <span className="docs-row-title">
            <span dir="auto">
              <Highlighted text={item.title} query={query} />
            </span>
            {badge && <span className="docs-badge">{badge}</span>}
            {item.needsReview && <span className="docs-badge is-review">{t(($) => $.documents.needsReview)}</span>}
          </span>
          <span className="docs-row-meta">{factLine(meta)}</span>
          {item.snippet && (
            <span className="docs-row-snippet" dir="auto">
              <Highlighted text={item.snippet} query={query} />
            </span>
          )}
          {item.tags.length > 0 && (
            <span className="docs-row-tags">
              {item.tags.map((tag) => (
                <span key={tag} className="docs-tag" dir="auto">
                  #{tag}
                </span>
              ))}
            </span>
          )}
        </span>
      </button>
      {actions && <div className="docs-row-actions">{actions}</div>}
    </li>
  );
}
