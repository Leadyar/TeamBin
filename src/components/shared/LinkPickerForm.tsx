import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { intlLocale, useI18n } from "../../lib/i18n";
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  LinkIcon,
  SearchIcon,
  XIcon,
} from "./Icons";

export interface LinkPickerFilterOption {
  id: string;
  label: string;
  count?: number;
}

export interface LinkPickerFormProps<T> {
  items: T[];
  getKey: (item: T) => string;
  isAlreadyLinked: (item: T) => boolean;
  matchesSearch: (item: T, query: string) => boolean;
  renderItem: (item: T) => ReactNode;
  filters?: LinkPickerFilterOption[];
  activeFilter?: string;
  onFilterChange?: (filterId: string) => void;
  matchesFilter?: (item: T, filterId: string) => boolean;
  searchPlaceholder: string;
  emptyMessage: string;
  noResultsMessage: string;
  alreadyLinkedLabel: string;
  submitLabel: (selectedItem: T | null) => string;
  cancelLabel?: string;
  isSubmitting?: boolean;
  pageSize?: number;
  asForm?: boolean;
  autoSubmitOnSelect?: boolean;
  selectionHint?: string;
  secondaryAction?: ReactNode;
  onCancel?: () => void;
  onSubmit: (selectedItem: T) => Promise<void>;
}

/**
 * Unified searchable picker form for linking tasks and Jira issues.
 */
