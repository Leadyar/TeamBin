import { useEffect, useState, useSyncExternalStore } from "react";
import { openMicrophone } from "../../lib/microphone";
import type { Speaker } from "../../lib/transcript";
import { getMeetingTranscript, sendTranscriptionAudio, startTranscription, stopTranscription, type RecordingDestination } from "../../lib/tauri/transcription";
import { addLevels, addWaitingLevels, noLevels } from "./VoiceWave";

/**
 * The one meeting recording of the app. It lives outside the screens, so it
 * goes on while the note is closed and other pages or workspaces are used.
 */
export type MeetingRecording = {
  phase: "idle" | "preparing" | "recording" | "stopping";
  workspaceId: string;
  /** The recorded note; kept after a failure, so its error is shown with it. */
  noteId: string | null;
  /** The document of a recording without a meeting. */
  documentId: string | null;
  /** The folder of that document. */
  folderTitle: string | null;
  /** That recording ended well: with a saved document, or with nothing said. */
  outcome: "saved" | "empty" | null;
  title: string;
  /** Download of the speech model, while preparing. */
  percent: number | null;
  startedAt: number;
  /** The note's whole transcript, also from earlier recordings. */
  transcript: string;
  /** The words being recognized now, for each voice. */
  partials: { speaker: Speaker | null; text: string }[];
  separateVoices: boolean;
  /** The computer played a sound. Without permission it stays silent. */
  computerHeard: boolean;
  error: unknown;
  /** The note shows its own recorder, so the floating one is not needed. */
  docked: boolean;
};

type Run = { id: string | null; closeMicrophone: (() => void) | null; sending: Promise<void>; stopping: boolean };

const IDLE: MeetingRecording = {
  phase: "idle",
  workspaceId: "",
  noteId: null,
  documentId: null,
  folderTitle: null,
  outcome: null,
  title: "",
  percent: null,
  startedAt: 0,
  transcript: "",
  partials: [],
  separateVoices: false,
  computerHeard: false,
  error: null,
  docked: false,
};

let state = IDLE;
let active: Run | null = null;
const listeners = new Set<() => void>();
/** Loudness of the microphone, read by the wave on every frame. */
export const voiceLevels = { current: noLevels() };
/** The same for the sound of the computer. */
export const computerLevels = { current: noLevels() };
let waitingLevels: number[] = [];

function update(changes: Partial<MeetingRecording>) {
  state = { ...state, ...changes };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const useMeetingRecording = () => useSyncExternalStore(subscribe, () => state);

export async function startRecording(input: {
  workspaceId: string;
  destination: RecordingDestination;
  title: string;
  folderTitle?: string;
  language: string;
  separateVoices: boolean;
}) {
  if (active) return;
  const { workspaceId, destination, title, folderTitle = null, language, separateVoices } = input;
  const noteId = destination.type === "meetingNote" ? destination.id : null;
  const run: Run = { id: null, closeMicrophone: null, sending: Promise.resolve(), stopping: false };
  active = run;
  voiceLevels.current = noLevels();
  computerLevels.current = noLevels();
  waitingLevels = [];
  update({ ...IDLE, docked: state.docked, phase: "preparing", workspaceId, noteId, title, folderTitle, separateVoices });
  try {
    run.closeMicrophone = await openMicrophone(
      (samples) => {
        const { id } = run;
        if (!id) return;
        addLevels(voiceLevels.current, samples);
        addWaitingLevels(computerLevels.current, waitingLevels);
        // Chunks are sent one after another, so they arrive in order.
        run.sending = run.sending.then(() => sendTranscriptionAudio(id, samples)).catch(() => void stopRecording());
      },
      () => void stopRecording(),
    );
    if (!run.stopping && noteId) {
      update({ transcript: await getMeetingTranscript(workspaceId, noteId) });
    }
    if (!run.stopping) {
      const started = await startTranscription({ workspaceId, destination, language, separateVoices }, (event) => {
        if (active !== run) return;
        if (event.type === "download") update({ percent: event.percent });
        if (event.type === "final") update({ transcript: state.transcript + event.text });
        if (event.type === "partial") {
          const { speaker, text } = event;
          const others = state.partials.filter((partial) => partial.speaker !== speaker);
          update({ partials: text ? [...others, { speaker, text }] : others });
        }
        if (event.type === "computerLevel") {
          waitingLevels.push(event.level);
          if (!state.computerHeard) update({ computerHeard: true });
        }
        if (event.type === "failed") void stopRecording();
      });
      run.id = started.id;
      update({ documentId: started.documentId });
    }
    // Stopped while it was still preparing.
    if (run.stopping) await finish(run);
    else update({ phase: "recording", startedAt: Date.now() });
  } catch (error) {
    run.closeMicrophone?.();
    active = null;
    update({ phase: "idle", error });
  }
}

/** Ends the recording; its last words are still saved. */
export async function stopRecording() {
  const run = active;
  if (!run || run.stopping) return;
  run.stopping = true;
  run.closeMicrophone?.();
  update({ phase: "stopping" });
  // Without an id it is still preparing, and `startRecording` finishes it.
  if (run.id) await finish(run);
}

async function finish(run: Run) {
  let error: unknown = null;
  try {
    run.closeMicrophone?.();
    await run.sending;
    if (run.id) await stopTranscription(run.id);
  } catch (reason) {
    error = reason;
  }
  active = null;
  const said = state.transcript.trim() !== "";
  // Without words the document was removed again.
  const documentId = said ? state.documentId : null;
  const outcome = state.folderTitle !== null && !error ? (documentId ? "saved" : "empty") : null;
  update({ phase: "idle", partials: [], error, documentId, outcome });
}

/** The user has seen how the recording ended. */
export function dismissRecording() {
  update({ error: null, outcome: null });
}

/** The recorded note shows (or no longer shows) its own recorder. */
export function dockRecording(docked: boolean) {
  // An error the user has seen in the note does not follow them around.
  update(docked || state.phase !== "idle" ? { docked } : { docked, error: null });
}

/** Seconds since the recording began. */
export function useRecordingSeconds({ phase, startedAt }: MeetingRecording): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (phase !== "recording") return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [phase, startedAt]);
  return startedAt ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
}
