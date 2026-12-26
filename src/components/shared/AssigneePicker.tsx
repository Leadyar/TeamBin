import { useState, type FocusEvent, type KeyboardEvent } from "react";
import { useI18n } from "../../lib/i18n";
import { existingTeam } from "../../lib/myTeam";
import { getPersonDisplayName, personMatchesSearch } from "../../lib/people";
import type { Person, Team } from "../../lib/tauri";
import { CheckIcon, SearchIcon } from "./Icons";
import { PersonAvatar } from "./PersonAvatar";

type AssigneePickerProps = {
  people: Person[];
  teams?: Team[];
  /** Opens the compact menu on this team's members; everyone else is one click or a search away. */
  myTeamId?: string | null;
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
  myTeamId,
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
  const [showOthers, setShowOthers] = useState(false);
  const selectedPeople = people.filter((person) => value.includes(person.id));
  const selectedNames = selectedPeople.map(getPersonDisplayName).join(", ");
  const filteredPeople = people.filter((person) => personMatchesSearch(person, searchQuery));

  const myTeam = existingTeam(myTeamId, teams ?? []);
  const inMyTeam = (person: Person) => person.teamId === myTeam;
  const startsOnMyTeam = myTeam !== null && people.some(inMyTeam);
  const searching = searchQuery.trim() !== "";
  // Selected people always stay listed, so they can be unselected.
  const menuPeople = startsOnMyTeam
    ? [
        ...filteredPeople.filter(inMyTeam),
        ...filteredPeople.filter(
          (person) => !inMyTeam(person) && (searching || showOthers || value.includes(person.id)),
        ),
      ]
    : filteredPeople;
  const otherCount = startsOnMyTeam
    ? people.filter((person) => !inMyTeam(person) && !value.includes(person.id)).length
    : 0;

  if (people.length === 0) {
    return <span className="muted assignee-picker-empty">{label}</span>;
  }

  function close() {
    setOpen(false);
    setSearchQuery("");
    setShowOthers(false);
  }

  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) close();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") close();
  }

  function toggleOpen() {
    if (open) close();
    else setOpen(true);
  }

  function selectPerson(personId: string) {
    const nextValue = multiple
      ? toggleId(value, personId)
      : value[0] === personId
        ? []
        : [personId];
    onChange(nextValue);
    if (!multiple) close();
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
                close();
              }}
            >
              {t(($) => $.assigneePicker.clearSelection)}
            </button>
          )}
          <div className="assignee-picker-options">
            {menuPeople.length > 0 ? (
              menuPeople.map((person) => {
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
          {!searching && otherCount > 0 && (
            <button
              type="button"
              className="assignee-picker-others"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setShowOthers((current) => !current)}
            >
              {showOthers
                ? t(($) => $.assigneePicker.onlyMyTeam)
                : t(($) => $.assigneePicker.showOthers, { count: otherCount })}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

