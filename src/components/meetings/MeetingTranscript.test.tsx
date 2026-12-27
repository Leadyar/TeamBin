// @vitest-environment jsdom
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openMicrophone } from "../../lib/microphone";
import * as api from "../../lib/tauri/transcription";
import { button, click, mount, unmount } from "../../testing";
import { MeetingTranscript } from "./MeetingTranscript";

vi.mock("../../lib/microphone", async (original) => ({
  ...(await original<typeof import("../../lib/microphone")>()),
  openMicrophone: vi.fn(),
}));
vi.mock("../../lib/tauri/transcription");

const closeMicrophone = vi.fn();
let speak: (samples: Int16Array) => void;
let emit: (event: api.TranscriptionEvent) => void;

const open = (noteId: string | null = "n1") =>
  mount(createElement(MeetingTranscript, { workspaceId: "ws", noteId, ensureSaved: async () => "n1", onActiveChange: () => {} }));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.mocked(api.listTranscriptionLanguages).mockResolvedValue([
    { id: "en", codes: ["en"], downloadBytes: 33_000_000, downloaded: true },
    { id: "en+fa", codes: ["en", "fa"], downloadBytes: 30_000_000, downloaded: false },
  ]);
  vi.mocked(api.getMeetingTranscript).mockResolvedValue("");
  vi.mocked(api.sendTranscriptionAudio).mockResolvedValue();
  vi.mocked(api.stopTranscription).mockResolvedValue();
  vi.mocked(api.startTranscription).mockImplementation(async (_input, onEvent) => {
    emit = onEvent;
    return "r1";
  });
  vi.mocked(openMicrophone).mockImplementation(async (onSamples) => {
    speak = onSamples;
    return closeMicrophone;
  });
});
afterEach(unmount);

describe("recording a meeting", () => {
  it("saves a new note, sends the audio, and shows the text", async () => {
    await open(null);
    await click(button("Start recording"));
    expect(api.startTranscription).toHaveBeenCalledWith({ workspaceId: "ws", meetingNoteId: "n1", language: "en" }, expect.any(Function));

    const samples = new Int16Array([1, 2]);
    await act(async () => {
      speak(samples);
      emit({ type: "final", text: "[00:00:01] Hello.\n" });
      emit({ type: "partial", text: "and wel" });
    });
    expect(api.sendTranscriptionAudio).toHaveBeenCalledWith("r1", samples);
    expect(document.body.textContent).toContain("00:01Hello.");
    expect(document.body.textContent).toContain("and wel");

    await click(button("Stop"));
    expect(closeMicrophone).toHaveBeenCalled();
    expect(api.stopTranscription).toHaveBeenCalledWith("r1");
    expect(button("Start recording")).toBeTruthy();
  });

  it("closes the microphone and saves the last words when the note is closed", async () => {
    await open();
    await click(button("Start recording"));
    await act(async () => unmount());
    expect(closeMicrophone).toHaveBeenCalled();
    expect(api.stopTranscription).toHaveBeenCalledWith("r1");
  });

  it("says why when the text can no longer be saved", async () => {
    vi.mocked(api.stopTranscription).mockRejectedValue("meeting note not found");
    await open();
    await click(button("Start recording"));
    await act(async () => emit({ type: "failed" }));
    expect(closeMicrophone).toHaveBeenCalled();
    expect(document.querySelector("[role=alert]")?.textContent).toContain("meeting note not found");
  });

  it("does not download a model when the microphone is refused", async () => {
    vi.mocked(openMicrophone).mockRejectedValue(new DOMException("", "NotAllowedError"));
    await open();
    await click(button("Start recording"));
    expect(api.startTranscription).not.toHaveBeenCalled();
    expect(document.querySelector("[role=alert]")?.textContent).toContain("may not use the microphone");
  });
});
