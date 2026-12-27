import { Channel, invoke } from "@tauri-apps/api/core";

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
  | { type: "partial"; text: string }
  /** Its text could not be saved; `stopTranscription` returns the error. */
  | { type: "failed" };

export function listTranscriptionLanguages() {
  return invoke<TranscriptionLanguage[]>("transcription_languages");
}

/** Downloads the language's model when needed, then starts; returns the recording's id. */
export function startTranscription(
  input: { workspaceId: string; meetingNoteId: string; language: string },
  onEvent: (event: TranscriptionEvent) => void,
) {
  return invoke<string>("transcription_start", { input, onEvent: new Channel<TranscriptionEvent>(onEvent) });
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
