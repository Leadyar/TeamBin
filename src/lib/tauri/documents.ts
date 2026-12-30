import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type DocumentKind = "file" | "link" | "note" | "decision";
export type DecisionStatus = "proposed" | "accepted" | "rejected" | "superseded" | "deprecated";
export type CategorySource = "rule" | "manual" | "ai";
export type ExtractionStatus = "none" | "extracted" | "empty" | "unsupported" | "failed";
export type DocumentLinkTarget = "task" | "person" | "team" | "jira_issue" | "meeting";
export type DocumentLink = {
  targetType: DocumentLinkTarget;
  targetId: string;
  /** Title of the linked record; null when it no longer exists. */
  label: string | null;
};
/** Section of a root document folder (ADR 0012). */
export type FolderSection = "subject" | "third_party";

/** A user-owned folder; on disk under `Subjects/` or `Third-Party Services/`. */
export type DocumentFolder = {
  id: string;
  /** Null for a root folder. */
  parentId: string | null;
  /** Section of the folder's root (set on every folder). */
  section: FolderSection;
  /** Display title, as typed (or as the source folder was named). */
  title: string;
  /** Name on disk: the title without forbidden characters, unique among siblings. */
  folderName: string;
  description: string;
  sortOrder: number;
  /** Documents directly in this folder. */
  itemCount: number;
  /** Documents in this folder and every folder below it. */
  totalCount: number;
  createdAt: string;
  updatedAt: string;
};

export type FolderSaveInput = {
  /** Omit to create a folder. */
  id?: string;
  title: string;
  description?: string;
  /** Places the folder under another folder. */
  parentId?: string;
  /** Makes it a root folder of this section (ignored when `parentId` is set). */
  section?: FolderSection;
  sortOrder?: number;
};

export type FolderSaveResult = {
  folder: DocumentFolder;
  folders: DocumentFolder[];
  /** Library copies that could not be moved; saving again retries them. */
  relocationFailures: number;
};

export type FolderDeleteResult = { folders: DocumentFolder[]; relocationFailures: number };

export type ItemsMoveResult = { moved: number; relocationFailures: number };

/** First rows of one sheet (capped at 200 rows x 40 columns, 200 characters per cell). */
export type SheetPreview = {
  /** Workbook sheets; a CSV or TSV file has one unnamed sheet (""). */
  sheets: string[];
  sheet: string;
  rows: string[][];
  truncated: boolean;
};

export type DocumentCategory = {
  id: string;
  /** Built-in categories are translated by slug; custom ones start with `custom-`. */
  slug: string;
  /** Custom display name, or null to use the translation. */
  name: string | null;
  folderName: string;
  keywords: string;
  extensions: string;
  sortOrder: number;
  isFallback: boolean;
  itemCount: number;
};

export type ScanSummary = {
  scanned: number;
  added: number;
  updated: number;
  duplicates: number;
  unchanged: number;
  removed: number;
  skipped: number;
  failed: number;
  unreadableFolders: number;
};

export type DocumentSource = {
  id: string;
  name: string;
  path: string;
  isActive: boolean;
  /** False when the folder is missing (unplugged drive, moved folder). */
  available: boolean;
  lastScannedAt: string | null;
  lastScan: ScanSummary | null;
  fileCount: number;
  /** Folder that scans place this source's files under (sub-folders become child folders). */
  targetFolderId: string | null;
};

export type DocumentSettings = {
  /** Where recordings without a meeting are stored. */
  recordingsFolderId: string | null;
  libraryPath: string | null;
  libraryAvailable: boolean;
  categories: DocumentCategory[];
  sources: DocumentSource[];
  itemCount: number;
  reviewCount: number;
};

