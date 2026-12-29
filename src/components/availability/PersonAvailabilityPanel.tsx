import { useCallback, useEffect, useState } from "react";
import {
  deleteHourLeave,
  deleteTimeOff,
  listHourLeave,
  listTimeOff,
  listWorkLocations,
  saveHourLeave,
  saveTimeOff,
  setPersonSchedule,
  type HourLeave,
  type PersonAvailability,
  type TimeOff,
  type TimeOffKind,
  type WorkLocation,
} from "../../lib/tauri/availability";
import { formatCommandError } from "../../lib/format";
import { intlLocale, translateValue, useI18n } from "../../lib/i18n";
import { formatDateKeyShort } from "../../lib/jalali";
import { DatePicker } from "../shared/DatePicker";
import { AlertCircleIcon, CheckIcon, EditIcon, PlusIcon, TrashIcon } from "../shared/Icons";
import { TimePicker } from "../shared/TimePicker";
import { WorkLocationSection } from "./WorkLocationSection";
import { describeWorkingDays, hoursText, minutesBetween, toggleDay, weekdayOptions } from "./availabilityRules";

const KINDS: TimeOffKind[] = ["vacation", "sick", "other"];

type Draft = {
  id: string | null;
  /** Some hours of one day, instead of whole days. */
  partOfDay: boolean;
  kind: TimeOffKind;
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  note: string;
};
const EMPTY_DRAFT: Draft = { id: null, partOfDay: false, kind: "vacation", startDate: "", endDate: "", startTime: "09:00", endTime: "11:00", note: "" };

/** A line of the leave log: whole days, or some hours of one day. */
type Leave = Pick<TimeOff, "id" | "kind" | "startDate" | "endDate" | "note"> & { hours: HourLeave | null };

type Props = {
  workspaceId: string;
  personId: string;
  /** This person's row from the availability overview for the profile period. */
  availability: PersonAvailability | null;
  workspaceWorkingDays: number[];
  today: string;
  onChanged: () => void;
};

