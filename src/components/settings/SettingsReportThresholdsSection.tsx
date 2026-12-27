import { useEffect, useState, type FormEvent } from "react";
import { useI18n } from "../../lib/i18n";
import { formatCommandError } from "../../lib/format";
import type { PersonalReportThresholds } from "../../lib/tauri";
import {
  DEFAULT_REPORT_THRESHOLDS,
  REPORT_THRESHOLDS_CHANGED_EVENT,
  getStoredReportThresholds,
  saveReportThresholds,
} from "../../lib/analyticsSettings";
import { SettingsGroup } from "../shared/SettingsLayout";

type ThresholdKey = keyof PersonalReportThresholds;
type FieldKind = "days" | "count" | "percent";

/** Edited fields in display order; percent fields hold 0–1 ratios. */
export const THRESHOLD_FIELDS: Array<{ key: ThresholdKey; kind: FieldKind; min: number; max: number }> = [
  { key: "stalledWorkingDays", kind: "days", min: 0.5, max: 60 },
  { key: "waitingWorkingDays", kind: "days", min: 0.5, max: 60 },
  { key: "developmentWorkingDays", kind: "days", min: 0.5, max: 60 },
  { key: "testingWorkingDays", kind: "days", min: 0.5, max: 60 },
  { key: "waitingDeployWorkingDays", kind: "days", min: 0.5, max: 60 },
  { key: "repeatPostponementCount", kind: "count", min: 1, max: 50 },
  { key: "wipLimit", kind: "count", min: 1, max: 50 },
  { key: "onTimeTarget", kind: "percent", min: 0, max: 100 },
  { key: "firstPassTarget", kind: "percent", min: 0, max: 100 },
  { key: "postponementRateLimit", kind: "percent", min: 0, max: 100 },
  { key: "evidenceCoverageTarget", kind: "percent", min: 0, max: 100 },
  { key: "timeTrackingTarget", kind: "percent", min: 0, max: 100 },
  { key: "minSample", kind: "count", min: 1, max: 100 },
];

type Draft = Record<ThresholdKey, string>;

export function thresholdsToDraft(thresholds: PersonalReportThresholds): Draft {
  const draft = {} as Draft;
  for (const field of THRESHOLD_FIELDS) {
    const value = thresholds[field.key];
    draft[field.key] = String(field.kind === "percent" ? Math.round(value * 100) : value);
  }
  return draft;
}

/** Parses the form; null when any field is empty, not a number, or out of range. */
export function draftToThresholds(draft: Draft): PersonalReportThresholds | null {
  const result = { ...DEFAULT_REPORT_THRESHOLDS };
  for (const field of THRESHOLD_FIELDS) {
    const raw = draft[field.key].trim();
    const value = Number(raw);
    if (raw === "" || !Number.isFinite(value) || value < field.min || value > field.max) return null;
    if (field.kind === "count" && !Number.isInteger(value)) return null;
    result[field.key] = field.kind === "percent" ? value / 100 : value;
  }
  return result;
}

const THRESHOLD_GROUPS: Array<{ id: "stages" | "blockers" | "targets" | "sample"; keys: ThresholdKey[] }> = [
  {
    id: "stages",
    keys: ["waitingWorkingDays", "developmentWorkingDays", "testingWorkingDays", "waitingDeployWorkingDays"],
  },
  { id: "blockers", keys: ["stalledWorkingDays", "repeatPostponementCount", "wipLimit"] },
  {
    id: "targets",
    keys: ["onTimeTarget", "firstPassTarget", "postponementRateLimit", "evidenceCoverageTarget", "timeTrackingTarget"],
  },
  { id: "sample", keys: ["minSample"] },
];

