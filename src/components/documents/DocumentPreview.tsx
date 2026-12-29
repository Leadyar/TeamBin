import { useEffect, useState } from "react";
import { isMarkdownFile, isSheetFile, previewKind } from "../../lib/documents";
import { formatCommandError } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { readDocumentFile, readMarkdown, sheetPreview, type DocumentDetail, type SheetPreview } from "../../lib/tauri/documents";
import type { DirectionChoice } from "../../lib/textDirection";
import { DirectionToggle } from "./DirectionToggle";
import { MarkdownView } from "./MarkdownView";
import { PdfFrame } from "./PdfFrame";

type DocumentPreviewProps = {
  workspaceId: string;
  detail: DocumentDetail;
  /** Smaller media and no "extracted text" disclosure (the library preview pane). */
  compact?: boolean;
};

type FileContent = { mimeType: string; contentBase64: string };

/**
 * The content of one document inside the app: media through the library
 * copy, sheets as a table, markdown and notes formatted, other files as the
 * text found in them. Used by the library preview pane and the detail modal.
 */
export function DocumentPreview({ workspaceId, detail, compact = false }: DocumentPreviewProps) {
  const { t } = useI18n();
  const kind = previewKind(detail);
  const isMedia = kind === "image" || kind === "pdf" || kind === "video";
  const isSheet = isSheetFile(detail) && Boolean(detail.absolutePath);
  const [content, setContent] = useState<FileContent | null>(null);
  const [contentError, setContentError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setContent(null);
    setContentError(null);
    if (isMedia && detail.absolutePath) {
      readDocumentFile(workspaceId, detail.id)
        .then((loaded) => !cancelled && setContent(loaded))
        .catch((reason) => !cancelled && setContentError(formatCommandError(reason)));
    }
    return () => {
      cancelled = true;
    };
  }, [workspaceId, detail.id, detail.absolutePath, isMedia]);

  if (detail.kind !== "file") {
    return <TextDocument detail={detail} compact={compact} />;
  }

  if (isMarkdownFile(detail)) {
    return <MarkdownFile workspaceId={workspaceId} detail={detail} compact={compact} />;
  }

  if (isSheet) {
    return <SheetTable workspaceId={workspaceId} documentId={detail.id} fallback={detail.extractedText} />;
  }

  const extracted = detail.extractedText ? (
    compact ? null : (
      <details className="docs-text-section">
        <summary>{t(($) => $.documents.detail.extractedText)}</summary>
        <pre className="docs-extracted" dir="auto">
          {detail.extractedText}
        </pre>
      </details>
    )
  ) : null;

  if (kind === "image" && content) {
    return (
      <>
        <img className="docs-preview-image" alt={detail.title} src={`data:${content.mimeType};base64,${content.contentBase64}`} />
        {extracted}
      </>
    );
  }
  if (kind === "pdf" && content) {
    return (
      <>
        <PdfFrame title={detail.title} base64={content.contentBase64} />
        {extracted}
      </>
    );
  }
  if (kind === "video" && content) {
    return <video className="docs-preview-image" controls src={`data:${content.mimeType};base64,${content.contentBase64}`} />;
  }
  if (isMedia && detail.absolutePath && !content && !contentError) {
    return <p className="muted docs-preview-loading">{t(($) => $.documents.loading)}</p>;
  }
  if (detail.extractedText) {
    return (
      <section className="docs-text-section">
        <h4>{t(($) => $.documents.detail.extractedText)}</h4>
        <pre className="docs-extracted" dir="auto">
          {detail.extractedText}
        </pre>
      </section>
    );
  }
  return (
    <div className="sx-empty docs-no-preview">
      <p>{contentError ?? t(($) => $.documents.detail.noPreview)}</p>
    </div>
  );
}

