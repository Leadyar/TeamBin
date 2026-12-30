import { folderSubtreeIds, type LibraryLocation } from "./documents";
import type { ArchiveSource, DocumentFolder, FolderSection } from "./tauri/documents";

/** What is being dragged inside the library. */
export type DragPayload =
  | { kind: "items"; ids: string[]; /** Folder of each dragged document (null = unfiled). */ folderIds: (string | null)[] }
  | { kind: "folder"; id: string }
  /** Records of the app archive; dropping them always copies. */
  | { kind: "archive"; entries: { source: ArchiveSource; id: string }[] };

/** Where something can be dropped: a folder or the top of a section. */
export type DropTarget = { kind: "folder"; id: string } | { kind: "section"; section: FolderSection };

/** Attribute put on drop targets; its value comes from `dropTargetKey`. */
export const DROP_TARGET_ATTR = "data-drop-target";

const SECTIONS: readonly FolderSection[] = ["subject", "third_party"];

export function dropTargetKey(target: DropTarget): string {
  return target.kind === "folder" ? `folder:${target.id}` : `section:${target.section}`;
}

export function parseDropTarget(key: string | null | undefined): DropTarget | null {
  if (!key) return null;
  const split = key.indexOf(":");
  if (split < 0) return null;
  const kind = key.slice(0, split);
  const value = key.slice(split + 1);
  if (!value) return null;
  if (kind === "folder") return { kind: "folder", id: value };
  if (kind === "section" && (SECTIONS as string[]).includes(value)) return { kind: "section", section: value as FolderSection };
  return null;
}

/**
 * Whether `payload` may be dropped on `target`. Documents go into folders
 * only (a section top holds folders, not documents); a folder may not go
 * into itself or below itself. Drops that would change nothing are refused,
 * so they get no highlight. A copy may go where the original already is.
 */
export function canDrop(payload: DragPayload, target: DropTarget, folders: DocumentFolder[], copy = false): boolean {
  if (payload.kind === "archive") {
    return target.kind === "folder" && payload.entries.length > 0 && folders.some((f) => f.id === target.id);
  }
  if (payload.kind === "items") {
    if (target.kind !== "folder" || payload.ids.length === 0) return false;
    if (!folders.some((f) => f.id === target.id)) return false;
    return copy || payload.folderIds.some((folderId) => folderId !== target.id);
  }
  const folder = folders.find((f) => f.id === payload.id);
  if (!folder) return false;
  if (target.kind === "section") return copy || !(folder.parentId === null && folder.section === target.section);
  if (!folders.some((f) => f.id === target.id)) return false;
  if (folderSubtreeIds(folder.id, folders).has(target.id)) return false;
  return copy || folder.parentId !== target.id;
}

/**
 * CSS-pixel point of a Tauri file-drag event. Tauri types every position as
 * physical, but only Windows sends physical pixels: macOS and Linux send logical ones.
 */
export function fileDragPoint(position: { x: number; y: number }, devicePixelRatio: number, isWindows: boolean): { x: number; y: number } {
  if (!isWindows) return { x: position.x, y: position.y };
  const ratio = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return { x: position.x / ratio, y: position.y / ratio };
}

/** Where files dropped from the computer go: the folder or section under the cursor, else the open location. */
export function importDestination(
  target: DropTarget | null,
  location: LibraryLocation,
): { folderId: string | null; section: FolderSection | null } {
  if (target?.kind === "folder") return { folderId: target.id, section: null };
  if (target?.kind === "section") return { folderId: null, section: target.section };
  if (location.type === "folder") return { folderId: location.folderId, section: null };
  if (location.type === "section") return { folderId: null, section: location.section };
  return { folderId: null, section: null };
}
