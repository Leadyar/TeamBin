import { invoke } from "@tauri-apps/api/core";

/** An image attached to a meeting note, such as an incident screenshot. */
export type MeetingAttachment = {
  id: string;
  workspaceId: string;
  meetingNoteId: string;
  caption: string;
  sha256: string;
  relativePath: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  position: number;
  createdAt: string;
  updatedAt: string;
};

export type MeetingAttachmentContent = { id: string; mimeType: string; contentBase64: string };

export function listMeetingAttachments(workspaceId: string, meetingNoteId: string) {
  return invoke<MeetingAttachment[]>("meeting_attachment_list", { input: { workspaceId, meetingNoteId } });
}

export async function addMeetingAttachment(workspaceId: string, meetingNoteId: string, file: File, caption = "") {
  const buffer = await file.arrayBuffer();
  return invoke<MeetingAttachment>("meeting_attachment_create", {
    input: {
      workspaceId,
      meetingNoteId,
      originalName: file.name || "screenshot.png",
      mimeType: file.type || "application/octet-stream",
      caption,
      content: Array.from(new Uint8Array(buffer)),
    },
  });
}

export function updateMeetingAttachment(workspaceId: string, id: string, caption: string) {
  return invoke<MeetingAttachment>("meeting_attachment_update", { input: { workspaceId, id, caption } });
}

export function deleteMeetingAttachment(workspaceId: string, id: string) {
  return invoke<void>("meeting_attachment_delete", { input: { workspaceId, id } });
}

export function readMeetingAttachment(workspaceId: string, id: string) {
  return invoke<MeetingAttachmentContent>("meeting_attachment_read", { input: { workspaceId, id } });
}