export type DocumentItem = {
  id: string;
  /** Permanent number behind the `DOC-<n>` reference. */
  refNo: number;
  kind: DocumentKind;
  title: string;
  categoryId: string | null;
  categorySource: CategorySource;
  needsReview: boolean;
  /** Document folder; null keeps the category layout. */
  folderId: string | null;
  subfolder: string;
  libraryPath: string | null;
  fileName: string | null;
  extension: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  extractionStatus: ExtractionStatus;
  url: string | null;
  decisionNumber: number | null;
  decisionStatus: DecisionStatus | null;
  createdAt: string;
  updatedAt: string;
  snippet: string | null;
  tags: string[];
};

export type DocumentDetail = DocumentItem & {
  body: string;
  decisionContext: string;
  decisionConsequences: string;
  decidedOn: string | null;
  contentSha256: string | null;
  extractedText: string | null;
  origins: { sourceId: string; sourceName: string; relativePath: string }[];
  links: DocumentLink[];
  absolutePath: string | null;
};

export type DocumentSearchInput = {
  query?: string;
  kind?: DocumentKind | "";
  categoryId?: string;
  /** Only documents in this folder or any folder below it. */
  folderId?: string;
  /** Only documents in folders of this section. */
  section?: FolderSection;
  /** With `folderId`: only documents directly in that folder. */
  directOnly?: boolean;
  /** Only documents in no folder. */
  unfiled?: boolean;
  /** Only documents with every one of these tags. */
  tags?: string[];
  /** Lower-case file extension without the dot. */
  extension?: string;
  needsReview?: boolean;
  limit?: number;
  offset?: number;
};

export type FacetCount = { id: string; count: number };

/**
 * What a search matches, grouped by the ways to narrow it further. `total`,
 * `folders` (direct contents), and `unfiled` cover the whole library; the rest
 * covers only the open folder.
 */
export type DocumentFacets = {
  total: number;
  folders: FacetCount[];
  unfiled: number;
  categories: FacetCount[];
  tags: FacetCount[];
  kinds: (FacetCount & { id: DocumentKind })[];
  extensions: FacetCount[];
  needsReview: number;
};

export type DocumentSearchResult = { items: DocumentItem[]; total: number };

export type DocumentCreateInput = {
  kind: Exclude<DocumentKind, "file">;
  title: string;
  url?: string;
  body?: string;
  categoryId?: string;
  folderId?: string;
  subfolder?: string;
  tags?: string[];
  decisionStatus?: DecisionStatus;
  decisionContext?: string;
  decisionConsequences?: string;
  decidedOn?: string;
};

/** Omitted fields keep their value. */
export type DocumentUpdateInput = Partial<Omit<DocumentCreateInput, "kind" | "folderId">> & {
  id: string;
  needsReview?: boolean;
  /** A folder id moves the document there (subfolder resets unless given); null makes it unfiled. */
  folderId?: string | null;
};

/** Documents and folders linked to one TeamBin record. */
export type DocumentsForTarget = { items: DocumentItem[]; folders: DocumentFolder[] };

export type ScanProgress = { sourceId: string; processed: number; total: number };

export function getDocumentSettings(workspaceId: string): Promise<DocumentSettings> {
  return invoke("documents_settings_get", { input: { workspaceId } });
}

export function setDocumentLibrary(workspaceId: string, path: string): Promise<DocumentSettings> {
  return invoke("documents_library_set", { input: { workspaceId, path } });
}

export function setRecordingsFolder(workspaceId: string, folderId: string): Promise<DocumentSettings> {
  return invoke("documents_recordings_folder_set", { input: { workspaceId, folderId } });
}

export function saveDocumentCategory(
  workspaceId: string,
  category: { id?: string; name?: string | null; keywords: string; extensions: string },
): Promise<DocumentCategory> {
  return invoke("documents_category_save", { input: { workspaceId, ...category } });
}

export function deleteDocumentCategory(workspaceId: string, id: string): Promise<void> {
  return invoke("documents_category_delete", { input: { workspaceId, id } });
}

export function addDocumentSource(
  workspaceId: string,
  path: string,
  name?: string,
  targetFolderId?: string,
): Promise<DocumentSettings> {
  return invoke("documents_source_add", { input: { workspaceId, path, name, targetFolderId } });
}

