import { useState } from "react";
import { formatCommandError } from "../../lib/format";
import { useI18n, type Translate } from "../../lib/i18n";
import { workDurationText } from "../../lib/oneOnOneTiming";
import type { WorkStage } from "../../lib/tauri";
import {
  applyTimeRepair,
  previewTimeRepair,
  type TimeRepairPreview,
  type TimeRepairResult,
} from "../../lib/tauri/jira";
import { getWorkingHoursConfig, workingDayMinutes } from "../../lib/workingHours";
import { RefreshIcon } from "../shared/Icons";
import { SettingsGroup, SettingsRow } from "../shared/SettingsLayout";

const STAGES: WorkStage[] = ["waiting", "development", "testing", "release"];

/** Finds the stage times older versions made up and replaces them from Jira. */
export function JiraTimeRepair({ workspaceId }: { workspaceId: string }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState<"checking" | "applying" | null>(null);
  const [preview, setPreview] = useState<TimeRepairPreview | null>(null);
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [result, setResult] = useState<TimeRepairResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(step: "checking" | "applying", action: () => Promise<void>) {
    setBusy(step);
    setError(null);
    setResult(null);
    try {
      await action();
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setBusy(null);
    }
  }

  const check = () =>
    run("checking", async () => {
      setPreview(null);
      setSkipped(new Set());
      setPreview(await previewTimeRepair(workspaceId));
    });

  const apply = (repairId: string) =>
    run("applying", async () => {
      setResult(await applyTimeRepair(workspaceId, repairId, [...skipped]));
      setPreview(null);
    });

  const toggle = (taskId: string) =>
    setSkipped((current) => {
      const next = new Set(current);
      if (!next.delete(taskId)) next.add(taskId);
      return next;
    });

  const selectedCount = preview ? preview.tasks.length - skipped.size : 0;
  return (
    <SettingsGroup
      title={t(($) => $.integrations.timeRepair.title)}
      description={t(($) => $.integrations.timeRepair.description)}
    >
      <div className="sx-card">
        <SettingsRow
          label={t(($) => $.integrations.timeRepair.checkLabel)}
          hint={t(($) => $.integrations.timeRepair.checkHint)}
        >
          <button type="button" className="sx-btn is-sm" onClick={() => void check()} disabled={busy !== null}>
            <RefreshIcon size={13} className={busy === "checking" ? "spin" : ""} />
            <span>
              {busy === "checking"
                ? t(($) => $.integrations.timeRepair.checking)
                : t(($) => $.integrations.timeRepair.check)}
            </span>
          </button>
        </SettingsRow>
      </div>
      {error && (
        <p className="sx-msg is-error" role="alert">
          {error}
        </p>
      )}
      {result && (
        <p className="sx-msg is-success" role="status">
          {t(($) => $.integrations.timeRepair.done, { count: result.repairedCount })}
          {result.changedSinceCount > 0 &&
            ` ${t(($) => $.integrations.timeRepair.changedSince, { count: result.changedSinceCount })}`}
        </p>
      )}
      {preview && (
        <>
          <TimeRepairReport
            preview={preview}
            skipped={skipped}
            onToggle={toggle}
            t={t}
            dayMinutes={workingDayMinutes(getWorkingHoursConfig())}
          />
          {preview.tasks.length > 0 && (
            <div className="sx-card-actions jira-settings-actions">
              <button type="button" className="sx-btn" onClick={() => setPreview(null)} disabled={busy !== null}>
                {t(($) => $.common.cancel)}
              </button>
              <button
                type="button"
                className="sx-btn is-primary"
                onClick={() => void apply(preview.id)}
                disabled={busy !== null || selectedCount === 0}
              >
                {busy === "applying"
                  ? t(($) => $.integrations.timeRepair.applying)
                  : t(($) => $.integrations.timeRepair.apply, { count: selectedCount })}
              </button>
            </div>
          )}
        </>
      )}
    </SettingsGroup>
  );
}

/** What the repair would change: the medians, then every task. */
export function TimeRepairReport({
  preview,
  skipped,
  onToggle,
  t,
  dayMinutes,
}: {
  preview: TimeRepairPreview;
  skipped: ReadonlySet<string>;
  onToggle: (taskId: string) => void;
  t: Translate;
  dayMinutes: number;
}) {
  const duration = (minutes: number | null) =>
    minutes === null ? t(($) => $.analytics.stageNotMeasured) : workDurationText(t, minutes, dayMinutes);
  const change = (before: number | null, after: number | null) => (
    <>
      {before !== after && (
        <>
          <del>{duration(before)}</del>{" "}
        </>
      )}
      <span className={after === null ? "is-empty" : undefined}>{duration(after)}</span>
    </>
  );
  const stageHeads = STAGES.map((stage) => (
    <th key={stage} scope="col">
      {t(($) => $.analytics.stages[stage])}
    </th>
  ));

  return (
    <div className="jira-repair">
      <p className="sx-msg">
        {preview.tasks.length === 0
          ? t(($) => $.integrations.timeRepair.nothing, { count: preview.checkedCount })
          : t(($) => $.integrations.timeRepair.found, { count: preview.tasks.length, checked: preview.checkedCount })}
      </p>
      {preview.needsSyncKeys.length > 0 && (
        <p className="sx-hint">
          {t(($) => $.integrations.timeRepair.needsSync, { keys: preview.needsSyncKeys.join(", ") })}
        </p>
      )}
      {preview.unavailableKeys.length > 0 && (
        <p className="sx-hint">
          {t(($) => $.integrations.timeRepair.unavailable, { keys: preview.unavailableKeys.join(", ") })}
        </p>
      )}
      {preview.tasks.length > 0 && (
        <>
          <table className="jira-repair-table">
            <caption>{t(($) => $.integrations.timeRepair.mediansTitle)}</caption>
            <thead>
              <tr>
                <td />
                {stageHeads}
              </tr>
            </thead>
            <tbody>
              {(["before", "after"] as const).map((side) => (
                <tr key={side}>
                  <th scope="row">{t(($) => $.integrations.timeRepair[side])}</th>
                  {preview.stages.map((stage) => (
                    <td key={stage.stage}>
                      {duration(side === "before" ? stage.medianBefore : stage.medianAfter)}
                      <small>
                        {t(($) => $.integrations.timeRepair.measured, {
                          count: side === "before" ? stage.measuredBefore : stage.measuredAfter,
                        })}
                      </small>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="jira-repair-tasks">
            <table className="jira-repair-table">
              <caption>{t(($) => $.integrations.timeRepair.tasksTitle)}</caption>
              <thead>
                <tr>
                  <th scope="col">{t(($) => $.integrations.timeRepair.task)}</th>
                  {stageHeads}
                </tr>
              </thead>
              <tbody>
                {preview.tasks.map((task) => (
                  <tr key={task.taskId} className={skipped.has(task.taskId) ? "is-skipped" : undefined}>
                    <th scope="row">
                      <label>
                        <input
                          type="checkbox"
                          checked={!skipped.has(task.taskId)}
                          onChange={() => onToggle(task.taskId)}
                        />
                        <span>
                          {task.name}
                          {task.issueKey && <small dir="ltr">{task.issueKey}</small>}
                          {task.hasConflict && <small>{t(($) => $.integrations.timeRepair.conflict)}</small>}
                        </span>
                      </label>
                    </th>
                    {STAGES.map((stage) => (
                      <td key={stage}>{change(task.before[stage], task.after[stage])}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
