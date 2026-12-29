// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openMicrophone } from "../../lib/microphone";
import * as api from "../../lib/tauri/transcription";
import { button, click, mount, unmount } from "../../testing";
import { FloatingRecorder } from "./FloatingRecorder";
import { MeetingTranscript } from "./MeetingTranscript";
import { stopRecording } from "./meetingRecorder";

vi.mock("../../lib/microphone", async (original) => ({
  ...(await original<typeof import("../../lib/microphone")>()),
  openMicrophone: vi.fn(),
}));
vi.mock("../../lib/tauri/transcription");

const closeMicrophone = vi.fn();
let speak: (samples: Int16Array) => void;
let emit: (event: api.TranscriptionEvent) => void;

const onOpen = vi.fn();

/** A page with the floating recorder, and one note that can be closed. */
function App({ initial }: { initial: string | null }) {
  const [noteId, setNoteId] = useState(initial);
  const [shown, setShown] = useState(true);
  const ensureSaved = async () => {
    const id = noteId ?? "n1";
    setNoteId(id);
    return { id, title: "Planning" };
  };
  return createElement(
    "div",
    null,
    createElement("button", { onClick: () => setNoteId("n2") }, "Other note"),
    createElement("button", { onClick: () => setShown(true) }, "Show note"),
    shown && createElement(MeetingTranscript, { key: noteId === "n2" ? "n2" : "n1", workspaceId: "ws", noteId, ensureSaved, onMinimize: () => setShown(false) }),
    createElement(FloatingRecorder, { covered: false, onOpen }),
  );
}
const open = (noteId: string | null = "n1") => mount(createElement(App, { initial: noteId }));
const float = () => document.querySelector<HTMLElement>(".rec-float");

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.mocked(api.listTranscriptionLanguages).mockResolvedValue([
    { id: "en", codes: ["en"], downloadBytes: 33_000_000, downloaded: true },
    { id: "en+fa", codes: ["en", "fa"], downloadBytes: 30_000_000, downloaded: false },
  ]);
  vi.mocked(api.canSeparateVoices).mockResolvedValue(true);
  vi.mocked(api.getMeetingTranscript).mockResolvedValue("");
  vi.mocked(api.sendTranscriptionAudio).mockResolvedValue();
  vi.mocked(api.stopTranscription).mockResolvedValue();
  vi.mocked(api.startTranscription).mockImplementation(async (_input, onEvent) => {
    emit = onEvent;
    return { id: "r1", documentId: null };
  });
  vi.mocked(openMicrophone).mockImplementation(async (onSamples) => {
    speak = onSamples;
    return closeMicrophone;
  });
});
afterEach(async () => {
  await act(async () => stopRecording().catch(() => {}));
  await unmount();
});