export function LinkPickerForm<T>({
  items,
  getKey,
  isAlreadyLinked,
  matchesSearch,
  renderItem,
  filters,
  activeFilter = "all",
  onFilterChange,
  matchesFilter,
  searchPlaceholder,
  emptyMessage,
  noResultsMessage,
  alreadyLinkedLabel,
  submitLabel,
  cancelLabel,
  isSubmitting = false,
  pageSize = 8,
  asForm = true,
  autoSubmitOnSelect = false,
  selectionHint,
  secondaryAction,
  onCancel,
  onSubmit,
}: LinkPickerFormProps<T>) {
  const { t, dir, locale } = useI18n();
  const [query, setQuery] = useState("");
  const [selectedKey, setSelectedKey] = useState("");
  const [page, setPage] = useState(1);

  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (matchesFilter && activeFilter !== "all" && !matchesFilter(item, activeFilter)) {
        return false;
      }
      if (q && !matchesSearch(item, q)) {
        return false;
      }
      return true;
    });
  }, [items, query, activeFilter, matchesFilter, matchesSearch]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / pageSize));
  const currentPage = Math.min(page, totalPages);

  const paginatedItems = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredItems.slice(start, start + pageSize);
  }, [filteredItems, currentPage, pageSize]);

  const selectedItem = useMemo(
    () => items.find((item) => getKey(item) === selectedKey) ?? null,
    [items, getKey, selectedKey],
  );

  async function submitSelection() {
    if (!selectedItem || isSubmitting) return;
    await onSubmit(selectedItem);
  }

  async function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    await submitSelection();
  }

  if (items.length === 0) {
    return (
      <div className="link-picker-empty">
        <p className="muted">{emptyMessage}</p>
        {secondaryAction}
      </div>
    );
  }

  const content = (
    <>
      <div className="link-picker-search">
        <SearchIcon size={14} className="link-picker-search-icon" />
        <input
          type="text"
          className="link-picker-search-input"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(1);
          }}
          onKeyDown={(e) => {
            if (autoSubmitOnSelect && e.key === "Enter" && !isSubmitting) {
              const firstAvailable = filteredItems.find((item) => !isAlreadyLinked(item));
              if (filteredItems.length === 1 && firstAvailable) {
                e.preventDefault();
                setSelectedKey(getKey(firstAvailable));
                void onSubmit(firstAvailable);
              }
            }
          }}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
          autoFocus
        />
        {query && (
          <button
            type="button"
            className="link-picker-search-clear"
            onClick={() => {
              setQuery("");
              setPage(1);
            }}
            aria-label={t(($) => $.common.clear)}
          >
            <XIcon size={12} />
          </button>
        )}
      </div>

      {filters && filters.length > 0 && onFilterChange && (
        <div className="link-picker-filters">
          {filters.map((filter) => (
            <button
              key={filter.id}
              type="button"
              className={`link-picker-filter-chip ${activeFilter === filter.id ? "is-active" : ""}`}
              onClick={() => {
                onFilterChange(filter.id);
                setPage(1);
              }}
            >
              <span>{filter.label}</span>
              {filter.count !== undefined && (
                <span className="link-picker-filter-count">{numFmt.format(filter.count)}</span>
              )}
            </button>
          ))}
        </div>
      )}

      <div className="link-picker-list">
        {filteredItems.length === 0 ? (
          <div className="link-picker-empty">
            <p className="muted">{noResultsMessage}</p>
            {secondaryAction}
          </div>
        ) : (
          paginatedItems.map((item) => {
            const key = getKey(item);
            const linked = isAlreadyLinked(item);
            const isSelected = key === selectedKey;

            return (
              <div
                key={key}
                role="button"
                tabIndex={linked ? -1 : 0}
                className={`link-picker-row ${isSelected ? "is-selected" : ""} ${
                  linked ? "is-linked" : ""
                }`}
                onClick={() => {
                  if (linked || isSubmitting) return;
                  if (autoSubmitOnSelect) {
                    setSelectedKey(key);
                    void onSubmit(item);
                  } else {
                    setSelectedKey(isSelected ? "" : key);
                  }
                }}
                onKeyDown={(e) => {
                  if ((e.key === "Enter" || e.key === " ") && !linked && !isSubmitting) {
                    e.preventDefault();
                    if (autoSubmitOnSelect) {
                      setSelectedKey(key);
                      void onSubmit(item);
                    } else {
                      setSelectedKey(isSelected ? "" : key);
                    }
                  }
                }}
              >
                <div className="link-picker-row-content">{renderItem(item)}</div>
                <div className="link-picker-row-status">
                  {linked ? (
                    <span className="link-picker-linked-pill">{alreadyLinkedLabel}</span>
                  ) : (
                    <span className={`link-picker-check ${isSelected ? "is-checked" : ""}`} aria-hidden="true">
                      {isSelected && <CheckIcon size={12} />}
                    </span>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {totalPages > 1 && (
        <div className="link-picker-pagination">
          <button
            type="button"
            className="btn-ghost btn-icon btn-sm"
            disabled={currentPage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            aria-label={t(($) => $.common.previous)}
          >
            {dir === "rtl" ? <ChevronRightIcon size={13} /> : <ChevronLeftIcon size={13} />}
          </button>
          <span className="link-picker-page-info">
            {numFmt.format(currentPage)} / {numFmt.format(totalPages)}
          </span>
          <button
            type="button"
            className="btn-ghost btn-icon btn-sm"
            disabled={currentPage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            aria-label={t(($) => $.common.next)}
          >
            {dir === "rtl" ? <ChevronLeftIcon size={13} /> : <ChevronRightIcon size={13} />}
          </button>
        </div>
      )}

      {(secondaryAction || onCancel || !autoSubmitOnSelect || selectionHint) && (
        <div className="link-picker-footer">
          <div className="link-picker-footer-start">
            {secondaryAction}
            {autoSubmitOnSelect && selectionHint && (
              <span className="link-picker-hint">{selectionHint}</span>
            )}
          </div>
          <div className="link-picker-footer-end">
            {onCancel && cancelLabel && (
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={onCancel}
                disabled={isSubmitting}
              >
                {cancelLabel}
              </button>
            )}
            {!autoSubmitOnSelect && (
              <button
                type={asForm ? "submit" : "button"}
                className="btn-primary btn-sm"
                disabled={!selectedItem || isSubmitting}
                onClick={asForm ? undefined : () => void submitSelection()}
              >
                <LinkIcon size={13} />
                <span>{submitLabel(selectedItem)}</span>
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );

  if (asForm) {
    return (
      <form className="link-picker-form" onSubmit={(e) => void handleFormSubmit(e)}>
        {content}
      </form>
    );
  }

  return <div className="link-picker-form">{content}</div>;
}
