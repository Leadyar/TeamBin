import { useMemo } from "react";
import { intlLocale, useI18n } from "../../lib/i18n";
import type { AgentProgress } from "../../lib/tauri/documents";
import { SparklesIcon, XIcon } from "../shared/Icons";

type AgentProgressBandProps = {
  run: AgentProgress;
  onStop: () => void;
};

/**
 * Progress of an AI agent run, shown above every tab. The solid part is
 * documents already placed; the striped part is the batch Claude is reading.
 */
export function AgentProgressBand({ run, onStop }: AgentProgressBandProps) {
  const { locale, t } = useI18n();
  const numFmt = useMemo(() => new Intl.NumberFormat(intlLocale(locale)), [locale]);
  const preparing = run.total === 0;
  const done = preparing ? 0 : Math.min(100, (run.processed / run.total) * 100);
  const flight = preparing ? 0 : Math.min(100 - done, (run.inFlight / run.total) * 100);
  const counts = {
    processed: numFmt.format(run.processed),
    total: numFmt.format(run.total),
  };
  const label = preparing ? t(($) => $.documents.agent.preparing) : t(($) => $.documents.agent.progress, counts);
  const title =
    run.mode === "folders" ? t(($) => $.documents.proposals.bandTitle) : t(($) => $.documents.agent.bandTitle);

  return (
    <div className="docs-agent-band" role="status">
      <div className="docs-agent-band-head">
        <span className="docs-agent-band-title">
          <SparklesIcon size={13} />
          <span>{title}</span>
          <span className="docs-agent-band-count">{label}</span>
        </span>
        <button type="button" className="sx-btn is-sm is-ghost" onClick={onStop}>
          <XIcon size={13} />
          <span>{t(($) => $.documents.agent.stop)}</span>
        </button>
      </div>
      <div
        className={`docs-progress ${preparing ? "is-indeterminate" : ""}`}
        role="progressbar"
        aria-label={title}
        aria-valuemin={0}
        aria-valuemax={preparing ? undefined : run.total}
        aria-valuenow={preparing ? undefined : run.processed}
        aria-valuetext={label}
      >
        <span className="docs-progress-done" style={{ inlineSize: `${done}%` }} />
        <span className="docs-progress-flight" style={{ inlineSize: `${flight}%` }} />
      </div>
      <p className="docs-agent-band-note">{t(($) => $.documents.agent.frozenNote)}</p>
    </div>
  );
}