/** A person's working days, work location, and time off, with what they leave for the period. */
export function PersonAvailabilityPanel({ workspaceId, personId, availability, workspaceWorkingDays, today, onChanged }: Props) {
  const { t, locale, calendarSystem } = useI18n();
  const [entries, setEntries] = useState<Leave[]>([]);
  const [locations, setLocations] = useState<WorkLocation[]>([]);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const options = weekdayOptions(t, calendarSystem);
  const ownDays = availability?.workingDays ?? null;
  const effectiveDays = ownDays ?? workspaceWorkingDays;
  const formatDay = (key: string) => formatDateKeyShort(key, locale, calendarSystem);
  const digits = new Intl.NumberFormat(intlLocale(locale), { minimumIntegerDigits: 2, useGrouping: false });
  const clock = (time: string) => time.split(":").map((part) => digits.format(Number(part))).join(":");

  const refresh = useCallback(async () => {
    try {
      const [daysOff, hourLeave, places] = await Promise.all([
        listTimeOff(workspaceId, personId),
        listHourLeave(workspaceId, personId),
        listWorkLocations(workspaceId, personId),
      ]);
      const log: Leave[] = [
        ...daysOff.map((entry) => ({ ...entry, hours: null })),
        ...hourLeave.map((entry) => ({ ...entry, startDate: entry.date, endDate: entry.date, hours: entry })),
      ];
      const start = (entry: Leave) => entry.startDate + (entry.hours?.startTime ?? "");
      setEntries(log.sort((a, b) => start(b).localeCompare(start(a))));
      setLocations(places);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }, [workspaceId, personId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function run(action: () => Promise<unknown>, after?: () => void) {
    setBusy(true);
    try {
      await action();
      setError(null);
      after?.();
      await refresh();
      onChanged();
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setBusy(false);
    }
  }

  function changeDays(day: number) {
    const next = toggleDay(effectiveDays, day);
    if (next.length === 0) return;
    const sameAsWorkspace = next.length === workspaceWorkingDays.length && next.every((d) => workspaceWorkingDays.includes(d));
    void run(() => setPersonSchedule(workspaceId, personId, sameAsWorkspace ? null : next));
  }

  const endDate = draft.endDate && draft.endDate >= draft.startDate ? draft.endDate : draft.startDate;
  const draftMinutes = minutesBetween(draft.startTime, draft.endTime);
  const canSave = Boolean(draft.startDate) && !busy && (!draft.partOfDay || draftMinutes > 0);
  const upcoming = entries.filter((entry) => entry.endDate >= today);
  const past = entries.filter((entry) => entry.endDate < today);
  const days = availability?.days;

  const formatRange = (start: string, end: string) =>
    start === end ? formatDay(start) : t(($) => $.availability.range, { from: formatDay(start), to: formatDay(end) });

  const entryRow = (entry: Leave) => (
    <li key={entry.id} className={`lb-task av-entry ${entry.endDate < today ? "av-past" : ""}`}>
      <span className="tp-row-copy">
        <span className="lb-task-title">
          {formatRange(entry.startDate, entry.endDate)}
          {entry.hours && (
            <span className="av-hours">
              <bdi>{t(($) => $.availability.range, { from: clock(entry.hours.startTime), to: clock(entry.hours.endTime) })}</bdi>
              {" · "}
              {hoursText(minutesBetween(entry.hours.startTime, entry.hours.endTime), t)}
            </span>
          )}
        </span>
        {entry.note && (
          <small className="tp-row-meta" dir="auto">
            {entry.note}
          </small>
        )}
      </span>
      {!entry.hours && entry.startDate <= today && today <= entry.endDate && <span className="badge warning">{t(($) => $.availability.awayNow)}</span>}
      <span className={`av-kind is-${entry.kind}`}>{translateValue(t, "availability.kinds", entry.kind)}</span>
      <button
        type="button"
        className="tm-icon-btn"
        title={t(($) => $.availability.edit)}
        aria-label={t(($) => $.availability.edit)}
        onClick={() =>
          setDraft({
            ...EMPTY_DRAFT,
            id: entry.id,
            partOfDay: entry.hours !== null,
            kind: entry.kind,
            startDate: entry.startDate,
            endDate: entry.endDate,
            note: entry.note,
            ...(entry.hours && { startTime: entry.hours.startTime, endTime: entry.hours.endTime }),
          })
        }
      >
        <EditIcon size={14} />
      </button>
      <button
        type="button"
        className="tm-icon-btn is-danger"
        title={t(($) => $.availability.delete)}
        aria-label={t(($) => $.availability.delete)}
        disabled={busy}
        onClick={() => void run(() => (entry.hours ? deleteHourLeave : deleteTimeOff)(workspaceId, entry.id), () => draft.id === entry.id && setDraft(EMPTY_DRAFT))}
      >
        <TrashIcon size={14} />
      </button>
    </li>
  );

  return (
    <div className="pp-section av-panel">
      {error && (
        <p className="sx-msg is-error" role="alert">
          <AlertCircleIcon size={15} />
          <span>{error}</span>
        </p>
      )}

      {days && (
        <dl className="mt-brief-stats pp-stats av-stats">
          <div>
            <dt>{t(($) => $.availability.available)}</dt>
            <dd>{t(($) => $.availability.ofDays, { available: days.available, scheduled: days.scheduled })}</dd>
          </div>
          <div>
            <dt>{t(($) => $.availability.timeOffDays)}</dt>
            <dd>{days.timeOff}</dd>
          </div>
          <div>
            <dt>{t(($) => $.availability.holidayDays)}</dt>
            <dd>{days.holidays}</dd>
          </div>
          <div>
            <dt>{t(($) => $.availability.hourLeave)}</dt>
            <dd>{hoursText(availability.hourLeaveMinutes, t)}</dd>
          </div>
          {availability.onSite + availability.remote > 0 && (
            <div>
              <dt>{t(($) => $.availability.location.onSiteRemote)}</dt>
              <dd>{t(($) => $.availability.location.counts, { onSite: availability.onSite, remote: availability.remote })}</dd>
            </div>
          )}
        </dl>
      )}
      <p className="sx-hint">{t(($) => $.availability.notMeasured)}</p>

      <div className="lb-section-head">
        <div>
          <h4>{t(($) => $.availability.workingDays)}</h4>
          <p>
            {ownDays
              ? t(($) => $.availability.ownDays)
              : t(($) => $.availability.workspaceDays, { days: describeWorkingDays(workspaceWorkingDays, options) })}
          </p>
        </div>
        {ownDays && (
          <button type="button" className="sx-btn is-sm" disabled={busy} onClick={() => void run(() => setPersonSchedule(workspaceId, personId, null))}>
            {t(($) => $.availability.useWorkspaceDays)}
          </button>
        )}
      </div>
      <div className="sx-week av-week" role="group" aria-label={t(($) => $.availability.workingDays)}>
        {options.map(({ day, label }) => {
          const selected = effectiveDays.includes(day);
          return (
            <button
              key={day}
              type="button"
              className={`sx-day ${selected ? "is-selected" : ""}`}
              aria-pressed={selected}
              disabled={busy}
              onClick={() => changeDays(day)}
            >
              <span>{label}</span>
              {selected && <CheckIcon size={12} />}
            </button>
          );
        })}
      </div>

      <WorkLocationSection
        workspaceId={workspaceId}
        personId={personId}
        availability={availability}
        entries={locations}
        days={options.filter(({ day }) => effectiveDays.includes(day))}
        today={today}
        busy={busy}
        formatRange={formatRange}
        run={run}
      />

      <div className="lb-section-head">
        <div>
          <h4>{t(($) => $.availability.timeOff)}</h4>
          <p>{t(($) => $.availability.timeOffDesc)}</p>
        </div>
      </div>
      <div className="av-choices" role="group" aria-label={t(($) => $.availability.length)}>
        {[false, true].map((partOfDay) => (
          <button
            key={String(partOfDay)}
            type="button"
            className={`sx-day ${draft.partOfDay === partOfDay ? "is-selected" : ""}`}
            aria-pressed={draft.partOfDay === partOfDay}
            disabled={draft.id !== null}
            onClick={() => setDraft({ ...draft, partOfDay })}
          >
            {partOfDay ? t(($) => $.availability.partOfDay) : t(($) => $.availability.wholeDays)}
          </button>
        ))}
      </div>
      <div className="sx-card sx-card-pad av-form">
        <label className="sx-field">
          <span className="sx-field-label">{t(($) => $.availability.kind)}</span>
          <select className="quiet-select" value={draft.kind} onChange={(event) => setDraft({ ...draft, kind: event.target.value as TimeOffKind })}>
            {KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {translateValue(t, "availability.kinds", kind)}
              </option>
            ))}
          </select>
        </label>
        <div className="sx-field">
          <span className="sx-field-label">{draft.partOfDay ? t(($) => $.availability.date) : t(($) => $.availability.from)}</span>
          <DatePicker value={draft.startDate} onChange={(value) => setDraft({ ...draft, startDate: value })} ariaLabel={draft.partOfDay ? t(($) => $.availability.date) : t(($) => $.availability.from)} placeholder={t(($) => $.availability.pickDate)} />
        </div>
        {draft.partOfDay ? (
          <>
            <div className="sx-field">
              <span className="sx-field-label">{t(($) => $.availability.startTime)}</span>
              <TimePicker value={draft.startTime} onChange={(startTime) => setDraft({ ...draft, startTime })} ariaLabel={t(($) => $.availability.startTime)} />
            </div>
            <div className="sx-field">
              <span className="sx-field-label">
                {t(($) => $.availability.endTime)}
                {draftMinutes > 0 && ` (${hoursText(draftMinutes, t)})`}
              </span>
              <TimePicker value={draft.endTime} onChange={(endTime) => setDraft({ ...draft, endTime })} ariaLabel={t(($) => $.availability.endTime)} />
            </div>
          </>
        ) : (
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
        )}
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
            disabled={!canSave}
            onClick={() =>
              void run(
                () =>
                  draft.partOfDay
                    ? saveHourLeave({
                        workspaceId,
                        id: draft.id,
                        personId,
                        kind: draft.kind,
                        date: draft.startDate,
                        startTime: draft.startTime,
                        endTime: draft.endTime,
                        note: draft.note,
                      })
                    : saveTimeOff({ workspaceId, id: draft.id, personId, kind: draft.kind, startDate: draft.startDate, endDate, note: draft.note }),
                () => setDraft({ ...EMPTY_DRAFT, partOfDay: draft.partOfDay }),
              )
            }
          >
            {draft.id ? <CheckIcon size={14} /> : <PlusIcon size={14} />}
            <span>{draft.id ? t(($) => $.availability.save) : t(($) => $.availability.add)}</span>
          </button>
        </div>
      </div>

      {upcoming.length === 0 && past.length === 0 ? (
        <div className="sx-empty lb-empty">
          <p>{t(($) => $.availability.empty)}</p>
        </div>
      ) : (
        <ul className="sx-card lb-tasks">{[...upcoming.slice().reverse(), ...past].map(entryRow)}</ul>
      )}
    </div>
  );
}