/** `targetFolderId: null` clears the target; a folder id also places already-scanned unfiled documents. */
export function updateDocumentSource(
  workspaceId: string,
  id: string,
  changes: { name?: string; isActive?: boolean; targetFolderId?: string | null },
): Promise<DocumentSettings> {
  return invoke("documents_source_update", { input: { workspaceId, id, ...changes } });
}

export function removeDocumentSource(workspaceId: string, id: string): Promise<DocumentSettings> {
  return invoke("documents_source_remove", { input: { workspaceId, id } });
}

/** Scans one source, or every active source when `sourceId` is omitted. */
export function scanDocumentSources(workspaceId: string, sourceId?: string): Promise<ScanSummary> {
  return invoke("documents_scan", { input: { workspaceId, sourceId } });
}

/** What a sync picked up from the library folder. */
export type LibrarySyncSummary = {
  folders: number;
  added: number;
  updated: number;
  /** Documents whose file was moved or renamed in the library folder. */
  moved: number;
  failed: number;
  /** Documents whose file is gone; they stay in the app. */
  missing: number;
  /** Files are still being copied in; sync again shortly. */
  settling: boolean;
  /** Entries at the top of the library that belong to no section or category. */
  loose: string[];
};

/** Picks up changes made in the library folder; `filing` first moves loose entries into a section. */
export function syncDocumentLibrary(
  workspaceId: string,
  filing?: { loose: string[]; section: FolderSection },
): Promise<LibrarySyncSummary> {
  return invoke("documents_library_sync", { input: { workspaceId, ...filing } });
}

export type ImportSummary = {
  imported: number;
  /** Files whose content is already in the library; nothing was copied. */
  duplicates: number;
  /** Hidden files, links, and paths that no longer exist. */
  skipped: number;
  failed: number;
  unreadableFolders: number;
};

/**
 * Copies files and folders dropped from the computer into the library (the
 * originals stay). A dropped folder becomes a library folder below
 * `folderId`, or a root folder of `section` (Subjects when neither is set);
 * loose files go into `folderId`, or stay unfiled for the categorizer.
 */
export function importDocumentPaths(
  workspaceId: string,
  paths: string[],
  destination: { folderId: string | null; section: FolderSection | null },
): Promise<ImportSummary> {
  return invoke("documents_import_paths", {
    input: { workspaceId, paths, folderId: destination.folderId ?? undefined, section: destination.section ?? undefined },
  });
}

export function onDocumentScanProgress(handler: (progress: ScanProgress) => void): Promise<UnlistenFn> {
  return listen<ScanProgress>("documents://scan-progress", (event) => handler(event.payload));
}

export function searchDocuments(workspaceId: string, input: DocumentSearchInput): Promise<DocumentSearchResult> {
  return invoke("documents_search", {
    input: { workspaceId, ...input, kind: input.kind || undefined },
  });
}

export function getDocumentFacets(workspaceId: string, input: DocumentSearchInput): Promise<DocumentFacets> {
  return invoke("documents_facets", {
    input: { workspaceId, ...input, kind: input.kind || undefined },
  });
}

export function getDocument(workspaceId: string, id: string): Promise<DocumentDetail> {
  return invoke("documents_item_get", { input: { workspaceId, id } });
}

export function createDocument(workspaceId: string, input: DocumentCreateInput): Promise<DocumentDetail> {
  return invoke("documents_item_create", { input: { workspaceId, ...input } });
}

export function updateDocument(workspaceId: string, input: DocumentUpdateInput): Promise<DocumentDetail> {
  return invoke("documents_item_update", { input: { workspaceId, ...input } });
}

export function deleteDocument(workspaceId: string, id: string): Promise<void> {
  return invoke("documents_item_delete", { input: { workspaceId, id } });
}

export function listDocumentTags(workspaceId: string): Promise<{ tag: string; count: number }[]> {
  return invoke("documents_tags", { input: { workspaceId } });
}

