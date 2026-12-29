// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as api from "../../lib/tauri/documents";
import { mount, unmount } from "../../testing";
import { MarkdownEditorModal } from "./MarkdownEditorModal";

vi.mock("../../lib/tauri/documents", async (original) => ({
  ...(await original<typeof import("../../lib/tauri/documents")>()),
  getDocument: vi.fn(),
  readMarkdown: vi.fn(),
  saveMarkdown: vi.fn(),
}));

const onClose = vi.fn();
const onSaved = vi.fn();

beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(api.getDocument).mockResolvedValue({ title: "Guide", fileName: "guide.md" } as api.DocumentDetail);
  vi.mocked(api.readMarkdown).mockResolvedValue({ text: "# Old", revision: "r1" });
  await mount(<MarkdownEditorModal workspaceId="w" documentId="d" onClose={onClose} onSaved={onSaved} />);
});
afterEach(unmount);

const field = () => document.querySelector("textarea")!;
async function write(text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), text);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const press = (init: KeyboardEventInit) =>
  act(async () => {
    field().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  });

it("saves with the keyboard, each time from the last revision", async () => {
  vi.mocked(api.saveMarkdown).mockResolvedValue({ contentSha256: "r2" } as api.DocumentDetail);
  await write("# سلام");
  expect(document.querySelector(".md-view h1")?.textContent).toBe("سلام");
  // The S key of a Persian keyboard.
  await press({ key: "س", code: "KeyS", metaKey: true });
  expect(api.saveMarkdown).toHaveBeenLastCalledWith("w", "d", "# سلام", "r1");
  await write("# درود");
  await press({ key: "s", code: "KeyS", ctrlKey: true });
  expect(api.saveMarkdown).toHaveBeenLastCalledWith("w", "d", "# درود", "r2");
  expect(onSaved).toHaveBeenCalledTimes(2);
});

it("keeps the text after a refused save and asks before losing it", async () => {
  vi.mocked(api.saveMarkdown).mockRejectedValue(new Error("changed"));
  await write("# Mine");
  await press({ key: "s", code: "KeyS", metaKey: true });
  expect(document.querySelector('[role="alert"]')).not.toBeNull();
  expect(field().value).toBe("# Mine");
  await press({ key: "Escape" });
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => document.querySelector<HTMLButtonElement>(".btn-danger-solid")!.click());
  expect(onClose).toHaveBeenCalledOnce();
});

it("closes at once without changes", async () => {
  await press({ key: "Escape" });
  expect(onClose).toHaveBeenCalledOnce();
});
