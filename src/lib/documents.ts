/** Pure helpers for the document collector screens. */
import { matchesAllWords } from "./search";
import type { ArchiveSource, DocumentCategory, DocumentFolder, DocumentItem, DocumentKind, FacetCount, FolderSection } from "./tauri/documents";

export type PreviewKind = "image" | "pdf" | "video" | "text" | "none";

const IMAGE_PREVIEW = new Set(["image/jpeg", "image/png", "image/gif", "image/webp", "image/svg+xml", "image/bmp"]);
const VIDEO_PREVIEW = new Set(["video/mp4", "video/webm", "video/quicktime"]);

/** How the detail view can show a library file inside the app. */
export function previewKind(item: Pick<DocumentItem, "kind" | "mimeType" | "extractionStatus">): PreviewKind {
  if (item.kind !== "file") return "none";
  const mime = item.mimeType ?? "";
  if (IMAGE_PREVIEW.has(mime)) return "image";
  if (mime === "application/pdf") return "pdf";
  if (VIDEO_PREVIEW.has(mime)) return "video";
  if (item.extractionStatus === "extracted") return "text";
  return "none";
}

/** Splits "api, Payments  ,#infra" into tags the way the backend stores them. */
export function parseTags(raw: string): string[] {
  const tags: string[] = [];
  for (const part of raw.split(/[,\u060c\n]/)) {
    const tag = part.trim().replace(/^#+/, "").toLowerCase().slice(0, 40).trim();
    if (tag && !tags.includes(tag)) tags.push(tag);
  }
  return tags;
}

/** Built-in categories have a translation key; custom ones show their own name. */
export function isBuiltInCategory(category: Pick<DocumentCategory, "slug">): boolean {
  return !category.slug.startsWith("custom-");
}

/** Short uppercase file badge such as "PDF" or "XLSX". */
export function fileBadge(item: Pick<DocumentItem, "kind" | "extension">): string | null {
  if (item.kind !== "file" || !item.extension) return null;
  return item.extension.slice(0, 5).toUpperCase();
}

const SCAN_COUNTS = ["folders", "added", "updated", "moved", "duplicates", "removed", "missing", "failed", "unchanged"] as const;
type ScanCount = (typeof SCAN_COUNTS)[number];

/** Counts worth showing after a scan or sync (or both, added up), in a stable order, zeros left out. */
export function scanSummaryParts(...summaries: Partial<Record<ScanCount, number>>[]): { key: ScanCount; count: number }[] {
  return SCAN_COUNTS.map((key) => ({
    key,
    count: summaries.reduce((sum, summary) => sum + (summary[key] ?? 0), 0),
  })).filter((part) => part.count > 0);
}

/** Library path shown to the user: category folder, subfolder, file name. */
export function libraryPathSegments(libraryPath: string | null): string[] {
  return (libraryPath ?? "").split("/").filter(Boolean);
}

/** Visual family of a document, used for its icon and colour. */
export type FileFamily =
  | "pdf"
  | "doc"
  | "sheet"
  | "slide"
  | "image"
  | "video"
  | "audio"
  | "text"
  | "code"
  | "archive"
  | "link"
  | "note"
  | "decision"
  | "other";

const FAMILY_BY_EXTENSION: Record<string, FileFamily> = {};
const FAMILY_LISTS: [FileFamily, string[]][] = [
  ["pdf", ["pdf"]],
  ["doc", ["doc", "docx", "odt", "rtf", "pages"]],
  ["sheet", ["xls", "xlsx", "xlsm", "xlsb", "ods", "csv", "tsv", "numbers"]],
  ["slide", ["ppt", "pptx", "odp", "key"]],
  ["image", ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "heic", "tif", "tiff", "ico"]],
  ["video", ["mp4", "mov", "webm", "mkv", "avi", "m4v"]],
  ["audio", ["mp3", "wav", "m4a", "ogg", "flac"]],
  ["text", ["md", "markdown", "txt", "log", "rst"]],
  ["code", ["json", "yaml", "yml", "xml", "html", "htm", "sql", "js", "ts", "py", "sh", "toml", "ini", "proto"]],
  ["archive", ["zip", "rar", "7z", "tar", "gz", "tgz", "bz2"]],
];
for (const [family, extensions] of FAMILY_LISTS) {
  for (const extension of extensions) FAMILY_BY_EXTENSION[extension] = family;
}