describe("recording a meeting", () => {
  it("saves a new note, sends the audio, and shows the text", async () => {
    await open(null);
    await click(button("Start recording"));
    expect(api.startTranscription).toHaveBeenCalledWith({ workspaceId: "ws", destination: { type: "meetingNote", id: "n1" }, language: "en", separateVoices: true }, expect.any(Function));

    const samples = new Int16Array([1, 2]);
    await act(async () => {
      speak(samples);
      emit({ type: "final", text: "[00:00:01] Hello.\n" });
      emit({ type: "partial", speaker: null, text: "and wel" });
    });
    expect(api.sendTranscriptionAudio).toHaveBeenCalledWith("r1", samples);
    expect(document.body.textContent).toContain("00:01Hello.");
    expect(document.body.textContent).toContain("and wel");

    await click(button("Stop"));
    expect(closeMicrophone).toHaveBeenCalled();
    expect(api.stopTranscription).toHaveBeenCalledWith("r1");
    expect(button("Start recording")).toBeTruthy();
  });

  it("goes on in the floating recorder while the note is closed", async () => {
    vi.mocked(api.getMeetingTranscript).mockResolvedValue("[00:00:01] Earlier.\n");
    await open();
    await click(button("Start recording"));
    expect(float()).toBeNull();

    await click(button("Keep working"));
    expect(document.querySelector(".mt-transcript")).toBeNull();
    expect(closeMicrophone).not.toHaveBeenCalled();
    await act(async () => {
      speak(new Int16Array([3]));
      emit({ type: "final", text: "[00:00:01] Said meanwhile.\n" });
    });
    expect(api.sendTranscriptionAudio).toHaveBeenCalledWith("r1", new Int16Array([3]));
    expect(float()?.textContent).toContain("Planning");
    expect(float()?.textContent).toContain("Said meanwhile.");

    // The note shows everything again, once.
    await click(button("Show note"));
    expect(float()).toBeNull();
    expect(document.querySelector(".mt-transcript-text")?.textContent?.match(/Earlier|meanwhile/g)).toEqual(["Earlier", "meanwhile"]);
    await click(button("Stop"));
    expect(api.stopTranscription).toHaveBeenCalledWith("r1");
  });

  it("stops from the floating recorder, and says when the meeting cannot be opened", async () => {
    await open();
    await click(button("Start recording"));
    await click(button("Keep working"));
    onOpen.mockReturnValue(false);
    await click(float()!.querySelector('[aria-label="Open the meeting"]')!);
    expect(float()?.textContent).toContain("Close the open window first");
    await click(float()!.querySelector('[aria-label="Stop recording"]')!);
    expect(closeMicrophone).toHaveBeenCalled();
    expect(api.stopTranscription).toHaveBeenCalledWith("r1");
    expect(float()).toBeNull();
  });

  it("can be stopped while the speech model is downloading", async () => {
    let started!: (started: { id: string; documentId: string | null }) => void;
    vi.mocked(api.startTranscription).mockReturnValue(new Promise((resolve) => (started = resolve)));
    await open();
    await click(button("Start recording"));
    await click(button("Keep working"));
    await click(float()!.querySelector('[aria-label="Stop recording"]')!);
    expect(closeMicrophone).toHaveBeenCalled();
    await act(async () => started({ id: "r9", documentId: null }));
    expect(api.stopTranscription).toHaveBeenCalledWith("r9");
    expect(float()).toBeNull();
  });

  it("writes the microphone and the meeting apart", async () => {
    await open();
    await click(button("Start recording"));
    expect(api.startTranscription).toHaveBeenCalledWith(expect.objectContaining({ separateVoices: true }), expect.any(Function));
    await act(async () => {
      emit({ type: "final", text: "\n[00:00:07 others] Ready.\n" });
      emit({ type: "final", text: "[00:00:05 me] Status?\n" });
      emit({ type: "partial", speaker: "me", text: "and" });
      emit({ type: "partial", speaker: "others", text: "also" });
    });
    expect([...document.querySelectorAll(".mt-transcript-recording p")].map((line) => line.textContent)).toEqual(["MicrophoneStatus?", "MeetingReady."]);
    expect([...document.querySelectorAll(".mt-transcript-live p")].map((line) => line.textContent)).toEqual(["Microphoneand", "Meetingalso"]);
  });

  it("records only the microphone when the meeting is switched off, and remembers it", async () => {
    await open();
    expect(document.querySelectorAll(".mt-lane")).toHaveLength(2);
    await click(document.querySelector<HTMLInputElement>('.mt-lane [role="switch"]')!);
    await click(button("Start recording"));
    expect(api.startTranscription).toHaveBeenCalledWith(expect.objectContaining({ separateVoices: false }), expect.any(Function));
    expect(localStorage.getItem("teambin.transcription.separateVoices")).toBe("false");
    expect(document.querySelectorAll(".mt-lane canvas")).toHaveLength(1);
  });

  it("does not start a second recording in another note", async () => {
    await open();
    await click(button("Start recording"));
    await click(button("Other note"));
    expect(button("Start recording").disabled).toBe(true);
    expect(document.querySelector(".mt-transcript")?.textContent).toContain("“Planning” is being recorded");
    expect(float()).not.toBeNull();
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