/** Notes, links, and decisions: their own text, formatted. */
function TextDocument({ detail, compact }: { detail: DocumentDetail; compact: boolean }) {
  const { t } = useI18n();
  const sections =
    detail.kind === "decision"
      ? (
          [
            [t(($) => $.documents.detail.context), detail.decisionContext],
            [t(($) => $.documents.detail.decision), detail.body],
            [t(($) => $.documents.detail.consequences), detail.decisionConsequences],
          ] as const
        ).filter(([, text]) => text)
      : [];
  return (
    <div className="docs-text-view">
      {detail.kind === "link" && detail.url && (
        <p className="docs-link-line" dir="ltr">
          {detail.url}
        </p>
      )}
      {detail.kind === "decision" ? (
        sections.map(([heading, text]) => (
          <section key={heading} className="docs-text-section">
            <h4>{heading}</h4>
            <MarkdownReader text={text} compact breaks />
          </section>
        ))
      ) : detail.body ? (
        <MarkdownReader text={detail.body} compact={compact} breaks />
      ) : (
        <p className="docs-text-body muted">{t(($) => $.documents.detail.noBody)}</p>
      )}
    </div>
  );
}

/** First rows of a spreadsheet, CSV, or TSV file with a sheet selector and a sticky header row. */
function SheetTable({ workspaceId, documentId, fallback }: { workspaceId: string; documentId: string; fallback: string | null }) {
  const { t } = useI18n();
  const [sheet, setSheet] = useState<string | undefined>(undefined);
  const [data, setData] = useState<SheetPreview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSheet(undefined);
  }, [documentId]);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    sheetPreview(workspaceId, documentId, sheet)
      .then((loaded) => !cancelled && setData(loaded))
      .catch((reason) => !cancelled && setError(formatCommandError(reason)));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, documentId, sheet]);

  if (error) {
    return fallback ? (
      <pre className="docs-extracted" dir="auto">
        {fallback}
      </pre>
    ) : (
      <div className="sx-empty docs-no-preview">
        <p>{error}</p>
      </div>
    );
  }
  if (!data) return <p className="muted docs-preview-loading">{t(($) => $.documents.loading)}</p>;

  const [header, ...body] = data.rows;
  const columns = Math.max(0, ...data.rows.map((row) => row.length));
  const pad = (row: string[]) => Array.from({ length: columns }, (_, at) => row[at] ?? "");

  return (
    <div className="docs-sheet">
      {data.sheets.length > 1 && (
        <div className="docs-sheet-bar">
          <select
            className="quiet-select"
            value={data.sheet}
            aria-label={t(($) => $.documents.preview.sheet)}
            onChange={(event) => setSheet(event.target.value)}
          >
            {data.sheets.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
      )}
      {data.rows.length === 0 ? (
        <div className="sx-empty docs-no-preview">
          <p>{t(($) => $.documents.preview.sheetEmpty)}</p>
        </div>
      ) : (
        <div className="docs-sheet-scroll">
          <table className="docs-sheet-table">
            <thead>
              <tr>
                <th className="docs-sheet-index" aria-hidden="true" />
                {pad(header).map((cell, at) => (
                  <th key={at} dir="auto">
                    {cell}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((row, index) => (
                <tr key={index}>
                  <td className="docs-sheet-index">{index + 2}</td>
                  {pad(row).map((cell, at) => (
                    <td key={at} dir="auto">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data.truncated && <p className="muted docs-sheet-note">{t(($) => $.documents.preview.sheetTruncated)}</p>}
    </div>
  );
}

/** The whole file from disk; the search index only holds its first part, without indentation. */
function MarkdownFile({ workspaceId, detail, compact }: { workspaceId: string; detail: DocumentDetail; compact: boolean }) {
  const { t } = useI18n();
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    readMarkdown(workspaceId, detail.id)
      .then((file) => !cancelled && setText(file.text))
      .catch((reason) => !cancelled && setError(formatCommandError(reason)));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, detail.id, detail.updatedAt]);

  if (error) {
    return (
      <>
        <p className="muted">{error}</p>
        {detail.extractedText && <MarkdownReader text={detail.extractedText} compact={compact} />}
      </>
    );
  }
  if (text === null) return <p className="muted docs-preview-loading">{t(($) => $.documents.loading)}</p>;
  if (!text.trim()) return <p className="muted">{t(($) => $.documents.detail.noBody)}</p>;
  return <MarkdownReader text={text} compact={compact} />;
}

function MarkdownReader({ text, compact, breaks }: { text: string; compact: boolean; breaks?: boolean }) {
  const [direction, setDirection] = useState<DirectionChoice>("auto");
  return (
    <div className="md-reader">
      {!compact && <DirectionToggle value={direction} onChange={setDirection} />}
      <MarkdownView text={text} direction={direction} breaks={breaks} />
    </div>
  );
}
