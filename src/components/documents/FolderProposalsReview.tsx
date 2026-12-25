import { useEffect, useMemo, useState } from "react";
import { formatFolderPath, parseFolderPath } from "../../lib/documents";
import { formatCommandError } from "../../lib/format";
import { intlLocale, useI18n } from "../../lib/i18n";
import {
  applyFolderProposals,
  dismissFolderProposals,
  listFolderProposals,
  type AgentMode,
  type AgentScope,
  type FolderProposal,
  type ProposalSection,
  type ProposalsApplyResult,
} from "../../lib/tauri/documents";
import { SettingsGroup } from "../shared/SettingsLayout";
import { CheckIcon, FolderIcon, SparklesIcon, XIcon } from "../shared/Icons";

type FolderProposalsReviewProps = {
  workspaceId: string;
  revision: number;
  /** An AI run is placing documents; applying waits for it. */
  agentBusy: boolean;
  onAgentRun: (scope: AgentScope, sourceId?: string, mode?: AgentMode) => Promise<void>;
  /** Folders and documents changed; reloads them and shows the relocation warning. */
  onApplied: (relocationFailures: number) => void;
  onError: (message: string) => void;
};

/** The reviewer's edits to one proposal. */
type Draft = { checked: boolean; section: ProposalSection; path: string; description: string };

function draftOf(proposal: FolderProposal): Draft {
  return {
    checked: proposal.confidence === "high" && proposal.section !== "none",
    section: proposal.section,
    path: formatFolderPath(proposal.path),
    description: proposal.description,
  };
}

/**
 * Folders Claude suggested per source directory. Nothing moves until the
 * user applies the ticked rows; documents they already filed stay put.
 */