export function SettingsReportThresholdsSection({ workspaceId }: { workspaceId: string }) {
  const { t } = useI18n();
  const [baseline, setBaseline] = useState<Draft>(() =>
    thresholdsToDraft(getStoredReportThresholds() ?? DEFAULT_REPORT_THRESHOLDS),
  );
  const [draft, setDraft] = useState<Draft>(baseline);
  const [status, setStatus] = useState<{ tone: "error" | "notice"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  // Thresholds load with the workspace and may change through sync.
  useEffect(() => {
    const refresh = () => {
      const next = thresholdsToDraft(getStoredReportThresholds() ?? DEFAULT_REPORT_THRESHOLDS);
      setBaseline(next);
      setDraft(next);
    };
    refresh();
    window.addEventListener(REPORT_THRESHOLDS_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(REPORT_THRESHOLDS_CHANGED_EVENT, refresh);
  }, [workspaceId]);

  const dirty = THRESHOLD_FIELDS.some((field) => draft[field.key] !== baseline[field.key]);

  async function persist(thresholds: PersonalReportThresholds | null) {
    setSaving(true);
    try {
      await saveReportThresholds(workspaceId, thresholds);
      const saved = thresholdsToDraft(thresholds ?? DEFAULT_REPORT_THRESHOLDS);
      setBaseline(saved);
      setDraft(saved);
      setStatus({ tone: "notice", text: t(($) => $.settings.reportThresholds.saved) });
    } catch (reason) {
      setStatus({ tone: "error", text: formatCommandError(reason) });
    } finally {
      setSaving(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = draftToThresholds(draft);
    if (!parsed) {
      setStatus({ tone: "error", text: t(($) => $.settings.reportThresholds.invalid) });
      return;
    }
    void persist(parsed);
  }

  const unit = (kind: FieldKind) =>
    kind === "days"
      ? t(($) => $.settings.reportThresholds.unitDays)
      : kind === "percent"
        ? t(($) => $.settings.reportThresholds.unitPercent)
        : t(($) => $.settings.reportThresholds.unitCount);

  const groupTitle = (id: (typeof THRESHOLD_GROUPS)[number]["id"]) =>
    ({
      stages: t(($) => $.settings.stagesGroupTitle),
      blockers: t(($) => $.settings.blockersGroupTitle),
      targets: t(($) => $.settings.targetsGroupTitle),
      sample: t(($) => $.settings.sampleGroupTitle),
    })[id];
  const groupDesc = (id: (typeof THRESHOLD_GROUPS)[number]["id"]) =>
    ({
      stages: t(($) => $.settings.stagesGroupDesc),
      blockers: t(($) => $.settings.blockersGroupDesc),
      targets: t(($) => $.settings.targetsGroupDesc),
      sample: t(($) => $.settings.sampleGroupDesc),
    })[id];

  return (
    <form className="sx-form" onSubmit={handleSubmit} aria-label={t(($) => $.settings.reportThresholds.title)}>
      <p className="sx-intro">{t(($) => $.settings.reportThresholds.description)}</p>
      {THRESHOLD_GROUPS.map((group) => (
        <SettingsGroup key={group.id} title={groupTitle(group.id)} description={groupDesc(group.id)}>
          <div className="sx-card">
            {group.keys.map((key) => {
              const field = THRESHOLD_FIELDS.find((f) => f.key === key)!;
              const id = `report-threshold-${field.key}`;
              return (
                <div key={field.key} className="sx-row">
                  <div className="sx-row-copy">
                    <label className="sx-row-label" htmlFor={id}>
                      {t(($) => $.settings.reportThresholds.fields[field.key].label)}
                    </label>
                    <span className="sx-row-hint">
                      {t(($) => $.settings.reportThresholds.fields[field.key].hint)}
                    </span>
                  </div>
                  <div className="sx-row-control sx-number">
                    <input
                      id={id}
                      type="number"
                      inputMode="decimal"
                      min={field.min}
                      max={field.max}
                      step={field.kind === "days" ? 0.5 : 1}
                      value={draft[field.key]}
                      onChange={(event) => {
                        setDraft((prev) => ({ ...prev, [field.key]: event.target.value }));
                        setStatus(null);
                      }}
                    />
                    <span className="sx-unit">{unit(field.kind)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </SettingsGroup>
      ))}
      <div className={`sx-savebar ${dirty ? "is-dirty" : ""}`}>
        <p
          className={`sx-msg ${status?.tone === "error" ? "is-error" : status ? "is-success" : ""}`}
          role={status?.tone === "error" ? "alert" : "status"}
        >
          {status ? status.text : dirty ? t(($) => $.settings.unsavedChanges) : ""}
        </p>
        <button type="button" className="sx-btn is-ghost" disabled={saving} onClick={() => void persist(null)}>
          {t(($) => $.settings.reportThresholds.reset)}
        </button>
        <button type="submit" className="sx-btn is-primary" disabled={saving || !dirty}>
          {t(($) => $.settings.reportThresholds.save)}
        </button>
      </div>
    </form>
  );
}