/** Icon family for a document: its kind for notes, links, and decisions; its extension or MIME type for files. */
export function fileFamily(item: Pick<DocumentItem, "kind" | "extension" | "mimeType">): FileFamily {
  if (item.kind === "link") return "link";
  if (item.kind === "note") return "note";
  if (item.kind === "decision") return "decision";
  const extension = (item.extension ?? "").toLowerCase().replace(/^\./, "");
  const byExtension = FAMILY_BY_EXTENSION[extension];
  if (byExtension) return byExtension;
  const mime = item.mimeType ?? "";
  if (mime === "application/pdf") return "pdf";
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("text/")) return "text";
  return "other";
}

/** File types the backend can show as a table (matches `is_sheet_extension`). */
const SHEET_EXTENSIONS = new Set(["xls", "xlsx", "xlsm", "xlsb", "ods", "csv", "tsv"]);

export function isSheetFile(item: Pick<DocumentItem, "kind" | "extension">): boolean {
  return item.kind === "file" && SHEET_EXTENSIONS.has((item.extension ?? "").toLowerCase());
}

/** Markdown files are shown formatted instead of as raw extracted text. */
export function isMarkdownFile(item: Pick<DocumentItem, "kind" | "extension">): boolean {
  const extension = (item.extension ?? "").toLowerCase();
  return item.kind === "file" && (extension === "md" || extension === "markdown");
}

export type FolderNode = { folder: DocumentFolder; children: FolderNode[]; depth: number };

/** File-manager order: by name, ignoring letter case, with "2" before "10". */
export function byFolderTitle(a: DocumentFolder, b: DocumentFolder): number {
  return a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" });
}

/**
 * Facts on one line, separated by dots. Each is isolated, so "1.2 KB" or
 * "01-Docs" keeps its own order inside Persian text.
 */
export function factLine(parts: (string | null | undefined | false)[]): string {
  return parts
    .filter(Boolean)
    .map((part) => `\u2068${part}\u2069`)
    .join(" · ");
}

/** A file name that wraps after "_" and "." instead of in the middle of a word. */
export function wrappableName(name: string): string {
  return name.replace(/_+(?=.)|\.(?=\D)/g, "$&\u200b");
}

/**
 * Folders as one tree per section, siblings sorted by title.
 * A folder whose parent is missing is shown as a root so it never disappears.
 */
export function buildFolderTree(folders: DocumentFolder[]): Record<FolderSection, FolderNode[]> {
  const ids = new Set(folders.map((folder) => folder.id));
  const childrenOf = new Map<string | null, DocumentFolder[]>();
  for (const folder of folders) {
    const parent = folder.parentId && ids.has(folder.parentId) ? folder.parentId : null;
    const list = childrenOf.get(parent) ?? [];
    list.push(folder);
    childrenOf.set(parent, list);
  }
  const seen = new Set<string>();
  const build = (folder: DocumentFolder, depth: number): FolderNode => {
    seen.add(folder.id);
    const children = (childrenOf.get(folder.id) ?? [])
      .filter((child) => !seen.has(child.id))
      .sort(byFolderTitle)
      .map((child) => build(child, depth + 1));
    return { folder, children, depth };
  };
  const tree: Record<FolderSection, FolderNode[]> = { subject: [], third_party: [] };
  for (const root of (childrenOf.get(null) ?? []).sort(byFolderTitle)) {
    tree[root.section].push(build(root, 0));
  }
  return tree;
}