export function readDocumentFile(
  workspaceId: string,
  id: string,
): Promise<{ mimeType: string; contentBase64: string }> {
  return invoke("documents_file_read", { input: { workspaceId, id } });
}

/** The whole text of a Markdown file. `revision` names the content on disk. */
export function readMarkdown(workspaceId: string, id: string): Promise<{ text: string; revision: string }> {
  return invoke("documents_markdown_read", { input: { workspaceId, id } });
}

/** Writes the library file; refused when it no longer has the content of `revision`. */
export function saveMarkdown(workspaceId: string, id: string, text: string, revision: string): Promise<DocumentDetail> {
  return invoke("documents_markdown_save", { input: { workspaceId, id, text, revision } });
}

/** Opens a library copy (or, without `id`, the library folder) on this computer. */
export function openDocumentFile(workspaceId: string, id: string | null, reveal: boolean): Promise<void> {
  return invoke("documents_file_open", { input: { workspaceId, id, reveal } });
}

/** Opens a document folder, a section, or (with neither) the library in the computer's file manager. */
export function openLibraryFolder(workspaceId: string, place: { folderId: string | null; section: FolderSection | null }): Promise<void> {
  return invoke("documents_folder_open", { input: { workspaceId, ...place } });
}

export function pickDocumentFolder(): Promise<string | null> {
  return invoke("documents_pick_folder");
}

export function exportDocumentsForAi(
  workspaceId: string,
  onlyNeedsReview: boolean,
): Promise<{ path: string; itemCount: number }> {
  return invoke("documents_ai_export", { input: { workspaceId, onlyNeedsReview } });
}

export function importDocumentAiResult(
  workspaceId: string,
): Promise<{ applied: number; keptManual: number; ignored: number }> {
  return invoke("documents_ai_import", { input: { workspaceId } });
}

/** What a link starts from: a document (`id`) or a folder (`folderId`). */
export type DocumentLinkOwner = { id: string; folderId?: never } | { folderId: string; id?: never };

function linkOwner(owner: string | DocumentLinkOwner): DocumentLinkOwner {
  return typeof owner === "string" ? { id: owner } : owner;
}

/** Links a document (pass its id) or a folder (`{ folderId }`) to a record. */
export function linkDocument(
  workspaceId: string,
  owner: string | DocumentLinkOwner,
  targetType: DocumentLinkTarget,
  targetId: string,
): Promise<DocumentDetail["links"]> {
  return invoke("documents_item_link_add", {
    input: { workspaceId, ...linkOwner(owner), targetType, targetId },
  });
}

export function unlinkDocument(
  workspaceId: string,
  owner: string | DocumentLinkOwner,
  targetType: DocumentLinkTarget,
  targetId: string,
): Promise<DocumentDetail["links"]> {
  return invoke("documents_item_link_remove", {
    input: { workspaceId, ...linkOwner(owner), targetType, targetId },
  });
}

/** Documents and folders linked to one TeamBin record, such as a task or a meeting. */
export function documentsForTarget(
  workspaceId: string,
  targetType: DocumentLinkTarget,
  targetId: string,
): Promise<DocumentsForTarget> {
  return invoke("documents_for_target", { input: { workspaceId, targetType, targetId } });
}

// ---------------------------------------------------------------------------
// Folders (ADR 0012)
// ---------------------------------------------------------------------------

/** Every folder, ordered by sort order and title; build the tree from `parentId`. */
export function listFolders(workspaceId: string): Promise<DocumentFolder[]> {
  return invoke("documents_folders_list", { input: { workspaceId } });
}

/** Creates or updates (renames, moves) a folder; moves affected library copies right away. */
export function saveFolder(workspaceId: string, input: FolderSaveInput): Promise<FolderSaveResult> {
  return invoke("documents_folder_save", { input: { workspaceId, ...input } });
}

/** Deletes a folder; its documents and sub-folders move up to its parent (nothing is deleted). */
export function deleteFolder(workspaceId: string, id: string): Promise<FolderDeleteResult> {
  return invoke("documents_folder_delete", { input: { workspaceId, id } });
}

