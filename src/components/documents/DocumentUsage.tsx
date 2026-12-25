import { useEffect, useMemo, useState } from "react";
import { formatCommandError } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { matchesAllWords } from "../../lib/search";
import { globalSearch } from "../../lib/tauri";
import { linkDocument, unlinkDocument, type DocumentLink, type DocumentLinkOwner, type DocumentLinkTarget } from "../../lib/tauri/documents";
import { listMeetingNotes } from "../../lib/tauri/meetings";
import { CheckSquareIcon, JiraIcon, MessageSquareIcon, PlusIcon, SearchIcon, UsersIcon, XIcon } from "../shared/Icons";

/** Records with a screen to open; the rest are shown as plain text. */
export type OpenableTarget = "task" | "meeting" | "person";

type Candidate = { targetType: DocumentLinkTarget; targetId: string; label: string };

function TargetIcon({ type }: { type: DocumentLinkTarget }) {
  if (type === "task") return <CheckSquareIcon size={14} />;
  if (type === "meeting") return <MessageSquareIcon size={14} />;
  if (type === "jira_issue") return <JiraIcon size={14} />;
  return <UsersIcon size={14} />;
}

const isOpenable = (type: DocumentLinkTarget): type is OpenableTarget => type === "task" || type === "meeting" || type === "person";

type DocumentUsageProps = {
  workspaceId: string;
  owner: DocumentLinkOwner;
  links: DocumentLink[];
  onLinksChanged: (links: DocumentLink[]) => void;
  onOpenTarget?: (type: OpenableTarget, id: string) => void;
};

/** Where a document or folder is used in the app, with a search box to link it to more records. */
export function DocumentUsage({ workspaceId, owner, links, onLinksChanged, onOpenTarget }: DocumentUsageProps) {
  const { t } = useI18n();
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Candidate[]>([]);
  const [searched, setSearched] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = query.trim();
  const ownerKey = owner.id ?? owner.folderId;

  useEffect(() => {
    setAdding(false);
    setQuery("");
    setError(null);
  }, [ownerKey]);

  useEffect(() => {
    if (!adding || trimmed.length < 2) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      Promise.all([globalSearch(workspaceId, trimmed), listMeetingNotes(workspaceId, { kind: "meeting" })])
        .then(([results, notes]) => {
          if (cancelled) return;
          const records = results.flatMap((result): Candidate[] =>
            result.kind === "task" || result.kind === "person" || result.kind === "jira_issue"
              ? [{ targetType: result.kind, targetId: result.id, label: result.title }]
              : [],
          );
          const meetings = notes
            .filter((note) => matchesAllWords(trimmed, note.title))
            .map((note): Candidate => ({ targetType: "meeting", targetId: note.id, label: note.title }));
          setFound([...records.slice(0, 6), ...meetings.slice(0, 4)]);
          setSearched(trimmed);
        })
        .catch((reason) => !cancelled && setError(formatCommandError(reason)));
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [adding, trimmed, workspaceId]);

  const linked = useMemo(() => new Set(links.map((link) => `${link.targetType}:${link.targetId}`)), [links]);
  const candidates = trimmed.length < 2 ? [] : found.filter((entry) => !linked.has(`${entry.targetType}:${entry.targetId}`));

  async function run(action: () => Promise<DocumentLink[]>) {
    setBusy(true);
    setError(null);
    try {
      onLinksChanged(await action());
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="docs-usage" aria-label={t(($) => $.documents.reference.usedIn)}>
      <div className="docs-usage-head">
        <h4 className="docs-fm-heading">{t(($) => $.documents.reference.usedIn)}</h4>
        <button
          type="button"
          className="tm-icon-btn"
          aria-expanded={adding}
          aria-label={t(($) => $.documents.reference.link)}
          title={t(($) => $.documents.reference.link)}
          onClick={() => setAdding((value) => !value)}
        >
          {adding ? <XIcon size={14} /> : <PlusIcon size={14} />}
        </button>
      </div>
      {error && (
        <p className="docs-usage-error" role="alert">
          {error}
        </p>
      )}
      {adding && (
        <div className="docs-usage-add">
          <label className="tm-search">
            <SearchIcon size={14} />
            <input
              type="search"
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t(($) => $.documents.reference.linkSearch)}
              aria-label={t(($) => $.documents.reference.linkSearch)}
            />
          </label>
          {candidates.length > 0 ? (
            <ul>
              {candidates.map((entry) => (
                <li key={`${entry.targetType}:${entry.targetId}`}>
                  <button type="button" disabled={busy} onClick={() => void run(() => linkDocument(workspaceId, owner, entry.targetType, entry.targetId))}>
                    <TargetIcon type={entry.targetType} />
                    <span dir="auto">{entry.label}</span>
                    <PlusIcon size={12} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            trimmed.length >= 2 && searched === trimmed && <p className="muted">{t(($) => $.documents.reference.linkNone)}</p>
          )}
        </div>
      )}
      {links.length === 0 ? (
        !adding && <p className="muted">{t(($) => $.documents.reference.unused)}</p>
      ) : (
        <ul className="docs-usage-list">
          {links.map((link) => {
            const type = link.targetType;
            const label = link.label ?? t(($) => $.documents.reference.missing);
            return (
              <li key={`${type}:${link.targetId}`}>
                {onOpenTarget && link.label && isOpenable(type) ? (
                  <button type="button" className="docs-usage-link" onClick={() => onOpenTarget(type, link.targetId)}>
                    <TargetIcon type={type} />
                    <span dir="auto">{label}</span>
                  </button>
                ) : (
                  <span className={`docs-usage-link ${link.label ? "" : "muted"}`}>
                    <TargetIcon type={type} />
                    <span dir="auto">{label}</span>
                  </span>
                )}
                <button
                  type="button"
                  className="tm-icon-btn"
                  disabled={busy}
                  aria-label={t(($) => $.documents.reference.unlink, { name: label })}
                  title={t(($) => $.documents.reference.unlink, { name: label })}
                  onClick={() => void run(() => unlinkDocument(workspaceId, owner, type, link.targetId))}
                >
                  <XIcon size={12} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
