import { useId, useRef, useState } from "react";
import { formatCommandError } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { updateDocument, type DocumentCategory, type DocumentDetail, type DocumentItem, type DocumentUpdateInput } from "../../lib/tauri/documents";
import { CheckIcon, XIcon } from "../shared/Icons";
import { categoryLabel } from "./documentLabels";

type OrganizeFieldsProps = {
  workspaceId: string;
  /** One document, or everything that is selected. */
  items: Pick<DocumentItem, "id" | "categoryId" | "tags" | "needsReview" | "updatedAt">[];
  categories: DocumentCategory[];
  allTags: string[];
  locked: boolean;
  onChanged: () => void;
  onError: (message: string) => void;
  /** Shows every document with this tag. */
  onFilterTag: (tag: string) => void;
};

/** Category and tags, edited in place for one or many documents. */
export function OrganizeFields({ workspaceId, items, categories, allTags, locked, onChanged, onError, onFilterTag }: OrganizeFieldsProps) {
  const { t } = useI18n();
  const listId = useId();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  // Tags are saved as a whole list, so a second change made before the lists
  // reload has to start from what the first one saved.
  const saved = useRef(new Map<string, DocumentDetail>());
  const disabled = locked || busy;

  const categoryIds = new Set(items.map((item) => item.categoryId ?? ""));
  const categoryId = categoryIds.size === 1 ? [...categoryIds][0] : "";
  const tags = [...new Set(items.flatMap((item) => item.tags))].sort();
  const waiting = items.filter((item) => item.needsReview);

  async function save(changeOf: (item: OrganizeFieldsProps["items"][number]) => Omit<DocumentUpdateInput, "id"> | null) {
    setBusy(true);
    try {
      for (const item of items) {
        const last = saved.current.get(item.id);
        const change = changeOf(last && last.updatedAt > item.updatedAt ? last : item);
        if (change) saved.current.set(item.id, await updateDocument(workspaceId, { id: item.id, ...change }));
      }
    } catch (reason) {
      onError(formatCommandError(reason));
    } finally {
      setBusy(false);
      onChanged();
    }
  }

  function addDraft() {
    const added = draft
      .split(/[,\u060c]/)
      .map((tag) => tag.trim().replace(/^#+/, "").toLowerCase())
      .filter(Boolean);
    setDraft("");
    if (added.some((tag) => items.some((item) => !item.tags.includes(tag)))) {
      void save((item) => (added.every((tag) => item.tags.includes(tag)) ? null : { tags: [...item.tags, ...added] }));
    }
  }

  return (
    <div className="docs-organize">
      <label>
        <span>{t(($) => $.documents.detail.category)}</span>
        <select
          className="quiet-select"
          value={categoryId}
          disabled={disabled}
          onChange={(event) => {
            const next = event.target.value;
            void save((item) => (item.categoryId === next ? null : { categoryId: next }));
          }}
        >
          {categoryId === "" && (
            <option value="" disabled>
              {categoryIds.size > 1 ? t(($) => $.documents.organize.mixed) : t(($) => $.documents.organize.noCategory)}
            </option>
          )}
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {categoryLabel(t, category)}
            </option>
          ))}
        </select>
      </label>
      {waiting.length > 0 && (
        <button type="button" className="sx-btn is-sm docs-organize-keep" disabled={disabled} onClick={() => void save((item) => (item.needsReview ? { needsReview: false } : null))}>
          <CheckIcon size={13} />
          <span>{t(($) => $.documents.organize.keep)}</span>
        </button>
      )}
      <div className="docs-organize-tags">
        <span id={`${listId}-label`}>{t(($) => $.documents.detail.tags)}</span>
        <div>
          {tags.map((tag) => {
            const uses = items.filter((item) => item.tags.includes(tag)).length;
            return (
              <span
                key={tag}
                className={`docs-token ${uses < items.length ? "is-partial" : ""}`}
                title={uses < items.length ? t(($) => $.documents.organize.partial, { shown: uses, total: items.length }) : undefined}
              >
                <button type="button" dir="auto" onClick={() => onFilterTag(tag)} aria-label={t(($) => $.documents.organize.showTag, { name: tag })}>
                  #{tag}
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={t(($) => $.documents.organize.removeTag, { name: tag })}
                  onClick={() => void save((item) => (item.tags.includes(tag) ? { tags: item.tags.filter((entry) => entry !== tag) } : null))}
                >
                  <XIcon size={11} />
                </button>
              </span>
            );
          })}
          <input
            list={listId}
            value={draft}
            disabled={locked}
            readOnly={busy}
            placeholder={t(($) => $.documents.organize.addTag)}
            aria-labelledby={`${listId}-label`}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={addDraft}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addDraft();
              }
            }}
          />
          <datalist id={listId}>
            {allTags
              .filter((tag) => !tags.includes(tag))
              .map((tag) => (
                <option key={tag} value={tag} />
              ))}
          </datalist>
        </div>
      </div>
    </div>
  );
}
