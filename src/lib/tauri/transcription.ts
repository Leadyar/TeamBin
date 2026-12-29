import { Channel, invoke } from "@tauri-apps/api/core";
import type { Speaker } from "../transcript";

export type TranscriptionLanguage = {
  id: string;
  /** More than one: the recognizer picks the language of each sentence. */
  codes: string[];
  downloadBytes: number;
  downloaded: boolean;
};

export type TranscriptionEvent =
  | { type: "download"; percent: number }
  | { type: "final"; text: string }
  | { type: "partial"; speaker: Speaker | null; text: string }
  /** Loudness (0 to 1) of the computer's sound, for one bar of the wave. Silence is not reported. */
  | { type: "computerLevel"; level: number }
  /** Its text could not be saved; `stopTranscription` returns the error. */
  | { type: "failed" };

export function listTranscriptionLanguages() {
  return invoke<TranscriptionLanguage[]>("transcription_languages");
}

/** Whether this system lets the app hear the other people of an online meeting. */
export function canSeparateVoices() {
  return invoke<boolean>("transcription_can_separate_voices");
}

/** Downloads the language's model when needed, then starts; returns the recording's id. */
/** Where the text goes: to a meeting's note, or to a new document in the recordings folder. */
export type RecordingDestination =
  | { type: "meetingNote"; id: string }
  | { type: "document"; title: string; microphoneLabel: string; computerLabel: string };

export function startTranscription(
  input: { workspaceId: string; destination: RecordingDestination; language: string; separateVoices: boolean },
  onEvent: (event: TranscriptionEvent) => void,
) {
  return invoke<{ id: string; documentId: string | null }>("transcription_start", { input, onEvent: new Channel<TranscriptionEvent>(onEvent) });
}

export function sendTranscriptionAudio(recordingId: string, samples: Int16Array) {
  return invoke<void>("transcription_audio", { recordingId, samples: Array.from(samples) });
}

/** Resolves when the last words are saved to the note. */
export function stopTranscription(recordingId: string) {
  return invoke<void>("transcription_stop", { recordingId });
}

export function getMeetingTranscript(workspaceId: string, noteId: string) {
  return invoke<string>("meeting_transcript_get", { input: { workspaceId, id: noteId } });
}

export function clearMeetingTranscript(workspaceId: string, noteId: string) {
  return invoke<void>("meeting_transcript_clear", { input: { workspaceId, id: noteId } });
}
