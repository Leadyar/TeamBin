import { useState } from "react";
import { deleteWorkLocation, saveWorkLocation, setLocationPlan, type PersonAvailability, type WorkLocation, type WorkPlace } from "../../lib/tauri/availability";
import { translateValue, useI18n } from "../../lib/i18n";
import { DatePicker } from "../shared/DatePicker";
import { CheckIcon, EditIcon, HomeIcon, MapPinIcon, PlusIcon, TrashIcon } from "../shared/Icons";
import { toggleDay } from "./availabilityRules";

const PLACES: WorkPlace[] = ["on_site", "remote"];
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

type Draft = { id: string | null; location: WorkPlace; startDate: string; endDate: string; note: string };
const EMPTY_DRAFT: Draft = { id: null, location: "remote", startDate: "", endDate: "", note: "" };

type Props = {
  workspaceId: string;
  personId: string;
  availability: PersonAvailability | null;
  entries: WorkLocation[];
  /** The person's working days, in display order. */
  days: { day: number; label: string }[];
  today: string;
  busy: boolean;
  formatRange: (start: string, end: string) => string;
  /** Runs a change and reloads; `after` only when it worked. */
  run: (action: () => Promise<unknown>, after?: () => void) => Promise<void>;
};

const placeIcon = (place: WorkPlace) => (place === "remote" ? <HomeIcon size={13} /> : <MapPinIcon size={13} />);

/** On site or remote: the usual week, and the dates that differ from it. */
export function WorkLocationSection({ workspaceId, personId, availability, entries, days, today, busy, formatRange, run }: Props) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const remoteDays = availability?.remoteDays ?? null;
  const remoteCount = days.filter(({ day }) => remoteDays?.includes(day)).length;
  const usual = remoteDays === null ? "unset" : remoteCount === 0 ? "on_site" : remoteCount === days.length ? "remote" : "hybrid";
  const endDate = draft.endDate && draft.endDate >= draft.startDate ? draft.endDate : draft.startDate;
  const setPlan = (next: number[] | null) => void run(() => setLocationPlan(workspaceId, personId, next));

  const choice = (id: typeof usual, label: string, next: number[] | null) => (
    <button type="button" className={`sx-day ${usual === id ? "is-selected" : ""}`} aria-pressed={usual === id} disabled={busy} onClick={() => setPlan(next)}>
      {label}
    </button>
  );

  return (
    <>
      <div className="lb-section-head">
        <div>
          <h4>{t(($) => $.availability.location.title)}</h4>
          <p>{t(($) => $.availability.location.desc)}</p>
        </div>
      </div>
      <div className="av-choices" role="group" aria-label={t(($) => $.availability.location.usual)}>
        {choice("unset", t(($) => $.availability.location.unset), null)}
        {choice("on_site", t(($) => $.availability.location.allOnSite), [])}
        {choice("remote", t(($) => $.availability.location.allRemote), EVERY_DAY)}
      </div>
      <div className="av-places" role="group" aria-label={t(($) => $.availability.location.byDay)}>
        {days.map(({ day, label }) => {
          const place: WorkPlace | null = remoteDays === null ? null : remoteDays.includes(day) ? "remote" : "on_site";
          const name = place ? translateValue(t, "availability.location.places", place) : t(($) => $.availability.location.unset);
          return (
            <button
              key={day}
              type="button"
              className={`av-place is-${place ?? "unset"}`}
              aria-label={`${label}: ${name}`}
              title={t(($) => $.availability.location.switchDay)}
              disabled={busy}
              onClick={() => setPlan(toggleDay(remoteDays ?? [], day))}
            >
              <strong>{label}</strong>
              <span>
                {place && placeIcon(place)}
                {place ? name : "–"}
              </span>
            </button>
          );
        })}
      </div>

      <div className="sx-card sx-card-pad av-form">
        <label className="sx-field">
          <span className="sx-field-label">{t(($) => $.availability.location.exception)}</span>
          <select className="quiet-select" value={draft.location} onChange={(event) => setDraft({ ...draft, location: event.target.value as WorkPlace })}>
            {PLACES.map((place) => (
              <option key={place} value={place}>
                {translateValue(t, "availability.location.places", place)}
              </option>
            ))}
          </select>
        </label>
        <div className="sx-field">
          <span className="sx-field-label">{t(($) => $.availability.from)}</span>
          <DatePicker value={draft.startDate} onChange={(value) => setDraft({ ...draft, startDate: value })} ariaLabel={t(($) => $.availability.from)} placeholder={t(($) => $.availability.pickDate)} />
        </div>
        <div className="sx-field">
          <span className="sx-field-label">{t(($) => $.availability.to)}</span>
          <DatePicker
            value={draft.endDate}
            onChange={(value) => setDraft({ ...draft, endDate: value })}
            ariaLabel={t(($) => $.availability.to)}
            placeholder={t(($) => $.availability.sameDay)}
            clearable
          />
        </div>
        <label className="sx-field">
          <span className="sx-field-label">{t(($) => $.availability.note)}</span>
          <input className="sx-input" dir="auto" maxLength={200} value={draft.note} onChange={(event) => setDraft({ ...draft, note: event.target.value })} />
        </label>
        <div className="av-form-buttons">
          {draft.id && (
            <button type="button" className="sx-btn is-sm is-ghost" onClick={() => setDraft(EMPTY_DRAFT)}>
              {t(($) => $.availability.cancel)}
            </button>
          )}
          <button
            type="button"
            className="sx-btn is-primary is-sm"
            disabled={!draft.startDate || busy}
            onClick={() => void run(() => saveWorkLocation({ ...draft, workspaceId, personId, endDate }), () => setDraft(EMPTY_DRAFT))}
          >
            {draft.id ? <CheckIcon size={14} /> : <PlusIcon size={14} />}
            <span>{draft.id ? t(($) => $.availability.save) : t(($) => $.availability.add)}</span>
          </button>
        </div>
      </div>

      {entries.length > 0 && (
        <ul className="sx-card lb-tasks">
          {entries.map((entry) => (
            <li key={entry.id} className={`lb-task av-entry ${entry.endDate < today ? "av-past" : ""}`}>
              <span className="tp-row-copy">
                <span className="lb-task-title">{formatRange(entry.startDate, entry.endDate)}</span>
                {entry.note && (
                  <small className="tp-row-meta" dir="auto">
                    {entry.note}
                  </small>
                )}
              </span>
              <span className={`av-badge is-${entry.location}`}>
                {placeIcon(entry.location)}
                {translateValue(t, "availability.location.places", entry.location)}
              </span>
              <button
                type="button"
                className="tm-icon-btn"
                title={t(($) => $.availability.location.edit)}
                aria-label={t(($) => $.availability.location.edit)}
                onClick={() => setDraft({ id: entry.id, location: entry.location, startDate: entry.startDate, endDate: entry.endDate, note: entry.note })}
              >
                <EditIcon size={14} />
              </button>
              <button
                type="button"
                className="tm-icon-btn is-danger"
                title={t(($) => $.availability.location.delete)}
                aria-label={t(($) => $.availability.location.delete)}
                disabled={busy}
                onClick={() => void run(() => deleteWorkLocation(workspaceId, entry.id), () => draft.id === entry.id && setDraft(EMPTY_DRAFT))}
              >
                <TrashIcon size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
