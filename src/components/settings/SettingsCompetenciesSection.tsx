import { useCallback, useEffect, useState } from "react";
import {
  archiveCompetency,
  listCompetencies,
  reorderCompetencies,
  resetCompetencies,
  saveCompetency,
  type Competency,
} from "../../lib/tauri/competencies";
import { BAND_KEYS, BAND_RANGES, MISALIGNED_GAP, resolveCompetency, type BandKey } from "../../lib/competencies";
import { formatCommandError } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import {
  AlertCircleIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  EditIcon,
  PlusIcon,
  RotateCcwIcon,
  TrashIcon,
} from "../shared/Icons";
import { SettingsGroup } from "../shared/SettingsLayout";

type Draft = {
  id: string | null;
  builtin: boolean;
  name: string;
  definition: string;
  bands: Record<BandKey, string>;
  enabled: boolean;
};

/**
 * Competencies scored in every 1:1. Built-in ones keep their text in the
 * language files until the lead rewrites them; removing one only hides it
 * from new 1:1s.
 */
export function SettingsCompetenciesSection({ workspaceId }: { workspaceId: string }) {
  const { t } = useI18n();
  const [list, setList] = useState<Competency[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirm, setConfirm] = useState<"reset" | string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setList(await listCompetencies(workspaceId));
      setError(null);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }, [workspaceId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    try {
      await action();
      await refresh();
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setBusy(false);
    }
  }

  const active = (list ?? []).filter((item) => !item.archivedAt);
  const enabledCount = active.filter((item) => item.enabled).length;

  function edit(item: Competency | null) {
    setConfirm(null);
    if (!item) {
      setDraft({ id: null, builtin: false, name: "", definition: "", bands: { low: "", mid: "", good: "", top: "" }, enabled: true });
      return;
    }
    setDraft({
      id: item.id,
      builtin: item.builtinKey !== null,
      name: item.name ?? "",
      definition: item.definition ?? "",
      bands: { low: item.bandLow ?? "", mid: item.bandMid ?? "", good: item.bandGood ?? "", top: item.bandTop ?? "" },
      enabled: item.enabled,
    });
  }

  function save(next: Draft) {
    void run(async () => {
      await saveCompetency({
        workspaceId,
        id: next.id,
        name: next.name,
        definition: next.definition,
        bandLow: next.bands.low,
        bandMid: next.bands.mid,
        bandGood: next.bands.good,
        bandTop: next.bands.top,
        enabled: next.enabled,
      });
      setDraft(null);
    });
  }

  function toggle(item: Competency) {
    void run(() =>
      saveCompetency({
        workspaceId,
        id: item.id,
        name: item.name,
        definition: item.definition,
        bandLow: item.bandLow,
        bandMid: item.bandMid,
        bandGood: item.bandGood,
        bandTop: item.bandTop,
        enabled: !item.enabled,
      }),
    );
  }

  function move(index: number, by: -1 | 1) {
    const ids = active.map((item) => item.id);
    const target = index + by;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    void run(() => reorderCompetencies(workspaceId, ids));
  }

  return (
    <SettingsGroup
      title={t(($) => $.settings.competencies.title)}
      description={t(($) => $.settings.competencies.desc, { gap: MISALIGNED_GAP })}
      aside={
        confirm === "reset" ? undefined : (
          <button type="button" className="sx-btn is-sm is-ghost" disabled={busy || !list} onClick={() => setConfirm("reset")}>
            <RotateCcwIcon size={14} />
            <span>{t(($) => $.settings.competencies.reset)}</span>
          </button>
        )
      }
    >
      {confirm === "reset" && (
        <div className="sx-msg cp-confirm" role="alert">
          <span>{t(($) => $.settings.competencies.resetConfirm)}</span>
          <button
            type="button"
            className="sx-btn is-sm is-primary"
            disabled={busy}
            onClick={() => {
              setConfirm(null);
              setDraft(null);
              void run(() => resetCompetencies(workspaceId));
            }}
          >
            {t(($) => $.settings.competencies.resetYes)}
          </button>
          <button type="button" className="sx-btn is-sm is-ghost" onClick={() => setConfirm(null)}>
            {t(($) => $.common.cancel)}
          </button>
        </div>
      )}
      {error && (
        <p className="sx-msg is-error" role="alert">
          <AlertCircleIcon size={15} />
          <span>{error}</span>
        </p>
      )}
      {!list ? (
        <p className="sx-hint">{t(($) => $.settings.competencies.loading)}</p>
      ) : (
        <>
          <p className="sx-hint">{t(($) => $.settings.competencies.count, { count: enabledCount })}</p>
          <div className="sx-card">
            {active.map((item, index) => {
              const text = resolveCompetency(item, t);
              const labelId = `cp-${item.id}`;
              if (draft?.id === item.id) {
                return <Editor key={item.id} draft={draft} builtin={text} busy={busy} onChange={setDraft} onSave={save} onCancel={() => setDraft(null)} />;
              }
              return (
                <div key={item.id} className={`sx-row cp-row${item.enabled ? "" : " is-off"}`}>
                  <div className="cp-move">
                    <button
                      type="button"
                      className="sx-btn is-sm is-ghost"
                      disabled={busy || index === 0}
                      onClick={() => move(index, -1)}
                      aria-label={t(($) => $.settings.competencies.moveUp, { name: text.name })}
                      title={t(($) => $.settings.competencies.moveUp, { name: text.name })}
                    >
                      <ChevronUpIcon size={14} />
                    </button>
                    <button
                      type="button"
                      className="sx-btn is-sm is-ghost"
                      disabled={busy || index === active.length - 1}
                      onClick={() => move(index, 1)}
                      aria-label={t(($) => $.settings.competencies.moveDown, { name: text.name })}
                      title={t(($) => $.settings.competencies.moveDown, { name: text.name })}
                    >
                      <ChevronDownIcon size={14} />
                    </button>
                  </div>
                  <div className="sx-row-copy">
                    <span className="sx-row-label" id={labelId}>
                      {text.name}
                      {(item.name || item.definition || item.bandLow || item.bandMid || item.bandGood || item.bandTop) &&
                        item.builtinKey && <span className="sx-count">{t(($) => $.settings.competencies.edited)}</span>}
                    </span>
                    <span className="sx-row-hint">{text.definition}</span>
                  </div>
                  <div className="sx-row-control">
                    {confirm === item.id ? (
                      <>
                        <span className="sx-hint">{t(($) => $.settings.competencies.removeConfirm)}</span>
                        <button
                          type="button"
                          className="sx-btn is-sm is-danger"
                          disabled={busy}
                          onClick={() => {
                            setConfirm(null);
                            void run(() => archiveCompetency(workspaceId, item.id));
                          }}
                        >
                          {t(($) => $.settings.competencies.removeYes)}
                        </button>
                        <button type="button" className="sx-btn is-sm is-ghost" onClick={() => setConfirm(null)}>
                          {t(($) => $.common.cancel)}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="sx-btn is-sm is-ghost"
                          disabled={busy}
                          onClick={() => edit(item)}
                          aria-label={t(($) => $.settings.competencies.edit, { name: text.name })}
                          title={t(($) => $.settings.competencies.edit, { name: text.name })}
                        >
                          <EditIcon size={14} />
                        </button>
                        {text.custom && (
                          <button
                            type="button"
                            className="sx-btn is-sm is-ghost"
                            disabled={busy}
                            onClick={() => setConfirm(item.id)}
                            aria-label={t(($) => $.settings.competencies.remove, { name: text.name })}
                            title={t(($) => $.settings.competencies.remove, { name: text.name })}
                          >
                            <TrashIcon size={14} />
                          </button>
                        )}
                        <label className="sx-switch">
                          <input
                            type="checkbox"
                            role="switch"
                            aria-labelledby={labelId}
                            checked={item.enabled}
                            disabled={busy}
                            onChange={() => toggle(item)}
                          />
                          <span className="sx-switch-track" aria-hidden="true" />
                          <span className="sx-visually-hidden">
                            {item.enabled ? t(($) => $.common.active) : t(($) => $.common.disabled)}
                          </span>
                        </label>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
            {draft && draft.id === null && (
              <Editor draft={draft} builtin={null} busy={busy} onChange={setDraft} onSave={save} onCancel={() => setDraft(null)} />
            )}
          </div>
          {!draft && (
            <div className="cp-add">
              <button type="button" className="sx-btn is-sm" disabled={busy} onClick={() => edit(null)}>
                <PlusIcon size={14} />
                <span>{t(($) => $.settings.competencies.add)}</span>
              </button>
            </div>
          )}
        </>
      )}
    </SettingsGroup>
  );
}

function Editor({
  draft,
  builtin,
  busy,
  onChange,
  onSave,
  onCancel,
}: {
  draft: Draft;
  /** The built-in text, shown as placeholders; null for the lead's own competencies. */
  builtin: ReturnType<typeof resolveCompetency> | null;
  busy: boolean;
  onChange: (draft: Draft) => void;
  onSave: (draft: Draft) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const fallback = builtin && draft.builtin ? builtin : null;
  const canSave = !busy && (draft.builtin || draft.name.trim().length > 0);
  return (
    <div className="sx-card-pad cp-editor">
      {draft.builtin && <p className="sx-hint">{t(($) => $.settings.competencies.builtinHint)}</p>}
      <label className="sx-field">
        <span className="sx-field-label">{t(($) => $.settings.competencies.name)}</span>
        <input
          className="sx-input"
          dir="auto"
          maxLength={80}
          value={draft.name}
          placeholder={fallback?.name ?? t(($) => $.settings.competencies.namePlaceholder)}
          onChange={(event) => onChange({ ...draft, name: event.target.value })}
        />
      </label>
      <label className="sx-field">
        <span className="sx-field-label">{t(($) => $.settings.competencies.definition)}</span>
        <textarea
          className="sx-input cp-text"
          dir="auto"
          rows={2}
          maxLength={400}
          value={draft.definition}
          placeholder={fallback?.definition ?? t(($) => $.settings.competencies.definitionPlaceholder)}
          onChange={(event) => onChange({ ...draft, definition: event.target.value })}
        />
      </label>
      <div className="cp-bands">
        {BAND_KEYS.map((band) => {
          const [from, to] = BAND_RANGES[band];
          return (
            <label key={band} className="sx-field">
              <span className="sx-field-label">{t(($) => $.settings.competencies.band, { from, to })}</span>
              <textarea
                className="sx-input cp-text"
                dir="auto"
                rows={2}
                maxLength={300}
                value={draft.bands[band]}
                placeholder={fallback?.bands[band] ?? ""}
                onChange={(event) => onChange({ ...draft, bands: { ...draft.bands, [band]: event.target.value } })}
              />
            </label>
          );
        })}
      </div>
      <div className="av-form-actions">
        <span />
        <div className="cp-editor-actions">
          <button type="button" className="sx-btn is-sm is-ghost" onClick={onCancel}>
            {t(($) => $.common.cancel)}
          </button>
          <button type="button" className="sx-btn is-sm is-primary" disabled={!canSave} onClick={() => onSave(draft)}>
            {t(($) => $.settings.competencies.save)}
          </button>
        </div>
      </div>
    </div>
  );
}
