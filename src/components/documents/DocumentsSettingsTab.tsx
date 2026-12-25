import { useMemo, useState } from "react";
import { buildFolderTree, factLine, flattenFolderTree, scanSummaryParts } from "../../lib/documents";
import { formatCommandError, formatDateInWorkspaceTimezone } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import {
  addDocumentSource,
  openDocumentFile,
  pickDocumentFolder,
  removeDocumentSource,
  setDocumentLibrary,
  updateDocumentSource,
  type DocumentFolder,
  type DocumentSettings,
  type DocumentSource,
} from "../../lib/tauri/documents";
import { SettingsGroup, SettingsRow } from "../shared/SettingsLayout";
import { AlertIcon, ExternalLinkIcon, FolderIcon, PlusIcon, RefreshIcon, SettingsIcon, SparklesIcon, TrashIcon } from "../shared/Icons";

type DocumentsSettingsTabProps = {
  workspaceId: string;
  workspaceTimezone: string;
  settings: DocumentSettings;
  /** Folders a source can feed into. */
  folders: DocumentFolder[];
  scanning: boolean;
  onSettings: (settings: DocumentSettings) => void;
  onChanged: () => void;
  onScan: (sourceId: string) => void;
  onError: (message: string) => void;
  /** An AI run is placing documents; source folders cannot change meanwhile. */
  agentBusy: boolean;
  /** Opens Settings › AI assistant, where the Claude connection is set. */
  onOpenAiSettings?: () => void;
};

