import { useEffect, useMemo, useState } from "react";
import {
  readEvidence,
  type Evidence,
  type EvidenceContent,
  type TaskInstance,
} from "../../lib/tauri";
import { formatBytes, formatCommandError, formatDayHeading } from "../../lib/format";
import { intlLocale, useI18n } from "../../lib/i18n";
import {
  FileTextIcon,
  LinkIcon,
  PaperclipIcon,
  PlusIcon,
} from "../shared/Icons";
import { EvidenceComposer } from "../shared/MediaPreview";
import { Modal } from "../shared/Modal";
import { TaskEvidencePreviewPane } from "./TaskEvidencePreviewPane";

export type TaskEvidenceModalProps = {
  isOpen: boolean;
  onClose: () => void;
  task: TaskInstance;
  taskName: string;
  workspaceId: string;
  evidence: Evidence[];
  onEvidenceCreated?: (item: Evidence) => void;
};

export function TaskEvidenceModal({
  isOpen,
  onClose,
  task,
  taskName,
  workspaceId,
  evidence,
  onEvidenceCreated,
}: TaskEvidenceModalProps) {
  const { t, locale, calendarSystem } = useI18n();
  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );

  // Filter evidence for this task
  const taskEvidence = useMemo(
    () => evidence.filter((e) => e.taskInstanceId === task.id),
    [evidence, task.id],
  );

  const [activeTab, setActiveTab] = useState<"view" | "add">("view");
  const [kindFilter, setKindFilter] = useState<"all" | "file" | "link" | "text">("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Preview state
  const [previewContent, setPreviewContent] = useState<EvidenceContent | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Parsed domain for links
  const parsedDomain = useMemo(() => {
    if (!previewContent?.url) return null;
    try {
      const u = new URL(previewContent.url);
      return u.hostname;
    } catch {
      return null;
    }
  }, [previewContent?.url]);

  // Filter items by selected kind
  const filteredItems = useMemo(() => {
    if (kindFilter === "all") return taskEvidence;
    return taskEvidence.filter((item) => item.evidenceKind === kindFilter);
  }, [taskEvidence, kindFilter]);

  // If no item selected or current selection is not in list, select first available
  useEffect(() => {
    if (filteredItems.length > 0) {
      if (!selectedId || !filteredItems.some((i) => i.id === selectedId)) {
        setSelectedId(filteredItems[0].id);
      }
    } else {
      setSelectedId(null);
      setPreviewContent(null);
    }
  }, [filteredItems, selectedId]);

  // Load selected evidence content
  useEffect(() => {
    if (!selectedId) {
      setPreviewContent(null);
      setPreviewError(null);
      return;
    }

    let isMounted = true;
    setPreviewLoading(true);
    setPreviewError(null);

    // Clean up previous video blob URL
    if (videoUrl) {
      URL.revokeObjectURL(videoUrl);
      setVideoUrl(null);
    }

    readEvidence(workspaceId, selectedId)
      .then((content) => {
        if (!isMounted) return;
        if (content.mimeType.startsWith("video/") && content.contentBase64) {
          try {
            const binary = atob(content.contentBase64);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
            const blob = new Blob([bytes], { type: content.mimeType });
            setVideoUrl(URL.createObjectURL(blob));
          } catch {
            // Video decoding fallback
          }
        }
        setPreviewContent(content);
      })
      .catch((err) => {
        if (!isMounted) return;
        setPreviewError(formatCommandError(err));
      })
      .finally(() => {
        if (isMounted) setPreviewLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [selectedId, workspaceId]);

  // Cleanup video url on unmount
  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  if (!isOpen) return null;

  function handleCreated(created: Evidence) {
    onEvidenceCreated?.(created);
    setSelectedId(created.id);
    setActiveTab("view");
  }

  function handleDownload(content: EvidenceContent) {
    if (!content.contentBase64) return;
    try {
      const binary = atob(content.contentBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: content.mimeType || "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = content.originalName || "attachment";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error("Download failed:", err);
    }
  }

  async function handleCopy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Copy failed:", err);
    }
  }

  const fileCount = taskEvidence.filter((e) => e.evidenceKind === "file").length;
  const linkCount = taskEvidence.filter((e) => e.evidenceKind === "link").length;
  const textCount = taskEvidence.filter((e) => e.evidenceKind === "text").length;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      className="task-evidence-modal-card"
      size="xl"
      title={
        <div className="evidence-modal-header-content">
          <div className="evidence-modal-title-group">
            <span className="modal-icon-badge evidence-badge-icon" aria-hidden="true">
              <PaperclipIcon size={18} />
            </span>
            <div className="evidence-modal-title-text">
              <div className="evidence-modal-title-row">
                <h3 id="task-evidence-modal-title">{t(($) => $.drawer.tabEvidence)}</h3>
                <span className="pill pill-subtle">
                  {numFmt.format(taskEvidence.length)} {t(($) => $.evidence.items)}
                </span>
              </div>
              <p className="modal-subtitle" title={taskName}>
                {taskName}
              </p>
            </div>
          </div>

          <div className="evidence-modal-nav-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "view"}
              className={`evidence-nav-tab ${activeTab === "view" ? "active" : ""}`}
              onClick={() => setActiveTab("view")}
            >
              <PaperclipIcon size={13} />
              <span>{t(($) => $.evidence.recordedEvidence)} ({numFmt.format(taskEvidence.length)})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "add"}
              className={`evidence-nav-tab ${activeTab === "add" ? "active" : ""}`}
              onClick={() => setActiveTab("add")}
            >
              <PlusIcon size={13} />
              <span>{t(($) => $.evidence.addNewEvidence)}</span>
            </button>
          </div>
        </div>
      }
    >
      {/* Tab 1: View Documents */}
      {activeTab === "view" && (
        <div className="evidence-modal-body">
          {taskEvidence.length === 0 ? (
            <div className="evidence-empty-state">
              <div className="evidence-empty-icon" aria-hidden="true">
                <PaperclipIcon size={36} />
              </div>
              <h4>{t(($) => $.evidence.noAttachmentsOrEvidenceRecorded)}</h4>
              <p>
                {t(($) => $.evidence.attachImageFilesVideosReports)}
              </p>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => setActiveTab("add")}
              >
                <PlusIcon size={13} />
                <span>{t(($) => $.evidence.addFirstEvidence)}</span>
              </button>
            </div>
          ) : (
            <div className="evidence-master-detail">
              {/* Right Sidebar: Filter Chips + List of Items */}
              <aside className="evidence-sidebar-column">
                {/* Category Filter Chips Bar */}
                <div className="evidence-filter-chips" role="toolbar" aria-label={t(($) => $.evidence.filterByEvidenceType)}>
                  <button
                    type="button"
                    className={`evidence-filter-btn ${kindFilter === "all" ? "active" : ""}`}
                    onClick={() => setKindFilter("all")}
                  >
                    {t(($) => $.common.all)} ({numFmt.format(taskEvidence.length)})
                  </button>
                  <button
                    type="button"
                    className={`evidence-filter-btn ${kindFilter === "file" ? "active" : ""}`}
                    onClick={() => setKindFilter("file")}
                  >
                    {t(($) => $.evidence.files)} ({numFmt.format(fileCount)})
                  </button>
                  <button
                    type="button"
                    className={`evidence-filter-btn ${kindFilter === "link" ? "active" : ""}`}
                    onClick={() => setKindFilter("link")}
                  >
                    {t(($) => $.evidence.links)} ({numFmt.format(linkCount)})
                  </button>
                  <button
                    type="button"
                    className={`evidence-filter-btn ${kindFilter === "text" ? "active" : ""}`}
                    onClick={() => setKindFilter("text")}
                  >
                    {t(($) => $.evidence.text)} ({numFmt.format(textCount)})
                  </button>
                </div>

                {/* Sidebar Scrollable Items List */}
                <div className="evidence-sidebar-list" role="list">
                  {filteredItems.length === 0 ? (
                    <div className="evidence-sidebar-empty">
                      <p className="muted">{t(($) => $.evidence.noEvidenceFoundInThis)}</p>
                    </div>
                  ) : (
                    filteredItems.map((item) => {
                      const isSelected = selectedId === item.id;
                      const dateKey = item.createdAt.slice(0, 10);
                      return (
                        <div
                          key={item.id}
                          className={`evidence-item-card kind-${item.evidenceKind} ${
                            isSelected ? "is-selected" : ""
                          }`}
                          onClick={() => setSelectedId(item.id)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              setSelectedId(item.id);
                            }
                          }}
                        >
                          <div className="evidence-item-icon" aria-hidden="true">
                            {item.evidenceKind === "link" ? (
                              <LinkIcon size={16} />
                            ) : item.evidenceKind === "text" ? (
                              <FileTextIcon size={16} />
                            ) : (
                              <PaperclipIcon size={16} />
                            )}
                          </div>
                          <div className="evidence-item-info">
                            <strong className="evidence-item-title" title={item.title || item.originalName}>
                              {item.title || item.originalName}
                            </strong>
                            <div className="evidence-item-meta">
                              {item.evidenceKind === "file" && (
                                <span>{formatBytes(item.sizeBytes)} · </span>
                              )}
                              <span>{formatDayHeading(dateKey, locale, calendarSystem)}</span>
                              {item.sha256 && (
                                <span className="evidence-hash-tag" title={item.sha256}>
                                  {" "}· #{item.sha256.slice(0, 6)}
                                </span>
                              )}
                            </div>
                          </div>
                          {isSelected && (
                            <span className="evidence-selected-badge" aria-hidden="true" />
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </aside>

              {/* Left Column: Preview Pane */}
              <TaskEvidencePreviewPane
                previewLoading={previewLoading}
                previewError={previewError}
                previewContent={previewContent}
                selectedItem={taskEvidence.find((e) => e.id === selectedId) || null}
                parsedDomain={parsedDomain}
                copied={copied}
                onCopy={handleCopy}
                onDownload={handleDownload}
                locale={locale}
                calendarSystem={calendarSystem}
              />
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Add New Evidence */}
      {activeTab === "add" && (
        <div className="evidence-composer-container">
          <EvidenceComposer
            workspaceId={workspaceId}
            taskInstanceId={task.id}
            observationId={null}
            onCreated={handleCreated}
          />
        </div>
      )}
    </Modal>
  );
}
