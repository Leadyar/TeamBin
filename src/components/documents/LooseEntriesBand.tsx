import { useState } from "react";
import { intlLocale, useI18n } from "../../lib/i18n";
import type { FolderSection } from "../../lib/tauri/documents";
import { FolderIcon, XIcon } from "../shared/Icons";

const IGNORED_KEY = "teambin.documents.ignoredLoose";
const SHOWN_NAMES = 3;

type LooseEntriesBandProps = {
  workspaceId: string;
  /** Top-level entries of the library folder that the app does not manage. */
  names: string[];
  disabled: boolean;
  onFile: (filing: { loose: string[]; section: FolderSection }) => void;
};

function readIgnored(key: string): string[] {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? "[]") as string[];
  } catch {
    return [];
  }
}

/** Asks where files copied next to the library's own folders belong. They are not touched before. */
export function LooseEntriesBand({ workspaceId, names, disabled, onFile }: LooseEntriesBandProps) {
  const { locale, t } = useI18n();
  const key = `${IGNORED_KEY}.${workspaceId}`;
  const [ignored, setIgnored] = useState(() => readIgnored(key));
  const open = names.filter((name) => !ignored.includes(name));
  if (open.length === 0) return null;

  function ignore() {
    setIgnored(names);
    try {
      window.localStorage.setItem(key, JSON.stringify(names));
    } catch {
      // Storage can be unavailable; the band then stays closed for this visit.
    }
  }

  // Isolated, so a Latin name does not reorder a Persian sentence.
  const quoted = open.slice(0, SHOWN_NAMES).map((name) => `\u2068${name}\u2069`);
  if (open.length > SHOWN_NAMES) quoted.push(t(($) => $.documents.sync.more, { count: open.length - SHOWN_NAMES }));
  const list = new Intl.ListFormat(intlLocale(locale), { type: "conjunction" }).format(quoted);

  return (
    <div className="deadline-attention-bar docs-band docs-loose" role="status">
      <span className="deadline-attention-text">
        <FolderIcon size={14} />
        <span>{t(($) => $.documents.sync.loose, { names: list })}</span>
      </span>
      <span className="docs-loose-actions">
        <button type="button" className="sx-btn is-sm" disabled={disabled} onClick={() => onFile({ loose: open, section: "subject" })}>
          {t(($) => $.documents.folders.sectionSubjects)}
        </button>
        <button type="button" className="sx-btn is-sm" disabled={disabled} onClick={() => onFile({ loose: open, section: "third_party" })}>
          {t(($) => $.documents.folders.sectionThirdParty)}
        </button>
        <button type="button" className="task-board-icon-btn" onClick={ignore} aria-label={t(($) => $.documents.sync.ignore)} title={t(($) => $.documents.sync.ignore)}>
          <XIcon size={14} />
        </button>
      </span>
    </div>
  );
}
