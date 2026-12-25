import { useCallback, useEffect, useMemo, useState } from "react";
import { formatCommandError } from "../../lib/format";
import { intlLocale, useI18n } from "../../lib/i18n";
import {
  AGENT_EFFORTS,
  AGENT_MODEL_ALIASES,
  getAgentSettings,
  getAgentStatus,
  saveAgentSettings,
  testAgent,
  type AgentEffort,
  type AgentSettings,
  type AgentSettingsInput,
  type AgentStatus,
} from "../../lib/tauri/documents";
import { SettingsGroup, SettingsRow } from "../shared/SettingsLayout";
import { CheckCircleIcon, RefreshIcon, SparklesIcon, ZapIcon } from "../shared/Icons";

type SettingsAiSectionProps = {
  workspaceId: string;
  onError: (message: string) => void;
};

const CUSTOM_MODEL = "__custom";

function toDraft(settings: AgentSettings): AgentSettingsInput {
  return {
    cliPath: settings.cliPath,
    model: settings.model,
    effort: settings.effort,
    maxBudgetUsd: settings.maxBudgetUsd,
    batchSize: settings.batchSize,
    consent: settings.consentedAt !== null,
    peopleConsent: settings.peopleConsentedAt !== null,
  };
}

/**
 * The shared Claude connection (the user's Claude Code CLI, model, effort,
 * spending cap) used by document categorization and 1:1 analysis, and the
 * separate consent each of them needs.
 */
