import { describe, expect, it } from "vitest";
import { canDrop, dropTargetKey, importDestination, parseDropTarget, fileDragPoint, type DragPayload } from "./documentsDrag";
import type { DocumentFolder } from "./tauri/documents";

function folder(id: string, parentId: string | null, section: DocumentFolder["section"] = "subject"): DocumentFolder {
  return {
    id,
    parentId,
    section,
    title: id,
    folderName: id,
    description: "",
    sortOrder: 0,
    itemCount: 0,
    totalCount: 0,
    createdAt: "",
    updatedAt: "",
  } as DocumentFolder;
}

// root ─ child ─ grandchild ; other (third party)
const folders = [folder("root", null), folder("child", "root"), folder("grandchild", "child"), folder("other", null, "third_party")];

describe("drop targets", () => {
  it("round-trips keys and rejects unknown ones", () => {
    expect(parseDropTarget(dropTargetKey({ kind: "folder", id: "a:b" }))).toEqual({ kind: "folder", id: "a:b" });
    expect(parseDropTarget(dropTargetKey({ kind: "section", section: "third_party" }))).toEqual({ kind: "section", section: "third_party" });
    expect(parseDropTarget("section:home")).toBeNull();
    expect(parseDropTarget("folder:")).toBeNull();
    expect(parseDropTarget(null)).toBeNull();
  });

  it("moves documents into folders only, and not where they already are", () => {
    const items: DragPayload = { kind: "items", ids: ["d1"], folderIds: ["root"] };
    expect(canDrop(items, { kind: "folder", id: "child" }, folders)).toBe(true);
    expect(canDrop(items, { kind: "folder", id: "root" }, folders)).toBe(false);
    expect(canDrop(items, { kind: "section", section: "subject" }, folders)).toBe(false);
    expect(canDrop(items, { kind: "folder", id: "missing" }, folders)).toBe(false);
    const mixed: DragPayload = { kind: "items", ids: ["d1", "d2"], folderIds: ["root", null] };
    expect(canDrop(mixed, { kind: "folder", id: "root" }, folders)).toBe(true);
  });

  it("never moves a folder into itself or below itself", () => {
    const root: DragPayload = { kind: "folder", id: "root" };
    expect(canDrop(root, { kind: "folder", id: "root" }, folders)).toBe(false);
    expect(canDrop(root, { kind: "folder", id: "child" }, folders)).toBe(false);
    expect(canDrop(root, { kind: "folder", id: "grandchild" }, folders)).toBe(false);
    expect(canDrop(root, { kind: "folder", id: "other" }, folders)).toBe(true);
  });

  it("moves folders to a section top unless they are already there", () => {
    expect(canDrop({ kind: "folder", id: "root" }, { kind: "section", section: "subject" }, folders)).toBe(false);
    expect(canDrop({ kind: "folder", id: "root" }, { kind: "section", section: "third_party" }, folders)).toBe(true);
    expect(canDrop({ kind: "folder", id: "child" }, { kind: "section", section: "subject" }, folders)).toBe(true);
    // Already directly inside the target: nothing would change.
    expect(canDrop({ kind: "folder", id: "grandchild" }, { kind: "folder", id: "child" }, folders)).toBe(false);
  });
});

describe("copying", () => {
  it("allows a copy where the original already is, but never a folder into itself", () => {
    const items: DragPayload = { kind: "items", ids: ["d1"], folderIds: ["root"] };
    expect(canDrop(items, { kind: "folder", id: "root" }, folders, true)).toBe(true);
    expect(canDrop(items, { kind: "section", section: "subject" }, folders, true)).toBe(false);
    expect(canDrop({ kind: "folder", id: "root" }, { kind: "section", section: "subject" }, folders, true)).toBe(true);
    expect(canDrop({ kind: "folder", id: "root" }, { kind: "folder", id: "child" }, folders, true)).toBe(false);
  });

  it("lets app archive records into folders only", () => {
    const archive: DragPayload = { kind: "archive", entries: [{ source: "evidence", id: "e1" }] };
    expect(canDrop(archive, { kind: "folder", id: "child" }, folders)).toBe(true);
    expect(canDrop(archive, { kind: "section", section: "subject" }, folders)).toBe(false);
  });
});

describe("fileDragPoint", () => {
  it("keeps the point on macOS and Linux, which already send logical pixels", () => {
    expect(fileDragPoint({ x: 200, y: 100 }, 2, false)).toEqual({ x: 200, y: 100 });
  });

  it("divides by the device pixel ratio", () => {
    expect(fileDragPoint({ x: 200, y: 100 }, 2, true)).toEqual({ x: 100, y: 50 });
    expect(fileDragPoint({ x: 150, y: 75 }, 1.5, true)).toEqual({ x: 100, y: 50 });
  });

  it("treats a missing ratio as 1", () => {
    expect(fileDragPoint({ x: 10, y: 20 }, 0, true)).toEqual({ x: 10, y: 20 });
    expect(fileDragPoint({ x: 10, y: 20 }, Number.NaN, true)).toEqual({ x: 10, y: 20 });
  });
});

describe("importDestination", () => {
  it("prefers the target under the cursor, then the open location", () => {
    expect(importDestination({ kind: "folder", id: "x" }, { type: "all" })).toEqual({ folderId: "x", section: null });
    expect(importDestination({ kind: "section", section: "third_party" }, { type: "folder", folderId: "y" })).toEqual({
      folderId: null,
      section: "third_party",
    });
    expect(importDestination(null, { type: "folder", folderId: "y" })).toEqual({ folderId: "y", section: null });
    expect(importDestination(null, { type: "section", section: "subject" })).toEqual({ folderId: null, section: "subject" });
    expect(importDestination(null, { type: "all" })).toEqual({ folderId: null, section: null });
  });
});
