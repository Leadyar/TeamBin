import { useEffect, useState } from "react";
import { documentRef } from "../../lib/documents";
import { useI18n } from "../../lib/i18n";
import { CheckIcon, CopyIcon } from "../shared/Icons";

/** The document's permanent reference; a click copies it. */
export function ReferenceChip({ refNo }: { refNo: number }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const reference = documentRef(refNo);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  return (
    <button
      type="button"
      className="docs-ref"
      title={t(($) => $.documents.reference.copy)}
      aria-label={`${reference}, ${copied ? t(($) => $.common.copied) : t(($) => $.documents.reference.copy)}`}
      onClick={() => {
        navigator.clipboard.writeText(reference).then(
          () => setCopied(true),
          () => undefined,
        );
      }}
    >
      <span dir="ltr">{reference}</span>
      {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
    </button>
  );
}