/**
 * Puts documents in a folder (`folderId: null` makes them unfiled). Without
 * `subfolder`, documents that change folder start at the folder itself.
 */
export function moveItems(
  workspaceId: string,
  ids: string[],
  folderId: string | null,
  subfolder?: string,
): Promise<ItemsMoveResult> {
  return invoke("documents_items_move", { input: { workspaceId, ids, folderId, subfolder } });
}

/** Table preview of a spreadsheet, CSV, or TSV document; `sheet` picks a workbook sheet. */
export function sheetPreview(workspaceId: string, id: string, sheet?: string): Promise<SheetPreview> {
  return invoke("documents_sheet_preview", { input: { workspaceId, id, sheet } });
}

// ---------------------------------------------------------------------------
// AI agent (the user's own Claude Code CLI)
// ---------------------------------------------------------------------------

export const AGENT_MODEL_ALIASES = ["opus", "sonnet", "haiku", "fable"] as const;
export const AGENT_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type AgentEffort = (typeof AGENT_EFFORTS)[number];
export type AgentScope = "review" | "all" | "source";

export type AgentSettings = {
  provider: "claude-code";
  cliPath: string | null;
  /** A model alias or a full Claude model name. */
  model: string;
  effort: AgentEffort;
  /** Spending cap for one call (one batch), in US dollars. */
  maxBudgetUsd: number;
  batchSize: number;
  /** When the user agreed to send excerpts; null means no agent runs. */
  consentedAt: string | null;
  /** When the user agreed to send team members' activity for 1:1 analysis. */
  peopleConsentedAt: string | null;
};

export type AgentSettingsInput = Omit<AgentSettings, "provider" | "consentedAt" | "peopleConsentedAt"> & {
  consent: boolean;
  /** Left out, the stored choice is kept. */
  peopleConsent?: boolean;
};

export type AgentStatus = { available: boolean; binaryPath: string | null; version: string | null };

export type AgentRunResult = {
  total: number;
  applied: number;
  keptManual: number;
  ignored: number;
  lowConfidence: number;
  costUsd: number;
  cancelled: boolean;
  /** Folder proposals saved for review (folders mode). */
  proposals: number;
};

/** `categories` sorts documents; `folders` proposes a folder per source directory (ADR 0013). */
export type AgentMode = "categories" | "folders";

export type AgentProgress = {
  workspaceId: string;
  /** Documents whose answers are applied. */
  processed: number;
  total: number;
  /** Documents in the call waiting for Claude right now. */
  inFlight: number;
  /** The run is over (finished, stopped, or failed). */
  finished: boolean;
  mode: AgentMode;
};

export function getAgentSettings(workspaceId: string): Promise<AgentSettings> {
  return invoke("documents_agent_settings_get", { input: { workspaceId } });
}

export function saveAgentSettings(workspaceId: string, input: AgentSettingsInput): Promise<AgentSettings> {
  return invoke("documents_agent_settings_save", { input: { workspaceId, ...input } });
}

/** Finds the CLI and reads its version; sends nothing to a model. */
export function getAgentStatus(workspaceId: string): Promise<AgentStatus> {
  return invoke("documents_agent_status", { input: { workspaceId } });
}

/** One tiny request with the configured model, to check sign-in and model name. */
export function testAgent(workspaceId: string): Promise<{ costUsd: number }> {
  return invoke("documents_agent_test", { input: { workspaceId } });
}

export function runAgent(
  workspaceId: string,
  scope: AgentScope,
  sourceId?: string,
  mode: AgentMode = "categories",
): Promise<AgentRunResult> {
  return invoke("documents_agent_run", { input: { workspaceId, scope, sourceId, mode } });
}

/** Where a proposal puts its group: a section, or `none` to leave it unfiled. */
export type ProposalSection = FolderSection | "none";