export function DocumentsSettingsTab({
  workspaceId,
  workspaceTimezone,
  settings,
  folders,
  scanning,
  onSettings,
  onChanged,
  onScan,
  onError,
  agentBusy,
  onOpenAiSettings,
}: DocumentsSettingsTabProps) {
  const { locale, calendarSystem, t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  const folderOptions = useMemo(() => {
    const tree = buildFolderTree(folders);
    return [
      { section: "subject", label: t(($) => $.documents.folders.sectionSubjects), nodes: flattenFolderTree(tree.subject) },
      { section: "third_party", label: t(($) => $.documents.folders.sectionThirdParty), nodes: flattenFolderTree(tree.third_party) },
    ].filter((group) => group.nodes.length > 0);
  }, [folders, t]);

  async function run<T>(action: () => Promise<T>): Promise<T | undefined> {
    setBusy(true);
    try {
      return await action();
    } catch (reason) {
      onError(formatCommandError(reason));
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  async function chooseLibrary() {
    const folder = await run(pickDocumentFolder);
    if (!folder) return;
    const next = await run(() => setDocumentLibrary(workspaceId, folder));
    if (next) onSettings(next);
  }

  async function addSource() {
    const folder = await run(pickDocumentFolder);
    if (!folder) return;
    const next = await run(() => addDocumentSource(workspaceId, folder));
    if (next) onSettings(next);
  }

  async function toggleSource(source: DocumentSource) {
    const next = await run(() => updateDocumentSource(workspaceId, source.id, { isActive: !source.isActive }));
    if (next) onSettings(next);
  }

  async function setSourceTarget(source: DocumentSource, targetFolderId: string) {
    const next = await run(() => updateDocumentSource(workspaceId, source.id, { targetFolderId: targetFolderId || null }));
    if (next) {
      onSettings(next);
      onChanged();
    }
  }

  async function removeSource(source: DocumentSource) {
    setConfirmRemove(null);
    const next = await run(() => removeDocumentSource(workspaceId, source.id));
    if (next) onSettings(next);
  }

  function sourceHint(source: DocumentSource): string {
    if (!source.available) return t(($) => $.documents.settings.sourceMissing, { path: source.path });
    const parts = [source.path];
    if (source.lastScannedAt) {
      parts.push(
        t(($) => $.documents.settings.lastScanned, {
          date: formatDateInWorkspaceTimezone(source.lastScannedAt, workspaceTimezone, locale, calendarSystem),
        }),
      );
      if (source.lastScan) {
        parts.push(
          ...scanSummaryParts(source.lastScan)
            .filter((part) => part.key !== "unchanged")
            .map(({ key, count }) => t(($) => $.documents.scanResult[key], { count })),
        );
      }
    } else {
      parts.push(t(($) => $.documents.settings.neverScanned));
    }
    return factLine(parts);
  }

  return (
    <div className="docs-settings">
      <SettingsGroup title={t(($) => $.documents.settings.libraryTitle)} description={t(($) => $.documents.settings.libraryDesc)}>
        <div className="sx-card">
          <SettingsRow
            label={
              settings.libraryPath ? (
                <bdi className="docs-path">{settings.libraryPath}</bdi>
              ) : (
                t(($) => $.documents.settings.libraryNotSet)
              )
            }
            hint={
              settings.libraryPath && !settings.libraryAvailable
                ? t(($) => $.documents.settings.libraryMissing)
                : t(($) => $.documents.settings.libraryHint)
            }
          >
            {settings.libraryPath && settings.libraryAvailable && (
              <button type="button" className="sx-btn is-sm is-ghost" onClick={() => void run(() => openDocumentFile(workspaceId, null, false))}>
                <ExternalLinkIcon size={13} />
                <span>{t(($) => $.documents.settings.openFolder)}</span>
              </button>
            )}
            <button type="button" className={`sx-btn is-sm ${settings.libraryPath ? "" : "is-primary"}`} disabled={busy} onClick={() => void chooseLibrary()}>
              <FolderIcon size={13} />
              <span>{settings.libraryPath ? t(($) => $.documents.settings.change) : t(($) => $.documents.settings.choose)}</span>
            </button>
          </SettingsRow>
        </div>
      </SettingsGroup>

      <SettingsGroup title={t(($) => $.documents.settings.sourcesTitle)} description={t(($) => $.documents.settings.sourcesDesc)}>
        {settings.sources.length > 0 && (
          <div className="sx-card">
            {settings.sources.map((source) => (
              <SettingsRow
                key={source.id}
                label={
                  <span className={`docs-source-name ${source.isActive ? "" : "is-paused"}`}>
                    {!source.available && <AlertIcon size={13} />}
                    {source.name}
                    <span className="sx-badge">{t(($) => $.documents.settings.fileCount, { count: source.fileCount })}</span>
                    {!source.isActive && <span className="sx-badge">{t(($) => $.documents.settings.paused)}</span>}
                  </span>
                }
                hint={sourceHint(source)}
              >
                {confirmRemove === source.id ? (
                  <span className="docs-confirm" role="group" aria-label={t(($) => $.documents.settings.removeConfirm)}>
                    <span>{t(($) => $.documents.settings.removeConfirm)}</span>
                    <button type="button" className="sx-btn is-sm is-danger" onClick={() => void removeSource(source)}>
                      {t(($) => $.documents.settings.remove)}
                    </button>
                    <button type="button" className="sx-btn is-sm" onClick={() => setConfirmRemove(null)}>
                      {t(($) => $.common.cancel)}
                    </button>
                  </span>
                ) : (
                  <>
                    <select
                      className="quiet-select docs-source-target"
                      value={source.targetFolderId ?? ""}
                      disabled={busy || agentBusy}
                      onChange={(event) => void setSourceTarget(source, event.target.value)}
                      aria-label={t(($) => $.documents.settings.targetFolder)}
                      title={t(($) => $.documents.settings.targetFolderHint)}
                    >
                      <option value="">{t(($) => $.documents.settings.targetNone)}</option>
                      {folderOptions.map((group) => (
                        <optgroup key={group.section} label={group.label}>
                          {group.nodes.map((node) => (
                            <option key={node.folder.id} value={node.folder.id}>
                              {`${"\u2003".repeat(node.depth)}${node.folder.title}`}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="sx-btn is-sm"
                      disabled={scanning || !source.available || !settings.libraryPath}
                      onClick={() => onScan(source.id)}
                    >
                      <RefreshIcon size={13} className={scanning ? "spin" : ""} />
                      <span>{t(($) => $.documents.settings.scan)}</span>
                    </button>
                    <button type="button" className="sx-btn is-sm is-ghost" disabled={busy} onClick={() => void toggleSource(source)}>
                      {source.isActive ? t(($) => $.documents.settings.pause) : t(($) => $.documents.settings.resume)}
                    </button>
                    <button
                      type="button"
                      className="tm-icon-btn is-danger"
                      onClick={() => setConfirmRemove(source.id)}
                      aria-label={t(($) => $.documents.settings.remove)}
                      title={t(($) => $.documents.settings.remove)}
                    >
                      <TrashIcon size={15} />
                    </button>
                  </>
                )}
              </SettingsRow>
            ))}
          </div>
        )}
        {settings.sources.length > 0 && folders.length > 0 && <p className="muted docs-source-target-note">{t(($) => $.documents.settings.targetFolderHint)}</p>}
        <div>
          <button type="button" className="sx-btn is-ghost is-sm" disabled={busy} onClick={() => void addSource()}>
            <PlusIcon size={13} />
            <span>{t(($) => $.documents.settings.addSource)}</span>
          </button>
        </div>
      </SettingsGroup>

      <SettingsGroup
        title={t(($) => $.documents.agent.title)}
        description={t(($) => $.documents.agent.movedHint)}
        aside={<SparklesIcon size={15} className="muted" />}
      >
        {onOpenAiSettings && (
          <div className="sx-card">
            <SettingsRow label={t(($) => $.settings.ai.title)} hint={t(($) => $.documents.agent.movedRowHint)}>
              <button type="button" className="sx-btn is-sm" onClick={onOpenAiSettings}>
                <SettingsIcon size={13} />
                <span>{t(($) => $.documents.agent.openAiSettings)}</span>
              </button>
            </SettingsRow>
          </div>
        )}
      </SettingsGroup>
    </div>
  );
}
