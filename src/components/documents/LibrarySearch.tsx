import { useId, useRef, useState, type KeyboardEvent } from "react";
import { suggestFilters, type FilterOption } from "../../lib/documents";
import { intlLocale, useI18n } from "../../lib/i18n";
import { SearchIcon, SlidersIcon, XIcon } from "../shared/Icons";

export type FilterGroup = { id: string; label: string; options: FilterOption[] };

type LibrarySearchProps = {
  query: string;
  placeholder: string;
  /** Filters in effect, shown inside the field. */
  tokens: { id: string; label: string }[];
  /** Filters that would narrow the current results. */
  groups: FilterGroup[];
  /** The same before the typed text narrows them; suggestions come from here. */
  typingGroups: FilterGroup[];
  onQuery: (query: string) => void;
  onPick: (id: string) => void;
  onRemove: (id: string) => void;
};

/**
 * The one search field of the library. Typing searches text and offers
 * matching filters; the button lists every filter with its count.
 */
export function LibrarySearch({ query, placeholder, tokens, groups, typingGroups, onQuery, onPick, onRemove }: LibrarySearchProps) {
  const { locale, t } = useI18n();
  const numFmt = new Intl.NumberFormat(intlLocale(locale));
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"closed" | "typing" | "browse">("closed");
  const [active, setActive] = useState(-1);

  const suggested = mode === "typing" ? suggestFilters(query, typingGroups.flatMap((group) => group.options)) : null;
  const shown = (mode === "closed" ? [] : suggested ? typingGroups : groups)
    .map((group) => ({ ...group, options: suggested ? group.options.filter((option) => suggested.options.includes(option)) : group.options }))
    .filter((group) => group.options.length > 0);
  const flat = shown.flatMap((group) => group.options);
  const open = flat.length > 0;
  const optionId = (id: string) => `${listId}-${id}`;

  function show(next: typeof mode) {
    setMode(next);
    setActive(-1);
  }

  function pick(id: string) {
    if (suggested) onQuery(suggested.rest);
    onPick(id);
    // The full list stays open: filters are often combined.
    show(mode === "browse" ? "browse" : "closed");
    inputRef.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        show("browse");
        return;
      }
      const next = active + (event.key === "ArrowDown" ? 1 : -1);
      const index = (next + flat.length) % flat.length;
      setActive(index);
      document.getElementById(optionId(flat[index].id))?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && open && flat[active]) {
      event.preventDefault();
      pick(flat[active].id);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      show("closed");
    } else if (event.key === "Backspace" && query === "" && tokens.length > 0) {
      onRemove(tokens[tokens.length - 1].id);
    }
  }

  return (
    <div
      ref={rootRef}
      className="docs-search"
      onBlur={(event) => {
        if (!rootRef.current?.contains(event.relatedTarget)) show("closed");
      }}
    >
      <div className="tm-search docs-search-field" onClick={(event) => event.target === event.currentTarget && inputRef.current?.focus()}>
        <SearchIcon size={16} />
        {tokens.map((token) => (
          <span key={token.id} className="docs-token">
            <span dir="auto">{token.label}</span>
            <button type="button" onClick={() => onRemove(token.id)} aria-label={t(($) => $.documents.search.remove, { name: token.label })}>
              <XIcon size={11} />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && flat[active] ? optionId(flat[active].id) : undefined}
          value={query}
          onChange={(event) => {
            onQuery(event.target.value);
            show("typing");
          }}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          aria-label={placeholder}
        />
        <button
          type="button"
          className={`tm-icon-btn ${mode === "browse" ? "is-active" : ""}`}
          aria-expanded={mode === "browse"}
          aria-label={t(($) => $.documents.search.filters)}
          title={t(($) => $.documents.search.filters)}
          onClick={() => {
            show(mode === "browse" ? "closed" : "browse");
            inputRef.current?.focus();
          }}
        >
          <SlidersIcon size={15} />
        </button>
      </div>
      {(open || mode === "browse") && (
        // Keeps focus in the field, so typing and arrows go on working.
        <div className={`docs-search-pop ${suggested ? "is-typing" : ""}`} onMouseDown={(event) => event.preventDefault()}>
          {open ? (
            <div id={listId} role="listbox" aria-label={t(($) => $.documents.search.filters)} className="docs-search-groups">
              {shown.map((group) => (
                <div key={group.id} role="group" aria-label={group.label} className="docs-search-group">
                  <h4 aria-hidden="true">{group.label}</h4>
                  {group.options.map((option) => (
                    <button
                      key={option.id}
                      id={optionId(option.id)}
                      type="button"
                      role="option"
                      tabIndex={-1}
                      aria-selected={flat[active]?.id === option.id}
                      className="tm-filter-item"
                      onClick={() => pick(option.id)}
                    >
                      <span className="tm-filter-label" dir="auto">
                        {option.label}
                      </span>
                      {/* With other words left in the field the count would not be what choosing it shows. */}
                      {!suggested?.rest && <span className="tm-filter-count">{numFmt.format(option.count)}</span>}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <p className="muted">{t(($) => $.documents.search.noFilters)}</p>
          )}
        </div>
      )}
    </div>
  );
}