export function FolderProposalsReview({
  workspaceId,
  revision,
  agentBusy,
  onAgentRun,
  onApplied,
  onError,
}: FolderProposalsReviewProps) {
  const { locale, t } = useI18n();
  const numFmt = useMemo(() => new Intl.NumberFormat(intlLocale(locale)), [locale]);
  const [proposals, setProposals] = useState<FolderProposal[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ProposalsApplyResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    listFolderProposals(workspaceId)
      .then((next) => {
        if (cancelled) return;
        setProposals(next);
        // Keep edits the user has not applied yet; other changes on the page reload this list.
        setDrafts((current) =>
          Object.fromEntries(next.map((proposal) => [proposal.id, current[proposal.id] ?? draftOf(proposal)])),
        );
      })
      .catch((reason) => !cancelled && onError(formatCommandError(reason)));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, revision, onError]);

  useEffect(() => setResult(null), [workspaceId]);

  const selected = proposals.filter((proposal) => drafts[proposal.id]?.checked);
  const allChecked = proposals.length > 0 && selected.length === proposals.length;

  function patch(id: string, change: Partial<Draft>) {
    setDrafts((current) => ({ ...current, [id]: { ...current[id], ...change } }));
  }

  function toggleAll(checked: boolean) {
    setDrafts((current) =>
      Object.fromEntries(Object.entries(current).map(([id, draft]) => [id, { ...draft, checked }])),
    );
  }

  async function apply() {
    const rows = selected.map((proposal) => {
      const draft = drafts[proposal.id];
      const path = parseFolderPath(draft.path);
      // A row without a folder name has nowhere to go: it is left unfiled.
      const section: ProposalSection = path.length === 0 ? "none" : draft.section;
      return { id: proposal.id, section, path, description: draft.description.trim() || undefined };
    });
    if (rows.length === 0) return;
    setBusy(true);
    try {
      const applied = await applyFolderProposals(workspaceId, rows);
      setResult(applied);
      onApplied(applied.relocationFailures);
    } catch (reason) {
      onError(formatCommandError(reason));
    } finally {
      setBusy(false);
    }
  }

  async function dismiss() {
    if (selected.length === 0) return;
    setBusy(true);
    try {
      await dismissFolderProposals(
        workspaceId,
        selected.map((proposal) => proposal.id),
      );
      onApplied(0);
    } catch (reason) {
      onError(formatCommandError(reason));
    } finally {
      setBusy(false);
    }
  }

  const resort = result && result.appliedGroups > 0 && (
    <div className="docs-proposals-after">
      <span>
        {t(($) => $.documents.proposals.applied, {
          groups: numFmt.format(result.appliedGroups),
          moved: numFmt.format(result.movedItems),
        })}
      </span>
      <button
        type="button"
        className="sx-btn is-sm"
        disabled={agentBusy}
        onClick={() => {
          setResult(null);
          void onAgentRun("all", undefined, "categories");
        }}
      >
        <SparklesIcon size={13} />
        <span>{t(($) => $.documents.proposals.resort)}</span>
      </button>
    </div>
  );

  if (proposals.length === 0) {
    return resort ? (
      <SettingsGroup title={t(($) => $.documents.proposals.title)}>
        <div className="sx-card">{resort}</div>
      </SettingsGroup>
    ) : null;
  }

  const disabled = busy || agentBusy;
  return (
    <SettingsGroup
      title={t(($) => $.documents.proposals.title)}
      description={t(($) => $.documents.proposals.desc, { count: proposals.length })}
      aside={<FolderIcon size={15} className="muted" />}
    >
      <div className="sx-card docs-proposals">
        <label className="docs-proposals-all">
          <input
            type="checkbox"
            checked={allChecked}
            disabled={disabled}
            onChange={(event) => toggleAll(event.target.checked)}
          />
          <span>{t(($) => $.documents.proposals.selectAll)}</span>
        </label>
        <ul className="docs-proposals-list">
          {proposals.map((proposal) => {
            const draft = drafts[proposal.id] ?? draftOf(proposal);
            const unfiled = draft.section === "none";
            return (
              <li key={proposal.id} className={`docs-proposal ${draft.checked ? "is-checked" : ""}`}>
                <input
                  type="checkbox"
                  className="docs-proposal-check"
                  checked={draft.checked}
                  disabled={disabled}
                  aria-label={t(($) => $.documents.proposals.selectRow, { path: proposal.groupPath })}
                  onChange={(event) => patch(proposal.id, { checked: event.target.checked })}
                />
                <div className="docs-proposal-main">
                  <div className="docs-proposal-source">
                    <span className="docs-proposal-dir" dir="auto" title={`${proposal.sourceName}/${proposal.groupPath}`}>
                      {proposal.sourceName}/{proposal.groupPath}
                    </span>
                    <span className="docs-count">
                      {t(($) => $.documents.proposals.files, { count: proposal.fileCount })}
                    </span>
                    {proposal.confidence === "low" && (
                      <span className="docs-proposal-unsure">{t(($) => $.documents.proposals.unsure)}</span>
                    )}
                  </div>
                  <div className="docs-proposal-fields">
                    <select
                      className="sx-input docs-review-select"
                      value={draft.section}
                      disabled={disabled}
                      aria-label={t(($) => $.documents.proposals.section)}
                      onChange={(event) => patch(proposal.id, { section: event.target.value as ProposalSection })}
                    >
                      <option value="subject">{t(($) => $.documents.proposals.sectionSubject)}</option>
                      <option value="third_party">{t(($) => $.documents.proposals.sectionThirdParty)}</option>
                      <option value="none">{t(($) => $.documents.proposals.sectionNone)}</option>
                    </select>
                    <input
                      className="sx-input docs-proposal-path"
                      value={draft.path}
                      dir="auto"
                      disabled={disabled || unfiled}
                      placeholder={
                        draft.section === "third_party"
                          ? t(($) => $.documents.proposals.pathVendorPlaceholder)
                          : t(($) => $.documents.proposals.pathPlaceholder)
                      }
                      aria-label={t(($) => $.documents.proposals.path)}
                      onChange={(event) => patch(proposal.id, { path: event.target.value })}
                    />
                  </div>
                  {!unfiled && (
                    <input
                      className="sx-input docs-proposal-desc"
                      value={draft.description}
                      dir="auto"
                      disabled={disabled}
                      placeholder={t(($) => $.documents.proposals.descriptionPlaceholder)}
                      aria-label={t(($) => $.documents.proposals.description)}
                      onChange={(event) => patch(proposal.id, { description: event.target.value })}
                    />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        <div className="docs-proposals-footer">
          <span className="muted">{t(($) => $.documents.proposals.footerHint)}</span>
          <button type="button" className="sx-btn is-sm is-ghost" disabled={disabled || selected.length === 0} onClick={() => void dismiss()}>
            <XIcon size={13} />
            <span>{t(($) => $.documents.proposals.dismiss)}</span>
          </button>
          <button
            type="button"
            className="sx-btn is-sm is-primary"
            disabled={disabled || selected.length === 0}
            onClick={() => void apply()}
          >
            <CheckIcon size={13} />
            <span>{t(($) => $.documents.proposals.apply, { count: selected.length })}</span>
          </button>
        </div>
        {resort}
      </div>
    </SettingsGroup>
  );
}
