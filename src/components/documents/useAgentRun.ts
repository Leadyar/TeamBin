import { useCallback, useEffect, useMemo, useState } from "react";
import { formatCommandError } from "../../lib/format";
import { intlLocale, useI18n } from "../../lib/i18n";
import {
  cancelAgent,
  getCurrentAgentRun,
  onAgentProgress,
  runAgent,
  type AgentMode,
  type AgentProgress,
  type AgentScope,
} from "../../lib/tauri/documents";

type Callbacks = {
  onFeedback: (message: string) => void;
  onError: (message: string) => void;
  onChanged: () => void;
};

/**
 * The AI agent run of a workspace, kept at page level so its progress shows
 * on every tab. A run started before the page opened is picked up from the
 * backend and followed through its progress events.
 */
export function useAgentRun(workspaceId: string, { onFeedback, onError, onChanged }: Callbacks) {
  const { locale, t } = useI18n();
  const [run, setRun] = useState<AgentProgress | null>(null);
  const numFmt = useMemo(() => new Intl.NumberFormat(intlLocale(locale)), [locale]);
  const usd = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { style: "currency", currency: "USD", maximumFractionDigits: 4 }),
    [locale],
  );

  useEffect(() => {
    let cancelled = false;
    setRun(null);
    getCurrentAgentRun(workspaceId)
      .then((current) => !cancelled && current && setRun(current))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  useEffect(() => {
    const unlisten = onAgentProgress((update) => {
      if (update.workspaceId !== workspaceId) return;
      if (update.finished) {
        setRun(null);
        onChanged();
      } else {
        setRun(update);
        // Answers of a finished batch are already saved; show them.
        if (update.processed > 0 && update.inFlight > 0) onChanged();
      }
    });
    return () => {
      void unlisten.then((stop) => stop());
    };
  }, [workspaceId, onChanged]);

  const start = useCallback(
    async (scope: AgentScope, sourceId?: string, mode: AgentMode = "categories") => {
      setRun({ workspaceId, processed: 0, total: 0, inFlight: 0, finished: false, mode });
      try {
        const result = await runAgent(workspaceId, scope, sourceId, mode);
        const parts = {
          applied: numFmt.format(result.applied),
          total: numFmt.format(result.total),
          unsure: numFmt.format(result.lowConfidence),
          cost: usd.format(result.costUsd),
          proposals: numFmt.format(result.proposals),
        };
        if (mode === "folders") {
          onFeedback(
            result.total === 0
              ? t(($) => $.documents.proposals.runNothing)
              : result.cancelled
                ? t(($) => $.documents.proposals.runStopped, parts)
                : t(($) => $.documents.proposals.runDone, parts),
          );
          return;
        }
        onFeedback(
          result.total === 0
            ? t(($) => $.documents.agent.runNothing)
            : result.cancelled
              ? t(($) => $.documents.agent.runStopped, parts)
              : t(($) => $.documents.agent.runDone, parts),
        );
      } catch (reason) {
        onError(formatCommandError(reason));
      } finally {
        setRun(null);
        onChanged();
      }
    },
    [workspaceId, numFmt, usd, t, onFeedback, onError, onChanged],
  );

  const stop = useCallback(() => {
    void cancelAgent(workspaceId);
  }, [workspaceId]);

  return { run, start, stop };
}