/** The folder and its ancestors, root first. */
export function folderAncestry(folderId: string | null, folders: DocumentFolder[]): DocumentFolder[] {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const chain: DocumentFolder[] = [];
  let current = folderId ? byId.get(folderId) : undefined;
  while (current && !chain.includes(current)) {
    chain.unshift(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return chain;
}

/** "Stripe / Payments / Webhooks" for pickers and meta lines. */
export function folderPathLabel(folderId: string | null, folders: DocumentFolder[]): string {
  return folderAncestry(folderId, folders)
    .map((folder) => folder.title)
    .join(" / ");
}

/** Ids of the folder and every folder below it (a folder cannot move into these). */
export function folderSubtreeIds(folderId: string, folders: DocumentFolder[]): Set<string> {
  const result = new Set<string>([folderId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const folder of folders) {
      if (folder.parentId && result.has(folder.parentId) && !result.has(folder.id)) {
        result.add(folder.id);
        grew = true;
      }
    }
  }
  return result;
}

/** Depth-first list of folders with their depth, for indented pickers. */
export function flattenFolderTree(nodes: FolderNode[]): FolderNode[] {
  const result: FolderNode[] = [];
  const walk = (list: FolderNode[]) => {
    for (const node of list) {
      result.push(node);
      walk(node.children);
    }
  };
  walk(nodes);
  return result;
}

/** Where the library file manager is in the tree. */
export type LibraryLocation =
  | { type: "all" }
  | { type: "section"; section: FolderSection }
  | { type: "folder"; folderId: string }
  /** Documents in no folder; on disk they are in their category's folder. */
  | { type: "unfiled" }
  /** Files kept elsewhere in the app; one source or all of them. */
  | { type: "archive"; source?: ArchiveSource };

/** Documents under each section, summed from root folder totals. */
export function sectionTotals(folders: DocumentFolder[]): Record<FolderSection, number> {
  const totals: Record<FolderSection, number> = { subject: 0, third_party: 0 };
  for (const folder of folders) {
    if (folder.parentId === null) totals[folder.section] += folder.totalCount;
  }
  return totals;
}

/** Folder titles typed as `Vendor / Service`: trimmed, empty parts dropped, at most three. */
export function parseFolderPath(text: string): string[] {
  return text
    .split("/")
    .map((part) => part.trim().replace(/\s+/g, " "))
    .filter(Boolean)
    .slice(0, 3);
}

/** The editable text of a folder path (`Vendor / Service`). */
export function formatFolderPath(path: string[]): string {
  return path.join(" / ");
}

/** Permanent reference of a document, for example `DOC-42`. Search finds the document by it. */
export function documentRef(refNo: number): string {
  return `DOC-${refNo}`;
}

/** Persian text is typed with Arabic letters on some keyboards; fold them, and drop joiners. */
function foldText(text: string): string {
  return text.replace(/\u064a/g, "\u06cc").replace(/\u0643/g, "\u06a9").replace(/[\u200c\u200d]/g, "");
}

/** Folders whose path or description has every word, the best title matches first. */
export function matchFolders(query: string, folders: DocumentFolder[]): DocumentFolder[] {
  const needle = foldText(query.trim());
  if (!needle) return [];
  return folders
    .filter((folder) => matchesAllWords(needle, foldText(folderPathLabel(folder.id, folders)), foldText(folder.description)))
    .sort((a, b) => {
      const own = (folder: DocumentFolder) => (matchesAllWords(needle, foldText(folder.title)) ? 0 : 1);
      return own(a) - own(b) || a.title.localeCompare(b.title);
    });
}

/** What narrows the library besides the typed text and the open folder. */
export type LibraryFilters = {
  categoryId: string;
  kind: DocumentKind | "";
  extension: string;
  tags: string[];
  needsReview: boolean;
};

export const NO_FILTERS: LibraryFilters = { categoryId: "", kind: "", extension: "", tags: [], needsReview: false };

export function hasFilters(filters: LibraryFilters): boolean {
  return Boolean(filters.categoryId || filters.kind || filters.extension || filters.tags.length > 0 || filters.needsReview);
}

/** Matching documents of each folder and everything below it, from the direct counts. */
export function subtreeCounts(direct: FacetCount[], folders: DocumentFolder[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { id, count } of direct) {
    for (const folder of folderAncestry(id, folders)) counts.set(folder.id, (counts.get(folder.id) ?? 0) + count);
  }
  return counts;
}

/** One value of the search field's filter list. The id carries its group: `tag:gateway`, `category:<id>`. */
export type FilterOption = { id: string; label: string; count: number };

/**
 * Filters that fit what is being typed, and the text left after choosing one.
 * The whole text is tried first, then its last word, so "invoice pdf" offers
 * the PDF type and keeps "invoice". A leading # asks for tags only.
 */
export function suggestFilters(query: string, options: FilterOption[], limit = 6): { options: FilterOption[]; rest: string } {
  const text = query.trim();
  const lastSpace = text.search(/\s\S*$/);
  const attempts = [{ typed: text, rest: "" }];
  if (lastSpace > 0) attempts.push({ typed: text.slice(lastSpace + 1), rest: text.slice(0, lastSpace) });
  for (const { typed, rest } of attempts) {
    const tagsOnly = typed.startsWith("#");
    const needle = foldText(typed.replace(/^#/, "")).toLowerCase();
    if (needle.length < (tagsOnly ? 1 : 2)) continue;
    const found = options.filter((option) => {
      if (tagsOnly && !option.id.startsWith("tag:")) return false;
      const label = foldText(option.label.replace(/^#/, "")).toLowerCase();
      return label.startsWith(needle) || label.split(/[\s/_-]+/).some((word) => word.startsWith(needle));
    });
    if (found.length > 0) return { options: found.slice(0, limit), rest };
  }
  return { options: [], rest: text };
}