/** A folder the AI suggests for one source directory, waiting for review. */
export type FolderProposal = {
  id: string;
  sourceId: string;
  sourceName: string;
  /** Source-relative directory (up to two levels) or a file at the source root. */
  groupPath: string;
  fileCount: number;
  section: ProposalSection;
  /** Folder titles from the root down, e.g. vendor then service. */
  path: string[];
  description: string;
  confidence: "high" | "low";
  createdAt: string;
};

export type ProposalApplyRow = { id: string; section: ProposalSection; path: string[]; description?: string };

export type ProposalsApplyResult = { appliedGroups: number; movedItems: number; relocationFailures: number };

export function listFolderProposals(workspaceId: string): Promise<FolderProposal[]> {
  return invoke("documents_folder_proposals_list", { input: { workspaceId } });
}

/** Creates or reuses each folder chain and moves the group's unfiled documents into it. */
export function applyFolderProposals(workspaceId: string, rows: ProposalApplyRow[]): Promise<ProposalsApplyResult> {
  return invoke("documents_folder_proposals_apply", { input: { workspaceId, rows } });
}

export function dismissFolderProposals(workspaceId: string, ids: string[]): Promise<number> {
  return invoke("documents_folder_proposals_dismiss", { input: { workspaceId, ids } });
}

export function cancelAgent(workspaceId: string): Promise<void> {
  return invoke("documents_agent_cancel", { input: { workspaceId } });
}

export function onAgentProgress(handler: (progress: AgentProgress) => void): Promise<UnlistenFn> {
  return listen<AgentProgress>("documents://agent-progress", (event) => handler(event.payload));
}

/** The run in progress for this workspace, if any. */
export function getCurrentAgentRun(workspaceId: string): Promise<AgentProgress | null> {
  return invoke("documents_agent_current", { input: { workspaceId } });
}

export type DocumentCopyResult = {
  copied: number;
  failed: number;
  ids: string[];
  /** The new top folder, when a folder was copied. */
  folderId: string | null;
};

/** Copies documents into a folder (`null`: the category layout). Each copy is a document of its own. */
export function copyItems(workspaceId: string, ids: string[], folderId: string | null): Promise<DocumentCopyResult> {
  return invoke("documents_items_copy", { input: { workspaceId, ids, folderId } });
}

/** Copies a folder with everything in it, under another folder or to the top of a section. */
export function copyFolder(
  workspaceId: string,
  id: string,
  destination: { parentId: string } | { section: FolderSection },
): Promise<DocumentCopyResult> {
  return invoke("documents_folder_copy", { input: { workspaceId, id, ...destination } });
}

/** Records a folder is linked to. */
export function listFolderLinks(workspaceId: string, id: string): Promise<DocumentLink[]> {
  return invoke("documents_folder_links", { input: { workspaceId, id } });
}

export type ArchiveSource = "evidence" | "meeting_image" | "post_mortem" | "meeting_note";

/** A file or write-up kept elsewhere in the app (ADR 0014). Copying it adds it to the library. */
export type ArchiveEntry = {
  source: ArchiveSource;
  id: string;
  kind: "file" | "link" | "text";
  title: string;
  /** Title of the task or meeting it belongs to. */
  context: string | null;
  targetType: DocumentLinkTarget | null;
  targetId: string | null;
  fileName: string | null;
  extension: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  url: string | null;
  text: string;
  createdAt: string;
  /** Library copy of this record, when there is one. */
  itemId: string | null;
  itemRefNo: number | null;
};

export type ArchiveCopyResult = { copied: number; existing: number; failed: number; ids: string[] };

export function listArchive(workspaceId: string, query?: string): Promise<ArchiveEntry[]> {
  return invoke("documents_archive_list", { input: { workspaceId, query } });
}

export function copyArchive(
  workspaceId: string,
  entries: { source: ArchiveSource; id: string }[],
  folderId: string | null,
): Promise<ArchiveCopyResult> {
  return invoke("documents_archive_copy", { input: { workspaceId, entries, folderId } });
}
