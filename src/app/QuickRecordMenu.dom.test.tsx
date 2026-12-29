// @vitest-environment jsdom
import { act, createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DocumentNavigationContext } from "../components/documents/DocumentNavigation";
import { FloatingRecorder } from "../components/meetings/FloatingRecorder";
import { dismissRecording } from "../components/meetings/meetingRecorder";
import { openMicrophone } from "../lib/microphone";
import * as documents from "../lib/tauri/documents";
import * as transcription from "../lib/tauri/transcription";
import { button, click, mount, unmount } from "../testing";
import { QuickRecordMenu } from "./QuickRecordMenu";

vi.mock("../lib/tauri/documents");
vi.mock("../lib/tauri/transcription");
vi.mock("../lib/microphone", () => ({ openMicrophone: vi.fn(), microphoneFailure: () => null }));

const settings: documents.DocumentSettings = {
  libraryPath: "/library",
  libraryAvailable: true,
  recordingsFolderId: "f",
  categories: [],
  sources: [],
  itemCount: 0,
  reviewCount: 0,
};
const folder = { id: "f", parentId: null, section: "subject", title: "Talks" } as documents.DocumentFolder;
const navigation = { openDocument: vi.fn(), openFolder: vi.fn(), openSettings: vi.fn() };
const onOpen = vi.fn(() => true);
let emit: (event: transcription.TranscriptionEvent) => void;

async function open(changes: Partial<documents.DocumentSettings> = {}, folders = [folder]) {
  vi.mocked(documents.getDocumentSettings).mockResolvedValue({ ...settings, ...changes });
  vi.mocked(documents.listFolders).mockResolvedValue(folders);
  await mount(
    createElement(
      DocumentNavigationContext.Provider,
      { value: navigation },
      createElement(QuickRecordMenu, { workspaceId: "w", onBeforeOpen: vi.fn() }),
      createElement(FloatingRecorder, { covered: false, onOpen }),
    ),
  );
  await click(button("Record a conversation"));
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = vi.fn();
  HTMLDialogElement.prototype.close = vi.fn();
  vi.clearAllMocks();
  localStorage.clear();
  vi.mocked(transcription.listTranscriptionLanguages).mockResolvedValue([{ id: "en", codes: ["en"], downloadBytes: 1, downloaded: true }]);
  vi.mocked(transcription.canSeparateVoices).mockResolvedValue(true);
  vi.mocked(transcription.stopTranscription).mockResolvedValue();
  vi.mocked(transcription.startTranscription).mockImplementation(async (_input, onEvent) => {
    emit = onEvent;
    return { id: "r", documentId: "d" };
  });
  vi.mocked(openMicrophone).mockResolvedValue(vi.fn());
});
afterEach(async () => {
  dismissRecording();
  await unmount();
});

it("asks for the file manager first", async () => {
  await open({ libraryPath: null, libraryAvailable: false, recordingsFolderId: null }, []);
  expect(document.body.textContent).toContain("Set up the file manager first");
  expect(document.body.textContent).not.toContain("Start recording");
  await click(button("Open file manager settings"));
  expect(navigation.openSettings).toHaveBeenCalled();
});

it("creates the first folder in the picker", async () => {
  await open({ recordingsFolderId: null }, []);
  await click(button("Choose folder"));
  await click(button("New folder"));
  const input = document.querySelector<HTMLInputElement>(".docs-finder-new input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, " Talks ");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  vi.mocked(documents.saveFolder).mockResolvedValue({ folder, folders: [folder], relocationFailures: 0 });
  await click(button("Create"));
  expect(documents.saveFolder).toHaveBeenCalledWith("w", { title: "Talks", description: "", section: "subject" });
  // The new folder is open, so it can be chosen at once.
  await click(button("Choose"));
  expect(documents.setRecordingsFolder).toHaveBeenCalledWith("w", "f");
});

it("asks for the target folder, then is ready to record", async () => {
  await open({ recordingsFolderId: null });
  await click(button("Choose folder"));
  // The top bar would confine a window inside it.
  expect(document.querySelector("dialog")!.parentElement).toBe(document.body);
  // No folder is open yet, so nothing can be chosen.
  expect(button("Choose").disabled).toBe(true);
  await click(document.querySelector<HTMLElement>(".docs-tile.is-folder")!);
  vi.mocked(documents.getDocumentSettings).mockResolvedValue(settings);
  await click(button("Choose"));
  expect(documents.setRecordingsFolder).toHaveBeenCalledWith("w", "f");
  expect(button("Start recording")).toBeTruthy();
});

it("records into a document and opens it afterwards", async () => {
  await open();
  await click(button("Start recording"));
  expect(vi.mocked(transcription.startTranscription).mock.calls[0][0].destination).toMatchObject({
    type: "document",
    title: expect.stringMatching(/^Recording /),
    microphoneLabel: "Microphone",
  });
  expect(transcription.getMeetingTranscript).not.toHaveBeenCalled();
  emit({ type: "final", text: "\n[00:00:01] Hello.\n" });
  await click(button("Stop recording"));
  expect(document.body.textContent).toContain("Saved in “Talks”.");
  await click(button("Open the document"));
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ documentId: "d" }));
  expect(document.querySelector(".rec-float")).toBeNull();
});

it("says so when nothing was recognized", async () => {
  await open();
  await click(button("Start recording"));
  await click(button("Stop recording"));
  expect(document.body.textContent).toContain("nothing was saved");
  expect(document.querySelector('[aria-label="Open the document"]')).toBeNull();
});
