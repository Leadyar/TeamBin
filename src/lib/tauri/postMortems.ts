import { invoke } from "@tauri-apps/api/core";
import type { MeetingNote } from "./meetings";

export type PostMortemStatus = "draft" | "in_review" | "final";
export type PostMortemSeverity = "critical" | "high" | "medium" | "low";

export type TimelineEntry = { at: string | null; text: string };

/** A link, or an item of the Documents library. */
export type DocumentRef = { title: string; url: string | null; documentId: string | null };

/** The sections of a post-mortem. Times are RFC 3339. */
export type PostMortemSections = {
  status: PostMortemStatus;
  severity: PostMortemSeverity | null;
  facilitatorPersonId: string | null;
  participantIds: string[];
  guests: string;
  affected: string;
  startedAt: string | null;
  detectedAt: string | null;
  resolvedAt: string | null;
  summary: string;
  impact: string;
  issues: string;
  timeline: TimelineEntry[];
  detection: string;
  response: string;
  rootCauses: string;
  contributingFactors: string;
  wentWell: string;
  wentWrong: string;
  lucky: string;
  documents: DocumentRef[];
  lessons: string;
};

/** A post-mortem: its meeting note (topic, date, notes) and its sections. */
export type PostMortem = PostMortemSections & { note: MeetingNote; updatedAt: string };

export type PostMortemSummary = {
  id: string;
  title: string;
  heldAt: string;
  status: PostMortemStatus;
  severity: PostMortemSeverity | null;
  affected: string;
  startedAt: string | null;
  resolvedAt: string | null;
  actionItemCount: number;
  openActionItemCount: number;
  updatedAt: string;
};

export type PostMortemSave = PostMortemSections & {
  workspaceId: string;
  id?: string | null;
  title: string;
  heldAt?: string | null;
  calendarEventId?: string | null;
  notes: string;
};

export function listPostMortems(workspaceId: string) {
  return invoke<PostMortemSummary[]>("post_mortem_list", { input: { workspaceId } });
}

export function getPostMortem(workspaceId: string, id: string) {
  return invoke<PostMortem>("post_mortem_get", { input: { workspaceId, id } });
}

export function savePostMortem(input: PostMortemSave) {
  return invoke<PostMortem>("post_mortem_save", { input });
}

/** Lays out the post-mortem PDF in Rust and asks where to save it; null when cancelled. */
export function savePostMortemPdf(workspaceId: string, meetingNoteId: string, defaultName: string, payload: unknown) {
  return invoke<string | null>("save_post_mortem_pdf", { workspaceId, meetingNoteId, defaultName, payload });
}

/** Renders the post-mortem PDF's pages as base64 PNG images for a preview. */
export function previewPostMortemPdf(workspaceId: string, meetingNoteId: string, payload: unknown) {
  return invoke<string[]>("preview_post_mortem_pdf", { workspaceId, meetingNoteId, payload });
}