export function SettingsAiSection({ workspaceId, onError }: SettingsAiSectionProps) {
  const { locale, t } = useI18n();
  const usd = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { style: "currency", currency: "USD", maximumFractionDigits: 4 }),
    [locale],
  );
  const [saved, setSaved] = useState<AgentSettings | null>(null);
  const [draft, setDraft] = useState<AgentSettingsInput | null>(null);
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testNote, setTestNote] = useState<string | null>(null);

  const checkStatus = useCallback(() => {
    setChecking(true);
    getAgentStatus(workspaceId)
      .then(setStatus)
      .catch((reason) => onError(formatCommandError(reason)))
      .finally(() => setChecking(false));
  }, [workspaceId, onError]);

  useEffect(() => {
    let cancelled = false;
    getAgentSettings(workspaceId)
      .then((settings) => {
        if (cancelled) return;
        setSaved(settings);
        setDraft(toDraft(settings));
      })
      .catch((reason) => !cancelled && onError(formatCommandError(reason)));
    checkStatus();
    return () => {
      cancelled = true;
    };
  }, [workspaceId, onError, checkStatus]);

  if (!saved || !draft) return null;

  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(saved));
  const isAlias = (AGENT_MODEL_ALIASES as readonly string[]).includes(draft.model);
  const update = (patch: Partial<AgentSettingsInput>) => {
    setTestNote(null);
    setDraft((current) => (current ? { ...current, ...patch } : current));
  };

  async function save() {
    if (!draft) return;
    setBusy(true);
    try {
      const next = await saveAgentSettings(workspaceId, draft);
      setSaved(next);
      setDraft(toDraft(next));
      checkStatus();
    } catch (reason) {
      onError(formatCommandError(reason));
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setBusy(true);
    setTestNote(null);
    try {
      const result = await testAgent(workspaceId);
      setTestNote(t(($) => $.documents.agent.testOk, { cost: usd.format(result.costUsd) }));
    } catch (reason) {
      onError(formatCommandError(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsGroup
      title={t(($) => $.settings.ai.title)}
      description={t(($) => $.documents.agent.desc)}
      aside={<SparklesIcon size={15} className="muted" />}
    >
      <div className="sx-card">
        <SettingsRow
          label={t(($) => $.documents.agent.cliLabel)}
          hint={
            status === null
              ? t(($) => $.documents.loading)
              : status.available
                ? t(($) => $.documents.agent.cliFound, { version: status.version ?? "", path: status.binaryPath ?? "" })
                : t(($) => $.documents.agent.cliMissing)
          }
        >
          <button type="button" className="sx-btn is-sm is-ghost" disabled={checking} onClick={checkStatus}>
            <RefreshIcon size={13} />
            <span>{t(($) => $.documents.agent.checkAgain)}</span>
          </button>
          <button
            type="button"
            className="sx-btn is-sm"
            disabled={busy || dirty || !status?.available || (saved.consentedAt === null && saved.peopleConsentedAt === null)}
            title={dirty ? t(($) => $.documents.agent.saveFirst) : undefined}
            onClick={() => void test()}
          >
            <ZapIcon size={13} />
            <span>{t(($) => $.documents.agent.test)}</span>
          </button>
        </SettingsRow>
        {testNote && (
          <p className="sx-status is-on docs-agent-note" role="status">
            <CheckCircleIcon size={13} />
            <span>{testNote}</span>
          </p>
        )}
        <SettingsRow label={t(($) => $.documents.agent.modelLabel)} hint={t(($) => $.documents.agent.modelHint)}>
          <select
            className="sx-input docs-agent-select"
            value={isAlias ? draft.model : CUSTOM_MODEL}
            aria-label={t(($) => $.documents.agent.modelLabel)}
            onChange={(event) => update({ model: event.target.value === CUSTOM_MODEL ? "" : event.target.value })}
          >
            {AGENT_MODEL_ALIASES.map((alias) => (
              <option key={alias} value={alias}>
                {t(($) => $.documents.agent.models[alias])}
              </option>
            ))}
            <option value={CUSTOM_MODEL}>{t(($) => $.documents.agent.modelCustom)}</option>
          </select>
          {!isAlias && (
            <input
              className="sx-input docs-agent-input"
              dir="ltr"
              value={draft.model}
              placeholder="claude-opus-5-5"
              aria-label={t(($) => $.documents.agent.modelCustom)}
              onChange={(event) => update({ model: event.target.value.trim() })}
            />
          )}
        </SettingsRow>
        <SettingsRow label={t(($) => $.documents.agent.effortLabel)} hint={t(($) => $.documents.agent.effortHint)}>
          <select
            className="sx-input docs-agent-select"
            value={draft.effort}
            aria-label={t(($) => $.documents.agent.effortLabel)}
            onChange={(event) => update({ effort: event.target.value as AgentEffort })}
          >
            {AGENT_EFFORTS.map((effort) => (
              <option key={effort} value={effort}>
                {t(($) => $.documents.agent.efforts[effort])}
              </option>
            ))}
          </select>
        </SettingsRow>
        <SettingsRow label={t(($) => $.documents.agent.limitsLabel)} hint={t(($) => $.documents.agent.limitsHint)}>
          <label className="docs-agent-number">
            <span>{t(($) => $.documents.agent.budget)}</span>
            <input
              className="sx-input"
              type="number"
              min={0.01}
              max={20}
              step={0.05}
              dir="ltr"
              value={draft.maxBudgetUsd}
              onChange={(event) => update({ maxBudgetUsd: Number(event.target.value) })}
            />
          </label>
          <label className="docs-agent-number">
            <span>{t(($) => $.documents.agent.batchSize)}</span>
            <input
              className="sx-input"
              type="number"
              min={1}
              max={100}
              step={1}
              dir="ltr"
              value={draft.batchSize}
              onChange={(event) => update({ batchSize: Math.round(Number(event.target.value)) })}
            />
          </label>
        </SettingsRow>
        <SettingsRow label={t(($) => $.documents.agent.pathLabel)} hint={t(($) => $.documents.agent.pathHint)}>
          <input
            className="sx-input docs-agent-input docs-path"
            dir="ltr"
            value={draft.cliPath ?? ""}
            placeholder={status?.binaryPath ?? "/usr/local/bin/claude"}
            aria-label={t(($) => $.documents.agent.pathLabel)}
            onChange={(event) => update({ cliPath: event.target.value || null })}
          />
        </SettingsRow>
        <SettingsRow
          label={t(($) => $.documents.agent.consentLabel)}
          hint={t(($) => $.documents.agent.consentHint)}
          labelId="docs-agent-consent-label"
        >
          <label className="sx-switch">
            <input
              type="checkbox"
              role="switch"
              aria-labelledby="docs-agent-consent-label"
              checked={draft.consent}
              onChange={(event) => update({ consent: event.target.checked })}
            />
            <span className="sx-switch-track" aria-hidden="true" />
            <span className="sx-visually-hidden">
              {draft.consent ? t(($) => $.common.active) : t(($) => $.common.disabled)}
            </span>
          </label>
        </SettingsRow>
        <SettingsRow
          label={t(($) => $.settings.ai.peopleConsentLabel)}
          hint={t(($) => $.settings.ai.peopleConsentHint)}
          labelId="ai-people-consent-label"
        >
          <label className="sx-switch">
            <input
              type="checkbox"
              role="switch"
              aria-labelledby="ai-people-consent-label"
              checked={draft.peopleConsent ?? false}
              onChange={(event) => update({ peopleConsent: event.target.checked })}
            />
            <span className="sx-switch-track" aria-hidden="true" />
            <span className="sx-visually-hidden">
              {draft.peopleConsent ? t(($) => $.common.active) : t(($) => $.common.disabled)}
            </span>
          </label>
        </SettingsRow>
      </div>
      {dirty && (
        <div className="docs-editor-actions">
          <button type="button" className="sx-btn is-primary is-sm" disabled={busy || !draft.model} onClick={() => void save()}>
            <span>{t(($) => $.documents.save)}</span>
          </button>
          <button type="button" className="sx-btn is-ghost is-sm" disabled={busy} onClick={() => setDraft(toDraft(saved))}>
            <span>{t(($) => $.common.cancel)}</span>
          </button>
        </div>
      )}
    </SettingsGroup>
  );
}
