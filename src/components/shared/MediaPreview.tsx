import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent } from "react";
import {
  createEvidence,
  createLinkEvidence,
  createTextEvidence,
  readEvidence,
  type Evidence,
  type EvidenceContent,
} from "../../lib/tauri";
import { formatBytes, formatCommandError } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import {
  AlertIcon,
  CheckCircleIcon,
  EyeIcon,
  FileTextIcon,
  LinkIcon,
  PaperclipIcon,
  UploadIcon,
  XIcon,
} from "./Icons";

type EvidenceComposerProps = {
  workspaceId: string;
  taskInstanceId: string | null;
  observationId: string | null;
  onCreated: (evidence: Evidence) => void;
};

const FILE_FORMAT_CHIPS = ["IMG", "VID", "PDF", "LOG", "MD", "JSON"];

export function EvidenceComposer({
  workspaceId,
  taskInstanceId,
  observationId,
  onCreated,
}: EvidenceComposerProps) {
  const { t } = useI18n();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [mode, setMode] = useState<"file" | "link" | "text">("file");
  const [file, setFile] = useState<File | null>(null);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [linkTitle, setLinkTitle] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [textTitle, setTextTitle] = useState("");
  const [textBody, setTextBody] = useState("");
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasTarget = Boolean(taskInstanceId || observationId);

  useEffect(() => {
    if (!file || !file.type.startsWith("image/")) {
      setThumbUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setThumbUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function clearSelectedFile() {
    setFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function submitFile(targetFile: File) {
    if (!hasTarget) return;
    setBusy(true);
    setError(null);
    try {
      const item = await createEvidence(workspaceId, targetFile, taskInstanceId, observationId);
      onCreated(item);
      clearSelectedFile();
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setBusy(false);
    }
  }

  async function handleFileSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) return;
    await submitFile(file);
  }

  async function handleLinkSubmit(event: FormEvent) {
    event.preventDefault();
    if (!hasTarget) return;
    setBusy(true);
    setError(null);
    try {
      const item = await createLinkEvidence(
        workspaceId,
        linkUrl,
        linkTitle.trim() || null,
        taskInstanceId,
        observationId,
      );
      onCreated(item);
      setLinkTitle("");
      setLinkUrl("");
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setBusy(false);
    }
  }

  async function handleTextSubmit(event: FormEvent) {
    event.preventDefault();
    if (!hasTarget) return;
    setBusy(true);
    setError(null);
    try {
      const item = await createTextEvidence(
        workspaceId,
        textTitle,
        textBody,
        taskInstanceId,
        observationId,
      );
      onCreated(item);
      setTextTitle("");
      setTextBody("");
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setBusy(false);
    }
  }

  function handleDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setDragging(false);
    const dropped = event.dataTransfer.files?.[0];
    if (dropped) {
      void submitFile(dropped);
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLDivElement>) {
    const items = event.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.kind === "file") {
        const pasted = item.getAsFile();
        if (pasted) {
          event.preventDefault();
          const namedFile =
            pasted.name && pasted.name !== "image.png"
              ? pasted
              : new File([pasted], `screenshot-${Date.now()}.png`, { type: pasted.type || "image/png" });
          void submitFile(namedFile);
          return;
        }
      }
    }
  }

  return (
    <div className="evidence-composer" onPaste={handlePaste}>
      <div className="segmented-tabs evidence-mode-tabs" role="tablist" aria-label={t(($) => $.evidence.modeFile)}>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "file"}
          className={mode === "file" ? "active" : ""}
          onClick={() => setMode("file")}
        >
          <UploadIcon size={13} />
          <span>{t(($) => $.evidence.modeFile)}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "link"}
          className={mode === "link" ? "active" : ""}
          onClick={() => setMode("link")}
        >
          <LinkIcon size={13} />
          <span>{t(($) => $.evidence.modeLink)}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "text"}
          className={mode === "text" ? "active" : ""}
          onClick={() => setMode("text")}
        >
          <FileTextIcon size={13} />
          <span>{t(($) => $.evidence.modeText)}</span>
        </button>
      </div>

      {error && <p className="error" style={{ margin: 0 }}>{error}</p>}

      {mode === "file" && (
        <form className="stack-form" onSubmit={handleFileSubmit}>
          <label
            className={`dropzone ${dragging ? "dropzone-active" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
          >
            <input
              ref={fileInputRef}
              className="sr-only"
              aria-label={t(($) => $.evidence.modeFile)}
              type="file"
              accept="image/*,video/*,.pdf,.txt,.log,.json,.md,.csv"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <div className="dropzone-icon-ring" aria-hidden="true">
              <UploadIcon size={17} />
            </div>
            <span>{t(($) => $.evidence.dropPrompt)}</span>
            <div className="dropzone-formats" aria-hidden="true">
              {FILE_FORMAT_CHIPS.map((ext) => (
                <span key={ext} className="dropzone-format-chip">
                  {ext}
                </span>
              ))}
            </div>
          </label>

          {file && (
            <div className="dropzone-selected-card">
              <div className="dropzone-selected-main">
                {thumbUrl ? (
                  <img className="dropzone-thumb" src={thumbUrl} alt={file.name} />
                ) : (
                  <div className="evidence-kind-icon" aria-hidden="true">
                    <PaperclipIcon size={14} />
                  </div>
                )}
                <div className="dropzone-selected-info">
                  <strong>{file.name}</strong>
                  <small>
                    {t(($) => $.evidence.selectedFile)} {formatBytes(file.size)}
                  </small>
                </div>
              </div>
              <button
                type="button"
                className="btn-ghost btn-sm"
                aria-label={t(($) => $.common.close)}
                onClick={clearSelectedFile}
              >
                <XIcon size={14} />
              </button>
            </div>
          )}

          {file && (
            <button type="submit" className="btn-primary btn-sm" disabled={!hasTarget || busy}>
              <PaperclipIcon size={13} /> {busy ? t(($) => $.common.saving) : t(($) => $.evidence.uploadBtn)}
            </button>
          )}
        </form>
      )}

      {mode === "link" && (
        <form className="stack-form" onSubmit={handleLinkSubmit}>
          <input
            aria-label={t(($) => $.evidence.modeLink)}
            type="url"
            dir="ltr"
            placeholder={t(($) => $.evidence.urlPlaceholder)}
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            required
          />
          <input
            aria-label={t(($) => $.evidence.titlePlaceholder)}
            placeholder={t(($) => $.evidence.titlePlaceholder)}
            value={linkTitle}
            onChange={(e) => setLinkTitle(e.target.value)}
          />
          <button type="submit" className="btn-primary btn-sm" disabled={!hasTarget || busy}>
            <LinkIcon size={13} /> {busy ? t(($) => $.common.saving) : t(($) => $.evidence.saveLinkBtn)}
          </button>
        </form>
      )}

      {mode === "text" && (
        <form className="stack-form" onSubmit={handleTextSubmit}>
          <input
            aria-label={t(($) => $.evidence.textTitlePlaceholder)}
            placeholder={t(($) => $.evidence.textTitlePlaceholder)}
            value={textTitle}
            onChange={(e) => setTextTitle(e.target.value)}
            required
          />
          <textarea
            aria-label={t(($) => $.evidence.textBodyPlaceholder)}
            rows={3}
            placeholder={t(($) => $.evidence.textBodyPlaceholder)}
            value={textBody}
            onChange={(e) => setTextBody(e.target.value)}
            required
          />
          <button type="submit" className="btn-primary btn-sm" disabled={!hasTarget || busy}>
            <FileTextIcon size={13} /> {busy ? t(($) => $.common.saving) : t(($) => $.evidence.saveTextBtn)}
          </button>
        </form>
      )}
    </div>
  );
}

type EvidenceListAndPreviewProps = {
  workspaceId: string;
  items: Evidence[];
};

export function EvidenceListAndPreview({ workspaceId, items }: EvidenceListAndPreviewProps) {
  const { t } = useI18n();
  const [preview, setPreview] = useState<EvidenceContent | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  function closePreview() {
    if (videoUrl) {
      URL.revokeObjectURL(videoUrl);
      setVideoUrl(null);
    }
    setPreview(null);
  }

  async function handleInspect(item: Evidence) {
    if (preview?.id === item.id) {
      closePreview();
      return;
    }
    setError(null);
    if (videoUrl) {
      URL.revokeObjectURL(videoUrl);
      setVideoUrl(null);
    }
    try {
      const content = await readEvidence(workspaceId, item.id);
      if (content.mimeType.startsWith("video/") && content.contentBase64) {
        const binary = atob(content.contentBase64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        const blob = new Blob([bytes], { type: content.mimeType });
        setVideoUrl(URL.createObjectURL(blob));
      }
      setPreview(content);
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  function renderKindIcon(kind: Evidence["evidenceKind"]) {
    if (kind === "link") return <LinkIcon size={14} />;
    if (kind === "text") return <FileTextIcon size={14} />;
    return <PaperclipIcon size={14} />;
  }

  function kindLabel(kind: Evidence["evidenceKind"]) {
    if (kind === "link") return t(($) => $.evidence.modeLink);
    if (kind === "text") return t(($) => $.evidence.modeText);
    return t(($) => $.evidence.modeFile);
  }

  return (
    <div className="evidence-list-block">
      {error && <p className="error" style={{ margin: 0 }}>{error}</p>}
      {items.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>{t(($) => $.history.emptyEvidence)}</p>
      ) : (
        <ul className="evidence-list">
          {items.map((item) => {
            const isOpen = preview?.id === item.id;
            return (
              <li key={item.id} className={`evidence-row kind-${item.evidenceKind}`}>
                <div className="evidence-row-left">
                  <div className="evidence-kind-icon" aria-hidden="true">
                    {renderKindIcon(item.evidenceKind)}
                  </div>
                  <div className="evidence-row-main">
                    <div className="evidence-row-title">
                      <strong>{item.title || item.originalName}</strong>
                      <span className="pill pill-subtle" title={kindLabel(item.evidenceKind)}>
                        {kindLabel(item.evidenceKind)}
                      </span>
                    </div>
                    {item.evidenceKind === "link" && item.url ? (
                      <a className="evidence-url" dir="ltr" href={item.url} target="_blank" rel="noreferrer">
                        {item.url}
                      </a>
                    ) : item.evidenceKind === "text" && item.textContent ? (
                      <small className="evidence-meta-line text-clamp">{item.textContent}</small>
                    ) : (
                      <small className="evidence-meta-line">
                        {item.mimeType} · {formatBytes(item.sizeBytes)}
                        {item.sha256 ? ` · #${item.sha256.slice(0, 8)}` : ""}
                      </small>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  className={`btn-sm ${isOpen ? "btn-primary" : "btn-ghost"}`}
                  aria-pressed={isOpen}
                  onClick={() => void handleInspect(item)}
                >
                  <EyeIcon size={13} />
                  <span>{isOpen ? t(($) => $.evidence.closePreview) : t(($) => $.evidence.inspect)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {preview && (
        <div className="evidence-preview-card">
          <div className="evidence-preview-head">
            <div style={{ minWidth: 0 }}>
              <div className="row-title-line">
                <strong>{preview.title || preview.originalName}</strong>
                {preview.evidenceKind === "file" && (
                  <span className={`pill ${preview.verified ? "pill-success" : "badge-critical"}`}>
                    {preview.verified ? <CheckCircleIcon size={12} /> : <AlertIcon size={12} />}
                    <span>{preview.verified ? t(($) => $.evidence.verifiedSha) : "SHA-256 mismatch"}</span>
                  </span>
                )}
              </div>
            </div>
            <button type="button" className="btn-ghost btn-sm" onClick={closePreview}>
              {t(($) => $.evidence.closePreview)}
            </button>
          </div>

          {preview.evidenceKind === "link" && preview.url ? (
            <a className="evidence-url" dir="ltr" href={preview.url} target="_blank" rel="noreferrer">
              {preview.url}
            </a>
          ) : preview.textPreview ? (
            <pre className="code-preview">{preview.textPreview}</pre>
          ) : preview.mimeType.startsWith("image/") ? (
            <img
              className="evidence-image-preview"
              src={`data:${preview.mimeType};base64,${preview.contentBase64}`}
              alt={preview.originalName}
            />
          ) : preview.mimeType.startsWith("video/") && videoUrl ? (
            <video className="evidence-video-preview" controls src={videoUrl} />
          ) : (
            <p className="muted" style={{ margin: 0 }}>
              {preview.mimeType}
              {preview.sha256 ? ` · SHA-256 ${preview.sha256}` : ""}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
