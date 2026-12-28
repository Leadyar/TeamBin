// @vitest-environment jsdom
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../../lib/tauri/documents";
import type { DocumentFolder, DocumentItem } from "../../lib/tauri/documents";
import { mount, unmount } from "../../testing";
import { LinkedDocuments } from "./LinkedDocuments";

vi.mock("../../lib/tauri/documents", async (original) => ({
  ...(await original<typeof import("../../lib/tauri/documents")>()),
  listFolders: vi.fn(),
  searchDocuments: vi.fn(),
  documentsForTarget: vi.fn(),
  linkDocument: vi.fn(),
}));

const folder = { id: "f1", parentId: null, section: "subject", title: "Payments", description: "", totalCount: 1 } as DocumentFolder;
const subfolder = { ...folder, id: "f2", parentId: "f1", title: "Webhooks", totalCount: 0 };
const item = (id: string, title: string) => ({ id, title, refNo: 1, kind: "file", extension: "pdf", folderId: null }) as DocumentItem;

const find = (text: string) => {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].filter(
    (node) => node.textContent?.includes(text) || node.getAttribute("aria-label") === text,
  );
  expect(found.length, text).toBeGreaterThan(0);
  return found[found.length - 1];
};
const press = (text: string) => act(async () => find(text).click());

describe("DocumentPicker", () => {
  beforeEach(async () => {
    HTMLDialogElement.prototype.showModal = vi.fn();
    HTMLDialogElement.prototype.close = vi.fn();
    vi.mocked(api.listFolders).mockResolvedValue([folder, subfolder]);
    vi.mocked(api.documentsForTarget).mockResolvedValue({ items: [item("d0", "Linked already")], folders: [] });
    vi.mocked(api.linkDocument).mockReset().mockResolvedValue([] as never);
    vi.mocked(api.searchDocuments).mockImplementation(async (_workspace, input) => {
      const items = input?.folderId ? [item("d2", "Refund rules")] : [item("d0", "Linked already"), item("d1", "Roadmap")];
      return { items, total: items.length };
    });
    await mount(createElement(LinkedDocuments, { workspaceId: "w", targetType: "task", targetId: "t" }));
    await press("Attach document");
  });
  afterEach(() => unmount());

  it("attaches a selection made in several places at once", async () => {
    expect(document.querySelector<HTMLButtonElement>("dialog .docs-tile")?.disabled).toBe(true);
    await press("Roadmap");
    await press("Payments");
    expect(api.searchDocuments).toHaveBeenLastCalledWith("w", expect.objectContaining({ folderId: "f1", directOnly: true }));
    await press("Refund rules");
    expect(api.linkDocument).not.toHaveBeenCalled();
    await act(async () => document.querySelector<HTMLButtonElement>(".docs-finder-foot .is-primary")!.click());
    expect(vi.mocked(api.linkDocument).mock.calls.map((call) => call[1])).toEqual(["d1", "d2"]);
    expect(document.querySelector("dialog")).toBeNull();
  });

  it("keeps subfolders closed until their branch is opened", async () => {
    const places = () => [...document.querySelectorAll(".docs-finder-branch")].map((node) => node.textContent);
    expect(places()).toEqual(["Payments"]);
    await press("Expand: Payments");
    expect(places()).toEqual(["Payments", "Webhooks"]);
    await press("Collapse: Payments");
    expect(places()).toEqual(["Payments"]);
    // Opening the folder itself shows what is in it.
    await press("Payments");
    expect(places()).toEqual(["Payments", "Webhooks"]);
  });

  it("draws a heavy folder in steps", async () => {
    const many = Array.from({ length: 150 }, (_, i) => ({ ...subfolder, id: `s${i}`, title: `Sub ${i}` }));
    await press("Close dialog");
    vi.mocked(api.listFolders).mockResolvedValue([folder, ...many]);
    await press("Attach document");
    await press("Payments");
    const tiles = () => document.querySelectorAll(".docs-tile.is-folder").length;
    expect(tiles()).toBe(60);
    await press("Show more");
    expect(tiles()).toBe(120);
    // The search delay that starts with the window must not undo it.
    await act(() => new Promise((resolve) => setTimeout(resolve, 250)));
    expect(tiles()).toBe(120);
  });

  it("closes on Escape without telling the page below", async () => {
    const below = vi.fn();
    window.addEventListener("keydown", below);
    await act(async () => {
      document.querySelector("dialog")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    window.removeEventListener("keydown", below);
    expect(document.querySelector("dialog")).toBeNull();
    expect(below).not.toHaveBeenCalled();
  });
});
