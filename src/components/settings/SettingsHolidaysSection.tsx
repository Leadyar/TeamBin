import { useCallback, useEffect, useMemo, useState } from "react";
import { deleteHoliday, listHolidays, saveHoliday, type Holiday } from "../../lib/tauri/availability";
import { formatCommandError } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { formatDateKeyShort } from "../../lib/jalali";
import { dateKeysBetween } from "../availability/availabilityRules";
import { DatePicker } from "../shared/DatePicker";
import { AlertCircleIcon, PlusIcon, TrashIcon } from "../shared/Icons";
import { SettingsGroup, SettingsRow } from "../shared/SettingsLayout";

/**
 * Workspace holidays: days nobody is expected to work. They are entered by
 * hand (lunar holidays move every year), one day or a range at a time.
 */
export function SettingsHolidaysSection({ workspaceId, today }: { workspaceId: string; today: string }) {
  const { t, locale, calendarSystem } = useI18n();
  const [holidays, setHolidays] = useState<Holiday[] | null>(null);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [name, setName] = useState("");
  const [showPast, setShowPast] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setHolidays(await listHolidays(workspaceId));
      setError(null);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }, [workspaceId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const days = start ? dateKeysBetween(start, end && end >= start ? end : start) : [];
  const canAdd = days.length > 0 && name.trim().length > 0 && !busy;

  async function add() {
    if (!canAdd) return;
    setBusy(true);
    try {
      for (const day of days) await saveHoliday(workspaceId, day, name.trim());
      setStart("");
      setEnd("");
      setName("");
      await refresh();
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setBusy(false);
    }
  }

  async function remove(holiday: Holiday) {
    setBusy(true);
    try {
      await deleteHoliday(workspaceId, holiday.id);
      await refresh();
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setBusy(false);
    }
  }

  const { upcoming, past } = useMemo(() => {
    const all = holidays ?? [];
    return { upcoming: all.filter((h) => h.date >= today), past: all.filter((h) => h.date < today).reverse() };
  }, [holidays, today]);
  const shown = showPast ? [...upcoming, ...past] : upcoming;

  return (
    <>
      <SettingsGroup title={t(($) => $.settings.holidays.addTitle)} description={t(($) => $.settings.holidays.addDesc)}>
        <div className="sx-card sx-card-pad">
          <div className="sx-field-grid av-holiday-form">
            <div className="sx-field">
              <span className="sx-field-label">{t(($) => $.settings.holidays.from)}</span>
              <DatePicker value={start} onChange={setStart} ariaLabel={t(($) => $.settings.holidays.from)}
                placeholder={t(($) => $.availability.pickDate)}
                yearSelect
              />
            </div>
            <div className="sx-field">
              <span className="sx-field-label">{t(($) => $.settings.holidays.to)}</span>
              <DatePicker
                value={end}
                onChange={setEnd}
                ariaLabel={t(($) => $.settings.holidays.to)}
                placeholder={t(($) => $.settings.holidays.toPlaceholder)}
                clearable
              />
            </div>
            <label className="sx-field">
              <span className="sx-field-label">{t(($) => $.settings.holidays.name)}</span>
              <input
                className="sx-input"
                value={name}
                dir="auto"
                maxLength={80}
                placeholder={t(($) => $.settings.holidays.namePlaceholder)}
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void add();
                }}
              />
            </label>
          </div>
          <div className="av-form-actions">
            <span className="sx-hint">
              {days.length > 1 ? t(($) => $.settings.holidays.daysSelected, { count: days.length }) : ""}
            </span>
            <button type="button" className="sx-btn is-primary is-sm" disabled={!canAdd} onClick={() => void add()}>
              <PlusIcon size={14} />
              <span>{t(($) => $.settings.holidays.add)}</span>
            </button>
          </div>
        </div>
        {error && (
          <p className="sx-msg is-error" role="alert">
            <AlertCircleIcon size={15} />
            <span>{error}</span>
          </p>
        )}
      </SettingsGroup>

      <SettingsGroup
        title={t(($) => $.settings.holidays.listTitle)}
        description={t(($) => $.settings.holidays.listDesc)}
        aside={
          past.length > 0 ? (
            <button type="button" className="sx-btn is-sm is-ghost" onClick={() => setShowPast((v) => !v)}>
              {showPast ? t(($) => $.settings.holidays.hidePast) : t(($) => $.settings.holidays.showPast, { count: past.length })}
            </button>
          ) : undefined
        }
      >
        {!holidays ? (
          <p className="sx-hint">{t(($) => $.settings.holidays.loading)}</p>
        ) : shown.length === 0 ? (
          <div className="sx-empty">
            <p>{t(($) => $.settings.holidays.empty)}</p>
          </div>
        ) : (
          <div className="sx-card">
            {shown.map((holiday) => (
              <div key={holiday.id} className={holiday.date < today ? "av-past" : undefined}>
                <SettingsRow label={holiday.name} hint={formatDateKeyShort(holiday.date, locale, calendarSystem)}>
                  <button
                    type="button"
                    className="sx-btn is-sm is-ghost"
                    disabled={busy}
                    onClick={() => void remove(holiday)}
                    aria-label={t(($) => $.settings.holidays.remove, { name: holiday.name })}
                    title={t(($) => $.settings.holidays.remove, { name: holiday.name })}
                  >
                    <TrashIcon size={14} />
                  </button>
                </SettingsRow>
              </div>
            ))}
          </div>
        )}
      </SettingsGroup>
    </>
  );
}
