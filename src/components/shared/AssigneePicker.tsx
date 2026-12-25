import { useState, type FocusEvent, type KeyboardEvent } from "react";
import { useI18n } from "../../lib/i18n";
import { getPersonDisplayName, personMatchesSearch } from "../../lib/people";
import type { Person, Team } from "../../lib/tauri";
import { CheckIcon, SearchIcon } from "./Icons";
import { PersonAvatar } from "./PersonAvatar";

type AssigneePickerProps = {
  people: Person[];
  teams?: Team[];
  value: string[];
  onChange: (ids: string[]) => void;
  label: string;
  compact?: boolean;
  multiple?: boolean;
  className?: string;
};

function toggleId(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((current) => current !== id) : [...ids, id];
}

export function AssigneePicker({
  people,
  teams,
  value,
  onChange,
  label,
  compact = false,
  multiple = true,
  className = "",
}: AssigneePickerProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const selectedPeople = people.filter((person) => value.includes(person.id));
  const selectedNames = selectedPeople.map(getPersonDisplayName).join(", ");
  const filteredPeople = people.filter((person) => personMatchesSearch(person, searchQuery));

  if (people.length === 0) {
    return <span className="muted assignee-picker-empty">{label}</span>;
  }

  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setOpen(false);
      setSearchQuery("");
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      setOpen(false);
      setSearchQuery("");
    }
  }

  function toggleOpen() {
    setOpen((current) => {
      if (current) setSearchQuery("");
      return !current;
    });
  }

  function selectPerson(personId: string) {
    const nextValue = multiple
      ? toggleId(value, personId)
      : value[0] === personId
        ? []
        : [personId];
    onChange(nextValue);
    if (!multiple) {
      setOpen(false);
      setSearchQuery("");
    }
  }

  return (
    <div
      className={`assignee-picker ${compact ? "is-compact" : ""} ${open ? "is-open" : ""} ${className}`.trim()}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
    >
      {compact ? (
        <button
          type="button"
          className="assignee-picker-trigger"
          aria-label={selectedNames ? `${label}: ${selectedNames}` : label}
          aria-expanded={open}
          title={selectedNames || label}
          onClick={toggleOpen}
        >
          {selectedPeople.length > 0 ? (
            <>
              <span className="assignee-picker-avatar-stack" aria-hidden="true">
                {selectedPeople.slice(0, 3).map((person) => (
                  <PersonAvatar key={person.id} person={person} teams={teams} size={20} showTooltip={false} />
                ))}
              </span>
              <span className="assignee-picker-selected-names" title={selectedNames}>
                {selectedNames}
              </span>
            </>
          ) : (
            <span className="assignee-picker-placeholder">{label}</span>
          )}
          <span className="assignee-picker-caret" aria-hidden="true">▾</span>
        </button>
      ) : (
        <div className="assignee-picker-chips" role="group" aria-label={label}>
          {filteredPeople.map((person) => {
            const selected = value.includes(person.id);
            return (
              <button
                key={person.id}
                type="button"
                className={`assignee-pick-chip ${selected ? "is-selected" : ""}`}
                aria-pressed={selected}
                onClick={() => selectPerson(person.id)}
              >
                <PersonAvatar person={person} teams={teams} size={20} showTooltip={false} />
                <span>{getPersonDisplayName(person)}</span>
                {selected && (
                  <span className="icon-inline tone-accent" aria-hidden="true">
                    <CheckIcon size={12} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {compact && open && (
        <div className="assignee-picker-menu" role="group" aria-label={label}>
          <div className="assignee-picker-search">
            <SearchIcon size={14} aria-hidden="true" />
            <span className="sr-only">{t(($) => $.assigneePicker.searchLabel)}</span>
            <input
              type="search"
              value={searchQuery}
              autoFocus
              placeholder={t(($) => $.assigneePicker.searchPlaceholder)}
              aria-label={t(($) => $.assigneePicker.searchLabel)}
              onChange={(event) => setSearchQuery(event.target.value)}
            />
          </div>
          {value.length > 0 && (
            <button
              type="button"
              className="assignee-picker-clear"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onChange([]);
                setOpen(false);
                setSearchQuery("");
              }}
            >
              {t(($) => $.assigneePicker.clearSelection)}
            </button>
          )}
          <div className="assignee-picker-options">
            {filteredPeople.length > 0 ? (
              filteredPeople.map((person) => {
                const selected = value.includes(person.id);
                return (
                  <button
                    key={person.id}
                    type="button"
                    className={`assignee-picker-option ${selected ? "is-selected" : ""}`}
                    aria-pressed={selected}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => selectPerson(person.id)}
                  >
                    <PersonAvatar person={person} teams={teams} size={22} showTooltip={false} />
                    <span>{getPersonDisplayName(person)}</span>
                    {selected && (
                      <span className="assignee-picker-option-check" aria-hidden="true">
                        <CheckIcon size={12} />
                      </span>
                    )}
                  </button>
                );
              })
            ) : (
              <span className="assignee-picker-no-results">{t(($) => $.assigneePicker.noResults)}</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

