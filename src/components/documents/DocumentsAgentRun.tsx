import { useEffect, useState } from "react";
import { formatCommandError } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import {
  getAgentSettings,
  type AgentMode,
  type AgentScope,
  type AgentSettings,
  type DocumentSource,
} from "../../lib/tauri/documents";
import { SettingsGroup, SettingsRow } from "../shared/SettingsLayout";
import { FolderIcon, SettingsIcon, SparklesIcon } from "../shared/Icons";

type DocumentsAgentRunProps = {
  workspaceId: string;
  sources: DocumentSource[];
  libraryReady: boolean;
  revision: number;
  running: boolean;
  onOpenSettings: () => void;
  onRun: (scope: AgentScope, sourceId?: string, mode?: AgentMode) => Promise<void>;
  onError: (message: string) => void;
};

/** Starts the configured agent over a set of documents. Progress shows in the page band. */
export function DocumentsAgentRun({
  workspaceId,
  sources,
  libraryReady,
  revision,
  running,
  onOpenSettings,
  onRun,
  onError,
}: DocumentsAgentRunProps) {
  const { t } = useI18n();
  const [settings, setSettings] = useState<AgentSettings | null>(null);
  const [scope, setScope] = useState("review");

  useEffect(() => {
    let cancelled = false;
    getAgentSettings(workspaceId)
      .then((next) => !cancelled && setSettings(next))
      .catch((reason) => !cancelled && onError(formatCommandError(reason)));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, revision, onError]);

  if (!settings) return null;
  const ready = libraryReady && settings.consentedAt !== null;

  function run(mode: AgentMode) {
    if (scope.startsWith("source:")) void onRun("source", scope.slice("source:".length), mode);
    // Folder proposals cover whole source directories, so the review list means every source.
    else if (mode === "folders" && scope === "review") void onRun("all", undefined, mode);
    else void onRun(scope as AgentScope, undefined, mode);
  }
  const modelName = (["opus", "sonnet", "haiku", "fable"] as const).includes(settings.model as "opus")
    ? t(($) => $.documents.agent.models[settings.model as "opus"])
    : settings.model;

  return (
    <SettingsGroup
      title={t(($) => $.documents.agent.runTitle)}
      description={t(($) => $.documents.agent.runDesc)}
      aside={<SparklesIcon size={15} className="muted" />}
    >
      <div className="sx-card">
        {!ready ? (
          <SettingsRow label={t(($) => $.documents.agent.notReadyLabel)} hint={t(($) => $.documents.agent.notReadyHint)}>
            <button type="button" className="sx-btn is-sm" onClick={onOpenSettings}>
              <SettingsIcon size={13} />
              <span>{t(($) => $.documents.agent.openSettings)}</span>
            </button>
          </SettingsRow>
        ) : (
          <SettingsRow
            label={t(($) => $.documents.agent.scopeLabel)}
            hint={t(($) => $.documents.agent.runHint, { model: modelName, effort: t(($) => $.documents.agent.efforts[settings.effort]) })}
          >
            <select
              className="sx-input docs-agent-select"
              value={scope}
              disabled={running}
              aria-label={t(($) => $.documents.agent.scopeLabel)}
              onChange={(event) => setScope(event.target.value)}
            >
              <option value="review">{t(($) => $.documents.agent.scopeReview)}</option>
              <option value="all">{t(($) => $.documents.agent.scopeAll)}</option>
              {sources.map((source) => (
                <option key={source.id} value={`source:${source.id}`}>
                  {t(($) => $.documents.agent.scopeSource, { name: source.name })}
                </option>
              ))}
            </select>
            <button type="button" className="sx-btn is-sm is-primary" disabled={running} onClick={() => run("categories")}>
              <SparklesIcon size={13} />
              <span>{running ? t(($) => $.documents.agent.running) : t(($) => $.documents.agent.run)}</span>
            </button>
          </SettingsRow>
        )}
        {ready && (
          <SettingsRow label={t(($) => $.documents.proposals.suggestLabel)} hint={t(($) => $.documents.proposals.suggestHint)}>
            <button type="button" className="sx-btn is-sm" disabled={running} onClick={() => run("folders")}>
              <FolderIcon size={13} />
              <span>{t(($) => $.documents.proposals.suggest)}</span>
            </button>
          </SettingsRow>
        )}
      </div>
    </SettingsGroup>
  );
}
